//
//  TeamViewController.m
//  MossDesk
//
//  Read-only team member list. Members are managed on the web console;
//  the app shows them with avatar, role pill, presence and email.
//

#import "TeamViewController.h"

#import "MoosUI.h"
#import "MoosStore.h"
#import "MoosApi.h"

NS_ASSUME_NONNULL_BEGIN

#pragma mark - Member cell

@interface MoosTeamMemberCell : UITableViewCell

@property (nonatomic, strong, readonly) MoosAvatarView *avatarView;
@property (nonatomic, strong, readonly) UILabel *nameLabel;
@property (nonatomic, strong, readonly) MoosPillLabel *rolePill;
@property (nonatomic, strong, readonly) UILabel *statusLabel;
@property (nonatomic, strong, readonly) UIView *statusDot;
@property (nonatomic, strong, readonly) UILabel *emailLabel;

- (void)configureWithMember:(NSDictionary *)member;

@end

@implementation MoosTeamMemberCell

- (instancetype)initWithStyle:(UITableViewCellStyle)style reuseIdentifier:(nullable NSString *)reuseIdentifier {
    self = [super initWithStyle:style reuseIdentifier:reuseIdentifier];
    if (self) {
        self.backgroundColor = [UIColor clearColor];
        self.contentView.backgroundColor = [UIColor clearColor];
        self.selectionStyle = UITableViewCellSelectionStyleNone;
        self.accessoryType = UITableViewCellAccessoryNone;

        _avatarView = [[MoosAvatarView alloc] initWithName:@"M" colorHex:nil diameter:44];
        [self.contentView addSubview:_avatarView];

        _nameLabel = [MoosUI labelWithText:@"成员" font:[MoosTheme bodyMediumFont] color:MoosColor(kMoosInk)];
        [_nameLabel setContentCompressionResistancePriority:(UILayoutPriority)750 forAxis:UILayoutConstraintAxisHorizontal];
        _rolePill = [[MoosPillLabel alloc] initWithText:@"客服" color:MoosColor(kMoosInk2) background:MoosColor(kMoosOat)];
        [_rolePill setContentHuggingPriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];
        [_rolePill setContentCompressionResistancePriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];
        _statusDot = [[UIView alloc] init];
        _statusDot.translatesAutoresizingMaskIntoConstraints = NO;
        _statusDot.layer.cornerRadius = 3;
        _statusDot.layer.masksToBounds = YES;
        _statusLabel = [MoosUI labelWithText:@"离线" font:[MoosTheme auxFont] color:MoosColor(kMoosInk3)];
        [_statusLabel setContentHuggingPriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];
        [_statusLabel setContentCompressionResistancePriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];

        UIStackView *statusDotWrap = [[UIStackView alloc] initWithArrangedSubviews:@[_statusDot, _statusLabel]];
        statusDotWrap.translatesAutoresizingMaskIntoConstraints = NO;
        statusDotWrap.axis = UILayoutConstraintAxisHorizontal;
        statusDotWrap.alignment = UIStackViewAlignmentCenter;
        statusDotWrap.spacing = 4;
        [statusDotWrap setContentHuggingPriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];
        [statusDotWrap setContentCompressionResistancePriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];

        UIStackView *nameRow = [MoosUI stackWithViews:@[_nameLabel, _rolePill, [MoosUI spacer], statusDotWrap]
                                                 axis:UILayoutConstraintAxisHorizontal
                                              spacing:8];
        nameRow.alignment = UIStackViewAlignmentCenter;

        _emailLabel = [MoosUI labelWithText:@"" font:[MoosTheme auxFont] color:MoosColor(kMoosInk3)];
        _emailLabel.lineBreakMode = NSLineBreakByTruncatingTail;

        UIStackView *textStack = [MoosUI stackWithViews:@[nameRow, _emailLabel]
                                                   axis:UILayoutConstraintAxisVertical
                                                spacing:4];
        [self.contentView addSubview:textStack];

        [NSLayoutConstraint activateConstraints:@[
            [_statusDot.widthAnchor constraintEqualToConstant:6],
            [_statusDot.heightAnchor constraintEqualToConstant:6],
            [_avatarView.leadingAnchor constraintEqualToAnchor:self.contentView.leadingAnchor constant:16],
            [_avatarView.centerYAnchor constraintEqualToAnchor:self.contentView.centerYAnchor],
            [_avatarView.widthAnchor constraintEqualToConstant:44],
            [_avatarView.heightAnchor constraintEqualToConstant:44],
            [textStack.leadingAnchor constraintEqualToAnchor:_avatarView.trailingAnchor constant:12],
            [textStack.trailingAnchor constraintEqualToAnchor:self.contentView.trailingAnchor constant:-16],
            [textStack.topAnchor constraintEqualToAnchor:self.contentView.topAnchor constant:12],
            [textStack.bottomAnchor constraintEqualToAnchor:self.contentView.bottomAnchor constant:-12],
        ]];

        self.isAccessibilityElement = YES;
    }
    return self;
}

- (void)configureWithMember:(NSDictionary *)member {
    NSString *name = MoosString(member[@"name"]);
    if (name.length == 0) name = @"成员";
    NSString *email = MoosString(member[@"email"]);
    NSString *role = MoosString(member[@"role"]);
    if (role.length == 0) role = @"客服";
    NSString *colorHex = MoosString(member[@"color"]);
    if (colorHex.length == 0) colorHex = MoosString(member[@"avatarColor"]);
    if (colorHex.length == 0) colorHex = MoosString(member[@"avatar_color"]);
    NSString *status = MoosString(member[@"status"]);
    BOOL invited = [status isEqualToString:@"invited"];
    BOOL online = !invited && MoosBool(member[@"online"]);

    [self.avatarView configureWithName:name colorHex:(colorHex.length > 0 ? colorHex : nil)];
    self.nameLabel.text = name;
    self.emailLabel.text = email.length > 0 ? email : @"未填写邮箱";

    NSString *roleText = [MoosTheme roleLabel:role];
    UIColor *roleColor = [MoosTheme roleColor:role];
    UIColor *roleBackground = MoosColor(kMoosOat);
    if (CGColorEqualToColor(roleColor.CGColor, MoosColor(kMoosForest).CGColor)) {
        roleBackground = MoosColor(kMoosForestSoft);
    } else if (CGColorEqualToColor(roleColor.CGColor, MoosColor(kMoosCoral).CGColor)) {
        roleBackground = MoosColor(kMoosCoralSoft);
    }
    [self.rolePill setText:roleText color:roleColor background:roleBackground];

    NSString *statusText;
    UIColor *statusColor;
    UIColor *dotColor;
    if (invited) {
        statusText = @"待加入";
        statusColor = MoosColor(kMoosGold);
        dotColor = MoosColor(kMoosGold);
    } else if (online) {
        statusText = @"在线";
        statusColor = MoosColor(kMoosForest);
        dotColor = MoosColor(kMoosLime);
    } else {
        statusText = @"离线";
        statusColor = MoosColor(kMoosInk3);
        dotColor = MoosColor(kMoosInk4);
    }
    self.statusLabel.text = statusText;
    self.statusLabel.textColor = statusColor;
    self.statusDot.backgroundColor = dotColor;

    self.accessibilityLabel = [NSString stringWithFormat:@"%@，%@，%@，%@", name, roleText, statusText, email.length > 0 ? email : @"未填写邮箱"];
}

@end

#pragma mark - TeamViewController

@interface TeamViewController () <UITableViewDataSource, UITableViewDelegate>

@property (nonatomic, strong) MoosTopBar *topBar;
@property (nonatomic, strong) UITableView *tableView;
@property (nonatomic, strong, nullable) MoosEmptyStateView *emptyView;
@property (nonatomic, copy, nullable) NSString *emptyStateKey;
@property (nonatomic, strong, nullable) UIView *tableHeader;
@property (nonatomic, copy) NSArray<NSDictionary *> *members;
@property (nonatomic, strong, nullable) NSError *loadError;
@property (nonatomic, assign) CGFloat lastHeaderWidth;

@end

@implementation TeamViewController

- (instancetype)init {
    self = [super initWithNibName:nil bundle:nil];
    if (self) {
        self.title = @"团队成员";
        _members = @[];
    }
    return self;
}

- (void)dealloc {
    [[NSNotificationCenter defaultCenter] removeObserver:self];
}

- (void)viewDidLoad {
    [super viewDidLoad];
    self.view.backgroundColor = MoosColor(kMoosPaper);

    self.topBar = [[MoosTopBar alloc] initWithTitle:@"团队成员" subtitle:nil large:NO];
    self.topBar.showBack = YES;
    __weak typeof(self) weakSelf = self;
    self.topBar.onBack = ^{
        [weakSelf.navigationController popViewControllerAnimated:YES];
    };
    [self.view addSubview:self.topBar];

    self.tableView = [[UITableView alloc] initWithFrame:CGRectZero style:UITableViewStylePlain];
    self.tableView.translatesAutoresizingMaskIntoConstraints = NO;
    self.tableView.backgroundColor = MoosColor(kMoosPaper);
    self.tableView.separatorStyle = UITableViewCellSeparatorStyleNone;
    self.tableView.rowHeight = UITableViewAutomaticDimension;
    self.tableView.estimatedRowHeight = 68;
    self.tableView.keyboardDismissMode = UIScrollViewKeyboardDismissModeOnDrag;
    self.tableView.showsVerticalScrollIndicator = NO;
    self.tableView.dataSource = self;
    self.tableView.delegate = self;
    [self.tableView registerClass:[MoosTeamMemberCell class] forCellReuseIdentifier:@"MoosTeamMemberCell"];
    UIRefreshControl *refresh = [[UIRefreshControl alloc] init];
    [refresh addTarget:self action:@selector(refreshTriggered:) forControlEvents:UIControlEventValueChanged];
    self.tableView.refreshControl = refresh;
    [self.view addSubview:self.tableView];

    UILayoutGuide *safe = self.view.safeAreaLayoutGuide;
    [NSLayoutConstraint activateConstraints:@[
        [self.topBar.topAnchor constraintEqualToAnchor:safe.topAnchor],
        [self.topBar.leadingAnchor constraintEqualToAnchor:safe.leadingAnchor],
        [self.topBar.trailingAnchor constraintEqualToAnchor:safe.trailingAnchor],
        [self.tableView.topAnchor constraintEqualToAnchor:self.topBar.bottomAnchor],
        [self.tableView.leadingAnchor constraintEqualToAnchor:safe.leadingAnchor],
        [self.tableView.trailingAnchor constraintEqualToAnchor:safe.trailingAnchor],
        [self.tableView.bottomAnchor constraintEqualToAnchor:safe.bottomAnchor],
    ]];

    [[NSNotificationCenter defaultCenter] addObserver:self
                                             selector:@selector(storeChanged:)
                                                 name:MOOS_STORE_CHANGED_NOTIFICATION
                                               object:nil];

    [self reloadUI];
    if (![MoosStore sharedStore].loaded) {
        [self reloadBootstrap];
    }
}

- (void)viewDidLayoutSubviews {
    [super viewDidLayoutSubviews];
    if (self.tableHeader != nil && fabs(self.lastHeaderWidth - self.tableView.bounds.size.width) > 0.5f) {
        [self sizeTableHeader];
    }
}

#pragma mark - Data

- (void)reloadUI {
    MoosStore *store = [MoosStore sharedStore];
    self.members = store.team ?: @[];
    if (self.members.count == 0) {
        self.tableView.tableHeaderView = nil;
        self.tableHeader = nil;
        if (self.loadError != nil) {
            [self showEmptyStateWithSymbol:@"wifi.exclamationmark"
                                     title:@"团队成员加载失败"
                                   message:[MoosApi messageForError:self.loadError]
                               actionTitle:@"重试"];
        } else {
            [self showEmptyStateWithSymbol:@"person.2"
                                     title:@"暂无团队成员"
                                   message:@"成员加入工作区后会显示在这里。"
                               actionTitle:nil];
        }
    } else {
        [self hideEmptyState];
        self.loadError = nil;
        [self buildOrUpdateHeader];
    }
    [self.tableView reloadData];
}

- (void)showEmptyStateWithSymbol:(NSString *)symbol
                           title:(NSString *)title
                         message:(nullable NSString *)message
                     actionTitle:(nullable NSString *)actionTitle {
    NSString *key = [NSString stringWithFormat:@"%@|%@|%@|%@", symbol, title, message ?: @"", actionTitle ?: @""];
    if (self.emptyView != nil && [self.emptyStateKey isEqualToString:key]) {
        self.emptyView.hidden = NO;
        return;
    }
    [self.emptyView removeFromSuperview];
    self.emptyView = nil;
    __weak typeof(self) weakSelf = self;
    MoosEmptyStateView *view = [[MoosEmptyStateView alloc] initWithSymbol:symbol
                                                                    title:title
                                                                  message:message
                                                              actionTitle:actionTitle];
    view.translatesAutoresizingMaskIntoConstraints = NO;
    if (actionTitle.length > 0) {
        view.onAction = ^{ [weakSelf reloadBootstrap]; };
    }
    [self.view addSubview:view];
    UILayoutGuide *safe = self.view.safeAreaLayoutGuide;
    [NSLayoutConstraint activateConstraints:@[
        [view.topAnchor constraintEqualToAnchor:self.topBar.bottomAnchor],
        [view.leadingAnchor constraintEqualToAnchor:safe.leadingAnchor],
        [view.trailingAnchor constraintEqualToAnchor:safe.trailingAnchor],
        [view.bottomAnchor constraintEqualToAnchor:safe.bottomAnchor],
    ]];
    self.emptyView = view;
    self.emptyStateKey = key;
}

- (void)hideEmptyState {
    self.emptyView.hidden = YES;
}

- (void)refreshTriggered:(UIRefreshControl *)control {
    (void)control;
    [self reloadBootstrap];
}

- (void)reloadBootstrap {
    __weak typeof(self) weakSelf = self;
    [[MoosStore sharedStore] loadBootstrapWithCompletion:^(NSError * _Nullable error) {
        __strong typeof(weakSelf) strongSelf = weakSelf;
        if (strongSelf == nil) return;
        strongSelf.loadError = error;
        [strongSelf.tableView.refreshControl endRefreshing];
        if (error != nil) {
            [MoosToast showMessage:[MoosApi messageForError:error] style:MoosToastStyleError];
        }
        [strongSelf reloadUI];
    }];
}

- (void)storeChanged:(NSNotification *)note {
    (void)note;
    [self reloadUI];
}

#pragma mark - Header

- (void)buildOrUpdateHeader {
    if (self.tableHeader == nil) {
        self.tableHeader = [self makeHeaderView];
        self.tableView.tableHeaderView = self.tableHeader;
    } else {
        [self updateHeaderContent:self.tableHeader];
    }
    [self sizeTableHeader];
}

- (void)sizeTableHeader {
    UIView *header = self.tableHeader;
    if (header == nil) return;
    CGFloat width = self.tableView.bounds.size.width;
    if (width <= 0) return;
    self.lastHeaderWidth = width;
    header.frame = CGRectMake(0, 0, width, header.frame.size.height);
    CGSize fitted = [header systemLayoutSizeFittingSize:CGSizeMake(width, UILayoutFittingCompressedSize.height)
                              withHorizontalFittingPriority:UILayoutPriorityRequired
                                    verticalFittingPriority:(UILayoutPriority)1];
    CGFloat height = ceil(fitted.height);
    if (height <= 0) height = 148;
    if (fabs(header.frame.size.height - height) > 0.5f) {
        header.frame = CGRectMake(0, 0, width, height);
        self.tableView.tableHeaderView = header;
    }
}

- (UIView *)makeHeaderView {
    UIView *container = [[UIView alloc] initWithFrame:CGRectMake(0, 0, self.view.bounds.size.width, 160)];
    container.backgroundColor = [UIColor clearColor];

    MoosCardView *card = [[MoosCardView alloc] init];
    [container addSubview:card];
    [NSLayoutConstraint activateConstraints:@[
        [card.leadingAnchor constraintEqualToAnchor:container.leadingAnchor constant:16],
        [card.trailingAnchor constraintEqualToAnchor:container.trailingAnchor constant:-16],
        [card.topAnchor constraintEqualToAnchor:container.topAnchor constant:4],
        [card.bottomAnchor constraintEqualToAnchor:container.bottomAnchor constant:-12],
    ]];

    UIStackView *avatarStrip = [[UIStackView alloc] initWithArrangedSubviews:@[]];
    avatarStrip.translatesAutoresizingMaskIntoConstraints = NO;
    avatarStrip.axis = UILayoutConstraintAxisHorizontal;
    avatarStrip.alignment = UIStackViewAlignmentCenter;
    avatarStrip.spacing = -8;
    [card addSubview:avatarStrip];

    UILabel *titleLabel = [MoosUI labelWithText:@"" font:[MoosTheme bodyMediumFont] color:MoosColor(kMoosInk)];
    titleLabel.tag = 4101;
    UILabel *subtitleLabel = [MoosUI labelWithText:@"" font:[MoosTheme auxFont] color:MoosColor(kMoosInk3)];
    subtitleLabel.tag = 4102;
    UIStackView *titleStack = [MoosUI stackWithViews:@[titleLabel, subtitleLabel]
                                                axis:UILayoutConstraintAxisVertical
                                             spacing:2];
    [card addSubview:titleStack];

    UIView *noticeBox = [[UIView alloc] init];
    noticeBox.translatesAutoresizingMaskIntoConstraints = NO;
    noticeBox.backgroundColor = MoosColor(kMoosOat);
    noticeBox.layer.cornerRadius = 10;
    noticeBox.layer.masksToBounds = YES;
    UIImageView *lockIcon = [[UIImageView alloc] initWithImage:MoosSymbol(@"lock", 11, UIImageSymbolWeightSemibold)];
    lockIcon.translatesAutoresizingMaskIntoConstraints = NO;
    lockIcon.tintColor = MoosColor(kMoosInk3);
    lockIcon.contentMode = UIViewContentModeScaleAspectFit;
    UILabel *noticeLabel = [MoosUI wrappingLabelWithText:@"成员账号由管理员在网页端统一管理，此处仅供查看。"
                                                    font:[MoosTheme smallFont]
                                                   color:MoosColor(kMoosInk3)];
    UIStackView *noticeRow = [MoosUI stackWithViews:@[lockIcon, noticeLabel]
                                               axis:UILayoutConstraintAxisHorizontal
                                            spacing:6];
    noticeRow.alignment = UIStackViewAlignmentTop;
    [noticeBox addSubview:noticeRow];
    [NSLayoutConstraint activateConstraints:@[
        [noticeRow.leadingAnchor constraintEqualToAnchor:noticeBox.leadingAnchor constant:10],
        [noticeRow.trailingAnchor constraintEqualToAnchor:noticeBox.trailingAnchor constant:-10],
        [noticeRow.topAnchor constraintEqualToAnchor:noticeBox.topAnchor constant:9],
        [noticeRow.bottomAnchor constraintEqualToAnchor:noticeBox.bottomAnchor constant:-9],
        [lockIcon.widthAnchor constraintEqualToConstant:12],
        [lockIcon.heightAnchor constraintEqualToConstant:12],
    ]];

    [NSLayoutConstraint activateConstraints:@[
        [avatarStrip.leadingAnchor constraintEqualToAnchor:card.leadingAnchor constant:kMoosCardPadding],
        [avatarStrip.topAnchor constraintEqualToAnchor:card.topAnchor constant:kMoosCardPadding],
        [avatarStrip.heightAnchor constraintEqualToConstant:36],
        [titleStack.leadingAnchor constraintEqualToAnchor:avatarStrip.trailingAnchor constant:12],
        [titleStack.trailingAnchor constraintLessThanOrEqualToAnchor:card.trailingAnchor constant:-kMoosCardPadding],
        [titleStack.centerYAnchor constraintEqualToAnchor:avatarStrip.centerYAnchor],
        [noticeBox.leadingAnchor constraintEqualToAnchor:card.leadingAnchor constant:12],
        [noticeBox.trailingAnchor constraintEqualToAnchor:card.trailingAnchor constant:-12],
        [noticeBox.topAnchor constraintEqualToAnchor:avatarStrip.bottomAnchor constant:14],
        [noticeBox.bottomAnchor constraintEqualToAnchor:card.bottomAnchor constant:-12],
    ]];

    [self updateHeaderContent:container];
    return container;
}

- (void)updateHeaderContent:(UIView *)container {
    MoosCardView *card = nil;
    for (UIView *subview in container.subviews) {
        if ([subview isKindOfClass:[MoosCardView class]]) {
            card = (MoosCardView *)subview;
            break;
        }
    }
    if (card == nil) return;
    UIStackView *avatarStrip = nil;
    UILabel *titleLabel = nil;
    UILabel *subtitleLabel = nil;
    for (UIView *subview in card.subviews) {
        if ([subview isKindOfClass:[UIStackView class]]) {
            UIStackView *stack = (UIStackView *)subview;
            if (stack.axis == UILayoutConstraintAxisHorizontal && stack.spacing < 0) avatarStrip = stack;
        }
        if ([subview isKindOfClass:[UILabel class]]) {
            UILabel *label = (UILabel *)subview;
            if (label.tag == 4101) titleLabel = label;
            if (label.tag == 4102) subtitleLabel = label;
        }
    }
    if (avatarStrip == nil || titleLabel == nil || subtitleLabel == nil) return;

    for (UIView *old in avatarStrip.arrangedSubviews) {
        [avatarStrip removeArrangedSubview:old];
        [old removeFromSuperview];
    }
    NSUInteger memberCount = self.members.count;
    NSUInteger onlineCount = 0;
    NSUInteger pendingCount = 0;
    for (NSDictionary *member in self.members) {
        NSString *status = MoosString(member[@"status"]);
        if ([status isEqualToString:@"invited"]) {
            pendingCount += 1;
        } else if (MoosBool(member[@"online"])) {
            onlineCount += 1;
        }
    }
    NSUInteger visible = MIN(memberCount, (NSUInteger)4);
    for (NSUInteger index = 0; index < visible; index += 1) {
        NSDictionary *member = self.members[index];
        NSString *name = MoosString(member[@"name"]);
        if (name.length == 0) name = @"成员";
        NSString *colorHex = MoosString(member[@"color"]);
        if (colorHex.length == 0) colorHex = MoosString(member[@"avatarColor"]);
        MoosAvatarView *avatar = [[MoosAvatarView alloc] initWithName:name colorHex:(colorHex.length > 0 ? colorHex : nil) diameter:34];
        avatar.layer.borderWidth = 2;
        avatar.layer.borderColor = MoosColor(kMoosCard).CGColor;
        avatar.layer.cornerRadius = 17;
        avatar.layer.masksToBounds = YES;
        [avatarStrip addArrangedSubview:avatar];
    }
    NSUInteger overflow = memberCount > 4 ? memberCount - 4 : 0;
    if (overflow > 0) {
        UILabel *more = [MoosUI labelWithText:[NSString stringWithFormat:@"+%lu", (unsigned long)overflow]
                                          font:[MoosTheme auxFont]
                                         color:MoosColor(kMoosInk2)];
        more.textAlignment = NSTextAlignmentCenter;
        more.backgroundColor = MoosColor(kMoosOat);
        more.layer.cornerRadius = 17;
        more.layer.masksToBounds = YES;
        more.translatesAutoresizingMaskIntoConstraints = NO;
        [more.widthAnchor constraintEqualToConstant:34].active = YES;
        [more.heightAnchor constraintEqualToConstant:34].active = YES;
        [avatarStrip addArrangedSubview:more];
    }
    if (visible == 0) {
        UILabel *placeholder = [MoosUI labelWithText:@"—" font:[MoosTheme auxFont] color:MoosColor(kMoosInk3)];
        placeholder.textAlignment = NSTextAlignmentCenter;
        placeholder.backgroundColor = MoosColor(kMoosOat);
        placeholder.layer.cornerRadius = 17;
        placeholder.layer.masksToBounds = YES;
        placeholder.translatesAutoresizingMaskIntoConstraints = NO;
        [placeholder.widthAnchor constraintEqualToConstant:34].active = YES;
        [placeholder.heightAnchor constraintEqualToConstant:34].active = YES;
        [avatarStrip addArrangedSubview:placeholder];
    }

    titleLabel.text = [NSString stringWithFormat:@"%lu 位成员", (unsigned long)memberCount];
    NSMutableString *subtitle = [NSMutableString stringWithFormat:@"%lu 人在线", (unsigned long)onlineCount];
    if (pendingCount > 0) {
        [subtitle appendFormat:@" · %lu 人待加入", (unsigned long)pendingCount];
    }
    subtitleLabel.text = subtitle;
}

#pragma mark - UITableViewDataSource

- (NSInteger)tableView:(UITableView *)tableView numberOfRowsInSection:(NSInteger)section {
    (void)tableView;
    (void)section;
    return (NSInteger)self.members.count;
}

- (UITableViewCell *)tableView:(UITableView *)tableView cellForRowAtIndexPath:(NSIndexPath *)indexPath {
    MoosTeamMemberCell *cell = [tableView dequeueReusableCellWithIdentifier:@"MoosTeamMemberCell" forIndexPath:indexPath];
    [cell configureWithMember:self.members[(NSUInteger)indexPath.row]];
    return cell;
}

#pragma mark - UITableViewDelegate

- (void)tableView:(UITableView *)tableView willDisplayCell:(UITableViewCell *)cell forRowAtIndexPath:(NSIndexPath *)indexPath {
    (void)tableView;
    UIView *line = [cell.contentView viewWithTag:4103];
    if (line == nil) {
        line = [[UIView alloc] init];
        line.tag = 4103;
        line.translatesAutoresizingMaskIntoConstraints = NO;
        line.backgroundColor = MoosColor(kMoosLineSoft);
        line.userInteractionEnabled = NO;
        [cell.contentView addSubview:line];
        [NSLayoutConstraint activateConstraints:@[
            [line.leadingAnchor constraintEqualToAnchor:cell.contentView.leadingAnchor constant:72],
            [line.trailingAnchor constraintEqualToAnchor:cell.contentView.trailingAnchor constant:-16],
            [line.bottomAnchor constraintEqualToAnchor:cell.contentView.bottomAnchor],
            [line.heightAnchor constraintEqualToConstant:(1.0 / MAX(UIScreen.mainScreen.scale, 1.0))],
        ]];
    }
    line.hidden = (indexPath.row == (NSInteger)self.members.count - 1);
}

@end

NS_ASSUME_NONNULL_END
