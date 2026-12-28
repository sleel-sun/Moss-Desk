//
//  WebViewController.m
//  MossDesk
//
//  Native shell around the Moss Desk web workbench.
//

#import "WebViewController.h"
#import "SettingsViewController.h"
#import "MoosCommon.h"
#import "MoosBridgeJS.h"

#import <WebKit/WebKit.h>
#import <PhotosUI/PhotosUI.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>
#import <UserNotifications/UserNotifications.h>

static void *kMoosKVOContext = &kMoosKVOContext;
static NSString *const kMoosBridgeName = @"moosApp";
static NSString *const kMoosBarTitleDefault = @"Moss Desk 客服";

/// Coerces JS/JSON values (NSString / NSNumber / missing) into an NSString.
static NSString *MoosStringValue(id value) {
    if ([value isKindOfClass:[NSString class]]) {
        return (NSString *)value;
    }
    if ([value isKindOfClass:[NSNumber class]]) {
        return [(NSNumber *)value stringValue];
    }
    return @"";
}

static BOOL MoosBoolValue(id value) {
    if ([value isKindOfClass:[NSNumber class]]) {
        return [(NSNumber *)value boolValue];
    }
    if ([value isKindOfClass:[NSString class]]) {
        return [(NSString *)value boolValue];
    }
    return NO;
}

/// APNs environment uploaded to /api/client/push/apns-token. Build with
/// MOOS_APNS_PRODUCTION=1 (see build.sh) to target production.
static NSString *MoosApnsEnvironment(void) {
#if defined(MOOS_APNS_PRODUCTION) && MOOS_APNS_PRODUCTION
    return @"production";
#else
    return @"sandbox";
#endif
}

/// Single-quoted JS string literal with a conservative escape set (quotes,
/// backslashes, control characters and JS line separators).
static NSString *MoosJSStringLiteral(NSString *value) {
    NSString *text = value ?: @"";
    NSMutableString *out = [NSMutableString stringWithString:@"'"];
    for (NSUInteger i = 0; i < text.length; i++) {
        unichar c = [text characterAtIndex:i];
        switch (c) {
            case '\\': [out appendString:@"\\\\"]; break;
            case '\'': [out appendString:@"\\'"]; break;
            case '\n': [out appendString:@"\\n"]; break;
            case '\r': [out appendString:@"\\r"]; break;
            case '\t': [out appendString:@"\\t"]; break;
            case 0x2028: [out appendString:@"\\u2028"]; break;
            case 0x2029: [out appendString:@"\\u2029"]; break;
            default:
                if (c < 0x20) {
                    [out appendFormat:@"\\u%04x", (unsigned int)c];
                } else {
                    [out appendFormat:@"%C", c];
                }
                break;
        }
    }
    [out appendString:@"'"];
    return out;
}

#pragma mark - Weak script message proxy

/// WKUserContentController retains its message handlers; the proxy breaks the
/// retain cycle (the view controller is the real handler).
@interface MoosWeakScriptHandler : NSObject <WKScriptMessageHandler>
@property (nonatomic, weak, nullable) id<WKScriptMessageHandler> target;
@end

@implementation MoosWeakScriptHandler
- (void)userContentController:(WKUserContentController *)userContentController
      didReceiveScriptMessage:(WKScriptMessage *)message {
    id<WKScriptMessageHandler> target = self.target;
    if (target != nil) {
        [target userContentController:userContentController didReceiveScriptMessage:message];
    }
}
@end

#pragma mark - Small button/label helpers

@interface MoosFilledButton : UIButton
@end
@implementation MoosFilledButton
- (void)setHighlighted:(BOOL)highlighted {
    [super setHighlighted:highlighted];
    self.backgroundColor = highlighted ? MoosColor(kMoosGreenDeep) : MoosColor(kMoosGreen);
}
@end

@interface MoosWebOutlineButton : UIButton
@end
@implementation MoosWebOutlineButton
- (void)setHighlighted:(BOOL)highlighted {
    [super setHighlighted:highlighted];
    self.backgroundColor = highlighted ? MoosColor(kMoosPaperAlt) : [UIColor whiteColor];
}
@end

#pragma mark - WebViewController

@interface WebViewController () <
    WKNavigationDelegate,
    WKUIDelegate,
    WKScriptMessageHandler,
    WKDownloadDelegate,
    UIImagePickerControllerDelegate,
    UINavigationControllerDelegate,
    PHPickerViewControllerDelegate,
    UIDocumentPickerDelegate,
    UIAdaptivePresentationControllerDelegate
>

// Chrome
@property (nonatomic, strong) UIView *topBar;
@property (nonatomic, strong) UIButton *backButton;
@property (nonatomic, strong) UIButton *settingsButton;
@property (nonatomic, strong) UILabel *titleLabel;
@property (nonatomic, strong) UIProgressView *progressView;

// Web
@property (nonatomic, strong) WKWebView *webView;

// Error overlay
@property (nonatomic, strong) UIView *errorView;
@property (nonatomic, strong) UILabel *errorTitleLabel;
@property (nonatomic, strong) UILabel *errorDetailLabel;
@property (nonatomic, strong) UILabel *errorHintLabel;
@property (nonatomic, assign) BOOL errorViewVisible;

// Toast
@property (nonatomic, strong, nullable) UIView *toastContainer;
@property (nonatomic, strong, nullable) UILabel *toastLabel;

// State
@property (nonatomic, copy) NSString *serverURL;
@property (nonatomic, assign) BOOL didAutoPrompt;
@property (nonatomic, assign) BOOL allowsMultipleUpload;
@property (nonatomic, copy, nullable) void (^pendingOpenPanelCompletion)(NSArray<NSURL *> * _Nullable URLs);

// Downloads (WKDownload path)
@property (nonatomic, strong, nullable) WKDownload *activeDownload;
@property (nonatomic, strong, nullable) NSURL *activeDownloadDestination;

// Push (MOSS PUSH v1): APNs device-token upload + foreground local fallback
@property (nonatomic, assign) BOOL pageReady;
@property (nonatomic, strong, nullable) NSDictionary *pushConfig;
@property (nonatomic, assign) BOOL apnsReady;
@property (nonatomic, assign) BOOL pushStateValid;
@property (nonatomic, copy, nullable) NSString *lastPushError;

- (nullable NSDictionary *)storedPushConfig;
- (nullable NSDictionary *)activePushConfig;
- (void)savePushConfig:(nullable NSDictionary *)config;
- (NSDictionary *)sanitizedPushConfig:(NSDictionary *)raw;
- (void)handlePushStartWithBody:(NSDictionary *)body;
- (void)handlePushStop;
- (void)handlePushForegroundNotifyWithBody:(NSDictionary *)body;
- (void)pushDeviceTokenReceived:(NSNotification *)note;
- (void)pushRegistrationFailed:(NSNotification *)note;
- (void)reportPushState:(BOOL)ready error:(nullable NSString *)error;
- (void)evaluatePushState;
- (NSString *)openConversationScriptForId:(NSString *)conversationId;
- (void)deliverPendingConversationIfAny;

@end

@implementation WebViewController

#pragma mark - Lifecycle

- (instancetype)init {
    self = [super initWithNibName:nil bundle:nil];
    if (self) {
        _serverURL = MoosCurrentServerURL();
        _allowsMultipleUpload = NO;
    }
    return self;
}

- (void)viewDidLoad {
    [super viewDidLoad];
    self.view.backgroundColor = MoosColor(kMoosPaper);

    [self buildTopBar];
    [self buildWebView];
    [self buildErrorView];

    NSNotificationCenter *notificationCenter = [NSNotificationCenter defaultCenter];
    [notificationCenter addObserver:self
                           selector:@selector(pushDeviceTokenReceived:)
                               name:MOOS_PUSH_DEVICE_TOKEN_NOTIFICATION
                             object:nil];
    [notificationCenter addObserver:self
                           selector:@selector(pushRegistrationFailed:)
                               name:MOOS_PUSH_REGISTRATION_FAILED_NOTIFICATION
                             object:nil];

    [self.webView addObserver:self forKeyPath:@"estimatedProgress" options:NSKeyValueObservingOptionNew context:kMoosKVOContext];
    [self.webView addObserver:self forKeyPath:@"canGoBack" options:NSKeyValueObservingOptionNew context:kMoosKVOContext];
    [self.webView addObserver:self forKeyPath:@"title" options:NSKeyValueObservingOptionNew context:kMoosKVOContext];

    [self loadServerURL];
}

- (void)viewDidAppear:(BOOL)animated {
    [super viewDidAppear:animated];
    if (!self.didAutoPrompt && ![[NSUserDefaults standardUserDefaults] boolForKey:MOOS_FIRST_RUN_KEY]) {
        self.didAutoPrompt = YES;
        [self presentSettingsAnimated:YES];
    }
    [self updateBackButton];
}

- (void)dealloc {
    [self.webView removeObserver:self forKeyPath:@"estimatedProgress" context:kMoosKVOContext];
    [self.webView removeObserver:self forKeyPath:@"canGoBack" context:kMoosKVOContext];
    [self.webView removeObserver:self forKeyPath:@"title" context:kMoosKVOContext];
    [[NSNotificationCenter defaultCenter] removeObserver:self];
}

- (UIStatusBarStyle)preferredStatusBarStyle {
    return UIStatusBarStyleDarkContent;
}

#pragma mark - Chrome

- (UIButton *)barButtonWithImage:(NSString *)systemName
                          action:(SEL)action
               accessibilityLabel:(NSString *)accessibilityLabel {
    UIButton *button = [UIButton buttonWithType:UIButtonTypeSystem];
    button.translatesAutoresizingMaskIntoConstraints = NO;
    UIImageSymbolConfiguration *symbolConfig = [UIImageSymbolConfiguration configurationWithPointSize:14
                                                                                              weight:UIImageSymbolWeightSemibold];
    UIImage *image = [UIImage systemImageNamed:systemName withConfiguration:symbolConfig];
    [button setImage:image forState:UIControlStateNormal];
    button.tintColor = MoosColor(kMoosInk);
    button.backgroundColor = MoosColor(kMoosPaperAlt);
    button.layer.cornerRadius = 18;
    button.layer.cornerCurve = kCACornerCurveContinuous;
    button.accessibilityLabel = accessibilityLabel;
    [button addTarget:self action:action forControlEvents:UIControlEventTouchUpInside];
    [NSLayoutConstraint activateConstraints:@[
        [button.widthAnchor constraintEqualToConstant:36],
        [button.heightAnchor constraintEqualToConstant:36],
    ]];
    return button;
}

- (void)buildTopBar {
    UIView *bar = [[UIView alloc] init];
    bar.translatesAutoresizingMaskIntoConstraints = NO;
    bar.backgroundColor = MoosColor(kMoosPaper);
    [self.view addSubview:bar];
    self.topBar = bar;

    [NSLayoutConstraint activateConstraints:@[
        [bar.topAnchor constraintEqualToAnchor:self.view.topAnchor],
        [bar.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor],
        [bar.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor],
        [bar.bottomAnchor constraintEqualToAnchor:self.view.safeAreaLayoutGuide.topAnchor constant:42],
    ]];

    UIButton *back = [self barButtonWithImage:@"chevron.left"
                                       action:@selector(backTapped)
                            accessibilityLabel:@"返回上一页"];
    back.alpha = 0.0;
    back.enabled = NO;
    back.userInteractionEnabled = NO;
    [bar addSubview:back];
    self.backButton = back;

    UIButton *gear = [self barButtonWithImage:@"gearshape"
                                       action:@selector(settingsTapped)
                            accessibilityLabel:@"服务器设置"];
    [bar addSubview:gear];
    self.settingsButton = gear;

    UILabel *title = [[UILabel alloc] init];
    title.translatesAutoresizingMaskIntoConstraints = NO;
    title.text = kMoosBarTitleDefault;
    title.font = [UIFont systemFontOfSize:14.5 weight:UIFontWeightSemibold];
    title.textColor = MoosColor(kMoosInk);
    title.textAlignment = NSTextAlignmentCenter;
    title.lineBreakMode = NSLineBreakByTruncatingTail;
    title.userInteractionEnabled = YES;
    title.accessibilityLabel = @"标题，长按打开服务器设置";
    [title setContentCompressionResistancePriority:UILayoutPriorityDefaultLow forAxis:UILayoutConstraintAxisHorizontal];
    [bar addSubview:title];
    self.titleLabel = title;

    UILongPressGestureRecognizer *longPress = [[UILongPressGestureRecognizer alloc] initWithTarget:self
                                                                                           action:@selector(titleLongPressed:)];
    longPress.minimumPressDuration = 0.55;
    [title addGestureRecognizer:longPress];

    UIProgressView *progress = [[UIProgressView alloc] initWithProgressViewStyle:UIProgressViewStyleBar];
    progress.translatesAutoresizingMaskIntoConstraints = NO;
    progress.progressTintColor = MoosColor(kMoosGreen);
    progress.trackTintColor = [UIColor clearColor];
    progress.progress = 0.0;
    progress.hidden = YES;
    [bar addSubview:progress];
    self.progressView = progress;

    UIView *hairline = [[UIView alloc] init];
    hairline.translatesAutoresizingMaskIntoConstraints = NO;
    hairline.backgroundColor = MoosColor(kMoosLine);
    [bar addSubview:hairline];

    [NSLayoutConstraint activateConstraints:@[
        [back.leadingAnchor constraintEqualToAnchor:bar.leadingAnchor constant:8],
        [back.bottomAnchor constraintEqualToAnchor:bar.bottomAnchor constant:-3],

        [gear.trailingAnchor constraintEqualToAnchor:bar.trailingAnchor constant:-8],
        [gear.bottomAnchor constraintEqualToAnchor:bar.bottomAnchor constant:-3],

        [title.centerXAnchor constraintEqualToAnchor:bar.centerXAnchor],
        [title.centerYAnchor constraintEqualToAnchor:back.centerYAnchor],
        [title.leadingAnchor constraintGreaterThanOrEqualToAnchor:back.trailingAnchor constant:6],
        [title.trailingAnchor constraintLessThanOrEqualToAnchor:gear.leadingAnchor constant:-6],

        [progress.leadingAnchor constraintEqualToAnchor:bar.leadingAnchor],
        [progress.trailingAnchor constraintEqualToAnchor:bar.trailingAnchor],
        [progress.bottomAnchor constraintEqualToAnchor:bar.bottomAnchor],
        [progress.heightAnchor constraintEqualToConstant:2],

        [hairline.leadingAnchor constraintEqualToAnchor:bar.leadingAnchor],
        [hairline.trailingAnchor constraintEqualToAnchor:bar.trailingAnchor],
        [hairline.bottomAnchor constraintEqualToAnchor:bar.bottomAnchor],
        [hairline.heightAnchor constraintEqualToConstant:0.5],
    ]];
}

#pragma mark - Web view

- (void)buildWebView {
    WKWebViewConfiguration *configuration = [[WKWebViewConfiguration alloc] init];
    configuration.websiteDataStore = [WKWebsiteDataStore defaultDataStore];
    configuration.defaultWebpagePreferences.allowsContentJavaScript = YES;
    configuration.preferences.javaScriptCanOpenWindowsAutomatically = YES;
    configuration.allowsInlineMediaPlayback = YES;
    configuration.mediaTypesRequiringUserActionForPlayback = WKAudiovisualMediaTypeNone;
    configuration.suppressesIncrementalRendering = NO;

    WKUserContentController *controller = [[WKUserContentController alloc] init];
    MoosWeakScriptHandler *proxy = [[MoosWeakScriptHandler alloc] init];
    proxy.target = self;
    [controller addScriptMessageHandler:proxy name:kMoosBridgeName];

    NSString *bridgeSource = [NSString stringWithUTF8String:kMoosBridgeJS];
    if (bridgeSource.length > 0) {
        WKUserScript *script = [[WKUserScript alloc] initWithSource:bridgeSource
                                                        injectionTime:WKUserScriptInjectionTimeAtDocumentStart
                                                     forMainFrameOnly:NO];
        [controller addUserScript:script];
    }
    configuration.userContentController = controller;

    WKWebView *web = [[WKWebView alloc] initWithFrame:CGRectZero configuration:configuration];
    web.translatesAutoresizingMaskIntoConstraints = NO;
    web.navigationDelegate = self;
    web.UIDelegate = self;
    web.allowsBackForwardNavigationGestures = YES;
    web.allowsLinkPreview = YES;
    web.opaque = YES;
    web.backgroundColor = MoosColor(kMoosPaper);
    web.scrollView.backgroundColor = MoosColor(kMoosPaper);
    if (@available(iOS 15.0, *)) {
        web.underPageBackgroundColor = MoosColor(kMoosPaper);
    }
    [self.view addSubview:web];
    self.webView = web;

    [NSLayoutConstraint activateConstraints:@[
        [web.topAnchor constraintEqualToAnchor:self.topBar.bottomAnchor],
        [web.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor],
        [web.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor],
        [web.bottomAnchor constraintEqualToAnchor:self.view.bottomAnchor],
    ]];
}

#pragma mark - Error overlay

- (void)buildErrorView {
    UIView *overlay = [[UIView alloc] init];
    overlay.translatesAutoresizingMaskIntoConstraints = NO;
    overlay.backgroundColor = MoosColor(kMoosPaper);
    overlay.hidden = YES;
    [self.view addSubview:overlay];
    self.errorView = overlay;

    [NSLayoutConstraint activateConstraints:@[
        [overlay.topAnchor constraintEqualToAnchor:self.topBar.bottomAnchor],
        [overlay.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor],
        [overlay.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor],
        [overlay.bottomAnchor constraintEqualToAnchor:self.view.bottomAnchor],
    ]];

    UIView *iconWrap = [[UIView alloc] init];
    iconWrap.translatesAutoresizingMaskIntoConstraints = NO;
    iconWrap.backgroundColor = MoosColor(kMoosGreenPale);
    iconWrap.layer.cornerRadius = 32;
    [NSLayoutConstraint activateConstraints:@[
        [iconWrap.widthAnchor constraintEqualToConstant:64],
        [iconWrap.heightAnchor constraintEqualToConstant:64],
    ]];
    UIImageView *icon = [[UIImageView alloc] initWithImage:[UIImage systemImageNamed:@"wifi.exclamationmark"
                                                                  withConfiguration:[UIImageSymbolConfiguration configurationWithPointSize:26
                                                                                                                                        weight:UIImageSymbolWeightMedium]]];
    icon.translatesAutoresizingMaskIntoConstraints = NO;
    icon.tintColor = MoosColor(kMoosGreen);
    icon.contentMode = UIViewContentModeScaleAspectFit;
    [iconWrap addSubview:icon];
    [NSLayoutConstraint activateConstraints:@[
        [icon.centerXAnchor constraintEqualToAnchor:iconWrap.centerXAnchor],
        [icon.centerYAnchor constraintEqualToAnchor:iconWrap.centerYAnchor],
    ]];

    UILabel *errorTitle = [[UILabel alloc] init];
    errorTitle.translatesAutoresizingMaskIntoConstraints = NO;
    errorTitle.text = @"无法连接到服务器";
    errorTitle.font = [UIFont systemFontOfSize:18 weight:UIFontWeightSemibold];
    errorTitle.textColor = MoosColor(kMoosInk);
    errorTitle.textAlignment = NSTextAlignmentCenter;
    errorTitle.numberOfLines = 0;
    self.errorTitleLabel = errorTitle;

    UILabel *detail = [[UILabel alloc] init];
    detail.translatesAutoresizingMaskIntoConstraints = NO;
    detail.font = [UIFont systemFontOfSize:13.5];
    detail.textColor = MoosColor(kMoosInkSoft);
    detail.textAlignment = NSTextAlignmentCenter;
    detail.numberOfLines = 0;
    self.errorDetailLabel = detail;

    UILabel *hint = [[UILabel alloc] init];
    hint.translatesAutoresizingMaskIntoConstraints = NO;
    hint.font = [UIFont systemFontOfSize:11.5];
    hint.textColor = MoosColor(kMoosInkSoft);
    hint.textAlignment = NSTextAlignmentCenter;
    hint.numberOfLines = 0;
    self.errorHintLabel = hint;

    UIButton *retry = [self filledButtonWithTitle:@"重试" action:@selector(retryTapped)];
    UIButton *change = [self outlineButtonWithTitle:@"修改服务器地址" action:@selector(settingsTapped)];

    UIButton *safari = [UIButton buttonWithType:UIButtonTypeSystem];
    safari.translatesAutoresizingMaskIntoConstraints = NO;
    [safari setTitle:@"在 Safari 中打开当前地址" forState:UIControlStateNormal];
    [safari setTitleColor:MoosColor(kMoosGreen) forState:UIControlStateNormal];
    safari.titleLabel.font = [UIFont systemFontOfSize:13.5 weight:UIFontWeightMedium];
    [safari.heightAnchor constraintEqualToConstant:32].active = YES;
    [safari addTarget:self action:@selector(openInSafariTapped) forControlEvents:UIControlEventTouchUpInside];

    UIStackView *stack = [[UIStackView alloc] initWithArrangedSubviews:@[iconWrap, errorTitle, detail, hint, retry, change, safari]];
    stack.translatesAutoresizingMaskIntoConstraints = NO;
    stack.axis = UILayoutConstraintAxisVertical;
    stack.alignment = UIStackViewAlignmentCenter;
    stack.spacing = 12;
    [stack setCustomSpacing:16 afterView:iconWrap];
    [stack setCustomSpacing:14 afterView:detail];
    [stack setCustomSpacing:24 afterView:hint];
    [stack setCustomSpacing:10 afterView:retry];
    [stack setCustomSpacing:4 afterView:change];
    [overlay addSubview:stack];

    [NSLayoutConstraint activateConstraints:@[
        [stack.leadingAnchor constraintEqualToAnchor:overlay.leadingAnchor constant:32],
        [stack.trailingAnchor constraintEqualToAnchor:overlay.trailingAnchor constant:-32],
        [stack.centerYAnchor constraintEqualToAnchor:overlay.centerYAnchor constant:-24],
        [detail.widthAnchor constraintLessThanOrEqualToAnchor:stack.widthAnchor],
        [hint.widthAnchor constraintLessThanOrEqualToAnchor:stack.widthAnchor],
        [retry.widthAnchor constraintEqualToConstant:220],
        [change.widthAnchor constraintEqualToConstant:220],
    ]];
}

- (UIButton *)filledButtonWithTitle:(NSString *)title action:(SEL)action {
    MoosFilledButton *button = [MoosFilledButton buttonWithType:UIButtonTypeSystem];
    button.translatesAutoresizingMaskIntoConstraints = NO;
    [button setTitle:title forState:UIControlStateNormal];
    [button setTitleColor:[UIColor whiteColor] forState:UIControlStateNormal];
    button.titleLabel.font = [UIFont systemFontOfSize:16 weight:UIFontWeightSemibold];
    button.backgroundColor = MoosColor(kMoosGreen);
    button.layer.cornerRadius = 12;
    button.layer.cornerCurve = kCACornerCurveContinuous;
    [button.heightAnchor constraintEqualToConstant:48].active = YES;
    [button addTarget:self action:action forControlEvents:UIControlEventTouchUpInside];
    return button;
}

- (UIButton *)outlineButtonWithTitle:(NSString *)title action:(SEL)action {
    MoosWebOutlineButton *button = [MoosWebOutlineButton buttonWithType:UIButtonTypeSystem];
    button.translatesAutoresizingMaskIntoConstraints = NO;
    [button setTitle:title forState:UIControlStateNormal];
    [button setTitleColor:MoosColor(kMoosInk) forState:UIControlStateNormal];
    button.titleLabel.font = [UIFont systemFontOfSize:15 weight:UIFontWeightMedium];
    button.backgroundColor = [UIColor whiteColor];
    button.layer.cornerRadius = 12;
    button.layer.cornerCurve = kCACornerCurveContinuous;
    button.layer.borderWidth = 1.0;
    button.layer.borderColor = MoosColor(kMoosLine).CGColor;
    [button.heightAnchor constraintEqualToConstant:44].active = YES;
    [button addTarget:self action:action forControlEvents:UIControlEventTouchUpInside];
    return button;
}

- (void)showErrorWithTitle:(NSString *)title message:(NSString *)message {
    self.pageReady = NO;
    self.errorTitleLabel.text = title.length > 0 ? title : @"无法连接到服务器";
    self.errorDetailLabel.text = message;
    self.errorHintLabel.text = [NSString stringWithFormat:@"当前地址：%@", self.serverURL];
    self.errorView.hidden = NO;
    self.errorViewVisible = YES;
    [self.view bringSubviewToFront:self.errorView];
    if (self.toastContainer != nil) {
        [self.view bringSubviewToFront:self.toastContainer];
    }
}

- (void)hideError {
    if (!self.errorViewVisible) {
        return;
    }
    self.errorView.hidden = YES;
    self.errorViewVisible = NO;
}

- (void)retryTapped {
    [self hideError];
    NSURL *url = self.webView.URL;
    if (url == nil || url.scheme.length == 0 || [url.scheme.lowercaseString isEqualToString:@"about"]) {
        url = [NSURL URLWithString:self.serverURL];
    }
    if (url == nil) {
        [self showErrorWithTitle:@"服务器地址无效" message:@"请在设置中重新填写服务器地址。"];
        return;
    }
    [self.webView loadRequest:[NSURLRequest requestWithURL:url
                                                cachePolicy:NSURLRequestUseProtocolCachePolicy
                                            timeoutInterval:30]];
}

- (void)openInSafariTapped {
    NSURL *url = self.webView.URL;
    if (url == nil || [url.scheme.lowercaseString isEqualToString:@"about"]) {
        url = [NSURL URLWithString:self.serverURL];
    }
    [self openExternalURL:url];
}

#pragma mark - Navigation bar actions

- (void)backTapped {
    if (self.webView.canGoBack) {
        [self.webView goBack];
    }
}

- (void)settingsTapped {
    [self presentSettingsAnimated:YES];
}

- (void)titleLongPressed:(UILongPressGestureRecognizer *)recognizer {
    if (recognizer.state == UIGestureRecognizerStateBegan) {
        [self presentSettingsAnimated:YES];
    }
}

- (void)updateBackButton {
    BOOL canGoBack = self.webView.canGoBack;
    self.backButton.enabled = canGoBack;
    self.backButton.userInteractionEnabled = canGoBack;
    CGFloat targetAlpha = canGoBack ? 1.0 : 0.0;
    if (fabs(self.backButton.alpha - targetAlpha) > 0.001) {
        [UIView animateWithDuration:0.18 animations:^{
            self.backButton.alpha = targetAlpha;
        }];
    }
}

#pragma mark - Server URL & settings

- (void)loadServerURL {
    [self hideError];
    NSString *raw = self.serverURL.length > 0 ? self.serverURL : MoosCurrentServerURL();
    NSURL *url = [NSURL URLWithString:raw];
    if (url == nil || url.host.length == 0) {
        [self showErrorWithTitle:@"服务器地址无效" message:@"请在设置中重新填写服务器地址。"];
        return;
    }
    NSURLRequest *request = [NSURLRequest requestWithURL:url
                                             cachePolicy:NSURLRequestUseProtocolCachePolicy
                                         timeoutInterval:30];
    [self.webView loadRequest:request];
}

- (void)applyServerURL:(NSString *)urlString {
    self.serverURL = urlString;
    NSUserDefaults *defaults = [NSUserDefaults standardUserDefaults];
    [defaults setObject:urlString forKey:MOOS_SERVER_URL_KEY];
    [defaults setBool:YES forKey:MOOS_FIRST_RUN_KEY];
    [defaults synchronize];
    [self loadServerURL];
}

- (void)presentSettingsAnimated:(BOOL)animated {
    if (self.presentedViewController != nil || self.isBeingDismissed) {
        return;
    }
    BOOL firstRun = ![[NSUserDefaults standardUserDefaults] boolForKey:MOOS_FIRST_RUN_KEY];
    SettingsViewController *settings = [[SettingsViewController alloc] init];
    settings.firstRun = firstRun;
    settings.initialURL = self.serverURL.length > 0 ? self.serverURL : MoosCurrentServerURL();

    __weak typeof(self) weakSelf = self;
    settings.onSave = ^(NSString *normalizedURL) {
        WebViewController *strongSelf = weakSelf;
        if (strongSelf == nil) { return; }
        [strongSelf dismissViewControllerAnimated:YES completion:^{
            [strongSelf applyServerURL:normalizedURL];
        }];
    };
    settings.onCancel = ^{
        WebViewController *strongSelf = weakSelf;
        if (strongSelf == nil) { return; }
        [strongSelf dismissViewControllerAnimated:YES completion:nil];
    };
    settings.onClearData = ^{
        WebViewController *strongSelf = weakSelf;
        if (strongSelf == nil) { return; }
        [strongSelf dismissViewControllerAnimated:YES completion:^{
            [strongSelf clearWebsiteDataAndReload];
        }];
    };

    settings.modalPresentationStyle = UIModalPresentationPageSheet;
    UISheetPresentationController *sheet = settings.sheetPresentationController;
    if (sheet != nil) {
        if (firstRun) {
            sheet.detents = @[UISheetPresentationControllerDetent.largeDetent];
        } else {
            sheet.detents = @[UISheetPresentationControllerDetent.mediumDetent,
                              UISheetPresentationControllerDetent.largeDetent];
            sheet.selectedDetentIdentifier = UISheetPresentationControllerDetentIdentifierMedium;
        }
        sheet.prefersGrabberVisible = YES;
        sheet.preferredCornerRadius = 22;
        sheet.prefersScrollingExpandsWhenScrolledToEdge = NO;
        sheet.prefersEdgeAttachedInCompactHeight = YES;
    }

    [self presentViewController:settings animated:animated completion:^{
        settings.presentationController.delegate = self;
    }];
}

- (void)presentationControllerDidDismiss:(UIPresentationController *)presentationController {
    // First-run sheet dismissed by swipe: accept the default server address.
    if (![[NSUserDefaults standardUserDefaults] boolForKey:MOOS_FIRST_RUN_KEY]) {
        NSUserDefaults *defaults = [NSUserDefaults standardUserDefaults];
        [defaults setBool:YES forKey:MOOS_FIRST_RUN_KEY];
        [defaults setObject:self.serverURL forKey:MOOS_SERVER_URL_KEY];
        [defaults synchronize];
        [self loadServerURL];
    }
}

- (void)clearWebsiteDataAndReload {
    WKWebsiteDataStore *store = self.webView.configuration.websiteDataStore;
    __weak typeof(self) weakSelf = self;

    [store.httpCookieStore getAllCookies:^(NSArray<NSHTTPCookie *> *cookies) {
        for (NSHTTPCookie *cookie in cookies) {
            [store.httpCookieStore deleteCookie:cookie completionHandler:nil];
        }
    }];
    [[NSHTTPCookieStorage sharedHTTPCookieStorage] removeCookiesSinceDate:[NSDate dateWithTimeIntervalSince1970:0]];
    [[NSURLCache sharedURLCache] removeAllCachedResponses];

    [store removeDataOfTypes:[WKWebsiteDataStore allWebsiteDataTypes]
               modifiedSince:[NSDate dateWithTimeIntervalSince1970:0]
           completionHandler:^{
        dispatch_async(dispatch_get_main_queue(), ^{
            WebViewController *strongSelf = weakSelf;
            if (strongSelf == nil) { return; }
            [strongSelf showToast:@"已清除网站数据与缓存"];
            [strongSelf loadServerURL];
        });
    }];
}

#pragma mark - Toast

- (void)showToast:(NSString *)message {
    if (message.length == 0) {
        return;
    }
    if (self.toastContainer == nil) {
        UIView *container = [[UIView alloc] init];
        container.translatesAutoresizingMaskIntoConstraints = NO;
        container.backgroundColor = [UIColor colorWithWhite:0.08 alpha:0.92];
        container.layer.cornerRadius = 18;
        container.layer.cornerCurve = kCACornerCurveContinuous;
        container.layer.masksToBounds = YES;
        container.userInteractionEnabled = NO;
        container.alpha = 0.0;
        [self.view addSubview:container];

        UILabel *label = [[UILabel alloc] init];
        label.translatesAutoresizingMaskIntoConstraints = NO;
        label.font = [UIFont systemFontOfSize:13.5 weight:UIFontWeightMedium];
        label.textColor = [UIColor whiteColor];
        label.textAlignment = NSTextAlignmentCenter;
        label.numberOfLines = 0;
        [container addSubview:label];

        [NSLayoutConstraint activateConstraints:@[
            [container.centerXAnchor constraintEqualToAnchor:self.view.centerXAnchor],
            [container.bottomAnchor constraintEqualToAnchor:self.view.safeAreaLayoutGuide.bottomAnchor constant:-20],
            [container.leadingAnchor constraintGreaterThanOrEqualToAnchor:self.view.leadingAnchor constant:24],
            [container.trailingAnchor constraintLessThanOrEqualToAnchor:self.view.trailingAnchor constant:-24],

            [label.topAnchor constraintEqualToAnchor:container.topAnchor constant:9],
            [label.bottomAnchor constraintEqualToAnchor:container.bottomAnchor constant:-9],
            [label.leadingAnchor constraintEqualToAnchor:container.leadingAnchor constant:16],
            [label.trailingAnchor constraintEqualToAnchor:container.trailingAnchor constant:-16],
        ]];
        self.toastContainer = container;
        self.toastLabel = label;
    }
    self.toastLabel.text = message;
    [self.view bringSubviewToFront:self.toastContainer];
    [UIView animateWithDuration:0.18 animations:^{
        self.toastContainer.alpha = 1.0;
    }];
    [NSObject cancelPreviousPerformRequestsWithTarget:self selector:@selector(hideToast) object:nil];
    [self performSelector:@selector(hideToast) withObject:nil afterDelay:2.6];
}

- (void)hideToast {
    [UIView animateWithDuration:0.28 animations:^{
        self.toastContainer.alpha = 0.0;
    }];
}

#pragma mark - URL classification

- (NSInteger)effectivePortForURL:(NSURL *)url {
    NSNumber *port = url.port;
    if (port != nil) {
        return port.integerValue;
    }
    NSString *scheme = url.scheme.lowercaseString ?: @"";
    if ([scheme isEqualToString:@"https"]) { return 443; }
    if ([scheme isEqualToString:@"http"]) { return 80; }
    return -1;
}

- (BOOL)host:(NSString *)hostA matchesHost:(NSString *)hostB {
    if (hostA.length == 0 || hostB.length == 0) {
        return NO;
    }
    return [hostA.lowercaseString isEqualToString:hostB.lowercaseString];
}

- (BOOL)isServerHost:(NSString *)host {
    NSURL *server = [NSURL URLWithString:self.serverURL];
    if (server == nil) {
        return NO;
    }
    return [self host:host matchesHost:server.host];
}

- (BOOL)isServerURL:(NSURL *)url {
    NSURL *server = [NSURL URLWithString:self.serverURL];
    if (server == nil || url == nil) {
        return NO;
    }
    if (![self host:url.host matchesHost:server.host]) {
        return NO;
    }
    return [self effectivePortForURL:url] == [self effectivePortForURL:server];
}

- (BOOL)isSameHostAsCurrent:(NSURL *)url {
    NSURL *current = self.webView.URL;
    if (current == nil || url == nil) {
        return NO;
    }
    if (![self host:url.host matchesHost:current.host]) {
        return NO;
    }
    return [self effectivePortForURL:url] == [self effectivePortForURL:current];
}

- (void)openExternalURL:(NSURL *)url {
    if (url == nil) {
        return;
    }
    UIApplication *application = [UIApplication sharedApplication];
    if ([application canOpenURL:url]) {
        __weak typeof(self) weakSelf = self;
        [application openURL:url options:@{} completionHandler:^(BOOL success) {
            if (!success) {
                dispatch_async(dispatch_get_main_queue(), ^{
                    [weakSelf showToast:@"无法打开该链接"];
                });
            }
        }];
    } else {
        [self showToast:@"未安装可打开此链接的应用"];
    }
}

#pragma mark - WKNavigationDelegate

- (void)webView:(WKWebView *)webView
    decidePolicyForNavigationAction:(WKNavigationAction *)navigationAction
                         preferences:(WKWebpagePreferences *)preferences
                   decisionHandler:(void (^)(WKNavigationActionPolicy, WKWebpagePreferences *))decisionHandler {
    NSURL *url = navigationAction.request.URL;
    if (url == nil) {
        decisionHandler(WKNavigationActionPolicyCancel, preferences);
        return;
    }
    NSString *scheme = url.scheme.lowercaseString ?: @"";
    BOOL isHTTP = [scheme isEqualToString:@"http"] || [scheme isEqualToString:@"https"];
    WKNavigationActionPolicy policy = WKNavigationActionPolicyAllow;

    if (navigationAction.targetFrame == nil) {
        // target=_blank / window.open: no second WKWebView in this shell.
        policy = WKNavigationActionPolicyCancel;
        if (isHTTP && ([self isServerURL:url] || [self isSameHostAsCurrent:url])) {
            NSURLRequest *request = navigationAction.request;
            dispatch_async(dispatch_get_main_queue(), ^{
                [webView loadRequest:request];
            });
        } else {
            [self openExternalURL:url];
        }
    } else if (!navigationAction.targetFrame.isMainFrame) {
        // Sub frame (iframe) navigation: leave it to the page.
        policy = WKNavigationActionPolicyAllow;
    } else if (isHTTP) {
        BOOL linkClick = navigationAction.navigationType == WKNavigationTypeLinkActivated;
        if (linkClick && ![self isServerURL:url] && ![self isSameHostAsCurrent:url]) {
            // User clicked an external link: hand it to Safari / the system.
            policy = WKNavigationActionPolicyCancel;
            [self openExternalURL:url];
        } else {
            policy = WKNavigationActionPolicyAllow;
        }
    } else if ([scheme isEqualToString:@"about"] ||
               [scheme isEqualToString:@"blob"] ||
               [scheme isEqualToString:@"data"] ||
               [scheme isEqualToString:@"javascript"] ||
               [scheme isEqualToString:@"file"]) {
        policy = WKNavigationActionPolicyAllow;
    } else {
        // tel:, mailto:, sms:, whatsapp:, weixin:, ...
        policy = WKNavigationActionPolicyCancel;
        [self openExternalURL:url];
    }
    decisionHandler(policy, preferences != nil ? preferences : [[WKWebpagePreferences alloc] init]);
}

- (void)webView:(WKWebView *)webView
    decidePolicyForNavigationResponse:(WKNavigationResponse *)navigationResponse
                     decisionHandler:(void (^)(WKNavigationResponsePolicy))decisionHandler {
    if (!navigationResponse.isForMainFrame) {
        decisionHandler(WKNavigationResponsePolicyAllow);
        return;
    }
    NSURLResponse *response = navigationResponse.response;
    NSString *mime = response.MIMEType.lowercaseString ?: @"";
    NSString *baseMime = [[mime componentsSeparatedByString:@";"] firstObject] ?: @"";

    NSString *disposition = @"";
    if ([response isKindOfClass:[NSHTTPURLResponse class]]) {
        NSDictionary *headers = [(NSHTTPURLResponse *)response allHeaderFields];
        for (NSString *key in headers) {
            if ([key isKindOfClass:[NSString class]] &&
                [key.lowercaseString isEqualToString:@"content-disposition"]) {
                id value = headers[key];
                if ([value isKindOfClass:[NSString class]]) {
                    disposition = [(NSString *)value lowercaseString];
                }
                break;
            }
        }
    }
    BOOL isAttachment = [disposition containsString:@"attachment"];
    BOOL isDownloadMime = [baseMime isEqualToString:@"text/csv"] ||
                          [baseMime isEqualToString:@"application/csv"] ||
                          [baseMime isEqualToString:@"application/zip"] ||
                          [baseMime isEqualToString:@"application/vnd.ms-excel"] ||
                          [baseMime isEqualToString:@"application/octet-stream"];

    if (isAttachment || !navigationResponse.canShowMIMEType || isDownloadMime) {
        decisionHandler(WKNavigationResponsePolicyDownload);
    } else {
        decisionHandler(WKNavigationResponsePolicyAllow);
    }
}

- (void)webView:(WKWebView *)webView
    navigationResponse:(WKNavigationResponse *)navigationResponse
     didBecomeDownload:(WKDownload *)download API_AVAILABLE(ios(14.5)) {
    download.delegate = self;
    self.activeDownload = download;
    self.activeDownloadDestination = nil;
}

- (void)webView:(WKWebView *)webView didStartProvisionalNavigation:(WKNavigation *)navigation {
    self.pageReady = NO;
    [self hideError];
}

- (void)webView:(WKWebView *)webView didCommitNavigation:(WKNavigation *)navigation {
    [self hideError];
}

- (void)webView:(WKWebView *)webView didFinishNavigation:(WKNavigation *)navigation {
    [self hideError];
    [self updateBackButton];
    self.progressView.progress = 1.0;
    self.progressView.hidden = YES;
    self.pageReady = YES;
    // Deliver a conversation id from a notification tap (cold start or a tap
    // that arrived while this page was still loading), then re-publish the
    // push state in case the token finished uploading before the page loaded.
    [self deliverPendingConversationIfAny];
    if (self.pushStateValid) {
        [self evaluatePushState];
    }
}

- (void)webView:(WKWebView *)webView didFailProvisionalNavigation:(WKNavigation *)navigation withError:(NSError *)error {
    if ([self isIgnorableNavigationError:error]) {
        return;
    }
    [self showErrorWithTitle:@"无法连接到服务器" message:[self friendlyMessageForError:error]];
}

- (void)webView:(WKWebView *)webView didFailNavigation:(WKNavigation *)navigation withError:(NSError *)error {
    if ([self isIgnorableNavigationError:error]) {
        return;
    }
    [self showErrorWithTitle:@"加载失败" message:[self friendlyMessageForError:error]];
}

- (void)webViewWebContentProcessDidTerminate:(WKWebView *)webView {
    [self showErrorWithTitle:@"页面已停止运行"
                     message:@"网页渲染进程意外终止，点击「重试」重新加载。"];
}

#pragma mark - Navigation error helpers

- (BOOL)isIgnorableNavigationError:(NSError *)error {
    if ([error.domain isEqualToString:NSURLErrorDomain] && error.code == NSURLErrorCancelled) {
        return YES;
    }
    // WKErrorCodeFrameLoadInterruptedByPolicyChange (102): a navigation turned into a download
    // or was cancelled by our own decidePolicy callbacks.
    if ([error.domain isEqualToString:WKErrorDomain] && error.code == 102) {
        return YES;
    }
    if ([error.domain isEqualToString:@"WebKitErrorDomain"] && error.code == 102) {
        return YES;
    }
    return NO;
}

- (NSString *)friendlyMessageForError:(NSError *)error {
    if ([error.domain isEqualToString:NSURLErrorDomain]) {
        switch (error.code) {
            case NSURLErrorNotConnectedToInternet:
                return @"设备未连接网络，请检查 Wi-Fi 或蜂窝网络后重试。";
            case NSURLErrorCannotFindHost:
                return @"找不到服务器，请检查服务器地址是否填写正确。";
            case NSURLErrorCannotConnectToHost:
                return @"无法连接到服务器，请确认服务已启动并且地址和端口可从本机访问。";
            case NSURLErrorTimedOut:
                return @"连接超时，请检查网络或服务器状态后重试。";
            case NSURLErrorNetworkConnectionLost:
                return @"网络连接中断，请重试。";
            case NSURLErrorSecureConnectionFailed:
            case NSURLErrorServerCertificateUntrusted:
            case NSURLErrorServerCertificateHasBadDate:
            case NSURLErrorServerCertificateHasUnknownRoot:
            case NSURLErrorServerCertificateNotYetValid:
            case NSURLErrorClientCertificateRejected:
            case NSURLErrorClientCertificateRequired:
                return @"HTTPS 证书校验失败。如果是自建服务器，可在设置中改用 http:// 地址。";
            case NSURLErrorAppTransportSecurityRequiresSecureConnection:
                return @"系统安全策略阻止了明文连接，请改用 https:// 地址。";
            default:
                break;
        }
    }
    NSString *description = error.localizedDescription;
    if (description.length > 0) {
        return description;
    }
    return @"加载失败，请稍后重试。";
}

#pragma mark - WKDownloadDelegate

- (void)download:(WKDownload *)download
    decideDestinationUsingResponse:(NSURLResponse *)response
                 suggestedFilename:(NSString *)suggestedFilename
               completionHandler:(void (^)(NSURL * _Nullable destination))completionHandler {
    NSString *safeName = [self sanitizedFilename:suggestedFilename mime:response.MIMEType];
    NSURL *directory = [self downloadsDirectory];
    NSURL *destination = [self uniqueDestinationForFilename:safeName inDirectory:directory];
    self.activeDownloadDestination = destination;
    completionHandler(destination);
}

- (void)downloadDidFinish:(WKDownload *)download {
    NSURL *destination = self.activeDownloadDestination;
    self.activeDownload = nil;
    self.activeDownloadDestination = nil;
    if (destination != nil) {
        [self handleFinishedDownloadAtURL:destination];
    }
}

- (void)download:(WKDownload *)download didFailWithError:(NSError *)error {
    self.activeDownload = nil;
    self.activeDownloadDestination = nil;
    if ([error.domain isEqualToString:NSURLErrorDomain] && error.code == NSURLErrorCancelled) {
        [self showToast:@"下载已取消"];
        return;
    }
    [self showToast:[NSString stringWithFormat:@"下载失败：%@", error.localizedDescription ?: @"未知错误"]];
}

#pragma mark - Upload (input[type=file])

/// Not declared for iOS in the iOS 16.5 SDK headers (macOS-only there), but
/// WebKit on iOS has called this optional delegate method since iOS 8 and made
/// it public with WKOpenPanelParameters in iOS 18.4. Implementing the selector
/// with the same signature works across iOS 15+.
- (void)webView:(WKWebView *)webView
    runOpenPanelWithParameters:(WKOpenPanelParameters *)parameters
              initiatedByFrame:(WKFrameInfo *)frame
             completionHandler:(void (^)(NSArray<NSURL *> * _Nullable URLs))completionHandler {
    BOOL allowsMultiple = NO;
    @try {
        SEL getter = NSSelectorFromString(@"allowsMultipleSelection");
        if (parameters != nil && [(NSObject *)parameters respondsToSelector:getter]) {
            BOOL (*implementation)(id, SEL) = (BOOL (*)(id, SEL))[(NSObject *)parameters methodForSelector:getter];
            if (implementation != NULL) {
                allowsMultiple = implementation(parameters, getter);
            }
        }
    } @catch (NSException *exception) {
        allowsMultiple = NO;
    }
    self.allowsMultipleUpload = allowsMultiple;

    if (self.pendingOpenPanelCompletion != nil) {
        void (^stale)(NSArray<NSURL *> * _Nullable) = self.pendingOpenPanelCompletion;
        self.pendingOpenPanelCompletion = nil;
        if (stale != nil) {
            stale(nil);
        }
    }
    self.pendingOpenPanelCompletion = [completionHandler copy];

    UIAlertController *sheet = [UIAlertController alertControllerWithTitle:@"选择上传方式"
                                                                   message:allowsMultiple ? @"可一次选择多个文件" : nil
                                                            preferredStyle:UIAlertControllerStyleActionSheet];
    __weak typeof(self) weakSelf = self;
    if ([UIImagePickerController isSourceTypeAvailable:UIImagePickerControllerSourceTypeCamera]) {
        [sheet addAction:[UIAlertAction actionWithTitle:@"拍照" style:UIAlertActionStyleDefault handler:^(UIAlertAction *action) {
            [weakSelf pickFromCamera];
        }]];
    }
    [sheet addAction:[UIAlertAction actionWithTitle:@"从相册选择" style:UIAlertActionStyleDefault handler:^(UIAlertAction *action) {
        [weakSelf pickFromPhotoLibrary];
    }]];
    [sheet addAction:[UIAlertAction actionWithTitle:@"选择文件" style:UIAlertActionStyleDefault handler:^(UIAlertAction *action) {
        [weakSelf pickFromDocuments];
    }]];
    [sheet addAction:[UIAlertAction actionWithTitle:@"取消" style:UIAlertActionStyleCancel handler:^(UIAlertAction *action) {
        [weakSelf finishOpenPanelWithURLs:nil];
    }]];

    UIViewController *presenter = [self topPresenter];
    if (![self canPresentOn:presenter]) {
        [self finishOpenPanelWithURLs:nil];
        return;
    }
    [self configurePopoverForController:sheet presenter:presenter];
    [presenter presentViewController:sheet animated:YES completion:nil];
    (void)webView;
    (void)frame;
}

- (void)finishOpenPanelWithURLs:(NSArray<NSURL *> *)urls {
    void (^completion)(NSArray<NSURL *> * _Nullable) = self.pendingOpenPanelCompletion;
    self.pendingOpenPanelCompletion = nil;
    if (completion != nil) {
        completion(urls.count > 0 ? urls : nil);
    }
}

- (void)pickFromCamera {
    if (![UIImagePickerController isSourceTypeAvailable:UIImagePickerControllerSourceTypeCamera]) {
        [self finishOpenPanelWithURLs:nil];
        [self showToast:@"当前设备不支持拍照"];
        return;
    }
    UIImagePickerController *picker = [[UIImagePickerController alloc] init];
    picker.sourceType = UIImagePickerControllerSourceTypeCamera;
    picker.allowsEditing = NO;
    picker.delegate = self;
    picker.modalPresentationStyle = UIModalPresentationFullScreen;
    __weak typeof(self) weakSelf = self;
    dispatch_async(dispatch_get_main_queue(), ^{
        [weakSelf presentPicker:picker];
    });
}

/// Helper to present a picker from the top-most controller. (kept separate so
/// the async dispatch above stays readable)
- (void)presentPicker:(UIViewController *)picker {
    if (picker == nil) {
        return;
    }
    UIViewController *presenter = [self topPresenter];
    if (![self canPresentOn:presenter]) {
        [self finishOpenPanelWithURLs:nil];
        return;
    }
    [presenter presentViewController:picker animated:YES completion:nil];
}

- (void)pickFromPhotoLibrary {
    PHPickerConfiguration *configuration = [[PHPickerConfiguration alloc] init];
    configuration.filter = [PHPickerFilter anyFilterMatchingSubfilters:@[
        [PHPickerFilter imagesFilter],
        [PHPickerFilter videosFilter],
    ]];
    configuration.selectionLimit = self.allowsMultipleUpload ? 0 : 1;
    PHPickerViewController *picker = [[PHPickerViewController alloc] initWithConfiguration:configuration];
    picker.delegate = self;
    __weak typeof(self) weakSelf = self;
    dispatch_async(dispatch_get_main_queue(), ^{
        [weakSelf presentPicker:picker];
    });
}

- (void)pickFromDocuments {
    UIDocumentPickerViewController *picker = [[UIDocumentPickerViewController alloc]
        initForOpeningContentTypes:@[UTTypeItem]
                           asCopy:YES];
    picker.delegate = self;
    picker.allowsMultipleSelection = self.allowsMultipleUpload;
    __weak typeof(self) weakSelf = self;
    dispatch_async(dispatch_get_main_queue(), ^{
        [weakSelf presentPicker:picker];
    });
}

- (BOOL)canPresentOn:(UIViewController *)presenter {
    if (presenter == nil) {
        return NO;
    }
    if (presenter.presentedViewController != nil || presenter.isBeingDismissed) {
        return NO;
    }
    if ([presenter isKindOfClass:[UIAlertController class]] ||
        [presenter isKindOfClass:[PHPickerViewController class]] ||
        [presenter isKindOfClass:[UIDocumentPickerViewController class]] ||
        [presenter isKindOfClass:[UIImagePickerController class]] ||
        [presenter isKindOfClass:[UIActivityViewController class]]) {
        return NO;
    }
    return YES;
}

- (void)configurePopoverForController:(UIViewController *)controller presenter:(UIViewController *)presenter {
    UIView *sourceView = presenter.view;
    if (sourceView == nil) {
        return;
    }
    controller.popoverPresentationController.sourceView = sourceView;
    controller.popoverPresentationController.sourceRect = CGRectMake(CGRectGetMidX(sourceView.bounds),
                                                                     CGRectGetMidY(sourceView.bounds), 1, 1);
    controller.popoverPresentationController.permittedArrowDirections = 0;
}

#pragma mark - UIImagePickerControllerDelegate (camera)

- (void)imagePickerController:(UIImagePickerController *)picker
    didFinishPickingMediaWithInfo:(NSDictionary<UIImagePickerControllerInfoKey, id> *)info {
    __weak typeof(self) weakSelf = self;
    [picker dismissViewControllerAnimated:YES completion:^{
        WebViewController *strongSelf = weakSelf;
        if (strongSelf == nil) { return; }
        NSURL *fileURL = nil;
        UIImage *image = info[UIImagePickerControllerOriginalImage];
        if (image != nil) {
            NSData *jpeg = UIImageJPEGRepresentation(image, 0.9);
            NSString *extension = @"jpg";
            if (jpeg == nil) {
                jpeg = UIImagePNGRepresentation(image);
                extension = @"png";
            }
            if (jpeg != nil) {
                NSString *name = [NSString stringWithFormat:@"photo-%llu.%@",
                                  (unsigned long long)([[NSDate date] timeIntervalSince1970] * 1000.0),
                                  extension];
                fileURL = [strongSelf writeUploadData:jpeg filename:name];
            }
        }
        if (fileURL != nil) {
            [strongSelf finishOpenPanelWithURLs:@[fileURL]];
        } else {
            [strongSelf finishOpenPanelWithURLs:nil];
            [strongSelf showToast:@"拍照失败，请重试"];
        }
    }];
}

- (void)imagePickerControllerDidCancel:(UIImagePickerController *)picker {
    __weak typeof(self) weakSelf = self;
    [picker dismissViewControllerAnimated:YES completion:^{
        [weakSelf finishOpenPanelWithURLs:nil];
    }];
}

#pragma mark - PHPickerViewControllerDelegate (photo library)

- (void)picker:(PHPickerViewController *)picker didFinishPicking:(NSArray<PHPickerResult *> *)results {
    [picker dismissViewControllerAnimated:YES completion:nil];
    if (results.count == 0) {
        [self finishOpenPanelWithURLs:nil];
        return;
    }
    NSMutableArray<NSURL *> *collected = [NSMutableArray array];
    dispatch_group_t group = dispatch_group_create();
    __weak typeof(self) weakSelf = self;
    for (PHPickerResult *result in results) {
        NSItemProvider *provider = result.itemProvider;
        if (provider == nil) {
            continue;
        }
        NSString *typeIdentifier = provider.registeredTypeIdentifiers.firstObject ?: @"public.data";
        dispatch_group_enter(group);
        [provider loadFileRepresentationForTypeIdentifier:typeIdentifier
                                        completionHandler:^(NSURL *url, NSError *error) {
            WebViewController *strongSelf = weakSelf;
            NSURL *copied = nil;
            if (url != nil && error == nil && strongSelf != nil) {
                copied = [strongSelf copyToUploadTemporaryDirectory:url];
            }
            if (copied != nil) {
                @synchronized (collected) {
                    [collected addObject:copied];
                }
            }
            dispatch_group_leave(group);
        }];
    }
    dispatch_group_notify(group, dispatch_get_main_queue(), ^{
        WebViewController *strongSelf = weakSelf;
        if (strongSelf == nil) { return; }
        if (collected.count > 0) {
            [strongSelf finishOpenPanelWithURLs:[collected copy]];
        } else {
            [strongSelf finishOpenPanelWithURLs:nil];
            [strongSelf showToast:@"读取所选文件失败，请重试"];
        }
    });
}

#pragma mark - UIDocumentPickerDelegate (files)

- (void)documentPicker:(UIDocumentPickerViewController *)controller didPickDocumentsAtURLs:(NSArray<NSURL *> *)urls {
    NSMutableArray<NSURL *> *copied = [NSMutableArray array];
    for (NSURL *url in urls) {
        NSURL *item = [self copyToUploadTemporaryDirectory:url];
        if (item != nil) {
            [copied addObject:item];
        }
    }
    if (copied.count > 0) {
        [self finishOpenPanelWithURLs:copied];
    } else {
        [self finishOpenPanelWithURLs:nil];
        [self showToast:@"读取所选文件失败，请重试"];
    }
}

- (void)documentPickerWasCancelled:(UIDocumentPickerViewController *)controller {
    [self finishOpenPanelWithURLs:nil];
}

#pragma mark - Upload temp files

- (NSURL *)uploadTemporaryDirectory {
    NSFileManager *manager = [NSFileManager defaultManager];
    NSURL *directory = [[NSURL fileURLWithPath:NSTemporaryDirectory() isDirectory:YES]
        URLByAppendingPathComponent:@"MoosUploads" isDirectory:YES];
    if (![manager fileExistsAtPath:directory.path]) {
        [manager createDirectoryAtURL:directory withIntermediateDirectories:YES attributes:nil error:nil];
    }
    return directory;
}

- (NSURL *)copyToUploadTemporaryDirectory:(NSURL *)sourceURL {
    if (sourceURL == nil) {
        return nil;
    }
    NSString *name = [self sanitizedFilename:sourceURL.lastPathComponent mime:nil];
    NSURL *directory = [self uploadTemporaryDirectory];
    NSURL *destination = [self uniqueDestinationForFilename:name inDirectory:directory];
    NSError *error = nil;
    if (![[NSFileManager defaultManager] copyItemAtURL:sourceURL toURL:destination error:&error]) {
        return nil;
    }
    return destination;
}

- (NSURL *)writeUploadData:(NSData *)data filename:(NSString *)filename {
    if (data.length == 0) {
        return nil;
    }
    NSString *name = [self sanitizedFilename:filename mime:nil];
    NSURL *directory = [self uploadTemporaryDirectory];
    NSURL *destination = [self uniqueDestinationForFilename:name inDirectory:directory];
    NSError *error = nil;
    if (![data writeToURL:destination options:NSDataWritingAtomic error:&error]) {
        return nil;
    }
    return destination;
}

#pragma mark - Download helpers

- (NSURL *)downloadsDirectory {
    NSFileManager *manager = [NSFileManager defaultManager];
    NSURL *documents = [[manager URLsForDirectory:NSDocumentDirectory inDomains:NSUserDomainMask] firstObject];
    if (documents == nil) {
        documents = [NSURL fileURLWithPath:NSTemporaryDirectory() isDirectory:YES];
    }
    NSURL *directory = [documents URLByAppendingPathComponent:@"Downloads" isDirectory:YES];
    if (![manager fileExistsAtPath:directory.path]) {
        [manager createDirectoryAtURL:directory withIntermediateDirectories:YES attributes:nil error:nil];
    }
    return directory;
}

- (NSString *)fileExtensionForMime:(NSString *)mime {
    NSString *base = [[(mime ?: @"") lowercaseString] componentsSeparatedByString:@";"].firstObject ?: @"";
    if ([base isEqualToString:@"text/csv"] || [base isEqualToString:@"application/csv"]) { return @"csv"; }
    if ([base isEqualToString:@"application/vnd.ms-excel"]) { return @"xls"; }
    if ([base isEqualToString:@"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"]) { return @"xlsx"; }
    if ([base isEqualToString:@"application/msword"]) { return @"doc"; }
    if ([base isEqualToString:@"application/vnd.openxmlformats-officedocument.wordprocessingml.document"]) { return @"docx"; }
    if ([base isEqualToString:@"application/zip"]) { return @"zip"; }
    if ([base isEqualToString:@"application/pdf"]) { return @"pdf"; }
    if ([base isEqualToString:@"application/json"]) { return @"json"; }
    if ([base isEqualToString:@"text/plain"]) { return @"txt"; }
    if ([base isEqualToString:@"image/png"]) { return @"png"; }
    if ([base isEqualToString:@"image/jpeg"] || [base isEqualToString:@"image/jpg"]) { return @"jpg"; }
    if ([base isEqualToString:@"image/webp"]) { return @"webp"; }
    if ([base isEqualToString:@"image/gif"]) { return @"gif"; }
    return nil;
}

- (NSString *)sanitizedFilename:(NSString *)rawName mime:(NSString *)mime {
    NSString *name = rawName.length > 0 ? rawName : @"download";
    name = [name lastPathComponent];
    NSCharacterSet *forbidden = [NSCharacterSet characterSetWithCharactersInString:@"/\\:*?\"<>|\r\n\t"];
    name = [[name componentsSeparatedByCharactersInSet:forbidden] componentsJoinedByString:@"_"];
    name = [name stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
    if (name.length == 0 || [name isEqualToString:@"."] || [name isEqualToString:@".."]) {
        name = @"download";
    }
    if (name.length > 140) {
        NSString *extension = name.pathExtension;
        NSString *base = name.stringByDeletingPathExtension;
        if (base.length > 100) {
            base = [base substringToIndex:100];
        }
        name = extension.length > 0 ? [base stringByAppendingPathExtension:extension] : base;
    }
    if (name.pathExtension.length == 0) {
        NSString *extension = [self fileExtensionForMime:mime];
        if (extension.length > 0) {
            name = [name stringByAppendingPathExtension:extension];
        }
    }
    return name;
}

- (NSURL *)uniqueDestinationForFilename:(NSString *)filename inDirectory:(NSURL *)directory {
    NSFileManager *manager = [NSFileManager defaultManager];
    NSURL *candidate = [directory URLByAppendingPathComponent:filename];
    if (![manager fileExistsAtPath:candidate.path]) {
        return candidate;
    }
    NSString *extension = filename.pathExtension;
    NSString *base = filename.stringByDeletingPathExtension;
    for (NSUInteger index = 1; index < 1000; index++) {
        NSString *next = extension.length > 0
            ? [NSString stringWithFormat:@"%@-%lu.%@", base, (unsigned long)index, extension]
            : [NSString stringWithFormat:@"%@-%lu", base, (unsigned long)index];
        candidate = [directory URLByAppendingPathComponent:next];
        if (![manager fileExistsAtPath:candidate.path]) {
            return candidate;
        }
    }
    NSString *fallback = [NSString stringWithFormat:@"download-%llu.bin",
                          (unsigned long long)([[NSDate date] timeIntervalSince1970] * 1000.0)];
    return [directory URLByAppendingPathComponent:fallback];
}

- (void)handleFinishedDownloadAtURL:(NSURL *)fileURL {
    if (fileURL == nil) {
        return;
    }
    NSString *name = fileURL.lastPathComponent;
    if (self.presentedViewController != nil) {
        // Do not fight with a visible sheet: the file is in Documents/Downloads and
        // shows up in the Files app thanks to UIFileSharingEnabled.
        [self showToast:[NSString stringWithFormat:@"已保存：%@（可在「文件」App 查看）", name]];
        return;
    }
    [self showToast:[NSString stringWithFormat:@"已保存：%@", name]];
    UIActivityViewController *activity = [[UIActivityViewController alloc] initWithActivityItems:@[fileURL]
                                                                          applicationActivities:nil];
    if (activity.popoverPresentationController != nil) {
        activity.popoverPresentationController.sourceView = self.view;
        activity.popoverPresentationController.sourceRect = CGRectMake(CGRectGetMidX(self.view.bounds),
                                                                        CGRectGetMidY(self.view.bounds), 1, 1);
        activity.popoverPresentationController.permittedArrowDirections = 0;
    }
    [self presentViewController:activity animated:YES completion:nil];
}

- (void)saveBase64File:(NSString *)base64 filename:(NSString *)filename mime:(NSString *)mime {
    if (base64.length == 0) {
        [self showToast:@"导出失败：文件内容为空"];
        return;
    }
    if ([base64 hasPrefix:@"data:"]) {
        NSRange comma = [base64 rangeOfString:@","];
        if (comma.location != NSNotFound) {
            base64 = [base64 substringFromIndex:comma.location + 1];
        }
    }
    NSData *data = [[NSData alloc] initWithBase64EncodedString:base64
                                                       options:NSDataBase64DecodingIgnoreUnknownCharacters];
    if (data.length == 0) {
        [self showToast:@"导出失败：文件内容无法解析"];
        return;
    }
    NSString *safeName = [self sanitizedFilename:filename mime:mime];
    NSURL *directory = [self downloadsDirectory];
    NSURL *destination = [self uniqueDestinationForFilename:safeName inDirectory:directory];
    NSError *error = nil;
    if (![data writeToURL:destination options:NSDataWritingAtomic error:&error]) {
        [self showToast:[NSString stringWithFormat:@"保存失败：%@", error.localizedDescription ?: @"未知错误"]];
        return;
    }
    [self handleFinishedDownloadAtURL:destination];
}

- (void)startNativeDownloadForURL:(NSURL *)url suggestedFilename:(NSString *)suggestedFilename {
    if (url == nil) {
        [self showToast:@"无效的下载地址"];
        return;
    }
    WKHTTPCookieStore *cookieStore = self.webView.configuration.websiteDataStore.httpCookieStore;
    __weak typeof(self) weakSelf = self;
    [cookieStore getAllCookies:^(NSArray<NSHTTPCookie *> *cookies) {
        for (NSHTTPCookie *cookie in cookies) {
            [[NSHTTPCookieStorage sharedHTTPCookieStorage] setCookie:cookie];
        }
        dispatch_async(dispatch_get_main_queue(), ^{
            WebViewController *strongSelf = weakSelf;
            if (strongSelf == nil) { return; }
            NSMutableURLRequest *request = [NSMutableURLRequest requestWithURL:url
                                                                   cachePolicy:NSURLRequestReloadIgnoringLocalCacheData
                                                               timeoutInterval:60];
            [request setValue:MOOS_USER_AGENT_TOKEN forHTTPHeaderField:@"X-MoosDesk-Client"];
            NSURLSessionConfiguration *configuration = [NSURLSessionConfiguration defaultSessionConfiguration];
            configuration.HTTPCookieStorage = [NSHTTPCookieStorage sharedHTTPCookieStorage];
            configuration.timeoutIntervalForRequest = 60;
            configuration.timeoutIntervalForResource = 600;
            NSURLSession *session = [NSURLSession sessionWithConfiguration:configuration
                                                                  delegate:nil
                                                             delegateQueue:[NSOperationQueue mainQueue]];
            NSURLSessionDownloadTask *task = [session downloadTaskWithRequest:request
                completionHandler:^(NSURL *location, NSURLResponse *response, NSError *error) {
                WebViewController *self2 = weakSelf;
                if (self2 == nil) { return; }
                if (error != nil || location == nil) {
                    if (!(error != nil && [error.domain isEqualToString:NSURLErrorDomain] &&
                          error.code == NSURLErrorCancelled)) {
                        [self2 showToast:[NSString stringWithFormat:@"下载失败：%@",
                                          error.localizedDescription ?: @"未知错误"]];
                    }
                    return;
                }
                NSString *name = suggestedFilename.length > 0 ? suggestedFilename : response.suggestedFilename;
                if (name.length == 0) {
                    name = url.lastPathComponent.length > 0 ? url.lastPathComponent : @"download";
                }
                NSString *safeName = [self2 sanitizedFilename:name mime:response.MIMEType];
                NSURL *directory = [self2 downloadsDirectory];
                NSURL *destination = [self2 uniqueDestinationForFilename:safeName inDirectory:directory];
                NSFileManager *manager = [NSFileManager defaultManager];
                NSError *moveError = nil;
                if (![manager moveItemAtURL:location toURL:destination error:&moveError]) {
                    moveError = nil;
                    if (![manager copyItemAtURL:location toURL:destination error:&moveError]) {
                        [self2 showToast:[NSString stringWithFormat:@"保存失败：%@",
                                          moveError.localizedDescription ?: @"未知错误"]];
                        return;
                    }
                }
                [self2 handleFinishedDownloadAtURL:destination];
            }];
            [task resume];
        });
    }];
}

#pragma mark - Push (MOSS PUSH v1: APNs + foreground local fallback)

- (nullable NSDictionary *)storedPushConfig {
    id stored = [[NSUserDefaults standardUserDefaults] objectForKey:MOOS_PUSH_CONFIG_KEY];
    if ([stored isKindOfClass:[NSDictionary class]]) {
        return (NSDictionary *)stored;
    }
    if ([stored isKindOfClass:[NSString class]]) {
        NSData *data = [(NSString *)stored dataUsingEncoding:NSUTF8StringEncoding];
        if (data != nil) {
            id parsed = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
            if ([parsed isKindOfClass:[NSDictionary class]]) {
                return (NSDictionary *)parsed;
            }
        }
    }
    return nil;
}

- (nullable NSDictionary *)activePushConfig {
    if (self.pushConfig == nil) {
        self.pushConfig = [self storedPushConfig];
    }
    return self.pushConfig;
}

- (void)savePushConfig:(nullable NSDictionary *)config {
    self.pushConfig = config;
    NSUserDefaults *defaults = [NSUserDefaults standardUserDefaults];
    if (config == nil) {
        [defaults removeObjectForKey:MOOS_PUSH_CONFIG_KEY];
    } else {
        NSData *data = [NSJSONSerialization dataWithJSONObject:config options:0 error:nil];
        NSString *json = (data != nil) ? [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] : nil;
        if (json.length > 0) {
            [defaults setObject:json forKey:MOOS_PUSH_CONFIG_KEY];
        }
    }
    [defaults synchronize];
}

- (NSDictionary *)sanitizedPushConfig:(NSDictionary *)raw {
    NSMutableDictionary *out = [NSMutableDictionary dictionary];
    out[@"serverUrl"] = MoosStringValue(raw[@"serverUrl"]);
    out[@"token"] = MoosStringValue(raw[@"token"]);
    out[@"deviceKey"] = MoosStringValue(raw[@"deviceKey"]);
    out[@"deviceId"] = MoosStringValue(raw[@"deviceId"]);
    id latestSeq = raw[@"latestSeq"];
    out[@"latestSeq"] = [latestSeq isKindOfClass:[NSNumber class]] ? latestSeq : @0;
    out[@"enabled"] = @(MoosBoolValue(raw[@"enabled"]));
    out[@"apnsConfigured"] = @(MoosBoolValue(raw[@"apnsConfigured"]));
    return out;
}

/// Bridge action `pushStart`: stores the Web's push config, requests
/// notification permission (needed for APNs and for the local fallback) and,
/// when enabled + APNs configured, registers with APNs on the main thread.
- (void)handlePushStartWithBody:(NSDictionary *)body {
    id raw = body[@"config"];
    if ([raw isKindOfClass:[NSString class]]) {
        NSData *data = [(NSString *)raw dataUsingEncoding:NSUTF8StringEncoding];
        raw = (data != nil) ? [NSJSONSerialization JSONObjectWithData:data options:0 error:nil] : nil;
    }
    if (![raw isKindOfClass:[NSDictionary class]]) {
        [self reportPushState:NO error:@"推送配置无效"];
        return;
    }
    NSDictionary *config = [self sanitizedPushConfig:(NSDictionary *)raw];
    [self savePushConfig:config];

    if (![config[@"enabled"] boolValue]) {
        [self reportPushState:NO error:nil];
        return;
    }

    BOOL apnsConfigured = [config[@"apnsConfigured"] boolValue];
    __weak typeof(self) weakSelf = self;
    [[UNUserNotificationCenter currentNotificationCenter]
        requestAuthorizationWithOptions:(UNAuthorizationOptionAlert | UNAuthorizationOptionSound | UNAuthorizationOptionBadge)
                      completionHandler:^(BOOL granted, NSError *error) {
        dispatch_async(dispatch_get_main_queue(), ^{
            WebViewController *strongSelf = weakSelf;
            if (strongSelf == nil) {
                return;
            }
            if (!granted) {
                NSString *message = error.localizedDescription.length > 0 ? error.localizedDescription : @"通知权限未授权";
                [strongSelf reportPushState:NO error:message];
                return;
            }
            NSDictionary *current = [strongSelf activePushConfig];
            if (current == nil || ![current[@"enabled"] boolValue]) {
                // pushStop() ran while the permission prompt was showing.
                return;
            }
            if (!apnsConfigured) {
                // No Apple key configured on the server, so there is nothing to
                // upload: stay on the foreground local-notification fallback.
                [strongSelf reportPushState:NO error:@"服务端未配置 APNs"];
                return;
            }
            [[UIApplication sharedApplication] registerForRemoteNotifications];
            // AppDelegate reports the final state from didRegister / didFail.
        });
    }];
}

/// Bridge action `pushStop`: forget config + pending deep link, unregister from
/// APNs and tell the Web we are no longer ready.
- (void)handlePushStop {
    [self savePushConfig:nil];
    NSUserDefaults *defaults = [NSUserDefaults standardUserDefaults];
    [defaults removeObjectForKey:MOOS_PUSH_PENDING_CONVERSATION_KEY];
    [defaults synchronize];
    [[UIApplication sharedApplication] unregisterForRemoteNotifications];
    [self reportPushState:NO error:nil];
}

/// Bridge action `pushForegroundNotify`: immediate local notification used by
/// the Web when APNs is unavailable (`apnsReady === false`).
- (void)handlePushForegroundNotifyWithBody:(NSDictionary *)body {
    // Web only calls this when apnsReady === false; the guard keeps a signed
    // build from showing a local banner on top of the APNs one.
    if (self.apnsReady) {
        return;
    }
    NSString *title = MoosStringValue(body[@"title"]);
    NSString *message = MoosStringValue(body[@"body"]);
    NSString *conversationId = MoosStringValue(body[@"conversationId"]);
    if (title.length == 0 && message.length == 0) {
        return;
    }
    UNMutableNotificationContent *content = [[UNMutableNotificationContent alloc] init];
    content.title = title.length > 0 ? title : @"Moss Desk 客服";
    content.body = message;
    content.sound = [UNNotificationSound defaultSound];
    if (conversationId.length > 0) {
        content.userInfo = @{@"conversationId": conversationId};
    }
    NSString *identifier = [NSString stringWithFormat:@"moss-local-%@", NSUUID.UUID.UUIDString];
    UNNotificationRequest *request = [UNNotificationRequest requestWithIdentifier:identifier
                                                                          content:content
                                                                          trigger:nil];
    [[UNUserNotificationCenter currentNotificationCenter] addNotificationRequest:request
                                                           withCompletionHandler:^(NSError *error) {
        if (error != nil) {
            NSLog(@"[MoosDesk] foreground local notification failed: %@", error.localizedDescription);
        }
    }];
}

/// AppDelegate registered an APNs device token (hex): upload it to the server
/// with the device bearer token from the push config.
- (void)pushDeviceTokenReceived:(NSNotification *)note {
    if (![NSThread isMainThread]) {
        dispatch_async(dispatch_get_main_queue(), ^{
            [self pushDeviceTokenReceived:note];
        });
        return;
    }
    NSString *token = MoosStringValue(note.userInfo[@"token"]);
    if (token.length == 0) {
        return;
    }
    NSDictionary *config = [self activePushConfig];
    if (config == nil || ![config[@"enabled"] boolValue]) {
        return;
    }
    if (![config[@"apnsConfigured"] boolValue]) {
        [self reportPushState:NO error:@"服务端未配置 APNs"];
        return;
    }
    NSString *serverURL = MoosStringValue(config[@"serverUrl"]);
    NSString *deviceToken = MoosStringValue(config[@"token"]);
    if (serverURL.length == 0 || deviceToken.length == 0) {
        [self reportPushState:NO error:@"推送配置缺少服务器地址或设备凭证"];
        return;
    }
    while ([serverURL hasSuffix:@"/"]) {
        serverURL = [serverURL substringToIndex:serverURL.length - 1];
    }
    NSURL *url = [NSURL URLWithString:[serverURL stringByAppendingString:@"/api/client/push/apns-token"]];
    if (url == nil) {
        [self reportPushState:NO error:@"服务器地址无效"];
        return;
    }
    NSDictionary *payload = @{@"token": token, @"environment": MoosApnsEnvironment()};
    NSData *bodyData = [NSJSONSerialization dataWithJSONObject:payload options:0 error:nil];
    if (bodyData == nil) {
        [self reportPushState:NO error:@"APNs token 编码失败"];
        return;
    }
    NSMutableURLRequest *request = [NSMutableURLRequest requestWithURL:url];
    request.HTTPMethod = @"POST";
    request.timeoutInterval = 20.0;
    request.HTTPBody = bodyData;
    [request setValue:[@"Bearer " stringByAppendingString:deviceToken] forHTTPHeaderField:@"Authorization"];
    [request setValue:@"application/json" forHTTPHeaderField:@"Content-Type"];
    [request setValue:@"application/json" forHTTPHeaderField:@"Accept"];

    NSString *expectedDeviceToken = deviceToken;
    __weak typeof(self) weakSelf = self;
    NSURLSessionDataTask *task = [[NSURLSession sharedSession]
        dataTaskWithRequest:request
          completionHandler:^(NSData *data, NSURLResponse *response, NSError *error) {
        dispatch_async(dispatch_get_main_queue(), ^{
            WebViewController *strongSelf = weakSelf;
            if (strongSelf == nil) {
                return;
            }
            // Ignore a stale response if pushStop / a new login replaced the config.
            NSDictionary *current = [strongSelf activePushConfig];
            BOOL stillValid = current != nil &&
                              [current[@"enabled"] boolValue] &&
                              [MoosStringValue(current[@"token"]) isEqualToString:expectedDeviceToken];
            if (!stillValid) {
                return;
            }
            if (error != nil) {
                NSString *message = error.localizedDescription.length > 0 ? error.localizedDescription : @"网络错误";
                [strongSelf reportPushState:NO
                                      error:[NSString stringWithFormat:@"APNs token 上传失败：%@", message]];
                return;
            }
            NSInteger status = [response isKindOfClass:[NSHTTPURLResponse class]]
                ? [(NSHTTPURLResponse *)response statusCode] : 0;
            if (status == 200) {
                [strongSelf reportPushState:YES error:nil];
                return;
            }
            NSString *detail = @"";
            if (data.length > 0) {
                id parsed = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
                if ([parsed isKindOfClass:[NSDictionary class]]) {
                    NSString *err = MoosStringValue(((NSDictionary *)parsed)[@"error"]);
                    NSString *code = MoosStringValue(((NSDictionary *)parsed)[@"code"]);
                    if (err.length > 0) {
                        detail = code.length > 0 ? [NSString stringWithFormat:@"%@ (%@)", err, code] : err;
                    } else {
                        detail = code;
                    }
                }
            }
            NSString *message = detail.length > 0
                ? [NSString stringWithFormat:@"APNs token 上传失败（HTTP %ld：%@）", (long)status, detail]
                : [NSString stringWithFormat:@"APNs token 上传失败（HTTP %ld）", (long)status];
            [strongSelf reportPushState:NO error:message];
        });
    }];
    [task resume];
}

/// AppDelegate could not register with APNs (unsigned IPA has no
/// aps-environment entitlement; simulator; no network ...).
- (void)pushRegistrationFailed:(NSNotification *)note {
    if (![NSThread isMainThread]) {
        dispatch_async(dispatch_get_main_queue(), ^{
            [self pushRegistrationFailed:note];
        });
        return;
    }
    NSDictionary *config = [self activePushConfig];
    if (config == nil || ![config[@"enabled"] boolValue]) {
        return;
    }
    NSString *message = MoosStringValue(note.userInfo[@"error"]);
    [self reportPushState:NO error:(message.length > 0 ? message : @"APNs 注册失败")];
}

/// Reports `{apnsReady, error?}` to the Web via `window.__mossNativePushState`.
- (void)reportPushState:(BOOL)ready error:(nullable NSString *)error {
    self.apnsReady = ready;
    self.lastPushError = ready ? nil : error;
    self.pushStateValid = YES;
    if (![NSThread isMainThread]) {
        dispatch_async(dispatch_get_main_queue(), ^{
            [self evaluatePushState];
        });
        return;
    }
    [self evaluatePushState];
}

- (void)evaluatePushState {
    NSMutableDictionary *state = [NSMutableDictionary dictionary];
    state[@"apnsReady"] = @(self.apnsReady);
    if (!self.apnsReady && self.lastPushError.length > 0) {
        state[@"error"] = self.lastPushError;
    }
    NSData *data = [NSJSONSerialization dataWithJSONObject:state options:0 error:nil];
    NSString *json = (data != nil) ? [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding] : nil;
    if (json.length == 0) {
        json = self.apnsReady ? @"{\"apnsReady\":true}" : @"{\"apnsReady\":false}";
    }
    NSString *js = [NSString stringWithFormat:@"window.__mossNativePushState && window.__mossNativePushState(%@)", json];
    [self.webView evaluateJavaScript:js completionHandler:nil];
}

#pragma mark - Push deep link (open conversation)

- (NSString *)openConversationScriptForId:(NSString *)conversationId {
    NSString *literal = MoosJSStringLiteral(conversationId);
    return [NSString stringWithFormat:
        @"(function(id){ if (typeof window.mossOpenConversation === 'function') window.mossOpenConversation(id); else window.__mossPendingConversation = id; })(%@)",
        literal];
}

- (void)openConversation:(NSString *)conversationId {
    NSString *trimmed = [(conversationId ?: @"") stringByTrimmingCharactersInSet:
                         [NSCharacterSet whitespaceAndNewlineCharacterSet]];
    if (trimmed.length == 0) {
        return;
    }
    if (![NSThread isMainThread]) {
        dispatch_async(dispatch_get_main_queue(), ^{
            [self openConversation:trimmed];
        });
        return;
    }
    if (!self.pageReady || self.webView == nil) {
        // Page still loading (or an error page is showing): keep it pending and
        // deliver it from didFinishNavigation.
        NSUserDefaults *defaults = [NSUserDefaults standardUserDefaults];
        [defaults setObject:trimmed forKey:MOOS_PUSH_PENDING_CONVERSATION_KEY];
        [defaults synchronize];
        return;
    }
    [self.webView evaluateJavaScript:[self openConversationScriptForId:trimmed] completionHandler:nil];
}

- (void)deliverPendingConversationIfAny {
    if (self.webView == nil) {
        return;
    }
    NSUserDefaults *defaults = [NSUserDefaults standardUserDefaults];
    NSString *pending = [defaults stringForKey:MOOS_PUSH_PENDING_CONVERSATION_KEY];
    if (pending.length == 0) {
        return;
    }
    [defaults removeObjectForKey:MOOS_PUSH_PENDING_CONVERSATION_KEY];
    [defaults synchronize];
    [self.webView evaluateJavaScript:[self openConversationScriptForId:pending] completionHandler:nil];
}

#pragma mark - Script messages (JS bridge)

- (void)userContentController:(WKUserContentController *)userContentController
      didReceiveScriptMessage:(WKScriptMessage *)message {
    if (![message.name isEqualToString:kMoosBridgeName]) {
        return;
    }
    NSDictionary *body = [message.body isKindOfClass:[NSDictionary class]] ? message.body : nil;
    if (body == nil) {
        return;
    }
    NSString *action = [body[@"action"] isKindOfClass:[NSString class]] ? body[@"action"] : @"";
    if ([action isEqualToString:@"download"]) {
        NSString *urlString = [body[@"url"] isKindOfClass:[NSString class]] ? body[@"url"] : @"";
        NSString *filename = [body[@"filename"] isKindOfClass:[NSString class]] ? body[@"filename"] : @"";
        [self startNativeDownloadForURL:[NSURL URLWithString:urlString] suggestedFilename:filename];
    } else if ([action isEqualToString:@"saveBase64"]) {
        NSString *filename = [body[@"filename"] isKindOfClass:[NSString class]] ? body[@"filename"] : @"";
        NSString *mime = [body[@"mime"] isKindOfClass:[NSString class]] ? body[@"mime"] : @"";
        NSString *base64 = [body[@"base64"] isKindOfClass:[NSString class]] ? body[@"base64"] : @"";
        [self saveBase64File:base64 filename:filename mime:mime];
    } else if ([action isEqualToString:@"toast"]) {
        NSString *text = [body[@"message"] isKindOfClass:[NSString class]] ? body[@"message"] : @"";
        [self showToast:text];
    } else if ([action isEqualToString:@"openExternal"]) {
        NSString *urlString = [body[@"url"] isKindOfClass:[NSString class]] ? body[@"url"] : @"";
        [self openExternalURL:[NSURL URLWithString:urlString]];
    } else if ([action isEqualToString:@"copy"]) {
        NSString *text = [body[@"text"] isKindOfClass:[NSString class]] ? body[@"text"] : @"";
        if (text.length > 0) {
            [UIPasteboard generalPasteboard].string = text;
            [self showToast:@"已复制"];
        }
    } else if ([action isEqualToString:@"pushStart"]) {
        [self handlePushStartWithBody:body];
    } else if ([action isEqualToString:@"pushStop"]) {
        [self handlePushStop];
    } else if ([action isEqualToString:@"pushForegroundNotify"]) {
        [self handlePushForegroundNotifyWithBody:body];
    }
}

#pragma mark - WKUIDelegate (JS dialogs)

- (void)webView:(WKWebView *)webView
    runJavaScriptAlertPanelWithMessage:(NSString *)message
                      initiatedByFrame:(WKFrameInfo *)frame
                     completionHandler:(dispatch_block_t)completionHandler {
    NSString *title = self.webView.title.length > 0 ? self.webView.title : kMoosBarTitleDefault;
    UIAlertController *alert = [UIAlertController alertControllerWithTitle:title
                                                                   message:message
                                                            preferredStyle:UIAlertControllerStyleAlert];
    [alert addAction:[UIAlertAction actionWithTitle:@"好" style:UIAlertActionStyleDefault handler:^(UIAlertAction *action) {
        if (completionHandler != nil) {
            completionHandler();
        }
    }]];
    [self presentAlertOnTop:alert fallback:^{
        if (completionHandler != nil) {
            completionHandler();
        }
    }];
}

- (void)webView:(WKWebView *)webView
    runJavaScriptConfirmPanelWithMessage:(NSString *)message
                        initiatedByFrame:(WKFrameInfo *)frame
                       completionHandler:(void (^)(BOOL result))completionHandler {
    NSString *title = self.webView.title.length > 0 ? self.webView.title : kMoosBarTitleDefault;
    UIAlertController *alert = [UIAlertController alertControllerWithTitle:title
                                                                   message:message
                                                            preferredStyle:UIAlertControllerStyleAlert];
    __weak typeof(self) weakSelf = self;
    [alert addAction:[UIAlertAction actionWithTitle:@"取消" style:UIAlertActionStyleCancel handler:^(UIAlertAction *action) {
        if (completionHandler != nil) {
            completionHandler(NO);
        }
        (void)weakSelf;
    }]];
    [alert addAction:[UIAlertAction actionWithTitle:@"确定" style:UIAlertActionStyleDefault handler:^(UIAlertAction *action) {
        if (completionHandler != nil) {
            completionHandler(YES);
        }
    }]];
    [self presentAlertOnTop:alert fallback:^{
        if (completionHandler != nil) {
            completionHandler(NO);
        }
    }];
}

- (void)webView:(WKWebView *)webView
    runJavaScriptTextInputPanelWithPrompt:(NSString *)prompt
                              defaultText:(NSString *)defaultText
                         initiatedByFrame:(WKFrameInfo *)frame
                        completionHandler:(void (^)(NSString * _Nullable result))completionHandler {
    NSString *title = self.webView.title.length > 0 ? self.webView.title : kMoosBarTitleDefault;
    UIAlertController *alert = [UIAlertController alertControllerWithTitle:title
                                                                   message:prompt
                                                            preferredStyle:UIAlertControllerStyleAlert];
    [alert addTextFieldWithConfigurationHandler:^(UITextField *textField) {
        textField.text = defaultText;
        textField.autocapitalizationType = UITextAutocapitalizationTypeNone;
        textField.autocorrectionType = UITextAutocorrectionTypeNo;
    }];
    [alert addAction:[UIAlertAction actionWithTitle:@"取消" style:UIAlertActionStyleCancel handler:^(UIAlertAction *action) {
        if (completionHandler != nil) {
            completionHandler(nil);
        }
    }]];
    [alert addAction:[UIAlertAction actionWithTitle:@"确定" style:UIAlertActionStyleDefault handler:^(UIAlertAction *action) {
        if (completionHandler != nil) {
            UITextField *field = alert.textFields.firstObject;
            completionHandler(field.text ?: @"");
        }
    }]];
    [self presentAlertOnTop:alert fallback:^{
        if (completionHandler != nil) {
            completionHandler(nil);
        }
    }];
}

- (void)webView:(WKWebView *)webView
    requestMediaCapturePermissionForOrigin:(WKSecurityOrigin *)origin
                           initiatedByFrame:(WKFrameInfo *)frame
                                       type:(WKMediaCaptureType)type
                            decisionHandler:(void (^)(WKPermissionDecision decision))decisionHandler API_AVAILABLE(ios(15.0)) {
    if (origin != nil && [self isServerHost:origin.host]) {
        decisionHandler(WKPermissionDecisionPrompt);
    } else {
        decisionHandler(WKPermissionDecisionDeny);
    }
}

- (WKWebView *)webView:(WKWebView *)webView
    createWebViewWithConfiguration:(WKWebViewConfiguration *)configuration
               forNavigationAction:(WKNavigationAction *)navigationAction
                    windowFeatures:(WKWindowFeatures *)windowFeatures {
    // target=_blank / window.open is handled in decidePolicyForNavigationAction.
    return nil;
}

#pragma mark - Presentation helpers

- (UIViewController *)topPresenter {
    UIViewController *controller = self;
    while (controller.presentedViewController != nil && !controller.presentedViewController.isBeingDismissed) {
        controller = controller.presentedViewController;
    }
    return controller;
}

- (void)presentAlertOnTop:(UIAlertController *)alert fallback:(void (^)(void))fallback {
    UIViewController *presenter = [self topPresenter];
    if (![self canPresentOn:presenter]) {
        if (fallback != nil) {
            fallback();
        }
        return;
    }
    [self configurePopoverForController:alert presenter:presenter];
    [presenter presentViewController:alert animated:YES completion:nil];
}

#pragma mark - KVO (progress, back button, title)

- (void)observeValueForKeyPath:(NSString *)keyPath
                      ofObject:(id)object
                        change:(NSDictionary<NSKeyValueChangeKey, id> *)change
                       context:(void *)context {
    if (context != kMoosKVOContext) {
        [super observeValueForKeyPath:keyPath ofObject:object change:change context:context];
        return;
    }
    if (object != self.webView) {
        return;
    }
    if ([keyPath isEqualToString:@"estimatedProgress"]) {
        float progress = [change[NSKeyValueChangeNewKey] floatValue];
        self.progressView.progress = progress;
        BOOL hidden = (progress >= 1.0f || progress <= 0.0f);
        if (self.progressView.hidden != hidden) {
            self.progressView.hidden = hidden;
        }
    } else if ([keyPath isEqualToString:@"canGoBack"]) {
        [self updateBackButton];
    } else if ([keyPath isEqualToString:@"title"]) {
        NSString *title = self.webView.title;
        self.titleLabel.text = title.length > 0 ? title : kMoosBarTitleDefault;
        [self.view bringSubviewToFront:self.topBar];
    }
}

@end
