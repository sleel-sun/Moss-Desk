//
//  TenantPickerViewController.m
//  MossDesk
//
//  Workspace chooser (see TenantPickerViewController.h).
//

#import "TenantPickerViewController.h"
#import "MoosCommon.h"
#import "MoosTheme.h"
#import "MoosUI.h"
#import "MoosApi.h"
#import "MoosStore.h"

@interface TenantPickerViewController ()
@property (nonatomic, copy) NSArray<NSDictionary *> *tenants;
@property (nonatomic, strong) NSMutableArray<MoosCardView *> *rowCards;
@property (nonatomic, strong) NSMutableArray<UIActivityIndicatorView *> *rowSpinners;
@property (nonatomic, strong) NSMutableArray<UIView *> *rowAccessories;
@property (nonatomic, strong) NSMutableArray<UIButton *> *rowButtons;
@property (nonatomic, copy, nullable) NSString *busyTenantId;
@end

@implementation TenantPickerViewController

- (instancetype)init {
    self = [super init];
    if (self) {
        _tenants = [MoosStore sharedStore].tenants ?: @[];
        _rowCards = [NSMutableArray array];
        _rowSpinners = [NSMutableArray array];
        _rowAccessories = [NSMutableArray array];
        _rowButtons = [NSMutableArray array];
    }
    return self;
}

- (void)viewDidLoad {
    [super viewDidLoad];
    self.view.backgroundColor = MoosColor(kMoosOat);
    [self buildUI];
}

- (UIStatusBarStyle)preferredStatusBarStyle {
    return UIStatusBarStyleDarkContent;
}

#pragma mark - UI

- (void)buildUI {
    UIView *view = self.view;
    UILayoutGuide *safe = view.safeAreaLayoutGuide;

    MoosTopBar *bar = [[MoosTopBar alloc] initWithTitle:@"选择工作区" subtitle:nil large:NO];
    bar.showBack = YES;
    bar.translatesAutoresizingMaskIntoConstraints = NO;
    __weak typeof(self) weakSelf = self;
    bar.onBack = ^{
        [weakSelf backTapped];
    };
    [view addSubview:bar];

    UIScrollView *scroll = [[UIScrollView alloc] init];
    scroll.translatesAutoresizingMaskIntoConstraints = NO;
    scroll.alwaysBounceVertical = YES;
    scroll.showsVerticalScrollIndicator = NO;
    [view addSubview:scroll];

    [NSLayoutConstraint activateConstraints:@[
        [bar.topAnchor constraintEqualToAnchor:safe.topAnchor],
        [bar.leadingAnchor constraintEqualToAnchor:view.leadingAnchor],
        [bar.trailingAnchor constraintEqualToAnchor:view.trailingAnchor],
        [bar.heightAnchor constraintEqualToConstant:52],

        [scroll.topAnchor constraintEqualToAnchor:bar.bottomAnchor],
        [scroll.leadingAnchor constraintEqualToAnchor:view.leadingAnchor],
        [scroll.trailingAnchor constraintEqualToAnchor:view.trailingAnchor],
        [scroll.bottomAnchor constraintEqualToAnchor:view.bottomAnchor],
    ]];

    UILabel *kicker = [MoosUI labelWithText:nil font:[MoosTheme kickerFont] color:MoosColor(kMoosInk3)];
    kicker.attributedText = [MoosTheme kicker:@"WORKSPACES" color:MoosColor(kMoosInk3)];

    UILabel *title = [MoosUI labelWithText:@"选择工作区" font:[MoosTheme screenTitleFont] color:MoosColor(kMoosInk)];

    NSUInteger count = self.tenants.count;
    UILabel *subtitle = [MoosUI wrappingLabelWithText:[NSString stringWithFormat:@"该账号已加入 %lu 个工作区，选择要进入的工作台。", (unsigned long)count]
                                                font:[MoosTheme auxFont]
                                               color:MoosColor(kMoosInk3)];

    UIStackView *stack = [MoosUI stackWithViews:@[kicker, title, subtitle] axis:UILayoutConstraintAxisVertical spacing:6];
    stack.alignment = UIStackViewAlignmentFill;
    stack.translatesAutoresizingMaskIntoConstraints = NO;
    [stack setCustomSpacing:14 afterView:subtitle];

    NSString *currentId = MoosString([MoosStore sharedStore].tenant[@"id"]);
    for (NSUInteger i = 0; i < count; i++) {
        NSDictionary *tenant = self.tenants[i];
        UIView *row = [self buildRowForTenant:tenant index:i isCurrent:[MoosString(tenant[@"id"]) isEqualToString:currentId]];
        [stack addArrangedSubview:row];
    }
    if (count == 0) {
        UILabel *empty = [MoosUI wrappingLabelWithText:@"该账号暂无可用工作区，请联系管理员。" font:[MoosTheme auxFont] color:MoosColor(kMoosInk3)];
        [stack addArrangedSubview:empty];
    }

    // Account footer.
    NSDictionary *user = [MoosStore sharedStore].user;
    NSString *accountText = MoosString(user[@"email"]);
    if (accountText.length == 0) accountText = MoosString(user[@"name"]);
    if (accountText.length > 0) {
        UILabel *account = [MoosUI wrappingLabelWithText:[NSString stringWithFormat:@"当前账号：%@", accountText]
                                                    font:[MoosTheme smallFont]
                                                   color:MoosColor(kMoosInk3)];
        account.textAlignment = NSTextAlignmentCenter;
        [stack addArrangedSubview:account];
    }

    [scroll addSubview:stack];
    [NSLayoutConstraint activateConstraints:@[
        [stack.topAnchor constraintEqualToAnchor:scroll.contentLayoutGuide.topAnchor constant:20],
        [stack.leadingAnchor constraintEqualToAnchor:scroll.frameLayoutGuide.leadingAnchor constant:20],
        [stack.trailingAnchor constraintEqualToAnchor:scroll.frameLayoutGuide.trailingAnchor constant:-20],
        [stack.bottomAnchor constraintEqualToAnchor:scroll.contentLayoutGuide.bottomAnchor constant:-28],
    ]];
}

- (UIView *)buildRowForTenant:(NSDictionary *)tenant index:(NSUInteger)index isCurrent:(BOOL)isCurrent {
    MoosCardView *card = [[MoosCardView alloc] init];
    card.translatesAutoresizingMaskIntoConstraints = NO;

    NSString *name = MoosString(tenant[@"name"]) ?: @"工作区";
    NSString *role = MoosString(tenant[@"role"]) ?: @"客服";
    NSString *plan = MoosString(tenant[@"plan"]) ?: @"Starter";

    MoosAvatarView *avatar = [[MoosAvatarView alloc] initWithName:name colorHex:nil diameter:44];
    avatar.translatesAutoresizingMaskIntoConstraints = NO;

    UILabel *nameLabel = [MoosUI labelWithText:name font:[MoosTheme listPrimaryFont] color:MoosColor(kMoosInk)];
    nameLabel.lineBreakMode = NSLineBreakByTruncatingTail;

    MoosPillLabel *rolePill = [[MoosPillLabel alloc] initWithText:[MoosTheme roleLabel:role]
                                                           color:[MoosTheme roleColor:role]
                                                      background:MoosColorA(kMoosForest2, 0.10)];
    UILabel *planLabel = [MoosUI labelWithText:[MoosTheme planLabel:plan] font:[MoosTheme smallFont] color:MoosColor(kMoosInk3)];
    planLabel.textAlignment = NSTextAlignmentLeft;

    UIStackView *metaRow = [MoosUI stackWithViews:@[rolePill, planLabel, [MoosUI spacer]] axis:UILayoutConstraintAxisHorizontal spacing:8];
    metaRow.alignment = UIStackViewAlignmentCenter;

    UIStackView *textStack = [MoosUI stackWithViews:@[nameLabel, metaRow] axis:UILayoutConstraintAxisVertical spacing:6];
    textStack.alignment = UIStackViewAlignmentFill;
    textStack.translatesAutoresizingMaskIntoConstraints = NO;

    UIImageView *accessory;
    if (isCurrent) {
        accessory = [[UIImageView alloc] initWithImage:MoosSymbol(@"checkmark.circle.fill", 20, UIImageSymbolWeightSemibold)];
        accessory.tintColor = MoosColor(kMoosForest);
    } else {
        accessory = [[UIImageView alloc] initWithImage:MoosSymbol(@"chevron.right", 14, UIImageSymbolWeightSemibold)];
        accessory.tintColor = MoosColor(kMoosInk4);
    }
    accessory.contentMode = UIViewContentModeScaleAspectFit;
    accessory.translatesAutoresizingMaskIntoConstraints = NO;
    [accessory.widthAnchor constraintEqualToConstant:22].active = YES;
    [accessory.heightAnchor constraintEqualToConstant:22].active = YES;

    UIActivityIndicatorView *spinner = [[UIActivityIndicatorView alloc] initWithActivityIndicatorStyle:UIActivityIndicatorViewStyleMedium];
    spinner.color = MoosColor(kMoosForest);
    spinner.hidesWhenStopped = YES;
    spinner.translatesAutoresizingMaskIntoConstraints = NO;
    [spinner.widthAnchor constraintEqualToConstant:22].active = YES;
    [spinner.heightAnchor constraintEqualToConstant:22].active = YES;
    spinner.hidden = YES;

    UIStackView *rowStack = [MoosUI stackWithViews:@[avatar, textStack, [MoosUI spacer], accessory, spinner] axis:UILayoutConstraintAxisHorizontal spacing:12];
    rowStack.alignment = UIStackViewAlignmentCenter;
    rowStack.translatesAutoresizingMaskIntoConstraints = NO;
    [card addSubview:rowStack];

    UIButton *button = [UIButton buttonWithType:UIButtonTypeCustom];
    button.translatesAutoresizingMaskIntoConstraints = NO;
    button.tag = (NSInteger)index;
    button.backgroundColor = [UIColor clearColor];
    button.accessibilityLabel = [NSString stringWithFormat:@"%@，%@，%@", name, [MoosTheme roleLabel:role], [MoosTheme planLabel:plan]];
    if (isCurrent) button.accessibilityValue = @"当前工作区";
    [button addTarget:self action:@selector(tenantTapped:) forControlEvents:UIControlEventTouchUpInside];
    [card addSubview:button];

    [NSLayoutConstraint activateConstraints:@[
        [rowStack.topAnchor constraintEqualToAnchor:card.topAnchor constant:14],
        [rowStack.leadingAnchor constraintEqualToAnchor:card.leadingAnchor constant:14],
        [rowStack.trailingAnchor constraintEqualToAnchor:card.trailingAnchor constant:-14],
        [rowStack.bottomAnchor constraintEqualToAnchor:card.bottomAnchor constant:-14],
        [button.topAnchor constraintEqualToAnchor:card.topAnchor],
        [button.leadingAnchor constraintEqualToAnchor:card.leadingAnchor],
        [button.trailingAnchor constraintEqualToAnchor:card.trailingAnchor],
        [button.bottomAnchor constraintEqualToAnchor:card.bottomAnchor],
    ]];

    [self.rowCards addObject:card];
    [self.rowSpinners addObject:spinner];
    [self.rowAccessories addObject:accessory];
    [self.rowButtons addObject:button];
    return card;
}

#pragma mark - Actions

- (void)backTapped {
    if (self.navigationController.viewControllers.count > 1) {
        [self.navigationController popViewControllerAnimated:YES];
    } else {
        [self.navigationController dismissViewControllerAnimated:YES completion:nil];
    }
}

- (void)tenantTapped:(UIButton *)sender {
    NSInteger index = sender.tag;
    if (index < 0 || (NSUInteger)index >= self.tenants.count) return;
    [self pickTenant:MoosString(self.tenants[index][@"id"])];
}

- (void)pickTenant:(NSString *)tenantId {
    if (tenantId.length == 0 || self.busyTenantId != nil) return;
    MoosStore *store = [MoosStore sharedStore];
    NSString *currentId = MoosString(store.tenant[@"id"]);
    self.busyTenantId = tenantId;
    [self updateBusyUI];

    __weak typeof(self) weakSelf = self;
    MoosStoreErrorBlock completion = ^(NSError *error) {
        TenantPickerViewController *strong = weakSelf;
        if (strong == nil) return;
        strong.busyTenantId = nil;
        [strong updateBusyUI];
        if (error != nil) {
            NSString *message = [MoosApi messageForError:error];
            if (message.length == 0) message = @"切换工作区失败，请重试";
            [MoosToast showMessage:message style:MoosToastStyleError];
            return;
        }
        if (strong.onFinished) strong.onFinished();
    };

    if ([tenantId isEqualToString:currentId]) {
        [store loadBootstrapWithCompletion:completion];
    } else {
        [store switchTenant:tenantId completion:completion];
    }
}

- (void)updateBusyUI {
    NSString *busy = self.busyTenantId;
    BOOL anyBusy = busy != nil;
    for (NSUInteger i = 0; i < self.rowButtons.count && i < self.rowSpinners.count; i++) {
        NSString *tenantId = MoosString(self.tenants[i][@"id"]);
        BOOL isBusy = anyBusy && [tenantId isEqualToString:busy];
        UIActivityIndicatorView *spinner = self.rowSpinners[i];
        UIView *accessory = self.rowAccessories[i];
        if (isBusy) {
            [spinner startAnimating];
            spinner.hidden = NO;
            accessory.hidden = YES;
        } else {
            [spinner stopAnimating];
            spinner.hidden = YES;
            accessory.hidden = anyBusy; // hide all accessories while switching (avoid implying a tap landed)
        }
        self.rowButtons[i].enabled = !anyBusy;
        self.rowCards[i].alpha = anyBusy && !isBusy ? 0.5 : 1.0;
    }
}

@end
