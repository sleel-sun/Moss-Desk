//
//  LoginViewController.m
//  MossDesk
//
//  Native login screen (see LoginViewController.h). Programmatic UIKit only.
//

#import "LoginViewController.h"
#import "MoosCommon.h"
#import "MoosTheme.h"
#import "MoosUI.h"
#import "MoosApi.h"
#import "MoosStore.h"
#import "TenantPickerViewController.h"

@interface LoginViewController ()
@property (nonatomic, strong) UIScrollView *scrollView;
@property (nonatomic, strong) UIStackView *contentStack;
@property (nonatomic, strong) UIView *serverRow;
@property (nonatomic, strong) UILabel *serverValueLabel;
@property (nonatomic, strong) MoosFormField *serverField;
@property (nonatomic, strong) MoosFormField *emailField;
@property (nonatomic, strong) MoosFormField *passwordField;
@property (nonatomic, strong) UIView *errorBanner;
@property (nonatomic, strong) UILabel *errorLabel;
@property (nonatomic, strong) MoosButton *loginButton;
@property (nonatomic, assign) BOOL serverExpanded;
@property (nonatomic, assign) BOOL pendingBootstrap;
@end

@implementation LoginViewController

- (void)viewDidLoad {
    [super viewDidLoad];
    self.view.backgroundColor = MoosColor(kMoosOat);
    [self buildUI];
    [self registerKeyboardNotifications];
}

- (void)viewWillAppear:(BOOL)animated {
    [super viewWillAppear:animated];
    self.serverValueLabel.text = MoosCurrentServerURL();
}

- (void)dealloc {
    [[NSNotificationCenter defaultCenter] removeObserver:self];
}

- (UIStatusBarStyle)preferredStatusBarStyle {
    return UIStatusBarStyleDarkContent;
}

#pragma mark - UI

- (void)buildUI {
    UIView *view = self.view;

    UIScrollView *scrollView = [[UIScrollView alloc] init];
    scrollView.translatesAutoresizingMaskIntoConstraints = NO;
    scrollView.alwaysBounceVertical = YES;
    scrollView.keyboardDismissMode = UIScrollViewKeyboardDismissModeInteractive;
    scrollView.showsVerticalScrollIndicator = NO;
    [view addSubview:scrollView];
    self.scrollView = scrollView;

    UITapGestureRecognizer *tap = [[UITapGestureRecognizer alloc] initWithTarget:self action:@selector(dismissKeyboard)];
    tap.cancelsTouchesInView = NO;
    [scrollView addGestureRecognizer:tap];

    // Brand block.
    UILabel *kicker = [MoosUI labelWithText:nil font:[MoosTheme kickerFont] color:MoosColor(kMoosInk3)];
    kicker.attributedText = [MoosTheme kicker:@"MOSS DESK · 客服工作台" color:MoosColor(kMoosInk3)];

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
    wordmarkLabel.accessibilityLabel = @"moss.";

    UILabel *title = [MoosUI labelWithText:@"登录工作台" font:[UIFont systemFontOfSize:26 weight:UIFontWeightBold] color:MoosColor(kMoosInk)];
    UILabel *subtitle = [MoosUI wrappingLabelWithText:@"使用团队账号登录，继续处理客户会话。" font:[MoosTheme auxFont] color:MoosColor(kMoosInk3)];

    // Server row (collapsible).
    UIView *serverRow = [[UIView alloc] init];
    [MoosUI styleInputContainer:serverRow];
    serverRow.translatesAutoresizingMaskIntoConstraints = NO;
    serverRow.isAccessibilityElement = YES;
    serverRow.accessibilityTraits = UIAccessibilityTraitButton;
    serverRow.accessibilityLabel = @"服务器地址";
    self.serverRow = serverRow;

    UIImageView *serverIcon = [[UIImageView alloc] initWithImage:MoosSymbol(@"server.rack", 14, UIImageSymbolWeightMedium)];
    serverIcon.tintColor = MoosColor(kMoosInk3);
    serverIcon.translatesAutoresizingMaskIntoConstraints = NO;
    [serverIcon.widthAnchor constraintEqualToConstant:18].active = YES;

    UILabel *serverTitle = [MoosUI labelWithText:@"服务器" font:[MoosTheme auxFont] color:MoosColor(kMoosInk3)];

    UILabel *serverValue = [MoosUI labelWithText:MoosCurrentServerURL() font:[MoosTheme monoSmallFont] color:MoosColor(kMoosInk2)];
    serverValue.lineBreakMode = NSLineBreakByTruncatingMiddle;
    serverValue.textAlignment = NSTextAlignmentRight;
    serverValue.translatesAutoresizingMaskIntoConstraints = NO;
    [serverValue setContentHuggingPriority:UILayoutPriorityDefaultLow forAxis:UILayoutConstraintAxisHorizontal];
    [serverValue setContentCompressionResistancePriority:UILayoutPriorityDefaultLow forAxis:UILayoutConstraintAxisHorizontal];
    self.serverValueLabel = serverValue;

    UIImageView *chevron = [[UIImageView alloc] initWithImage:MoosSymbol(@"chevron.down", 12, UIImageSymbolWeightSemibold)];
    chevron.tintColor = MoosColor(kMoosInk3);
    chevron.translatesAutoresizingMaskIntoConstraints = NO;
    [chevron.widthAnchor constraintEqualToConstant:14].active = YES;

    UIStackView *serverRowStack = [MoosUI stackWithViews:@[serverIcon, serverTitle, [MoosUI spacer], serverValue, chevron]
                                                    axis:UILayoutConstraintAxisHorizontal
                                                 spacing:8];
    serverRowStack.alignment = UIStackViewAlignmentCenter;
    serverRowStack.translatesAutoresizingMaskIntoConstraints = NO;
    [serverRow addSubview:serverRowStack];
    [NSLayoutConstraint activateConstraints:@[
        [serverRow.heightAnchor constraintEqualToConstant:44],
        [serverRowStack.leadingAnchor constraintEqualToAnchor:serverRow.leadingAnchor constant:12],
        [serverRowStack.trailingAnchor constraintEqualToAnchor:serverRow.trailingAnchor constant:-12],
        [serverRowStack.centerYAnchor constraintEqualToAnchor:serverRow.centerYAnchor],
    ]];
    UITapGestureRecognizer *rowTap = [[UITapGestureRecognizer alloc] initWithTarget:self action:@selector(toggleServer)];
    [serverRow addGestureRecognizer:rowTap];

    MoosFormField *serverField = [[MoosFormField alloc] initWithLabel:@"服务器地址" placeholder:@"https://moos.example.com"];
    serverField.textField.keyboardType = UIKeyboardTypeURL;
    serverField.textField.autocapitalizationType = UITextAutocapitalizationTypeNone;
    serverField.textField.autocorrectionType = UITextAutocorrectionTypeNo;
    serverField.textField.textContentType = @"URL";
    serverField.textField.returnKeyType = UIReturnKeyDone;
    serverField.hidden = YES;
    __weak typeof(self) weakSelf = self;
    serverField.textField.onReturn = ^{
        [weakSelf applyServerFieldAndCollapse:YES];
    };
    self.serverField = serverField;

    // Email.
    MoosFormField *emailField = [[MoosFormField alloc] initWithLabel:@"邮箱" placeholder:@"name@company.com"];
    emailField.textField.keyboardType = UIKeyboardTypeEmailAddress;
    emailField.textField.autocapitalizationType = UITextAutocapitalizationTypeNone;
    emailField.textField.autocorrectionType = UITextAutocorrectionTypeNo;
    emailField.textField.textContentType = UITextContentTypeUsername;
    emailField.textField.returnKeyType = UIReturnKeyNext;
    emailField.textField.onReturn = ^{
        [weakSelf.passwordField.textField becomeFirstResponder];
    };
    [emailField.textField addTarget:self action:@selector(fieldChanged) forControlEvents:UIControlEventEditingChanged];
    self.emailField = emailField;

    // Password.
    MoosFormField *passwordField = [[MoosFormField alloc] initWithLabel:@"密码" placeholder:@"输入密码"];
    passwordField.textField.secureTextEntry = YES;
    passwordField.textField.showsSecureToggle = YES;
    passwordField.textField.textContentType = UITextContentTypePassword;
    passwordField.textField.returnKeyType = UIReturnKeyGo;
    passwordField.textField.onReturn = ^{
        [weakSelf loginTapped];
    };
    [passwordField.textField addTarget:self action:@selector(fieldChanged) forControlEvents:UIControlEventEditingChanged];
    self.passwordField = passwordField;

    // Error banner.
    UIView *banner = [[UIView alloc] init];
    banner.backgroundColor = MoosColor(kMoosRedSoft);
    banner.layer.cornerRadius = 12.0;
    banner.layer.cornerCurve = kCACornerCurveContinuous;
    banner.translatesAutoresizingMaskIntoConstraints = NO;
    banner.hidden = YES;
    self.errorBanner = banner;

    UIImageView *errorIcon = [[UIImageView alloc] initWithImage:MoosSymbol(@"exclamationmark.triangle.fill", 13, UIImageSymbolWeightMedium)];
    errorIcon.tintColor = MoosColor(kMoosRed);
    errorIcon.translatesAutoresizingMaskIntoConstraints = NO;
    [errorIcon.widthAnchor constraintEqualToConstant:16].active = YES;

    UILabel *errorLabel = [MoosUI wrappingLabelWithText:nil font:[MoosTheme auxFont] color:MoosColor(kMoosRed)];
    errorLabel.translatesAutoresizingMaskIntoConstraints = NO;
    self.errorLabel = errorLabel;

    UIStackView *bannerStack = [MoosUI stackWithViews:@[errorIcon, errorLabel] axis:UILayoutConstraintAxisHorizontal spacing:8];
    bannerStack.alignment = UIStackViewAlignmentTop;
    bannerStack.translatesAutoresizingMaskIntoConstraints = NO;
    [banner addSubview:bannerStack];
    [NSLayoutConstraint activateConstraints:@[
        [bannerStack.topAnchor constraintEqualToAnchor:banner.topAnchor constant:10],
        [bannerStack.leadingAnchor constraintEqualToAnchor:banner.leadingAnchor constant:12],
        [bannerStack.trailingAnchor constraintEqualToAnchor:banner.trailingAnchor constant:-12],
        [bannerStack.bottomAnchor constraintEqualToAnchor:banner.bottomAnchor constant:-10],
    ]];

    // Primary button.
    MoosButton *loginButton = [MoosButton buttonWithTitle:@"登录工作台" symbol:@"arrow.right.circle.fill" style:MoosButtonStylePrimary size:MoosButtonSizeLarge target:self action:@selector(loginTapped)];
    self.loginButton = loginButton;

    // Footer.
    UILabel *footer = [MoosUI labelWithText:[NSString stringWithFormat:@"%@ %@ · 原生 iOS 客户端", MOOS_APP_NAME, MOOS_APP_VERSION] font:[MoosTheme smallFont] color:MoosColor(kMoosInk4)];
    footer.textAlignment = NSTextAlignmentCenter;

    UIStackView *stack = [MoosUI stackWithViews:@[kicker, wordmarkLabel, title, subtitle, serverRow, serverField, emailField, passwordField, banner, loginButton, footer]
                                           axis:UILayoutConstraintAxisVertical
                                        spacing:14];
    stack.alignment = UIStackViewAlignmentFill;
    stack.translatesAutoresizingMaskIntoConstraints = NO;
    [stack setCustomSpacing:2 afterView:kicker];
    [stack setCustomSpacing:4 afterView:wordmarkLabel];
    [stack setCustomSpacing:16 afterView:subtitle];
    [stack setCustomSpacing:8 afterView:serverRow];
    [stack setCustomSpacing:18 afterView:banner];
    [stack setCustomSpacing:22 afterView:loginButton];
    [scrollView addSubview:stack];
    self.contentStack = stack;

    UILayoutGuide *safe = view.safeAreaLayoutGuide;
    [NSLayoutConstraint activateConstraints:@[
        [scrollView.topAnchor constraintEqualToAnchor:safe.topAnchor],
        [scrollView.leadingAnchor constraintEqualToAnchor:view.leadingAnchor],
        [scrollView.trailingAnchor constraintEqualToAnchor:view.trailingAnchor],
        [scrollView.bottomAnchor constraintEqualToAnchor:view.bottomAnchor],

        [stack.topAnchor constraintEqualToAnchor:scrollView.contentLayoutGuide.topAnchor constant:64],
        [stack.leadingAnchor constraintEqualToAnchor:scrollView.frameLayoutGuide.leadingAnchor constant:24],
        [stack.trailingAnchor constraintEqualToAnchor:scrollView.frameLayoutGuide.trailingAnchor constant:-24],
        [stack.bottomAnchor constraintEqualToAnchor:scrollView.contentLayoutGuide.bottomAnchor constant:-28],
    ]];

    [scrollView layoutIfNeeded];
}

#pragma mark - Server address

- (void)toggleServer {
    [self.view endEditing:YES];
    self.serverExpanded = !self.serverExpanded;
    if (self.serverExpanded) {
        self.serverField.text = MoosCurrentServerURL();
        self.serverField.errorText = nil;
    }
    [UIView animateWithDuration:0.24 animations:^{
        self.serverField.hidden = !self.serverExpanded;
        [self.contentStack layoutIfNeeded];
    }];
    if (self.serverExpanded) {
        [self.serverField.textField becomeFirstResponder];
    }
}

/// Validates the server field; when valid stores it and (if it changed) drops
/// any session for the previous server. Returns YES when the field is valid.
- (BOOL)applyServerFieldAndCollapse:(BOOL)collapse {
    if (!self.serverExpanded) return YES;
    NSString *errorText = nil;
    NSString *normalized = MoosNormalizeServerURL(self.serverField.text, &errorText);
    if (normalized == nil) {
        self.serverField.errorText = errorText ?: @"服务器地址无效";
        return NO;
    }
    self.serverField.errorText = nil;
    if (![normalized isEqualToString:MoosCurrentServerURL()]) {
        MoosSetCurrentServerURL(normalized);
        [[MoosApi sharedApi] clearSession];
        [[MoosStore sharedStore] reset];
        self.pendingBootstrap = NO;
        [self.loginButton setTitleText:@"登录工作台"];
        [self hideError];
    }
    self.serverValueLabel.text = normalized;
    self.serverField.text = normalized;
    if (collapse) {
        self.serverExpanded = NO;
        [self.view endEditing:YES];
        [UIView animateWithDuration:0.24 animations:^{
            self.serverField.hidden = YES;
            [self.contentStack layoutIfNeeded];
        }];
    }
    return YES;
}

#pragma mark - Actions

- (void)dismissKeyboard {
    [self.view endEditing:YES];
}

- (void)fieldChanged {
    [self hideError];
    self.emailField.errorText = nil;
    self.passwordField.errorText = nil;
}

- (void)loginTapped {
    if (self.loginButton.loading) return;
    if (![self applyServerFieldAndCollapse:NO]) {
        [self.serverField.textField becomeFirstResponder];
        return;
    }
    [self.view endEditing:YES];
    [self hideError];

    if (self.pendingBootstrap) {
        [self loadBootstrapAfterAuth];
        return;
    }

    NSString *email = MoosTrimmed(self.emailField.text);
    NSString *password = self.passwordField.text ?: @"";
    self.emailField.errorText = nil;
    self.passwordField.errorText = nil;
    if (email.length == 0) {
        self.emailField.errorText = @"请输入邮箱";
        [self.emailField.textField becomeFirstResponder];
        return;
    }
    if ([email rangeOfString:@"@"].location == NSNotFound) {
        self.emailField.errorText = @"邮箱格式不正确";
        [self.emailField.textField becomeFirstResponder];
        return;
    }
    if (password.length == 0) {
        self.passwordField.errorText = @"请输入密码";
        [self.passwordField.textField becomeFirstResponder];
        return;
    }

    self.loginButton.loading = YES;
    __weak typeof(self) weakSelf = self;
    [[MoosApi sharedApi] loginWithEmail:email password:password completion:^(id json, NSError *error) {
        LoginViewController *strong = weakSelf;
        if (strong == nil) return;
        if (error != nil) {
            strong.loginButton.loading = NO;
            [strong showError:[MoosApi messageForError:error] ?: @"登录失败，请稍后重试"];
            return;
        }
        NSDictionary *payload = [json isKindOfClass:[NSDictionary class]] ? (NSDictionary *)json : @{};
        [[MoosStore sharedStore] applyAuthPayload:payload];
        NSArray<NSDictionary *> *tenants = [MoosStore sharedStore].tenants;
        if (tenants.count > 1) {
            // Let the user pick a workspace; the picker finishes auth itself.
            strong.loginButton.loading = NO;
            TenantPickerViewController *picker = [[TenantPickerViewController alloc] init];
            picker.onFinished = ^{
                [strong onAuthFinished];
            };
            [strong.navigationController pushViewController:picker animated:YES];
            return;
        }
        [strong loadBootstrapAfterAuth];
    }];
}

- (void)loadBootstrapAfterAuth {
    self.loginButton.loading = YES;
    self.pendingBootstrap = NO;
    [self hideError];
    __weak typeof(self) weakSelf = self;
    [[MoosStore sharedStore] loadBootstrapWithCompletion:^(NSError *error) {
        LoginViewController *strong = weakSelf;
        if (strong == nil) return;
        if (error == nil) {
            strong.loginButton.loading = NO;
            [strong onAuthFinished];
            return;
        }
        NSInteger status = [error.userInfo[MoosApiErrorStatusKey] integerValue];
        strong.loginButton.loading = NO;
        if (status == 401 || status == 403) {
            [[MoosApi sharedApi] clearSession];
            [[MoosStore sharedStore] reset];
            [strong showError:@"登录已失效，请重新登录"];
            return;
        }
        strong.pendingBootstrap = YES;
        [strong.loginButton setTitleText:@"重试加载工作台"];
        [strong showError:[NSString stringWithFormat:@"登录成功，但加载工作台失败：%@", [MoosApi messageForError:error] ?: @"网络异常"]];
    }];
}

- (void)onAuthFinished {
    if (self.onAuthenticated) self.onAuthenticated();
}

#pragma mark - Error banner

- (void)showError:(NSString *)message {
    self.errorLabel.text = message;
    BOOL wasHidden = self.errorBanner.hidden;
    if (wasHidden) {
        self.errorBanner.hidden = NO;
        [self.contentStack layoutIfNeeded];
    }
}

- (void)hideError {
    if (!self.errorBanner.hidden) {
        self.errorBanner.hidden = YES;
    }
}

#pragma mark - Keyboard

- (void)registerKeyboardNotifications {
    NSNotificationCenter *nc = [NSNotificationCenter defaultCenter];
    [nc addObserver:self selector:@selector(keyboardWillChangeFrame:) name:UIKeyboardWillChangeFrameNotification object:nil];
    [nc addObserver:self selector:@selector(keyboardWillHide:) name:UIKeyboardWillHideNotification object:nil];
}

- (void)keyboardWillChangeFrame:(NSNotification *)notification {
    NSDictionary *info = notification.userInfo;
    CGRect endFrame = [info[UIKeyboardFrameEndUserInfoKey] CGRectValue];
    CGRect windowFrame = self.view.window ? [self.view convertRect:endFrame fromView:nil] : endFrame;
    CGFloat overlap = MAX(0.0, CGRectGetMaxY(self.view.bounds) - CGRectGetMinY(windowFrame));
    NSTimeInterval duration = [info[UIKeyboardAnimationDurationUserInfoKey] doubleValue];
    NSUInteger curve = [info[UIKeyboardAnimationCurveUserInfoKey] unsignedIntegerValue];
    [UIView animateWithDuration:duration delay:0 options:(UIViewAnimationOptions)(curve << 16) | UIViewAnimationOptionBeginFromCurrentState animations:^{
        self.scrollView.contentInset = UIEdgeInsetsMake(0, 0, overlap, 0);
        self.scrollView.verticalScrollIndicatorInsets = UIEdgeInsetsMake(0, 0, overlap, 0);
        [self scrollToActiveField];
    } completion:nil];
}

- (void)keyboardWillHide:(NSNotification *)notification {
    NSDictionary *info = notification.userInfo;
    NSTimeInterval duration = [info[UIKeyboardAnimationDurationUserInfoKey] doubleValue];
    NSUInteger curve = [info[UIKeyboardAnimationCurveUserInfoKey] unsignedIntegerValue];
    [UIView animateWithDuration:duration delay:0 options:(UIViewAnimationOptions)(curve << 16) | UIViewAnimationOptionBeginFromCurrentState animations:^{
        self.scrollView.contentInset = UIEdgeInsetsZero;
        self.scrollView.verticalScrollIndicatorInsets = UIEdgeInsetsZero;
    } completion:nil];
}

- (void)scrollToActiveField {
    MoosFormField *firstResponder = nil;
    NSArray<MoosFormField *> *fields = @[self.serverField, self.emailField, self.passwordField];
    for (MoosFormField *candidate in fields) {
        if (candidate.textField.isFirstResponder) {
            firstResponder = candidate;
            break;
        }
    }
    if (firstResponder == nil) return;
    CGRect rect = [firstResponder convertRect:firstResponder.bounds toView:self.scrollView];
    rect = CGRectInset(rect, 0, -24);
    [self.scrollView scrollRectToVisible:rect animated:YES];
}

@end
