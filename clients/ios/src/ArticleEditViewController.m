//
//  ArticleEditViewController.m
//  MossDesk
//

#import "ArticleEditViewController.h"

#import "MoosCommon.h"
#import "MoosTheme.h"
#import "MoosStore.h"
#import "MoosApi.h"
#import "MoosUI.h"

static const NSUInteger kMoosArticleTitleMaxLength = 80;
static const NSUInteger kMoosArticleCategoryMaxLength = 20;
static const NSUInteger kMoosArticleExcerptMaxLength = 240;
static const NSUInteger kMoosArticleBodyMaxLength = 12000;
static NSString * const kMoosArticleDefaultCategory = @"使用帮助";

@interface ArticleEditViewController () <UITextViewDelegate>

@property (nonatomic, copy) NSString *articleId;
@property (nonatomic, strong, nullable) NSDictionary *originalArticle;
@property (nonatomic, assign) BOOL creating;

@property (nonatomic, strong) MoosTopBar *topBar;
@property (nonatomic, strong) UIButton *saveButton;
@property (nonatomic, strong) UIScrollView *scrollView;
@property (nonatomic, strong) UIStackView *contentStack;

@property (nonatomic, strong) MoosFormField *titleField;
@property (nonatomic, strong) MoosFormField *categoryField;
@property (nonatomic, strong) MoosFormField *excerptField;
@property (nonatomic, strong) UISegmentedControl *statusControl;
@property (nonatomic, strong) UILabel *statusHintLabel;
@property (nonatomic, strong) UIView *bodyContainer;
@property (nonatomic, strong) UITextView *bodyTextView;
@property (nonatomic, strong) UILabel *bodyPlaceholder;
@property (nonatomic, strong) UILabel *bodyErrorLabel;
@property (nonatomic, copy) NSDictionary<NSAttributedStringKey, id> *bodyTypingAttributes;

@property (nonatomic, assign, getter=isSaving) BOOL saving;
@property (nonatomic, assign) BOOL populated;
@property (nonatomic, assign) BOOL loadInFlight;

@end

@implementation ArticleEditViewController

#pragma mark Lifecycle

- (instancetype)initWithArticle:(NSDictionary * _Nullable)article {
    self = [super init];
    if (self) {
        [self commonSetupWithArticle:article articleId:nil];
    }
    return self;
}

- (instancetype)initWithArticleId:(NSString * _Nullable)articleId {
    self = [super init];
    if (self) {
        [self commonSetupWithArticle:nil articleId:articleId];
    }
    return self;
}

- (nullable instancetype)initWithCoder:(NSCoder *)coder {
    self = [super initWithCoder:coder];
    if (self) {
        [self commonSetupWithArticle:nil articleId:nil];
    }
    return self;
}

- (void)commonSetupWithArticle:(NSDictionary * _Nullable)article articleId:(NSString * _Nullable)articleId {
    NSDictionary *dict = [article isKindOfClass:[NSDictionary class]] ? article : nil;
    NSString *resolvedId = articleId != nil ? MoosString(articleId) : MoosString(dict[@"id"]);
    _articleId = [resolvedId copy] ?: @"";
    _creating = (_articleId.length == 0);
    _originalArticle = dict;
    _saving = NO;
    _populated = NO;
    _loadInFlight = NO;
}

- (void)viewDidLoad {
    [super viewDidLoad];
    self.view.backgroundColor = MoosColor(kMoosPaper);

    [self buildTopBar];
    [self buildForm];
    [self activateLayout];

    [self updateStatusHint];
    [self updateBodyPlaceholder];
    [self refreshFromStore];
}

#pragma mark Build

- (void)buildTopBar {
    self.topBar = [[MoosTopBar alloc] initWithTitle:(self.creating ? @"新建文章" : @"编辑文章") subtitle:nil large:NO];
    self.topBar.showBack = YES;
    __weak typeof(self) weakSelf = self;
    self.topBar.onBack = ^{
        [weakSelf.navigationController popViewControllerAnimated:YES];
    };
    [self.view addSubview:self.topBar];

    self.saveButton = [self.topBar addTextActionWithTitle:@"保存"];
    self.saveButton.accessibilityLabel = @"保存文章";
    [self.saveButton addTarget:self action:@selector(saveTapped) forControlEvents:UIControlEventTouchUpInside];
}

- (UILabel *)kickerLabel:(NSString *)text {
    return [MoosUI labelWithText:text font:[MoosTheme kickerFont] color:MoosColor(kMoosInk3)];
}

- (NSDictionary<NSAttributedStringKey, id> *)bodyTypingAttributes {
    if (_bodyTypingAttributes == nil) {
        NSMutableParagraphStyle *para = [[NSMutableParagraphStyle alloc] init];
        para.lineSpacing = 5.0;
        para.lineBreakMode = NSLineBreakByWordWrapping;
        _bodyTypingAttributes = @{
            NSFontAttributeName: [UIFont systemFontOfSize:15.0],
            NSForegroundColorAttributeName: MoosColor(kMoosInk),
            NSParagraphStyleAttributeName: para,
        };
    }
    return _bodyTypingAttributes;
}

- (UIToolbar *)keyboardToolbar {
    UIToolbar *bar = [[UIToolbar alloc] initWithFrame:CGRectMake(0.0, 0.0, 320.0, 44.0)];
    bar.tintColor = MoosColor(kMoosForest);
    UIBarButtonItem *flex = [[UIBarButtonItem alloc] initWithBarButtonSystemItem:UIBarButtonSystemItemFlexibleSpace target:nil action:nil];
    UIBarButtonItem *done = [[UIBarButtonItem alloc] initWithBarButtonSystemItem:UIBarButtonSystemItemDone target:self action:@selector(dismissKeyboard)];
    bar.items = @[flex, done];
    [bar sizeToFit];
    return bar;
}

- (void)buildForm {
    UIScrollView *scrollView = [[UIScrollView alloc] init];
    scrollView.translatesAutoresizingMaskIntoConstraints = NO;
    scrollView.backgroundColor = MoosColor(kMoosPaper);
    scrollView.alwaysBounceVertical = YES;
    scrollView.showsVerticalScrollIndicator = YES;
    scrollView.keyboardDismissMode = UIScrollViewKeyboardDismissModeInteractive;
    scrollView.contentInsetAdjustmentBehavior = UIScrollViewContentInsetAdjustmentNever;
    [self.view addSubview:scrollView];
    self.scrollView = scrollView;

    __weak typeof(self) weakSelf = self;

    // 标题（必填）
    MoosFormField *titleField = [[MoosFormField alloc] initWithLabel:@"标题 *" placeholder:@"例如：如何创建工单"];
    titleField.textField.returnKeyType = UIReturnKeyNext;
    titleField.textField.onReturn = ^{
        [weakSelf.excerptField.textField becomeFirstResponder];
    };
    [titleField.textField addTarget:self action:@selector(titleChanged) forControlEvents:UIControlEventEditingChanged];
    self.titleField = titleField;

    // 分类（选填，留空归入默认分类）
    MoosFormField *categoryField = [[MoosFormField alloc] initWithLabel:@"分类" placeholder:@"留空归入「使用帮助」，可输入新分类"];
    categoryField.textField.returnKeyType = UIReturnKeyNext;
    categoryField.textField.onReturn = ^{
        [weakSelf.excerptField.textField becomeFirstResponder];
    };
    [categoryField.textField addTarget:self action:@selector(categoryChanged) forControlEvents:UIControlEventEditingChanged];
    self.categoryField = categoryField;

    // 摘要（选填）
    MoosFormField *excerptField = [[MoosFormField alloc] initWithLabel:@"摘要" placeholder:@"一句话概括这篇文章（选填）"];
    excerptField.textField.returnKeyType = UIReturnKeyNext;
    excerptField.textField.onReturn = ^{
        [weakSelf.bodyTextView becomeFirstResponder];
    };
    [excerptField.textField addTarget:self action:@selector(excerptChanged) forControlEvents:UIControlEventEditingChanged];
    self.excerptField = excerptField;

    // 状态
    UILabel *statusKicker = [self kickerLabel:@"状态"];
    UISegmentedControl *statusControl = [[UISegmentedControl alloc] initWithItems:@[@"草稿", @"已发布"]];
    statusControl.translatesAutoresizingMaskIntoConstraints = NO;
    statusControl.selectedSegmentIndex = 0;
    statusControl.backgroundColor = MoosColor(kMoosOat);
    statusControl.selectedSegmentTintColor = MoosColor(kMoosForest);
    statusControl.tintColor = MoosColor(kMoosInk2);
    [statusControl setTitleTextAttributes:@{
        NSFontAttributeName: [UIFont systemFontOfSize:13.5 weight:UIFontWeightMedium],
        NSForegroundColorAttributeName: MoosColor(kMoosInk2),
    } forState:UIControlStateNormal];
    [statusControl setTitleTextAttributes:@{
        NSFontAttributeName: [UIFont systemFontOfSize:13.5 weight:UIFontWeightSemibold],
        NSForegroundColorAttributeName: MoosColor(kMoosPaper),
    } forState:UIControlStateSelected];
    [statusControl addTarget:self action:@selector(statusChanged) forControlEvents:UIControlEventValueChanged];
    [statusControl.heightAnchor constraintEqualToConstant:38.0].active = YES;
    self.statusControl = statusControl;

    self.statusHintLabel = [MoosUI wrappingLabelWithText:@"" font:[MoosTheme auxFont] color:MoosColor(kMoosInk3)];

    // 正文（必填）
    UILabel *bodyKicker = [self kickerLabel:@"正文 *"];

    UIView *bodyContainer = [[UIView alloc] init];
    bodyContainer.translatesAutoresizingMaskIntoConstraints = NO;
    bodyContainer.backgroundColor = MoosColor(kMoosCard);
    bodyContainer.layer.cornerRadius = 12.0;
    bodyContainer.layer.borderWidth = 1.0;
    bodyContainer.layer.borderColor = MoosColor(kMoosLine).CGColor;
    self.bodyContainer = bodyContainer;

    UITextView *bodyTextView = [[UITextView alloc] init];
    bodyTextView.translatesAutoresizingMaskIntoConstraints = NO;
    bodyTextView.backgroundColor = [UIColor clearColor];
    bodyTextView.editable = YES;
    bodyTextView.scrollEnabled = YES;
    bodyTextView.selectable = YES;
    bodyTextView.textContainerInset = UIEdgeInsetsMake(12.0, 14.0, 12.0, 14.0);
    bodyTextView.textContainer.lineFragmentPadding = 0.0;
    bodyTextView.textContainer.lineBreakMode = NSLineBreakByWordWrapping;
    bodyTextView.font = [UIFont systemFontOfSize:15.0];
    bodyTextView.textColor = MoosColor(kMoosInk);
    bodyTextView.tintColor = MoosColor(kMoosForest);
    bodyTextView.autocorrectionType = UITextAutocorrectionTypeNo;
    bodyTextView.autocapitalizationType = UITextAutocapitalizationTypeNone;
    bodyTextView.spellCheckingType = UITextSpellCheckingTypeNo;
    bodyTextView.keyboardDismissMode = UIScrollViewKeyboardDismissModeInteractive;
    bodyTextView.typingAttributes = [self bodyTypingAttributes];
    bodyTextView.inputAccessoryView = [self keyboardToolbar];
    bodyTextView.delegate = self;
    bodyTextView.accessibilityLabel = @"正文";
    [bodyContainer addSubview:bodyTextView];
    self.bodyTextView = bodyTextView;

    UILabel *placeholder = [MoosUI wrappingLabelWithText:@"在这里输入正文，支持 Markdown 语法…"
                                                    font:[UIFont systemFontOfSize:15.0]
                                                   color:MoosColor(kMoosInk4)];
    placeholder.translatesAutoresizingMaskIntoConstraints = NO;
    placeholder.userInteractionEnabled = NO;
    placeholder.accessibilityElementsHidden = YES;
    [bodyContainer insertSubview:placeholder aboveSubview:bodyTextView];
    self.bodyPlaceholder = placeholder;

    UILabel *bodyErrorLabel = [MoosUI wrappingLabelWithText:nil font:[MoosTheme smallFont] color:MoosColor(kMoosRed)];
    bodyErrorLabel.hidden = YES;
    self.bodyErrorLabel = bodyErrorLabel;

    UILabel *bodyHint = [MoosUI wrappingLabelWithText:@"支持 Markdown：# 标题、**加粗**、- 列表、``` 代码块、> 引用、[链接](url)。保存后将在文章详情中渲染。"
                                                 font:[MoosTheme auxFont]
                                                color:MoosColor(kMoosInk3)];

    [NSLayoutConstraint activateConstraints:@[
        [bodyTextView.topAnchor constraintEqualToAnchor:bodyContainer.topAnchor],
        [bodyTextView.bottomAnchor constraintEqualToAnchor:bodyContainer.bottomAnchor],
        [bodyTextView.leadingAnchor constraintEqualToAnchor:bodyContainer.leadingAnchor],
        [bodyTextView.trailingAnchor constraintEqualToAnchor:bodyContainer.trailingAnchor],
        [bodyContainer.heightAnchor constraintGreaterThanOrEqualToConstant:220.0],

        [placeholder.topAnchor constraintEqualToAnchor:bodyContainer.topAnchor constant:12.0],
        [placeholder.leadingAnchor constraintEqualToAnchor:bodyContainer.leadingAnchor constant:14.0],
        [placeholder.trailingAnchor constraintLessThanOrEqualToAnchor:bodyContainer.trailingAnchor constant:-14.0],
    ]];

    UIStackView *stack = [MoosUI stackWithViews:@[
        titleField,
        categoryField,
        excerptField,
        statusKicker,
        statusControl,
        self.statusHintLabel,
        bodyKicker,
        bodyContainer,
        bodyErrorLabel,
        bodyHint,
    ] axis:UILayoutConstraintAxisVertical spacing:14.0];
    stack.alignment = UIStackViewAlignmentFill;
    [stack setCustomSpacing:18.0 afterView:excerptField];
    [stack setCustomSpacing:8.0 afterView:statusKicker];
    [stack setCustomSpacing:6.0 afterView:statusControl];
    [stack setCustomSpacing:22.0 afterView:self.statusHintLabel];
    [stack setCustomSpacing:8.0 afterView:bodyKicker];
    [stack setCustomSpacing:6.0 afterView:bodyContainer];
    [stack setCustomSpacing:6.0 afterView:bodyErrorLabel];
    [scrollView addSubview:stack];
    self.contentStack = stack;

    UILayoutGuide *contentGuide = scrollView.contentLayoutGuide;
    UILayoutGuide *frameGuide = scrollView.frameLayoutGuide;
    [NSLayoutConstraint activateConstraints:@[
        [stack.topAnchor constraintEqualToAnchor:contentGuide.topAnchor constant:14.0],
        [stack.leadingAnchor constraintEqualToAnchor:contentGuide.leadingAnchor constant:kMoosMargin],
        [stack.trailingAnchor constraintEqualToAnchor:contentGuide.trailingAnchor constant:-kMoosMargin],
        [stack.bottomAnchor constraintEqualToAnchor:contentGuide.bottomAnchor constant:-36.0],
        [stack.widthAnchor constraintEqualToAnchor:frameGuide.widthAnchor constant:-2.0 * kMoosMargin],
    ]];
}

- (void)activateLayout {
    UILayoutGuide *safe = self.view.safeAreaLayoutGuide;
    [NSLayoutConstraint activateConstraints:@[
        [self.topBar.topAnchor constraintEqualToAnchor:safe.topAnchor],
        [self.topBar.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor],
        [self.topBar.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor],

        [self.scrollView.topAnchor constraintEqualToAnchor:self.topBar.bottomAnchor],
        [self.scrollView.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor],
        [self.scrollView.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor],
        // The keyboard layout guide equals the safe-area bottom while the keyboard
        // is hidden, so the form stays scrollable above the keyboard when editing.
        [self.scrollView.bottomAnchor constraintEqualToAnchor:self.view.keyboardLayoutGuide.topAnchor],
    ]];
}

#pragma mark Data

- (void)refreshFromStore {
    if (self.populated || self.creating) return;

    MoosStore *store = [MoosStore sharedStore];
    NSDictionary *article = self.originalArticle;
    if (![article isKindOfClass:[NSDictionary class]]) article = nil;
    if (article == nil && self.articleId.length > 0) {
        article = [store articleWithId:self.articleId];
    }
    if (article != nil) {
        self.originalArticle = article;
        [self populateFromArticle:article];
        return;
    }
    if (self.loadInFlight || store.loaded || self.articleId.length == 0) return;

    self.loadInFlight = YES;
    __weak typeof(self) weakSelf = self;
    [store loadBootstrapWithCompletion:^(NSError * _Nullable error) {
        ArticleEditViewController *strong = weakSelf;
        if (strong == nil) return;
        strong.loadInFlight = NO;
        if (!strong.isViewLoaded) return;
        NSDictionary *found = [[MoosStore sharedStore] articleWithId:strong.articleId];
        if (found != nil) {
            strong.originalArticle = found;
            [strong populateFromArticle:found];
            return;
        }
        if (error != nil) {
            [MoosToast showMessage:[MoosApi messageForError:error] style:MoosToastStyleError];
            return;
        }
        [MoosToast showMessage:@"文章不存在" style:MoosToastStyleError];
        if (strong.navigationController != nil && strong.navigationController.topViewController == strong) {
            [strong.navigationController popViewControllerAnimated:YES];
        }
    }];
}

- (void)populateFromArticle:(NSDictionary *)article {
    if (self.populated) return;
    self.populated = YES;

    self.titleField.text = MoosString(article[@"title"]);
    self.categoryField.text = MoosString(article[@"category"]);
    self.excerptField.text = MoosString(article[@"excerpt"]);
    self.titleField.errorText = nil;
    self.categoryField.errorText = nil;
    self.excerptField.errorText = nil;

    NSString *body = MoosString(article[@"body"]);
    self.bodyTextView.attributedText = [self bodyAttributedStringForText:body];
    self.bodyTextView.typingAttributes = [self bodyTypingAttributes];
    [self setBodyError:nil];

    BOOL published = [MoosString(article[@"status"]) isEqualToString:@"published"];
    self.statusControl.selectedSegmentIndex = published ? 1 : 0;
    [self updateStatusHint];
    [self updateBodyPlaceholder];
}

- (NSAttributedString *)bodyAttributedStringForText:(NSString *)text {
    return [[NSAttributedString alloc] initWithString:(text ?: @"") attributes:[self bodyTypingAttributes]];
}

- (void)updateBodyPlaceholder {
    self.bodyPlaceholder.hidden = (self.bodyTextView.text.length > 0);
}

- (void)updateStatusHint {
    BOOL published = (self.statusControl.selectedSegmentIndex == 1);
    self.statusHintLabel.text = published
        ? @"发布后团队成员可在知识库中立即查阅。"
        : @"草稿保存后仅自己可见，发布后团队成员才可查阅。";
}

- (void)setBodyError:(NSString * _Nullable)message {
    BOOL hasError = (message.length > 0);
    self.bodyErrorLabel.text = message;
    self.bodyErrorLabel.hidden = !hasError;
    self.bodyContainer.layer.borderColor = (hasError ? MoosColor(kMoosRed) : MoosColor(kMoosLine)).CGColor;
}

#pragma mark Text change

- (void)titleChanged {
    if (self.titleField.errorText.length > 0) self.titleField.errorText = nil;
}

- (void)categoryChanged {
    if (self.categoryField.errorText.length > 0) self.categoryField.errorText = nil;
}

- (void)excerptChanged {
    if (self.excerptField.errorText.length > 0) self.excerptField.errorText = nil;
}

- (void)statusChanged {
    [self updateStatusHint];
}

- (void)dismissKeyboard {
    [self.view endEditing:YES];
}

- (void)textViewDidChange:(UITextView *)textView {
    [self updateBodyPlaceholder];
    if (self.bodyErrorLabel.hidden == NO && textView.text.length > 0) {
        [self setBodyError:nil];
    }
}

#pragma mark Saving

- (void)setSaving:(BOOL)saving {
    _saving = saving;
    self.saveButton.enabled = !saving;
    self.saveButton.alpha = saving ? 0.5 : 1.0;
    [self.saveButton setTitle:(saving ? @"保存中…" : @"保存") forState:UIControlStateNormal];
}

- (void)saveTapped {
    if (self.saving) return;
    [self.view endEditing:YES];

    NSString *title = MoosTrimmed(self.titleField.text);
    NSString *category = MoosTrimmed(self.categoryField.text);
    NSString *excerpt = MoosTrimmed(self.excerptField.text);
    NSString *body = MoosTrimmed(self.bodyTextView.text);
    BOOL published = (self.statusControl.selectedSegmentIndex == 1);

    self.titleField.errorText = nil;
    self.categoryField.errorText = nil;
    self.excerptField.errorText = nil;
    [self setBodyError:nil];

    if (title.length == 0) {
        self.titleField.errorText = @"请填写标题";
        [self.titleField.textField becomeFirstResponder];
        [MoosToast showMessage:@"请填写标题" style:MoosToastStyleError];
        return;
    }
    if (title.length > kMoosArticleTitleMaxLength) {
        self.titleField.errorText = [NSString stringWithFormat:@"标题不能超过 %lu 个字", (unsigned long)kMoosArticleTitleMaxLength];
        [self.titleField.textField becomeFirstResponder];
        [MoosToast showMessage:@"标题过长" style:MoosToastStyleError];
        return;
    }
    if (category.length > kMoosArticleCategoryMaxLength) {
        self.categoryField.errorText = [NSString stringWithFormat:@"分类不能超过 %lu 个字", (unsigned long)kMoosArticleCategoryMaxLength];
        [self.categoryField.textField becomeFirstResponder];
        [MoosToast showMessage:@"分类名称过长" style:MoosToastStyleError];
        return;
    }
    if (excerpt.length > kMoosArticleExcerptMaxLength) {
        self.excerptField.errorText = [NSString stringWithFormat:@"摘要不能超过 %lu 个字", (unsigned long)kMoosArticleExcerptMaxLength];
        [self.excerptField.textField becomeFirstResponder];
        [MoosToast showMessage:@"摘要过长" style:MoosToastStyleError];
        return;
    }
    if (body.length == 0) {
        [self setBodyError:@"请填写正文"];
        [self.bodyTextView becomeFirstResponder];
        [MoosToast showMessage:@"请填写正文" style:MoosToastStyleError];
        return;
    }
    if (body.length > kMoosArticleBodyMaxLength) {
        [self setBodyError:[NSString stringWithFormat:@"正文不能超过 %lu 个字", (unsigned long)kMoosArticleBodyMaxLength]];
        [self.bodyTextView becomeFirstResponder];
        [MoosToast showMessage:@"正文过长" style:MoosToastStyleError];
        return;
    }

    NSMutableDictionary *fields = [NSMutableDictionary dictionary];
    fields[@"title"] = title;
    fields[@"category"] = category.length > 0 ? category : kMoosArticleDefaultCategory;
    fields[@"excerpt"] = excerpt;
    fields[@"body"] = body;
    fields[@"status"] = published ? @"published" : @"draft";

    self.saving = YES;

    BOOL creating = self.creating;
    __weak typeof(self) weakSelf = self;
    MoosStoreDictionaryBlock done = ^(NSDictionary * _Nullable saved, NSError * _Nullable error) {
        ArticleEditViewController *strong = weakSelf;
        if (strong == nil) return;
        if (error != nil) {
            strong.saving = NO;
            [MoosToast showMessage:[MoosApi messageForError:error] style:MoosToastStyleError];
            return;
        }
        BOOL savedPublished = [MoosString(saved[@"status"]) isEqualToString:@"published"];
        NSString *message;
        if (savedPublished) {
            message = creating ? @"文章已发布" : @"文章已更新并发布";
        } else {
            message = @"草稿已保存";
        }
        // Keep the button disabled while popping so a second tap cannot re-submit.
        [MoosToast showMessage:message style:MoosToastStyleSuccess];
        if (strong.navigationController != nil) {
            [strong.navigationController popViewControllerAnimated:YES];
        } else {
            strong.saving = NO;
        }
    };

    if (creating) {
        [[MoosStore sharedStore] createArticleWithFields:fields completion:done];
    } else {
        [[MoosStore sharedStore] updateArticle:self.articleId fields:fields completion:done];
    }
}

@end
