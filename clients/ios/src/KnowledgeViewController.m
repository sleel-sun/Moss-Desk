//
//  KnowledgeViewController.m
//  MossDesk
//

#import "KnowledgeViewController.h"

#import "MoosCommon.h"
#import "MoosTheme.h"
#import "MoosStore.h"
#import "MoosApi.h"
#import "MoosUI.h"
#import "MoosMarkdown.h"
#import "ArticleViewController.h"
#import "ArticleEditViewController.h"

static NSString * const kMoosKnowledgeAllCategory = @"全部";
static NSString * const kMoosKnowledgeAllStatus = @"all";
static NSString * const kMoosKnowledgePublishedStatus = @"published";
static NSString * const kMoosKnowledgeDraftStatus = @"draft";
static NSString * const kMoosKnowledgeCellId = @"MoosKnowledgeCell";

#pragma mark - Category palette

static NSUInteger MoosKnowledgeCategorySeed(NSString *category) {
    NSUInteger seed = 0;
    for (NSUInteger i = 0; i < category.length; i++) {
        seed = seed * 31u + (NSUInteger)[category characterAtIndex:i];
    }
    return seed;
}

static UIColor *MoosKnowledgeCategoryColor(NSString *category) {
    if (category.length == 0) return MoosColor(kMoosInk2);
    switch ((int)(MoosKnowledgeCategorySeed(category) % 5u)) {
        case 0: return MoosColor(kMoosForest);
        case 1: return MoosColor(kMoosCoral);
        case 2: return MoosColor(kMoosGold);
        case 3: return MoosColor(kMoosInk2);
        default: return MoosColor(kMoosForest2);
    }
}

static UIColor *MoosKnowledgeCategoryBackground(NSString *category) {
    if (category.length == 0) return MoosColor(kMoosOat);
    switch ((int)(MoosKnowledgeCategorySeed(category) % 5u)) {
        case 0: return MoosColor(kMoosForestSoft);
        case 1: return MoosColor(kMoosCoralSoft);
        case 2: return MoosColor(kMoosGoldSoft);
        case 3: return MoosColor(kMoosOat);
        default: return MoosColor(kMoosLineSoft);
    }
}

static UIView *MoosKnowledgeMetaIcon(NSString *symbol) {
    UIImageView *icon = [[UIImageView alloc] initWithImage:MoosSymbol(symbol, 11.0, UIImageSymbolWeightMedium)];
    icon.translatesAutoresizingMaskIntoConstraints = NO;
    icon.contentMode = UIViewContentModeScaleAspectFit;
    icon.tintColor = MoosColor(kMoosInk3);
    [icon setContentHuggingPriority:(UILayoutPriority)751 forAxis:UILayoutConstraintAxisHorizontal];
    [icon setContentCompressionResistancePriority:(UILayoutPriority)751 forAxis:UILayoutConstraintAxisHorizontal];
    return icon;
}

#pragma mark - List card cell

@interface MoosKnowledgeCell : UITableViewCell
- (void)configureWithArticle:(NSDictionary *)article;
@end

@implementation MoosKnowledgeCell {
    UIView *_cardView;
    UILabel *_titleLabel;
    UILabel *_excerptLabel;
    MoosPillLabel *_categoryPill;
    MoosPillLabel *_statusPill;
    UILabel *_viewsLabel;
    UILabel *_helpfulLabel;
    UILabel *_timeLabel;
    UIStackView *_timeGroup;
}

- (instancetype)initWithStyle:(UITableViewCellStyle)style reuseIdentifier:(NSString *)reuseIdentifier {
    self = [super initWithStyle:style reuseIdentifier:reuseIdentifier];
    if (self) {
        self.backgroundColor = [UIColor clearColor];
        self.contentView.backgroundColor = [UIColor clearColor];
        self.selectionStyle = UITableViewCellSelectionStyleNone;
        self.accessoryType = UITableViewCellAccessoryNone;

        _cardView = [[UIView alloc] init];
        _cardView.translatesAutoresizingMaskIntoConstraints = NO;
        [MoosUI styleCard:_cardView];
        [self.contentView addSubview:_cardView];

        _titleLabel = [MoosUI wrappingLabelWithText:@""
                                              font:[UIFont systemFontOfSize:16.0 weight:UIFontWeightSemibold]
                                             color:MoosColor(kMoosInk)];
        _titleLabel.numberOfLines = 2;

        _excerptLabel = [MoosUI wrappingLabelWithText:@""
                                                 font:[UIFont systemFontOfSize:13.0 weight:UIFontWeightRegular]
                                                color:MoosColor(kMoosInk2)];
        _excerptLabel.numberOfLines = 2;

        _categoryPill = [[MoosPillLabel alloc] init];
        _statusPill = [[MoosPillLabel alloc] init];
        UIStackView *pillsRow = [MoosUI stackWithViews:@[_categoryPill, _statusPill, [MoosUI spacer]]
                                                  axis:UILayoutConstraintAxisHorizontal
                                               spacing:6.0];
        pillsRow.alignment = UIStackViewAlignmentCenter;
        [_categoryPill setContentCompressionResistancePriority:(UILayoutPriority)751 forAxis:UILayoutConstraintAxisHorizontal];
        [_statusPill setContentCompressionResistancePriority:(UILayoutPriority)751 forAxis:UILayoutConstraintAxisHorizontal];

        _viewsLabel = [MoosUI labelWithText:@"" font:[MoosTheme auxFont] color:MoosColor(kMoosInk3)];
        _helpfulLabel = [MoosUI labelWithText:@"" font:[MoosTheme auxFont] color:MoosColor(kMoosInk3)];
        _timeLabel = [MoosUI labelWithText:@"" font:[MoosTheme auxFont] color:MoosColor(kMoosInk3)];

        UIStackView *viewsGroup = [MoosUI stackWithViews:@[MoosKnowledgeMetaIcon(@"eye"), _viewsLabel]
                                                    axis:UILayoutConstraintAxisHorizontal
                                                 spacing:4.0];
        UIStackView *helpfulGroup = [MoosUI stackWithViews:@[MoosKnowledgeMetaIcon(@"hand.thumbsup"), _helpfulLabel]
                                                      axis:UILayoutConstraintAxisHorizontal
                                                   spacing:4.0];
        _timeGroup = [MoosUI stackWithViews:@[MoosKnowledgeMetaIcon(@"clock"), _timeLabel]
                                       axis:UILayoutConstraintAxisHorizontal
                                    spacing:4.0];
        UIStackView *metaRow = [MoosUI stackWithViews:@[viewsGroup, helpfulGroup, [MoosUI spacer], _timeGroup]
                                                 axis:UILayoutConstraintAxisHorizontal
                                              spacing:10.0];
        metaRow.alignment = UIStackViewAlignmentCenter;

        UIStackView *stack = [MoosUI stackWithViews:@[_titleLabel, _excerptLabel, pillsRow, metaRow]
                                               axis:UILayoutConstraintAxisVertical
                                            spacing:8.0];
        stack.alignment = UIStackViewAlignmentFill;
        [stack setCustomSpacing:10.0 afterView:_excerptLabel];
        [stack setCustomSpacing:10.0 afterView:pillsRow];
        [_cardView addSubview:stack];

        [NSLayoutConstraint activateConstraints:@[
            [_cardView.topAnchor constraintEqualToAnchor:self.contentView.topAnchor constant:5.0],
            [_cardView.leadingAnchor constraintEqualToAnchor:self.contentView.leadingAnchor constant:kMoosMargin],
            [_cardView.trailingAnchor constraintEqualToAnchor:self.contentView.trailingAnchor constant:-kMoosMargin],
            [_cardView.bottomAnchor constraintEqualToAnchor:self.contentView.bottomAnchor constant:-5.0],

            [stack.topAnchor constraintEqualToAnchor:_cardView.topAnchor constant:14.0],
            [stack.leadingAnchor constraintEqualToAnchor:_cardView.leadingAnchor constant:14.0],
            [stack.trailingAnchor constraintEqualToAnchor:_cardView.trailingAnchor constant:-14.0],
            [stack.bottomAnchor constraintEqualToAnchor:_cardView.bottomAnchor constant:-14.0],
        ]];
    }
    return self;
}

- (void)configureWithArticle:(NSDictionary *)article {
    if (![article isKindOfClass:[NSDictionary class]]) article = @{};

    NSString *category = MoosTrimmed(article[@"category"]);
    if (category.length == 0) category = @"未分类";
    [_categoryPill setText:category
                     color:MoosKnowledgeCategoryColor(category)
                background:MoosKnowledgeCategoryBackground(category)];

    NSString *status = MoosString(article[@"status"]);
    [_statusPill setText:[MoosTheme articleStatusLabel:status]
                   color:[MoosTheme articleStatusColor:status]
              background:[MoosTheme articleStatusBackground:status]];

    NSString *title = MoosTrimmed(article[@"title"]);
    _titleLabel.text = title.length > 0 ? title : @"（无标题）";

    NSString *excerpt = MoosTrimmed(article[@"excerpt"]);
    if (excerpt.length == 0) {
        NSString *plain = [MoosMarkdown plainTextFromMarkdown:MoosString(article[@"body"])];
        plain = [plain stringByReplacingOccurrencesOfString:@"\n" withString:@" "];
        plain = [plain stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
        while ([plain rangeOfString:@"  "].location != NSNotFound) {
            plain = [plain stringByReplacingOccurrencesOfString:@"  " withString:@" "];
        }
        if (plain.length > 120) plain = [[plain substringToIndex:120] stringByAppendingString:@"…"];
        excerpt = plain;
    }
    _excerptLabel.text = excerpt;
    _excerptLabel.hidden = (excerpt.length == 0);

    long long views = (long long)MAX(0, MoosInteger(article[@"views"]));
    _viewsLabel.text = [NSString stringWithFormat:@"%@ 阅读", MoosFormatCompact(views)];
    long long helpful = (long long)MAX(0, MIN(100, MoosInteger(article[@"helpful"])));
    _helpfulLabel.text = [NSString stringWithFormat:@"%lld%% 有用", helpful];

    NSDate *updated = MoosDateFromISO(article[@"updated_at"]);
    if (updated == nil) updated = MoosDateFromISO(article[@"created_at"]);
    NSString *timeText = updated != nil ? MoosFormatRelative(updated) : @"";
    _timeLabel.text = timeText;
    _timeGroup.hidden = (timeText.length == 0);
}

@end

#pragma mark - KnowledgeViewController

@interface KnowledgeViewController () <UITableViewDelegate, UITableViewDataSource>

@property (nonatomic, strong) MoosTopBar *topBar;
@property (nonatomic, strong) MoosSearchField *searchField;
@property (nonatomic, strong) MoosFilterChips *categoryChips;
@property (nonatomic, strong) MoosFilterChips *statusChips;
@property (nonatomic, strong) UITableView *tableView;
@property (nonatomic, strong) UIRefreshControl *refreshControl;
@property (nonatomic, strong) UIView *loadingView;
@property (nonatomic, strong) UIActivityIndicatorView *loadingSpinner;
@property (nonatomic, strong, nullable) MoosEmptyStateView *emptyView;
@property (nonatomic, copy) NSString *emptyKey;
@property (nonatomic, copy) NSString *emptySignature;

@property (nonatomic, copy) NSArray<NSDictionary *> *articles;
@property (nonatomic, copy) NSString *searchText;
@property (nonatomic, copy) NSString *selectedCategory;
@property (nonatomic, copy) NSString *selectedStatus;
@property (nonatomic, copy) NSString *categoryChipSignature;
@property (nonatomic, copy) NSString *statusChipSignature;
@property (nonatomic, assign) BOOL bootstrapping;
@property (nonatomic, strong, nullable) NSError *loadError;

@end

@implementation KnowledgeViewController

#pragma mark Lifecycle

- (instancetype)init {
    self = [super init];
    if (self) {
        _articles = @[];
        _searchText = @"";
        _selectedCategory = kMoosKnowledgeAllCategory;
        _selectedStatus = kMoosKnowledgeAllStatus;
        _categoryChipSignature = @"";
        _statusChipSignature = @"";
        _emptyKey = @"";
        _emptySignature = @"";
        _bootstrapping = NO;
    }
    return self;
}

- (nullable instancetype)initWithCoder:(NSCoder *)coder {
    self = [super initWithCoder:coder];
    if (self) {
        [self resetState];
    }
    return self;
}

- (void)resetState {
    _articles = @[];
    _searchText = @"";
    _selectedCategory = kMoosKnowledgeAllCategory;
    _selectedStatus = kMoosKnowledgeAllStatus;
    _categoryChipSignature = @"";
    _statusChipSignature = @"";
    _emptyKey = @"";
    _emptySignature = @"";
    _bootstrapping = NO;
}

- (void)dealloc {
    [[NSNotificationCenter defaultCenter] removeObserver:self];
}

- (void)viewDidLoad {
    [super viewDidLoad];
    self.view.backgroundColor = MoosColor(kMoosPaper);

    [self buildTopBar];
    [self buildSearchAndChips];
    [self buildTable];
    [self buildLoadingView];
    [self activateLayout];

    [[NSNotificationCenter defaultCenter] addObserver:self
                                             selector:@selector(storeChanged:)
                                                 name:MOOS_STORE_CHANGED_NOTIFICATION
                                               object:nil];
    [self loadIfNeeded];
    [self reloadData];
}

- (void)viewWillAppear:(BOOL)animated {
    [super viewWillAppear:animated];
    [self loadIfNeeded];
    [self reloadData];
}

#pragma mark Build

- (void)buildTopBar {
    self.topBar = [[MoosTopBar alloc] initWithTitle:@"知识库"
                                            subtitle:@"团队共享的客服知识文档"
                                             large:YES];
    [self.view addSubview:self.topBar];
    UIButton *newButton = [self.topBar addTextActionWithTitle:@"新建"];
    newButton.accessibilityLabel = @"新建文章";
    [newButton addTarget:self action:@selector(newTapped) forControlEvents:UIControlEventTouchUpInside];
}

- (void)buildSearchAndChips {
    __weak typeof(self) weakSelf = self;

    self.searchField = [[MoosSearchField alloc] initWithPlaceholder:@"搜索标题、摘要、正文或分类"];
    self.searchField.onChange = ^(NSString *text) {
        KnowledgeViewController *strong = weakSelf;
        if (strong == nil) return;
        strong.searchText = text ?: @"";
        if (strong.searchText.length > 0 && ![strong.selectedCategory isEqualToString:kMoosKnowledgeAllCategory]) {
            strong.selectedCategory = kMoosKnowledgeAllCategory;
        }
        [strong reloadData];
    };
    [self.view addSubview:self.searchField];

    self.categoryChips = [[MoosFilterChips alloc] init];
    self.categoryChips.onChange = ^(NSString *value) {
        KnowledgeViewController *strong = weakSelf;
        if (strong == nil) return;
        NSString *category = value.length > 0 ? value : kMoosKnowledgeAllCategory;
        strong.selectedCategory = category;
        if (![category isEqualToString:kMoosKnowledgeAllCategory] && strong.searchText.length > 0) {
            strong.searchText = @"";
            [strong.searchField setTextSilently:@""];
        }
        [strong reloadData];
    };
    [self.view addSubview:self.categoryChips];

    self.statusChips = [[MoosFilterChips alloc] init];
    self.statusChips.onChange = ^(NSString *value) {
        KnowledgeViewController *strong = weakSelf;
        if (strong == nil) return;
        strong.selectedStatus = value.length > 0 ? value : kMoosKnowledgeAllStatus;
        [strong reloadData];
    };
    [self.view addSubview:self.statusChips];
}

- (void)buildTable {
    self.tableView = [[UITableView alloc] initWithFrame:CGRectZero style:UITableViewStylePlain];
    self.tableView.translatesAutoresizingMaskIntoConstraints = NO;
    self.tableView.backgroundColor = [UIColor clearColor];
    self.tableView.separatorStyle = UITableViewCellSeparatorStyleNone;
    self.tableView.rowHeight = UITableViewAutomaticDimension;
    self.tableView.estimatedRowHeight = 118.0;
    self.tableView.keyboardDismissMode = UIScrollViewKeyboardDismissModeOnDrag;
    self.tableView.showsVerticalScrollIndicator = NO;
    self.tableView.contentInsetAdjustmentBehavior = UIScrollViewContentInsetAdjustmentNever;
    if (@available(iOS 15.0, *)) {
        self.tableView.sectionHeaderTopPadding = 0.0;
    }
    self.tableView.contentInset = UIEdgeInsetsMake(4.0, 0.0, 24.0, 0.0);
    self.tableView.dataSource = self;
    self.tableView.delegate = self;
    [self.tableView registerClass:[MoosKnowledgeCell class] forCellReuseIdentifier:kMoosKnowledgeCellId];

    self.refreshControl = [[UIRefreshControl alloc] init];
    self.refreshControl.tintColor = MoosColor(kMoosForest);
    [self.refreshControl addTarget:self action:@selector(refresh:) forControlEvents:UIControlEventValueChanged];
    [self.tableView addSubview:self.refreshControl];
    [self.tableView sendSubviewToBack:self.refreshControl];

    [self.view addSubview:self.tableView];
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

    UILabel *label = [MoosUI labelWithText:@"正在加载知识库…" font:[MoosTheme auxFont] color:MoosColor(kMoosInk3)];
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

        [self.searchField.topAnchor constraintEqualToAnchor:self.topBar.bottomAnchor constant:4.0],
        [self.searchField.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor constant:kMoosMargin],
        [self.searchField.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor constant:-kMoosMargin],

        [self.categoryChips.topAnchor constraintEqualToAnchor:self.searchField.bottomAnchor constant:10.0],
        [self.categoryChips.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor],
        [self.categoryChips.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor],

        [self.statusChips.topAnchor constraintEqualToAnchor:self.categoryChips.bottomAnchor constant:8.0],
        [self.statusChips.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor],
        [self.statusChips.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor],

        [self.tableView.topAnchor constraintEqualToAnchor:self.statusChips.bottomAnchor constant:4.0],
        [self.tableView.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor],
        [self.tableView.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor],
        [self.tableView.bottomAnchor constraintEqualToAnchor:safe.bottomAnchor],

        [self.loadingView.topAnchor constraintEqualToAnchor:self.tableView.topAnchor],
        [self.loadingView.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor],
        [self.loadingView.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor],
        [self.loadingView.bottomAnchor constraintEqualToAnchor:safe.bottomAnchor],
    ]];
}

#pragma mark Data

- (void)loadIfNeeded {
    MoosStore *store = [MoosStore sharedStore];
    if (store.loaded || self.bootstrapping) return;
    self.bootstrapping = YES;
    self.loadError = nil;
    [self reloadData];

    __weak typeof(self) weakSelf = self;
    [store loadBootstrapWithCompletion:^(NSError * _Nullable error) {
        KnowledgeViewController *strong = weakSelf;
        if (strong == nil) return;
        strong.bootstrapping = NO;
        strong.loadError = error;
        if (!strong.isViewLoaded) return;
        [strong reloadData];
        if (error != nil) {
            [MoosToast showMessage:[MoosApi messageForError:error] style:MoosToastStyleError];
        }
    }];
}

- (void)refresh:(UIRefreshControl *)control {
    __weak typeof(self) weakSelf = self;
    [[MoosStore sharedStore] loadBootstrapWithCompletion:^(NSError * _Nullable error) {
        KnowledgeViewController *strong = weakSelf;
        if (strong == nil) return;
        [strong.refreshControl endRefreshing];
        strong.loadError = error;
        if (!strong.isViewLoaded) return;
        [strong reloadData];
        if (error != nil) {
            [MoosToast showMessage:[MoosApi messageForError:error] style:MoosToastStyleError];
        }
    }];
}

- (void)storeChanged:(NSNotification *)notification {
    if (!self.isViewLoaded) return;
    [self reloadData];
}

- (void)reloadData {
    if (!self.isViewLoaded) return;

    MoosStore *store = [MoosStore sharedStore];
    NSArray<NSDictionary *> *allArticles = [store filteredArticlesWithSearch:nil
                                                                     category:kMoosKnowledgeAllCategory
                                                                       status:kMoosKnowledgeAllStatus];
    NSArray<NSString *> *categories = [store articleCategories];

    if (![self.selectedCategory isEqualToString:kMoosKnowledgeAllCategory] &&
        ![categories containsObject:self.selectedCategory]) {
        self.selectedCategory = kMoosKnowledgeAllCategory;
    }
    BOOL validStatus = [self.selectedStatus isEqualToString:kMoosKnowledgeAllStatus] ||
                       [self.selectedStatus isEqualToString:kMoosKnowledgePublishedStatus] ||
                       [self.selectedStatus isEqualToString:kMoosKnowledgeDraftStatus];
    if (!validStatus) self.selectedStatus = kMoosKnowledgeAllStatus;

    NSArray<NSDictionary *> *articles = [store filteredArticlesWithSearch:self.searchText
                                                                  category:self.selectedCategory
                                                                    status:self.selectedStatus];
    self.articles = articles;

    NSInteger publishedCount = 0;
    for (NSDictionary *article in allArticles) {
        if ([MoosString(article[@"status"]) isEqualToString:kMoosKnowledgePublishedStatus]) publishedCount++;
    }
    NSInteger totalCount = (NSInteger)allArticles.count;
    NSInteger draftCount = totalCount - publishedCount;

    [self.topBar setTitle:@"知识库"
                 subtitle:[NSString stringWithFormat:@"共 %ld 篇文章 · %ld 篇已发布", (long)totalCount, (long)publishedCount]];

    // Category chips: 全部 + distinct categories with counts.
    NSMutableArray<NSDictionary *> *categoryItems = [NSMutableArray array];
    [categoryItems addObject:@{ @"value": kMoosKnowledgeAllCategory,
                                @"title": [NSString stringWithFormat:@"全部 %ld", (long)totalCount] }];
    for (NSString *category in categories) {
        if (category.length == 0 || [category isEqualToString:kMoosKnowledgeAllCategory]) continue;
        NSInteger count = 0;
        for (NSDictionary *article in allArticles) {
            if ([MoosString(article[@"category"]) isEqualToString:category]) count++;
        }
        [categoryItems addObject:@{ @"value": category,
                                    @"title": [NSString stringWithFormat:@"%@ %ld", category, (long)count] }];
    }
    NSString *categorySignature = [NSString stringWithFormat:@"%@|%@", self.selectedCategory, [categoryItems valueForKey:@"title"]];
    if (![self.categoryChipSignature isEqualToString:categorySignature]) {
        self.categoryChipSignature = categorySignature;
        [self.categoryChips setItems:categoryItems selectedValue:self.selectedCategory];
    }

    // Status chips: 全部 / 已发布 / 草稿.
    NSArray<NSDictionary *> *statusItems = @[
        @{ @"value": kMoosKnowledgeAllStatus, @"title": @"全部" },
        @{ @"value": kMoosKnowledgePublishedStatus,
           @"title": [NSString stringWithFormat:@"已发布 %ld", (long)publishedCount] },
        @{ @"value": kMoosKnowledgeDraftStatus,
           @"title": [NSString stringWithFormat:@"草稿 %ld", (long)draftCount] },
    ];
    NSString *statusSignature = [NSString stringWithFormat:@"%@|%@", self.selectedStatus, [statusItems valueForKey:@"title"]];
    if (![self.statusChipSignature isEqualToString:statusSignature]) {
        self.statusChipSignature = statusSignature;
        [self.statusChips setItems:statusItems selectedValue:self.selectedStatus];
    }

    [self.tableView reloadData];

    // Loading / empty / error overlays.
    BOOL loading = !store.loaded && (self.bootstrapping || store.loadingBootstrap);
    self.loadingView.hidden = !loading;
    self.tableView.hidden = loading;
    if (loading) {
        [self.loadingSpinner startAnimating];
    } else {
        [self.loadingSpinner stopAnimating];
    }

    NSString *emptyKey = @"";
    if (!loading && articles.count == 0) {
        if (!store.loaded) {
            if (self.loadError != nil) emptyKey = @"error";
        } else if (totalCount == 0) {
            emptyKey = @"empty";
        } else {
            emptyKey = @"filtered";
        }
    }

    if (emptyKey.length == 0) {
        [self clearEmptyState];
    } else {
        __weak typeof(self) weakSelf = self;
        NSString *activeSearchText = self.searchText;
        if ([emptyKey isEqualToString:@"error"]) {
            NSString *message = self.loadError != nil
                ? [MoosApi messageForError:self.loadError]
                : @"请检查网络连接后重试。";
            [self showEmptyStateWithKey:@"error"
                                  symbol:@"wifi.exclamationmark"
                                   title:@"知识库加载失败"
                                 message:message
                             actionTitle:@"重试"
                                  action:^{
                [weakSelf loadIfNeeded];
            }];
        } else if ([emptyKey isEqualToString:@"empty"]) {
            [self showEmptyStateWithKey:@"empty"
                                  symbol:@"doc.text"
                                   title:@"知识库还是空的"
                                 message:@"写下第一篇帮助文档，让团队随时查阅。"
                             actionTitle:@"新建文章"
                                  action:^{
                [weakSelf newTapped];
            }];
        } else {
            NSString *message = activeSearchText.length > 0
                ? [NSString stringWithFormat:@"没有找到与“%@”匹配的文章，试试其他关键词。", activeSearchText]
                : @"当前筛选条件下没有文章，试试其他分类或状态。";
            [self showEmptyStateWithKey:@"filtered"
                                  symbol:@"magnifyingglass"
                                   title:@"没有找到匹配的文章"
                                 message:message
                             actionTitle:@"清除筛选"
                                  action:^{
                [weakSelf clearFilters];
            }];
        }
    }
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
    [self.view insertSubview:view aboveSubview:self.tableView];
    [NSLayoutConstraint activateConstraints:@[
        [view.topAnchor constraintEqualToAnchor:self.tableView.topAnchor],
        [view.bottomAnchor constraintEqualToAnchor:self.tableView.bottomAnchor],
        [view.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor constant:kMoosMargin],
        [view.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor constant:-kMoosMargin],
    ]];
    self.emptyView = view;
    self.emptyKey = key;
    self.emptySignature = [NSString stringWithFormat:@"%@|%@|%@|%@", key, title, message ?: @"", actionTitle ?: @""];
}

#pragma mark Actions

- (void)newTapped {
    [self.searchField resignFirstResponder];
    ArticleEditViewController *editor = [[ArticleEditViewController alloc] initWithArticle:nil];
    if (self.navigationController != nil) {
        [self.navigationController pushViewController:editor animated:YES];
    }
}

- (void)clearFilters {
    self.searchText = @"";
    [self.searchField setTextSilently:@""];
    [self.searchField resignFirstResponder];
    self.selectedCategory = kMoosKnowledgeAllCategory;
    self.selectedStatus = kMoosKnowledgeAllStatus;
    [self reloadData];
}

- (void)openArticle:(NSDictionary *)article {
    NSString *articleId = MoosString(article[@"id"]);
    if (articleId.length == 0) return;
    [self.searchField resignFirstResponder];
    ArticleViewController *detail = [[ArticleViewController alloc] initWithArticleId:articleId];
    if (self.navigationController != nil) {
        [self.navigationController pushViewController:detail animated:YES];
    }
}

#pragma mark UITableViewDataSource

- (NSInteger)numberOfSectionsInTableView:(UITableView *)tableView {
    return 1;
}

- (NSInteger)tableView:(UITableView *)tableView numberOfRowsInSection:(NSInteger)section {
    return (NSInteger)self.articles.count;
}

- (UITableViewCell *)tableView:(UITableView *)tableView cellForRowAtIndexPath:(NSIndexPath *)indexPath {
    MoosKnowledgeCell *cell = [tableView dequeueReusableCellWithIdentifier:kMoosKnowledgeCellId forIndexPath:indexPath];
    if (indexPath.row >= 0 && indexPath.row < (NSInteger)self.articles.count) {
        [cell configureWithArticle:self.articles[(NSUInteger)indexPath.row]];
    }
    return cell;
}

#pragma mark UITableViewDelegate

- (void)tableView:(UITableView *)tableView didSelectRowAtIndexPath:(NSIndexPath *)indexPath {
    [tableView deselectRowAtIndexPath:indexPath animated:YES];
    if (indexPath.row < 0 || indexPath.row >= (NSInteger)self.articles.count) return;
    [self openArticle:self.articles[(NSUInteger)indexPath.row]];
}

@end
