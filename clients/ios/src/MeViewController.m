//
//  MeViewController.m
//  MossDesk
//
//  Tab 5 root — 「我的」. Profile header card with the moss. wordmark,
//  grouped settings list (工作区 · 团队 / 通知 / 账号 / 服务器), push
//  controls wired to MoosPushManager and the logout flow.
//

#import "MeViewController.h"

#import "MoosUI.h"
#import "MoosStore.h"
#import "MoosApi.h"
#import "MoosPushManager.h"

#import "TeamViewController.h"
#import "AutomationsViewController.h"
#import "CannedViewController.h"
#import "ProfileEditViewController.h"
#import "PasswordViewController.h"
#import "ServerViewController.h"

NS_ASSUME_NONNULL_BEGIN

#pragma mark - Small helpers

/// Inset hairline used between grouped rows. `inset` = leading offset, the
/// line runs to the trailing card edge.
static UIView *MeSeparator(CGFloat inset) {
    UIView *wrap = [[UIView alloc] init];
    wrap.translatesAutoresizingMaskIntoConstraints = NO;
    CGFloat hairline = 1.0 / MAX(UIScreen.mainScreen.scale, 1.0);
    [wrap.heightAnchor constraintEqualToConstant:hairline].active = YES;
    UIView *line = [[UIView alloc] init];
    line.translatesAutoresizingMaskIntoConstraints = NO;
    line.backgroundColor = MoosColor(kMoosLineSoft);
    line.userInteractionEnabled = NO;
    [wrap addSubview:line];
    [NSLayoutConstraint activateConstraints:@[
        [line.leadingAnchor constraintEqualToAnchor:wrap.leadingAnchor constant:inset],
        [line.trailingAnchor constraintEqualToAnchor:wrap.trailingAnchor],
        [line.topAnchor constraintEqualToAnchor:wrap.topAnchor],
        [line.bottomAnchor constraintEqualToAnchor:wrap.bottomAnchor],
    ]];
    return wrap;
}

/// Card with a clipping inner stack so row highlights respect the 16pt corners
/// while the outer card keeps its soft shadow.
static UIView *MeCardWithItems(NSArray<UIView *> *items) {
    MoosCardView *card = [[MoosCardView alloc] init];
    UIView *clip = [[UIView alloc] init];
    clip.translatesAutoresizingMaskIntoConstraints = NO;
    clip.layer.cornerRadius = kMoosRadiusCard;
    clip.layer.masksToBounds = YES;
    [card addSubview:clip];
    UIStackView *stack = [MoosUI stackWithViews:items axis:UILayoutConstraintAxisVertical spacing:0];
    [clip addSubview:stack];
    [NSLayoutConstraint activateConstraints:@[
        [clip.leadingAnchor constraintEqualToAnchor:card.leadingAnchor],
        [clip.trailingAnchor constraintEqualToAnchor:card.trailingAnchor],
        [clip.topAnchor constraintEqualToAnchor:card.topAnchor],
        [clip.bottomAnchor constraintEqualToAnchor:card.bottomAnchor],
        [stack.leadingAnchor constraintEqualToAnchor:clip.leadingAnchor],
        [stack.trailingAnchor constraintEqualToAnchor:clip.trailingAnchor],
        [stack.topAnchor constraintEqualToAnchor:clip.topAnchor],
        [stack.bottomAnchor constraintEqualToAnchor:clip.bottomAnchor],
    ]];
    return card;
}

static UILabel *MeGroupTitle(NSString *title) {
    UILabel *label = [MoosUI labelWithText:nil font:[MoosTheme kickerFont] color:MoosColor(kMoosInk3)];
    label.attributedText = [MoosTheme kicker:title color:MoosColor(kMoosInk3)];
    return label;
}

/// Kicker row rendered inside a card (e.g. 「推送状态」).
static UIView *MeStatusKickerRow(NSString *title) {
    UIView *wrap = [[UIView alloc] init];
    wrap.translatesAutoresizingMaskIntoConstraints = NO;
    [wrap.heightAnchor constraintEqualToConstant:36].active = YES;
    UILabel *label = [MoosUI labelWithText:nil font:[MoosTheme kickerFont] color:MoosColor(kMoosInk3)];
    label.attributedText = [MoosTheme kicker:title color:MoosColor(kMoosInk3)];
    [wrap addSubview:label];
    [NSLayoutConstraint activateConstraints:@[
        [label.leadingAnchor constraintEqualToAnchor:wrap.leadingAnchor constant:14],
        [label.centerYAnchor constraintEqualToAnchor:wrap.centerYAnchor],
    ]];
    return wrap;
}

/// 「moss.」 wordmark — Georgia bold with a coral dot (docs/NATIVE_APP_CONTRACT §3.2).
static NSAttributedString *MeBrandWordmark(void) {
    UIFont *serif = [UIFont fontWithName:@"Georgia-Bold" size:26];
    if (serif == nil) serif = [UIFont boldSystemFontOfSize:26];
    NSMutableAttributedString *text = [[NSMutableAttributedString alloc] initWithString:@"moss" attributes:@{
        NSFontAttributeName: serif,
        NSForegroundColorAttributeName: MoosColor(kMoosInk),
    }];
    [text appendAttributedString:[[NSAttributedString alloc] initWithString:@"." attributes:@{
        NSFontAttributeName: serif,
        NSForegroundColorAttributeName: MoosColor(kMoosCoral),
    }]];
    return text;
}

static NSString *MeHostFromURL(NSString * _Nullable urlString) {
    NSString *raw = urlString ?: @"";
    NSURLComponents *components = [NSURLComponents componentsWithString:raw];
    NSString *host = components.host;
    if (host.length == 0) return raw.length > 0 ? raw : @"—";
    if (components.port != nil) return [NSString stringWithFormat:@"%@:%@", host, components.port];
    return host;
}

static NSString *MeTruncatedKey(NSString *key) {
    if (key.length == 0) return @"—";
    if (key.length <= 16) return key;
    return [NSString stringWithFormat:@"%@…%@", [key substringToIndex:8], [key substringFromIndex:key.length - 6]];
}

#pragma mark - MeRowView

typedef NS_ENUM(NSInteger, MeRowKind) {
    MeRowKindNavigation = 0,
    MeRowKindAction,
    MeRowKindDanger,
};

/// Tappable settings row: tinted icon circle, title, optional trailing detail
/// and chevron. `onTap` is invoked on touch-up inside (and by VoiceOver).
@interface MeRowView : UIControl

@property (nonatomic, strong, readonly) UILabel *titleLabel;
@property (nonatomic, strong, readonly) UILabel *detailLabel;
@property (nonatomic, strong, readonly, nullable) UISwitch *toggle;
@property (nonatomic, copy, nullable) void (^onTap)(void);
@property (nonatomic, assign) BOOL tappable;

- (instancetype)initWithSymbol:(NSString *)symbol
                         title:(NSString *)title
                        detail:(nullable NSString *)detail
                          tint:(UIColor *)tint
                    background:(UIColor *)background
                          kind:(MeRowKind)kind;

/// Row hosting a UISwitch as its trailing accessory (the switch stays
/// interactive; the row itself does not highlight or act on taps).
- (instancetype)initWithSymbol:(NSString *)symbol title:(NSString *)title toggle:(UISwitch *)toggle;

- (void)setDetailText:(nullable NSString *)detail;

@end

@implementation MeRowView

- (instancetype)initWithSymbol:(NSString *)symbol
                         title:(NSString *)title
                        detail:(nullable NSString *)detail
                          tint:(UIColor *)tint
                    background:(UIColor *)background
                          kind:(MeRowKind)kind {
    self = [super initWithFrame:CGRectZero];
    if (self) {
        self.translatesAutoresizingMaskIntoConstraints = NO;
        self.backgroundColor = [UIColor clearColor];
        _tappable = YES;
        [self.heightAnchor constraintEqualToConstant:52].active = YES;

        UIView *circle = [[UIView alloc] init];
        circle.translatesAutoresizingMaskIntoConstraints = NO;
        circle.backgroundColor = background;
        circle.layer.cornerRadius = 15;
        circle.layer.masksToBounds = YES;
        circle.userInteractionEnabled = NO;
        [self addSubview:circle];

        UIImageView *icon = [[UIImageView alloc] initWithImage:MoosSymbol(symbol, 14, UIImageSymbolWeightSemibold)];
        icon.translatesAutoresizingMaskIntoConstraints = NO;
        icon.tintColor = tint;
        icon.contentMode = UIViewContentModeScaleAspectFit;
        [circle addSubview:icon];

        _titleLabel = [MoosUI labelWithText:title
                                       font:[MoosTheme listPrimaryFont]
                                      color:(kind == MeRowKindDanger ? MoosColor(kMoosRed) : MoosColor(kMoosInk))];
        _titleLabel.userInteractionEnabled = NO;
        [_titleLabel setContentCompressionResistancePriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];
        [_titleLabel setContentHuggingPriority:(UILayoutPriority)251 forAxis:UILayoutConstraintAxisHorizontal];
        [self addSubview:_titleLabel];

        NSMutableArray<NSLayoutConstraint *> *constraints = [NSMutableArray array];
        [constraints addObjectsFromArray:@[
            [circle.leadingAnchor constraintEqualToAnchor:self.leadingAnchor constant:14],
            [circle.centerYAnchor constraintEqualToAnchor:self.centerYAnchor],
            [circle.widthAnchor constraintEqualToConstant:30],
            [circle.heightAnchor constraintEqualToConstant:30],
            [icon.centerXAnchor constraintEqualToAnchor:circle.centerXAnchor],
            [icon.centerYAnchor constraintEqualToAnchor:circle.centerYAnchor],
            [_titleLabel.leadingAnchor constraintEqualToAnchor:circle.trailingAnchor constant:12],
            [_titleLabel.centerYAnchor constraintEqualToAnchor:self.centerYAnchor],
        ]];

        UIImageView *chevron = nil;
        if (kind == MeRowKindNavigation) {
            chevron = [[UIImageView alloc] initWithImage:MoosSymbol(@"chevron.right", 12, UIImageSymbolWeightSemibold)];
            chevron.translatesAutoresizingMaskIntoConstraints = NO;
            chevron.tintColor = MoosColor(kMoosInk4);
            chevron.contentMode = UIViewContentModeScaleAspectFit;
            chevron.userInteractionEnabled = NO;
            [self addSubview:chevron];
            [constraints addObjectsFromArray:@[
                [chevron.trailingAnchor constraintEqualToAnchor:self.trailingAnchor constant:-14],
                [chevron.centerYAnchor constraintEqualToAnchor:self.centerYAnchor],
                [chevron.widthAnchor constraintEqualToConstant:12],
                [chevron.heightAnchor constraintEqualToConstant:12],
                [_titleLabel.trailingAnchor constraintLessThanOrEqualToAnchor:chevron.leadingAnchor constant:-8],
            ]];
        } else {
            [constraints addObject:[_titleLabel.trailingAnchor constraintLessThanOrEqualToAnchor:self.trailingAnchor constant:-14]];
        }

        _detailLabel = [MoosUI labelWithText:detail font:[MoosTheme auxFont] color:MoosColor(kMoosInk3)];
        _detailLabel.textAlignment = NSTextAlignmentRight;
        _detailLabel.hidden = (detail.length == 0);
        _detailLabel.userInteractionEnabled = NO;
        [_detailLabel setContentCompressionResistancePriority:(UILayoutPriority)750 forAxis:UILayoutConstraintAxisHorizontal];
        [_detailLabel setContentHuggingPriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];
        [self addSubview:_detailLabel];
        if (chevron != nil) {
            [constraints addObjectsFromArray:@[
                [_detailLabel.trailingAnchor constraintEqualToAnchor:chevron.leadingAnchor constant:-6],
                [_detailLabel.leadingAnchor constraintGreaterThanOrEqualToAnchor:_titleLabel.trailingAnchor constant:8],
                [_detailLabel.centerYAnchor constraintEqualToAnchor:self.centerYAnchor],
            ]];
        } else {
            [constraints addObjectsFromArray:@[
                [_detailLabel.trailingAnchor constraintEqualToAnchor:self.trailingAnchor constant:-14],
                [_detailLabel.leadingAnchor constraintGreaterThanOrEqualToAnchor:_titleLabel.trailingAnchor constant:8],
                [_detailLabel.centerYAnchor constraintEqualToAnchor:self.centerYAnchor],
            ]];
        }
        [NSLayoutConstraint activateConstraints:constraints];

        self.isAccessibilityElement = YES;
        self.accessibilityTraits = UIAccessibilityTraitButton;
        NSString *detailText = detail.length > 0 ? detail : @"";
        self.accessibilityLabel = detailText.length > 0
            ? [NSString stringWithFormat:@"%@，%@", title, detailText]
            : title;
    }
    return self;
}

- (instancetype)initWithSymbol:(NSString *)symbol title:(NSString *)title toggle:(UISwitch *)toggle {
    self = [self initWithSymbol:symbol
                          title:title
                         detail:nil
                           tint:MoosColor(kMoosForest)
                     background:MoosColor(kMoosForestSoft)
                           kind:MeRowKindAction];
    if (self) {
        _toggle = toggle;
        _tappable = NO;
        self.isAccessibilityElement = NO;
        self.accessibilityTraits = UIAccessibilityTraitNone;
        toggle.translatesAutoresizingMaskIntoConstraints = NO;
        toggle.onTintColor = MoosColor(kMoosForest);
        [self addSubview:toggle];
        [NSLayoutConstraint activateConstraints:@[
            [toggle.trailingAnchor constraintEqualToAnchor:self.trailingAnchor constant:-12],
            [toggle.centerYAnchor constraintEqualToAnchor:self.centerYAnchor],
            [_titleLabel.trailingAnchor constraintLessThanOrEqualToAnchor:toggle.leadingAnchor constant:-8],
        ]];
    }
    return self;
}

- (void)setDetailText:(nullable NSString *)detail {
    self.detailLabel.text = detail;
    self.detailLabel.hidden = (detail.length == 0);
    NSString *title = self.titleLabel.text ?: @"";
    self.accessibilityLabel = detail.length > 0
        ? [NSString stringWithFormat:@"%@，%@", title, detail]
        : title;
}

- (void)setEnabled:(BOOL)enabled {
    [super setEnabled:enabled];
    self.alpha = enabled ? 1.0f : 0.55f;
}

- (void)setHighlighted:(BOOL)highlighted {
    [super setHighlighted:highlighted];
    if (self.tappable) {
        self.backgroundColor = highlighted ? MoosColor(kMoosOat) : [UIColor clearColor];
    }
}

- (BOOL)beginTracking:(UITouch *)touch withEvent:(UIEvent *)event {
    if (!self.enabled || !self.tappable) return NO;
    self.highlighted = YES;
    return YES;
}

- (BOOL)continueTracking:(UITouch *)touch withEvent:(UIEvent *)event {
    self.highlighted = CGRectContainsPoint(self.bounds, [touch locationInView:self]);
    return YES;
}

- (void)endTracking:(UITouch *)touch withEvent:(UIEvent *)event {
    BOOL inside = CGRectContainsPoint(self.bounds, [touch locationInView:self]);
    self.highlighted = NO;
    if (inside && self.enabled && self.tappable) {
        if (self.onTap) self.onTap();
    }
}

- (void)cancelTrackingWithEvent:(nullable UIEvent *)event {
    self.highlighted = NO;
}

- (BOOL)accessibilityActivate {
    if (self.tappable && self.enabled && self.onTap) {
        self.onTap();
        return YES;
    }
    return NO;
}

@end

#pragma mark - MeStatusRow

/// Non-interactive status line inside the push card: muted title on the left,
/// value right-aligned (wraps when long, e.g. the last error message).
@interface MeStatusRow : UIView

@property (nonatomic, strong, readonly) UILabel *valueLabel;

- (instancetype)initWithTitle:(NSString *)title;
- (void)setValue:(NSString *)value color:(UIColor *)color mono:(BOOL)mono;

@end

@implementation MeStatusRow

- (instancetype)initWithTitle:(NSString *)title {
    self = [super initWithFrame:CGRectZero];
    if (self) {
        self.translatesAutoresizingMaskIntoConstraints = NO;
        [self.heightAnchor constraintGreaterThanOrEqualToConstant:36].active = YES;

        UILabel *titleLabel = [MoosUI labelWithText:title font:[MoosTheme auxFont] color:MoosColor(kMoosInk3)];
        titleLabel.userInteractionEnabled = NO;
        [titleLabel setContentCompressionResistancePriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];
        [titleLabel setContentHuggingPriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];
        [self addSubview:titleLabel];

        _valueLabel = [MoosUI wrappingLabelWithText:@"" font:[MoosTheme auxFont] color:MoosColor(kMoosInk2)];
        _valueLabel.textAlignment = NSTextAlignmentRight;
        _valueLabel.userInteractionEnabled = NO;
        [_valueLabel setContentCompressionResistancePriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisVertical];
        [self addSubview:_valueLabel];

        [NSLayoutConstraint activateConstraints:@[
            [titleLabel.leadingAnchor constraintEqualToAnchor:self.leadingAnchor constant:14],
            [titleLabel.centerYAnchor constraintEqualToAnchor:self.centerYAnchor],
            [_valueLabel.trailingAnchor constraintEqualToAnchor:self.trailingAnchor constant:-14],
            [_valueLabel.topAnchor constraintEqualToAnchor:self.topAnchor constant:10],
            [_valueLabel.bottomAnchor constraintEqualToAnchor:self.bottomAnchor constant:-10],
            [_valueLabel.leadingAnchor constraintGreaterThanOrEqualToAnchor:titleLabel.trailingAnchor constant:12],
        ]];
    }
    return self;
}

- (void)setValue:(NSString *)value color:(UIColor *)color mono:(BOOL)mono {
    self.valueLabel.text = value ?: @"";
    self.valueLabel.textColor = color;
    self.valueLabel.font = mono ? [MoosTheme monoSmallFont] : [MoosTheme auxFont];
}

@end

#pragma mark - MeViewController

@interface MeViewController ()

@property (nonatomic, strong) MoosTopBar *topBar;
@property (nonatomic, strong) UIScrollView *scrollView;
@property (nonatomic, strong) UIStackView *stack;

// Header
@property (nonatomic, strong) MoosAvatarView *avatarView;
@property (nonatomic, strong) UILabel *nameLabel;
@property (nonatomic, strong) UILabel *emailLabel;
@property (nonatomic, strong) MoosPillLabel *rolePill;
@property (nonatomic, strong) UILabel *workspaceLabel;
@property (nonatomic, strong) MoosPillLabel *planPill;

// Workspace / team group
@property (nonatomic, strong) MeRowView *switchWorkspaceRow;
@property (nonatomic, strong) UIView *switchWorkspaceItem;
@property (nonatomic, strong) MeRowView *teamRow;
@property (nonatomic, strong) MeRowView *automationsRow;
@property (nonatomic, strong) MeRowView *cannedRow;

// Notifications group
@property (nonatomic, strong) UISwitch *pushSwitch;
@property (nonatomic, strong) MeRowView *testRow;
@property (nonatomic, strong) MeStatusRow *pushStatusRow;
@property (nonatomic, strong) MeStatusRow *pushConnectionRow;
@property (nonatomic, strong) MeStatusRow *pushPermissionRow;
@property (nonatomic, strong) MeStatusRow *pushAPNsRow;
@property (nonatomic, strong) MeStatusRow *pushDeviceNameRow;
@property (nonatomic, strong) MeStatusRow *pushDeviceKeyRow;
@property (nonatomic, strong) MeStatusRow *lastTestRow;
@property (nonatomic, strong) MeStatusRow *pushErrorRow;
@property (nonatomic, strong) UIView *lastTestItem;
@property (nonatomic, strong) UIView *pushErrorItem;
@property (nonatomic, strong) UIView *pushHintItem;
@property (nonatomic, assign) BOOL pushToggleBusy;
@property (nonatomic, assign) BOOL testInFlight;

// Account group
@property (nonatomic, strong) MeRowView *profileRow;
@property (nonatomic, strong) MeRowView *passwordRow;
@property (nonatomic, strong) MeRowView *logoutRow;

// Server group
@property (nonatomic, strong) MeRowView *serverRow;
@property (nonatomic, strong) MeRowView *versionRow;
@property (nonatomic, strong) MeRowView *licenseRow;
@property (nonatomic, strong) MeRowView *aboutRow;

// Busy overlay (logout / workspace switch)
@property (nonatomic, strong, nullable) UIView *busyOverlay;
@property (nonatomic, strong, nullable) UIActivityIndicatorView *busySpinner;

@end

@implementation MeViewController

- (instancetype)init {
    self = [super initWithNibName:nil bundle:nil];
    if (self) {
        self.title = @"我的";
    }
    return self;
}

- (void)dealloc {
    [[NSNotificationCenter defaultCenter] removeObserver:self];
}

- (void)viewDidLoad {
    [super viewDidLoad];
    self.view.backgroundColor = MoosColor(kMoosPaper);

    self.topBar = [[MoosTopBar alloc] initWithTitle:@"我的" subtitle:nil large:YES];
    [self.view addSubview:self.topBar];

    self.scrollView = [[UIScrollView alloc] init];
    self.scrollView.translatesAutoresizingMaskIntoConstraints = NO;
    self.scrollView.backgroundColor = MoosColor(kMoosPaper);
    self.scrollView.alwaysBounceVertical = YES;
    self.scrollView.showsVerticalScrollIndicator = NO;
    [self.view addSubview:self.scrollView];

    self.stack = [MoosUI stackWithViews:@[] axis:UILayoutConstraintAxisVertical spacing:8];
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

    [self buildContent];
    [self refreshHeader];
    [self refreshPushState];

    NSNotificationCenter *center = [NSNotificationCenter defaultCenter];
    [center addObserver:self selector:@selector(storeChanged:) name:MOOS_STORE_CHANGED_NOTIFICATION object:nil];
    [center addObserver:self selector:@selector(pushStateChanged:) name:MOOS_PUSH_STATE_NOTIFICATION object:nil];
    [center addObserver:self selector:@selector(pushTestEvent:) name:MoosStorePushTestEventNotification object:nil];

    MoosStore *store = [MoosStore sharedStore];
    if (!store.loaded) {
        __weak typeof(self) weakSelf = self;
        [store loadBootstrapWithCompletion:^(NSError * _Nullable error) {
            (void)error;
            [weakSelf refreshHeader];
        }];
    }
}

- (void)viewWillAppear:(BOOL)animated {
    [super viewWillAppear:animated];
    [self refreshHeader];
    [self refreshPushState];
    MoosPushManager *push = [MoosPushManager sharedManager];
    if (push.registered) {
        [push refreshStatusWithCompletion:nil];
    }
}

#pragma mark - Content

- (void)buildContent {
    __weak typeof(self) weakSelf = self;

    // ---- Header card -------------------------------------------------------
    MoosCardView *headerCard = [[MoosCardView alloc] init];

    UILabel *brandLabel = [[UILabel alloc] init];
    brandLabel.translatesAutoresizingMaskIntoConstraints = NO;
    brandLabel.attributedText = MeBrandWordmark();
    brandLabel.accessibilityLabel = @"moss.";
    UILabel *deskLabel = [MoosUI labelWithText:nil font:[MoosTheme kickerFont] color:MoosColor(kMoosInk3)];
    deskLabel.attributedText = [MoosTheme kicker:@"DESK" color:MoosColor(kMoosInk3)];
    [deskLabel setContentCompressionResistancePriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];
    [deskLabel setContentHuggingPriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];
    UIStackView *brandRow = [MoosUI stackWithViews:@[brandLabel, [MoosUI spacer], deskLabel]
                                              axis:UILayoutConstraintAxisHorizontal
                                           spacing:6];

    self.avatarView = [[MoosAvatarView alloc] initWithName:@"M" colorHex:nil diameter:56];
    self.nameLabel = [MoosUI labelWithText:@"—" font:[MoosTheme sectionTitleFont] color:MoosColor(kMoosInk)];
    [self.nameLabel setContentCompressionResistancePriority:(UILayoutPriority)750 forAxis:UILayoutConstraintAxisHorizontal];
    self.rolePill = [[MoosPillLabel alloc] initWithText:@"成员" color:MoosColor(kMoosInk3) background:MoosColor(kMoosOat)];
    UIStackView *nameRow = [MoosUI stackWithViews:@[self.nameLabel, self.rolePill]
                                             axis:UILayoutConstraintAxisHorizontal
                                          spacing:8];
    nameRow.alignment = UIStackViewAlignmentCenter;
    self.emailLabel = [MoosUI labelWithText:@"" font:[MoosTheme auxFont] color:MoosColor(kMoosInk3)];
    UIStackView *infoStack = [MoosUI stackWithViews:@[nameRow, self.emailLabel]
                                               axis:UILayoutConstraintAxisVertical
                                            spacing:4];
    infoStack.alignment = UIStackViewAlignmentLeading;
    [infoStack setContentHuggingPriority:(UILayoutPriority)1 forAxis:UILayoutConstraintAxisHorizontal];
    UIStackView *profileRow = [MoosUI stackWithViews:@[self.avatarView, infoStack]
                                                axis:UILayoutConstraintAxisHorizontal
                                             spacing:12];
    profileRow.alignment = UIStackViewAlignmentCenter;

    UIView *workspaceBox = [[UIView alloc] init];
    workspaceBox.translatesAutoresizingMaskIntoConstraints = NO;
    workspaceBox.backgroundColor = MoosColor(kMoosOat);
    workspaceBox.layer.cornerRadius = 12;
    workspaceBox.layer.masksToBounds = YES;
    UIImageView *workspaceIcon = [[UIImageView alloc] initWithImage:MoosSymbol(@"building.2", 13, UIImageSymbolWeightSemibold)];
    workspaceIcon.translatesAutoresizingMaskIntoConstraints = NO;
    workspaceIcon.tintColor = MoosColor(kMoosInk3);
    workspaceIcon.contentMode = UIViewContentModeScaleAspectFit;
    self.workspaceLabel = [MoosUI labelWithText:@"—" font:[MoosTheme bodyMediumFont] color:MoosColor(kMoosInk2)];
    [self.workspaceLabel setContentCompressionResistancePriority:(UILayoutPriority)750 forAxis:UILayoutConstraintAxisHorizontal];
    self.planPill = [[MoosPillLabel alloc] initWithText:@"入门版" color:MoosColor(kMoosInk2) background:MoosColor(kMoosCard)];
    UIStackView *workspaceStack = [MoosUI stackWithViews:@[workspaceIcon, self.workspaceLabel, [MoosUI spacer], self.planPill]
                                                    axis:UILayoutConstraintAxisHorizontal
                                                 spacing:6];
    [workspaceBox addSubview:workspaceStack];
    [NSLayoutConstraint activateConstraints:@[
        [workspaceStack.leadingAnchor constraintEqualToAnchor:workspaceBox.leadingAnchor constant:12],
        [workspaceStack.trailingAnchor constraintEqualToAnchor:workspaceBox.trailingAnchor constant:-10],
        [workspaceStack.topAnchor constraintEqualToAnchor:workspaceBox.topAnchor constant:8],
        [workspaceStack.bottomAnchor constraintEqualToAnchor:workspaceBox.bottomAnchor constant:-8],
        [workspaceIcon.widthAnchor constraintEqualToConstant:14],
        [workspaceIcon.heightAnchor constraintEqualToConstant:14],
    ]];

    UIStackView *headerStack = [MoosUI stackWithViews:@[brandRow, profileRow, workspaceBox]
                                                 axis:UILayoutConstraintAxisVertical
                                              spacing:12];
    [headerStack setCustomSpacing:14 afterView:brandRow];
    [headerCard addSubview:headerStack];
    [NSLayoutConstraint activateConstraints:@[
        [headerStack.leadingAnchor constraintEqualToAnchor:headerCard.leadingAnchor constant:kMoosCardPadding],
        [headerStack.trailingAnchor constraintEqualToAnchor:headerCard.trailingAnchor constant:-kMoosCardPadding],
        [headerStack.topAnchor constraintEqualToAnchor:headerCard.topAnchor constant:14],
        [headerStack.bottomAnchor constraintEqualToAnchor:headerCard.bottomAnchor constant:-14],
    ]];

    [self.stack addArrangedSubview:headerCard];
    [self.stack setCustomSpacing:20 afterView:headerCard];

    // ---- Group 1: 工作区 · 团队 --------------------------------------------
    [self addGroupTitle:@"工作区 · 团队"];

    self.switchWorkspaceRow = [[MeRowView alloc] initWithSymbol:@"arrow.left.arrow.right"
                                                          title:@"切换工作区"
                                                         detail:@"当前工作区"
                                                           tint:MoosColor(kMoosInk2)
                                                     background:MoosColor(kMoosOat)
                                                           kind:MeRowKindNavigation];
    self.switchWorkspaceRow.onTap = ^{ [weakSelf switchWorkspaceTapped]; };
    self.switchWorkspaceItem = [MoosUI stackWithViews:@[self.switchWorkspaceRow, MeSeparator(58)]
                                                 axis:UILayoutConstraintAxisVertical
                                              spacing:0];
    self.switchWorkspaceItem.hidden = YES;

    self.teamRow = [[MeRowView alloc] initWithSymbol:@"person.2"
                                               title:@"团队成员"
                                              detail:@"—"
                                                tint:MoosColor(kMoosForest)
                                          background:MoosColor(kMoosForestSoft)
                                                kind:MeRowKindNavigation];
    self.teamRow.onTap = ^{ [weakSelf openTeam]; };

    self.automationsRow = [[MeRowView alloc] initWithSymbol:@"bolt.fill"
                                                      title:@"自动化"
                                                     detail:@"—"
                                                       tint:MoosColor(kMoosCoral)
                                                 background:MoosColor(kMoosCoralSoft)
                                                       kind:MeRowKindNavigation];
    self.automationsRow.onTap = ^{ [weakSelf openAutomations]; };

    self.cannedRow = [[MeRowView alloc] initWithSymbol:@"text.bubble"
                                                 title:@"快捷回复管理"
                                                detail:@"—"
                                                  tint:MoosColor(kMoosGold)
                                            background:MoosColor(kMoosGoldSoft)
                                                  kind:MeRowKindNavigation];
    self.cannedRow.onTap = ^{ [weakSelf openCanned]; };

    UIView *workspaceCard = MeCardWithItems(@[
        self.switchWorkspaceItem,
        self.teamRow,
        MeSeparator(58),
        self.automationsRow,
        MeSeparator(58),
        self.cannedRow,
    ]);
    [self.stack addArrangedSubview:workspaceCard];
    [self.stack setCustomSpacing:20 afterView:workspaceCard];

    // ---- Group 2: 通知 -----------------------------------------------------
    [self addGroupTitle:@"通知"];

    self.pushSwitch = [[UISwitch alloc] init];
    self.pushSwitch.onTintColor = MoosColor(kMoosForest);
    [self.pushSwitch addTarget:self action:@selector(pushSwitchChanged:) forControlEvents:UIControlEventValueChanged];
    MeRowView *pushSwitchRow = [[MeRowView alloc] initWithSymbol:@"bell" title:@"接收新消息通知" toggle:self.pushSwitch];

    self.testRow = [[MeRowView alloc] initWithSymbol:@"paperplane"
                                              title:@"发送测试通知"
                                             detail:@"向在线设备发送一条测试消息"
                                               tint:MoosColor(kMoosForest)
                                         background:MoosColor(kMoosForestSoft)
                                               kind:MeRowKindAction];
    self.testRow.onTap = ^{ [weakSelf sendTestNotification]; };

    self.pushStatusRow = [[MeStatusRow alloc] initWithTitle:@"当前状态"];
    self.pushConnectionRow = [[MeStatusRow alloc] initWithTitle:@"连接状态"];
    self.pushPermissionRow = [[MeStatusRow alloc] initWithTitle:@"系统通知"];
    self.pushAPNsRow = [[MeStatusRow alloc] initWithTitle:@"APNs"];
    self.pushDeviceNameRow = [[MeStatusRow alloc] initWithTitle:@"设备名称"];
    self.pushDeviceKeyRow = [[MeStatusRow alloc] initWithTitle:@"设备标识"];
    self.lastTestRow = [[MeStatusRow alloc] initWithTitle:@"最近测试通知"];
    self.pushErrorRow = [[MeStatusRow alloc] initWithTitle:@"最近错误"];

    UILabel *hintLabel = [MoosUI wrappingLabelWithText:@"服务端尚未配置 APNs，退到后台后可能收不到系统通知；应用在前台时仍会收到消息提醒。"
                                                  font:[MoosTheme smallFont]
                                                 color:MoosColor(kMoosInk3)];
    UIView *hintBox = [[UIView alloc] init];
    hintBox.translatesAutoresizingMaskIntoConstraints = NO;
    [hintBox addSubview:hintLabel];
    [NSLayoutConstraint activateConstraints:@[
        [hintLabel.leadingAnchor constraintEqualToAnchor:hintBox.leadingAnchor constant:14],
        [hintLabel.trailingAnchor constraintEqualToAnchor:hintBox.trailingAnchor constant:-14],
        [hintLabel.topAnchor constraintEqualToAnchor:hintBox.topAnchor constant:10],
        [hintLabel.bottomAnchor constraintEqualToAnchor:hintBox.bottomAnchor constant:-12],
    ]];

    self.lastTestItem = [MoosUI stackWithViews:@[MeSeparator(14), self.lastTestRow]
                                          axis:UILayoutConstraintAxisVertical
                                       spacing:0];
    self.lastTestItem.hidden = YES;
    self.pushErrorItem = [MoosUI stackWithViews:@[MeSeparator(14), self.pushErrorRow]
                                           axis:UILayoutConstraintAxisVertical
                                        spacing:0];
    self.pushErrorItem.hidden = YES;
    self.pushHintItem = [MoosUI stackWithViews:@[MeSeparator(14), hintBox]
                                          axis:UILayoutConstraintAxisVertical
                                       spacing:0];
    self.pushHintItem.hidden = YES;

    UIView *pushCard = MeCardWithItems(@[
        pushSwitchRow,
        MeSeparator(56),
        self.testRow,
        MeSeparator(14),
        MeStatusKickerRow(@"推送状态"),
        self.pushStatusRow,
        MeSeparator(14),
        self.pushConnectionRow,
        MeSeparator(14),
        self.pushPermissionRow,
        MeSeparator(14),
        self.pushAPNsRow,
        MeSeparator(14),
        self.pushDeviceNameRow,
        MeSeparator(14),
        self.pushDeviceKeyRow,
        self.lastTestItem,
        self.pushErrorItem,
        self.pushHintItem,
    ]);
    [self.stack addArrangedSubview:pushCard];
    [self.stack setCustomSpacing:20 afterView:pushCard];

    // ---- Group 3: 账号 -----------------------------------------------------
    [self addGroupTitle:@"账号"];

    self.profileRow = [[MeRowView alloc] initWithSymbol:@"person.crop.circle"
                                                  title:@"编辑资料"
                                                 detail:nil
                                                   tint:MoosColor(kMoosForest)
                                             background:MoosColor(kMoosForestSoft)
                                                   kind:MeRowKindNavigation];
    self.profileRow.onTap = ^{ [weakSelf openProfileEdit]; };

    self.passwordRow = [[MeRowView alloc] initWithSymbol:@"lock"
                                                   title:@"修改密码"
                                                  detail:nil
                                                    tint:MoosColor(kMoosGold)
                                              background:MoosColor(kMoosGoldSoft)
                                                    kind:MeRowKindNavigation];
    self.passwordRow.onTap = ^{ [weakSelf openPassword]; };

    self.logoutRow = [[MeRowView alloc] initWithSymbol:@"rectangle.portrait.and.arrow.right"
                                                 title:@"退出登录"
                                                detail:nil
                                                  tint:MoosColor(kMoosRed)
                                            background:MoosColor(kMoosRedSoft)
                                                  kind:MeRowKindDanger];
    self.logoutRow.onTap = ^{ [weakSelf confirmLogout]; };

    UIView *accountCard = MeCardWithItems(@[
        self.profileRow,
        MeSeparator(58),
        self.passwordRow,
        MeSeparator(58),
        self.logoutRow,
    ]);
    [self.stack addArrangedSubview:accountCard];
    [self.stack setCustomSpacing:20 afterView:accountCard];

    // ---- Group 4: 服务器 ---------------------------------------------------
    [self addGroupTitle:@"服务器"];

    self.serverRow = [[MeRowView alloc] initWithSymbol:@"server.rack"
                                                 title:@"服务器地址"
                                                detail:@"—"
                                                  tint:MoosColor(kMoosForest)
                                            background:MoosColor(kMoosForestSoft)
                                                  kind:MeRowKindNavigation];
    self.serverRow.onTap = ^{ [weakSelf openServer]; };

    self.versionRow = [[MeRowView alloc] initWithSymbol:@"info.circle"
                                                  title:@"版本信息"
                                                 detail:[NSString stringWithFormat:@"%@ (%@)", MOOS_APP_VERSION, MOOS_APP_BUILD]
                                                   tint:MoosColor(kMoosInk2)
                                             background:MoosColor(kMoosOat)
                                                   kind:MeRowKindAction];
    self.versionRow.tappable = NO;
    self.versionRow.isAccessibilityElement = YES;
    self.versionRow.accessibilityTraits = UIAccessibilityTraitStaticText;

    self.licenseRow = [[MeRowView alloc] initWithSymbol:@"doc.text"
                                                  title:@"开源许可"
                                                 detail:@"Apache-2.0"
                                                   tint:MoosColor(kMoosGold)
                                             background:MoosColor(kMoosGoldSoft)
                                                   kind:MeRowKindAction];
    self.licenseRow.onTap = ^{ [weakSelf showLicense]; };

    self.aboutRow = [[MeRowView alloc] initWithSymbol:@"leaf"
                                                title:@"关于"
                                               detail:MOOS_APP_NAME
                                                 tint:MoosColor(kMoosForest)
                                           background:MoosColor(kMoosForestSoft)
                                                 kind:MeRowKindAction];
    self.aboutRow.onTap = ^{ [weakSelf showAbout]; };

    UIView *serverCard = MeCardWithItems(@[
        self.serverRow,
        MeSeparator(58),
        self.versionRow,
        MeSeparator(58),
        self.licenseRow,
        MeSeparator(58),
        self.aboutRow,
    ]);
    [self.stack addArrangedSubview:serverCard];
    [self.stack setCustomSpacing:18 afterView:serverCard];

    // ---- Footer ------------------------------------------------------------
    UILabel *footer = [MoosUI wrappingLabelWithText:@"moss. · 为小团队打造的温暖客服工作台\n© 2026 Moss Desk · Apache-2.0"
                                               font:[MoosTheme smallFont]
                                              color:MoosColor(kMoosInk4)];
    footer.textAlignment = NSTextAlignmentCenter;
    [self.stack addArrangedSubview:footer];
}

- (void)addGroupTitle:(NSString *)title {
    UILabel *label = MeGroupTitle(title);
    [self.stack addArrangedSubview:label];
    [self.stack setCustomSpacing:8 afterView:label];
}

#pragma mark - Refresh

- (void)refreshHeader {
    MoosStore *store = [MoosStore sharedStore];
    NSDictionary *user = store.user ?: @{};
    NSDictionary *member = store.currentUser ?: @{};
    NSDictionary *tenant = store.tenant ?: @{};

    NSString *name = MoosString(member[@"name"]);
    if (name.length == 0) name = MoosString(user[@"name"]);
    if (name.length == 0) name = @"—";
    NSString *email = MoosString(user[@"email"]);
    if (email.length == 0) email = MoosString(member[@"email"]);
    NSString *role = MoosString(member[@"role"]);
    if (role.length == 0) role = @"agent";
    NSString *colorHex = MoosString(member[@"color"]);
    if (colorHex.length == 0) colorHex = MoosString(member[@"avatarColor"]);
    if (colorHex.length == 0) colorHex = MoosString(user[@"avatar_color"]);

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

    NSString *workspaceName = MoosString(tenant[@"name"]);
    if (workspaceName.length == 0) workspaceName = MoosString(store.workspace[@"name"]);
    if (workspaceName.length == 0) workspaceName = @"未选择工作区";
    self.workspaceLabel.text = workspaceName;
    NSString *plan = MoosString(tenant[@"plan"]);
    if (plan.length == 0) plan = MoosString(store.workspace[@"plan"]);
    if (plan.length == 0) {
        self.planPill.hidden = YES;
    } else {
        self.planPill.hidden = NO;
        [self.planPill setText:[MoosTheme planLabel:plan] color:MoosColor(kMoosInk2) background:MoosColor(kMoosCard)];
    }

    BOOL multiWorkspace = store.tenants.count > 1;
    self.switchWorkspaceItem.hidden = !multiWorkspace;
    if (multiWorkspace) {
        NSString *currentName = MoosString(store.tenant[@"name"]);
        if (currentName.length == 0) currentName = workspaceName;
        [self.switchWorkspaceRow setDetailText:currentName];
    }

    if (!store.loaded) {
        [self.teamRow setDetailText:@"—"];
        [self.automationsRow setDetailText:@"—"];
        [self.cannedRow setDetailText:@"—"];
    } else {
        [self.teamRow setDetailText:[NSString stringWithFormat:@"%lu 位成员", (unsigned long)store.team.count]];
        NSUInteger activeAutomations = 0;
        for (NSDictionary *automation in store.automations) {
            if (MoosBool(automation[@"active"])) activeAutomations += 1;
        }
        if (store.automations.count == 0) {
            [self.automationsRow setDetailText:@"未创建"];
        } else {
            [self.automationsRow setDetailText:[NSString stringWithFormat:@"%lu 个运行中", (unsigned long)activeAutomations]];
        }
        [self.cannedRow setDetailText:[NSString stringWithFormat:@"%lu 条", (unsigned long)store.canned.count]];
    }

    [self.serverRow setDetailText:MeHostFromURL(MoosCurrentServerURL())];
    [self.versionRow setDetailText:[NSString stringWithFormat:@"%@ (%@)", MOOS_APP_VERSION, MOOS_APP_BUILD]];
}

- (void)refreshPushState {
    MoosPushManager *push = [MoosPushManager sharedManager];
    if (!self.pushToggleBusy) {
        self.pushSwitch.on = push.enabled;
    }

    NSString *summary = MoosString(push.statusSummary);
    [self.pushStatusRow setValue:(summary.length > 0 ? summary : @"未开启") color:MoosColor(kMoosInk2) mono:NO];

    [self.pushConnectionRow setValue:(push.connected ? @"已连接" : @"未连接")
                               color:(push.connected ? MoosColor(kMoosForest) : MoosColor(kMoosInk3))
                                mono:NO];
    [self.pushPermissionRow setValue:(push.permissionGranted ? @"已授权" : @"未授权")
                               color:(push.permissionGranted ? MoosColor(kMoosForest) : MoosColor(kMoosInk3))
                                mono:NO];

    NSString *apnsText = @"未就绪";
    UIColor *apnsColor = MoosColor(kMoosInk3);
    if (push.apnsReady) {
        if (push.apnsConfigured) {
            apnsText = @"已就绪";
            apnsColor = MoosColor(kMoosForest);
        } else {
            apnsText = @"已就绪 · 服务端未配置";
            apnsColor = MoosColor(kMoosGold);
        }
    } else if (push.apnsConfigured) {
        apnsText = @"等待系统令牌";
    }
    [self.pushAPNsRow setValue:apnsText color:apnsColor mono:NO];

    NSString *deviceName = MoosString(push.deviceName);
    [self.pushDeviceNameRow setValue:(deviceName.length > 0 ? deviceName : @"—")
                               color:MoosColor(kMoosInk2)
                                mono:NO];
    NSString *deviceKey = MoosString(push.deviceKey);
    [self.pushDeviceKeyRow setValue:(deviceKey.length > 0 ? MeTruncatedKey(deviceKey) : @"—")
                              color:MoosColor(kMoosInk2)
                               mono:(deviceKey.length > 0)];

    NSString *lastError = MoosString(push.lastError);
    if (lastError.length > 0) {
        [self.pushErrorRow setValue:lastError color:MoosColor(kMoosRed) mono:NO];
        self.pushErrorItem.hidden = NO;
    } else {
        [self.pushErrorRow setValue:@"" color:MoosColor(kMoosRed) mono:NO];
        self.pushErrorItem.hidden = YES;
    }

    BOOL showHint = (!push.apnsConfigured && (push.registered || push.permissionGranted));
    self.pushHintItem.hidden = !showHint;
}

#pragma mark - Notifications

- (void)storeChanged:(NSNotification *)note {
    (void)note;
    [self refreshHeader];
}

- (void)pushStateChanged:(NSNotification *)note {
    (void)note;
    [self refreshPushState];
}

- (void)pushTestEvent:(NSNotification *)note {
    NSDictionary *event = MoosDict(note.userInfo[@"event"]);
    NSString *body = MoosString(event[@"body"]);
    NSString *title = MoosString(event[@"title"]);
    if (body.length == 0) body = title.length > 0 ? title : @"测试通知已送达";
    [self.lastTestRow setValue:body color:MoosColor(kMoosInk2) mono:NO];
    self.lastTestItem.hidden = NO;
    [MoosToast showMessage:@"已收到测试通知" style:MoosToastStyleInfo];
}

#pragma mark - Navigation

- (void)pushController:(UIViewController *)controller {
    UINavigationController *navigation = self.navigationController;
    if (navigation != nil) {
        [navigation pushViewController:controller animated:YES];
    } else {
        controller.modalPresentationStyle = UIModalPresentationFullScreen;
        [self presentViewController:controller animated:YES completion:nil];
    }
}

- (void)openTeam {
    [self pushController:[[TeamViewController alloc] init]];
}

- (void)openAutomations {
    [self pushController:[[AutomationsViewController alloc] init]];
}

- (void)openCanned {
    [self pushController:[[CannedViewController alloc] init]];
}

- (void)openProfileEdit {
    [self pushController:[[ProfileEditViewController alloc] init]];
}

- (void)openPassword {
    [self pushController:[[PasswordViewController alloc] init]];
}

- (void)openServer {
    [self pushController:[[ServerViewController alloc] init]];
}

#pragma mark - Workspace switch

- (void)switchWorkspaceTapped {
    MoosStore *store = [MoosStore sharedStore];
    NSArray<NSDictionary *> *tenants = store.tenants;
    if (tenants.count <= 1) return;
    NSString *currentId = MoosString(store.tenant[@"id"]);

    UIAlertController *sheet = [UIAlertController alertControllerWithTitle:@"切换工作区"
                                                                   message:@"选择要进入的工作区"
                                                            preferredStyle:UIAlertControllerStyleActionSheet];
    __weak typeof(self) weakSelf = self;
    for (NSDictionary *tenant in tenants) {
        NSString *tenantId = MoosString(tenant[@"id"]);
        if (tenantId.length == 0) continue;
        NSString *tenantName = MoosString(tenant[@"name"]);
        if (tenantName.length == 0) tenantName = @"工作区";
        BOOL isCurrent = [tenantId isEqualToString:currentId];
        NSString *actionTitle = isCurrent ? [NSString stringWithFormat:@"%@（当前）", tenantName] : tenantName;
        [sheet addAction:[UIAlertAction actionWithTitle:actionTitle style:UIAlertActionStyleDefault handler:^(UIAlertAction *action) {
            (void)action;
            if (!isCurrent) [weakSelf switchToTenant:tenantId];
        }]];
    }
    [sheet addAction:[UIAlertAction actionWithTitle:@"取消" style:UIAlertActionStyleCancel handler:nil]];
    UIPopoverPresentationController *popover = sheet.popoverPresentationController;
    if (popover != nil) {
        popover.sourceView = self.view;
        popover.sourceRect = CGRectMake(CGRectGetMidX(self.view.bounds), CGRectGetMidY(self.view.bounds), 1, 1);
        popover.permittedArrowDirections = 0;
    }
    [self presentViewController:sheet animated:YES completion:nil];
}

- (void)switchToTenant:(NSString *)tenantId {
    [self setBusy:YES];
    __weak typeof(self) weakSelf = self;
    [[MoosStore sharedStore] switchTenant:tenantId completion:^(NSError * _Nullable error) {
        __strong typeof(weakSelf) strongSelf = weakSelf;
        if (strongSelf == nil) return;
        [strongSelf setBusy:NO];
        if (error != nil) {
            [MoosToast showMessage:[MoosApi messageForError:error] style:MoosToastStyleError];
            return;
        }
        [strongSelf refreshHeader];
        [MoosToast showMessage:@"已切换工作区" style:MoosToastStyleSuccess];
    }];
}

#pragma mark - Push controls

- (void)pushSwitchChanged:(UISwitch *)sender {
    if (self.pushToggleBusy) return;
    BOOL desired = sender.on;
    self.pushToggleBusy = YES;
    sender.enabled = NO;
    __weak typeof(self) weakSelf = self;
    [[MoosPushManager sharedManager] setEnabled:desired completion:^(NSError * _Nullable error) {
        __strong typeof(weakSelf) strongSelf = weakSelf;
        if (strongSelf == nil) return;
        strongSelf.pushToggleBusy = NO;
        strongSelf.pushSwitch.enabled = YES;
        [strongSelf refreshPushState];
        if (error != nil) {
            strongSelf.pushSwitch.on = !desired;
            [strongSelf refreshPushState];
            [MoosToast showMessage:[MoosApi messageForError:error] style:MoosToastStyleError];
        } else {
            strongSelf.pushSwitch.on = desired;
        }
    }];
}

- (void)sendTestNotification {
    if (self.testInFlight) return;
    self.testInFlight = YES;
    self.testRow.enabled = NO;
    MoosPushManager *push = [MoosPushManager sharedManager];
    __weak typeof(self) weakSelf = self;
    [push sendTestNotificationWithCompletion:^(NSError * _Nullable error, NSDictionary * _Nullable delivered) {
        __strong typeof(weakSelf) strongSelf = weakSelf;
        if (strongSelf == nil) return;
        strongSelf.testInFlight = NO;
        strongSelf.testRow.enabled = YES;
        if (error != nil) {
            [MoosToast showMessage:[MoosApi messageForError:error] style:MoosToastStyleError];
            return;
        }
        NSString *message = MoosString(delivered[@"message"]);
        if (message.length == 0) {
            id streamsValue = delivered[@"streams"];
            if ([streamsValue isKindOfClass:[NSNumber class]]) {
                NSInteger streams = [(NSNumber *)streamsValue integerValue];
                NSInteger total = (NSInteger)push.devices.count;
                if (total < streams) total = streams;
                message = [NSString stringWithFormat:@"已发送测试通知（%ld 台设备在线 / 共 %ld 台）", (long)streams, (long)total];
            } else {
                message = @"测试通知已发送";
            }
        }
        [MoosToast showMessage:message style:MoosToastStyleSuccess];
    }];
}

#pragma mark - Logout

- (void)confirmLogout {
    __weak typeof(self) weakSelf = self;
    UIAlertController *alert = [UIAlertController alertControllerWithTitle:@"退出登录"
                                                                   message:@"退出后需要重新登录才能继续接收消息。"
                                                            preferredStyle:UIAlertControllerStyleAlert];
    [alert addAction:[UIAlertAction actionWithTitle:@"取消" style:UIAlertActionStyleCancel handler:nil]];
    [alert addAction:[UIAlertAction actionWithTitle:@"退出登录" style:UIAlertActionStyleDestructive handler:^(UIAlertAction *action) {
        (void)action;
        [weakSelf performLogout];
    }]];
    [self presentViewController:alert animated:YES completion:nil];
}

- (void)performLogout {
    [self setBusy:YES];
    __weak typeof(self) weakSelf = self;
    [[MoosStore sharedStore] logoutOnServerWithCompletion:^{
        __strong typeof(weakSelf) strongSelf = weakSelf;
        if (strongSelf != nil) {
            [strongSelf setBusy:NO];
        }
        [[NSNotificationCenter defaultCenter] postNotificationName:MOOS_AUTH_EXPIRED_NOTIFICATION object:nil];
    }];
}

#pragma mark - Info alerts

- (void)showLicense {
    UIAlertController *alert = [UIAlertController alertControllerWithTitle:@"开源许可"
                                                                   message:@"Moss Desk 客服工作台基于 Apache License 2.0 开源。\n\n你可以在遵守许可条款的前提下使用、修改和分发本软件。\n\n© 2026 Moss Desk"
                                                            preferredStyle:UIAlertControllerStyleAlert];
    [alert addAction:[UIAlertAction actionWithTitle:@"好" style:UIAlertActionStyleDefault handler:nil]];
    [self presentViewController:alert animated:YES completion:nil];
}

- (void)showAbout {
    NSString *host = MeHostFromURL(MoosCurrentServerURL());
    NSString *message = [NSString stringWithFormat:@"%@\n版本 %@ (%@)\n\n为小团队打造的温暖客服工作台。\n当前服务器：%@",
                         MOOS_APP_NAME, MOOS_APP_VERSION, MOOS_APP_BUILD, host];
    UIAlertController *alert = [UIAlertController alertControllerWithTitle:@"关于 Moss Desk"
                                                                   message:message
                                                            preferredStyle:UIAlertControllerStyleAlert];
    [alert addAction:[UIAlertAction actionWithTitle:@"好" style:UIAlertActionStyleDefault handler:nil]];
    [self presentViewController:alert animated:YES completion:nil];
}

#pragma mark - Busy overlay

- (void)setBusy:(BOOL)busy {
    if (busy) {
        if (self.busyOverlay == nil) {
            UIView *overlay = [[UIView alloc] init];
            overlay.translatesAutoresizingMaskIntoConstraints = NO;
            overlay.backgroundColor = MoosColor(kMoosCard);
            overlay.layer.cornerRadius = 14;
            overlay.layer.borderWidth = 1;
            overlay.layer.borderColor = MoosColor(kMoosLine).CGColor;
            overlay.layer.shadowColor = [UIColor blackColor].CGColor;
            overlay.layer.shadowOpacity = 0.08f;
            overlay.layer.shadowRadius = 12;
            overlay.layer.shadowOffset = CGSizeMake(0, 4);
            UIActivityIndicatorView *spinner = [[UIActivityIndicatorView alloc] initWithActivityIndicatorStyle:UIActivityIndicatorViewStyleMedium];
            spinner.translatesAutoresizingMaskIntoConstraints = NO;
            spinner.color = MoosColor(kMoosForest);
            spinner.hidesWhenStopped = NO;
            [overlay addSubview:spinner];
            [self.view addSubview:overlay];
            [NSLayoutConstraint activateConstraints:@[
                [overlay.centerXAnchor constraintEqualToAnchor:self.view.centerXAnchor],
                [overlay.centerYAnchor constraintEqualToAnchor:self.view.centerYAnchor],
                [overlay.widthAnchor constraintEqualToConstant:64],
                [overlay.heightAnchor constraintEqualToConstant:64],
                [spinner.centerXAnchor constraintEqualToAnchor:overlay.centerXAnchor],
                [spinner.centerYAnchor constraintEqualToAnchor:overlay.centerYAnchor],
            ]];
            self.busyOverlay = overlay;
            self.busySpinner = spinner;
        }
        self.busyOverlay.hidden = NO;
        self.busyOverlay.alpha = 0;
        [self.busySpinner startAnimating];
        [UIView animateWithDuration:0.15 animations:^{
            self.busyOverlay.alpha = 1;
        }];
        self.view.userInteractionEnabled = NO;
    } else {
        if (self.busyOverlay != nil) {
            [self.busySpinner stopAnimating];
            self.busyOverlay.hidden = YES;
        }
        self.view.userInteractionEnabled = YES;
    }
}

@end

NS_ASSUME_NONNULL_END
