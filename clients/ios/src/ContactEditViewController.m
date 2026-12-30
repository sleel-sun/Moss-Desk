//
//  ContactEditViewController.m
//  MossDesk
//
//  Create / edit contact form: 姓名 (required), 邮箱, 电话, 公司, 地区,
//  标签 (comma separated + quick-pick suggestions), 备注 (multi-line). All
//  fields live in a vertical scroll view above a keyboard-tracking footer
//  (keyboardLayoutGuide) with a primary 「保存」 button. Validation mirrors
//  the server (`/api/contacts`): name ≤ 40, email format, phone ≤ 40,
//  location ≤ 40, company ≤ 60, ≤ 8 tags of ≤ 20 chars, note ≤ 500.
//
//  Create flow: POST /api/contacts → toast 「已保存」 → pop back to Contacts
//  and open the new contact's detail screen. Edit flow: PATCH → toast → pop
//  (the detail screen refreshes itself from MOOS_STORE_CHANGED_NOTIFICATION).
//

#import "ContactEditViewController.h"
#import "ContactDetailViewController.h"
#import "MoosApi.h"
#import "MoosCommon.h"
#import "MoosStore.h"
#import "MoosTheme.h"
#import "MoosUI.h"

static const NSUInteger kMoosContactNameMaxLength = 40;
static const NSUInteger kMoosContactEmailMaxLength = 120;
static const NSUInteger kMoosContactPhoneMaxLength = 40;
static const NSUInteger kMoosContactCompanyMaxLength = 60;
static const NSUInteger kMoosContactLocationMaxLength = 40;
static const NSUInteger kMoosContactNoteMaxLength = 500;
static const NSUInteger kMoosContactTagMaxCount = 8;
static const NSUInteger kMoosContactTagMaxLength = 20;

static NSArray<MoosFormField *> *MoosContactTextFields(ContactEditViewController *controller);

@interface ContactEditViewController () <UITextViewDelegate>

@property (nonatomic, copy, nullable) NSDictionary *contact;
@property (nonatomic, copy) NSString *contactId;
@property (nonatomic, assign) BOOL saving;
@property (nonatomic, assign) BOOL didAutoFocus;

@property (nonatomic, strong) MoosTopBar *topBar;
@property (nonatomic, strong, nullable) UIButton *saveButton;
@property (nonatomic, strong) UIScrollView *scrollView;
@property (nonatomic, strong) UIStackView *contentStack;
@property (nonatomic, strong) UIView *footerBar;
@property (nonatomic, strong) MoosButton *footerSaveButton;

@property (nonatomic, strong) MoosFormField *nameField;
@property (nonatomic, strong) MoosFormField *emailField;
@property (nonatomic, strong) MoosFormField *phoneField;
@property (nonatomic, strong) MoosFormField *companyField;
@property (nonatomic, strong) MoosFormField *locationField;
@property (nonatomic, strong) MoosFormField *tagsField;

@property (nonatomic, strong) UITextView *noteTextView;
@property (nonatomic, strong) UILabel *notePlaceholder;
@property (nonatomic, strong) UILabel *noteErrorLabel;
@property (nonatomic, strong) UILabel *noteCounterLabel;

@property (nonatomic, copy) NSArray<NSString *> *suggestionTags;
@property (nonatomic, strong) NSMutableArray<UIButton *> *tagSuggestionButtons;
@property (nonatomic, strong, nullable) UIToolbar *keyboardToolbar;

@end

@implementation ContactEditViewController

- (instancetype)init {
    return [self initWithContact:nil];
}

- (instancetype)initWithContact:(NSDictionary * _Nullable)contact {
    self = [super initWithNibName:nil bundle:nil];
    if (self) {
        _contact = [contact copy];
        _contactId = (contact != nil) ? [MoosString(contact[@"id"]) copy] : @"";
        _suggestionTags = @[];
        _tagSuggestionButtons = [NSMutableArray array];
    }
    return self;
}

- (void)viewDidLoad {
    [super viewDidLoad];
    self.view.backgroundColor = MoosColor(kMoosPaper);

    [self buildTopBar];
    [self buildScrollView];
    [self buildFooter];

    UILayoutGuide *safe = self.view.safeAreaLayoutGuide;
    [NSLayoutConstraint activateConstraints:@[
        [self.topBar.topAnchor constraintEqualToAnchor:safe.topAnchor],
        [self.topBar.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor],
        [self.topBar.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor],

        [self.scrollView.topAnchor constraintEqualToAnchor:self.topBar.bottomAnchor],
        [self.scrollView.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor],
        [self.scrollView.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor],
        [self.scrollView.bottomAnchor constraintEqualToAnchor:self.footerBar.topAnchor],

        [self.footerBar.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor],
        [self.footerBar.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor],
        [self.footerBar.bottomAnchor constraintEqualToAnchor:self.view.keyboardLayoutGuide.topAnchor],

        [self.contentStack.topAnchor constraintEqualToAnchor:self.scrollView.contentLayoutGuide.topAnchor constant:12.0],
        [self.contentStack.leadingAnchor constraintEqualToAnchor:self.scrollView.contentLayoutGuide.leadingAnchor constant:kMoosMargin],
        [self.contentStack.trailingAnchor constraintEqualToAnchor:self.scrollView.contentLayoutGuide.trailingAnchor constant:-kMoosMargin],
        [self.contentStack.bottomAnchor constraintEqualToAnchor:self.scrollView.contentLayoutGuide.bottomAnchor constant:-28.0],
        [self.contentStack.widthAnchor constraintEqualToAnchor:self.scrollView.frameLayoutGuide.widthAnchor constant:-2.0 * kMoosMargin],
    ]];

    [self buildForm];

    [[NSNotificationCenter defaultCenter] addObserver:self
                                             selector:@selector(fieldEditingBegan:)
                                                 name:UITextFieldTextDidBeginEditingNotification
                                               object:nil];

    [self populateFromContact];
}

- (void)dealloc {
    [[NSNotificationCenter defaultCenter] removeObserver:self];
}

- (void)viewDidAppear:(BOOL)animated {
    [super viewDidAppear:animated];
    if (!self.didAutoFocus && self.contact == nil) {
        self.didAutoFocus = YES;
        [self.nameField.textField becomeFirstResponder];
    }
}

#pragma mark Build

- (void)buildTopBar {
    NSString *title = (self.contact != nil) ? @"编辑联系人" : @"新建联系人";
    self.topBar = [[MoosTopBar alloc] initWithTitle:title subtitle:nil large:NO];
    self.topBar.showBack = YES;
    __weak typeof(self) weakSelf = self;
    self.topBar.onBack = ^{
        [weakSelf handleBack];
    };
    [self.view addSubview:self.topBar];

    UIButton *save = [self.topBar addTextActionWithTitle:@"保存"];
    save.accessibilityLabel = @"保存联系人";
    [save addTarget:self action:@selector(saveTapped) forControlEvents:UIControlEventTouchUpInside];
    self.saveButton = save;
}

- (void)buildScrollView {
    self.scrollView = [[UIScrollView alloc] initWithFrame:CGRectZero];
    self.scrollView.translatesAutoresizingMaskIntoConstraints = NO;
    self.scrollView.backgroundColor = [UIColor clearColor];
    self.scrollView.alwaysBounceVertical = YES;
    self.scrollView.showsVerticalScrollIndicator = NO;
    self.scrollView.keyboardDismissMode = UIScrollViewKeyboardDismissModeInteractive;
    self.scrollView.contentInsetAdjustmentBehavior = UIScrollViewContentInsetAdjustmentNever;
    [self.view addSubview:self.scrollView];

    UITapGestureRecognizer *tap = [[UITapGestureRecognizer alloc] initWithTarget:self action:@selector(backgroundTapped)];
    tap.cancelsTouchesInView = NO;
    [self.scrollView addGestureRecognizer:tap];

    self.contentStack = [[UIStackView alloc] initWithFrame:CGRectZero];
    self.contentStack.axis = UILayoutConstraintAxisVertical;
    self.contentStack.alignment = UIStackViewAlignmentFill;
    self.contentStack.spacing = 16.0;
    self.contentStack.translatesAutoresizingMaskIntoConstraints = NO;
    [self.scrollView addSubview:self.contentStack];
}

- (void)buildFooter {
    self.footerBar = [[UIView alloc] initWithFrame:CGRectZero];
    self.footerBar.translatesAutoresizingMaskIntoConstraints = NO;
    self.footerBar.backgroundColor = MoosColor(kMoosCard);
    [self.view addSubview:self.footerBar];

    UIView *hairline = [[UIView alloc] initWithFrame:CGRectZero];
    hairline.translatesAutoresizingMaskIntoConstraints = NO;
    hairline.backgroundColor = MoosColor(kMoosLineSoft);
    [self.footerBar addSubview:hairline];

    self.footerSaveButton = [[MoosButton alloc] initWithTitle:@"保存"
                                                       symbol:@"checkmark"
                                                        style:MoosButtonStylePrimary
                                                         size:MoosButtonSizeLarge];
    self.footerSaveButton.translatesAutoresizingMaskIntoConstraints = NO;
    [self.footerSaveButton addTarget:self action:@selector(saveTapped) forControlEvents:UIControlEventTouchUpInside];
    [self.footerBar addSubview:self.footerSaveButton];

    [NSLayoutConstraint activateConstraints:@[
        [hairline.topAnchor constraintEqualToAnchor:self.footerBar.topAnchor],
        [hairline.leadingAnchor constraintEqualToAnchor:self.footerBar.leadingAnchor],
        [hairline.trailingAnchor constraintEqualToAnchor:self.footerBar.trailingAnchor],
        [hairline.heightAnchor constraintEqualToConstant:1.0],

        [self.footerSaveButton.topAnchor constraintEqualToAnchor:self.footerBar.topAnchor constant:10.0],
        [self.footerSaveButton.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor constant:kMoosMargin],
        [self.footerSaveButton.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor constant:-kMoosMargin],
        [self.footerSaveButton.heightAnchor constraintEqualToConstant:50.0],
        [self.footerSaveButton.bottomAnchor constraintEqualToAnchor:self.footerBar.bottomAnchor constant:-10.0],
    ]];
}

- (UIToolbar *)keyboardToolbar {
    if (_keyboardToolbar == nil) {
        UIToolbar *toolbar = [[UIToolbar alloc] initWithFrame:CGRectMake(0.0, 0.0, UIScreen.mainScreen.bounds.size.width, 44.0)];
        toolbar.autoresizingMask = UIViewAutoresizingFlexibleWidth;
        toolbar.tintColor = MoosColor(kMoosForest);
        UIBarButtonItem *flex = [[UIBarButtonItem alloc] initWithBarButtonSystemItem:UIBarButtonSystemItemFlexibleSpace target:nil action:nil];
        UIBarButtonItem *done = [[UIBarButtonItem alloc] initWithBarButtonSystemItem:UIBarButtonSystemItemDone target:self action:@selector(dismissKeyboard)];
        toolbar.items = @[ flex, done ];
        _keyboardToolbar = toolbar;
    }
    return _keyboardToolbar;
}

- (void)addKicker:(NSString *)text {
    UILabel *label = [MoosUI labelWithText:nil font:[MoosTheme kickerFont] color:MoosColor(kMoosInk3)];
    label.attributedText = [MoosTheme kicker:text color:MoosColor(kMoosInk3)];
    [self.contentStack addArrangedSubview:label];
    [self.contentStack setCustomSpacing:6.0 afterView:label];
}

- (UIStackView *)cardBodyStackInCard:(MoosCardView *)card {
    UIStackView *stack = [[UIStackView alloc] initWithFrame:CGRectZero];
    stack.axis = UILayoutConstraintAxisVertical;
    stack.alignment = UIStackViewAlignmentFill;
    stack.spacing = 12.0;
    stack.translatesAutoresizingMaskIntoConstraints = NO;
    [card addSubview:stack];
    [NSLayoutConstraint activateConstraints:@[
        [stack.leadingAnchor constraintEqualToAnchor:card.leadingAnchor constant:14.0],
        [stack.trailingAnchor constraintEqualToAnchor:card.trailingAnchor constant:-14.0],
        [stack.topAnchor constraintEqualToAnchor:card.topAnchor constant:14.0],
        [stack.bottomAnchor constraintEqualToAnchor:card.bottomAnchor constant:-14.0],
    ]];
    return stack;
}

- (MoosFormField *)formFieldWithLabel:(NSString *)label
                          placeholder:(NSString *)placeholder
                          returnKey:(UIReturnKeyType)returnKey
                             target:(nullable id)target
                             action:(nullable SEL)action {
    MoosFormField *field = [[MoosFormField alloc] initWithLabel:label placeholder:placeholder];
    field.textField.returnKeyType = returnKey;
    [field.textField addTarget:self action:@selector(fieldEdited:) forControlEvents:UIControlEventEditingChanged];
    if (target != nil && action != nil) {
        __weak id weakTarget = target;
        SEL weakAction = action;
        field.textField.onReturn = ^{
            if (weakTarget == nil) return;
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Warc-performSelector-leaks"
            [weakTarget performSelector:weakAction];
#pragma clang diagnostic pop
        };
    }
    return field;
}

- (void)buildForm {
    [self addKicker:@"基本信息"];
    MoosCardView *basicCard = [[MoosCardView alloc] initWithFrame:CGRectZero];
    [self.contentStack addArrangedSubview:basicCard];
    UIStackView *basicStack = [self cardBodyStackInCard:basicCard];

    self.nameField = [self formFieldWithLabel:@"姓名 *"
                                  placeholder:@"必填，例如：陈晓"
                                    returnKey:UIReturnKeyNext
                                       target:self
                                       action:@selector(focusEmail)];
    [basicStack addArrangedSubview:self.nameField];

    self.emailField = [self formFieldWithLabel:@"邮箱"
                                   placeholder:@"name@example.com"
                                     returnKey:UIReturnKeyNext
                                        target:self
                                        action:@selector(focusPhone)];
    self.emailField.textField.keyboardType = UIKeyboardTypeEmailAddress;
    [basicStack addArrangedSubview:self.emailField];

    self.phoneField = [self formFieldWithLabel:@"电话"
                                   placeholder:@"手机或座机号码"
                                     returnKey:UIReturnKeyDone
                                        target:self
                                        action:@selector(dismissKeyboard)];
    self.phoneField.textField.keyboardType = UIKeyboardTypePhonePad;
    self.phoneField.textField.inputAccessoryView = [self keyboardToolbar];
    [basicStack addArrangedSubview:self.phoneField];

    [self addKicker:@"客户画像"];
    MoosCardView *profileCard = [[MoosCardView alloc] initWithFrame:CGRectZero];
    [self.contentStack addArrangedSubview:profileCard];
    UIStackView *profileStack = [self cardBodyStackInCard:profileCard];

    self.companyField = [self formFieldWithLabel:@"公司"
                                     placeholder:@"所在公司或组织"
                                       returnKey:UIReturnKeyNext
                                          target:self
                                          action:@selector(focusLocation)];
    [profileStack addArrangedSubview:self.companyField];

    self.locationField = [self formFieldWithLabel:@"地区"
                                      placeholder:@"城市 / 地区"
                                        returnKey:UIReturnKeyNext
                                           target:self
                                           action:@selector(focusTags)];
    [profileStack addArrangedSubview:self.locationField];

    self.tagsField = [self formFieldWithLabel:@"标签"
                                  placeholder:@"例如：VIP，高价值，复购"
                                    returnKey:UIReturnKeyNext
                                       target:self
                                       action:@selector(focusNote)];
    self.tagsField.textField.returnKeyType = UIReturnKeyNext;
    [profileStack addArrangedSubview:self.tagsField];

    UILabel *tagsHint = [MoosUI wrappingLabelWithText:@"用逗号分隔多个标签，最多 8 个，每个不超过 20 个字。也可点选下方常用标签。"
                                                 font:[MoosTheme smallFont]
                                                color:MoosColor(kMoosInk4)];
    [profileStack addArrangedSubview:tagsHint];

    UIScrollView *tagScroll = [[UIScrollView alloc] initWithFrame:CGRectZero];
    tagScroll.translatesAutoresizingMaskIntoConstraints = NO;
    tagScroll.showsHorizontalScrollIndicator = NO;
    tagScroll.alwaysBounceHorizontal = YES;
    [tagScroll.heightAnchor constraintEqualToConstant:32.0].active = YES;
    [profileStack addArrangedSubview:tagScroll];
    [profileStack setCustomSpacing:6.0 afterView:self.tagsField];

    UIStackView *tagRow = [[UIStackView alloc] initWithFrame:CGRectZero];
    tagRow.axis = UILayoutConstraintAxisHorizontal;
    tagRow.alignment = UIStackViewAlignmentCenter;
    tagRow.spacing = 8.0;
    tagRow.translatesAutoresizingMaskIntoConstraints = NO;
    [tagScroll addSubview:tagRow];
    [NSLayoutConstraint activateConstraints:@[
        [tagRow.leadingAnchor constraintEqualToAnchor:tagScroll.contentLayoutGuide.leadingAnchor],
        [tagRow.trailingAnchor constraintEqualToAnchor:tagScroll.contentLayoutGuide.trailingAnchor],
        [tagRow.topAnchor constraintEqualToAnchor:tagScroll.contentLayoutGuide.topAnchor],
        [tagRow.bottomAnchor constraintEqualToAnchor:tagScroll.contentLayoutGuide.bottomAnchor],
        [tagRow.heightAnchor constraintEqualToAnchor:tagScroll.frameLayoutGuide.heightAnchor],
    ]];

    self.suggestionTags = [MoosTheme commonTags];
    [self.tagSuggestionButtons removeAllObjects];
    for (NSString *tag in self.suggestionTags) {
        UIButton *button = [UIButton buttonWithType:UIButtonTypeSystem];
        button.translatesAutoresizingMaskIntoConstraints = NO;
        button.configuration = [self tagButtonConfigurationForTag:tag selected:NO];
        [button.heightAnchor constraintGreaterThanOrEqualToConstant:30.0].active = YES;
        [button addTarget:self action:@selector(tagSuggestionTapped:) forControlEvents:UIControlEventTouchUpInside];
        [tagRow addArrangedSubview:button];
        [self.tagSuggestionButtons addObject:button];
    }

    [self addKicker:@"备注"];
    MoosCardView *noteCard = [[MoosCardView alloc] initWithFrame:CGRectZero];
    [self.contentStack addArrangedSubview:noteCard];
    UIStackView *noteStack = [self cardBodyStackInCard:noteCard];

    UIView *noteBox = [[UIView alloc] initWithFrame:CGRectZero];
    [MoosUI styleInputContainer:noteBox];
    noteBox.translatesAutoresizingMaskIntoConstraints = NO;
    [noteBox.heightAnchor constraintEqualToConstant:132.0].active = YES;
    [noteStack addArrangedSubview:noteBox];

    self.noteTextView = [[UITextView alloc] initWithFrame:CGRectZero];
    self.noteTextView.translatesAutoresizingMaskIntoConstraints = NO;
    self.noteTextView.backgroundColor = [UIColor clearColor];
    self.noteTextView.font = [MoosTheme bodyFont];
    self.noteTextView.textColor = MoosColor(kMoosInk);
    self.noteTextView.tintColor = MoosColor(kMoosForest);
    self.noteTextView.textContainerInset = UIEdgeInsetsMake(12.0, 12.0, 12.0, 12.0);
    self.noteTextView.textContainer.lineFragmentPadding = 0.0;
    self.noteTextView.alwaysBounceVertical = YES;
    self.noteTextView.keyboardDismissMode = UIScrollViewKeyboardDismissModeInteractive;
    self.noteTextView.delegate = self;
    self.noteTextView.inputAccessoryView = [self keyboardToolbar];
    [noteBox addSubview:self.noteTextView];
    [NSLayoutConstraint activateConstraints:@[
        [self.noteTextView.leadingAnchor constraintEqualToAnchor:noteBox.leadingAnchor],
        [self.noteTextView.trailingAnchor constraintEqualToAnchor:noteBox.trailingAnchor],
        [self.noteTextView.topAnchor constraintEqualToAnchor:noteBox.topAnchor],
        [self.noteTextView.bottomAnchor constraintEqualToAnchor:noteBox.bottomAnchor],
    ]];

    self.notePlaceholder = [MoosUI wrappingLabelWithText:@"补充客户偏好、沟通要点或注意事项"
                                                    font:[MoosTheme bodyFont]
                                                   color:MoosColor(kMoosInk4)];
    self.notePlaceholder.userInteractionEnabled = NO;
    [noteBox addSubview:self.notePlaceholder];
    [NSLayoutConstraint activateConstraints:@[
        [self.notePlaceholder.leadingAnchor constraintEqualToAnchor:noteBox.leadingAnchor constant:12.0],
        [self.notePlaceholder.trailingAnchor constraintLessThanOrEqualToAnchor:noteBox.trailingAnchor constant:-12.0],
        [self.notePlaceholder.topAnchor constraintEqualToAnchor:noteBox.topAnchor constant:12.0],
    ]];

    self.noteCounterLabel = [MoosUI labelWithText:@"0 / 500" font:[MoosTheme smallFont] color:MoosColor(kMoosInk4)];
    self.noteCounterLabel.textAlignment = NSTextAlignmentRight;
    [noteStack addArrangedSubview:self.noteCounterLabel];
    [noteStack setCustomSpacing:4.0 afterView:noteBox];

    self.noteErrorLabel = [MoosUI wrappingLabelWithText:nil font:[MoosTheme smallFont] color:MoosColor(kMoosRed)];
    self.noteErrorLabel.hidden = YES;
    [noteStack addArrangedSubview:self.noteErrorLabel];
    [noteStack setCustomSpacing:2.0 afterView:self.noteCounterLabel];

}

- (UIButtonConfiguration *)tagButtonConfigurationForTag:(NSString *)tag selected:(BOOL)selected {
    UIButtonConfiguration *config = [UIButtonConfiguration plainButtonConfiguration];
    config.title = tag;
    config.contentInsets = NSDirectionalEdgeInsetsMake(6.0, 11.0, 6.0, 11.0);
    config.baseForegroundColor = selected ? MoosColor(kMoosForest) : MoosColor(kMoosInk3);
    config.background.backgroundColor = selected ? MoosColor(kMoosForestSoft) : MoosColor(kMoosCard);
    config.background.strokeColor = selected ? MoosColor(kMoosForest) : MoosColor(kMoosLine);
    config.background.strokeWidth = 1.0;
    config.background.cornerRadius = 15.0;
    config.titleTextAttributesTransformer = ^NSDictionary<NSAttributedStringKey, id> *(NSDictionary<NSAttributedStringKey, id> *attributes) {
        NSMutableDictionary<NSAttributedStringKey, id> *result = [attributes mutableCopy];
        result[NSFontAttributeName] = [UIFont systemFontOfSize:12.0 weight:UIFontWeightSemibold];
        return result;
    };
    return config;
}

#pragma mark Focus chain

- (void)focusEmail {
    [self.emailField.textField becomeFirstResponder];
}

- (void)focusPhone {
    [self.phoneField.textField becomeFirstResponder];
}

- (void)focusLocation {
    [self.locationField.textField becomeFirstResponder];
}

- (void)focusTags {
    [self.tagsField.textField becomeFirstResponder];
}

- (void)focusNote {
    [self.noteTextView becomeFirstResponder];
}

- (void)dismissKeyboard {
    [self.view endEditing:YES];
}

- (void)backgroundTapped {
    [self.view endEditing:YES];
}

#pragma mark Keyboard visibility

- (void)fieldEditingBegan:(NSNotification *)notification {
    id object = notification.object;
    if (![object isKindOfClass:[UIView class]]) return;
    UIView *field = (UIView *)object;
    __weak typeof(self) weakSelf = self;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.3 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
        [weakSelf ensureViewVisible:field];
    });
}

- (void)textViewDidBeginEditing:(UITextView *)textView {
    __weak typeof(self) weakSelf = self;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.3 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
        [weakSelf ensureViewVisible:textView];
    });
}

- (void)ensureViewVisible:(UIView *)view {
    if (view == nil || ![view isDescendantOfView:self.scrollView]) return;
    CGRect rect = [view convertRect:view.bounds toView:self.scrollView];
    if (CGRectIsNull(rect) || CGRectIsEmpty(rect)) return;
    rect = CGRectInset(rect, 0.0, -28.0);
    [self.scrollView scrollRectToVisible:rect animated:YES];
}

#pragma mark Editing callbacks

- (void)fieldEdited:(UITextField *)sender {
    if (![sender isKindOfClass:[UITextField class]]) return;
    for (MoosFormField *field in MoosContactTextFields(self)) {
        if (field.textField == sender && field.errorText.length > 0) {
            field.errorText = nil;
        }
    }
    if (sender == self.tagsField.textField) {
        [self updateTagSuggestionSelection];
    }
}

- (void)textViewDidChange:(UITextView *)textView {
    if (textView != self.noteTextView) return;
    [self updateNoteState];
}

- (void)tagSuggestionTapped:(UIButton *)sender {
    NSUInteger index = [self.tagSuggestionButtons indexOfObject:sender];
    if (index == NSNotFound || index >= self.suggestionTags.count) return;
    NSString *tag = self.suggestionTags[index];

    NSMutableArray<NSString *> *tags = [[self parsedTags] mutableCopy];
    NSUInteger existing = NSNotFound;
    for (NSUInteger i = 0; i < tags.count; i++) {
        if ([tags[i] compare:tag options:NSCaseInsensitiveSearch] == NSOrderedSame) {
            existing = i;
            break;
        }
    }
    if (existing != NSNotFound) {
        [tags removeObjectAtIndex:existing];
    } else {
        if (tags.count >= kMoosContactTagMaxCount) {
            self.tagsField.errorText = @"最多添加 8 个标签";
            [MoosToast showMessage:@"最多添加 8 个标签" style:MoosToastStyleError];
            return;
        }
        [tags addObject:tag];
    }
    self.tagsField.text = [tags componentsJoinedByString:@"，"];
    self.tagsField.errorText = nil;
    [self updateTagSuggestionSelection];
}

- (void)updateTagSuggestionSelection {
    NSArray<NSString *> *selected = [self parsedTags];
    for (NSUInteger i = 0; i < self.tagSuggestionButtons.count && i < self.suggestionTags.count; i++) {
        NSString *tag = self.suggestionTags[i];
        BOOL isOn = NO;
        for (NSString *item in selected) {
            if ([item compare:tag options:NSCaseInsensitiveSearch] == NSOrderedSame) {
                isOn = YES;
                break;
            }
        }
        self.tagSuggestionButtons[i].configuration = [self tagButtonConfigurationForTag:tag selected:isOn];
    }
}

- (void)updateNoteState {
    NSString *text = self.noteTextView.text ?: @"";
    self.notePlaceholder.hidden = (text.length > 0);
    NSUInteger length = text.length;
    self.noteCounterLabel.text = [NSString stringWithFormat:@"%lu / %lu", (unsigned long)length, (unsigned long)kMoosContactNoteMaxLength];
    BOOL over = (length > kMoosContactNoteMaxLength);
    self.noteCounterLabel.textColor = over ? MoosColor(kMoosRed) : MoosColor(kMoosInk4);
    if (over) {
        self.noteErrorLabel.text = @"备注不能超过 500 个字";
        self.noteErrorLabel.hidden = NO;
    } else if (self.noteErrorLabel.text.length > 0) {
        self.noteErrorLabel.text = nil;
        self.noteErrorLabel.hidden = YES;
    }
}

#pragma mark Populate

- (void)populateFromContact {
    NSDictionary *contact = self.contact;
    if (contact != nil) {
        self.nameField.text = MoosString(contact[@"name"]);
        self.emailField.text = MoosString(contact[@"email"]);
        self.phoneField.text = MoosString(contact[@"phone"]);
        self.companyField.text = MoosString(contact[@"company"]);
        self.locationField.text = MoosString(contact[@"location"]);

        id rawTags = contact[@"tags"];
        NSMutableArray<NSString *> *tags = [NSMutableArray array];
        if ([rawTags isKindOfClass:[NSArray class]]) {
            for (id raw in (NSArray *)rawTags) {
                NSString *tag = MoosTrimmed(raw);
                if (tag.length > 0) [tags addObject:tag];
            }
        } else if ([rawTags isKindOfClass:[NSString class]]) {
            for (NSString *tag in [MoosTheme parseTags:(NSString *)rawTags]) {
                if (tag.length > 0) [tags addObject:tag];
            }
        }
        self.tagsField.text = [tags componentsJoinedByString:@"，"];
        self.noteTextView.text = MoosString(contact[@"note"]);
    }
    [self updateNoteState];
    [self updateTagSuggestionSelection];
}

#pragma mark Parsing & validation

- (NSArray<NSString *> *)parsedTags {
    NSString *raw = self.tagsField.text ?: @"";
    NSCharacterSet *separators = [NSCharacterSet characterSetWithCharactersInString:@",，、;；\n"];
    NSArray<NSString *> *parts = [raw componentsSeparatedByCharactersInSet:separators];
    NSMutableArray<NSString *> *tags = [NSMutableArray array];
    for (NSString *part in parts) {
        NSString *tag = MoosTrimmed(part);
        if (tag.length == 0) continue;
        BOOL duplicate = NO;
        for (NSString *existing in tags) {
            if ([existing compare:tag options:NSCaseInsensitiveSearch] == NSOrderedSame) {
                duplicate = YES;
                break;
            }
        }
        if (!duplicate) [tags addObject:tag];
    }
    return tags;
}

/// Client-side mirror of server/auth.js `isValidEmail`:
/// no whitespace, exactly one `@`, non-empty local part, domain with at least
/// two labels and a TLD of ≥ 2 characters.
- (BOOL)isValidEmail:(NSString *)email {
    if (email.length == 0) return YES;
    if ([email rangeOfCharacterFromSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]].location != NSNotFound) return NO;
    NSArray<NSString *> *parts = [email componentsSeparatedByString:@"@"];
    if (parts.count != 2) return NO;
    NSString *local = parts[0];
    NSString *domain = parts[1];
    if (local.length == 0 || domain.length == 0) return NO;
    if ([domain hasPrefix:@"."] || [domain hasSuffix:@"."] || [domain containsString:@".."]) return NO;
    NSArray<NSString *> *labels = [domain componentsSeparatedByString:@"."];
    if (labels.count < 2) return NO;
    for (NSString *label in labels) {
        if (label.length == 0) return NO;
    }
    NSString *tld = labels.lastObject;
    if (tld.length < 2) return NO;
    return YES;
}

- (void)clearAllErrors {
    for (MoosFormField *field in MoosContactTextFields(self)) {
        field.errorText = nil;
    }
    self.noteErrorLabel.text = nil;
    self.noteErrorLabel.hidden = YES;
    [self updateNoteState];
}

- (BOOL)validateFields {
    [self clearAllErrors];
    UIView *firstInvalid = nil;

    NSString *name = MoosTrimmed(self.nameField.text);
    if (name.length == 0) {
        self.nameField.errorText = @"请填写姓名";
        firstInvalid = self.nameField.textField;
    } else if (name.length > kMoosContactNameMaxLength) {
        self.nameField.errorText = @"姓名不能超过 40 个字";
        if (firstInvalid == nil) firstInvalid = self.nameField.textField;
    }

    NSString *email = MoosTrimmed(self.emailField.text);
    if (email.length > 0) {
        if (email.length > kMoosContactEmailMaxLength) {
            self.emailField.errorText = @"邮箱不能超过 120 个字";
            if (firstInvalid == nil) firstInvalid = self.emailField.textField;
        } else if (![self isValidEmail:email]) {
            self.emailField.errorText = @"邮箱格式不正确";
            if (firstInvalid == nil) firstInvalid = self.emailField.textField;
        }
    }

    if (MoosTrimmed(self.phoneField.text).length > kMoosContactPhoneMaxLength) {
        self.phoneField.errorText = @"电话不能超过 40 个字";
        if (firstInvalid == nil) firstInvalid = self.phoneField.textField;
    }
    if (MoosTrimmed(self.companyField.text).length > kMoosContactCompanyMaxLength) {
        self.companyField.errorText = @"公司不能超过 60 个字";
        if (firstInvalid == nil) firstInvalid = self.companyField.textField;
    }
    if (MoosTrimmed(self.locationField.text).length > kMoosContactLocationMaxLength) {
        self.locationField.errorText = @"地区不能超过 40 个字";
        if (firstInvalid == nil) firstInvalid = self.locationField.textField;
    }

    NSArray<NSString *> *tags = [self parsedTags];
    if (tags.count > kMoosContactTagMaxCount) {
        self.tagsField.errorText = @"最多添加 8 个标签";
        if (firstInvalid == nil) firstInvalid = self.tagsField.textField;
    } else {
        for (NSString *tag in tags) {
            if (tag.length > kMoosContactTagMaxLength) {
                self.tagsField.errorText = @"单个标签最多 20 个字";
                if (firstInvalid == nil) firstInvalid = self.tagsField.textField;
                break;
            }
        }
    }

    NSString *note = self.noteTextView.text ?: @"";
    if (note.length > kMoosContactNoteMaxLength) {
        self.noteErrorLabel.text = @"备注不能超过 500 个字";
        self.noteErrorLabel.hidden = NO;
        self.noteCounterLabel.textColor = MoosColor(kMoosRed);
        if (firstInvalid == nil) firstInvalid = self.noteTextView;
    }

    if (firstInvalid != nil) {
        [firstInvalid becomeFirstResponder];
        __weak typeof(self) weakSelf = self;
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.25 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
            [weakSelf ensureViewVisible:firstInvalid];
        });
        return NO;
    }
    return YES;
}

- (NSDictionary *)collectFields {
    NSMutableDictionary *fields = [NSMutableDictionary dictionary];
    fields[@"name"] = MoosTrimmed(self.nameField.text);
    fields[@"email"] = MoosTrimmed(self.emailField.text);
    fields[@"phone"] = MoosTrimmed(self.phoneField.text);
    fields[@"company"] = MoosTrimmed(self.companyField.text);
    fields[@"location"] = MoosTrimmed(self.locationField.text);
    fields[@"tags"] = [self parsedTags];
    fields[@"note"] = MoosTrimmed(self.noteTextView.text);
    return [fields copy];
}

#pragma mark Save

- (void)handleBack {
    if (self.saving) return;
    [self.view endEditing:YES];
    [self.navigationController popViewControllerAnimated:YES];
}

- (void)setSavingUI:(BOOL)saving {
    self.footerSaveButton.loading = saving;
    self.footerSaveButton.enabled = !saving;
    self.saveButton.enabled = !saving;
    self.saveButton.alpha = saving ? 0.4 : 1.0;
}

- (void)saveTapped {
    if (self.saving) return;
    [self.view endEditing:YES];
    if (![self validateFields]) return;

    NSDictionary *fields = [self collectFields];
    BOOL editing = (self.contactId.length > 0);
    self.saving = YES;
    [self setSavingUI:YES];

    MoosStore *store = [MoosStore sharedStore];
    __weak typeof(self) weakSelf = self;

    if (editing) {
        [store updateContact:self.contactId
                      fields:fields
                  completion:^(NSDictionary * _Nullable contact, NSError * _Nullable error) {
            ContactEditViewController *strong = weakSelf;
            if (strong == nil) return;
            strong.saving = NO;
            [strong setSavingUI:NO];
            if (error == nil && contact != nil) {
                [MoosToast showMessage:@"已保存" style:MoosToastStyleSuccess];
                [strong.navigationController popViewControllerAnimated:YES];
            } else {
                [strong handleSaveError:error fallback:@"保存失败，请稍后重试"];
            }
        }];
    } else {
        [store createContactWithFields:fields completion:^(NSDictionary * _Nullable contact, NSError * _Nullable error) {
            ContactEditViewController *strong = weakSelf;
            if (strong == nil) return;
            strong.saving = NO;
            [strong setSavingUI:NO];
            if (error != nil || contact == nil) {
                [strong handleSaveError:error fallback:@"保存失败，请稍后重试"];
                return;
            }
            [MoosToast showMessage:@"已保存" style:MoosToastStyleSuccess];
            UINavigationController *nav = strong.navigationController;
            if (nav == nil) return;
            NSString *newId = MoosString(contact[@"id"]);
            if (newId.length == 0) {
                [nav popViewControllerAnimated:YES];
                return;
            }
            // Pop this form back to Contacts and open the created contact's detail.
            NSMutableArray<UIViewController *> *stack = [nav.viewControllers mutableCopy] ?: [NSMutableArray array];
            if (stack.lastObject == strong) [stack removeLastObject];
            ContactDetailViewController *detail = [[ContactDetailViewController alloc] initWithContactId:newId];
            [stack addObject:detail];
            [nav setViewControllers:stack animated:YES];
        }];
    }
}

- (void)handleSaveError:(NSError * _Nullable)error fallback:(NSString *)fallback {
    NSString *message = error != nil ? [MoosApi messageForError:error] : fallback;
    if (message.length == 0) message = fallback;

    UIView *firstInvalid = nil;
    if ([message containsString:@"姓名"]) {
        self.nameField.errorText = message;
        if (firstInvalid == nil) firstInvalid = self.nameField.textField;
    }
    if ([message containsString:@"邮箱"]) {
        self.emailField.errorText = message;
        if (firstInvalid == nil) firstInvalid = self.emailField.textField;
    }
    if ([message containsString:@"标签"]) {
        self.tagsField.errorText = message;
        if (firstInvalid == nil) firstInvalid = self.tagsField.textField;
    }
    if ([message containsString:@"备注"]) {
        self.noteErrorLabel.text = message;
        self.noteErrorLabel.hidden = NO;
        if (firstInvalid == nil) firstInvalid = self.noteTextView;
    }
    if ([message containsString:@"公司"]) {
        self.companyField.errorText = message;
        if (firstInvalid == nil) firstInvalid = self.companyField.textField;
    }
    if ([message containsString:@"电话"]) {
        self.phoneField.errorText = message;
        if (firstInvalid == nil) firstInvalid = self.phoneField.textField;
    }
    if ([message containsString:@"地区"]) {
        self.locationField.errorText = message;
        if (firstInvalid == nil) firstInvalid = self.locationField.textField;
    }
    if (firstInvalid != nil) {
        __weak typeof(self) weakSelf = self;
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.1 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
            [weakSelf ensureViewVisible:firstInvalid];
        });
    }
    [MoosToast showMessage:message style:MoosToastStyleError];
}

@end

static NSArray<MoosFormField *> *MoosContactTextFields(ContactEditViewController *controller) {
    NSMutableArray<MoosFormField *> *fields = [NSMutableArray array];
    NSArray<MoosFormField *> *candidates = @[
        controller.nameField, controller.emailField, controller.phoneField,
        controller.companyField, controller.locationField, controller.tagsField,
    ];
    for (MoosFormField *field in candidates) {
        if (field != nil) [fields addObject:field];
    }
    return [fields copy];
}
