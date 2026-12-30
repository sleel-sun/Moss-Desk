//
//  InboxViewController.m
//  MossDesk
//
//  「会话」Inbox (see InboxViewController.h). Programmatic UIKit, zero WebView.
//

#import "InboxViewController.h"
#import "MoosCommon.h"
#import "MoosTheme.h"
#import "MoosUI.h"
#import "MoosStore.h"
#import "MoosApi.h"
#import "ConversationViewController.h"

#pragma mark - Preview helpers (mirror src/pages/Inbox.jsx previewText)

static BOOL MoosInboxIsImageAttachment(NSDictionary *attachment) {
    NSString *kind = [MoosString(attachment[@"kind"]) lowercaseString];
    if ([kind isEqualToString:@"image"]) return YES;
    NSString *mime = [MoosString(attachment[@"mime"]) lowercaseString];
    if ([mime hasPrefix:@"image/"]) return YES;
    return NO;
}

static NSString *MoosInboxPreviewText(NSDictionary *conversation, NSString *currentMemberId) {
    id lastValue = conversation[@"lastMessage"];
    if (![lastValue isKindOfClass:[NSDictionary class]] || ((NSDictionary *)lastValue).count == 0) {
        return @"还没有消息";
    }
    NSDictionary *last = (NSDictionary *)lastValue;
    NSDictionary *meta = MoosDict(last[@"meta"]);
    NSString *body = MoosString(last[@"body"]);
    if (body.length > 0) {
        body = [body stringByReplacingOccurrencesOfString:@"\\s+"
                                               withString:@" "
                                                  options:NSRegularExpressionSearch
                                                    range:NSMakeRange(0, body.length)];
        body = MoosTrimmed(body);
    }
    if (body.length == 0) {
        NSMutableArray<NSDictionary *> *attachments = [NSMutableArray array];
        for (id item in MoosArray(meta[@"attachments"])) {
            if ([item isKindOfClass:[NSDictionary class]]) [attachments addObject:(NSDictionary *)item];
        }
        if (attachments.count > 0) {
            NSInteger imageCount = 0;
            for (NSDictionary *attachment in attachments) {
                if (MoosInboxIsImageAttachment(attachment)) imageCount += 1;
            }
            if (imageCount == (NSInteger)attachments.count) {
                body = attachments.count > 1
                    ? [NSString stringWithFormat:@"[图片] ×%lu", (unsigned long)attachments.count]
                    : @"[图片]";
            } else if (attachments.count == 1) {
                NSString *name = MoosString(attachments.firstObject[@"name"]);
                body = name.length > 0 ? [NSString stringWithFormat:@"[附件] %@", name] : @"[附件]";
            } else {
                body = [NSString stringWithFormat:@"[附件] ×%lu", (unsigned long)attachments.count];
            }
        } else {
            id legacyImage = meta[@"image"];
            if (legacyImage != nil && legacyImage != [NSNull null]) {
                body = @"发送了一张图片";
            }
        }
    }
    NSString *type = MoosString(last[@"author_type"]);
    if ([type isEqualToString:@"note"]) {
        return [NSString stringWithFormat:@"备注：%@", body];
    }
    if ([type isEqualToString:@"agent"]) {
        NSString *authorId = MoosString(last[@"author_id"]);
        if ([authorId isEqualToString:@"bot"]) return body;
        if (authorId.length > 0 && [authorId isEqualToString:currentMemberId]) {
            return [NSString stringWithFormat:@"你：%@", body];
        }
        NSString *authorName = MoosString(last[@"author_name"]);
        return [NSString stringWithFormat:@"%@：%@", authorName.length > 0 ? authorName : @"客服", body];
    }
    return body;
}

#pragma mark - Conversation cell

@interface MoosConversationCell : UITableViewCell
@property (nonatomic, strong) UIView *card;
@property (nonatomic, strong) MoosAvatarView *avatar;
@property (nonatomic, strong) UILabel *nameLabel;
@property (nonatomic, strong) UIImageView *starView;
@property (nonatomic, strong) UILabel *timeLabel;
@property (nonatomic, strong) UILabel *subjectLabel;
@property (nonatomic, strong) UILabel *previewLabel;
@property (nonatomic, strong) MoosPillLabel *statusPill;
@property (nonatomic, strong) MoosPillLabel *priorityPill;
@property (nonatomic, strong) UILabel *siteLabel;
@property (nonatomic, strong) UIImageView *channelView;
@property (nonatomic, strong) MoosBadgeView *badge;
@end

@implementation MoosConversationCell

- (instancetype)initWithStyle:(UITableViewCellStyle)style reuseIdentifier:(nullable NSString *)reuseIdentifier {
    self = [super initWithStyle:style reuseIdentifier:reuseIdentifier];
    if (self) {
        self.backgroundColor = [UIColor clearColor];
        self.contentView.backgroundColor = [UIColor clearColor];
        self.selectionStyle = UITableViewCellSelectionStyleNone;
        self.contentView.preservesSuperviewLayoutMargins = NO;
        [self build];
    }
    return self;
}

- (void)build {
    UIView *card = [[UIView alloc] init];
    card.translatesAutoresizingMaskIntoConstraints = NO;
    [MoosUI styleCard:card];
    [self.contentView addSubview:card];
    self.card = card;

    MoosAvatarView *avatar = [[MoosAvatarView alloc] initWithName:nil colorHex:nil diameter:44];
    avatar.translatesAutoresizingMaskIntoConstraints = NO;
    [card addSubview:avatar];
    self.avatar = avatar;

    UILabel *nameLabel = [MoosUI labelWithText:nil font:[UIFont systemFontOfSize:15 weight:UIFontWeightSemibold] color:MoosColor(kMoosInk)];
    nameLabel.lineBreakMode = NSLineBreakByTruncatingTail;
    [nameLabel setContentCompressionResistancePriority:UILayoutPriorityDefaultLow forAxis:UILayoutConstraintAxisHorizontal];
    [nameLabel setContentHuggingPriority:UILayoutPriorityDefaultHigh forAxis:UILayoutConstraintAxisHorizontal];
    self.nameLabel = nameLabel;

    UIImageView *starView = [[UIImageView alloc] initWithImage:MoosSymbol(@"star.fill", 11, UIImageSymbolWeightSemibold)];
    starView.tintColor = MoosColor(kMoosGold);
    starView.contentMode = UIViewContentModeScaleAspectFit;
    starView.translatesAutoresizingMaskIntoConstraints = NO;
    [starView.widthAnchor constraintEqualToConstant:13].active = YES;
    [starView.heightAnchor constraintEqualToConstant:13].active = YES;
    self.starView = starView;

    UIStackView *nameRow = [MoosUI stackWithViews:@[nameLabel, starView, [MoosUI spacer]] axis:UILayoutConstraintAxisHorizontal spacing:4];
    nameRow.alignment = UIStackViewAlignmentCenter;

    UILabel *subjectLabel = [MoosUI labelWithText:nil font:[UIFont systemFontOfSize:13 weight:UIFontWeightMedium] color:MoosColor(kMoosInk2)];
    subjectLabel.lineBreakMode = NSLineBreakByTruncatingTail;
    self.subjectLabel = subjectLabel;

    UILabel *previewLabel = [MoosUI labelWithText:nil font:[MoosTheme auxFont] color:MoosColor(kMoosInk3)];
    previewLabel.lineBreakMode = NSLineBreakByTruncatingTail;
    self.previewLabel = previewLabel;

    MoosPillLabel *statusPill = [[MoosPillLabel alloc] initWithText:nil color:MoosColor(kMoosForest) background:MoosColor(kMoosForestSoft)];
    self.statusPill = statusPill;

    MoosPillLabel *priorityPill = [[MoosPillLabel alloc] initWithText:nil color:MoosColor(kMoosCoral) background:MoosColor(kMoosCoralSoft)];
    self.priorityPill = priorityPill;
    priorityPill.hidden = YES;

    UILabel *siteLabel = [MoosUI labelWithText:nil font:[MoosTheme smallFont] color:MoosColor(kMoosInk4)];
    siteLabel.lineBreakMode = NSLineBreakByTruncatingTail;
    [siteLabel setContentCompressionResistancePriority:UILayoutPriorityDefaultLow forAxis:UILayoutConstraintAxisHorizontal];
    self.siteLabel = siteLabel;

    UIImageView *channelView = [[UIImageView alloc] initWithImage:MoosSymbol(@"globe", 11, UIImageSymbolWeightMedium)];
    channelView.tintColor = MoosColor(kMoosInk4);
    channelView.contentMode = UIViewContentModeScaleAspectFit;
    channelView.translatesAutoresizingMaskIntoConstraints = NO;
    [channelView.widthAnchor constraintEqualToConstant:14].active = YES;
    [channelView.heightAnchor constraintEqualToConstant:14].active = YES;
    self.channelView = channelView;

    UIStackView *metaRow = [MoosUI stackWithViews:@[statusPill, priorityPill, siteLabel, [MoosUI spacer], channelView]
                                             axis:UILayoutConstraintAxisHorizontal
                                          spacing:6];
    metaRow.alignment = UIStackViewAlignmentCenter;

    UIStackView *textColumn = [MoosUI stackWithViews:@[nameRow, subjectLabel, previewLabel, metaRow]
                                                axis:UILayoutConstraintAxisVertical
                                             spacing:3];
    textColumn.alignment = UIStackViewAlignmentFill;
    textColumn.translatesAutoresizingMaskIntoConstraints = NO;
    [textColumn setCustomSpacing:8 afterView:previewLabel];
    [card addSubview:textColumn];

    UILabel *timeLabel = [MoosUI labelWithText:nil font:[UIFont monospacedDigitSystemFontOfSize:11 weight:UIFontWeightMedium] color:MoosColor(kMoosInk3)];
    timeLabel.textAlignment = NSTextAlignmentRight;
    timeLabel.lineBreakMode = NSLineBreakByTruncatingTail;
    [timeLabel setContentCompressionResistancePriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];
    self.timeLabel = timeLabel;

    MoosBadgeView *badge = [[MoosBadgeView alloc] init];
    badge.translatesAutoresizingMaskIntoConstraints = NO;
    self.badge = badge;

    UIStackView *rightColumn = [MoosUI stackWithViews:@[timeLabel, badge] axis:UILayoutConstraintAxisVertical spacing:7];
    rightColumn.alignment = UIStackViewAlignmentTrailing;
    rightColumn.translatesAutoresizingMaskIntoConstraints = NO;
    [rightColumn setCustomSpacing:7 afterView:timeLabel];
    [card addSubview:rightColumn];

    [NSLayoutConstraint activateConstraints:@[
        [card.topAnchor constraintEqualToAnchor:self.contentView.topAnchor constant:5],
        [card.bottomAnchor constraintEqualToAnchor:self.contentView.bottomAnchor constant:-5],
        [card.leadingAnchor constraintEqualToAnchor:self.contentView.leadingAnchor constant:16],
        [card.trailingAnchor constraintEqualToAnchor:self.contentView.trailingAnchor constant:-16],

        [avatar.leadingAnchor constraintEqualToAnchor:card.leadingAnchor constant:12],
        [avatar.topAnchor constraintEqualToAnchor:card.topAnchor constant:12],
        [avatar.widthAnchor constraintEqualToConstant:44],
        [avatar.heightAnchor constraintEqualToConstant:44],

        [textColumn.leadingAnchor constraintEqualToAnchor:avatar.trailingAnchor constant:12],
        [textColumn.topAnchor constraintEqualToAnchor:card.topAnchor constant:11],
        [textColumn.bottomAnchor constraintEqualToAnchor:card.bottomAnchor constant:-11],
        [textColumn.trailingAnchor constraintEqualToAnchor:rightColumn.leadingAnchor constant:-8],

        [rightColumn.trailingAnchor constraintEqualToAnchor:card.trailingAnchor constant:-12],
        [rightColumn.topAnchor constraintEqualToAnchor:card.topAnchor constant:12],
        [rightColumn.widthAnchor constraintEqualToConstant:56],
    ]];
}

- (void)configureWithConversation:(NSDictionary *)conversation currentMemberId:(NSString *)memberId multiSite:(BOOL)multiSite {
    NSDictionary *contact = MoosDict(conversation[@"contact"]);
    NSString *name = MoosString(contact[@"name"]);
    if (name.length == 0) name = @"访客";
    [self.avatar configureWithName:name colorHex:MoosString(contact[@"avatar_color"])];
    self.nameLabel.text = name;

    NSString *status = MoosString(conversation[@"status"]);
    BOOL starred = MoosBool(conversation[@"starred"]);
    self.starView.hidden = !starred;
    if (starred) self.nameLabel.textColor = MoosColor(kMoosInk);
    else self.nameLabel.textColor = MoosColor(kMoosInk);

    NSInteger unread = MoosInteger(conversation[@"unread"]);
    self.badge.count = unread;

    id dateValue = conversation[@"last_message_at"];
    if (dateValue == nil || dateValue == [NSNull null]) dateValue = conversation[@"updated_at"];
    if (dateValue == nil || dateValue == [NSNull null]) dateValue = conversation[@"created_at"];
    NSDate *date = MoosDateFromISO(dateValue);
    self.timeLabel.text = MoosFormatListTime(date);

    NSString *channel = MoosString(conversation[@"channel"]);
    NSString *subject = MoosString(conversation[@"subject"]);
    self.subjectLabel.text = subject.length > 0 ? subject : [MoosTheme channelLabel:channel];
    self.previewLabel.text = MoosInboxPreviewText(conversation, memberId);
    self.previewLabel.textColor = unread > 0 ? MoosColor(kMoosInk2) : MoosColor(kMoosInk3);

    [self.statusPill setText:[MoosTheme conversationStatusLabel:status]
                       color:[MoosTheme conversationStatusColor:status]
                  background:[MoosTheme conversationStatusBackground:status]];

    NSString *priority = MoosString(conversation[@"priority"]);
    BOOL showPriority = [priority isEqualToString:@"urgent"] || [priority isEqualToString:@"high"];
    self.priorityPill.hidden = !showPriority;
    if (showPriority) {
        UIColor *color = [MoosTheme priorityColor:priority];
        UIColor *background = [priority isEqualToString:@"urgent"] ? MoosColor(kMoosRedSoft) : MoosColor(kMoosCoralSoft);
        [self.priorityPill setText:[MoosTheme priorityLabel:priority] color:color background:background];
    }

    NSString *siteName = @"";
    if (multiSite) {
        NSDictionary *site = MoosDict(conversation[@"site"]);
        siteName = MoosString(site[@"name"]);
        if (siteName.length == 0) {
            NSString *siteId = MoosString(conversation[@"site_id"]);
            if (siteId.length > 0) siteName = MoosString([[MoosStore sharedStore] websiteWithId:siteId][@"name"]);
        }
    }
    self.siteLabel.text = siteName;
    self.siteLabel.hidden = siteName.length == 0;

    NSString *symbol = [MoosTheme channelSymbol:channel];
    self.channelView.image = MoosSymbol(symbol, 11, UIImageSymbolWeightMedium);
    self.channelView.tintColor = MoosColorFromHex([MoosTheme channelColorHex:channel], MoosColor(kMoosInk4));

    // Unread rows get a coral-tinted border so they stand out on the warm paper.
    self.card.layer.borderColor = (unread > 0 ? MoosColorA(kMoosCoral, 0.45) : MoosColor(kMoosLine)).CGColor;
}

@end

#pragma mark - Inbox

@interface InboxViewController () <UITableViewDataSource, UITableViewDelegate, UIScrollViewDelegate>
@property (nonatomic, copy) NSString *filter;
@property (nonatomic, copy) NSString *siteId;
@property (nonatomic, copy) NSString *search;
@property (nonatomic, copy) NSArray<NSDictionary *> *rows;
@property (nonatomic, assign) BOOL searchVisible;
@property (nonatomic, strong) MoosTopBar *topBar;
@property (nonatomic, strong) UIStackView *headerStack;
@property (nonatomic, strong) UIView *searchWrap;
@property (nonatomic, strong) MoosSearchField *searchField;
@property (nonatomic, strong) MoosFilterChips *filterChips;
@property (nonatomic, strong) MoosFilterChips *siteChips;
@property (nonatomic, strong) UITableView *tableView;
@property (nonatomic, strong) UIRefreshControl *refreshControl;
@property (nonatomic, strong) UIView *emptyContainer;
@property (nonatomic, strong, nullable) MoosEmptyStateView *emptyView;
@end

@implementation InboxViewController

- (instancetype)init {
    self = [super init];
    if (self) {
        _filter = @"all";
        _siteId = @"all";
        _search = @"";
        _rows = @[];
    }
    return self;
}

- (void)viewDidLoad {
    [super viewDidLoad];
    self.view.backgroundColor = MoosColor(kMoosOat);
    [self buildUI];
    NSNotificationCenter *nc = [NSNotificationCenter defaultCenter];
    [nc addObserver:self selector:@selector(storeChanged:) name:MOOS_STORE_CHANGED_NOTIFICATION object:nil];
    [nc addObserver:self selector:@selector(storeChanged:) name:MoosStoreConversationChangedNotification object:nil];
}

- (void)dealloc {
    [[NSNotificationCenter defaultCenter] removeObserver:self];
}

- (void)viewWillAppear:(BOOL)animated {
    [super viewWillAppear:animated];
    [self reloadData];
}

- (UIStatusBarStyle)preferredStatusBarStyle {
    return UIStatusBarStyleDarkContent;
}

#pragma mark - UI

- (void)buildUI {
    UIView *view = self.view;
    UILayoutGuide *safe = view.safeAreaLayoutGuide;
    __weak typeof(self) weakSelf = self;

    MoosTopBar *topBar = [[MoosTopBar alloc] initWithTitle:@"会话" subtitle:nil large:YES];
    topBar.translatesAutoresizingMaskIntoConstraints = NO;
    [view addSubview:topBar];
    self.topBar = topBar;

    UIButton *searchButton = [topBar addActionButtonWithSymbol:@"magnifyingglass" accessibilityLabel:@"搜索会话"];
    [searchButton addTarget:self action:@selector(toggleSearch) forControlEvents:UIControlEventTouchUpInside];
    UIButton *refreshButton = [topBar addActionButtonWithSymbol:@"arrow.clockwise" accessibilityLabel:@"刷新会话"];
    [refreshButton addTarget:self action:@selector(refreshTriggered) forControlEvents:UIControlEventTouchUpInside];

    // Search field (collapsible).
    UIView *searchWrap = [[UIView alloc] init];
    searchWrap.translatesAutoresizingMaskIntoConstraints = NO;
    searchWrap.hidden = YES;
    MoosSearchField *searchField = [[MoosSearchField alloc] initWithPlaceholder:@"搜索联系人、主题、消息或标签"];
    [searchWrap addSubview:searchField];
    [NSLayoutConstraint activateConstraints:@[
        [searchField.topAnchor constraintEqualToAnchor:searchWrap.topAnchor constant:2],
        [searchField.bottomAnchor constraintEqualToAnchor:searchWrap.bottomAnchor constant:-6],
        [searchField.leadingAnchor constraintEqualToAnchor:searchWrap.leadingAnchor constant:16],
        [searchField.trailingAnchor constraintEqualToAnchor:searchWrap.trailingAnchor constant:-16],
    ]];
    searchField.onChange = ^(NSString *text) {
        InboxViewController *strong = weakSelf;
        if (strong == nil) return;
        strong.search = text ?: @"";
        [strong reloadData];
    };
    searchField.onSubmit = ^(NSString *text) {
        InboxViewController *strong = weakSelf;
        if (strong == nil) return;
        strong.search = text ?: @"";
        [strong reloadData];
        [strong.view endEditing:YES];
    };
    self.searchWrap = searchWrap;
    self.searchField = searchField;

    // Filter chips (counts filled in by -reloadData).
    MoosFilterChips *filterChips = [[MoosFilterChips alloc] initWithItems:@[
        @{ @"value": @"all", @"title": @"全部" },
        @{ @"value": @"mine", @"title": @"我的" },
        @{ @"value": @"unread", @"title": @"未读" },
        @{ @"value": @"resolved", @"title": @"已解决" },
    ] selectedValue:@"all"];
    filterChips.onChange = ^(NSString *value) {
        InboxViewController *strong = weakSelf;
        if (strong == nil) return;
        strong.filter = value.length > 0 ? value : @"all";
        [strong reloadData];
    };
    self.filterChips = filterChips;

    MoosFilterChips *siteChips = [[MoosFilterChips alloc] initWithItems:@[
        @{ @"value": @"all", @"title": @"全部网站" },
    ] selectedValue:@"all"];
    siteChips.hidden = YES;
    siteChips.onChange = ^(NSString *value) {
        InboxViewController *strong = weakSelf;
        if (strong == nil) return;
        strong.siteId = value.length > 0 ? value : @"all";
        [strong reloadData];
    };
    self.siteChips = siteChips;

    UIStackView *headerStack = [MoosUI stackWithViews:@[searchWrap, filterChips, siteChips] axis:UILayoutConstraintAxisVertical spacing:2];
    headerStack.alignment = UIStackViewAlignmentFill;
    headerStack.translatesAutoresizingMaskIntoConstraints = NO;
    [headerStack setCustomSpacing:4 afterView:searchWrap];
    [view addSubview:headerStack];
    self.headerStack = headerStack;

    // Table.
    UITableView *tableView = [[UITableView alloc] initWithFrame:CGRectZero style:UITableViewStylePlain];
    tableView.translatesAutoresizingMaskIntoConstraints = NO;
    tableView.backgroundColor = [UIColor clearColor];
    tableView.separatorStyle = UITableViewCellSeparatorStyleNone;
    tableView.dataSource = self;
    tableView.delegate = self;
    tableView.rowHeight = UITableViewAutomaticDimension;
    tableView.estimatedRowHeight = 104;
    tableView.keyboardDismissMode = UIScrollViewKeyboardDismissModeOnDrag;
    tableView.contentInset = UIEdgeInsetsMake(6, 0, 16, 0);
    tableView.showsVerticalScrollIndicator = NO;
    [tableView registerClass:[MoosConversationCell class] forCellReuseIdentifier:@"MoosConversationCell"];
    self.tableView = tableView;

    UIRefreshControl *refresh = [[UIRefreshControl alloc] init];
    refresh.tintColor = MoosColor(kMoosForest);
    [refresh addTarget:self action:@selector(refreshTriggered) forControlEvents:UIControlEventValueChanged];
    [tableView addSubview:refresh];
    self.refreshControl = refresh;

    UIView *tableFooter = [[UIView alloc] initWithFrame:CGRectMake(0, 0, 1, 1)];
    tableView.tableFooterView = tableFooter;

    [view addSubview:tableView];

    // Empty state container sits above the table (safe-area bounded).
    UIView *emptyContainer = [[UIView alloc] init];
    emptyContainer.translatesAutoresizingMaskIntoConstraints = NO;
    emptyContainer.hidden = YES;
    [view addSubview:emptyContainer];
    self.emptyContainer = emptyContainer;

    [NSLayoutConstraint activateConstraints:@[
        [topBar.topAnchor constraintEqualToAnchor:safe.topAnchor],
        [topBar.leadingAnchor constraintEqualToAnchor:view.leadingAnchor],
        [topBar.trailingAnchor constraintEqualToAnchor:view.trailingAnchor],
        [topBar.heightAnchor constraintEqualToConstant:60],

        [headerStack.topAnchor constraintEqualToAnchor:topBar.bottomAnchor],
        [headerStack.leadingAnchor constraintEqualToAnchor:view.leadingAnchor],
        [headerStack.trailingAnchor constraintEqualToAnchor:view.trailingAnchor],

        [tableView.topAnchor constraintEqualToAnchor:headerStack.bottomAnchor constant:4],
        [tableView.leadingAnchor constraintEqualToAnchor:view.leadingAnchor],
        [tableView.trailingAnchor constraintEqualToAnchor:view.trailingAnchor],
        [tableView.bottomAnchor constraintEqualToAnchor:view.bottomAnchor],

        [emptyContainer.topAnchor constraintEqualToAnchor:tableView.topAnchor],
        [emptyContainer.leadingAnchor constraintEqualToAnchor:view.leadingAnchor],
        [emptyContainer.trailingAnchor constraintEqualToAnchor:view.trailingAnchor],
        [emptyContainer.bottomAnchor constraintEqualToAnchor:safe.bottomAnchor],
    ]];
}

#pragma mark - Data

- (NSArray<NSDictionary *> *)filterItemsWithCounts:(nullable NSDictionary *)counts {
    if (counts == nil) {
        return @[
            @{ @"value": @"all", @"title": @"全部" },
            @{ @"value": @"mine", @"title": @"我的" },
            @{ @"value": @"unread", @"title": @"未读" },
            @{ @"value": @"resolved", @"title": @"已解决" },
        ];
    }
    return @[
        @{ @"value": @"all", @"title": [NSString stringWithFormat:@"全部 %ld", (long)MoosInteger(counts[@"all"])] },
        @{ @"value": @"mine", @"title": [NSString stringWithFormat:@"我的 %ld", (long)MoosInteger(counts[@"mine"])] },
        @{ @"value": @"unread", @"title": [NSString stringWithFormat:@"未读 %ld", (long)MoosInteger(counts[@"unread"])] },
        @{ @"value": @"resolved", @"title": [NSString stringWithFormat:@"已解决 %ld", (long)MoosInteger(counts[@"resolved"])] },
    ];
}

- (void)updateSiteChips {
    NSArray<NSDictionary *> *websites = [MoosStore sharedStore].websites;
    BOOL multiSite = websites.count > 1;
    self.siteChips.hidden = !multiSite;
    if (!multiSite) {
        self.siteId = @"all";
        return;
    }
    NSMutableArray<NSDictionary *> *items = [NSMutableArray arrayWithObject:@{ @"value": @"all", @"title": @"全部网站" }];
    BOOL found = [self.siteId isEqualToString:@"all"];
    for (NSDictionary *site in websites) {
        NSString *siteId = MoosString(site[@"id"]);
        if (siteId.length == 0) continue;
        if ([siteId isEqualToString:self.siteId]) found = YES;
        NSString *name = MoosString(site[@"name"]);
        [items addObject:@{ @"value": siteId, @"title": name.length > 0 ? name : siteId }];
    }
    if (!found) self.siteId = @"all";
    [self.siteChips setItems:items selectedValue:self.siteId];
}

- (void)reloadData {
    MoosStore *store = [MoosStore sharedStore];
    if (self.filter.length == 0) self.filter = @"all";
    if (self.siteId.length == 0) self.siteId = @"all";

    [self updateSiteChips];

    NSDictionary *counts = [store conversationCountsForSiteId:self.siteId];
    [self.filterChips setItems:[self filterItemsWithCounts:counts] selectedValue:self.filter];

    self.rows = [store filteredConversationsWithFilter:self.filter siteId:self.siteId search:self.search] ?: @[];

    NSString *workspaceName = MoosString(store.workspace[@"name"]);
    if (workspaceName.length == 0) workspaceName = MoosString(store.tenant[@"name"]);
    NSInteger unread = [store totalUnreadMessages];
    NSString *subtitle = nil;
    if (workspaceName.length > 0) {
        subtitle = unread > 0 ? [NSString stringWithFormat:@"%@ · %ld 条未读", workspaceName, (long)unread] : workspaceName;
    } else if (unread > 0) {
        subtitle = [NSString stringWithFormat:@"%ld 条未读", (long)unread];
    }
    [self.topBar setTitle:@"会话" subtitle:subtitle];

    [self.tableView reloadData];
    [self updateEmptyState];
}

- (void)storeChanged:(NSNotification *)notification {
    [self reloadData];
}

- (void)updateEmptyState {
    BOOL empty = self.rows.count == 0;
    self.emptyContainer.hidden = !empty;
    if (!empty) return;

    [self.emptyView removeFromSuperview];
    self.emptyView = nil;

    MoosEmptyStateView *emptyView;
    __weak typeof(self) weakSelf = self;
    if (MoosTrimmed(self.search).length > 0) {
        emptyView = [[MoosEmptyStateView alloc] initWithSymbol:@"magnifyingglass"
                                                         title:@"没有搜索到会话"
                                                       message:@"换个关键词，或清空搜索条件再试试。"
                                                   actionTitle:@"清空搜索"];
        emptyView.onAction = ^{
            [weakSelf clearSearch];
        };
    } else if (![self.filter isEqualToString:@"all"] || ![self.siteId isEqualToString:@"all"]) {
        emptyView = [[MoosEmptyStateView alloc] initWithSymbol:@"line.3.horizontal.decrease.circle"
                                                         title:@"没有符合条件的会话"
                                                       message:@"试试切换筛选条件或网站。"
                                                   actionTitle:@"查看全部会话"];
        emptyView.onAction = ^{
            [weakSelf resetFilters];
        };
    } else {
        emptyView = [[MoosEmptyStateView alloc] initWithSymbol:@"tray"
                                                         title:@"暂无会话"
                                                       message:@"新消息会实时出现在这里。"
                                                   actionTitle:nil];
    }
    emptyView.translatesAutoresizingMaskIntoConstraints = NO;
    [self.emptyContainer addSubview:emptyView];
    [MoosUI pinViewToEdges:emptyView inView:self.emptyContainer];
    self.emptyView = emptyView;
}

#pragma mark - Actions

- (void)toggleSearch {
    self.searchVisible = !self.searchVisible;
    if (self.searchVisible) {
        self.searchWrap.hidden = NO;
        self.searchWrap.alpha = 0.0;
    }
    [UIView animateWithDuration:0.22 animations:^{
        self.searchWrap.alpha = self.searchVisible ? 1.0 : 0.0;
        [self.headerStack layoutIfNeeded];
    } completion:^(__unused BOOL finished) {
        self.searchWrap.hidden = !self.searchVisible;
    }];
    if (self.searchVisible) {
        [self.searchField becomeFirstResponder];
    } else {
        [self.searchField resignFirstResponder];
        if (self.search.length > 0) {
            [self.searchField setTextSilently:@""];
            self.search = @"";
            [self reloadData];
        }
    }
}

- (void)clearSearch {
    [self.searchField setTextSilently:@""];
    self.search = @"";
    [self reloadData];
}

- (void)resetFilters {
    self.filter = @"all";
    self.siteId = @"all";
    self.search = @"";
    [self.searchField setTextSilently:@""];
    [self reloadData];
}

- (void)refreshTriggered {
    __weak typeof(self) weakSelf = self;
    [[MoosStore sharedStore] refreshConversationsWithCompletion:^(NSError *error) {
        InboxViewController *strong = weakSelf;
        if (strong == nil) return;
        [strong.refreshControl endRefreshing];
        if (error != nil) {
            NSInteger status = [error.userInfo[MoosApiErrorStatusKey] integerValue];
            if (status != 401 && status != 403) {
                NSString *message = [MoosApi messageForError:error];
                [MoosToast showMessage:message.length > 0 ? message : @"刷新失败，请重试" style:MoosToastStyleError];
            }
            return;
        }
        [strong reloadData];
    }];
}

#pragma mark - UITableViewDataSource

- (NSInteger)tableView:(UITableView *)tableView numberOfRowsInSection:(NSInteger)section {
    return (NSInteger)self.rows.count;
}

- (UITableViewCell *)tableView:(UITableView *)tableView cellForRowAtIndexPath:(NSIndexPath *)indexPath {
    MoosConversationCell *cell = (MoosConversationCell *)[tableView dequeueReusableCellWithIdentifier:@"MoosConversationCell" forIndexPath:indexPath];
    if (indexPath.row < (NSInteger)self.rows.count) {
        NSDictionary *conversation = self.rows[(NSUInteger)indexPath.row];
        BOOL multiSite = [MoosStore sharedStore].websites.count > 1;
        [cell configureWithConversation:conversation currentMemberId:[[MoosStore sharedStore] currentMemberId] multiSite:multiSite];
    }
    return cell;
}

#pragma mark - UITableViewDelegate

- (void)tableView:(UITableView *)tableView didSelectRowAtIndexPath:(NSIndexPath *)indexPath {
    [tableView deselectRowAtIndexPath:indexPath animated:YES];
    if (indexPath.row >= (NSInteger)self.rows.count) return;
    NSDictionary *conversation = self.rows[(NSUInteger)indexPath.row];
    NSString *conversationId = MoosString(conversation[@"id"]);
    if (conversationId.length == 0) return;
    [self.view endEditing:YES];
    ConversationViewController *detail = [[ConversationViewController alloc] initWithConversationId:conversationId];
    [self.navigationController pushViewController:detail animated:YES];
}

#pragma mark - UIScrollViewDelegate

- (void)scrollViewWillBeginDragging:(UIScrollView *)scrollView {
    [self.view endEditing:YES];
}

@end
