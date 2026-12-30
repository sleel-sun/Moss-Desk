//
//  ServerViewController.m
//  MossDesk
//
//  「服务器」— shows the current server address, lets the user edit it and
//  applies the change (persist + clear session + reset store + force login).
//

#import "ServerViewController.h"

#import "MoosUI.h"
#import "MoosStore.h"
#import "MoosApi.h"

NS_ASSUME_NONNULL_BEGIN

static UIView *ServerSeparator(CGFloat inset) {
    UIView *line = [[UIView alloc] init];
    line.translatesAutoresizingMaskIntoConstraints = NO;
    line.backgroundColor = MoosColor(kMoosLineSoft);
    [line.heightAnchor constraintEqualToConstant:1.0 / UIScreen.mainScreen.scale].active = YES;
    return line;
}

static UILabel *ServerKicker(NSString *title) {
    UILabel *label = [MoosUI labelWithText:nil font:[MoosTheme kickerFont] color:MoosColor(kMoosInk3)];
    label.attributedText = [MoosTheme kicker:title color:MoosColor(kMoosInk3)];
    return label;
}

static UIView *ServerInfoRow(NSString *symbol, NSString *title, NSString *value, BOOL mono) {
    UIView *row = [[UIView alloc] init];
    row.translatesAutoresizingMaskIntoConstraints = NO;

    UIView *iconCircle = [[UIView alloc] init];
    iconCircle.translatesAutoresizingMaskIntoConstraints = NO;
    iconCircle.backgroundColor = MoosColor(kMoosForestSoft);
    iconCircle.layer.cornerRadius = 16;
    iconCircle.layer.masksToBounds = YES;
    iconCircle.userInteractionEnabled = NO;
    UIImageView *iconView = [[UIImageView alloc] initWithImage:MoosSymbol(symbol, 15, UIImageSymbolWeightSemibold)];
    iconView.translatesAutoresizingMaskIntoConstraints = NO;
    iconView.tintColor = MoosColor(kMoosForest);
    iconView.contentMode = UIViewContentModeScaleAspectFit;
    [iconCircle addSubview:iconView];

    UILabel *titleLabel = [MoosUI labelWithText:title font:[MoosTheme bodyFont] color:MoosColor(kMoosInk)];
    titleLabel.translatesAutoresizingMaskIntoConstraints = NO;
    titleLabel.textAlignment = NSTextAlignmentLeft;
    titleLabel.numberOfLines = 1;

    UILabel *valueLabel = [MoosUI labelWithText:value
                                           font:mono ? [MoosTheme monoSmallFont] : [MoosTheme auxFont]
                                          color:MoosColor(kMoosInk2)];
    valueLabel.translatesAutoresizingMaskIntoConstraints = NO;
    valueLabel.textAlignment = NSTextAlignmentRight;
    valueLabel.numberOfLines = 0;
    valueLabel.lineBreakMode = NSLineBreakByCharWrapping;
    [valueLabel setContentCompressionResistancePriority:(UILayoutPriority)749 forAxis:UILayoutConstraintAxisHorizontal];
    [titleLabel setContentCompressionResistancePriority:(UILayoutPriority)751 forAxis:UILayoutConstraintAxisHorizontal];
    [titleLabel setContentHuggingPriority:(UILayoutPriority)752 forAxis:UILayoutConstraintAxisHorizontal];

    [row addSubview:iconCircle];
    [row addSubview:titleLabel];
    [row addSubview:valueLabel];
    [NSLayoutConstraint activateConstraints:@[
        [iconCircle.leadingAnchor constraintEqualToAnchor:row.leadingAnchor],
        [iconCircle.centerYAnchor constraintEqualToAnchor:row.centerYAnchor],
        [iconCircle.widthAnchor constraintEqualToConstant:32],
        [iconCircle.heightAnchor constraintEqualToConstant:32],
        [iconView.centerXAnchor constraintEqualToAnchor:iconCircle.centerXAnchor],
        [iconView.centerYAnchor constraintEqualToAnchor:iconCircle.centerYAnchor],
        [titleLabel.leadingAnchor constraintEqualToAnchor:iconCircle.trailingAnchor constant:10],
        [titleLabel.centerYAnchor constraintEqualToAnchor:row.centerYAnchor],
        [titleLabel.topAnchor constraintGreaterThanOrEqualToAnchor:row.topAnchor constant:13],
        [titleLabel.bottomAnchor constraintLessThanOrEqualToAnchor:row.bottomAnchor constant:-13],
        [valueLabel.leadingAnchor constraintGreaterThanOrEqualToAnchor:titleLabel.trailingAnchor constant:8],
        [valueLabel.trailingAnchor constraintEqualToAnchor:row.trailingAnchor],
        [valueLabel.centerYAnchor constraintEqualToAnchor:row.centerYAnchor],
        [valueLabel.firstBaselineAnchor constraintEqualToAnchor:titleLabel.firstBaselineAnchor],
        [row.heightAnchor constraintGreaterThanOrEqualToConstant:52],
    ]];
    return row;
}

@interface ServerViewController ()

@property (nonatomic, strong) MoosTopBar *topBar;
@property (nonatomic, strong) UIScrollView *scrollView;
@property (nonatomic, strong) UIStackView *stack;

@property (nonatomic, strong) UILabel *currentHostLabel;
@property (nonatomic, strong) UILabel *currentSchemeLabel;
@property (nonatomic, strong) MoosFormField *serverField;
@property (nonatomic, strong) UILabel *formErrorLabel;
@property (nonatomic, strong) MoosButton *saveButton;
@property (nonatomic, strong) MoosButton *defaultButton;

@property (nonatomic, assign) BOOL busy;
@property (nonatomic, weak, nullable) UITextField *activeField;

@end

@implementation ServerViewController

- (instancetype)init {
    self = [super initWithNibName:nil bundle:nil];
    if (self) {
        self.title = @"服务器";
    }
    return self;
}

- (void)dealloc {
    [[NSNotificationCenter defaultCenter] removeObserver:self];
}

- (void)viewDidLoad {
    [super viewDidLoad];
    self.view.backgroundColor = MoosColor(kMoosPaper);

    self.topBar = [[MoosTopBar alloc] initWithTitle:@"服务器" subtitle:nil large:NO];
    self.topBar.showBack = YES;
    __weak typeof(self) weakSelf = self;
    self.topBar.onBack = ^{
        [weakSelf.navigationController popViewControllerAnimated:YES];
    };
    [self.view addSubview:self.topBar];

    self.scrollView = [[UIScrollView alloc] init];
    self.scrollView.translatesAutoresizingMaskIntoConstraints = NO;
    self.scrollView.backgroundColor = MoosColor(kMoosPaper);
    self.scrollView.alwaysBounceVertical = YES;
    self.scrollView.showsVerticalScrollIndicator = NO;
    self.scrollView.keyboardDismissMode = UIScrollViewKeyboardDismissModeInteractive;
    [self.view addSubview:self.scrollView];

    self.stack = [MoosUI stackWithViews:@[] axis:UILayoutConstraintAxisVertical spacing:12];
    [self.scrollView addSubview:self.stack];

    UILayoutGuide *safe = self.view.safeAreaLayoutGuide;
    [NSLayoutConstraint activateConstraints:@[
        [self.topBar.topAnchor constraintEqualToAnchor:safe.topAnchor],
        [self.topBar.leadingAnchor constraintEqualToAnchor:safe.leadingAnchor],
        [self.topBar.trailingAnchor constraintEqualToAnchor:safe.trailingAnchor],
        [self.scrollView.topAnchor constraintEqualToAnchor:self.topBar.bottomAnchor],
        [self.scrollView.leadingAnchor constraintEqualToAnchor:safe.leadingAnchor],
        [self.scrollView.trailingAnchor constraintEqualToAnchor:safe.trailingAnchor],
        [self.scrollView.bottomAnchor constraintEqualToAnchor:safe.bottomAnchor],
        [self.stack.topAnchor constraintEqualToAnchor:self.scrollView.contentLayoutGuide.topAnchor constant:8],
        [self.stack.leadingAnchor constraintEqualToAnchor:self.scrollView.contentLayoutGuide.leadingAnchor constant:16],
        [self.stack.trailingAnchor constraintEqualToAnchor:self.scrollView.contentLayoutGuide.trailingAnchor constant:-16],
        [self.stack.bottomAnchor constraintEqualToAnchor:self.scrollView.contentLayoutGuide.bottomAnchor constant:-28],
        [self.stack.widthAnchor constraintEqualToAnchor:self.scrollView.frameLayoutGuide.widthAnchor constant:-32],
    ]];

    [self buildCurrentCard];
    [self buildEditCard];
    [self buildInfoCard];
    [self buildFooter];

    UITapGestureRecognizer *tap = [[UITapGestureRecognizer alloc] initWithTarget:self action:@selector(dismissKeyboard)];
    tap.cancelsTouchesInView = NO;
    [self.scrollView addGestureRecognizer:tap];

    [[NSNotificationCenter defaultCenter] addObserver:self
                                             selector:@selector(keyboardWillChangeFrame:)
                                                 name:UIKeyboardWillChangeFrameNotification
                                               object:nil];
    [[NSNotificationCenter defaultCenter] addObserver:self
                                             selector:@selector(textFieldDidBeginEditing:)
                                                 name:UITextFieldTextDidBeginEditingNotification
                                               object:nil];

    [self refreshCurrentServer];
}

- (void)viewWillAppear:(BOOL)animated {
    [super viewWillAppear:animated];
    [self refreshCurrentServer];
}

#pragma mark - Build

- (void)buildCurrentCard {
    MoosCardView *card = [[MoosCardView alloc] init];

    UIView *iconCircle = [[UIView alloc] init];
    iconCircle.translatesAutoresizingMaskIntoConstraints = NO;
    iconCircle.backgroundColor = MoosColor(kMoosForestSoft);
    iconCircle.layer.cornerRadius = 22;
    iconCircle.layer.masksToBounds = YES;
    iconCircle.userInteractionEnabled = NO;
    UIImageView *iconView = [[UIImageView alloc] initWithImage:MoosSymbol(@"server.rack", 20, UIImageSymbolWeightSemibold)];
    iconView.translatesAutoresizingMaskIntoConstraints = NO;
    iconView.tintColor = MoosColor(kMoosForest);
    iconView.contentMode = UIViewContentModeScaleAspectFit;
    [iconCircle addSubview:iconView];

    UILabel *kicker = ServerKicker(@"当前服务器");
    self.currentHostLabel = [MoosUI labelWithText:@"—" font:[MoosTheme bodyMediumFont] color:MoosColor(kMoosInk)];
    self.currentHostLabel.numberOfLines = 0;
    self.currentHostLabel.lineBreakMode = NSLineBreakByCharWrapping;
    self.currentSchemeLabel = [MoosUI labelWithText:nil font:[MoosTheme auxFont] color:MoosColor(kMoosInk3)];
    self.currentSchemeLabel.numberOfLines = 0;

    UIStackView *textStack = [MoosUI stackWithViews:@[kicker, self.currentHostLabel, self.currentSchemeLabel]
                                               axis:UILayoutConstraintAxisVertical
                                            spacing:3];
    UIStackView *row = [MoosUI stackWithViews:@[iconCircle, textStack]
                                         axis:UILayoutConstraintAxisHorizontal
                                      spacing:12];
    row.alignment = UIStackViewAlignmentCenter;

    UIView *sep = ServerSeparator(0);
    UILabel *note = [MoosUI wrappingLabelWithText:@"应用的所有请求都会发送到这个地址。团队工作区、会话与推送连接都与服务器绑定。"
                                             font:[MoosTheme auxFont]
                                            color:MoosColor(kMoosInk3)];

    UIStackView *content = [MoosUI stackWithViews:@[row, sep, note]
                                             axis:UILayoutConstraintAxisVertical
                                          spacing:12];

    [card addSubview:content];
    [NSLayoutConstraint activateConstraints:@[
        [iconCircle.widthAnchor constraintEqualToConstant:44],
        [iconCircle.heightAnchor constraintEqualToConstant:44],
        [iconView.centerXAnchor constraintEqualToAnchor:iconCircle.centerXAnchor],
        [iconView.centerYAnchor constraintEqualToAnchor:iconCircle.centerYAnchor],
        [content.leadingAnchor constraintEqualToAnchor:card.leadingAnchor constant:kMoosCardPadding],
        [content.trailingAnchor constraintEqualToAnchor:card.trailingAnchor constant:-kMoosCardPadding],
        [content.topAnchor constraintEqualToAnchor:card.topAnchor constant:14],
        [content.bottomAnchor constraintEqualToAnchor:card.bottomAnchor constant:-14],
    ]];
    [self.stack addArrangedSubview:card];
}

- (void)buildEditCard {
    MoosCardView *card = [[MoosCardView alloc] init];

    UILabel *kicker = ServerKicker(@"更改服务器地址");
    UIView *kickerWrap = [[UIView alloc] init];
    [kickerWrap addSubview:kicker];
    kicker.translatesAutoresizingMaskIntoConstraints = NO;
    [NSLayoutConstraint activateConstraints:@[
        [kicker.leadingAnchor constraintEqualToAnchor:kickerWrap.leadingAnchor],
        [kicker.trailingAnchor constraintEqualToAnchor:kickerWrap.trailingAnchor],
        [kicker.topAnchor constraintEqualToAnchor:kickerWrap.topAnchor],
        [kicker.bottomAnchor constraintEqualToAnchor:kickerWrap.bottomAnchor],
    ]];

    self.serverField = [[MoosFormField alloc] initWithLabel:@"服务器地址" placeholder:@"https://moos.rust.eu.org"];
    self.serverField.textField.keyboardType = UIKeyboardTypeURL;
    self.serverField.textField.autocapitalizationType = UITextAutocapitalizationTypeNone;
    self.serverField.textField.autocorrectionType = UITextAutocorrectionTypeNo;
    self.serverField.textField.spellCheckingType = UITextSpellCheckingTypeNo;
    self.serverField.textField.returnKeyType = UIReturnKeyDone;
    self.serverField.textField.clearButtonMode = UITextFieldViewModeWhileEditing;
    [self.serverField.textField addTarget:self action:@selector(serverTextChanged:) forControlEvents:UIControlEventEditingChanged];
    [self.serverField.textField addTarget:self action:@selector(saveTapped) forControlEvents:UIControlEventEditingDidEndOnExit];

    UILabel *hint = [MoosUI wrappingLabelWithText:@"支持 http:// 或 https:// 开头；省略协议时默认按 https:// 处理。可以填写主机名、IP 或带端口的地址。"
                                             font:[MoosTheme auxFont]
                                            color:MoosColor(kMoosInk3)];

    self.formErrorLabel = [MoosUI wrappingLabelWithText:nil font:[MoosTheme auxFont] color:MoosColor(kMoosRed)];
    self.formErrorLabel.hidden = YES;

    // Warning row: changing server requires re-login.
    UIView *warningRow = [[UIView alloc] init];
    warningRow.translatesAutoresizingMaskIntoConstraints = NO;
    warningRow.backgroundColor = MoosColor(kMoosGoldSoft);
    warningRow.layer.cornerRadius = 12;
    warningRow.layer.masksToBounds = YES;
    UIImageView *warnIcon = [[UIImageView alloc] initWithImage:MoosSymbol(@"exclamationmark.triangle.fill", 14, UIImageSymbolWeightSemibold)];
    warnIcon.translatesAutoresizingMaskIntoConstraints = NO;
    warnIcon.tintColor = MoosColor(kMoosGold);
    warnIcon.contentMode = UIViewContentModeScaleAspectFit;
    UILabel *warnText = [MoosUI wrappingLabelWithText:@"更改服务器后需要重新登录，本地会话与工作区数据会被清空。"
                                                 font:[MoosTheme auxFont]
                                                color:MoosColor(kMoosInk2)];
    [warningRow addSubview:warnIcon];
    [warningRow addSubview:warnText];
    [NSLayoutConstraint activateConstraints:@[
        [warnIcon.leadingAnchor constraintEqualToAnchor:warningRow.leadingAnchor constant:12],
        [warnIcon.topAnchor constraintEqualToAnchor:warningRow.topAnchor constant:12],
        [warnIcon.widthAnchor constraintEqualToConstant:16],
        [warnIcon.heightAnchor constraintEqualToConstant:16],
        [warnText.leadingAnchor constraintEqualToAnchor:warnIcon.trailingAnchor constant:8],
        [warnText.trailingAnchor constraintEqualToAnchor:warningRow.trailingAnchor constant:-12],
        [warnText.topAnchor constraintEqualToAnchor:warningRow.topAnchor constant:10],
        [warnText.bottomAnchor constraintEqualToAnchor:warningRow.bottomAnchor constant:-10],
    ]];

    self.saveButton = [[MoosButton alloc] initWithTitle:@"保存并重新登录"
                                                 symbol:@"arrow.triangle.2.circlepath"
                                                  style:MoosButtonStylePrimary
                                                   size:MoosButtonSizeLarge];
    [self.saveButton addTarget:self action:@selector(saveTapped) forControlEvents:UIControlEventTouchUpInside];

    self.defaultButton = [[MoosButton alloc] initWithTitle:@"恢复默认地址"
                                                    symbol:@"arrow.uturn.backward"
                                                     style:MoosButtonStyleOutline
                                                      size:MoosButtonSizeMedium];
    [self.defaultButton addTarget:self action:@selector(defaultTapped) forControlEvents:UIControlEventTouchUpInside];

    UIStackView *content = [MoosUI stackWithViews:@[kickerWrap, self.serverField, hint, warningRow, self.formErrorLabel, self.saveButton, self.defaultButton]
                                             axis:UILayoutConstraintAxisVertical
                                          spacing:12];
    [content setCustomSpacing:6 afterView:kickerWrap];
    [content setCustomSpacing:10 afterView:hint];

    [card addSubview:content];
    [NSLayoutConstraint activateConstraints:@[
        [content.leadingAnchor constraintEqualToAnchor:card.leadingAnchor constant:kMoosCardPadding],
        [content.trailingAnchor constraintEqualToAnchor:card.trailingAnchor constant:-kMoosCardPadding],
        [content.topAnchor constraintEqualToAnchor:card.topAnchor constant:14],
        [content.bottomAnchor constraintEqualToAnchor:card.bottomAnchor constant:-16],
    ]];
    [self.stack addArrangedSubview:card];
}

- (void)buildInfoCard {
    MoosCardView *card = [[MoosCardView alloc] init];

    NSString *versionValue = [NSString stringWithFormat:@"%@ (%@)", MOOS_APP_VERSION, MOOS_APP_BUILD];

    UIView *r1 = ServerInfoRow(@"app.badge", @"应用名称", MOOS_APP_NAME, NO);
    UIView *r2 = ServerInfoRow(@"tag", @"版本", versionValue, NO);
    UIView *r3 = ServerInfoRow(@"shippingbox", @"开源许可", @"Apache-2.0", NO);
    UIView *r4 = ServerInfoRow(@"globe", @"默认地址", MOOS_DEFAULT_SERVER_URL, YES);

    UIStackView *content = [MoosUI stackWithViews:@[ServerKicker(@"应用信息"), r1, ServerSeparator(0), r2, ServerSeparator(0), r3, ServerSeparator(42), r4]
                                             axis:UILayoutConstraintAxisVertical
                                          spacing:0];
    [content setCustomSpacing:10 afterView:content.arrangedSubviews.firstObject];

    [card addSubview:content];
    [NSLayoutConstraint activateConstraints:@[
        [content.leadingAnchor constraintEqualToAnchor:card.leadingAnchor constant:kMoosCardPadding],
        [content.trailingAnchor constraintEqualToAnchor:card.trailingAnchor constant:-kMoosCardPadding],
        [content.topAnchor constraintEqualToAnchor:card.topAnchor constant:14],
        [content.bottomAnchor constraintEqualToAnchor:card.bottomAnchor constant:-8],
    ]];
    [self.stack addArrangedSubview:card];
}

- (void)buildFooter {
    UILabel *footer = [MoosUI wrappingLabelWithText:@"Moss Desk 客服工作台 · 原生 iOS 客户端\n基于 Objective-C 与 UIKit 构建，以 Apache-2.0 许可开源。"
                                                font:[MoosTheme smallFont]
                                               color:MoosColor(kMoosInk3)];
    footer.textAlignment = NSTextAlignmentCenter;
    footer.numberOfLines = 0;
    [self.stack addArrangedSubview:footer];
}

#pragma mark - State

- (NSString *)currentServer {
    NSString *apiURL = [[MoosApi sharedApi].serverURL stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
    if (apiURL.length > 0) return apiURL;
    return MoosCurrentServerURL();
}

- (void)refreshCurrentServer {
    NSString *current = [self currentServer];
    NSURLComponents *comp = [NSURLComponents componentsWithString:current];
    NSString *host = comp.host ?: current;
    if (comp.port != nil) {
        host = [NSString stringWithFormat:@"%@:%@", host, comp.port];
    }
    NSString *scheme = comp.scheme.lowercaseString ?: @"https";
    self.currentHostLabel.text = host;
    NSString *secure = [scheme isEqualToString:@"https"] ? @"已启用 HTTPS 加密传输" : @"当前使用明文 HTTP 连接，建议改用 HTTPS";
    self.currentSchemeLabel.text = [NSString stringWithFormat:@"%@ · %@", scheme.uppercaseString, secure];
    self.currentSchemeLabel.textColor = [scheme isEqualToString:@"https"] ? MoosColor(kMoosInk3) : MoosColor(kMoosRed);
    if (![self.serverField.textField isFirstResponder] && !self.busy) {
        self.serverField.text = current;
    }
}

- (void)serverTextChanged:(UITextField *)sender {
    (void)sender;
    self.serverField.errorText = nil;
    self.formErrorLabel.hidden = YES;
}

- (void)dismissKeyboard {
    [self.view endEditing:YES];
}

- (void)textFieldDidBeginEditing:(NSNotification *)note {
    id object = note.object;
    if ([object isKindOfClass:[UITextField class]]) {
        self.activeField = (UITextField *)object;
    }
    [self scrollActiveFieldVisible];
}

- (void)keyboardWillChangeFrame:(NSNotification *)note {
    UIWindow *window = self.view.window;
    if (window == nil) return;
    NSDictionary<NSString *, id> *userInfo = note.userInfo ?: @{};
    CGRect keyboardFrame = [userInfo[UIKeyboardFrameEndUserInfoKey] CGRectValue];
    CGRect frameInView = [self.view convertRect:keyboardFrame fromView:window];
    CGFloat overlap = MAX(0.0, CGRectGetMaxY(self.view.bounds) - CGRectGetMinY(frameInView));
    CGFloat extra = MAX(0.0, overlap - self.view.safeAreaInsets.bottom);
    NSTimeInterval duration = [userInfo[UIKeyboardAnimationDurationUserInfoKey] doubleValue];
    NSUInteger curve = [userInfo[UIKeyboardAnimationCurveUserInfoKey] unsignedIntegerValue];
    __weak typeof(self) weakSelf = self;
    [UIView animateWithDuration:MAX(0.1, duration)
                          delay:0
                        options:(UIViewAnimationOptions)(curve << 16)
                     animations:^{
        __strong typeof(weakSelf) strongSelf = weakSelf;
        if (strongSelf == nil) return;
        strongSelf.scrollView.contentInset = UIEdgeInsetsMake(0, 0, extra + (extra > 0 ? 16 : 0), 0);
        strongSelf.scrollView.verticalScrollIndicatorInsets = UIEdgeInsetsMake(0, 0, extra, 0);
    }
                     completion:^(BOOL finished) {
        (void)finished;
        [weakSelf scrollActiveFieldVisible];
    }];
}

- (void)scrollActiveFieldVisible {
    UITextField *field = self.activeField;
    if (field == nil || !field.isFirstResponder) return;
    UIView *target = field.superview ?: field;
    CGRect rect = [target convertRect:target.bounds toView:self.scrollView];
    rect = CGRectInset(rect, 0, -28);
    [self.scrollView scrollRectToVisible:rect animated:YES];
}

#pragma mark - Actions

- (void)defaultTapped {
    self.serverField.text = MOOS_DEFAULT_SERVER_URL;
    self.serverField.errorText = nil;
    self.formErrorLabel.hidden = YES;
    [self.serverField.textField becomeFirstResponder];
}

- (void)saveTapped {
    if (self.busy) return;
    self.serverField.errorText = nil;
    self.formErrorLabel.hidden = YES;

    NSString *raw = self.serverField.text ?: @"";
    NSString *errorMessage = nil;
    NSString *normalized = MoosNormalizeServerURL(raw, &errorMessage);
    if (normalized.length == 0) {
        NSString *message = errorMessage.length > 0 ? errorMessage : @"服务器地址无效";
        self.serverField.errorText = message;
        [MoosToast showMessage:message style:MoosToastStyleError];
        [self.serverField.textField becomeFirstResponder];
        return;
    }
    // Only http / https are allowed (MoosNormalizeServerURL already enforces this;
    // guard again so a future change can never let another scheme through).
    NSString *scheme = [NSURLComponents componentsWithString:normalized].scheme.lowercaseString;
    if (!([scheme isEqualToString:@"http"] || [scheme isEqualToString:@"https"])) {
        NSString *message = @"地址需以 http:// 或 https:// 开头";
        self.serverField.errorText = message;
        [MoosToast showMessage:message style:MoosToastStyleError];
        return;
    }

    NSString *current = [self currentServer];
    if ([normalized isEqualToString:current]) {
        self.serverField.text = normalized;
        [MoosToast showMessage:@"服务器地址未变更" style:MoosToastStyleInfo];
        return;
    }

    [self.view endEditing:YES];
    __weak typeof(self) weakSelf = self;
    UIAlertController *alert = [UIAlertController alertControllerWithTitle:@"更改服务器"
                                                                   message:@"更改服务器后需要重新登录，是否继续？"
                                                            preferredStyle:UIAlertControllerStyleAlert];
    [alert addAction:[UIAlertAction actionWithTitle:@"取消" style:UIAlertActionStyleCancel handler:nil]];
    [alert addAction:[UIAlertAction actionWithTitle:@"继续"
                                              style:UIAlertActionStyleDestructive
                                            handler:^(UIAlertAction *action) {
        (void)action;
        [weakSelf applyServerChange:normalized];
    }]];
    [self presentViewController:alert animated:YES completion:nil];
}

- (void)applyServerChange:(NSString *)normalized {
    if (self.busy) return;
    self.busy = YES;
    self.saveButton.enabled = NO;
    self.saveButton.loading = YES;
    self.defaultButton.enabled = NO;

    // Persist first so the view controller being replaced never writes the old
    // value back; then clear the in-memory session/store and let AppDelegate
    // show the login screen.
    MoosSetCurrentServerURL(normalized);
    [[MoosApi sharedApi] clearSession];
    [[MoosStore sharedStore] reset];

    __weak typeof(self) weakSelf = self;
    dispatch_async(dispatch_get_main_queue(), ^{
        __strong typeof(weakSelf) strongSelf = weakSelf;
        if (strongSelf == nil) return;
        strongSelf.busy = NO;
        strongSelf.saveButton.loading = NO;
        strongSelf.saveButton.enabled = YES;
        strongSelf.defaultButton.enabled = YES;
        [MoosToast showMessage:@"服务器已更改，请重新登录" style:MoosToastStyleSuccess];
        [[NSNotificationCenter defaultCenter] postNotificationName:MOOS_AUTH_EXPIRED_NOTIFICATION object:nil];
    });
}

@end

NS_ASSUME_NONNULL_END
