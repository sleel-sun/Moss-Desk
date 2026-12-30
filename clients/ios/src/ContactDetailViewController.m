//
//  ContactDetailViewController.m
//  MossDesk
//
//  Pushed contact profile: hero card (avatar / name / company / tags /
//  tappable email + phone + region), customer value metrics (conversations,
//  orders, lifetime value), notes, channel + source site, recent conversations
//  and a pinned footer with the prominent 「发消息」 action. 「发消息」 reuses an
//  ongoing conversation when one exists, otherwise creates a new one and opens
//  ConversationViewController.
//

#import "ContactDetailViewController.h"
#import "ContactEditViewController.h"
#import "ConversationViewController.h"
#import "MoosApi.h"
#import "MoosCommon.h"
#import "MoosStore.h"
#import "MoosTheme.h"
#import "MoosUI.h"

#pragma mark - File helpers

static UIColor *MoosDetailTagTextColor(NSString *tag) {
    NSString *text = [MoosString(tag) lowercaseString];
    if ([text containsString:@"高价值"] || [text containsString:@"vip"] || [text containsString:@"企业"]) return MoosColor(kMoosGold);
    if ([text containsString:@"新客"] || [text containsString:@"访客"] || [text containsString:@"潜在"]) return MoosColor(kMoosCoral);
    if ([text containsString:@"退款"] || [text containsString:@"投诉"] || [text containsString:@"售后"] || [text containsString:@"关注"]) return MoosColor(kMoosRed);
    return MoosColor(kMoosForest);
}

static UIColor *MoosDetailTagFillColor(NSString *tag) {
    NSString *text = [MoosString(tag) lowercaseString];
    if ([text containsString:@"高价值"] || [text containsString:@"vip"] || [text containsString:@"企业"]) return MoosColor(kMoosGoldSoft);
    if ([text containsString:@"新客"] || [text containsString:@"访客"] || [text containsString:@"潜在"]) return MoosColor(kMoosCoralSoft);
    if ([text containsString:@"退款"] || [text containsString:@"投诉"] || [text containsString:@"售后"] || [text containsString:@"关注"]) return MoosColor(kMoosRedSoft);
    return MoosColor(kMoosForestSoft);
}

static NSString *MoosDetailCollapseWhitespace(NSString *text) {
    NSArray<NSString *> *parts = [text componentsSeparatedByCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
    NSMutableArray<NSString *> *words = [NSMutableArray array];
    for (NSString *part in parts) {
        if (part.length > 0) [words addObject:part];
    }
    return [words componentsJoinedByString:@" "];
}

/// Preview line mirroring the web inbox: note prefix, 「你：」 for own agent
/// replies, attachment fallbacks when the body is empty.
static NSString *MoosDetailPreviewText(NSDictionary *conversation) {
    id rawLast = conversation[@"lastMessage"];
    if (![rawLast isKindOfClass:[NSDictionary class]]) return @"还没有消息";
    NSDictionary *message = (NSDictionary *)rawLast;
    NSString *authorType = MoosString(message[@"author_type"]);
    NSString *body = MoosDetailCollapseWhitespace(MoosTrimmed(message[@"body"]));

    if (body.length == 0) {
        NSDictionary *meta = MoosDict(message[@"meta"]);
        NSArray *attachments = MoosArray(meta[@"attachments"]);
        if (meta[@"image"] != nil) {
            body = @"发送了一张图片";
        } else if (attachments.count > 0) {
            NSDictionary *first = [attachments.firstObject isKindOfClass:[NSDictionary class]] ? attachments.firstObject : @{};
            NSString *kind = MoosString(first[@"kind"] ?: first[@"type"]);
            NSString *mime = MoosString(first[@"mime"] ?: first[@"mime_type"] ?: first[@"mimeType"]);
            NSString *name = MoosStringOr(first[@"name"], @"");
            BOOL isImage = [kind containsString:@"image"] || [kind containsString:@"图片"] || [mime hasPrefix:@"image/"];
            if (isImage) {
                body = @"发送了一张图片";
            } else if (name.length > 0) {
                body = [NSString stringWithFormat:@"[附件] %@", name];
            } else {
                body = [NSString stringWithFormat:@"[附件] ×%lu", (unsigned long)attachments.count];
            }
        }
    }
    if (body.length == 0) return @"还没有消息";

    if ([authorType isEqualToString:@"note"]) {
        return [NSString stringWithFormat:@"备注：%@", body];
    }
    if ([authorType isEqualToString:@"agent"]) {
        NSString *authorId = MoosString(message[@"author_id"]);
        NSString *memberId = MoosString([[MoosStore sharedStore] currentMemberId]);
        if (authorId.length == 0 || (memberId.length > 0 && [authorId isEqualToString:memberId])) {
            return [NSString stringWithFormat:@"你：%@", body];
        }
        return [NSString stringWithFormat:@"%@：%@", MoosStringOr(message[@"author_name"], @"同事"), body];
    }
    return body;
}

#pragma mark - Tag flow view

/// Wrapping row of tag pills (frame-based pills, intrinsic height) usable
/// inside auto-sizing stack views.
@interface MoosDetailTagFlowView : UIView
@property (nonatomic, assign) CGFloat fallbackInset;
- (void)setTags:(NSArray<NSString *> *)tags maximum:(NSUInteger)maximum;
@end

@implementation MoosDetailTagFlowView {
    NSMutableArray<MoosPillLabel *> *_pills;
    NSMutableArray<NSValue *> *_pillSizes;
    CGFloat _laidOutWidth;
}

- (instancetype)initWithFrame:(CGRect)frame {
    self = [super initWithFrame:frame];
    if (self) {
        self.translatesAutoresizingMaskIntoConstraints = NO;
        self.backgroundColor = [UIColor clearColor];
        self.userInteractionEnabled = NO;
        _pills = [NSMutableArray array];
        _pillSizes = [NSMutableArray array];
        _fallbackInset = 56.0;
        _laidOutWidth = -1.0;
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
                                                            color:MoosDetailTagTextColor(tag)
                                                       background:MoosDetailTagFillColor(tag)];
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
    if (_pills.count == 0) return CGSizeMake(UIViewNoIntrinsicMetric, 0.0);
    CGFloat width = self.bounds.size.width;
    if (width <= 1.0) {
        width = MAX(UIScreen.mainScreen.bounds.size.width - self.fallbackInset, 80.0);
    }
    return CGSizeMake(UIViewNoIntrinsicMetric, [self arrangePillsForWidth:width apply:NO]);
}

- (void)layoutSubviews {
    [super layoutSubviews];
    CGFloat width = self.bounds.size.width;
    if (width <= 1.0 || _pills.count == 0) return;
    if (fabs(width - _laidOutWidth) < 0.5) return;
    _laidOutWidth = width;
    [self arrangePillsForWidth:width apply:YES];
}

@end

#pragma mark - Tappable info row

@interface MoosContactInfoRow : UIControl
@property (nonatomic, copy, nullable) void (^onTap)(void);
- (instancetype)initWithSymbol:(NSString *)symbol
                         title:(NSString *)title
                         value:(NSString *)value
                    valueColor:(UIColor *)valueColor
                      tappable:(BOOL)tappable;
@end

@implementation MoosContactInfoRow

- (instancetype)initWithSymbol:(NSString *)symbol
                         title:(NSString *)title
                         value:(NSString *)value
                    valueColor:(UIColor *)valueColor
                      tappable:(BOOL)tappable {
    self = [super initWithFrame:CGRectZero];
    if (self) {
        self.translatesAutoresizingMaskIntoConstraints = NO;
        self.backgroundColor = [UIColor clearColor];

        UIView *iconBox = [[UIView alloc] initWithFrame:CGRectZero];
        iconBox.translatesAutoresizingMaskIntoConstraints = NO;
        iconBox.backgroundColor = MoosColor(kMoosOat);
        iconBox.layer.cornerRadius = 15.0;
        [iconBox.widthAnchor constraintEqualToConstant:30.0].active = YES;
        [iconBox.heightAnchor constraintEqualToConstant:30.0].active = YES;
        [iconBox setContentHuggingPriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];
        [iconBox setContentCompressionResistancePriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];

        UIImageView *icon = [[UIImageView alloc] initWithImage:MoosSymbol(symbol, 13.0, UIImageSymbolWeightMedium)];
        icon.translatesAutoresizingMaskIntoConstraints = NO;
        icon.tintColor = MoosColor(kMoosForest);
        icon.contentMode = UIViewContentModeCenter;
        [iconBox addSubview:icon];
        [NSLayoutConstraint activateConstraints:@[
            [icon.centerXAnchor constraintEqualToAnchor:iconBox.centerXAnchor],
            [icon.centerYAnchor constraintEqualToAnchor:iconBox.centerYAnchor],
        ]];

        UILabel *titleLabel = [MoosUI labelWithText:title font:[MoosTheme auxFont] color:MoosColor(kMoosInk3)];
        [titleLabel.widthAnchor constraintEqualToConstant:52.0].active = YES;
        [titleLabel setContentHuggingPriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];
        [titleLabel setContentCompressionResistancePriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];

        UILabel *valueLabel = [MoosUI wrappingLabelWithText:value font:[MoosTheme bodyMediumFont] color:valueColor];
        [valueLabel setContentCompressionResistancePriority:(UILayoutPriority)250 forAxis:UILayoutConstraintAxisHorizontal];
        [valueLabel setContentHuggingPriority:(UILayoutPriority)250 forAxis:UILayoutConstraintAxisHorizontal];

        UIImageView *chevron = [[UIImageView alloc] initWithImage:MoosSymbol(@"arrow.up.right", 11.0, UIImageSymbolWeightSemibold)];
        chevron.translatesAutoresizingMaskIntoConstraints = NO;
        chevron.tintColor = MoosColor(kMoosInk4);
        chevron.contentMode = UIViewContentModeCenter;
        chevron.hidden = !tappable;
        [chevron.widthAnchor constraintEqualToConstant:12.0].active = YES;
        [chevron setContentHuggingPriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];
        [chevron setContentCompressionResistancePriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];

        UIStackView *row = [[UIStackView alloc] initWithArrangedSubviews:@[iconBox, titleLabel, valueLabel, chevron]];
        row.axis = UILayoutConstraintAxisHorizontal;
        row.alignment = UIStackViewAlignmentCenter;
        row.spacing = 10.0;
        row.translatesAutoresizingMaskIntoConstraints = NO;
        [row setCustomSpacing:8.0 afterView:iconBox];
        [self addSubview:row];

        [NSLayoutConstraint activateConstraints:@[
            [row.leadingAnchor constraintEqualToAnchor:self.leadingAnchor],
            [row.trailingAnchor constraintEqualToAnchor:self.trailingAnchor],
            [row.topAnchor constraintEqualToAnchor:self.topAnchor constant:5.0],
            [row.bottomAnchor constraintEqualToAnchor:self.bottomAnchor constant:-5.0],
            [self.heightAnchor constraintGreaterThanOrEqualToConstant:40.0],
        ]];

        if (tappable) {
            self.accessibilityTraits = UIAccessibilityTraitButton;
            [self addTarget:self action:@selector(rowTapped) forControlEvents:UIControlEventTouchUpInside];
            [self addTarget:self action:@selector(rowPressed) forControlEvents:UIControlEventTouchDown];
            [self addTarget:self action:@selector(rowReleased) forControlEvents:UIControlEventTouchUpInside | UIControlEventTouchUpOutside | UIControlEventTouchCancel];
        }
    }
    return self;
}

- (void)rowTapped {
    if (self.onTap != nil) self.onTap();
}

- (void)rowPressed {
    self.alpha = 0.55;
}

- (void)rowReleased {
    self.alpha = 1.0;
}

@end

#pragma mark - Conversation row

@interface MoosContactConversationRow : UIControl
@property (nonatomic, copy, nullable) void (^onTap)(void);
- (instancetype)initWithConversation:(NSDictionary *)conversation;
- (void)configureWithConversation:(NSDictionary *)conversation;
@end

@implementation MoosContactConversationRow {
    UILabel *_subjectLabel;
    UILabel *_timeLabel;
    UILabel *_previewLabel;
    MoosPillLabel *_statusPill;
    MoosBadgeView *_badge;
}

- (instancetype)initWithConversation:(NSDictionary *)conversation {
    self = [super initWithFrame:CGRectZero];
    if (self) {
        self.translatesAutoresizingMaskIntoConstraints = NO;
        self.backgroundColor = MoosColor(kMoosPaper);
        self.layer.cornerRadius = 14.0;
        self.layer.borderWidth = 1.0;
        self.layer.borderColor = MoosColor(kMoosLineSoft).CGColor;
        self.layer.masksToBounds = YES;

        _subjectLabel = [MoosUI labelWithText:nil font:[MoosTheme bodyMediumFont] color:MoosColor(kMoosInk)];
        _subjectLabel.lineBreakMode = NSLineBreakByTruncatingTail;
        [_subjectLabel setContentCompressionResistancePriority:(UILayoutPriority)250 forAxis:UILayoutConstraintAxisHorizontal];
        [_subjectLabel setContentHuggingPriority:(UILayoutPriority)250 forAxis:UILayoutConstraintAxisHorizontal];

        _timeLabel = [MoosUI labelWithText:nil font:[MoosTheme smallFont] color:MoosColor(kMoosInk3)];
        _timeLabel.textAlignment = NSTextAlignmentRight;
        [_timeLabel setContentHuggingPriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];
        [_timeLabel setContentCompressionResistancePriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];

        UIStackView *topRow = [[UIStackView alloc] initWithArrangedSubviews:@[_subjectLabel, _timeLabel]];
        topRow.axis = UILayoutConstraintAxisHorizontal;
        topRow.alignment = UIStackViewAlignmentCenter;
        topRow.spacing = 8.0;

        _statusPill = [[MoosPillLabel alloc] initWithText:@"" color:MoosColor(kMoosInk3) background:MoosColor(kMoosOat)];
        [_statusPill setContentHuggingPriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];
        [_statusPill setContentCompressionResistancePriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];

        _previewLabel = [MoosUI labelWithText:nil font:[MoosTheme auxFont] color:MoosColor(kMoosInk3)];
        _previewLabel.lineBreakMode = NSLineBreakByTruncatingTail;
        [_previewLabel setContentCompressionResistancePriority:(UILayoutPriority)250 forAxis:UILayoutConstraintAxisHorizontal];
        [_previewLabel setContentHuggingPriority:(UILayoutPriority)250 forAxis:UILayoutConstraintAxisHorizontal];

        _badge = [[MoosBadgeView alloc] initWithFrame:CGRectZero];

        UIStackView *bottomRow = [[UIStackView alloc] initWithArrangedSubviews:@[_statusPill, _previewLabel, _badge]];
        bottomRow.axis = UILayoutConstraintAxisHorizontal;
        bottomRow.alignment = UIStackViewAlignmentCenter;
        bottomRow.spacing = 8.0;

        UIStackView *stack = [[UIStackView alloc] initWithArrangedSubviews:@[topRow, bottomRow]];
        stack.axis = UILayoutConstraintAxisVertical;
        stack.alignment = UIStackViewAlignmentFill;
        stack.spacing = 7.0;
        stack.translatesAutoresizingMaskIntoConstraints = NO;
        [self addSubview:stack];

        [NSLayoutConstraint activateConstraints:@[
            [stack.leadingAnchor constraintEqualToAnchor:self.leadingAnchor constant:12.0],
            [stack.trailingAnchor constraintEqualToAnchor:self.trailingAnchor constant:-12.0],
            [stack.topAnchor constraintEqualToAnchor:self.topAnchor constant:10.0],
            [stack.bottomAnchor constraintEqualToAnchor:self.bottomAnchor constant:-10.0],
        ]];

        self.accessibilityTraits = UIAccessibilityTraitButton;
        [self addTarget:self action:@selector(rowTapped) forControlEvents:UIControlEventTouchUpInside];
        [self addTarget:self action:@selector(rowPressed) forControlEvents:UIControlEventTouchDown];
        [self addTarget:self action:@selector(rowReleased) forControlEvents:UIControlEventTouchUpInside | UIControlEventTouchUpOutside | UIControlEventTouchCancel];

        [self configureWithConversation:conversation];
    }
    return self;
}

- (void)configureWithConversation:(NSDictionary *)conversation {
    NSString *subject = MoosTrimmed(conversation[@"subject"]);
    _subjectLabel.text = subject.length > 0 ? subject : @"未命名会话";

    NSDate *lastDate = MoosDateFromISO(conversation[@"last_message_at"]);
    if (lastDate == nil) lastDate = MoosDateFromISO(conversation[@"created_at"]);
    _timeLabel.text = lastDate != nil ? MoosFormatListTime(lastDate) : @"";

    NSString *status = MoosString(conversation[@"status"]);
    NSString *statusText = [MoosTheme conversationStatusLabel:status];
    if (statusText.length == 0) statusText = @"进行中";
    UIColor *statusColor = [MoosTheme conversationStatusColor:status];
    UIColor *statusBg = [MoosTheme conversationStatusBackground:status];
    [_statusPill setText:statusText color:statusColor ?: MoosColor(kMoosInk3) background:statusBg ?: MoosColor(kMoosOat)];

    _previewLabel.text = MoosDetailPreviewText(conversation);
    _badge.count = MAX(MoosInteger(conversation[@"unread"]), 0);
}

- (void)rowTapped {
    if (self.onTap != nil) self.onTap();
}

- (void)rowPressed {
    self.alpha = 0.6;
}

- (void)rowReleased {
    self.alpha = 1.0;
}

@end

#pragma mark - ContactDetailViewController

@interface ContactDetailViewController ()

@property (nonatomic, copy) NSString *contactId;
@property (nonatomic, strong, nullable) NSDictionary *contact;
@property (nonatomic, assign) BOOL sending;
@property (nonatomic, assign) BOOL didAutoPop;

@property (nonatomic, strong) MoosTopBar *topBar;
@property (nonatomic, strong, nullable) UIButton *editButton;
@property (nonatomic, strong) UIScrollView *scrollView;
@property (nonatomic, strong) UIStackView *contentStack;
@property (nonatomic, strong) UIView *footerBar;
@property (nonatomic, strong) MoosButton *messageButton;
@property (nonatomic, strong, nullable) MoosEmptyStateView *emptyState;

@end

@implementation ContactDetailViewController

- (instancetype)init {
    return [self initWithContactId:@""];
}

- (instancetype)initWithContactId:(NSString *)contactId {
    self = [super initWithNibName:nil bundle:nil];
    if (self) {
        _contactId = [MoosString(contactId) copy];
    }
    return self;
}

- (void)viewDidLoad {
    [super viewDidLoad];
    self.view.backgroundColor = MoosColor(kMoosPaper);

    [self buildTopBar];
    [self buildScrollView];
    [self buildFooter];

    UILayoutGuide *safe = self.view.safeAreaLayoutGuide;
    [NSLayoutConstraint activateConstraints:@[
        [self.topBar.topAnchor constraintEqualToAnchor:safe.topAnchor],
        [self.topBar.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor],
        [self.topBar.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor],

        [self.scrollView.topAnchor constraintEqualToAnchor:self.topBar.bottomAnchor],
        [self.scrollView.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor],
        [self.scrollView.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor],
        [self.scrollView.bottomAnchor constraintEqualToAnchor:self.footerBar.topAnchor],

        [self.footerBar.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor],
        [self.footerBar.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor],
        [self.footerBar.bottomAnchor constraintEqualToAnchor:safe.bottomAnchor],

        [self.contentStack.topAnchor constraintEqualToAnchor:self.scrollView.contentLayoutGuide.topAnchor constant:12.0],
        [self.contentStack.leadingAnchor constraintEqualToAnchor:self.scrollView.contentLayoutGuide.leadingAnchor constant:16.0],
        [self.contentStack.trailingAnchor constraintEqualToAnchor:self.scrollView.contentLayoutGuide.trailingAnchor constant:-16.0],
        [self.contentStack.bottomAnchor constraintEqualToAnchor:self.scrollView.contentLayoutGuide.bottomAnchor constant:-24.0],
        [self.contentStack.widthAnchor constraintEqualToAnchor:self.scrollView.frameLayoutGuide.widthAnchor constant:-32.0],
    ]];

    NSNotificationCenter *center = [NSNotificationCenter defaultCenter];
    [center addObserver:self selector:@selector(storeChanged:) name:MOOS_STORE_CHANGED_NOTIFICATION object:nil];
    [center addObserver:self selector:@selector(storeChanged:) name:MoosStoreConversationChangedNotification object:nil];

    [self reloadFromStore];
}

- (void)dealloc {
    [[NSNotificationCenter defaultCenter] removeObserver:self];
}

- (void)viewWillAppear:(BOOL)animated {
    [super viewWillAppear:animated];
    [self reloadFromStore];
}

- (void)viewDidAppear:(BOOL)animated {
    [super viewDidAppear:animated];
    if (self.contact == nil) {
        [self scheduleAutoPopIfNeeded];
    }
}

#pragma mark Build

- (void)buildTopBar {
    self.topBar = [[MoosTopBar alloc] initWithTitle:@"联系人详情" subtitle:@"" large:NO];
    self.topBar.showBack = YES;
    __weak typeof(self) weakSelf = self;
    self.topBar.onBack = ^{
        [weakSelf.navigationController popViewControllerAnimated:YES];
    };
    [self.view addSubview:self.topBar];

    UIButton *edit = [self.topBar addTextActionWithTitle:@"编辑"];
    edit.accessibilityLabel = @"编辑联系人";
    [edit addTarget:self action:@selector(editTapped) forControlEvents:UIControlEventTouchUpInside];
    self.editButton = edit;
}

- (void)buildScrollView {
    self.scrollView = [[UIScrollView alloc] initWithFrame:CGRectZero];
    self.scrollView.translatesAutoresizingMaskIntoConstraints = NO;
    self.scrollView.backgroundColor = [UIColor clearColor];
    self.scrollView.alwaysBounceVertical = YES;
    self.scrollView.showsVerticalScrollIndicator = NO;
    self.scrollView.contentInsetAdjustmentBehavior = UIScrollViewContentInsetAdjustmentNever;
    [self.view addSubview:self.scrollView];

    self.contentStack = [[UIStackView alloc] initWithFrame:CGRectZero];
    self.contentStack.axis = UILayoutConstraintAxisVertical;
    self.contentStack.alignment = UIStackViewAlignmentFill;
    self.contentStack.spacing = 18.0;
    self.contentStack.translatesAutoresizingMaskIntoConstraints = NO;
    [self.scrollView addSubview:self.contentStack];
}

- (void)buildFooter {
    self.footerBar = [[UIView alloc] initWithFrame:CGRectZero];
    self.footerBar.translatesAutoresizingMaskIntoConstraints = NO;
    self.footerBar.backgroundColor = MoosColor(kMoosCard);
    [self.view addSubview:self.footerBar];

    UIView *hairline = [[UIView alloc] initWithFrame:CGRectZero];
    hairline.translatesAutoresizingMaskIntoConstraints = NO;
    hairline.backgroundColor = MoosColor(kMoosLineSoft);
    [self.footerBar addSubview:hairline];

    self.messageButton = [[MoosButton alloc] initWithTitle:@"发消息"
                                                     symbol:@"paperplane.fill"
                                                      style:MoosButtonStylePrimary
                                                       size:MoosButtonSizeLarge];
    self.messageButton.translatesAutoresizingMaskIntoConstraints = NO;
    [self.messageButton addTarget:self action:@selector(messageTapped) forControlEvents:UIControlEventTouchUpInside];
    [self.footerBar addSubview:self.messageButton];

    UILayoutGuide *safe = self.view.safeAreaLayoutGuide;
    [NSLayoutConstraint activateConstraints:@[
        [hairline.topAnchor constraintEqualToAnchor:self.footerBar.topAnchor],
        [hairline.leadingAnchor constraintEqualToAnchor:self.footerBar.leadingAnchor],
        [hairline.trailingAnchor constraintEqualToAnchor:self.footerBar.trailingAnchor],
        [hairline.heightAnchor constraintEqualToConstant:1.0],

        [self.messageButton.topAnchor constraintEqualToAnchor:self.footerBar.topAnchor constant:10.0],
        [self.messageButton.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor constant:kMoosMargin],
        [self.messageButton.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor constant:-kMoosMargin],
        [self.messageButton.heightAnchor constraintEqualToConstant:50.0],
        [self.messageButton.bottomAnchor constraintEqualToAnchor:safe.bottomAnchor constant:-10.0],
    ]];
}

#pragma mark Data

- (void)storeChanged:(NSNotification *)notification {
    (void)notification;
    if (!self.isViewLoaded) return;
    if (![NSThread isMainThread]) {
        __weak typeof(self) weakSelf = self;
        dispatch_async(dispatch_get_main_queue(), ^{
            [weakSelf reloadFromStore];
        });
        return;
    }
    [self reloadFromStore];
}

- (void)reloadFromStore {
    if (!self.isViewLoaded) return;
    NSDictionary *contact = self.contactId.length > 0 ? [[MoosStore sharedStore] contactWithId:self.contactId] : nil;
    BOOL wasShowingContent = (self.contact != nil) && !self.scrollView.hidden;
    CGFloat previousOffset = wasShowingContent ? self.scrollView.contentOffset.y : 0.0;
    self.contact = contact;

    if (contact == nil) {
        [self showMissingContact];
        return;
    }

    [self hideMissingContact];

    NSString *company = MoosTrimmed(contact[@"company"]);
    [self.topBar setTitle:@"联系人详情" subtitle:company.length > 0 ? company : @"个人客户"];
    self.editButton.enabled = YES;
    self.editButton.alpha = 1.0;
    self.messageButton.enabled = YES;
    self.footerBar.hidden = NO;
    self.scrollView.hidden = NO;

    [self rebuildContentForContact:contact];

    [self.view layoutIfNeeded];
    CGFloat minimumY = 0.0;
    CGFloat maximumY = MAX(self.scrollView.contentSize.height - self.scrollView.bounds.size.height, 0.0);
    CGFloat targetY = MIN(MAX(previousOffset, minimumY), maximumY);
    self.scrollView.contentOffset = CGPointMake(0.0, targetY);
}

- (void)clearContent {
    NSArray<UIView *> *arranged = [self.contentStack.arrangedSubviews copy];
    for (UIView *view in arranged) {
        [self.contentStack removeArrangedSubview:view];
        [view removeFromSuperview];
    }
}

- (void)addKicker:(NSString *)text {
    UILabel *label = [MoosUI labelWithText:nil font:[MoosTheme kickerFont] color:MoosColor(kMoosInk3)];
    label.attributedText = [MoosTheme kicker:text color:MoosColor(kMoosInk3)];
    [self.contentStack addArrangedSubview:label];
    [self.contentStack setCustomSpacing:6.0 afterView:label];
}

- (MoosCardView *)addCard {
    MoosCardView *card = [[MoosCardView alloc] initWithFrame:CGRectZero];
    [self.contentStack addArrangedSubview:card];
    return card;
}

- (UIStackView *)cardBodyStackInCard:(MoosCardView *)card {
    UIStackView *stack = [[UIStackView alloc] initWithFrame:CGRectZero];
    stack.axis = UILayoutConstraintAxisVertical;
    stack.alignment = UIStackViewAlignmentFill;
    stack.spacing = 10.0;
    stack.translatesAutoresizingMaskIntoConstraints = NO;
    [card addSubview:stack];
    [NSLayoutConstraint activateConstraints:@[
        [stack.leadingAnchor constraintEqualToAnchor:card.leadingAnchor constant:14.0],
        [stack.trailingAnchor constraintEqualToAnchor:card.trailingAnchor constant:-14.0],
        [stack.topAnchor constraintEqualToAnchor:card.topAnchor constant:14.0],
        [stack.bottomAnchor constraintEqualToAnchor:card.bottomAnchor constant:-14.0],
    ]];
    return stack;
}

- (UIView *)hairlineDivider {
    UIView *line = [[UIView alloc] initWithFrame:CGRectZero];
    line.translatesAutoresizingMaskIntoConstraints = NO;
    line.backgroundColor = MoosColor(kMoosLineSoft);
    [line.heightAnchor constraintEqualToConstant:1.0].active = YES;
    return line;
}

#pragma mark Content sections

- (void)rebuildContentForContact:(NSDictionary *)contact {
    [self clearContent];

    [self addKicker:@"客户档案"];
    [self addHeroCardForContact:contact];

    [self addKicker:@"客户价值"];
    [self addStatsCardForContact:contact];

    [self addKicker:@"客户备注"];
    [self addNoteCardForContact:contact];

    [self addKicker:@"渠道与来源"];
    [self addSourceCardForContact:contact];

    [self addKicker:@"最近会话"];
    [self addConversationsCard];
}

- (void)addHeroCardForContact:(NSDictionary *)contact {
    MoosCardView *card = [self addCard];
    UIStackView *stack = [self cardBodyStackInCard:card];
    stack.spacing = 12.0;

    NSString *name = MoosStringOr(contact[@"name"], @"网站访客");
    MoosAvatarView *avatar = [[MoosAvatarView alloc] initWithName:name colorHex:MoosString(contact[@"avatar_color"]) diameter:64.0];
    [avatar.widthAnchor constraintEqualToConstant:64.0].active = YES;
    [avatar.heightAnchor constraintEqualToConstant:64.0].active = YES;
    [avatar setContentHuggingPriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];
    [avatar setContentCompressionResistancePriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];

    UILabel *nameLabel = [MoosUI wrappingLabelWithText:name
                                                  font:[UIFont systemFontOfSize:20.0 weight:UIFontWeightSemibold]
                                                 color:MoosColor(kMoosInk)];

    NSString *company = MoosTrimmed(contact[@"company"]);
    UILabel *companyLabel = [MoosUI wrappingLabelWithText:company.length > 0 ? company : @"个人客户"
                                                     font:[MoosTheme auxFont]
                                                    color:MoosColor(kMoosInk3)];

    UIStackView *identity = [[UIStackView alloc] initWithArrangedSubviews:@[nameLabel, companyLabel]];
    identity.axis = UILayoutConstraintAxisVertical;
    identity.alignment = UIStackViewAlignmentFill;
    identity.spacing = 4.0;
    identity.translatesAutoresizingMaskIntoConstraints = NO;
    [identity setContentCompressionResistancePriority:(UILayoutPriority)250 forAxis:UILayoutConstraintAxisHorizontal];
    [identity setContentHuggingPriority:(UILayoutPriority)250 forAxis:UILayoutConstraintAxisHorizontal];

    UIStackView *headerRow = [[UIStackView alloc] initWithArrangedSubviews:@[avatar, identity]];
    headerRow.axis = UILayoutConstraintAxisHorizontal;
    headerRow.alignment = UIStackViewAlignmentCenter;
    headerRow.spacing = 14.0;
    [stack addArrangedSubview:headerRow];

    NSArray<NSString *> *tags = [self cleanedTagsFromContact:contact];
    MoosDetailTagFlowView *tagFlow = [[MoosDetailTagFlowView alloc] initWithFrame:CGRectZero];
    tagFlow.fallbackInset = 64.0;
    [tagFlow setTags:tags maximum:0];
    if (tags.count > 0) {
        [stack addArrangedSubview:tagFlow];
        [stack setCustomSpacing:12.0 afterView:tagFlow];
    }

    UIView *divider = [self hairlineDivider];
    [stack addArrangedSubview:divider];
    [stack setCustomSpacing:4.0 afterView:divider];

    UIStackView *rows = [[UIStackView alloc] initWithFrame:CGRectZero];
    rows.axis = UILayoutConstraintAxisVertical;
    rows.alignment = UIStackViewAlignmentFill;
    rows.spacing = 2.0;
    rows.translatesAutoresizingMaskIntoConstraints = NO;

    __weak typeof(self) weakSelf = self;
    NSString *email = MoosTrimmed(contact[@"email"]);
    MoosContactInfoRow *emailRow = [[MoosContactInfoRow alloc] initWithSymbol:@"envelope.fill"
                                                                        title:@"邮箱"
                                                                        value:email.length > 0 ? email : @"未填写"
                                                                   valueColor:email.length > 0 ? MoosColor(kMoosForest) : MoosColor(kMoosInk4)
                                                                     tappable:email.length > 0];
    emailRow.accessibilityLabel = [NSString stringWithFormat:@"邮箱：%@", email.length > 0 ? email : @"未填写"];
    if (email.length > 0) {
        emailRow.onTap = ^{
            [weakSelf openEmail:email];
        };
    }
    [rows addArrangedSubview:emailRow];

    NSString *phone = MoosTrimmed(contact[@"phone"]);
    MoosContactInfoRow *phoneRow = [[MoosContactInfoRow alloc] initWithSymbol:@"phone.fill"
                                                                        title:@"电话"
                                                                        value:phone.length > 0 ? phone : @"未填写"
                                                                   valueColor:phone.length > 0 ? MoosColor(kMoosForest) : MoosColor(kMoosInk4)
                                                                     tappable:phone.length > 0];
    phoneRow.accessibilityLabel = [NSString stringWithFormat:@"电话：%@", phone.length > 0 ? phone : @"未填写"];
    if (phone.length > 0) {
        phoneRow.onTap = ^{
            [weakSelf openPhone:phone];
        };
    }
    [rows addArrangedSubview:phoneRow];

    NSString *location = MoosTrimmed(contact[@"location"]);
    MoosContactInfoRow *locationRow = [[MoosContactInfoRow alloc] initWithSymbol:@"mappin.and.ellipse"
                                                                           title:@"地区"
                                                                           value:location.length > 0 ? location : @"未填写"
                                                                      valueColor:location.length > 0 ? MoosColor(kMoosInk) : MoosColor(kMoosInk4)
                                                                        tappable:NO];
    [rows addArrangedSubview:locationRow];

    [stack addArrangedSubview:rows];
}

- (void)addStatsCardForContact:(NSDictionary *)contact {
    MoosCardView *card = [self addCard];

    long long conversations = MAX(MoosInteger(contact[@"conversationCount"]), 0);
    long long orders = MAX(MoosInteger(contact[@"orders"]), 0);
    double ltv = 0.0;
    id rawLtv = contact[@"lifetime_value"];
    if ([rawLtv isKindOfClass:[NSNumber class]]) ltv = [(NSNumber *)rawLtv doubleValue];
    else if ([rawLtv isKindOfClass:[NSString class]]) ltv = [(NSString *)rawLtv doubleValue];
    if (ltv < 0.0) ltv = 0.0;

    NSArray<NSString *> *values = @[
        [NSString stringWithFormat:@"%lld", conversations],
        [NSString stringWithFormat:@"%lld", orders],
        [NSString stringWithFormat:@"¥%@", MoosFormatNumber((long long)llround(ltv))],
    ];
    NSArray<NSString *> *titles = @[ @"会话数", @"订单数", @"累计消费" ];

    NSMutableArray<UIView *> *columns = [NSMutableArray array];
    for (NSUInteger i = 0; i < values.count; i++) {
        UILabel *valueLabel = [MoosUI labelWithText:values[i] font:[MoosTheme metricFont] color:MoosColor(kMoosInk)];
        valueLabel.textAlignment = NSTextAlignmentCenter;
        valueLabel.adjustsFontSizeToFitWidth = YES;
        valueLabel.minimumScaleFactor = 0.55;
        valueLabel.lineBreakMode = NSLineBreakByClipping;

        UILabel *titleLabel = [MoosUI labelWithText:titles[i] font:[MoosTheme auxFont] color:MoosColor(kMoosInk3)];
        titleLabel.textAlignment = NSTextAlignmentCenter;

        UIStackView *column = [[UIStackView alloc] initWithArrangedSubviews:@[valueLabel, titleLabel]];
        column.axis = UILayoutConstraintAxisVertical;
        column.alignment = UIStackViewAlignmentFill;
        column.spacing = 4.0;
        column.translatesAutoresizingMaskIntoConstraints = NO;
        [columns addObject:column];
    }

    NSMutableArray<UIView *> *rowItems = [NSMutableArray array];
    for (NSUInteger i = 0; i < columns.count; i++) {
        if (i > 0) {
            UIView *separator = [[UIView alloc] initWithFrame:CGRectZero];
            separator.translatesAutoresizingMaskIntoConstraints = NO;
            separator.backgroundColor = MoosColor(kMoosLineSoft);
            [separator.widthAnchor constraintEqualToConstant:1.0].active = YES;
            [separator setContentHuggingPriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];
            [rowItems addObject:separator];
        }
        [rowItems addObject:columns[i]];
        if (i > 0) {
            [columns[i].widthAnchor constraintEqualToAnchor:columns[0].widthAnchor].active = YES;
        }
    }

    UIStackView *row = [[UIStackView alloc] initWithArrangedSubviews:rowItems];
    row.axis = UILayoutConstraintAxisHorizontal;
    row.alignment = UIStackViewAlignmentFill;
    row.distribution = UIStackViewDistributionFill;
    row.spacing = 10.0;
    row.translatesAutoresizingMaskIntoConstraints = NO;
    [card addSubview:row];

    [NSLayoutConstraint activateConstraints:@[
        [row.leadingAnchor constraintEqualToAnchor:card.leadingAnchor constant:10.0],
        [row.trailingAnchor constraintEqualToAnchor:card.trailingAnchor constant:-10.0],
        [row.topAnchor constraintEqualToAnchor:card.topAnchor constant:16.0],
        [row.bottomAnchor constraintEqualToAnchor:card.bottomAnchor constant:-16.0],
    ]];
    [row setContentHuggingPriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisVertical];
}

- (void)addNoteCardForContact:(NSDictionary *)contact {
    MoosCardView *card = [self addCard];
    UIStackView *stack = [self cardBodyStackInCard:card];
    NSString *note = MoosTrimmed(contact[@"note"]);
    UILabel *label = [MoosUI wrappingLabelWithText:note.length > 0 ? note : @"暂无备注"
                                              font:[MoosTheme bodyFont]
                                             color:note.length > 0 ? MoosColor(kMoosInk) : MoosColor(kMoosInk4)];
    [stack addArrangedSubview:label];
}

- (void)addSourceCardForContact:(NSDictionary *)contact {
    MoosCardView *card = [self addCard];
    UIStackView *stack = [self cardBodyStackInCard:card];
    stack.spacing = 2.0;

    NSMutableArray<NSString *> *channelLabels = [NSMutableArray array];
    for (id raw in MoosArray(contact[@"channels"])) {
        NSString *channel = MoosTrimmed(raw);
        if (channel.length == 0) continue;
        NSString *label = [MoosTheme channelLabel:channel];
        NSString *text = label.length > 0 ? label : channel;
        if (![channelLabels containsObject:text]) [channelLabels addObject:text];
    }
    if (channelLabels.count == 0) [channelLabels addObject:@"网站聊天"];

    MoosContactInfoRow *channelRow = [[MoosContactInfoRow alloc] initWithSymbol:@"bubble.left.and.bubble.right.fill"
                                                                          title:@"联系渠道"
                                                                          value:[channelLabels componentsJoinedByString:@" · "]
                                                                     valueColor:MoosColor(kMoosInk)
                                                                       tappable:NO];
    [stack addArrangedSubview:channelRow];

    NSString *siteName = [self sourceSiteNameForContact:contact];
    MoosContactInfoRow *siteRow = [[MoosContactInfoRow alloc] initWithSymbol:@"globe"
                                                                       title:@"来源站点"
                                                                       value:siteName.length > 0 ? siteName : @"未关联站点"
                                                                  valueColor:siteName.length > 0 ? MoosColor(kMoosInk) : MoosColor(kMoosInk4)
                                                                    tappable:NO];
    [stack addArrangedSubview:siteRow];

    NSDate *lastSeen = MoosDateFromISO(contact[@"last_seen_at"]);
    MoosContactInfoRow *lastSeenRow = [[MoosContactInfoRow alloc] initWithSymbol:@"clock"
                                                                           title:@"最近活跃"
                                                                           value:lastSeen != nil ? MoosFormatRelative(lastSeen) : @"暂无记录"
                                                                      valueColor:lastSeen != nil ? MoosColor(kMoosInk) : MoosColor(kMoosInk4)
                                                                        tappable:NO];
    [stack addArrangedSubview:lastSeenRow];

    NSDate *created = MoosDateFromISO(contact[@"created_at"]);
    MoosContactInfoRow *createdRow = [[MoosContactInfoRow alloc] initWithSymbol:@"calendar"
                                                                          title:@"加入时间"
                                                                          value:created != nil ? MoosFormatDateTime(created) : @"暂无记录"
                                                                     valueColor:created != nil ? MoosColor(kMoosInk) : MoosColor(kMoosInk4)
                                                                       tappable:NO];
    [stack addArrangedSubview:createdRow];
}

- (void)addConversationsCard {
    MoosCardView *card = [self addCard];
    UIStackView *stack = [self cardBodyStackInCard:card];
    stack.spacing = 8.0;

    NSArray<NSDictionary *> *conversations = [[MoosStore sharedStore] conversationsForContactId:self.contactId];
    if (conversations.count == 0) {
        UILabel *empty = [MoosUI wrappingLabelWithText:@"还没有会话记录" font:[MoosTheme bodyFont] color:MoosColor(kMoosInk3)];
        [stack addArrangedSubview:empty];

        UILabel *hint = [MoosUI wrappingLabelWithText:@"点击下方「发消息」即可开始第一次沟通。" font:[MoosTheme auxFont] color:MoosColor(kMoosInk4)];
        [stack addArrangedSubview:hint];
        return;
    }

    __weak typeof(self) weakSelf = self;
    NSUInteger shown = MIN(conversations.count, (NSUInteger)3);
    for (NSUInteger i = 0; i < shown; i++) {
        NSDictionary *conversation = conversations[i];
        MoosContactConversationRow *row = [[MoosContactConversationRow alloc] initWithConversation:conversation];
        row.onTap = ^{
            NSString *convId = MoosString(conversation[@"id"]);
            if (convId.length == 0) return;
            ConversationViewController *vc = [[ConversationViewController alloc] initWithConversationId:convId];
            [weakSelf.navigationController pushViewController:vc animated:YES];
        };
        [stack addArrangedSubview:row];
    }
    if (conversations.count > shown) {
        UILabel *more = [MoosUI wrappingLabelWithText:[NSString stringWithFormat:@"另有 %lu 段更早的会话，可在会话列表中查看。", (unsigned long)(conversations.count - shown)]
                                                  font:[MoosTheme auxFont]
                                                 color:MoosColor(kMoosInk4)];
        [stack addArrangedSubview:more];
    }
}

#pragma mark Helpers

- (NSArray<NSString *> *)cleanedTagsFromContact:(NSDictionary *)contact {
    NSMutableArray<NSString *> *tags = [NSMutableArray array];
    for (id raw in MoosArray(contact[@"tags"])) {
        if (![raw isKindOfClass:[NSString class]]) continue;
        NSString *tag = MoosTrimmed(raw);
        if (tag.length > 0 && ![tags containsObject:tag]) [tags addObject:tag];
    }
    return tags;
}

- (NSString *)sourceSiteNameForContact:(NSDictionary *)contact {
    NSDictionary *site = MoosDict(contact[@"site"]);
    NSString *name = MoosTrimmed(site[@"name"]);
    if (name.length > 0) return name;
    NSString *domain = MoosTrimmed(site[@"domain"]);
    if (domain.length > 0) return domain;
    NSString *siteId = MoosString(contact[@"site_id"]);
    if (siteId.length == 0) siteId = MoosString(site[@"id"]);
    if (siteId.length > 0) {
        NSDictionary *website = [[MoosStore sharedStore] websiteWithId:siteId];
        NSString *websiteName = MoosTrimmed(website[@"name"]);
        if (websiteName.length > 0) return websiteName;
        NSString *websiteDomain = MoosTrimmed(website[@"domain"]);
        if (websiteDomain.length > 0) return websiteDomain;
        return MoosTrimmed(website[@"key"]);
    }
    return nil;
}

- (void)openURLString:(NSString *)string {
    NSURL *url = [NSURL URLWithString:string];
    if (url == nil) {
        [MoosToast showMessage:@"无法打开对应的应用" style:MoosToastStyleError];
        return;
    }
    UIApplication *app = UIApplication.sharedApplication;
    __weak typeof(self) weakSelf = self;
    [app openURL:url options:@{} completionHandler:^(BOOL success) {
        if (success) return;
        dispatch_async(dispatch_get_main_queue(), ^{
            if (weakSelf != nil) {
                [MoosToast showMessage:@"无法打开对应的应用" style:MoosToastStyleError];
            }
        });
    }];
}

- (void)openEmail:(NSString *)email {
    NSString *encoded = [email stringByAddingPercentEncodingWithAllowedCharacters:[NSCharacterSet URLPathAllowedCharacterSet]];
    if (encoded.length == 0) encoded = email;
    [self openURLString:[NSString stringWithFormat:@"mailto:%@", encoded]];
}

- (void)openPhone:(NSString *)phone {
    NSMutableString *digits = [NSMutableString string];
    for (NSUInteger i = 0; i < phone.length; i++) {
        unichar ch = [phone characterAtIndex:i];
        if ((ch >= '0' && ch <= '9') || ch == '+') {
            [digits appendFormat:@"%C", ch];
        }
    }
    if (digits.length == 0) {
        [MoosToast showMessage:@"号码格式无效" style:MoosToastStyleError];
        return;
    }
    [self openURLString:[NSString stringWithFormat:@"tel:%@", digits]];
}

#pragma mark Missing contact

- (void)showMissingContact {
    self.scrollView.hidden = YES;
    self.footerBar.hidden = YES;
    self.editButton.enabled = NO;
    self.editButton.alpha = 0.4;
    [self.topBar setTitle:@"联系人详情" subtitle:@""];

    if (self.emptyState == nil) {
        __weak typeof(self) weakSelf = self;
        MoosEmptyStateView *state = [[MoosEmptyStateView alloc] initWithSymbol:@"person.crop.circle.badge.questionmark"
                                                                          title:@"联系人不存在"
                                                                        message:@"该联系人可能已被删除，或链接已失效。"
                                                                    actionTitle:@"返回联系人列表"];
        state.onAction = ^{
            [weakSelf.navigationController popViewControllerAnimated:YES];
        };
        self.emptyState = state;
        [self.view addSubview:state];
        [NSLayoutConstraint activateConstraints:@[
            [state.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor constant:8.0],
            [state.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor constant:-8.0],
            [state.topAnchor constraintEqualToAnchor:self.topBar.bottomAnchor],
            [state.bottomAnchor constraintEqualToAnchor:self.view.safeAreaLayoutGuide.bottomAnchor],
        ]];
    }
    self.emptyState.hidden = NO;

    if (self.isViewLoaded && self.view.window != nil) {
        [self scheduleAutoPopIfNeeded];
    }
}

- (void)hideMissingContact {
    self.emptyState.hidden = YES;
}

- (void)scheduleAutoPopIfNeeded {
    if (self.didAutoPop) return;
    self.didAutoPop = YES;
    __weak typeof(self) weakSelf = self;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(1.6 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
        ContactDetailViewController *strong = weakSelf;
        if (strong == nil) return;
        if (strong.contact != nil) return;
        if (strong.navigationController.topViewController == strong) {
            [strong.navigationController popViewControllerAnimated:YES];
        }
    });
}

#pragma mark Actions

- (void)editTapped {
    if (self.contact == nil) return;
    ContactEditViewController *edit = [[ContactEditViewController alloc] initWithContact:self.contact];
    [self.navigationController pushViewController:edit animated:YES];
}

- (void)messageTapped {
    if (self.contact == nil || self.sending) return;
    MoosStore *store = [MoosStore sharedStore];
    NSString *contactId = self.contactId;
    if (contactId.length == 0) return;

    NSDictionary *ongoing = [store ongoingConversationForContactId:contactId];
    NSString *ongoingId = MoosString(ongoing[@"id"]);
    if (ongoing != nil && ongoingId.length > 0) {
        ConversationViewController *vc = [[ConversationViewController alloc] initWithConversationId:ongoingId];
        [self.navigationController pushViewController:vc animated:YES];
        return;
    }

    NSString *siteId = MoosString(self.contact[@"site_id"]);
    if (siteId.length == 0) siteId = MoosString(MoosDict(self.contact[@"site"])[@"id"]);
    if (siteId.length == 0) siteId = MoosString(store.websites.firstObject[@"id"]);

    NSString *name = MoosStringOr(self.contact[@"name"], @"客户");
    NSString *subject = [NSString stringWithFormat:@"与 %@ 的会话", name];

    self.sending = YES;
    self.messageButton.loading = YES;
    __weak typeof(self) weakSelf = self;
    [store createConversationWithContactId:contactId
                                    siteId:siteId
                                   subject:subject
                                completion:^(NSDictionary * _Nullable conversation, NSError * _Nullable error) {
        ContactDetailViewController *strong = weakSelf;
        if (strong == nil) return;
        strong.sending = NO;
        strong.messageButton.loading = NO;
        if (conversation != nil) {
            NSString *convId = MoosString(conversation[@"id"]);
            if (convId.length == 0) {
                NSDictionary *latest = [[MoosStore sharedStore] conversationsForContactId:strong.contactId].firstObject;
                convId = MoosString(latest[@"id"]);
            }
            if (convId.length > 0) {
                ConversationViewController *vc = [[ConversationViewController alloc] initWithConversationId:convId];
                [strong.navigationController pushViewController:vc animated:YES];
                return;
            }
        }
        NSString *message = error != nil ? [MoosApi messageForError:error] : @"发起会话失败，请稍后重试";
        [MoosToast showMessage:message style:MoosToastStyleError];
    }];
}

@end
