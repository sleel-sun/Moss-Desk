//
//  MainTabBarController.m
//  MossDesk
//
//  Programmatic five-tab shell with a custom paper tab bar (no storyboard,
//  no WebView). Selected tab uses forest green with a soft-green capsule
//  behind the SF Symbol icon; the unread count is a coral badge on 会话.
//

#import "MainTabBarController.h"
#import "MoosCommon.h"
#import "MoosTheme.h"
#import "MoosUI.h"
#import "MoosStore.h"
#import "InboxViewController.h"
#import "ConversationViewController.h"
#import "ContactsViewController.h"
#import "KnowledgeViewController.h"
#import "AnalyticsViewController.h"
#import "MeViewController.h"

static CGFloat const kMoosTabBarHeight = 64.0;

#pragma mark - Custom tab bar

@interface MoosTabBar : UIView
@property (nonatomic, strong) NSArray<UIButton *> *tabButtons;
@property (nonatomic, strong) NSArray<UIView *> *iconPills;
@property (nonatomic, strong) MoosBadgeView *unreadBadge;
@property (nonatomic, assign) NSUInteger selectedIndex;
@property (nonatomic, copy, nullable) void (^onSelect)(NSUInteger index);
- (void)setSelectedIndex:(NSUInteger)index animated:(BOOL)animated;
@end

@implementation MoosTabBar

- (instancetype)initWithItems:(NSArray<NSDictionary *> *)items {
    self = [super initWithFrame:CGRectZero];
    if (self) {
        self.backgroundColor = MoosColor(kMoosCard);
        self.layer.borderColor = MoosColor(kMoosLineSoft).CGColor;
        self.layer.borderWidth = 1.0 / UIScreen.mainScreen.scale;

        NSMutableArray<UIButton *> *buttons = [NSMutableArray array];
        NSMutableArray<UIView *> *pills = [NSMutableArray array];
        UIStackView *row = [[UIStackView alloc] init];
        row.axis = UILayoutConstraintAxisHorizontal;
        row.alignment = UIStackViewAlignmentFill;
        row.distribution = UIStackViewDistributionFillEqually;
        row.translatesAutoresizingMaskIntoConstraints = NO;
        [self addSubview:row];

        for (NSDictionary *item in items) {
            UIButton *button = [UIButton buttonWithType:UIButtonTypeCustom];
            button.translatesAutoresizingMaskIntoConstraints = NO;
            button.tag = buttons.count;
            [button addTarget:self action:@selector(tabTapped:) forControlEvents:UIControlEventTouchUpInside];
            button.accessibilityLabel = item[@"title"];

            UIView *pill = [[UIView alloc] init];
            pill.translatesAutoresizingMaskIntoConstraints = NO;
            pill.backgroundColor = MoosColor(kMoosForestSoft);
            pill.layer.cornerRadius = 13;
            pill.alpha = 0;
            [button addSubview:pill];
            [pills addObject:pill];

            UIImageView *icon = [[UIImageView alloc] initWithImage:MoosSymbol(item[@"symbol"], 20, UIImageSymbolWeightMedium)];
            icon.translatesAutoresizingMaskIntoConstraints = NO;
            icon.contentMode = UIViewContentModeCenter;
            icon.tintColor = MoosColor(kMoosInk3);
            icon.tag = 101;
            [button addSubview:icon];

            UILabel *label = [MoosUI labelWithText:item[@"title"] font:[UIFont systemFontOfSize:11 weight:UIFontWeightSemibold] color:MoosColor(kMoosInk3)];
            label.textAlignment = NSTextAlignmentCenter;
            label.translatesAutoresizingMaskIntoConstraints = NO;
            label.tag = 102;
            [button addSubview:label];

            [NSLayoutConstraint activateConstraints:@[
                [pill.topAnchor constraintEqualToAnchor:button.topAnchor constant:4],
                [pill.centerXAnchor constraintEqualToAnchor:button.centerXAnchor],
                [pill.widthAnchor constraintEqualToConstant:54],
                [pill.heightAnchor constraintEqualToConstant:26],
                [icon.centerXAnchor constraintEqualToAnchor:button.centerXAnchor],
                [icon.centerYAnchor constraintEqualToAnchor:pill.centerYAnchor],
                [label.topAnchor constraintEqualToAnchor:pill.bottomAnchor constant:3],
                [label.leadingAnchor constraintEqualToAnchor:button.leadingAnchor],
                [label.trailingAnchor constraintEqualToAnchor:button.trailingAnchor],
            ]];
            [row addArrangedSubview:button];
            [buttons addObject:button];
        }
        self.tabButtons = buttons;
        self.iconPills = pills;

        MoosBadgeView *badge = [[MoosBadgeView alloc] init];
        badge.translatesAutoresizingMaskIntoConstraints = NO;
        badge.count = 0;
        [buttons.firstObject addSubview:badge];
        self.unreadBadge = badge;
        UIButton *first = buttons.firstObject;
        [NSLayoutConstraint activateConstraints:@[
            [badge.centerXAnchor constraintEqualToAnchor:first.centerXAnchor constant:14],
            [badge.centerYAnchor constraintEqualToAnchor:first.topAnchor constant:17],
            [row.leadingAnchor constraintEqualToAnchor:self.leadingAnchor],
            [row.trailingAnchor constraintEqualToAnchor:self.trailingAnchor],
            [row.topAnchor constraintEqualToAnchor:self.topAnchor],
            [row.bottomAnchor constraintEqualToAnchor:self.safeAreaLayoutGuide.bottomAnchor],
        ]];
        [self setSelectedIndex:0 animated:NO];
    }
    return self;
}

- (void)tabTapped:(UIButton *)sender {
    if (self.onSelect) self.onSelect(sender.tag);
}

- (void)setSelectedIndex:(NSUInteger)index animated:(BOOL)animated {
    _selectedIndex = index;
    for (NSUInteger i = 0; i < self.tabButtons.count; i++) {
        BOOL selected = (i == index);
        UIView *pill = self.iconPills[i];
        UIButton *button = self.tabButtons[i];
        UIImageView *icon = [button viewWithTag:101];
        UILabel *label = [button viewWithTag:102];
        UIColor *color = selected ? MoosColor(kMoosForest) : MoosColor(kMoosInk3);
        icon.tintColor = color;
        label.textColor = color;
        if (animated) {
            [UIView animateWithDuration:0.18 animations:^{ pill.alpha = selected ? 1 : 0; }];
        } else {
            pill.alpha = selected ? 1 : 0;
        }
    }
}

@end

#pragma mark - Main tab bar controller

@interface MainTabBarController ()
@property (nonatomic, strong) MoosTabBar *moosTabBar;
@end

@implementation MainTabBarController

- (instancetype)init {
    self = [super initWithNibName:nil bundle:nil];
    if (self) {
        NSArray<NSDictionary *> *specs = @[
            @{ @"title": @"会话", @"symbol": @"bubble.left.and.bubble.right" },
            @{ @"title": @"联系人", @"symbol": @"person.2" },
            @{ @"title": @"知识库", @"symbol": @"books.vertical" },
            @{ @"title": @"数据", @"symbol": @"chart.bar" },
            @{ @"title": @"我的", @"symbol": @"gearshape" },
        ];
        NSMutableArray<UINavigationController *> *navs = [NSMutableArray array];
        for (NSUInteger i = 0; i < specs.count; i++) {
            UIViewController *root = [self rootControllerForIndex:i];
            UINavigationController *nav = [[UINavigationController alloc] initWithRootViewController:root];
            nav.navigationBarHidden = YES;
            [navs addObject:nav];
        }
        self.viewControllers = navs;
        self.tabBar.hidden = YES;

        MoosTabBar *tabBar = [[MoosTabBar alloc] initWithItems:specs];
        tabBar.translatesAutoresizingMaskIntoConstraints = NO;
        [self.view addSubview:tabBar];
        self.moosTabBar = tabBar;
        __weak typeof(self) weakSelf = self;
        tabBar.onSelect = ^(NSUInteger index) {
            [weakSelf setSelectedIndex:index];
        };

        NSLayoutConstraint *bottom = [tabBar.bottomAnchor constraintEqualToAnchor:self.view.bottomAnchor];
        [NSLayoutConstraint activateConstraints:@[
            [tabBar.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor],
            [tabBar.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor],
            [tabBar.heightAnchor constraintEqualToConstant:kMoosTabBarHeight],
            bottom,
        ]];
        // Keep the custom bar above the home indicator.
        self.additionalSafeAreaInsets = UIEdgeInsetsMake(0, 0, kMoosTabBarHeight, 0);

        [[NSNotificationCenter defaultCenter] addObserver:self
                                                 selector:@selector(handleStoreChanged:)
                                                     name:MOOS_STORE_CHANGED_NOTIFICATION
                                                   object:nil];
        [self refreshUnreadBadge];
    }
    return self;
}

- (void)dealloc {
    [[NSNotificationCenter defaultCenter] removeObserver:self];
}

- (UIViewController *)rootControllerForIndex:(NSUInteger)index {
    switch (index) {
        case 0: return [[InboxViewController alloc] init];
        case 1: return [[ContactsViewController alloc] init];
        case 2: return [[KnowledgeViewController alloc] init];
        case 3: return [[AnalyticsViewController alloc] init];
        default: return [[MeViewController alloc] init];
    }
}

- (void)setSelectedIndex:(NSUInteger)index {
    [super setSelectedIndex:index];
    [self.moosTabBar setSelectedIndex:index animated:YES];
}

- (void)viewDidLayoutSubviews {
    [super viewDidLayoutSubviews];
    // Pin the custom tab bar to the bottom of the safe area (home indicator).
    CGFloat inset = self.view.safeAreaInsets.bottom;
    for (NSLayoutConstraint *c in self.moosTabBar.constraints) {
        if (c.firstAttribute == NSLayoutAttributeBottom && c.firstItem == self.moosTabBar) {
            c.constant = -inset;
            break;
        }
    }
}

- (void)handleStoreChanged:(NSNotification *)notification {
    [self refreshUnreadBadge];
}

- (void)refreshUnreadBadge {
    NSInteger unread = [[MoosStore sharedStore] totalUnreadMessages];
    self.moosTabBar.unreadBadge.count = unread;
    self.tabBar.items.firstObject.badgeValue = unread > 0 ? [@(unread) stringValue] : nil;
}

- (void)openConversationWithId:(NSString *)conversationId {
    if (conversationId.length == 0) return;
    [self setSelectedIndex:0];
    UINavigationController *nav = self.viewControllers.firstObject;
    if (![nav isKindOfClass:[UINavigationController class]]) return;
    [nav popToRootViewControllerAnimated:NO];
    UIViewController *top = nav.topViewController;
    if ([top isKindOfClass:[ConversationViewController class]] &&
        [[(ConversationViewController *)top conversationId] isEqualToString:conversationId]) {
        return;
    }
    ConversationViewController *detail = [[ConversationViewController alloc] initWithConversationId:conversationId];
    [nav pushViewController:detail animated:YES];
}

@end
