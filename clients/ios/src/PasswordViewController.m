//
//  PasswordViewController.m
//  MossDesk
//
//  「修改密码」— current + new + confirm password form
//  (POST /api/auth/change-password).
//

#import "PasswordViewController.h"

#import "MoosUI.h"
#import "MoosStore.h"
#import "MoosApi.h"

NS_ASSUME_NONNULL_BEGIN

static UILabel *PasswordKickerLabel(NSString *title) {
    UILabel *label = [MoosUI labelWithText:nil font:[MoosTheme kickerFont] color:MoosColor(kMoosInk3)];
    label.attributedText = [MoosTheme kicker:title color:MoosColor(kMoosInk3)];
    return label;
}

@interface PasswordViewController ()

@property (nonatomic, strong) MoosTopBar *topBar;
@property (nonatomic, strong) UIScrollView *scrollView;
@property (nonatomic, strong) UIStackView *stack;

@property (nonatomic, strong) MoosFormField *currentField;
@property (nonatomic, strong) MoosFormField *passwordField;
@property (nonatomic, strong) MoosFormField *confirmPasswordField;
@property (nonatomic, strong) UILabel *formErrorLabel;
@property (nonatomic, strong) MoosButton *submitButton;

@property (nonatomic, assign) BOOL busy;
@property (nonatomic, weak, nullable) UITextField *activeField;

@end

@implementation PasswordViewController

- (instancetype)init {
    self = [super initWithNibName:nil bundle:nil];
    if (self) {
        self.title = @"修改密码";
    }
    return self;
}

- (void)dealloc {
    [[NSNotificationCenter defaultCenter] removeObserver:self];
}

- (void)viewDidLoad {
    [super viewDidLoad];
    self.view.backgroundColor = MoosColor(kMoosPaper);

    self.topBar = [[MoosTopBar alloc] initWithTitle:@"修改密码" subtitle:nil large:NO];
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

    // --- Hint card ---
    MoosCardView *hintCard = [[MoosCardView alloc] init];
    UIView *iconCircle = [[UIView alloc] init];
    iconCircle.translatesAutoresizingMaskIntoConstraints = NO;
    iconCircle.backgroundColor = MoosColor(kMoosGoldSoft);
    iconCircle.layer.cornerRadius = 18;
    iconCircle.layer.masksToBounds = YES;
    iconCircle.userInteractionEnabled = NO;
    UIImageView *iconView = [[UIImageView alloc] initWithImage:MoosSymbol(@"lock.shield", 17, UIImageSymbolWeightSemibold)];
    iconView.translatesAutoresizingMaskIntoConstraints = NO;
    iconView.tintColor = MoosColor(kMoosGold);
    iconView.contentMode = UIViewContentModeScaleAspectFit;
    [iconCircle addSubview:iconView];
    [NSLayoutConstraint activateConstraints:@[
        [iconCircle.widthAnchor constraintEqualToConstant:36],
        [iconCircle.heightAnchor constraintEqualToConstant:36],
        [iconView.centerXAnchor constraintEqualToAnchor:iconCircle.centerXAnchor],
        [iconView.centerYAnchor constraintEqualToAnchor:iconCircle.centerYAnchor],
    ]];
    UILabel *hintTitle = [MoosUI labelWithText:@"设置一个更安全的新密码" font:[MoosTheme bodyMediumFont] color:MoosColor(kMoosInk)];
    UILabel *hintText = [MoosUI wrappingLabelWithText:@"密码至少需要 8 位字符。修改成功后，其他设备上的旧会话将失效，当前设备保持登录。"
                                                 font:[MoosTheme auxFont]
                                                color:MoosColor(kMoosInk3)];
    UIStackView *hintTextStack = [MoosUI stackWithViews:@[hintTitle, hintText]
                                                   axis:UILayoutConstraintAxisVertical
                                                spacing:3];
    UIStackView *hintRow = [MoosUI stackWithViews:@[iconCircle, hintTextStack]
                                             axis:UILayoutConstraintAxisHorizontal
                                          spacing:10];
    hintRow.alignment = UIStackViewAlignmentTop;
    [hintCard addSubview:hintRow];
    [NSLayoutConstraint activateConstraints:@[
        [hintRow.leadingAnchor constraintEqualToAnchor:hintCard.leadingAnchor constant:kMoosCardPadding],
        [hintRow.trailingAnchor constraintEqualToAnchor:hintCard.trailingAnchor constant:-kMoosCardPadding],
        [hintRow.topAnchor constraintEqualToAnchor:hintCard.topAnchor constant:14],
        [hintRow.bottomAnchor constraintEqualToAnchor:hintCard.bottomAnchor constant:-14],
    ]];
    [self.stack addArrangedSubview:hintCard];

    // --- Form card ---
    MoosCardView *formCard = [[MoosCardView alloc] init];

    self.currentField = [[MoosFormField alloc] initWithLabel:@"当前密码" placeholder:@"输入当前使用的密码"];
    self.currentField.textField.showsSecureToggle = YES;
    self.currentField.textField.textContentType = UITextContentTypePassword;
    self.currentField.textField.returnKeyType = UIReturnKeyNext;
    [self.currentField.textField addTarget:self action:@selector(currentChanged:) forControlEvents:UIControlEventEditingChanged];
    [self.currentField.textField addTarget:self action:@selector(focusNewPassword) forControlEvents:UIControlEventEditingDidEndOnExit];

    self.passwordField = [[MoosFormField alloc] initWithLabel:@"新密码" placeholder:@"至少 8 位字符"];
    self.passwordField.textField.showsSecureToggle = YES;
    self.passwordField.textField.textContentType = UITextContentTypeNewPassword;
    self.passwordField.textField.returnKeyType = UIReturnKeyNext;
    [self.passwordField.textField addTarget:self action:@selector(newChanged:) forControlEvents:UIControlEventEditingChanged];
    [self.passwordField.textField addTarget:self action:@selector(focusConfirmPassword) forControlEvents:UIControlEventEditingDidEndOnExit];

    self.confirmPasswordField = [[MoosFormField alloc] initWithLabel:@"确认新密码" placeholder:@"再次输入新密码"];
    self.confirmPasswordField.textField.showsSecureToggle = YES;
    self.confirmPasswordField.textField.textContentType = UITextContentTypeNewPassword;
    self.confirmPasswordField.textField.returnKeyType = UIReturnKeyDone;
    [self.confirmPasswordField.textField addTarget:self action:@selector(confirmChanged:) forControlEvents:UIControlEventEditingChanged];
    [self.confirmPasswordField.textField addTarget:self action:@selector(submitTapped) forControlEvents:UIControlEventEditingDidEndOnExit];

    self.formErrorLabel = [MoosUI wrappingLabelWithText:nil font:[MoosTheme auxFont] color:MoosColor(kMoosRed)];
    self.formErrorLabel.hidden = YES;

    UILabel *kicker = PasswordKickerLabel(@"修改密码");
    UIStackView *formContent = [MoosUI stackWithViews:@[kicker, self.currentField, self.passwordField, self.confirmPasswordField, self.formErrorLabel]
                                                 axis:UILayoutConstraintAxisVertical
                                              spacing:14];
    [formContent setCustomSpacing:4 afterView:kicker];
    [formCard addSubview:formContent];
    [NSLayoutConstraint activateConstraints:@[
        [formContent.leadingAnchor constraintEqualToAnchor:formCard.leadingAnchor constant:kMoosCardPadding],
        [formContent.trailingAnchor constraintEqualToAnchor:formCard.trailingAnchor constant:-kMoosCardPadding],
        [formContent.topAnchor constraintEqualToAnchor:formCard.topAnchor constant:14],
        [formContent.bottomAnchor constraintEqualToAnchor:formCard.bottomAnchor constant:-16],
    ]];
    [self.stack addArrangedSubview:formCard];

    self.submitButton = [[MoosButton alloc] initWithTitle:@"确认修改"
                                                   symbol:@"checkmark.shield"
                                                    style:MoosButtonStylePrimary
                                                     size:MoosButtonSizeLarge];
    [self.submitButton addTarget:self action:@selector(submitTapped) forControlEvents:UIControlEventTouchUpInside];
    [self.stack addArrangedSubview:self.submitButton];

    UILabel *tipLabel = [MoosUI wrappingLabelWithText:@"修改密码后请使用新密码重新登录其他设备。"
                                                 font:[MoosTheme smallFont]
                                                color:MoosColor(kMoosInk3)];
    tipLabel.textAlignment = NSTextAlignmentCenter;
    [self.stack addArrangedSubview:tipLabel];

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
}

#pragma mark - Interaction

- (void)currentChanged:(UITextField *)sender {
    (void)sender;
    self.currentField.errorText = nil;
    self.formErrorLabel.hidden = YES;
}

- (void)newChanged:(UITextField *)sender {
    (void)sender;
    self.passwordField.errorText = nil;
    self.confirmPasswordField.errorText = nil;
    self.formErrorLabel.hidden = YES;
}

- (void)confirmChanged:(UITextField *)sender {
    (void)sender;
    self.confirmPasswordField.errorText = nil;
    self.formErrorLabel.hidden = YES;
}

- (void)focusNewPassword {
    [self.passwordField.textField becomeFirstResponder];
}

- (void)focusConfirmPassword {
    [self.confirmPasswordField.textField becomeFirstResponder];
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
    rect = CGRectInset(rect, 0, -24);
    [self.scrollView scrollRectToVisible:rect animated:YES];
}

#pragma mark - Submit

- (void)submitTapped {
    if (self.busy) return;
    self.currentField.errorText = nil;
    self.passwordField.errorText = nil;
    self.confirmPasswordField.errorText = nil;
    self.formErrorLabel.hidden = YES;

    NSString *current = self.currentField.text ?: @"";
    NSString *newPassword = self.passwordField.text ?: @"";
    NSString *confirm = self.confirmPasswordField.text ?: @"";

    if (current.length == 0) {
        self.currentField.errorText = @"请填写当前密码";
        [self.currentField.textField becomeFirstResponder];
        return;
    }
    if (newPassword.length == 0) {
        self.passwordField.errorText = @"请填写新密码";
        [self.passwordField.textField becomeFirstResponder];
        return;
    }
    if (newPassword.length < 8) {
        self.passwordField.errorText = @"密码至少需要 8 位字符";
        [self.passwordField.textField becomeFirstResponder];
        return;
    }
    if (newPassword.length > 200) {
        self.passwordField.errorText = @"密码过长";
        [self.passwordField.textField becomeFirstResponder];
        return;
    }
    if (confirm.length == 0) {
        self.confirmPasswordField.errorText = @"请再次输入新密码";
        [self.confirmPasswordField.textField becomeFirstResponder];
        return;
    }
    if (![newPassword isEqualToString:confirm]) {
        self.confirmPasswordField.errorText = @"两次输入的新密码不一致";
        [self.confirmPasswordField.textField becomeFirstResponder];
        return;
    }

    [self.view endEditing:YES];
    self.busy = YES;
    self.submitButton.enabled = NO;
    self.submitButton.loading = YES;
    __weak typeof(self) weakSelf = self;
    [[MoosStore sharedStore] changePasswordFrom:current to:newPassword completion:^(NSError * _Nullable error) {
        __strong typeof(weakSelf) strongSelf = weakSelf;
        if (strongSelf == nil) return;
        strongSelf.busy = NO;
        strongSelf.submitButton.loading = NO;
        strongSelf.submitButton.enabled = YES;
        if (error != nil) {
            NSString *message = [MoosApi messageForError:error];
            if ([message containsString:@"当前密码"]) {
                strongSelf.currentField.errorText = message;
                [strongSelf.currentField.textField becomeFirstResponder];
            } else if ([message containsString:@"密码"]) {
                strongSelf.passwordField.errorText = message;
                [strongSelf.passwordField.textField becomeFirstResponder];
            } else {
                strongSelf.formErrorLabel.text = message;
                strongSelf.formErrorLabel.hidden = NO;
            }
            [MoosToast showMessage:message style:MoosToastStyleError];
            return;
        }
        [MoosToast showMessage:@"密码已修改" style:MoosToastStyleSuccess];
        [strongSelf.navigationController popViewControllerAnimated:YES];
    }];
}

@end

NS_ASSUME_NONNULL_END
