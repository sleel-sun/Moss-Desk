//
//  LaunchViewController.m
//  MossDesk
//
//  Branded launch + auto-login screen (see LaunchViewController.h).
//

#import "LaunchViewController.h"
#import "MoosCommon.h"
#import "MoosTheme.h"
#import "MoosUI.h"
#import "MoosApi.h"
#import "MoosStore.h"
#import "ServerViewController.h"

@interface LaunchViewController ()
@property (nonatomic, assign) BOOL started;
@property (nonatomic, strong) MoosCardView *card;
@property (nonatomic, strong) UIView *loadingView;
@property (nonatomic, strong) UIActivityIndicatorView *spinner;
@property (nonatomic, strong) UILabel *loadingLabel;
@property (nonatomic, strong) UIView *errorView;
@property (nonatomic, strong) UILabel *errorTitleLabel;
@property (nonatomic, strong) UILabel *errorMessageLabel;
@property (nonatomic, strong) MoosButton *retryButton;
@property (nonatomic, strong) MoosButton *serverButton;
@property (nonatomic, strong) MoosSheetViewController *serverSheet;
@property (nonatomic, strong, nullable) MoosFormField *serverField;
@end

@implementation LaunchViewController

- (void)viewDidLoad {
    [super viewDidLoad];
    self.view.backgroundColor = MoosColor(kMoosOat);
    [self buildUI];
}

- (void)viewDidAppear:(BOOL)animated {
    [super viewDidAppear:animated];
    if (!self.started) {
        self.started = YES;
        [self runAutoLogin];
    }
}

#pragma mark - UI

- (void)buildUI {
    UIView *view = self.view;

    // Brand block.
    UILabel *kicker = [MoosUI labelWithText:nil font:[MoosTheme kickerFont] color:MoosColor(kMoosInk3)];
    kicker.attributedText = [MoosTheme kicker:@"MOSS DESK · 客服工作台" color:MoosColor(kMoosInk3)];
    kicker.textAlignment = NSTextAlignmentCenter;

    NSMutableAttributedString *wordmark = [[NSMutableAttributedString alloc] initWithString:@"moss"
                                                                                  attributes:@{
        NSFontAttributeName: [UIFont fontWithName:@"Georgia-Bold" size:46] ?: [UIFont boldSystemFontOfSize:46],
        NSForegroundColorAttributeName: MoosColor(kMoosInk),
        NSKernAttributeName: @(-1.0),
    }];
    [wordmark appendAttributedString:[[NSAttributedString alloc] initWithString:@"."
                                                                      attributes:@{
        NSFontAttributeName: [UIFont fontWithName:@"Georgia-Bold" size:46] ?: [UIFont boldSystemFontOfSize:46],
        NSForegroundColorAttributeName: MoosColor(kMoosCoral),
    }]];
    UILabel *wordmarkLabel = [MoosUI labelWithText:nil font:[MoosTheme brandFont] color:MoosColor(kMoosInk)];
    wordmarkLabel.attributedText = wordmark;
    wordmarkLabel.textAlignment = NSTextAlignmentCenter;
    wordmarkLabel.accessibilityLabel = @"moss.";

    UILabel *title = [MoosUI labelWithText:MOOS_APP_NAME font:[UIFont systemFontOfSize:22 weight:UIFontWeightSemibold] color:MoosColor(kMoosInk2)];
    title.textAlignment = NSTextAlignmentCenter;

    UIStackView *brand = [MoosUI stackWithViews:@[kicker, wordmarkLabel, title] axis:UILayoutConstraintAxisVertical spacing:6];
    brand.alignment = UIStackViewAlignmentCenter;
    brand.translatesAutoresizingMaskIntoConstraints = NO;
    [view addSubview:brand];

    // Card with loading / error presentations.
    MoosCardView *card = [[MoosCardView alloc] init];
    card.translatesAutoresizingMaskIntoConstraints = NO;
    [view addSubview:card];
    self.card = card;

    // Loading.
    UIActivityIndicatorView *spinner = [[UIActivityIndicatorView alloc] initWithActivityIndicatorStyle:UIActivityIndicatorViewStyleMedium];
    spinner.color = MoosColor(kMoosForest);
    spinner.hidesWhenStopped = NO;
    [spinner startAnimating];
    self.spinner = spinner;

    UILabel *loadingLabel = [MoosUI wrappingLabelWithText:@"正在恢复你的工作台…" font:[MoosTheme bodyFont] color:MoosColor(kMoosInk2)];
    loadingLabel.textAlignment = NSTextAlignmentCenter;
    self.loadingLabel = loadingLabel;

    UIStackView *loadingRow = [MoosUI stackWithViews:@[spinner, loadingLabel] axis:UILayoutConstraintAxisVertical spacing:14];
    loadingRow.alignment = UIStackViewAlignmentCenter;
    loadingRow.translatesAutoresizingMaskIntoConstraints = NO;
    self.loadingView = loadingRow;

    // Error.
    UIImageView *errorIcon = [[UIImageView alloc] initWithImage:MoosSymbol(@"wifi.exclamationmark", 22, UIImageSymbolWeightMedium)];
    errorIcon.tintColor = MoosColor(kMoosCoral);
    errorIcon.contentMode = UIViewContentModeScaleAspectFit;
    errorIcon.translatesAutoresizingMaskIntoConstraints = NO;
    [errorIcon.widthAnchor constraintEqualToConstant:28].active = YES;
    [errorIcon.heightAnchor constraintEqualToConstant:28].active = YES;

    UILabel *errorTitle = [MoosUI labelWithText:@"无法连接服务器" font:[UIFont systemFontOfSize:17 weight:UIFontWeightSemibold] color:MoosColor(kMoosInk)];
    errorTitle.textAlignment = NSTextAlignmentCenter;
    self.errorTitleLabel = errorTitle;

    UILabel *errorMessage = [MoosUI wrappingLabelWithText:nil font:[MoosTheme auxFont] color:MoosColor(kMoosInk3)];
    errorMessage.textAlignment = NSTextAlignmentCenter;
    self.errorMessageLabel = errorMessage;

    MoosButton *retry = [MoosButton buttonWithTitle:@"重试" symbol:@"arrow.clockwise" style:MoosButtonStylePrimary size:MoosButtonSizeLarge target:self action:@selector(retryTapped)];
    retry.translatesAutoresizingMaskIntoConstraints = NO;
    self.retryButton = retry;

    MoosButton *server = [MoosButton buttonWithTitle:@"修改服务器地址" symbol:@"server.rack" style:MoosButtonStyleOutline size:MoosButtonSizeLarge target:self action:@selector(serverTapped)];
    server.translatesAutoresizingMaskIntoConstraints = NO;
    self.serverButton = server;

    UIStackView *errorStack = [MoosUI stackWithViews:@[errorIcon, errorTitle, errorMessage, retry, server] axis:UILayoutConstraintAxisVertical spacing:12];
    errorStack.alignment = UIStackViewAlignmentCenter;
    errorStack.translatesAutoresizingMaskIntoConstraints = NO;
    [errorStack setCustomSpacing:2 afterView:errorIcon];
    [errorStack setCustomSpacing:10 afterView:errorTitle];
    [errorStack setCustomSpacing:18 afterView:errorMessage];
    self.errorView = errorStack;
    self.errorView.hidden = YES;

    UIStackView *cardStack = [MoosUI stackWithViews:@[loadingRow, errorStack] axis:UILayoutConstraintAxisVertical spacing:0];
    cardStack.translatesAutoresizingMaskIntoConstraints = NO;
    [card addSubview:cardStack];
    [NSLayoutConstraint activateConstraints:@[
        [cardStack.topAnchor constraintEqualToAnchor:card.topAnchor constant:24],
        [cardStack.leadingAnchor constraintEqualToAnchor:card.leadingAnchor constant:20],
        [cardStack.trailingAnchor constraintEqualToAnchor:card.trailingAnchor constant:-20],
        [cardStack.bottomAnchor constraintEqualToAnchor:card.bottomAnchor constant:-24],
    ]];
    // Buttons span the card's inner width.
    [retry.leadingAnchor constraintEqualToAnchor:errorStack.leadingAnchor].active = YES;
    [retry.trailingAnchor constraintEqualToAnchor:errorStack.trailingAnchor].active = YES;
    [server.leadingAnchor constraintEqualToAnchor:errorStack.leadingAnchor].active = YES;
    [server.trailingAnchor constraintEqualToAnchor:errorStack.trailingAnchor].active = YES;

    // Version footer.
    UILabel *footer = [MoosUI labelWithText:[NSString stringWithFormat:@"版本 %@ (%@) · 原生 iOS 客户端", MOOS_APP_VERSION, MOOS_APP_BUILD]
                                       font:[MoosTheme smallFont]
                                      color:MoosColor(kMoosInk4)];
    footer.textAlignment = NSTextAlignmentCenter;
    footer.translatesAutoresizingMaskIntoConstraints = NO;
    [view addSubview:footer];

    UILayoutGuide *safe = view.safeAreaLayoutGuide;
    [NSLayoutConstraint activateConstraints:@[
        [brand.topAnchor constraintEqualToAnchor:safe.topAnchor constant:88],
        [brand.centerXAnchor constraintEqualToAnchor:view.centerXAnchor],
        [brand.leadingAnchor constraintGreaterThanOrEqualToAnchor:view.leadingAnchor constant:24],
        [brand.trailingAnchor constraintLessThanOrEqualToAnchor:view.trailingAnchor constant:-24],

        [card.topAnchor constraintEqualToAnchor:brand.bottomAnchor constant:48],
        [card.leadingAnchor constraintEqualToAnchor:view.leadingAnchor constant:24],
        [card.trailingAnchor constraintEqualToAnchor:view.trailingAnchor constant:-24],

        [footer.leadingAnchor constraintEqualToAnchor:view.leadingAnchor constant:24],
        [footer.trailingAnchor constraintEqualToAnchor:view.trailingAnchor constant:-24],
        [footer.bottomAnchor constraintEqualToAnchor:safe.bottomAnchor constant:-14],
    ]];
}

- (void)showLoading {
    self.loadingView.hidden = NO;
    self.errorView.hidden = YES;
    [self.spinner startAnimating];
    self.loadingLabel.text = @"正在恢复你的工作台…";
}

- (void)showError:(NSError *)error {
    self.loadingView.hidden = YES;
    self.errorView.hidden = NO;
    [self.spinner stopAnimating];
    NSString *server = MoosCurrentServerURL() ?: @"";
    NSString *message = [MoosApi messageForError:error];
    if (message.length == 0) message = @"请检查网络连接后重试。";
    self.errorMessageLabel.text = [NSString stringWithFormat:@"%@\n%@", message, server];
}

#pragma mark - Auto login

- (void)runAutoLogin {
    [self showLoading];
    __weak typeof(self) weakSelf = self;
    [[MoosStore sharedStore] loadBootstrapWithCompletion:^(NSError *error) {
        LaunchViewController *strong = weakSelf;
        if (strong == nil) return;
        if (error == nil) {
            if (strong.onReady) strong.onReady();
            return;
        }
        NSInteger status = [error.userInfo[MoosApiErrorStatusKey] integerValue];
        if (status == 401 || status == 403) {
            [[MoosApi sharedApi] clearSession];
            [[MoosStore sharedStore] reset];
            if (strong.onNeedsLogin) strong.onNeedsLogin();
            return;
        }
        [strong showError:error];
    }];
}

- (void)retryTapped {
    [self runAutoLogin];
}

#pragma mark - Server address sheet

- (void)serverTapped {
    UIView *content = [[UIView alloc] init];
    content.translatesAutoresizingMaskIntoConstraints = NO;

    MoosFormField *field = [[MoosFormField alloc] initWithLabel:@"服务器地址" placeholder:@"https://moos.example.com"];
    field.translatesAutoresizingMaskIntoConstraints = NO;
    field.text = MoosCurrentServerURL();
    field.textField.keyboardType = UIKeyboardTypeURL;
    field.textField.autocapitalizationType = UITextAutocapitalizationTypeNone;
    field.textField.autocorrectionType = UITextAutocorrectionTypeNo;
    field.textField.textContentType = @"URL";
    field.textField.returnKeyType = UIReturnKeyDone;
    self.serverField = field;

    MoosButton *defaultButton = [MoosButton buttonWithTitle:@"恢复默认地址" symbol:nil style:MoosButtonStyleGhost size:MoosButtonSizeSmall target:self action:@selector(useDefaultServer)];
    defaultButton.translatesAutoresizingMaskIntoConstraints = NO;

    UILabel *hint = [MoosUI wrappingLabelWithText:@"切换服务器会清除当前登录状态，需要重新登录。" font:[MoosTheme smallFont] color:MoosColor(kMoosInk3)];
    hint.translatesAutoresizingMaskIntoConstraints = NO;

    MoosButton *save = [MoosButton buttonWithTitle:@"保存并重新登录" symbol:nil style:MoosButtonStylePrimary size:MoosButtonSizeLarge target:self action:@selector(saveServer)];
    save.translatesAutoresizingMaskIntoConstraints = NO;

    [content addSubview:field];
    [content addSubview:defaultButton];
    [content addSubview:hint];
    [content addSubview:save];

    [NSLayoutConstraint activateConstraints:@[
        [field.topAnchor constraintEqualToAnchor:content.topAnchor constant:16],
        [field.leadingAnchor constraintEqualToAnchor:content.leadingAnchor constant:20],
        [field.trailingAnchor constraintEqualToAnchor:content.trailingAnchor constant:-20],

        [defaultButton.topAnchor constraintEqualToAnchor:field.bottomAnchor constant:6],
        [defaultButton.leadingAnchor constraintEqualToAnchor:content.leadingAnchor constant:20],
        [defaultButton.heightAnchor constraintEqualToConstant:32],

        [hint.topAnchor constraintEqualToAnchor:defaultButton.bottomAnchor constant:8],
        [hint.leadingAnchor constraintEqualToAnchor:content.leadingAnchor constant:20],
        [hint.trailingAnchor constraintEqualToAnchor:content.trailingAnchor constant:-20],

        [save.topAnchor constraintEqualToAnchor:hint.bottomAnchor constant:18],
        [save.leadingAnchor constraintEqualToAnchor:content.leadingAnchor constant:20],
        [save.trailingAnchor constraintEqualToAnchor:content.trailingAnchor constant:-20],
        [save.bottomAnchor constraintLessThanOrEqualToAnchor:content.bottomAnchor constant:-20],
    ]];

    self.serverSheet = [MoosSheetViewController presentFrom:self title:@"修改服务器地址" contentView:content large:NO];
}

- (void)useDefaultServer {
    self.serverField.text = MOOS_DEFAULT_SERVER_URL;
    self.serverField.errorText = nil;
}

- (void)saveServer {
    MoosFormField *field = self.serverField;
    if (field == nil) return;
    NSString *errorText = nil;
    NSString *normalized = MoosNormalizeServerURL(field.text, &errorText);
    if (normalized == nil) {
        field.errorText = errorText ?: @"服务器地址无效";
        return;
    }
    field.errorText = nil;
    if ([normalized isEqualToString:MoosCurrentServerURL()]) {
        [self.serverSheet dismissViewControllerAnimated:YES completion:nil];
        return;
    }
    MoosSetCurrentServerURL(normalized);
    [[MoosApi sharedApi] clearSession];
    [[MoosStore sharedStore] reset];
    __weak typeof(self) weakSelf = self;
    [self.serverSheet dismissViewControllerAnimated:YES completion:^{
        [weakSelf runAutoLogin];
    }];
}

@end
