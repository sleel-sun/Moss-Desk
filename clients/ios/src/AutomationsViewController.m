//
//  AutomationsViewController.m
//  MossDesk
//
//  「自动化」— overview metrics, filter chips, automation cards with an
//  active switch, and a template-driven create sheet.
//

#import "AutomationsViewController.h"

#import "MoosUI.h"
#import "MoosStore.h"
#import "MoosApi.h"

NS_ASSUME_NONNULL_BEGIN

#pragma mark - Helpers


static NSString *AutomationsTrim(NSString *text) {
    return [text stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
}

static NSString *AutomationsIconSymbol(NSString *icon) {
    NSSet<NSString *> *allowed = [NSSet setWithArray:@[@"sparkles", @"moon", @"crown", @"clock", @"heart", @"bell", @"star", @"bolt"]];
    if (icon.length > 0 && [allowed containsObject:icon]) return icon;
    return @"bolt";
}

static UIColor *AutomationsIconTint(NSString *icon) {
    if ([icon isEqualToString:@"sparkles"] || [icon isEqualToString:@"clock"]) return MoosColor(kMoosForest);
    if ([icon isEqualToString:@"heart"] || [icon isEqualToString:@"bolt"]) return MoosColor(kMoosCoral);
    if ([icon isEqualToString:@"crown"] || [icon isEqualToString:@"bell"] || [icon isEqualToString:@"star"]) return MoosColor(kMoosGold);
    return MoosColor(kMoosInk2);
}

static UIColor *AutomationsIconBackground(NSString *icon) {
    if ([icon isEqualToString:@"sparkles"] || [icon isEqualToString:@"clock"]) return MoosColor(kMoosForestSoft);
    if ([icon isEqualToString:@"heart"] || [icon isEqualToString:@"bolt"]) return MoosColor(kMoosCoralSoft);
    if ([icon isEqualToString:@"crown"] || [icon isEqualToString:@"bell"] || [icon isEqualToString:@"star"]) return MoosColor(kMoosGoldSoft);
    return MoosColor(kMoosOat);
}

static NSString *AutomationsStepSymbol(NSString *type) {
    if ([type isEqualToString:@"trigger"]) return @"bolt";
    if ([type isEqualToString:@"message"]) return @"paperplane";
    if ([type isEqualToString:@"delay"]) return @"clock";
    if ([type isEqualToString:@"action"]) return @"gearshape";
    if ([type isEqualToString:@"tag"]) return @"tag";
    return @"circle";
}

static NSString *AutomationsStepTitle(NSString *type) {
    if ([type isEqualToString:@"trigger"]) return @"触发";
    if ([type isEqualToString:@"message"]) return @"发送消息";
    if ([type isEqualToString:@"delay"]) return @"等待";
    if ([type isEqualToString:@"action"]) return @"处理动作";
    if ([type isEqualToString:@"tag"]) return @"打上标签";
    return type.length > 0 ? type : @"步骤";
}

/// 「⚡ 触发  ›  ✉ 发送消息  ›  ⏱ 等待」with inline SF Symbol attachments.
static NSAttributedString *AutomationsStepsSummary(NSArray<NSDictionary *> *steps) {
    NSMutableAttributedString *out = [[NSMutableAttributedString alloc] init];
    NSDictionary<NSAttributedStringKey, id> *textAttributes = @{
        NSFontAttributeName: [UIFont systemFontOfSize:12 weight:UIFontWeightMedium],
        NSForegroundColorAttributeName: MoosColor(kMoosInk2),
    };
    NSDictionary<NSAttributedStringKey, id> *separatorAttributes = @{
        NSFontAttributeName: [UIFont systemFontOfSize:12 weight:UIFontWeightSemibold],
        NSForegroundColorAttributeName: MoosColor(kMoosInk4),
    };
    NSUInteger index = 0;
    for (id raw in steps) {
        if (![raw isKindOfClass:[NSDictionary class]]) continue;
        NSDictionary *step = (NSDictionary *)raw;
        NSString *type = MoosString(step[@"type"]);
        NSString *title = MoosString(step[@"label"]);
        if (title.length == 0) title = AutomationsStepTitle(type);
        if (index > 0) {
            [out appendAttributedString:[[NSAttributedString alloc] initWithString:@"   ›   " attributes:separatorAttributes]];
        }
        UIImage *icon = MoosSymbol(AutomationsStepSymbol(type), 11, UIImageSymbolWeightSemibold);
        if (icon != nil) {
            icon = [icon imageWithTintColor:MoosColor(kMoosInk3) renderingMode:UIImageRenderingModeAlwaysOriginal];
            NSTextAttachment *attachment = [[NSTextAttachment alloc] init];
            attachment.image = icon;
            attachment.bounds = CGRectMake(0, -1.5, 12, 12);
            [out appendAttributedString:[NSAttributedString attributedStringWithAttachment:attachment]];
            [out appendAttributedString:[[NSAttributedString alloc] initWithString:@" " attributes:textAttributes]];
        }
        [out appendAttributedString:[[NSAttributedString alloc] initWithString:title attributes:textAttributes]];
        index += 1;
    }
    if (out.length == 0) {
        [out appendAttributedString:[[NSAttributedString alloc] initWithString:@"未配置步骤" attributes:textAttributes]];
    }
    return out;
}

static UILabel *AutomationsKickerLabel(NSString *title) {
    UILabel *label = [MoosUI labelWithText:nil font:[MoosTheme kickerFont] color:MoosColor(kMoosInk3)];
    label.attributedText = [MoosTheme kicker:title color:MoosColor(kMoosInk3)];
    return label;
}

#pragma mark - AutomationsBarView

/// Thin conversion bar (track + proportional fill) used on automation cards.
@interface AutomationsBarView : UIView
- (instancetype)initWithProgress:(double)progress color:(UIColor *)color;
@end

@implementation AutomationsBarView

- (instancetype)initWithProgress:(double)progress color:(UIColor *)color {
    self = [super initWithFrame:CGRectZero];
    if (self) {
        self.translatesAutoresizingMaskIntoConstraints = NO;
        self.backgroundColor = MoosColor(kMoosLineSoft);
        self.layer.cornerRadius = 2;
        self.layer.masksToBounds = YES;
        self.userInteractionEnabled = NO;
        [self.heightAnchor constraintEqualToConstant:4].active = YES;

        double clamped = MAX(0.0, MIN(1.0, progress));
        if (clamped > 0.01) {
            UIView *fill = [[UIView alloc] init];
            fill.translatesAutoresizingMaskIntoConstraints = NO;
            fill.backgroundColor = color;
            fill.userInteractionEnabled = NO;
            [self addSubview:fill];
            [NSLayoutConstraint activateConstraints:@[
                [fill.leadingAnchor constraintEqualToAnchor:self.leadingAnchor],
                [fill.topAnchor constraintEqualToAnchor:self.topAnchor],
                [fill.bottomAnchor constraintEqualToAnchor:self.bottomAnchor],
                [fill.widthAnchor constraintEqualToAnchor:self.widthAnchor multiplier:(CGFloat)clamped],
            ]];
        }
    }
    return self;
}

@end

#pragma mark - AutomationsTemplateCard

/// Selectable template card shown in the 「从模板新建」 sheet.
@interface AutomationsTemplateCard : UIControl

@property (nonatomic, copy, readonly) NSString *templateId;
@property (nonatomic, assign) BOOL selectedState;
@property (nonatomic, strong, readonly) UIImageView *checkView;
@property (nonatomic, copy, nullable) void (^onSelect)(void);

- (instancetype)initWithTemplate:(NSDictionary *)template selected:(BOOL)selected;

@end

@implementation AutomationsTemplateCard

- (instancetype)initWithTemplate:(NSDictionary *)template selected:(BOOL)selected {
    self = [super initWithFrame:CGRectZero];
    if (self) {
        self.translatesAutoresizingMaskIntoConstraints = NO;
        self.backgroundColor = MoosColor(kMoosCard);
        self.layer.cornerRadius = 14;
        self.layer.borderWidth = 1.5f;
        self.layer.masksToBounds = YES;

        _templateId = MoosString(template[@"id"]);
        NSString *name = MoosString(template[@"name"]);
        if (name.length == 0) name = @"自动化模板";
        NSString *description = MoosString(template[@"description"]);
        NSString *iconName = MoosString(template[@"icon"]);

        UIView *iconCircle = [[UIView alloc] init];
        iconCircle.translatesAutoresizingMaskIntoConstraints = NO;
        iconCircle.backgroundColor = AutomationsIconBackground(iconName);
        iconCircle.layer.cornerRadius = 17;
        iconCircle.layer.masksToBounds = YES;
        iconCircle.userInteractionEnabled = NO;
        UIImageView *iconView = [[UIImageView alloc] initWithImage:MoosSymbol(AutomationsIconSymbol(iconName), 15, UIImageSymbolWeightSemibold)];
        iconView.translatesAutoresizingMaskIntoConstraints = NO;
        iconView.tintColor = AutomationsIconTint(iconName);
        iconView.contentMode = UIViewContentModeScaleAspectFit;
        [iconCircle addSubview:iconView];
        [NSLayoutConstraint activateConstraints:@[
            [iconCircle.widthAnchor constraintEqualToConstant:34],
            [iconCircle.heightAnchor constraintEqualToConstant:34],
            [iconView.centerXAnchor constraintEqualToAnchor:iconCircle.centerXAnchor],
            [iconView.centerYAnchor constraintEqualToAnchor:iconCircle.centerYAnchor],
        ]];

        UILabel *nameLabel = [MoosUI labelWithText:name font:[MoosTheme bodyMediumFont] color:MoosColor(kMoosInk)];
        nameLabel.userInteractionEnabled = NO;
        UILabel *descLabel = [MoosUI wrappingLabelWithText:description font:[MoosTheme smallFont] color:MoosColor(kMoosInk3)];
        descLabel.userInteractionEnabled = NO;
        descLabel.hidden = (description.length == 0);

        NSArray<NSDictionary *> *steps = MoosArray(template[@"steps"]);
        UILabel *stepsLabel = [MoosUI wrappingLabelWithText:@"" font:[MoosTheme smallFont] color:MoosColor(kMoosInk2)];
        stepsLabel.userInteractionEnabled = NO;
        if (steps.count > 0) {
            stepsLabel.attributedText = AutomationsStepsSummary(steps);
        } else {
            stepsLabel.hidden = YES;
        }

        UIStackView *textStack = [MoosUI stackWithViews:@[nameLabel, descLabel, stepsLabel]
                                                   axis:UILayoutConstraintAxisVertical
                                                spacing:3];
        textStack.userInteractionEnabled = NO;
        [self addSubview:iconCircle];
        [self addSubview:textStack];

        UIImageView *check = [[UIImageView alloc] initWithImage:MoosSymbol(@"circle", 20, UIImageSymbolWeightSemibold)];
        check.translatesAutoresizingMaskIntoConstraints = NO;
        check.contentMode = UIViewContentModeScaleAspectFit;
        check.tintColor = MoosColor(kMoosInk4);
        check.userInteractionEnabled = NO;
        [self addSubview:check];

        [NSLayoutConstraint activateConstraints:@[
            [iconCircle.leadingAnchor constraintEqualToAnchor:self.leadingAnchor constant:12],
            [iconCircle.centerYAnchor constraintEqualToAnchor:self.centerYAnchor],
            [textStack.leadingAnchor constraintEqualToAnchor:iconCircle.trailingAnchor constant:10],
            [textStack.trailingAnchor constraintEqualToAnchor:check.leadingAnchor constant:-8],
            [textStack.topAnchor constraintEqualToAnchor:self.topAnchor constant:12],
            [textStack.bottomAnchor constraintEqualToAnchor:self.bottomAnchor constant:-12],
            [check.trailingAnchor constraintEqualToAnchor:self.trailingAnchor constant:-12],
            [check.centerYAnchor constraintEqualToAnchor:self.centerYAnchor],
            [check.widthAnchor constraintEqualToConstant:20],
            [check.heightAnchor constraintEqualToConstant:20],
            [self.heightAnchor constraintGreaterThanOrEqualToConstant:60],
        ]];
        _checkView = check;

        [self setSelectedState:selected];

        self.isAccessibilityElement = YES;
        self.accessibilityTraits = UIAccessibilityTraitButton;
        self.accessibilityLabel = description.length > 0
            ? [NSString stringWithFormat:@"%@，%@", name, description]
            : name;
    }
    return self;
}

- (void)setSelectedState:(BOOL)selected {
    _selectedState = selected;
    self.layer.borderColor = (selected ? MoosColor(kMoosForest) : MoosColor(kMoosLine)).CGColor;
    self.backgroundColor = selected ? MoosColor(kMoosForestSoft) : MoosColor(kMoosCard);
    self.checkView.image = MoosSymbol(selected ? @"checkmark.circle.fill" : @"circle", 20, UIImageSymbolWeightSemibold);
    self.checkView.tintColor = selected ? MoosColor(kMoosForest) : MoosColor(kMoosInk4);
    self.accessibilityTraits = selected ? (UIAccessibilityTraitButton | UIAccessibilityTraitSelected) : UIAccessibilityTraitButton;
}

- (void)setHighlighted:(BOOL)highlighted {
    [super setHighlighted:highlighted];
    self.alpha = highlighted ? 0.8f : 1.0f;
}

- (BOOL)beginTracking:(UITouch *)touch withEvent:(UIEvent *)event {
    (void)touch;
    (void)event;
    self.highlighted = YES;
    return YES;
}

- (void)continueTracking:(UITouch *)touch withEvent:(UIEvent *)event {
    (void)event;
    self.highlighted = CGRectContainsPoint(self.bounds, [touch locationInView:self]);
}

- (void)endTracking:(UITouch *)touch withEvent:(UIEvent *)event {
    (void)event;
    BOOL inside = CGRectContainsPoint(self.bounds, [touch locationInView:self]);
    self.highlighted = NO;
    if (inside && self.onSelect) self.onSelect();
}

- (void)cancelTrackingWithEvent:(nullable UIEvent *)event {
    (void)event;
    self.highlighted = NO;
}

- (BOOL)accessibilityActivate {
    if (self.onSelect) {
        self.onSelect();
        return YES;
    }
    return NO;
}

@end

#pragma mark - MoosAutomationCardView

/// Automation list card: icon, name, description, steps preview, runs /
/// conversion metrics and the active switch.
@interface MoosAutomationCardView : UIView

@property (nonatomic, strong, readonly) UISwitch *toggleSwitch;
@property (nonatomic, copy, nullable) void (^onToggle)(BOOL active);

- (instancetype)initWithAutomation:(NSDictionary *)automation;

@end

@implementation MoosAutomationCardView

- (instancetype)initWithAutomation:(NSDictionary *)automation {
    self = [super initWithFrame:CGRectZero];
    if (self) {
        self.translatesAutoresizingMaskIntoConstraints = NO;
        MoosCardView *card = [[MoosCardView alloc] init];
        [self addSubview:card];
        [NSLayoutConstraint activateConstraints:@[
            [card.leadingAnchor constraintEqualToAnchor:self.leadingAnchor],
            [card.trailingAnchor constraintEqualToAnchor:self.trailingAnchor],
            [card.topAnchor constraintEqualToAnchor:self.topAnchor],
            [card.bottomAnchor constraintEqualToAnchor:self.bottomAnchor],
        ]];

        NSString *name = MoosString(automation[@"name"]);
        if (name.length == 0) name = @"未命名自动化";
        NSString *description = MoosString(automation[@"description"]);
        NSString *iconName = MoosString(automation[@"icon"]);
        BOOL active = MoosBool(automation[@"active"]);
        NSInteger runs = (NSInteger)MoosDouble(automation[@"runs"]);
        double conversion = MAX(0.0, MIN(1.0, MoosDouble(automation[@"conversion"])));

        UIView *iconCircle = [[UIView alloc] init];
        iconCircle.translatesAutoresizingMaskIntoConstraints = NO;
        iconCircle.backgroundColor = active ? AutomationsIconBackground(iconName) : MoosColor(kMoosOat);
        iconCircle.layer.cornerRadius = 18;
        iconCircle.layer.masksToBounds = YES;
        iconCircle.userInteractionEnabled = NO;
        UIImageView *iconView = [[UIImageView alloc] initWithImage:MoosSymbol(AutomationsIconSymbol(iconName), 16, UIImageSymbolWeightSemibold)];
        iconView.translatesAutoresizingMaskIntoConstraints = NO;
        iconView.tintColor = active ? AutomationsIconTint(iconName) : MoosColor(kMoosInk3);
        iconView.contentMode = UIViewContentModeScaleAspectFit;
        [iconCircle addSubview:iconView];
        [NSLayoutConstraint activateConstraints:@[
            [iconCircle.widthAnchor constraintEqualToConstant:36],
            [iconCircle.heightAnchor constraintEqualToConstant:36],
            [iconView.centerXAnchor constraintEqualToAnchor:iconCircle.centerXAnchor],
            [iconView.centerYAnchor constraintEqualToAnchor:iconCircle.centerYAnchor],
        ]];

        UILabel *nameLabel = [MoosUI labelWithText:name font:[MoosTheme listPrimaryFont] color:MoosColor(kMoosInk)];
        [nameLabel setContentCompressionResistancePriority:(UILayoutPriority)750 forAxis:UILayoutConstraintAxisHorizontal];
        UILabel *descLabel = [MoosUI wrappingLabelWithText:description font:[MoosTheme auxFont] color:MoosColor(kMoosInk3)];
        descLabel.hidden = (description.length == 0);
        UIStackView *titleStack = [MoosUI stackWithViews:@[nameLabel, descLabel]
                                                    axis:UILayoutConstraintAxisVertical
                                                 spacing:3];

        _toggleSwitch = [[UISwitch alloc] init];
        _toggleSwitch.translatesAutoresizingMaskIntoConstraints = NO;
        _toggleSwitch.onTintColor = MoosColor(kMoosForest);
        _toggleSwitch.on = active;
        _toggleSwitch.accessibilityLabel = [NSString stringWithFormat:@"%@，%@", name, active ? @"运行中" : @"已暂停"];
        [_toggleSwitch addTarget:self action:@selector(toggleChanged:) forControlEvents:UIControlEventValueChanged];
        [_toggleSwitch setContentHuggingPriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];
        [_toggleSwitch setContentCompressionResistancePriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];

        UIStackView *headerRow = [MoosUI stackWithViews:@[iconCircle, titleStack, _toggleSwitch]
                                                    axis:UILayoutConstraintAxisHorizontal
                                                 spacing:10];
        headerRow.alignment = UIStackViewAlignmentCenter;

        NSArray<NSDictionary *> *steps = MoosArray(automation[@"steps"]);
        UILabel *stepsLabel = [MoosUI wrappingLabelWithText:@"" font:[MoosTheme smallFont] color:MoosColor(kMoosInk2)];
        stepsLabel.attributedText = AutomationsStepsSummary(steps);

        UILabel *runsLabel = [MoosUI labelWithText:[NSString stringWithFormat:@"运行 %@ 次", MoosFormatNumber((long long)runs)]
                                              font:[MoosTheme smallFont]
                                             color:MoosColor(kMoosInk3)];
        UILabel *conversionLabel = [MoosUI labelWithText:[NSString stringWithFormat:@"转化 %@", MoosFormatPercent(conversion)]
                                                    font:[MoosTheme smallFont]
                                                   color:(active ? MoosColor(kMoosForest) : MoosColor(kMoosInk3))];
        [conversionLabel setContentHuggingPriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];
        [conversionLabel setContentCompressionResistancePriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];
        UIStackView *metricsRow = [MoosUI stackWithViews:@[runsLabel, [MoosUI spacer], conversionLabel]
                                                    axis:UILayoutConstraintAxisHorizontal
                                                 spacing:8];

        AutomationsBarView *bar = [[AutomationsBarView alloc] initWithProgress:conversion
                                                                          color:(active ? MoosColor(kMoosForest) : MoosColor(kMoosInk4))];

        UIStackView *content = [MoosUI stackWithViews:@[headerRow, stepsLabel, metricsRow, bar]
                                                 axis:UILayoutConstraintAxisVertical
                                              spacing:10];
        [content setCustomSpacing:8 afterView:headerRow];
        [content setCustomSpacing:6 afterView:metricsRow];
        [card addSubview:content];
        [NSLayoutConstraint activateConstraints:@[
            [content.leadingAnchor constraintEqualToAnchor:card.leadingAnchor constant:kMoosCardPadding],
            [content.trailingAnchor constraintEqualToAnchor:card.trailingAnchor constant:-kMoosCardPadding],
            [content.topAnchor constraintEqualToAnchor:card.topAnchor constant:14],
            [content.bottomAnchor constraintEqualToAnchor:card.bottomAnchor constant:-14],
        ]];
    }
    return self;
}

- (void)toggleChanged:(UISwitch *)sender {
    if (self.onToggle) self.onToggle(sender.on);
}

@end

#pragma mark - AutomationsViewController

@interface AutomationsViewController ()

@property (nonatomic, strong) MoosTopBar *topBar;
@property (nonatomic, strong) UIScrollView *scrollView;
@property (nonatomic, strong) UIStackView *stack;
@property (nonatomic, strong) UIStackView *listStack;

// Overview
@property (nonatomic, strong) UILabel *activeValueLabel;
@property (nonatomic, strong) UILabel *runsValueLabel;
@property (nonatomic, strong) UILabel *conversionValueLabel;

// Filters
@property (nonatomic, strong) MoosFilterChips *filterChips;
@property (nonatomic, copy) NSArray<NSDictionary *> *filterItems;
@property (nonatomic, copy) NSString *filter;

@property (nonatomic, strong, nullable) NSError *loadError;
@property (nonatomic, copy, nullable) NSString *busyAutomationId;

// Create sheet state
@property (nonatomic, copy) NSArray<NSDictionary *> *sheetTemplates;
@property (nonatomic, copy) NSArray<AutomationsTemplateCard *> *sheetCards;
@property (nonatomic, copy, nullable) NSString *sheetSelectedTemplateId;
@property (nonatomic, copy, nullable) NSString *sheetSelectedTemplateName;
@property (nonatomic, strong, nullable) MoosFormField *sheetNameField;
@property (nonatomic, strong, nullable) MoosButton *sheetCreateButton;
@property (nonatomic, strong, nullable) UIView *sheetContentView;
@property (nonatomic, assign) BOOL sheetNameEdited;
@property (nonatomic, assign) BOOL sheetInFlight;

@end

@implementation AutomationsViewController

- (instancetype)init {
    self = [super initWithNibName:nil bundle:nil];
    if (self) {
        self.title = @"自动化";
        _filter = @"all";
        _filterItems = @[
            @{@"value": @"all", @"title": @"全部"},
            @{@"value": @"active", @"title": @"运行中"},
            @{@"value": @"paused", @"title": @"已暂停"},
        ];
        _sheetTemplates = @[];
        _sheetCards = @[];
    }
    return self;
}

- (void)dealloc {
    [[NSNotificationCenter defaultCenter] removeObserver:self];
}

- (void)viewDidLoad {
    [super viewDidLoad];
    self.view.backgroundColor = MoosColor(kMoosPaper);

    self.topBar = [[MoosTopBar alloc] initWithTitle:@"自动化" subtitle:nil large:NO];
    self.topBar.showBack = YES;
    __weak typeof(self) weakSelf = self;
    self.topBar.onBack = ^{
        [weakSelf.navigationController popViewControllerAnimated:YES];
    };
    [self.view addSubview:self.topBar];
    UIButton *newButton = [self.topBar addTextActionWithTitle:@"新建"];
    [newButton addTarget:self action:@selector(newTapped) forControlEvents:UIControlEventTouchUpInside];

    self.scrollView = [[UIScrollView alloc] init];
    self.scrollView.translatesAutoresizingMaskIntoConstraints = NO;
    self.scrollView.backgroundColor = MoosColor(kMoosPaper);
    self.scrollView.alwaysBounceVertical = YES;
    self.scrollView.showsVerticalScrollIndicator = NO;
    [self.view addSubview:self.scrollView];

    self.stack = [MoosUI stackWithViews:@[] axis:UILayoutConstraintAxisVertical spacing:12];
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

    [self.stack addArrangedSubview:[self buildOverviewCard]];

    self.filterChips = [[MoosFilterChips alloc] initWithItems:self.filterItems selectedValue:self.filter];
    self.filterChips.onChange = ^(NSString *value) {
        __strong typeof(weakSelf) strongSelf = weakSelf;
        if (strongSelf == nil) return;
        strongSelf.filter = value.length > 0 ? value : @"all";
        [strongSelf reloadUI];
    };
    [self.stack addArrangedSubview:self.filterChips];

    self.listStack = [MoosUI stackWithViews:@[] axis:UILayoutConstraintAxisVertical spacing:12];
    [self.stack addArrangedSubview:self.listStack];

    [[NSNotificationCenter defaultCenter] addObserver:self
                                             selector:@selector(storeChanged:)
                                                 name:MOOS_STORE_CHANGED_NOTIFICATION
                                               object:nil];

    [self reloadUI];
    MoosStore *store = [MoosStore sharedStore];
    if (!store.loaded && store.automations.count == 0) {
        [self reloadBootstrap];
    }
}

#pragma mark - Overview

- (UIView *)buildOverviewCard {
    MoosCardView *card = [[MoosCardView alloc] init];

    self.activeValueLabel = [self makeMetricValueLabel];
    self.runsValueLabel = [self makeMetricValueLabel];
    self.conversionValueLabel = [self makeMetricValueLabel];

    UIStackView *metricsRow = [MoosUI stackWithViews:@[
        [self makeMetricColumnWithValue:self.activeValueLabel caption:@"运行中"],
        [self makeMetricColumnWithValue:self.runsValueLabel caption:@"总运行次数"],
        [self makeMetricColumnWithValue:self.conversionValueLabel caption:@"平均转化率"],
    ] axis:UILayoutConstraintAxisHorizontal spacing:8];
    metricsRow.distribution = UIStackViewDistributionFillEqually;
    metricsRow.alignment = UIStackViewAlignmentTop;

    UIStackView *content = [MoosUI stackWithViews:@[AutomationsKickerLabel(@"自动化概览"), metricsRow]
                                             axis:UILayoutConstraintAxisVertical
                                          spacing:10];
    [content setCustomSpacing:10 afterView:content.arrangedSubviews.firstObject];
    [card addSubview:content];
    [NSLayoutConstraint activateConstraints:@[
        [content.leadingAnchor constraintEqualToAnchor:card.leadingAnchor constant:kMoosCardPadding],
        [content.trailingAnchor constraintEqualToAnchor:card.trailingAnchor constant:-kMoosCardPadding],
        [content.topAnchor constraintEqualToAnchor:card.topAnchor constant:14],
        [content.bottomAnchor constraintEqualToAnchor:card.bottomAnchor constant:-14],
    ]];
    return card;
}

- (UILabel *)makeMetricValueLabel {
    UILabel *label = [MoosUI labelWithText:@"0" font:[MoosTheme metricFont] color:MoosColor(kMoosInk)];
    label.adjustsFontSizeToFitWidth = YES;
    label.minimumScaleFactor = 0.6f;
    label.numberOfLines = 1;
    return label;
}

- (UIView *)makeMetricColumnWithValue:(UILabel *)valueLabel caption:(NSString *)caption {
    UILabel *captionLabel = [MoosUI labelWithText:caption font:[MoosTheme smallFont] color:MoosColor(kMoosInk3)];
    UIStackView *column = [MoosUI stackWithViews:@[valueLabel, captionLabel]
                                            axis:UILayoutConstraintAxisVertical
                                         spacing:2];
    column.alignment = UIStackViewAlignmentLeading;
    return column;
}

#pragma mark - Data

- (void)reloadBootstrap {
    __weak typeof(self) weakSelf = self;
    [[MoosStore sharedStore] loadBootstrapWithCompletion:^(NSError * _Nullable error) {
        __strong typeof(weakSelf) strongSelf = weakSelf;
        if (strongSelf == nil) return;
        strongSelf.loadError = error;
        [strongSelf reloadUI];
        if (error != nil) {
            [MoosToast showMessage:[MoosApi messageForError:error] style:MoosToastStyleError];
        }
    }];
}

- (void)storeChanged:(NSNotification *)note {
    (void)note;
    [self reloadUI];
}

- (void)reloadUI {
    __weak typeof(self) weakSelf = self;
    MoosStore *store = [MoosStore sharedStore];
    NSArray<NSDictionary *> *all = store.automations ?: @[];

    NSUInteger activeCount = 0;
    long long totalRuns = 0;
    double conversionSum = 0;
    for (NSDictionary *automation in all) {
        if (MoosBool(automation[@"active"])) {
            activeCount += 1;
            conversionSum += MAX(0.0, MIN(1.0, MoosDouble(automation[@"conversion"])));
        }
        totalRuns += (long long)MoosDouble(automation[@"runs"]);
    }
    double averageConversion = activeCount > 0 ? (conversionSum / (double)activeCount) : 0.0;
    self.activeValueLabel.text = [NSString stringWithFormat:@"%lu", (unsigned long)activeCount];
    self.runsValueLabel.text = MoosFormatNumber(totalRuns);
    self.conversionValueLabel.text = MoosFormatPercent(averageConversion);

    for (UIView *view in [self.listStack.arrangedSubviews copy]) {
        [self.listStack removeArrangedSubview:view];
        [view removeFromSuperview];
    }

    if (!store.loaded && all.count == 0 && self.loadError == nil) {
        [self.listStack addArrangedSubview:[self makeLoadingRow]];
        return;
    }

    NSArray<NSDictionary *> *visible = [store filteredAutomationsWithFilter:self.filter];
    if (visible.count == 0) {
        NSString *symbol = @"bolt";
        NSString *title = @"还没有自动化";
        NSString *message = @"从模板创建第一条自动化，让重复工作自动完成。";
        NSString *actionTitle = nil;
        if (all.count > 0) {
            if ([self.filter isEqualToString:@"active"]) {
                title = @"没有运行中的自动化";
                message = @"已暂停的自动化可以在「已暂停」中查看并重新开启。";
            } else if ([self.filter isEqualToString:@"paused"]) {
                title = @"没有已暂停的自动化";
                message = @"所有自动化都在正常运行。";
            }
        } else if (self.loadError != nil) {
            symbol = @"wifi.exclamationmark";
            title = @"自动化加载失败";
            message = [MoosApi messageForError:self.loadError];
            actionTitle = @"重试";
        }
        MoosEmptyStateView *empty = [[MoosEmptyStateView alloc] initWithSymbol:symbol
                                                                         title:title
                                                                       message:message
                                                                   actionTitle:actionTitle];
        [empty.heightAnchor constraintEqualToConstant:280].active = YES;
        if (actionTitle.length > 0) {
            empty.onAction = ^{ [weakSelf reloadBootstrap]; };
        }
        [self.listStack addArrangedSubview:empty];
        return;
    }

    for (NSDictionary *automation in visible) {
        NSString *automationId = MoosString(automation[@"id"]);
        MoosAutomationCardView *card = [[MoosAutomationCardView alloc] initWithAutomation:automation];
        if (self.busyAutomationId.length > 0 && [self.busyAutomationId isEqualToString:automationId]) {
            card.toggleSwitch.enabled = NO;
        }
        __weak MoosAutomationCardView *weakCard = card;
        card.onToggle = ^(BOOL active) {
            MoosAutomationCardView *strongCard = weakCard;
            if (strongCard == nil) return;
            [weakSelf setAutomationId:automationId active:active card:strongCard];
        };
        [self.listStack addArrangedSubview:card];
    }
}

- (UIView *)makeLoadingRow {
    UIActivityIndicatorView *spinner = [[UIActivityIndicatorView alloc] initWithActivityIndicatorStyle:UIActivityIndicatorViewStyleMedium];
    spinner.translatesAutoresizingMaskIntoConstraints = NO;
    spinner.color = MoosColor(kMoosForest);
    [spinner startAnimating];
    UILabel *label = [MoosUI labelWithText:@"正在加载自动化…" font:[MoosTheme auxFont] color:MoosColor(kMoosInk3)];
    UIStackView *row = [MoosUI stackWithViews:@[spinner, label] axis:UILayoutConstraintAxisHorizontal spacing:8];
    row.alignment = UIStackViewAlignmentCenter;

    UIView *wrap = [[UIView alloc] init];
    wrap.translatesAutoresizingMaskIntoConstraints = NO;
    [wrap addSubview:row];
    [NSLayoutConstraint activateConstraints:@[
        [wrap.heightAnchor constraintGreaterThanOrEqualToConstant:140],
        [row.centerXAnchor constraintEqualToAnchor:wrap.centerXAnchor],
        [row.centerYAnchor constraintEqualToAnchor:wrap.centerYAnchor],
    ]];
    return wrap;
}

#pragma mark - Toggle

- (void)setAutomationId:(NSString *)automationId active:(BOOL)active card:(MoosAutomationCardView *)card {
    if (self.busyAutomationId.length > 0) {
        card.toggleSwitch.on = !active;
        return;
    }
    self.busyAutomationId = automationId;
    card.toggleSwitch.enabled = NO;
    __weak typeof(self) weakSelf = self;
    [[MoosStore sharedStore] setAutomation:automationId active:active completion:^(NSDictionary * _Nullable automation, NSError * _Nullable error) {
        __strong typeof(weakSelf) strongSelf = weakSelf;
        if (strongSelf == nil) return;
        strongSelf.busyAutomationId = nil;
        if (error != nil) {
            card.toggleSwitch.enabled = YES;
            card.toggleSwitch.on = !active;
            [MoosToast showMessage:[MoosApi messageForError:error] style:MoosToastStyleError];
            return;
        }
        NSString *name = MoosString(automation[@"name"]);
        if (name.length == 0) name = @"自动化";
        if (active) {
            [MoosToast showMessage:[NSString stringWithFormat:@"「%@」已开始运行", name] style:MoosToastStyleSuccess];
        } else {
            [MoosToast showMessage:[NSString stringWithFormat:@"「%@」已暂停", name] style:MoosToastStyleInfo];
        }
        [strongSelf reloadUI];
    }];
}

#pragma mark - Create sheet

- (void)newTapped {
    MoosStore *store = [MoosStore sharedStore];
    NSArray<NSDictionary *> *templates = store.automationTemplates ?: @[];
    if (templates.count == 0 && store.loaded) {
        [MoosToast showMessage:@"暂无可用模板，请稍后重试" style:MoosToastStyleInfo];
        return;
    }

    // Fresh sheet state.
    self.sheetTemplates = templates;
    self.sheetCards = @[];
    self.sheetSelectedTemplateId = nil;
    self.sheetSelectedTemplateName = nil;
    self.sheetNameEdited = NO;
    self.sheetInFlight = NO;

    UIView *content = [[UIView alloc] init];
    content.backgroundColor = MoosColor(kMoosPaper);

    UIScrollView *scroll = [[UIScrollView alloc] init];
    scroll.translatesAutoresizingMaskIntoConstraints = NO;
    scroll.alwaysBounceVertical = YES;
    scroll.keyboardDismissMode = UIScrollViewKeyboardDismissModeInteractive;
    scroll.showsVerticalScrollIndicator = NO;
    [content addSubview:scroll];
    [NSLayoutConstraint activateConstraints:@[
        [scroll.topAnchor constraintEqualToAnchor:content.topAnchor],
        [scroll.leadingAnchor constraintEqualToAnchor:content.leadingAnchor],
        [scroll.trailingAnchor constraintEqualToAnchor:content.trailingAnchor],
        [scroll.bottomAnchor constraintEqualToAnchor:content.bottomAnchor],
    ]];

    UIStackView *stack = [MoosUI stackWithViews:@[] axis:UILayoutConstraintAxisVertical spacing:10];
    [scroll addSubview:stack];
    [NSLayoutConstraint activateConstraints:@[
        [stack.topAnchor constraintEqualToAnchor:scroll.contentLayoutGuide.topAnchor constant:4],
        [stack.leadingAnchor constraintEqualToAnchor:scroll.contentLayoutGuide.leadingAnchor constant:16],
        [stack.trailingAnchor constraintEqualToAnchor:scroll.contentLayoutGuide.trailingAnchor constant:-16],
        [stack.bottomAnchor constraintEqualToAnchor:scroll.contentLayoutGuide.bottomAnchor constant:-20],
        [stack.widthAnchor constraintEqualToAnchor:scroll.frameLayoutGuide.widthAnchor constant:-32],
    ]];

    UILabel *nameKicker = AutomationsKickerLabel(@"名称");
    [stack addArrangedSubview:nameKicker];
    [stack setCustomSpacing:6 afterView:nameKicker];

    MoosFormField *nameField = [[MoosFormField alloc] initWithLabel:@"自动化名称" placeholder:@"给这条自动化起个名字"];
    nameField.textField.returnKeyType = UIReturnKeyDone;
    [nameField.textField addTarget:self action:@selector(sheetNameEdited:) forControlEvents:UIControlEventEditingChanged];
    [nameField.textField addTarget:self action:@selector(sheetDismissKeyboard) forControlEvents:UIControlEventEditingDidEndOnExit];
    self.sheetNameField = nameField;
    [stack addArrangedSubview:nameField];
    [stack setCustomSpacing:16 afterView:nameField];

    UILabel *templateKicker = AutomationsKickerLabel(@"选择模板");
    [stack addArrangedSubview:templateKicker];
    [stack setCustomSpacing:6 afterView:templateKicker];

    __weak typeof(self) weakSelf = self;
    NSMutableArray<AutomationsTemplateCard *> *cards = [NSMutableArray array];
    for (NSUInteger index = 0; index < templates.count; index += 1) {
        NSDictionary *template = templates[index];
        AutomationsTemplateCard *card = [[AutomationsTemplateCard alloc] initWithTemplate:template selected:NO];
        NSUInteger cardIndex = index;
        card.onSelect = ^{
            __strong typeof(weakSelf) strongSelf = weakSelf;
            if (strongSelf == nil) return;
            [strongSelf sheetSelectTemplateAtIndex:cardIndex];
        };
        [cards addObject:card];
        [stack addArrangedSubview:card];
    }
    self.sheetCards = cards;

    if (templates.count == 0) {
        UILabel *emptyLabel = [MoosUI wrappingLabelWithText:@"正在加载模板…"
                                                        font:[MoosTheme auxFont]
                                                       color:MoosColor(kMoosInk3)];
        [stack addArrangedSubview:emptyLabel];
        if (store.loaded) {
            [self reloadBootstrap];
        }
    }

    UIView *lastTemplateView = cards.lastObject ?: templateKicker;
    [stack setCustomSpacing:16 afterView:lastTemplateView];

    MoosButton *createButton = [[MoosButton alloc] initWithTitle:@"创建"
                                                            symbol:@"plus"
                                                             style:MoosButtonStylePrimary
                                                              size:MoosButtonSizeLarge];
    [createButton addTarget:self action:@selector(sheetCreateTapped) forControlEvents:UIControlEventTouchUpInside];
    self.sheetCreateButton = createButton;
    [stack addArrangedSubview:createButton];

    UITapGestureRecognizer *tap = [[UITapGestureRecognizer alloc] initWithTarget:self action:@selector(sheetDismissKeyboard)];
    tap.cancelsTouchesInView = NO;
    [scroll addGestureRecognizer:tap];

    self.sheetContentView = content;

    [MoosSheetViewController presentFrom:self title:@"从模板新建" contentView:content large:YES];

    [self sheetSelectTemplateAtIndex:0];
}

- (void)sheetNameEdited:(UITextField *)sender {
    (void)sender;
    self.sheetNameEdited = YES;
    self.sheetNameField.errorText = nil;
}

- (void)sheetDismissKeyboard {
    [self.sheetContentView endEditing:YES];
}

- (void)sheetSelectTemplateAtIndex:(NSUInteger)index {
    if (index >= self.sheetTemplates.count) return;
    NSDictionary *template = self.sheetTemplates[index];
    NSString *templateId = MoosString(template[@"id"]);
    NSString *templateName = MoosString(template[@"name"]);
    NSString *previousName = self.sheetSelectedTemplateName;
    self.sheetSelectedTemplateId = templateId;
    self.sheetSelectedTemplateName = templateName;
    for (AutomationsTemplateCard *card in self.sheetCards) {
        [card setSelectedState:([card.templateId isEqualToString:templateId])];
    }
    if (self.sheetNameField != nil) {
        NSString *current = AutomationsTrim(self.sheetNameField.text);
        BOOL autoReplace = (!self.sheetNameEdited) || current.length == 0 ||
            (previousName.length > 0 && [current isEqualToString:previousName]);
        if (autoReplace) {
            self.sheetNameField.text = templateName;
            self.sheetNameField.errorText = nil;
            self.sheetNameEdited = NO;
        }
    }
}

- (void)sheetCreateTapped {
    if (self.sheetInFlight) return;
    MoosFormField *nameField = self.sheetNameField;
    if (nameField == nil) return;
    NSString *templateId = self.sheetSelectedTemplateId;
    if (templateId.length == 0) {
        [MoosToast showMessage:@"请选择一个模板" style:MoosToastStyleInfo];
        return;
    }
    NSString *name = AutomationsTrim(nameField.text ?: @"");
    if (name.length == 0) {
        nameField.errorText = @"请先给这条自动化起个名字";
        return;
    }
    nameField.errorText = nil;
    self.sheetInFlight = YES;
    MoosButton *createButton = self.sheetCreateButton;
    createButton.enabled = NO;
    createButton.loading = YES;
    __weak typeof(self) weakSelf = self;
    [[MoosStore sharedStore] createAutomationFromTemplate:templateId name:name completion:^(NSDictionary * _Nullable automation, NSError * _Nullable error) {
        __strong typeof(weakSelf) strongSelf = weakSelf;
        if (strongSelf == nil) return;
        strongSelf.sheetInFlight = NO;
        createButton.loading = NO;
        createButton.enabled = YES;
        if (error != nil) {
            NSString *message = [MoosApi messageForError:error];
            strongSelf.sheetNameField.errorText = message;
            [MoosToast showMessage:message style:MoosToastStyleError];
            return;
        }
        BOOL createdActive = automation == nil || MoosBool(automation[@"active"]);
        if (createdActive && [strongSelf.filter isEqualToString:@"paused"]) {
            strongSelf.filter = @"all";
            [strongSelf.filterChips setItems:strongSelf.filterItems selectedValue:@"all"];
        }
        [strongSelf dismissSheetWithCompletion:^{
            [strongSelf sheetCleanup];
        }];
        [MoosToast showMessage:@"自动化已创建并开始运行" style:MoosToastStyleSuccess];
        [strongSelf reloadUI];
    }];
}

- (void)dismissSheetWithCompletion:(nullable void (^)(void))completion {
    UIViewController *presented = self.presentedViewController;
    if (presented != nil) {
        [presented dismissViewControllerAnimated:YES completion:completion];
    } else if (completion != nil) {
        completion();
    }
}

- (void)sheetCleanup {
    self.sheetNameField = nil;
    self.sheetCreateButton = nil;
    self.sheetContentView = nil;
    self.sheetCards = @[];
    self.sheetTemplates = @[];
    self.sheetSelectedTemplateId = nil;
    self.sheetSelectedTemplateName = nil;
    self.sheetNameEdited = NO;
    self.sheetInFlight = NO;
}

@end

NS_ASSUME_NONNULL_END
