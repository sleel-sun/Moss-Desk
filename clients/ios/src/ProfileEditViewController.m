//
//  ProfileEditViewController.m
//  MossDesk
//
//  「编辑资料」— edit name + email (POST /api/auth/profile).
//

#import "ProfileEditViewController.h"

#import "MoosUI.h"
#import "MoosStore.h"
#import "MoosApi.h"

NS_ASSUME_NONNULL_BEGIN

static NSString *ProfileTrim(NSString *text) {
    return [text stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
}

static BOOL ProfileLooksLikeEmail(NSString *email) {
    static NSRegularExpression *regex = nil;
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{
        regex = [NSRegularExpression regularExpressionWithPattern:@"^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$"
                                                          options:0
                                                            error:nil];
    });
    if (email.length == 0) return NO;
    NSRange full = NSMakeRange(0, email.length);
    return [regex firstMatchInString:email options:0 range:full] != nil;
}

static UILabel *ProfileKickerLabel(NSString *title) {
    UILabel *label = [MoosUI labelWithText:nil font:[MoosTheme kickerFont] color:MoosColor(kMoosInk3)];
    label.attributedText = [MoosTheme kicker:title color:MoosColor(kMoosInk3)];
    return label;
}

static UIColor *ProfileRoleBackground(NSString *role) {
    NSString *normalized = [role lowercaseString];
    if ([normalized isEqualToString:@"owner"] || [normalized isEqualToString:@"admin"]) return MoosColor(kMoosCoralSoft);
    if ([normalized isEqualToString:@"agent"]) return MoosColor(kMoosForestSoft);
    return MoosColor(kMoosOat);
}

@interface ProfileEditViewController ()

@property (nonatomic, strong) MoosTopBar *topBar;
@property (nonatomic, strong) UIScrollView *scrollView;
@property (nonatomic, strong) UIStackView *stack;

@property (nonatomic, strong) MoosAvatarView *avatarView;
@property (nonatomic, strong) UILabel *previewNameLabel;
@property (nonatomic, strong) UILabel *previewEmailLabel;
@property (nonatomic, strong) MoosPillLabel *rolePill;

@property (nonatomic, strong) MoosFormField *nameField;
@property (nonatomic, strong) MoosFormField *emailField;
@property (nonatomic, strong) UILabel *formErrorLabel;
@property (nonatomic, strong) MoosButton *saveButton;

@property (nonatomic, assign) BOOL busy;
@property (nonatomic, weak, nullable) UITextField *activeField;

@end

@implementation ProfileEditViewController

- (instancetype)init {
    self = [super initWithNibName:nil bundle:nil];
    if (self) {
        self.title = @"编辑资料";
    }
    return self;
}

- (void)dealloc {
    [[NSNotificationCenter defaultCenter] removeObserver:self];
}

- (void)viewDidLoad {
    [super viewDidLoad];
    self.view.backgroundColor = MoosColor(kMoosPaper);

    MoosStore *store = [MoosStore sharedStore];
    NSDictionary *member = store.currentUser ?: @{};
    NSDictionary *user = store.user ?: @{};
    NSString *name = MoosString(member[@"name"]);
    if (name.length == 0) name = MoosString(user[@"name"]);
    NSString *email = MoosString(member[@"email"]);
    if (email.length == 0) email = MoosString(user[@"email"]);
    NSString *role = MoosString(member[@"role"]);
    NSString *colorHex = MoosString(member[@"color"]);
    if (colorHex.length == 0) colorHex = MoosString(store.tenant[@"color"]);

    self.topBar = [[MoosTopBar alloc] initWithTitle:@"编辑资料" subtitle:nil large:NO];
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

    // --- Preview card ---
    MoosCardView *previewCard = [[MoosCardView alloc] init];
    self.avatarView = [[MoosAvatarView alloc] initWithName:name colorHex:colorHex diameter:56];
    self.avatarView.translatesAutoresizingMaskIntoConstraints = NO;
    [self.avatarView.widthAnchor constraintEqualToConstant:56].active = YES;
    [self.avatarView.heightAnchor constraintEqualToConstant:56].active = YES;

    self.previewNameLabel = [MoosUI labelWithText:name.length > 0 ? name : @"未命名成员"
                                             font:[UIFont systemFontOfSize:18 weight:UIFontWeightSemibold]
                                            color:MoosColor(kMoosInk)];
    self.previewEmailLabel = [MoosUI labelWithText:email.length > 0 ? email : @"未填写邮箱"
                                              font:[MoosTheme auxFont]
                                             color:MoosColor(kMoosInk3)];
    self.previewEmailLabel.lineBreakMode = NSLineBreakByTruncatingMiddle;

    UIStackView *previewText = [MoosUI stackWithViews:@[self.previewNameLabel, self.previewEmailLabel]
                                                 axis:UILayoutConstraintAxisVertical
                                              spacing:3];
    [previewText setCustomSpacing:0 afterView:self.previewNameLabel];

    self.rolePill = [[MoosPillLabel alloc] initWithText:[MoosTheme roleLabel:role]
                                                   color:[MoosTheme roleColor:role]
                                              background:ProfileRoleBackground(role)];
    self.rolePill.hidden = (role.length == 0);

    UIStackView *previewRow = [MoosUI stackWithViews:@[self.avatarView, previewText, self.rolePill]
                                                axis:UILayoutConstraintAxisHorizontal
                                             spacing:12];
    previewRow.alignment = UIStackViewAlignmentCenter;

    UILabel *previewNote = [MoosUI wrappingLabelWithText:@"修改后姓名与邮箱会同步到团队成员列表；头像与角色由管理员在网页端维护。"
                                                    font:[MoosTheme smallFont]
                                                   color:MoosColor(kMoosInk3)];
    UIStackView *previewContent = [MoosUI stackWithViews:@[previewRow, previewNote]
                                                    axis:UILayoutConstraintAxisVertical
                                                 spacing:10];
    [previewCard addSubview:previewContent];
    [NSLayoutConstraint activateConstraints:@[
        [previewContent.leadingAnchor constraintEqualToAnchor:previewCard.leadingAnchor constant:kMoosCardPadding],
        [previewContent.trailingAnchor constraintEqualToAnchor:previewCard.trailingAnchor constant:-kMoosCardPadding],
        [previewContent.topAnchor constraintEqualToAnchor:previewCard.topAnchor constant:14],
        [previewContent.bottomAnchor constraintEqualToAnchor:previewCard.bottomAnchor constant:-14],
    ]];
    [self.stack addArrangedSubview:previewCard];

    // --- Form card ---
    MoosCardView *formCard = [[MoosCardView alloc] init];
    UILabel *formKicker = ProfileKickerLabel(@"基本资料");
    self.nameField = [[MoosFormField alloc] initWithLabel:@"姓名" placeholder:@"你的姓名（必填）"];
    self.nameField.text = name;
    self.nameField.textField.returnKeyType = UIReturnKeyNext;
    self.nameField.textField.autocapitalizationType = UITextAutocapitalizationTypeWords;
    self.nameField.textField.textContentType = UITextContentTypeName;
    [self.nameField.textField addTarget:self action:@selector(nameChanged:) forControlEvents:UIControlEventEditingChanged];
    [self.nameField.textField addTarget:self action:@selector(focusEmail) forControlEvents:UIControlEventEditingDidEndOnExit];

    self.emailField = [[MoosFormField alloc] initWithLabel:@"邮箱" placeholder:@"name@example.com"];
    self.emailField.text = email;
    self.emailField.errorText = nil;
    self.emailField.textField.returnKeyType = UIReturnKeyDone;
    self.emailField.textField.keyboardType = UIKeyboardTypeEmailAddress;
    self.emailField.textField.autocapitalizationType = UITextAutocapitalizationTypeNone;
    self.emailField.textField.autocorrectionType = UITextAutocorrectionTypeNo;
    self.emailField.textField.textContentType = UITextContentTypeEmailAddress;
    [self.emailField.textField addTarget:self action:@selector(emailChanged:) forControlEvents:UIControlEventEditingChanged];
    [self.emailField.textField addTarget:self action:@selector(saveTapped) forControlEvents:UIControlEventEditingDidEndOnExit];

    UILabel *emailHint = [MoosUI wrappingLabelWithText:@"用于登录与接收团队通知，请填写常用邮箱。"
                                                  font:[MoosTheme smallFont]
                                                 color:MoosColor(kMoosInk3)];

    self.formErrorLabel = [MoosUI wrappingLabelWithText:nil font:[MoosTheme auxFont] color:MoosColor(kMoosRed)];
    self.formErrorLabel.hidden = YES;

    UIStackView *formContent = [MoosUI stackWithViews:@[formKicker, self.nameField, self.emailField, emailHint, self.formErrorLabel]
                                                 axis:UILayoutConstraintAxisVertical
                                              spacing:12];
    [formContent setCustomSpacing:6 afterView:formKicker];
    [formContent setCustomSpacing:3 afterView:self.emailField];
    [formCard addSubview:formContent];
    [NSLayoutConstraint activateConstraints:@[
        [formContent.leadingAnchor constraintEqualToAnchor:formCard.leadingAnchor constant:kMoosCardPadding],
        [formContent.trailingAnchor constraintEqualToAnchor:formCard.trailingAnchor constant:-kMoosCardPadding],
        [formContent.topAnchor constraintEqualToAnchor:formCard.topAnchor constant:14],
        [formContent.bottomAnchor constraintEqualToAnchor:formCard.bottomAnchor constant:-16],
    ]];
    [self.stack addArrangedSubview:formCard];

    // --- Save button ---
    self.saveButton = [[MoosButton alloc] initWithTitle:@"保存修改"
                                                 symbol:@"checkmark"
                                                  style:MoosButtonStylePrimary
                                                   size:MoosButtonSizeLarge];
    [self.saveButton addTarget:self action:@selector(saveTapped) forControlEvents:UIControlEventTouchUpInside];
    [self.stack addArrangedSubview:self.saveButton];

    UILabel *tipLabel = [MoosUI wrappingLabelWithText:@"保存后会立即更新你的账号资料。"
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

- (void)nameChanged:(UITextField *)sender {
    self.nameField.errorText = nil;
    self.formErrorLabel.hidden = YES;
    NSString *name = ProfileTrim(sender.text ?: @"");
    if (name.length == 0) name = @"未命名成员";
    self.previewNameLabel.text = name;
    MoosStore *store = [MoosStore sharedStore];
    NSString *colorHex = MoosString(MoosDict(store.currentUser)[@"color"]);
    if (colorHex.length == 0) colorHex = MoosString(store.tenant[@"color"]);
    [self.avatarView configureWithName:name colorHex:colorHex];
}

- (void)emailChanged:(UITextField *)sender {
    self.emailField.errorText = nil;
    self.formErrorLabel.hidden = YES;
    NSString *email = ProfileTrim(sender.text ?: @"");
    self.previewEmailLabel.text = email.length > 0 ? email : @"未填写邮箱";
}

- (void)focusEmail {
    [self.emailField.textField becomeFirstResponder];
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

#pragma mark - Save

- (void)saveTapped {
    if (self.busy) return;
    self.nameField.errorText = nil;
    self.emailField.errorText = nil;
    self.formErrorLabel.hidden = YES;

    NSString *name = ProfileTrim(self.nameField.text ?: @"");
    NSString *email = ProfileTrim(self.emailField.text ?: @"");
    if (name.length == 0) {
        self.nameField.errorText = @"请填写姓名";
        [self.nameField.textField becomeFirstResponder];
        return;
    }
    if (name.length > 40) {
        self.nameField.errorText = @"姓名不能超过 40 个字";
        [self.nameField.textField becomeFirstResponder];
        return;
    }
    if (email.length == 0) {
        self.emailField.errorText = @"请填写邮箱";
        [self.emailField.textField becomeFirstResponder];
        return;
    }
    if (!ProfileLooksLikeEmail(email)) {
        self.emailField.errorText = @"邮箱格式不正确";
        [self.emailField.textField becomeFirstResponder];
        return;
    }

    [self.view endEditing:YES];
    self.busy = YES;
    self.saveButton.enabled = NO;
    self.saveButton.loading = YES;
    __weak typeof(self) weakSelf = self;
    [[MoosStore sharedStore] updateProfileWithName:name email:email completion:^(NSError * _Nullable error) {
        __strong typeof(weakSelf) strongSelf = weakSelf;
        if (strongSelf == nil) return;
        strongSelf.busy = NO;
        strongSelf.saveButton.loading = NO;
        strongSelf.saveButton.enabled = YES;
        if (error != nil) {
            NSString *message = [MoosApi messageForError:error];
            if ([message containsString:@"邮箱"]) {
                strongSelf.emailField.errorText = message;
                [strongSelf.emailField.textField becomeFirstResponder];
            } else if ([message containsString:@"姓名"]) {
                strongSelf.nameField.errorText = message;
                [strongSelf.nameField.textField becomeFirstResponder];
            } else {
                strongSelf.formErrorLabel.text = message;
                strongSelf.formErrorLabel.hidden = NO;
            }
            [MoosToast showMessage:message style:MoosToastStyleError];
            return;
        }
        [MoosToast showMessage:@"已保存" style:MoosToastStyleSuccess];
        [strongSelf.navigationController popViewControllerAnimated:YES];
    }];
}

@end

NS_ASSUME_NONNULL_END
