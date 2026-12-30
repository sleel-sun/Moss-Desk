//
//  ArticleViewController.m
//  MossDesk
//

#import "ArticleViewController.h"

#import "MoosCommon.h"
#import "MoosTheme.h"
#import "MoosStore.h"
#import "MoosApi.h"
#import "MoosUI.h"
#import "MoosMarkdown.h"
#import "ArticleEditViewController.h"

#pragma mark - Category palette

static NSUInteger MoosArticleCategorySeed(NSString *category) {
    NSUInteger seed = 0;
    for (NSUInteger i = 0; i < category.length; i++) {
        seed = seed * 31u + (NSUInteger)[category characterAtIndex:i];
    }
    return seed;
}

static UIColor *MoosArticleCategoryColor(NSString *category) {
    if (category.length == 0) return MoosColor(kMoosInk2);
    switch ((int)(MoosArticleCategorySeed(category) % 5u)) {
        case 0: return MoosColor(kMoosForest);
        case 1: return MoosColor(kMoosCoral);
        case 2: return MoosColor(kMoosGold);
        case 3: return MoosColor(kMoosInk2);
        default: return MoosColor(kMoosForest2);
    }
}

static UIColor *MoosArticleCategoryBackground(NSString *category) {
    if (category.length == 0) return MoosColor(kMoosOat);
    switch ((int)(MoosArticleCategorySeed(category) % 5u)) {
        case 0: return MoosColor(kMoosForestSoft);
        case 1: return MoosColor(kMoosCoralSoft);
        case 2: return MoosColor(kMoosGoldSoft);
        case 3: return MoosColor(kMoosOat);
        default: return MoosColor(kMoosLineSoft);
    }
}

static UIView *MoosArticleMetaIcon(NSString *symbol, UIColor *color) {
    UIImageView *icon = [[UIImageView alloc] initWithImage:MoosSymbol(symbol, 13.0, UIImageSymbolWeightMedium)];
    icon.translatesAutoresizingMaskIntoConstraints = NO;
    icon.contentMode = UIViewContentModeScaleAspectFit;
    icon.tintColor = color;
    [icon setContentHuggingPriority:(UILayoutPriority)751 forAxis:UILayoutConstraintAxisHorizontal];
    [icon setContentCompressionResistancePriority:(UILayoutPriority)751 forAxis:UILayoutConstraintAxisHorizontal];
    return icon;
}

static NSAttributedString *MoosArticleTitleAttributed(NSString *title) {
    NSMutableParagraphStyle *style = [[NSMutableParagraphStyle alloc] init];
    style.lineSpacing = 4.0;
    style.lineBreakMode = NSLineBreakByWordWrapping;
    return [[NSAttributedString alloc] initWithString:(title ?: @"") attributes:@{
        NSFontAttributeName: [UIFont systemFontOfSize:24.0 weight:UIFontWeightBold],
        NSForegroundColorAttributeName: MoosColor(kMoosInk),
        NSParagraphStyleAttributeName: style,
    }];
}

#pragma mark - ArticleViewController

@interface ArticleViewController ()

@property (nonatomic, copy) NSString *articleId;
@property (nonatomic, strong, nullable) NSDictionary *article;

@property (nonatomic, strong) MoosTopBar *topBar;
@property (nonatomic, strong) UIScrollView *scrollView;
@property (nonatomic, strong) UIStackView *contentStack;
@property (nonatomic, strong) MoosPillLabel *categoryPill;
@property (nonatomic, strong) MoosPillLabel *statusPill;
@property (nonatomic, strong) UILabel *titleLabel;
@property (nonatomic, strong) MoosAvatarView *avatarView;
@property (nonatomic, strong) UILabel *authorLabel;
@property (nonatomic, strong) UILabel *timeLabel;
@property (nonatomic, strong) UILabel *viewsLabel;
@property (nonatomic, strong) UILabel *helpfulLabel;
@property (nonatomic, strong) UIView *statsCard;
@property (nonatomic, strong) MoosMarkdownView *markdownView;
@property (nonatomic, strong) UIView *actionBar;
@property (nonatomic, strong) MoosButton *editButton;
@property (nonatomic, strong) MoosButton *deleteButton;

@property (nonatomic, strong) UIView *loadingView;
@property (nonatomic, strong) UIActivityIndicatorView *loadingSpinner;
@property (nonatomic, strong, nullable) MoosEmptyStateView *emptyView;
@property (nonatomic, copy) NSString *emptyKey;
@property (nonatomic, copy) NSString *emptySignature;

@property (nonatomic, assign) BOOL lookupInFlight;
@property (nonatomic, assign, getter=isDeleting) BOOL deleting;
@property (nonatomic, assign) BOOL hadArticle;
@property (nonatomic, strong, nullable) NSError *loadError;

@end

@implementation ArticleViewController

#pragma mark Lifecycle

- (instancetype)initWithArticleId:(NSString *)articleId {
    self = [super init];
    if (self) {
        _articleId = [articleId copy] ?: @"";
        _emptyKey = @"";
        _emptySignature = @"";
        _deleting = NO;
        _hadArticle = NO;
        _lookupInFlight = NO;
    }
    return self;
}

- (nullable instancetype)initWithCoder:(NSCoder *)coder {
    self = [super initWithCoder:coder];
    if (self) {
        _articleId = @"";
        _emptyKey = @"";
        _emptySignature = @"";
        _deleting = NO;
        _hadArticle = NO;
        _lookupInFlight = NO;
    }
    return self;
}

- (void)dealloc {
    [[NSNotificationCenter defaultCenter] removeObserver:self];
}

- (void)viewDidLoad {
    [super viewDidLoad];
    self.view.backgroundColor = MoosColor(kMoosPaper);

    [self buildTopBar];
    [self buildScrollView];
    [self buildActionBar];
    [self buildLoadingView];
    [self activateLayout];

    [[NSNotificationCenter defaultCenter] addObserver:self
                                             selector:@selector(storeChanged:)
                                                 name:MOOS_STORE_CHANGED_NOTIFICATION
                                               object:nil];
    [self loadIfNeeded];
    [self reloadContent];
}

- (void)viewWillAppear:(BOOL)animated {
    [super viewWillAppear:animated];

    MoosStore *store = [MoosStore sharedStore];
    NSDictionary *latest = [store articleWithId:self.articleId];
    if (latest != nil) {
        self.article = latest;
    } else if (self.hadArticle && store.loaded && !self.deleting) {
        if (self.navigationController != nil && self.navigationController.topViewController == self) {
            [MoosToast showMessage:@"文章已被删除" style:MoosToastStyleInfo];
            [self.navigationController popViewControllerAnimated:YES];
            return;
        }
    }
    [self loadIfNeeded];
    [self reloadContent];
}

#pragma mark Build

- (void)buildTopBar {
    self.topBar = [[MoosTopBar alloc] initWithTitle:@"文章详情" subtitle:nil large:NO];
    self.topBar.showBack = YES;
    __weak typeof(self) weakSelf = self;
    self.topBar.onBack = ^{
        [weakSelf.navigationController popViewControllerAnimated:YES];
    };
    [self.view addSubview:self.topBar];
}

- (void)buildScrollView {
    self.scrollView = [[UIScrollView alloc] init];
    self.scrollView.translatesAutoresizingMaskIntoConstraints = NO;
    self.scrollView.backgroundColor = MoosColor(kMoosPaper);
    self.scrollView.alwaysBounceVertical = YES;
    self.scrollView.showsVerticalScrollIndicator = YES;
    self.scrollView.contentInsetAdjustmentBehavior = UIScrollViewContentInsetAdjustmentNever;
    [self.view addSubview:self.scrollView];

    // Pills: category + status.
    self.categoryPill = [[MoosPillLabel alloc] init];
    self.statusPill = [[MoosPillLabel alloc] init];
    [self.categoryPill setContentCompressionResistancePriority:(UILayoutPriority)751 forAxis:UILayoutConstraintAxisHorizontal];
    [self.statusPill setContentCompressionResistancePriority:(UILayoutPriority)751 forAxis:UILayoutConstraintAxisHorizontal];
    UIStackView *pillsRow = [MoosUI stackWithViews:@[self.categoryPill, self.statusPill, [MoosUI spacer]]
                                              axis:UILayoutConstraintAxisHorizontal
                                           spacing:6.0];
    pillsRow.alignment = UIStackViewAlignmentCenter;

    // Title.
    self.titleLabel = [MoosUI wrappingLabelWithText:@""
                                               font:[UIFont systemFontOfSize:24.0 weight:UIFontWeightBold]
                                              color:MoosColor(kMoosInk)];
    self.titleLabel.numberOfLines = 0;
    self.titleLabel.accessibilityTraits = UIAccessibilityTraitHeader;

    // Author row: avatar, name, spacer, updated time.
    self.avatarView = [[MoosAvatarView alloc] initWithName:nil colorHex:nil diameter:28.0];
    self.authorLabel = [MoosUI labelWithText:@"" font:[UIFont systemFontOfSize:13.0 weight:UIFontWeightSemibold] color:MoosColor(kMoosInk2)];
    self.authorLabel.lineBreakMode = NSLineBreakByTruncatingTail;
    [self.authorLabel setContentCompressionResistancePriority:(UILayoutPriority)751 forAxis:UILayoutConstraintAxisHorizontal];
    self.timeLabel = [MoosUI labelWithText:@"" font:[MoosTheme auxFont] color:MoosColor(kMoosInk3)];
    [self.timeLabel setContentHuggingPriority:(UILayoutPriority)752 forAxis:UILayoutConstraintAxisHorizontal];
    [self.timeLabel setContentCompressionResistancePriority:(UILayoutPriority)752 forAxis:UILayoutConstraintAxisHorizontal];
    UIStackView *authorRow = [MoosUI stackWithViews:@[self.avatarView, self.authorLabel, [MoosUI spacer], self.timeLabel]
                                               axis:UILayoutConstraintAxisHorizontal
                                            spacing:8.0];
    authorRow.alignment = UIStackViewAlignmentCenter;

    // Stats strip: views + helpful percentage.
    self.viewsLabel = [MoosUI labelWithText:@"" font:[UIFont systemFontOfSize:13.0 weight:UIFontWeightMedium] color:MoosColor(kMoosInk2)];
    self.helpfulLabel = [MoosUI labelWithText:@"" font:[UIFont systemFontOfSize:13.0 weight:UIFontWeightMedium] color:MoosColor(kMoosInk2)];
    [self.viewsLabel setContentCompressionResistancePriority:(UILayoutPriority)751 forAxis:UILayoutConstraintAxisHorizontal];
    [self.helpfulLabel setContentCompressionResistancePriority:(UILayoutPriority)751 forAxis:UILayoutConstraintAxisHorizontal];
    UIStackView *viewsGroup = [MoosUI stackWithViews:@[MoosArticleMetaIcon(@"eye", MoosColor(kMoosInk3)), self.viewsLabel]
                                                axis:UILayoutConstraintAxisHorizontal
                                             spacing:5.0];
    viewsGroup.alignment = UIStackViewAlignmentCenter;
    UIStackView *helpfulGroup = [MoosUI stackWithViews:@[MoosArticleMetaIcon(@"hand.thumbsup", MoosColor(kMoosInk3)), self.helpfulLabel]
                                                  axis:UILayoutConstraintAxisHorizontal
                                               spacing:5.0];
    helpfulGroup.alignment = UIStackViewAlignmentCenter;
    UIStackView *statsRow = [MoosUI stackWithViews:@[viewsGroup, [MoosUI spacer], helpfulGroup]
                                              axis:UILayoutConstraintAxisHorizontal
                                           spacing:10.0];
    statsRow.alignment = UIStackViewAlignmentCenter;

    UIView *statsCard = [[UIView alloc] init];
    statsCard.translatesAutoresizingMaskIntoConstraints = NO;
    statsCard.backgroundColor = MoosColor(kMoosOat);
    statsCard.layer.cornerRadius = 12.0;
    statsCard.layer.masksToBounds = YES;
    [statsCard addSubview:statsRow];
    [NSLayoutConstraint activateConstraints:@[
        [statsRow.topAnchor constraintEqualToAnchor:statsCard.topAnchor constant:11.0],
        [statsRow.bottomAnchor constraintEqualToAnchor:statsCard.bottomAnchor constant:-11.0],
        [statsRow.leadingAnchor constraintEqualToAnchor:statsCard.leadingAnchor constant:14.0],
        [statsRow.trailingAnchor constraintEqualToAnchor:statsCard.trailingAnchor constant:-14.0],
    ]];
    self.statsCard = statsCard;

    UIView *divider = [[UIView alloc] init];
    divider.translatesAutoresizingMaskIntoConstraints = NO;
    divider.backgroundColor = MoosColor(kMoosLineSoft);
    [divider.heightAnchor constraintEqualToConstant:1.0].active = YES;

    // Body.
    self.markdownView = [[MoosMarkdownView alloc] init];
    self.markdownView.onLinkTapped = ^(NSURL *url) {
        if (url == nil) return;
        if ([[UIApplication sharedApplication] canOpenURL:url]) {
            [[UIApplication sharedApplication] openURL:url options:@{} completionHandler:nil];
        }
    };

    UIStackView *stack = [MoosUI stackWithViews:@[pillsRow, self.titleLabel, authorRow, statsCard, divider, self.markdownView]
                                           axis:UILayoutConstraintAxisVertical
                                        spacing:12.0];
    stack.alignment = UIStackViewAlignmentFill;
    [stack setCustomSpacing:10.0 afterView:pillsRow];
    [stack setCustomSpacing:14.0 afterView:authorRow];
    [stack setCustomSpacing:16.0 afterView:statsCard];
    [stack setCustomSpacing:14.0 afterView:divider];
    [self.scrollView addSubview:stack];
    self.contentStack = stack;

    UILayoutGuide *contentGuide = self.scrollView.contentLayoutGuide;
    UILayoutGuide *frameGuide = self.scrollView.frameLayoutGuide;
    [NSLayoutConstraint activateConstraints:@[
        [stack.topAnchor constraintEqualToAnchor:contentGuide.topAnchor constant:12.0],
        [stack.leadingAnchor constraintEqualToAnchor:contentGuide.leadingAnchor constant:kMoosMargin],
        [stack.trailingAnchor constraintEqualToAnchor:contentGuide.trailingAnchor constant:-kMoosMargin],
        [stack.bottomAnchor constraintEqualToAnchor:contentGuide.bottomAnchor constant:-28.0],
        [stack.widthAnchor constraintEqualToAnchor:frameGuide.widthAnchor constant:-2.0 * kMoosMargin],
    ]];
}

- (void)buildActionBar {
    UIView *bar = [[UIView alloc] init];
    bar.translatesAutoresizingMaskIntoConstraints = NO;
    bar.backgroundColor = MoosColor(kMoosPaper);
    [self.view addSubview:bar];
    self.actionBar = bar;

    UIView *hairline = [[UIView alloc] init];
    hairline.translatesAutoresizingMaskIntoConstraints = NO;
    hairline.backgroundColor = MoosColor(kMoosLineSoft);
    [bar addSubview:hairline];

    self.editButton = [[MoosButton alloc] initWithTitle:@"编辑"
                                                 symbol:@"square.and.pencil"
                                                  style:MoosButtonStylePrimary
                                                   size:MoosButtonSizeMedium];
    [self.editButton addTarget:self action:@selector(editTapped) forControlEvents:UIControlEventTouchUpInside];
    self.editButton.accessibilityLabel = @"编辑文章";

    self.deleteButton = [[MoosButton alloc] initWithTitle:@"删除"
                                                   symbol:@"trash"
                                                    style:MoosButtonStyleDanger
                                                     size:MoosButtonSizeMedium];
    [self.deleteButton addTarget:self action:@selector(deleteTapped) forControlEvents:UIControlEventTouchUpInside];
    self.deleteButton.accessibilityLabel = @"删除文章";

    UIStackView *buttons = [MoosUI stackWithViews:@[self.editButton, self.deleteButton]
                                             axis:UILayoutConstraintAxisHorizontal
                                          spacing:10.0];
    buttons.distribution = UIStackViewDistributionFillEqually;
    [bar addSubview:buttons];

    [NSLayoutConstraint activateConstraints:@[
        [hairline.topAnchor constraintEqualToAnchor:bar.topAnchor],
        [hairline.leadingAnchor constraintEqualToAnchor:bar.leadingAnchor],
        [hairline.trailingAnchor constraintEqualToAnchor:bar.trailingAnchor],
        [hairline.heightAnchor constraintEqualToConstant:1.0],
        [buttons.topAnchor constraintEqualToAnchor:bar.topAnchor constant:10.0],
        [buttons.leadingAnchor constraintEqualToAnchor:bar.leadingAnchor constant:kMoosMargin],
        [buttons.trailingAnchor constraintEqualToAnchor:bar.trailingAnchor constant:-kMoosMargin],
        [buttons.bottomAnchor constraintEqualToAnchor:bar.bottomAnchor constant:-10.0],
    ]];
}

- (void)buildLoadingView {
    UIView *container = [[UIView alloc] init];
    container.translatesAutoresizingMaskIntoConstraints = NO;
    container.backgroundColor = MoosColor(kMoosPaper);
    container.hidden = YES;

    self.loadingSpinner = [[UIActivityIndicatorView alloc] initWithActivityIndicatorStyle:UIActivityIndicatorViewStyleMedium];
    self.loadingSpinner.translatesAutoresizingMaskIntoConstraints = NO;
    self.loadingSpinner.color = MoosColor(kMoosForest);
    self.loadingSpinner.hidesWhenStopped = NO;
    self.loadingSpinner.accessibilityLabel = @"正在加载";

    UILabel *label = [MoosUI labelWithText:@"正在加载文章…" font:[MoosTheme auxFont] color:MoosColor(kMoosInk3)];
    label.textAlignment = NSTextAlignmentCenter;

    UIStackView *stack = [MoosUI stackWithViews:@[self.loadingSpinner, label]
                                           axis:UILayoutConstraintAxisVertical
                                        spacing:10.0];
    stack.alignment = UIStackViewAlignmentCenter;
    [container addSubview:stack];
    [NSLayoutConstraint activateConstraints:@[
        [stack.centerXAnchor constraintEqualToAnchor:container.centerXAnchor],
        [stack.centerYAnchor constraintEqualToAnchor:container.centerYAnchor],
    ]];

    [self.view addSubview:container];
    self.loadingView = container;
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
        [self.scrollView.bottomAnchor constraintEqualToAnchor:self.actionBar.topAnchor],

        [self.actionBar.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor],
        [self.actionBar.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor],
        [self.actionBar.bottomAnchor constraintEqualToAnchor:safe.bottomAnchor],

        [self.loadingView.topAnchor constraintEqualToAnchor:self.topBar.bottomAnchor],
        [self.loadingView.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor],
        [self.loadingView.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor],
        [self.loadingView.bottomAnchor constraintEqualToAnchor:safe.bottomAnchor],
    ]];
}

#pragma mark Data

- (void)loadIfNeeded {
    if (self.article != nil) return;
    if (self.articleId.length == 0) return;

    MoosStore *store = [MoosStore sharedStore];
    NSDictionary *existing = [store articleWithId:self.articleId];
    if (existing != nil) {
        self.article = existing;
        return;
    }
    if (store.loaded || self.lookupInFlight) return;

    self.lookupInFlight = YES;
    self.loadError = nil;
    __weak typeof(self) weakSelf = self;
    [store loadBootstrapWithCompletion:^(NSError * _Nullable error) {
        ArticleViewController *strong = weakSelf;
        if (strong == nil) return;
        strong.lookupInFlight = NO;
        strong.loadError = error;
        if (!strong.isViewLoaded) return;
        NSDictionary *found = [[MoosStore sharedStore] articleWithId:strong.articleId];
        if (found != nil) strong.article = found;
        [strong reloadContent];
        if (error != nil && found == nil) {
            [MoosToast showMessage:[MoosApi messageForError:error] style:MoosToastStyleError];
        }
    }];
}

- (void)retryLoad {
    self.lookupInFlight = NO;
    self.loadError = nil;
    [self loadIfNeeded];
    [self reloadContent];
}

- (void)storeChanged:(NSNotification *)notification {
    if (!self.isViewLoaded) return;
    if (self.deleting) return;

    MoosStore *store = [MoosStore sharedStore];
    NSDictionary *article = [store articleWithId:self.articleId];
    if (article != nil) {
        self.article = article;
        [self reloadContent];
        return;
    }
    if (store.loaded && self.hadArticle) {
        self.article = nil;
        [self reloadContent];
        if (self.navigationController != nil && self.navigationController.topViewController == self) {
            [MoosToast showMessage:@"文章已被删除" style:MoosToastStyleInfo];
            [self.navigationController popViewControllerAnimated:YES];
        }
        return;
    }
    [self reloadContent];
}

- (void)reloadContent {
    if (!self.isViewLoaded) return;

    MoosStore *store = [MoosStore sharedStore];
    NSDictionary *article = self.article;
    if (article == nil && self.articleId.length > 0) {
        article = [store articleWithId:self.articleId];
        if (article != nil) self.article = article;
    }

    if (article != nil) {
        self.hadArticle = YES;
        self.scrollView.hidden = NO;
        self.actionBar.hidden = NO;
        self.loadingView.hidden = YES;
        [self.loadingSpinner stopAnimating];
        [self clearEmptyState];
        [self applyArticle:article];
        return;
    }

    self.scrollView.hidden = YES;
    self.actionBar.hidden = YES;

    BOOL loading = !store.loaded && (self.lookupInFlight || store.loadingBootstrap);
    self.loadingView.hidden = !loading;
    if (loading) {
        [self.loadingSpinner startAnimating];
        [self clearEmptyState];
        return;
    }
    [self.loadingSpinner stopAnimating];

    __weak typeof(self) weakSelf = self;
    if (!store.loaded) {
        if (self.loadError != nil) {
            [self showEmptyStateWithKey:@"error"
                                  symbol:@"wifi.exclamationmark"
                                   title:@"文章加载失败"
                                 message:[MoosApi messageForError:self.loadError]
                             actionTitle:@"重试"
                                  action:^{
                [weakSelf retryLoad];
            }];
        } else {
            [self clearEmptyState];
        }
        return;
    }

    [self showEmptyStateWithKey:@"missing"
                          symbol:@"doc.text.magnifyingglass"
                           title:@"文章不存在"
                         message:@"这篇文章可能已被删除，或链接有误。"
                     actionTitle:@"返回知识库"
                          action:^{
        ArticleViewController *strong = weakSelf;
        if (strong == nil) return;
        if (strong.navigationController != nil) {
            [strong.navigationController popViewControllerAnimated:YES];
        }
    }];
}

- (void)applyArticle:(NSDictionary *)article {
    if (![article isKindOfClass:[NSDictionary class]]) return;

    NSString *category = MoosTrimmed(article[@"category"]);
    if (category.length == 0) category = @"未分类";
    [self.categoryPill setText:category
                         color:MoosArticleCategoryColor(category)
                    background:MoosArticleCategoryBackground(category)];

    NSString *status = MoosString(article[@"status"]);
    [self.statusPill setText:[MoosTheme articleStatusLabel:status]
                       color:[MoosTheme articleStatusColor:status]
                  background:[MoosTheme articleStatusBackground:status]];

    NSString *title = MoosTrimmed(article[@"title"]);
    if (title.length == 0) title = @"（无标题）";
    self.titleLabel.attributedText = MoosArticleTitleAttributed(title);

    NSString *author = MoosTrimmed(article[@"author"]);
    if (author.length == 0) author = @"编辑部";
    [self.avatarView configureWithName:author colorHex:MoosString(article[@"author_color"])];
    self.authorLabel.text = author;

    NSDate *updated = MoosDateFromISO(article[@"updated_at"]);
    if (updated == nil) updated = MoosDateFromISO(article[@"created_at"]);
    self.timeLabel.text = updated != nil ? [NSString stringWithFormat:@"更新于 %@", MoosFormatDateTime(updated)] : @"";

    long long views = (long long)MAX(0, MoosInteger(article[@"views"]));
    self.viewsLabel.text = [NSString stringWithFormat:@"%@ 次阅读", MoosFormatNumber(views)];
    long long helpful = (long long)MAX(0, MIN(100, MoosInteger(article[@"helpful"])));
    self.helpfulLabel.text = [NSString stringWithFormat:@"%@ 的读者觉得有用", MoosFormatPercent((double)helpful / 100.0)];

    NSString *body = MoosString(article[@"body"]);
    NSString *markdown = body.length > 0 ? body : @"*这篇文章还没有正文内容。*";
    if (![markdown isEqualToString:self.markdownView.markdown ?: @""]) {
        self.markdownView.markdown = markdown;
    }
    [self.scrollView setContentOffset:CGPointZero animated:NO];
}

#pragma mark Empty state

- (void)clearEmptyState {
    if (self.emptyView == nil && self.emptyKey.length == 0) return;
    [self.emptyView removeFromSuperview];
    self.emptyView = nil;
    self.emptyKey = @"";
    self.emptySignature = @"";
}

- (void)showEmptyStateWithKey:(NSString *)key
                       symbol:(NSString *)symbol
                        title:(NSString *)title
                      message:(NSString *)message
                  actionTitle:(NSString *)actionTitle
                       action:(void (^)(void))action {
    if (self.emptyView != nil && [self.emptyKey isEqualToString:key]) {
        NSString *signature = [NSString stringWithFormat:@"%@|%@|%@|%@", key, title, message ?: @"", actionTitle ?: @""];
        if ([self.emptySignature isEqualToString:signature]) {
            self.emptyView.onAction = action;
            return;
        }
    }
    [self.emptyView removeFromSuperview];
    MoosEmptyStateView *view = [[MoosEmptyStateView alloc] initWithSymbol:symbol
                                                                    title:title
                                                                  message:message
                                                              actionTitle:actionTitle];
    view.translatesAutoresizingMaskIntoConstraints = NO;
    view.onAction = action;
    [self.view insertSubview:view aboveSubview:self.scrollView];
    UILayoutGuide *safe = self.view.safeAreaLayoutGuide;
    [NSLayoutConstraint activateConstraints:@[
        [view.topAnchor constraintEqualToAnchor:self.topBar.bottomAnchor],
        [view.bottomAnchor constraintEqualToAnchor:safe.bottomAnchor],
        [view.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor constant:kMoosMargin],
        [view.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor constant:-kMoosMargin],
    ]];
    self.emptyView = view;
    self.emptyKey = key;
    self.emptySignature = [NSString stringWithFormat:@"%@|%@|%@|%@", key, title, message ?: @"", actionTitle ?: @""];
}

#pragma mark Actions

- (void)setDeleting:(BOOL)deleting {
    _deleting = deleting;
    self.deleteButton.loading = deleting;
    self.editButton.userInteractionEnabled = !deleting;
    self.editButton.alpha = deleting ? 0.5 : 1.0;
}

- (void)editTapped {
    if (self.article == nil || self.deleting) return;
    ArticleEditViewController *editor = [[ArticleEditViewController alloc] initWithArticle:self.article];
    if (self.navigationController != nil) {
        [self.navigationController pushViewController:editor animated:YES];
    }
}

- (void)deleteTapped {
    if (self.article == nil || self.deleting) return;
    NSString *title = MoosTrimmed(self.article[@"title"]);
    if (title.length == 0) title = @"这篇文章";

    UIAlertController *alert = [UIAlertController alertControllerWithTitle:@"删除这篇文章？"
                                                                   message:[NSString stringWithFormat:@"《%@》将被永久删除，团队成员将无法再查阅。", title]
                                                            preferredStyle:UIAlertControllerStyleAlert];
    [alert addAction:[UIAlertAction actionWithTitle:@"取消" style:UIAlertActionStyleCancel handler:nil]];
    __weak typeof(self) weakSelf = self;
    [alert addAction:[UIAlertAction actionWithTitle:@"删除文章" style:UIAlertActionStyleDestructive handler:^(UIAlertAction *action) {
        [weakSelf confirmDelete];
    }]];
    [self presentViewController:alert animated:YES completion:nil];
}

- (void)confirmDelete {
    if (!self.isViewLoaded || self.article == nil || self.deleting) return;
    self.deleting = YES;

    __weak typeof(self) weakSelf = self;
    [[MoosStore sharedStore] deleteArticle:self.articleId completion:^(NSError * _Nullable error) {
        ArticleViewController *strong = weakSelf;
        if (strong == nil) return;
        if (error != nil) {
            strong.deleting = NO;
            [strong reloadContent];
            [MoosToast showMessage:[MoosApi messageForError:error] style:MoosToastStyleError];
            return;
        }
        [MoosToast showMessage:@"文章已删除" style:MoosToastStyleSuccess];
        if (strong.navigationController != nil && strong.navigationController.topViewController == strong) {
            [strong.navigationController popViewControllerAnimated:YES];
        } else {
            strong.deleting = NO;
        }
    }];
}

@end
