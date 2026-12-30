//
//  ContactsViewController.m
//  MossDesk
//
//  Tab 2 root: contacts directory. Large title bar 「联系人」 with total
//  count subtitle + 「新建」 action, search field, tag filter chips and a
//  card list (avatar / name / company · email / tag pills / last active /
//  unread badge). Data comes from MoosStore (`filteredContactsWithSearch:tag:`)
//  and refreshes on MOOS_STORE_CHANGED_NOTIFICATION and pull-to-refresh.
//

#import "ContactsViewController.h"
#import "ContactDetailViewController.h"
#import "ContactEditViewController.h"
#import "MoosApi.h"
#import "MoosCommon.h"
#import "MoosStore.h"
#import "MoosTheme.h"
#import "MoosUI.h"

static NSString * const kMoosContactsCellId = @"MoosContactsCell";
static NSString * const kMoosContactsAllTag = @"全部";

#pragma mark - Shared helpers (file-local)

/// Tag colour family mirroring the web contacts page: VIP / enterprise tags are
/// gold, new / visitor tags coral, refund / complaint / follow-up tags red and
/// everything else forest green on a soft tint.
static NSInteger MoosContactsTagKind(NSString *tag) {
    NSString *text = [MoosString(tag) lowercaseString];
    if (text.length == 0) return 0;
    if ([text containsString:@"高价值"] || [text containsString:@"vip"] || [text containsString:@"企业"]) return 1;
    if ([text containsString:@"新客"] || [text containsString:@"访客"] || [text containsString:@"潜在"]) return 2;
    if ([text containsString:@"退款"] || [text containsString:@"投诉"] || [text containsString:@"售后"] || [text containsString:@"关注"]) return 3;
    return 0;
}

static UIColor *MoosContactsTagTextColor(NSString *tag) {
    switch (MoosContactsTagKind(tag)) {
        case 1: return MoosColor(kMoosGold);
        case 2: return MoosColor(kMoosCoral);
        case 3: return MoosColor(kMoosRed);
        default: return MoosColor(kMoosForest);
    }
}

static UIColor *MoosContactsTagFillColor(NSString *tag) {
    switch (MoosContactsTagKind(tag)) {
        case 1: return MoosColor(kMoosGoldSoft);
        case 2: return MoosColor(kMoosCoralSoft);
        case 3: return MoosColor(kMoosRedSoft);
        default: return MoosColor(kMoosForestSoft);
    }
}

#pragma mark - Tag flow view

/// Lightweight wrapping row of tag pills. Implemented without Auto Layout for
/// the pills (frames + intrinsic height) so it can live inside auto-sizing
/// table cells and stack views.
@interface MoosContactsTagFlowView : UIView
@property (nonatomic, assign) CGFloat fallbackInset;
- (void)setTags:(NSArray<NSString *> *)tags maximum:(NSUInteger)maximum;
@end

@implementation MoosContactsTagFlowView {
    NSMutableArray<MoosPillLabel *> *_pills;
    NSMutableArray<NSValue *> *_pillSizes;
    CGFloat _laidOutWidth;
    CGFloat _laidOutHeight;
}

- (instancetype)initWithFrame:(CGRect)frame {
    self = [super initWithFrame:frame];
    if (self) {
        self.translatesAutoresizingMaskIntoConstraints = NO;
        self.backgroundColor = [UIColor clearColor];
        self.userInteractionEnabled = NO;
        _pills = [NSMutableArray array];
        _pillSizes = [NSMutableArray array];
        _fallbackInset = 64.0;
        _laidOutWidth = -1.0;
        _laidOutHeight = -1.0;
    }
    return self;
}

- (void)addPill:(MoosPillLabel *)pill {
    CGSize fitted = [pill sizeThatFits:CGSizeMake(CGFLOAT_MAX, 22.0)];
    CGSize size = CGSizeMake(ceil(fitted.width), MAX(ceil(fitted.height), 22.0));
    [self addSubview:pill];
    [_pills addObject:pill];
    [_pillSizes addObject:[NSValue valueWithCGSize:size]];
}

- (void)setTags:(NSArray<NSString *> *)tags maximum:(NSUInteger)maximum {
    for (UIView *view in _pills) {
        [view removeFromSuperview];
    }
    [_pills removeAllObjects];
    [_pillSizes removeAllObjects];

    NSMutableArray<NSString *> *clean = [NSMutableArray array];
    for (id item in MoosArray(tags)) {
        if (![item isKindOfClass:[NSString class]]) continue;
        NSString *tag = MoosTrimmed(item);
        if (tag.length > 0) [clean addObject:tag];
    }
    NSUInteger total = clean.count;
    NSUInteger shown = (maximum == 0) ? total : MIN(total, maximum);
    for (NSUInteger i = 0; i < shown; i++) {
        NSString *tag = clean[i];
        MoosPillLabel *pill = [[MoosPillLabel alloc] initWithText:tag
                                                            color:MoosContactsTagTextColor(tag)
                                                       background:MoosContactsTagFillColor(tag)];
        [self addPill:pill];
    }
    if (maximum > 0 && total > maximum) {
        NSString *more = [NSString stringWithFormat:@"+%lu", (unsigned long)(total - maximum)];
        MoosPillLabel *pill = [[MoosPillLabel alloc] initWithText:more
                                                            color:MoosColor(kMoosInk3)
                                                       background:MoosColor(kMoosOat)];
        [self addPill:pill];
    }

    self.hidden = (_pills.count == 0);
    _laidOutWidth = -1.0;
    _laidOutHeight = -1.0;
    [self setNeedsLayout];
    [self invalidateIntrinsicContentSize];
}

- (CGFloat)arrangePillsForWidth:(CGFloat)width apply:(BOOL)apply {
    CGFloat usable = MAX(width, 40.0);
    CGFloat x = 0.0;
    CGFloat y = 0.0;
    CGFloat height = 0.0;
    for (NSUInteger i = 0; i < _pills.count; i++) {
        CGSize size = [_pillSizes[i] CGSizeValue];
        if (x > 0.5 && x + size.width > usable + 0.5) {
            x = 0.0;
            y += size.height + 6.0;
        }
        if (apply) {
            _pills[i].frame = CGRectMake(x, y, size.width, size.height);
        }
        x += size.width + 6.0;
        height = y + size.height;
    }
    return height;
}

- (CGSize)intrinsicContentSize {
    if (_pills.count == 0) {
        return CGSizeMake(UIViewNoIntrinsicMetric, 0.0);
    }
    CGFloat width = self.bounds.size.width;
    if (width <= 1.0) {
        width = MAX(UIScreen.mainScreen.bounds.size.width - self.fallbackInset, 80.0);
    }
    CGFloat height = [self arrangePillsForWidth:width apply:NO];
    return CGSizeMake(UIViewNoIntrinsicMetric, height);
}

- (void)layoutSubviews {
    [super layoutSubviews];
    CGFloat width = self.bounds.size.width;
    if (width <= 1.0) return;
    if (_pills.count == 0) return;
    if (fabs(width - _laidOutWidth) < 0.5) return;
    _laidOutWidth = width;
    CGFloat height = [self arrangePillsForWidth:width apply:YES];
    if (fabs(height - _laidOutHeight) > 0.5) {
        _laidOutHeight = height;
        [self invalidateIntrinsicContentSize];
    }
}

@end

#pragma mark - Contact list cell

@interface MoosContactsCell : UITableViewCell
- (void)configureWithContact:(NSDictionary *)contact unread:(NSInteger)unread;
@end

@implementation MoosContactsCell {
    MoosAvatarView *_avatar;
    UILabel *_nameLabel;
    UILabel *_secondaryLabel;
    UILabel *_timeLabel;
    MoosBadgeView *_badge;
    MoosContactsTagFlowView *_tagFlow;
}

- (instancetype)initWithStyle:(UITableViewCellStyle)style reuseIdentifier:(NSString *)reuseIdentifier {
    self = [super initWithStyle:style reuseIdentifier:reuseIdentifier];
    if (self) {
        self.backgroundColor = [UIColor clearColor];
        self.contentView.backgroundColor = [UIColor clearColor];
        self.selectionStyle = UITableViewCellSelectionStyleNone;

        MoosCardView *card = [[MoosCardView alloc] initWithFrame:CGRectZero];
        [self.contentView addSubview:card];

        _avatar = [[MoosAvatarView alloc] initWithName:nil colorHex:nil diameter:46.0];
        [_avatar.widthAnchor constraintEqualToConstant:46.0].active = YES;
        [_avatar.heightAnchor constraintEqualToConstant:46.0].active = YES;
        [_avatar setContentHuggingPriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];
        [_avatar setContentCompressionResistancePriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];

        _nameLabel = [MoosUI labelWithText:nil font:[MoosTheme listPrimaryFont] color:MoosColor(kMoosInk)];
        _secondaryLabel = [MoosUI labelWithText:nil font:[MoosTheme listSecondaryFont] color:MoosColor(kMoosInk3)];
        _secondaryLabel.lineBreakMode = NSLineBreakByTruncatingTail;

        UIStackView *textStack = [[UIStackView alloc] initWithArrangedSubviews:@[_nameLabel, _secondaryLabel]];
        textStack.axis = UILayoutConstraintAxisVertical;
        textStack.alignment = UIStackViewAlignmentFill;
        textStack.spacing = 3.0;
        textStack.translatesAutoresizingMaskIntoConstraints = NO;
        [textStack setContentHuggingPriority:(UILayoutPriority)250 forAxis:UILayoutConstraintAxisHorizontal];
        [textStack setContentCompressionResistancePriority:(UILayoutPriority)250 forAxis:UILayoutConstraintAxisHorizontal];

        _timeLabel = [MoosUI labelWithText:nil font:[MoosTheme smallFont] color:MoosColor(kMoosInk3)];
        _timeLabel.textAlignment = NSTextAlignmentRight;
        [_timeLabel setContentHuggingPriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];
        [_timeLabel setContentCompressionResistancePriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];

        _badge = [[MoosBadgeView alloc] initWithFrame:CGRectZero];

        UIStackView *trailingStack = [[UIStackView alloc] initWithArrangedSubviews:@[_timeLabel, _badge]];
        trailingStack.axis = UILayoutConstraintAxisVertical;
        trailingStack.alignment = UIStackViewAlignmentTrailing;
        trailingStack.spacing = 6.0;
        trailingStack.translatesAutoresizingMaskIntoConstraints = NO;
        [trailingStack setContentHuggingPriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];
        [trailingStack setContentCompressionResistancePriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];

        UIImageView *chevron = [[UIImageView alloc] initWithImage:MoosSymbol(@"chevron.right", 13.0, UIImageSymbolWeightMedium)];
        chevron.translatesAutoresizingMaskIntoConstraints = NO;
        chevron.tintColor = MoosColor(kMoosInk4);
        chevron.contentMode = UIViewContentModeCenter;
        [chevron.widthAnchor constraintEqualToConstant:12.0].active = YES;
        [chevron setContentHuggingPriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];
        [chevron setContentCompressionResistancePriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];

        UIStackView *topRow = [[UIStackView alloc] initWithArrangedSubviews:@[_avatar, textStack, trailingStack, chevron]];
        topRow.axis = UILayoutConstraintAxisHorizontal;
        topRow.alignment = UIStackViewAlignmentCenter;
        topRow.spacing = 12.0;
        topRow.translatesAutoresizingMaskIntoConstraints = NO;

        _tagFlow = [[MoosContactsTagFlowView alloc] initWithFrame:CGRectZero];
        _tagFlow.fallbackInset = 60.0;

        UIStackView *content = [[UIStackView alloc] initWithArrangedSubviews:@[topRow, _tagFlow]];
        content.axis = UILayoutConstraintAxisVertical;
        content.alignment = UIStackViewAlignmentFill;
        content.spacing = 10.0;
        content.translatesAutoresizingMaskIntoConstraints = NO;
        [card addSubview:content];

        [NSLayoutConstraint activateConstraints:@[
            [card.leadingAnchor constraintEqualToAnchor:self.contentView.leadingAnchor constant:16.0],
            [card.trailingAnchor constraintEqualToAnchor:self.contentView.trailingAnchor constant:-16.0],
            [card.topAnchor constraintEqualToAnchor:self.contentView.topAnchor constant:6.0],
            [card.bottomAnchor constraintEqualToAnchor:self.contentView.bottomAnchor constant:-6.0],
            [content.leadingAnchor constraintEqualToAnchor:card.leadingAnchor constant:14.0],
            [content.trailingAnchor constraintEqualToAnchor:card.trailingAnchor constant:-14.0],
            [content.topAnchor constraintEqualToAnchor:card.topAnchor constant:14.0],
            [content.bottomAnchor constraintEqualToAnchor:card.bottomAnchor constant:-14.0],
        ]];
    }
    return self;
}

- (void)configureWithContact:(NSDictionary *)contact unread:(NSInteger)unread {
    NSString *name = MoosStringOr(contact[@"name"], @"网站访客");
    [_avatar configureWithName:name colorHex:MoosString(contact[@"avatar_color"])];
    _nameLabel.text = name;

    NSString *company = MoosTrimmed(contact[@"company"]);
    NSString *email = MoosTrimmed(contact[@"email"]);
    NSString *location = MoosTrimmed(contact[@"location"]);
    NSString *secondary = @"个人客户";
    if (company.length > 0 && email.length > 0) {
        secondary = [NSString stringWithFormat:@"%@ · %@", company, email];
    } else if (company.length > 0) {
        secondary = company;
    } else if (email.length > 0) {
        secondary = email;
    } else if (location.length > 0) {
        secondary = location;
    }
    _secondaryLabel.text = secondary;

    NSDate *seen = MoosDateFromISO(contact[@"last_seen_at"]);
    _timeLabel.text = seen != nil ? MoosFormatRelative(seen) : @"";
    _timeLabel.hidden = (seen == nil);
    _badge.count = MAX(unread, 0);

    [_tagFlow setTags:MoosArray(contact[@"tags"]) maximum:4];
}

@end

#pragma mark - ContactsViewController

@interface ContactsViewController () <UITableViewDataSource, UITableViewDelegate>

@property (nonatomic, strong) MoosTopBar *topBar;
@property (nonatomic, strong) MoosSearchField *searchField;
@property (nonatomic, strong) MoosFilterChips *chips;
@property (nonatomic, strong) UITableView *tableView;
@property (nonatomic, strong) UIRefreshControl *refreshControl;

@property (nonatomic, copy) NSArray<NSDictionary *> *contacts;
@property (nonatomic, copy) NSDictionary<NSString *, NSNumber *> *unreadByContact;
@property (nonatomic, copy) NSString *selectedTag;
@property (nonatomic, strong, nullable) NSError *loadError;
@property (nonatomic, assign) BOOL bootstrapping;

@end

@implementation ContactsViewController

- (instancetype)init {
    self = [super init];
    if (self) {
        _contacts = @[];
        _unreadByContact = @{};
        _selectedTag = kMoosContactsAllTag;
    }
    return self;
}

- (void)viewDidLoad {
    [super viewDidLoad];
    self.view.backgroundColor = MoosColor(kMoosPaper);

    [self buildTopBar];
    [self buildSearchAndChips];
    [self buildTable];
    [self activateLayout];

    NSNotificationCenter *center = [NSNotificationCenter defaultCenter];
    [center addObserver:self
               selector:@selector(storeChanged:)
                   name:MOOS_STORE_CHANGED_NOTIFICATION
                 object:nil];
    [center addObserver:self
               selector:@selector(storeChanged:)
                   name:MoosStoreConversationChangedNotification
                 object:nil];

    [self reloadData];
}

- (void)dealloc {
    [[NSNotificationCenter defaultCenter] removeObserver:self];
}

- (void)viewWillAppear:(BOOL)animated {
    [super viewWillAppear:animated];
    [self loadContactsIfNeeded];
    [self reloadData];
}

#pragma mark Build

- (void)buildTopBar {
    self.topBar = [[MoosTopBar alloc] initWithTitle:@"联系人" subtitle:@"共 0 位联系人" large:YES];
    [self.view addSubview:self.topBar];
    UIButton *newButton = [self.topBar addTextActionWithTitle:@"新建"];
    newButton.accessibilityLabel = @"新建联系人";
    [newButton addTarget:self action:@selector(newTapped) forControlEvents:UIControlEventTouchUpInside];
}

- (void)buildSearchAndChips {
    self.searchField = [[MoosSearchField alloc] initWithPlaceholder:@"搜索姓名、邮箱、公司或地区"];
    __weak typeof(self) weakSelf = self;
    self.searchField.onChange = ^(NSString *text) {
        (void)text;
        [weakSelf reloadData];
    };
    self.searchField.onSubmit = ^(NSString *text) {
        (void)text;
        [weakSelf.searchField resignFirstResponder];
        [weakSelf reloadData];
    };
    [self.view addSubview:self.searchField];

    self.chips = [[MoosFilterChips alloc] initWithItems:@[@{ @"value": kMoosContactsAllTag, @"title": @"全部" }]
                                          selectedValue:kMoosContactsAllTag];
    self.chips.onChange = ^(NSString *value) {
        ContactsViewController *strong = weakSelf;
        if (strong == nil) return;
        strong.selectedTag = value.length > 0 ? value : kMoosContactsAllTag;
        [strong reloadData];
    };
    [self.view addSubview:self.chips];
}

- (void)buildTable {
    self.tableView = [[UITableView alloc] initWithFrame:CGRectZero style:UITableViewStylePlain];
    self.tableView.translatesAutoresizingMaskIntoConstraints = NO;
    self.tableView.backgroundColor = [UIColor clearColor];
    self.tableView.separatorStyle = UITableViewCellSeparatorStyleNone;
    self.tableView.delegate = self;
    self.tableView.dataSource = self;
    self.tableView.rowHeight = UITableViewAutomaticDimension;
    self.tableView.estimatedRowHeight = 96.0;
    self.tableView.contentInsetAdjustmentBehavior = UIScrollViewContentInsetAdjustmentNever;
    self.tableView.sectionHeaderTopPadding = 0.0;
    self.tableView.keyboardDismissMode = UIScrollViewKeyboardDismissModeOnDrag;
    self.tableView.showsVerticalScrollIndicator = NO;
    self.tableView.contentInset = UIEdgeInsetsMake(4.0, 0.0, 24.0, 0.0);
    [self.tableView registerClass:[MoosContactsCell class] forCellReuseIdentifier:kMoosContactsCellId];

    self.refreshControl = [[UIRefreshControl alloc] init];
    [self.refreshControl addTarget:self action:@selector(refreshPulled) forControlEvents:UIControlEventValueChanged];
    [self.tableView addSubview:self.refreshControl];
    [self.view addSubview:self.tableView];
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

        [self.chips.topAnchor constraintEqualToAnchor:self.searchField.bottomAnchor constant:10.0],
        [self.chips.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor],
        [self.chips.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor],

        [self.tableView.topAnchor constraintEqualToAnchor:self.chips.bottomAnchor constant:2.0],
        [self.tableView.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor],
        [self.tableView.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor],
        [self.tableView.bottomAnchor constraintEqualToAnchor:safe.bottomAnchor],
    ]];
}

#pragma mark Data

- (void)loadContactsIfNeeded {
    MoosStore *store = [MoosStore sharedStore];
    if (store.loaded || self.bootstrapping) return;
    self.bootstrapping = YES;
    self.loadError = nil;
    __weak typeof(self) weakSelf = self;
    [store loadBootstrapWithCompletion:^(NSError * _Nullable error) {
        ContactsViewController *strong = weakSelf;
        if (strong == nil) return;
        strong.bootstrapping = NO;
        strong.loadError = error;
        if (strong.isViewLoaded) [strong reloadData];
    }];
}

- (void)refreshPulled {
    __weak typeof(self) weakSelf = self;
    [[MoosStore sharedStore] loadBootstrapWithCompletion:^(NSError * _Nullable error) {
        ContactsViewController *strong = weakSelf;
        if (strong == nil) return;
        [strong.refreshControl endRefreshing];
        strong.loadError = error;
        if (strong.isViewLoaded) [strong reloadData];
        if (error != nil) {
            [MoosToast showMessage:[MoosApi messageForError:error] style:MoosToastStyleError];
        }
    }];
}

- (void)storeChanged:(NSNotification *)notification {
    if (!self.isViewLoaded) return;
    if (![NSThread isMainThread]) {
        __weak typeof(self) weakSelf = self;
        dispatch_async(dispatch_get_main_queue(), ^{
            [weakSelf reloadData];
        });
        return;
    }
    [self reloadData];
}

- (void)reloadData {
    if (!self.isViewLoaded) return;
    MoosStore *store = [MoosStore sharedStore];
    NSArray<NSDictionary *> *all = store.contacts;

    // Tag counts derived from every contact so the chip row stays stable.
    NSMutableDictionary<NSString *, NSNumber *> *tagCounts = [NSMutableDictionary dictionary];
    for (NSDictionary *contact in all) {
        for (id raw in MoosArray(contact[@"tags"])) {
            NSString *tag = MoosTrimmed(raw);
            if (tag.length == 0) continue;
            tagCounts[tag] = @([tagCounts[tag] integerValue] + 1);
        }
    }
    NSMutableArray<NSString *> *orderedTags = [NSMutableArray array];
    for (NSString *common in [MoosTheme commonTags]) {
        if (tagCounts[common] != nil && ![orderedTags containsObject:common]) {
            [orderedTags addObject:common];
        }
    }
    NSArray<NSString *> *rest = [tagCounts.allKeys sortedArrayUsingComparator:^NSComparisonResult(NSString *a, NSString *b) {
        NSInteger ca = [tagCounts[a] integerValue];
        NSInteger cb = [tagCounts[b] integerValue];
        if (ca != cb) return ca > cb ? NSOrderedAscending : NSOrderedDescending;
        return [a compare:b];
    }];
    for (NSString *tag in rest) {
        if (![orderedTags containsObject:tag]) [orderedTags addObject:tag];
    }

    if (![self.selectedTag isEqualToString:kMoosContactsAllTag] && tagCounts[self.selectedTag] == nil) {
        self.selectedTag = kMoosContactsAllTag;
    }

    NSMutableArray<NSDictionary *> *items = [NSMutableArray array];
    [items addObject:@{ @"value": kMoosContactsAllTag,
                        @"title": [NSString stringWithFormat:@"全部 %lu", (unsigned long)all.count] }];
    for (NSString *tag in orderedTags) {
        NSInteger count = [tagCounts[tag] integerValue];
        [items addObject:@{ @"value": tag,
                            @"title": [NSString stringWithFormat:@"%@ %ld", tag, (long)count] }];
    }
    if (![self.chips.items isEqualToArray:items] || ![self.chips.selectedValue isEqualToString:self.selectedTag]) {
        [self.chips setItems:items selectedValue:self.selectedTag];
    }

    NSString *search = MoosTrimmed(self.searchField.text);
    NSArray<NSDictionary *> *filtered = [store filteredContactsWithSearch:search tag:self.selectedTag];
    self.contacts = filtered;

    // Unread bubble = sum of unread counters across the contact's conversations.
    NSMutableDictionary<NSString *, NSNumber *> *unread = [NSMutableDictionary dictionary];
    for (NSDictionary *conversation in store.conversations) {
        NSString *cid = MoosString(conversation[@"contact_id"]);
        if (cid.length == 0) cid = MoosString(MoosDict(conversation[@"contact"])[@"id"]);
        if (cid.length == 0) continue;
        NSInteger count = MAX(MoosInteger(conversation[@"unread"]), 0);
        if (count <= 0) continue;
        unread[cid] = @([unread[cid] integerValue] + count);
    }
    self.unreadByContact = unread;

    NSString *subtitle;
    BOOL filtering = search.length > 0 || ![self.selectedTag isEqualToString:kMoosContactsAllTag];
    if (filtering) {
        subtitle = [NSString stringWithFormat:@"共 %lu 位联系人 · 当前 %lu 位",
                    (unsigned long)all.count, (unsigned long)filtered.count];
    } else {
        subtitle = [NSString stringWithFormat:@"共 %lu 位联系人", (unsigned long)all.count];
    }
    [self.topBar setTitle:@"联系人" subtitle:subtitle];

    [self updateBackground];
    [self.tableView reloadData];
}

- (void)clearFilters {
    [self.searchField setTextSilently:@""];
    [self.searchField resignFirstResponder];
    self.selectedTag = kMoosContactsAllTag;
    [self reloadData];
}

#pragma mark Background states

- (UIView *)hostingBackgroundView:(UIView *)content {
    UIView *container = [[UIView alloc] initWithFrame:CGRectZero];
    container.backgroundColor = [UIColor clearColor];
    container.translatesAutoresizingMaskIntoConstraints = YES;
    container.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
    [container addSubview:content];
    content.translatesAutoresizingMaskIntoConstraints = NO;
    [NSLayoutConstraint activateConstraints:@[
        [content.leadingAnchor constraintEqualToAnchor:container.leadingAnchor],
        [content.trailingAnchor constraintEqualToAnchor:container.trailingAnchor],
        [content.topAnchor constraintEqualToAnchor:container.topAnchor constant:12.0],
        [content.bottomAnchor constraintEqualToAnchor:container.bottomAnchor constant:-12.0],
    ]];
    return container;
}

- (UIView *)loadingBackgroundView {
    UIView *container = [[UIView alloc] initWithFrame:CGRectZero];
    container.backgroundColor = [UIColor clearColor];
    container.translatesAutoresizingMaskIntoConstraints = YES;
    container.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;

    UIActivityIndicatorView *spinner = [[UIActivityIndicatorView alloc] initWithActivityIndicatorStyle:UIActivityIndicatorViewStyleMedium];
    spinner.translatesAutoresizingMaskIntoConstraints = NO;
    spinner.color = MoosColor(kMoosInk3);
    [spinner startAnimating];

    UILabel *label = [MoosUI labelWithText:@"正在加载联系人…" font:[MoosTheme auxFont] color:MoosColor(kMoosInk3)];
    label.textAlignment = NSTextAlignmentCenter;

    UIStackView *stack = [[UIStackView alloc] initWithArrangedSubviews:@[spinner, label]];
    stack.axis = UILayoutConstraintAxisVertical;
    stack.alignment = UIStackViewAlignmentCenter;
    stack.spacing = 10.0;
    stack.translatesAutoresizingMaskIntoConstraints = NO;
    [container addSubview:stack];
    [NSLayoutConstraint activateConstraints:@[
        [stack.centerXAnchor constraintEqualToAnchor:container.centerXAnchor],
        [stack.centerYAnchor constraintEqualToAnchor:container.centerYAnchor constant:-20.0],
    ]];
    return container;
}

- (UIView *)emptyBackgroundView {
    MoosEmptyStateView *state = [[MoosEmptyStateView alloc] initWithSymbol:@"person.2"
                                                                     title:@"还没有联系人"
                                                                   message:@"新建第一位联系人，或等待网站访客发起会话后自动建档。"
                                                               actionTitle:@"新建联系人"];
    __weak typeof(self) weakSelf = self;
    state.onAction = ^{
        [weakSelf newTapped];
    };
    return [self hostingBackgroundView:state];
}

- (UIView *)noMatchBackgroundView {
    MoosEmptyStateView *state = [[MoosEmptyStateView alloc] initWithSymbol:@"magnifyingglass"
                                                                     title:@"没有找到匹配的联系人"
                                                                   message:@"换个关键词，或清除筛选条件后再试。"
                                                               actionTitle:@"清除筛选"];
    __weak typeof(self) weakSelf = self;
    state.onAction = ^{
        [weakSelf clearFilters];
    };
    return [self hostingBackgroundView:state];
}

- (UIView *)errorBackgroundView {
    NSString *message = self.loadError != nil ? [MoosApi messageForError:self.loadError] : @"请稍后重试";
    MoosEmptyStateView *state = [[MoosEmptyStateView alloc] initWithSymbol:@"exclamationmark.triangle"
                                                                     title:@"加载失败"
                                                                   message:message
                                                               actionTitle:@"重试"];
    __weak typeof(self) weakSelf = self;
    state.onAction = ^{
        [weakSelf retryLoad];
    };
    return [self hostingBackgroundView:state];
}

- (void)retryLoad {
    self.loadError = nil;
    self.bootstrapping = NO;
    [self loadContactsIfNeeded];
    [self reloadData];
}

- (void)updateBackground {
    MoosStore *store = [MoosStore sharedStore];
    UIView *background = nil;
    if (self.contacts.count > 0) {
        background = nil;
    } else if (store.contacts.count == 0) {
        if (self.loadError != nil) {
            background = [self errorBackgroundView];
        } else if (self.bootstrapping || !store.loaded) {
            background = [self loadingBackgroundView];
        } else {
            background = [self emptyBackgroundView];
        }
    } else {
        background = [self noMatchBackgroundView];
    }
    self.tableView.backgroundView = background;
}

#pragma mark Actions

- (void)newTapped {
    [self.view endEditing:YES];
    ContactEditViewController *edit = [[ContactEditViewController alloc] initWithContact:nil];
    [self.navigationController pushViewController:edit animated:YES];
}

#pragma mark UITableViewDataSource

- (NSInteger)tableView:(UITableView *)tableView numberOfRowsInSection:(NSInteger)section {
    return (NSInteger)self.contacts.count;
}

- (UITableViewCell *)tableView:(UITableView *)tableView cellForRowAtIndexPath:(NSIndexPath *)indexPath {
    MoosContactsCell *cell = (MoosContactsCell *)[tableView dequeueReusableCellWithIdentifier:kMoosContactsCellId forIndexPath:indexPath];
    if (indexPath.row < (NSInteger)self.contacts.count) {
        NSDictionary *contact = self.contacts[(NSUInteger)indexPath.row];
        NSString *cid = MoosString(contact[@"id"]);
        NSInteger unread = cid.length > 0 ? [self.unreadByContact[cid] integerValue] : 0;
        [cell configureWithContact:contact unread:unread];
    }
    return cell;
}

#pragma mark UITableViewDelegate

- (void)tableView:(UITableView *)tableView didSelectRowAtIndexPath:(NSIndexPath *)indexPath {
    [tableView deselectRowAtIndexPath:indexPath animated:YES];
    if (indexPath.row >= (NSInteger)self.contacts.count) return;
    NSDictionary *contact = self.contacts[(NSUInteger)indexPath.row];
    NSString *cid = MoosString(contact[@"id"]);
    if (cid.length == 0) return;
    ContactDetailViewController *detail = [[ContactDetailViewController alloc] initWithContactId:cid];
    [self.navigationController pushViewController:detail animated:YES];
}

@end
