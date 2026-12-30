//
//  MoosUI.m
//  MossDesk
//

#import "MoosUI.h"

NS_ASSUME_NONNULL_BEGIN

#pragma mark - Symbols

UIImage *MoosSymbol(NSString *name, CGFloat pointSize, UIImageSymbolWeight weight) {
    UIImageSymbolConfiguration *config = [UIImageSymbolConfiguration configurationWithPointSize:pointSize weight:weight];
    UIImage *image = [UIImage systemImageNamed:name withConfiguration:config];
    if (image) return image;
    image = [UIImage systemImageNamed:@"circle.fill" withConfiguration:config];
    return image ?: [UIImage new];
}

static UIWindow * _Nullable MoosKeyWindow(void) {
    for (UIScene *scene in UIApplication.sharedApplication.connectedScenes) {
        if (![scene isKindOfClass:[UIWindowScene class]]) continue;
        UIWindowScene *windowScene = (UIWindowScene *)scene;
        for (UIWindow *window in windowScene.windows) {
            if (window.isKeyWindow) return window;
        }
        if (windowScene.windows.firstObject) return windowScene.windows.firstObject;
    }
    return nil;
}

#pragma mark - MoosUI

@implementation MoosUI

+ (UILabel *)labelWithText:(nullable NSString *)text font:(UIFont *)font color:(UIColor *)color {
    UILabel *label = [[UILabel alloc] init];
    label.translatesAutoresizingMaskIntoConstraints = NO;
    label.text = text;
    label.font = font;
    label.textColor = color;
    label.numberOfLines = 1;
    label.lineBreakMode = NSLineBreakByTruncatingTail;
    return label;
}

+ (UILabel *)wrappingLabelWithText:(nullable NSString *)text font:(UIFont *)font color:(UIColor *)color {
    UILabel *label = [self labelWithText:text font:font color:color];
    label.numberOfLines = 0;
    label.lineBreakMode = NSLineBreakByWordWrapping;
    return label;
}

+ (UIStackView *)stackWithViews:(NSArray<UIView *> *)views axis:(UILayoutConstraintAxis)axis spacing:(CGFloat)spacing {
    UIStackView *stack = [[UIStackView alloc] initWithArrangedSubviews:views];
    stack.translatesAutoresizingMaskIntoConstraints = NO;
    stack.axis = axis;
    stack.spacing = spacing;
    stack.alignment = axis == UILayoutConstraintAxisHorizontal ? UIStackViewAlignmentCenter : UIStackViewAlignmentFill;
    return stack;
}

+ (UIView *)spacer {
    UIView *view = [[UIView alloc] init];
    view.translatesAutoresizingMaskIntoConstraints = NO;
    [view setContentHuggingPriority:(UILayoutPriority)1 forAxis:UILayoutConstraintAxisHorizontal];
    [view setContentCompressionResistancePriority:(UILayoutPriority)1 forAxis:UILayoutConstraintAxisHorizontal];
    return view;
}

+ (UIButton *)iconButtonWithSymbol:(NSString *)symbol color:(UIColor *)color {
    UIButton *button = [UIButton buttonWithType:UIButtonTypeSystem];
    button.translatesAutoresizingMaskIntoConstraints = NO;
    [button setImage:MoosSymbol(symbol, 17, UIImageSymbolWeightMedium) forState:UIControlStateNormal];
    button.tintColor = color;
    [NSLayoutConstraint activateConstraints:@[
        [button.widthAnchor constraintEqualToConstant:44],
        [button.heightAnchor constraintEqualToConstant:44],
    ]];
    return button;
}

+ (UIButton *)textButtonWithTitle:(NSString *)title color:(UIColor *)color {
    UIButton *button = [UIButton buttonWithType:UIButtonTypeSystem];
    button.translatesAutoresizingMaskIntoConstraints = NO;
    [button setTitle:title forState:UIControlStateNormal];
    button.titleLabel.font = [UIFont systemFontOfSize:15 weight:UIFontWeightSemibold];
    [button setTitleColor:color forState:UIControlStateNormal];
    button.tintColor = color;
    [button.heightAnchor constraintEqualToConstant:44].active = YES;
    return button;
}

+ (void)styleCard:(UIView *)view {
    view.backgroundColor = MoosColor(kMoosCard);
    view.layer.cornerRadius = kMoosRadiusCard;
    view.layer.borderWidth = 1;
    view.layer.borderColor = MoosColor(kMoosLine).CGColor;
    view.layer.masksToBounds = NO;
    view.layer.shadowColor = [UIColor blackColor].CGColor;
    view.layer.shadowOpacity = 0.06f;
    view.layer.shadowRadius = 10;
    view.layer.shadowOffset = CGSizeMake(0, 2);
}

+ (void)styleInputContainer:(UIView *)view {
    view.backgroundColor = MoosColor(kMoosCard);
    view.layer.cornerRadius = kMoosRadiusInput;
    view.layer.borderWidth = 1;
    view.layer.borderColor = MoosColor(kMoosLine).CGColor;
    view.layer.masksToBounds = YES;
}

+ (void)pinViewToEdges:(UIView *)view inView:(UIView *)container {
    view.translatesAutoresizingMaskIntoConstraints = NO;
    [container addSubview:view];
    [NSLayoutConstraint activateConstraints:@[
        [view.leadingAnchor constraintEqualToAnchor:container.leadingAnchor],
        [view.trailingAnchor constraintEqualToAnchor:container.trailingAnchor],
        [view.topAnchor constraintEqualToAnchor:container.topAnchor],
        [view.bottomAnchor constraintEqualToAnchor:container.bottomAnchor],
    ]];
}

@end

#pragma mark - MoosCardView

@implementation MoosCardView

- (instancetype)initWithFrame:(CGRect)frame {
    self = [super initWithFrame:frame];
    if (self) {
        self.translatesAutoresizingMaskIntoConstraints = NO;
        [MoosUI styleCard:self];
    }
    return self;
}

- (nullable instancetype)initWithCoder:(NSCoder *)coder {
    self = [super initWithCoder:coder];
    if (self) {
        self.translatesAutoresizingMaskIntoConstraints = NO;
        [MoosUI styleCard:self];
    }
    return self;
}

@end

#pragma mark - MoosAvatarView

@interface MoosAvatarView ()
@property (nonatomic, strong) UILabel *initialLabel;
@end

@implementation MoosAvatarView

- (instancetype)initWithName:(NSString * _Nullable)name colorHex:(NSString * _Nullable)hex diameter:(CGFloat)diameter {
    self = [super initWithFrame:CGRectZero];
    if (self) {
        self.translatesAutoresizingMaskIntoConstraints = NO;
        _diameter = diameter;
        _initialLabel = [[UILabel alloc] init];
        _initialLabel.textAlignment = NSTextAlignmentCenter;
        _initialLabel.font = [UIFont systemFontOfSize:diameter * 0.40f weight:UIFontWeightSemibold];
        [self addSubview:_initialLabel];
        self.layer.masksToBounds = YES;
        [self configureWithName:name colorHex:hex];
    }
    return self;
}

- (void)configureWithName:(NSString * _Nullable)name colorHex:(NSString * _Nullable)hex {
    UIColor *background = [MoosTheme avatarColorForHex:hex name:name ?: @""];
    self.backgroundColor = background;
    self.initialLabel.text = MoosInitialForName(name);
    self.initialLabel.textColor = [MoosTheme avatarInkForBackground:background];
    [self setNeedsLayout];
}

- (void)setDiameter:(CGFloat)diameter {
    if (_diameter == diameter) return;
    _diameter = diameter;
    self.initialLabel.font = [UIFont systemFontOfSize:diameter * 0.40f weight:UIFontWeightSemibold];
    [self setNeedsLayout];
    [self invalidateIntrinsicContentSize];
}

- (CGSize)intrinsicContentSize {
    CGFloat side = self.diameter > 0 ? self.diameter : 40;
    return CGSizeMake(side, side);
}

- (void)layoutSubviews {
    [super layoutSubviews];
    self.initialLabel.frame = self.bounds;
    self.layer.cornerRadius = CGRectGetWidth(self.bounds) / 2.0f;
}

@end

#pragma mark - MoosPillLabel

@interface MoosPillLabel ()
@property (nonatomic, assign, readonly) UIEdgeInsets insets;
@end

@implementation MoosPillLabel

- (instancetype)initWithText:(nullable NSString *)text color:(UIColor *)color background:(UIColor *)background {
    self = [super initWithFrame:CGRectZero];
    if (self) {
        self.translatesAutoresizingMaskIntoConstraints = NO;
        _insets = UIEdgeInsetsMake(3, 8, 3, 8);
        self.font = [UIFont systemFontOfSize:12 weight:UIFontWeightSemibold];
        self.textAlignment = NSTextAlignmentCenter;
        self.numberOfLines = 1;
        self.lineBreakMode = NSLineBreakByTruncatingTail;
        self.layer.masksToBounds = YES;
        self.backgroundColor = background;
        self.textColor = color;
        self.text = text;
        [self setContentHuggingPriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];
        [self setContentCompressionResistancePriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];
    }
    return self;
}

- (void)setText:(nullable NSString *)text color:(UIColor *)color background:(UIColor *)background {
    self.text = text;
    self.textColor = color;
    self.backgroundColor = background;
    [self invalidateIntrinsicContentSize];
    [self setNeedsLayout];
}

- (CGSize)intrinsicContentSize {
    CGSize size = [super intrinsicContentSize];
    return CGSizeMake(size.width + self.insets.left + self.insets.right,
                      size.height + self.insets.top + self.insets.bottom);
}

- (CGSize)sizeThatFits:(CGSize)size {
    CGSize fitted = [super sizeThatFits:size];
    return CGSizeMake(fitted.width + self.insets.left + self.insets.right,
                      fitted.height + self.insets.top + self.insets.bottom);
}

- (void)drawTextInRect:(CGRect)rect {
    [super drawTextInRect:UIEdgeInsetsInsetRect(rect, self.insets)];
}

- (void)layoutSubviews {
    [super layoutSubviews];
    self.layer.cornerRadius = CGRectGetHeight(self.bounds) / 2.0f;
}

@end

#pragma mark - MoosBadgeView

@interface MoosBadgeView ()
@property (nonatomic, strong) UILabel *label;
@end

@implementation MoosBadgeView

- (instancetype)initWithFrame:(CGRect)frame {
    self = [super initWithFrame:frame];
    if (self) {
        self.translatesAutoresizingMaskIntoConstraints = NO;
        self.backgroundColor = MoosColor(kMoosCoral);
        self.layer.masksToBounds = YES;
        _label = [[UILabel alloc] init];
        _label.textAlignment = NSTextAlignmentCenter;
        _label.font = [UIFont systemFontOfSize:11 weight:UIFontWeightBold];
        _label.textColor = [UIColor whiteColor];
        [self addSubview:_label];
        self.hidden = YES;
        [self setContentHuggingPriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];
        [self setContentCompressionResistancePriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];
    }
    return self;
}

- (void)setCount:(NSInteger)count {
    _count = MAX(count, 0);
    if (_count <= 0) {
        self.hidden = YES;
        self.label.text = nil;
    } else {
        self.hidden = NO;
        self.label.text = _count > 99 ? @"99+" : [NSString stringWithFormat:@"%ld", (long)_count];
    }
    [self invalidateIntrinsicContentSize];
    [self setNeedsLayout];
}

- (CGSize)intrinsicContentSize {
    if (self.count <= 0) return CGSizeMake(0, 18);
    CGSize textSize = [self.label sizeThatFits:CGSizeMake(CGFLOAT_MAX, 18)];
    CGFloat width = MAX(18, ceil(textSize.width) + 10);
    return CGSizeMake(width, 18);
}

- (void)layoutSubviews {
    [super layoutSubviews];
    self.label.frame = self.bounds;
    self.layer.cornerRadius = CGRectGetHeight(self.bounds) / 2.0f;
}

@end

#pragma mark - Private chip control

@interface MoosChipControl : UIControl
@property (nonatomic, copy) NSString *chipTitle;
@property (nonatomic, copy) void (^onTap)(void);
- (instancetype)initWithTitle:(NSString *)title;
@end

@implementation MoosChipControl {
    UILabel *_label;
}

- (instancetype)initWithTitle:(NSString *)title {
    self = [super initWithFrame:CGRectZero];
    if (self) {
        self.translatesAutoresizingMaskIntoConstraints = NO;
        _chipTitle = [title copy];
        _label = [[UILabel alloc] init];
        _label.font = [UIFont systemFontOfSize:13 weight:UIFontWeightMedium];
        _label.textAlignment = NSTextAlignmentCenter;
        _label.lineBreakMode = NSLineBreakByTruncatingTail;
        _label.userInteractionEnabled = NO;
        [self addSubview:_label];
        self.isAccessibilityElement = YES;
        self.accessibilityTraits = UIAccessibilityTraitButton;
        self.accessibilityLabel = title;
        self.accessibilityIdentifier = title;
        [self updateAppearance];
    }
    return self;
}

- (void)setSelected:(BOOL)selected {
    [super setSelected:selected];
    [self updateAppearance];
}

- (void)setHighlighted:(BOOL)highlighted {
    [super setHighlighted:highlighted];
    [self updateAppearance];
}

- (void)updateAppearance {
    self.layer.cornerRadius = 16;
    self.layer.masksToBounds = YES;
    _label.text = self.chipTitle;
    if (self.selected) {
        self.backgroundColor = MoosColor(kMoosForest);
        self.layer.borderWidth = 0;
        self.layer.borderColor = [UIColor clearColor].CGColor;
        _label.textColor = MoosColor(kMoosCard);
        _label.font = [UIFont systemFontOfSize:13 weight:UIFontWeightSemibold];
        self.accessibilityTraits = UIAccessibilityTraitButton | UIAccessibilityTraitSelected;
    } else {
        self.backgroundColor = self.highlighted ? MoosColor(kMoosOat) : MoosColor(kMoosCard);
        self.layer.borderWidth = 1;
        self.layer.borderColor = MoosColor(kMoosLine).CGColor;
        _label.textColor = MoosColor(kMoosInk2);
        _label.font = [UIFont systemFontOfSize:13 weight:UIFontWeightMedium];
        self.accessibilityTraits = UIAccessibilityTraitButton;
    }
}

- (CGSize)intrinsicContentSize {
    CGSize textSize = [_label sizeThatFits:CGSizeMake(CGFLOAT_MAX, 32)];
    return CGSizeMake(ceil(textSize.width) + 24, 32);
}

- (void)layoutSubviews {
    [super layoutSubviews];
    _label.frame = self.bounds;
}

- (BOOL)beginTracking:(UITouch *)touch withEvent:(UIEvent *)event {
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
    if (inside && self.onTap) self.onTap();
}

- (void)cancelTrackingWithEvent:(nullable UIEvent *)event {
    self.highlighted = NO;
}

@end

#pragma mark - MoosFilterChips

@interface MoosFilterChips ()
@property (nonatomic, copy, readwrite) NSArray<NSDictionary *> *items;
@property (nonatomic, copy, readwrite) NSString *selectedValue;
@property (nonatomic, strong) UIScrollView *scrollView;
@property (nonatomic, strong) UIStackView *stack;
@property (nonatomic, strong) NSMutableArray<MoosChipControl *> *chips;
@end

@implementation MoosFilterChips

- (instancetype)initWithItems:(NSArray<NSDictionary *> *)items selectedValue:(NSString *)selectedValue {
    self = [super initWithFrame:CGRectZero];
    if (self) {
        self.translatesAutoresizingMaskIntoConstraints = NO;
        _chips = [NSMutableArray array];
        _scrollView = [[UIScrollView alloc] init];
        _scrollView.translatesAutoresizingMaskIntoConstraints = NO;
        _scrollView.showsHorizontalScrollIndicator = NO;
        _scrollView.showsVerticalScrollIndicator = NO;
        _scrollView.alwaysBounceHorizontal = YES;
        [self addSubview:_scrollView];
        _stack = [[UIStackView alloc] init];
        _stack.translatesAutoresizingMaskIntoConstraints = NO;
        _stack.axis = UILayoutConstraintAxisHorizontal;
        _stack.spacing = 8;
        _stack.alignment = UIStackViewAlignmentCenter;
        [_scrollView addSubview:_stack];
        [NSLayoutConstraint activateConstraints:@[
            [_scrollView.leadingAnchor constraintEqualToAnchor:self.leadingAnchor],
            [_scrollView.trailingAnchor constraintEqualToAnchor:self.trailingAnchor],
            [_scrollView.topAnchor constraintEqualToAnchor:self.topAnchor],
            [_scrollView.bottomAnchor constraintEqualToAnchor:self.bottomAnchor],
            [_stack.leadingAnchor constraintEqualToAnchor:_scrollView.contentLayoutGuide.leadingAnchor constant:16],
            [_stack.trailingAnchor constraintEqualToAnchor:_scrollView.contentLayoutGuide.trailingAnchor constant:-16],
            [_stack.topAnchor constraintEqualToAnchor:_scrollView.contentLayoutGuide.topAnchor constant:4],
            [_stack.bottomAnchor constraintEqualToAnchor:_scrollView.contentLayoutGuide.bottomAnchor constant:-4],
            [_stack.heightAnchor constraintEqualToConstant:32],
            [_scrollView.heightAnchor constraintEqualToConstant:40],
        ]];
        [self setItems:items selectedValue:selectedValue];
    }
    return self;
}

- (CGSize)intrinsicContentSize {
    return CGSizeMake(UIViewNoIntrinsicMetric, 40);
}

- (void)setItems:(NSArray<NSDictionary *> *)items selectedValue:(NSString *)selectedValue {
    _items = [items copy];
    NSArray<NSString *> *titles = [items valueForKey:@"title"];
    BOOL known = NO;
    for (NSDictionary *item in items) {
        NSString *value = MoosString(item[@"value"]);
        if ([value isEqualToString:selectedValue]) known = YES;
    }
    if (!known && items.count > 0) {
        selectedValue = MoosString([items.firstObject objectForKey:@"value"]);
    }
    _selectedValue = [selectedValue copy] ?: @"";
    for (MoosChipControl *chip in self.chips) {
        [chip removeFromSuperview];
    }
    [self.chips removeAllObjects];
    __weak typeof(self) weakSelf = self;
    [items enumerateObjectsUsingBlock:^(NSDictionary *item, NSUInteger idx, BOOL *stop) {
        NSString *value = MoosString(item[@"value"]);
        NSString *title = MoosString(item[@"title"]);
        if (title.length == 0 && idx < titles.count) title = titles[idx];
        MoosChipControl *chip = [[MoosChipControl alloc] initWithTitle:title];
        chip.selected = [value isEqualToString:weakSelf.selectedValue];
        chip.onTap = ^{
            MoosFilterChips *strongSelf = weakSelf;
            if (!strongSelf) return;
            if ([strongSelf.selectedValue isEqualToString:value]) return;
            [strongSelf selectChipWithValue:value notify:YES];
        };
        [weakSelf.chips addObject:chip];
        [weakSelf.stack addArrangedSubview:chip];
    }];
    [self setNeedsLayout];
}

- (void)selectChipWithValue:(NSString *)value notify:(BOOL)notify {
    self.selectedValue = value;
    for (MoosChipControl *chip in self.chips) {
        if ([chip.chipTitle isEqualToString:value]) {
            chip.selected = YES;
        }
    }
    // Re-evaluate against backing items because chip titles include counts.
    for (NSUInteger i = 0; i < self.chips.count && i < self.items.count; i++) {
        NSString *itemValue = MoosString([self.items[i] objectForKey:@"value"]);
        self.chips[i].selected = [itemValue isEqualToString:value];
    }
    if (notify && self.onChange) self.onChange(value);
}

@end

#pragma mark - MoosButton

@interface MoosButton ()
@property (nonatomic, assign, readwrite) MoosButtonStyle style;
@property (nonatomic, assign, readwrite) MoosButtonSize buttonSize;
@property (nonatomic, copy, nullable) NSString *symbolName;
@property (nonatomic, strong) UIStackView *contentStack;
@property (nonatomic, strong) UIImageView *iconView;
@property (nonatomic, strong) UILabel *titleLabel;
@property (nonatomic, strong) UIActivityIndicatorView *spinner;
@property (nonatomic, assign) CGFloat horizontalPadding;
@property (nonatomic, assign) CGFloat iconSize;
@end

@implementation MoosButton

- (instancetype)initWithTitle:(NSString *)title
                       symbol:(nullable NSString *)symbol
                        style:(MoosButtonStyle)style
                         size:(MoosButtonSize)size {
    self = [super initWithFrame:CGRectZero];
    if (self) {
        self.translatesAutoresizingMaskIntoConstraints = NO;
        _style = style;
        _buttonSize = size;
        _title = [title copy];
        _symbolName = [symbol copy];
        _horizontalPadding = size == MoosButtonSizeSmall ? 12 : 18;
        _iconSize = size == MoosButtonSizeSmall ? 13 : 16;

        _titleLabel = [[UILabel alloc] init];
        _titleLabel.textAlignment = NSTextAlignmentCenter;
        _titleLabel.numberOfLines = 1;
        _titleLabel.lineBreakMode = NSLineBreakByTruncatingTail;
        _titleLabel.userInteractionEnabled = NO;
        _titleLabel.text = title;

        _iconView = [[UIImageView alloc] init];
        _iconView.translatesAutoresizingMaskIntoConstraints = NO;
        _iconView.contentMode = UIViewContentModeScaleAspectFit;
        _iconView.userInteractionEnabled = NO;
        _iconView.hidden = (symbol.length == 0);
        if (symbol.length > 0) {
            _iconView.image = MoosSymbol(symbol, _iconSize, UIImageSymbolWeightSemibold);
        }

        _contentStack = [[UIStackView alloc] initWithArrangedSubviews:symbol.length > 0 ? @[_iconView, _titleLabel] : @[_titleLabel]];
        _contentStack.translatesAutoresizingMaskIntoConstraints = NO;
        _contentStack.axis = UILayoutConstraintAxisHorizontal;
        _contentStack.alignment = UIStackViewAlignmentCenter;
        _contentStack.spacing = 8;
        _contentStack.userInteractionEnabled = NO;
        [self addSubview:_contentStack];

        _spinner = [[UIActivityIndicatorView alloc] initWithActivityIndicatorStyle:UIActivityIndicatorViewStyleMedium];
        _spinner.translatesAutoresizingMaskIntoConstraints = NO;
        _spinner.hidesWhenStopped = YES;
        _spinner.userInteractionEnabled = NO;
        [self addSubview:_spinner];

        [NSLayoutConstraint activateConstraints:@[
            [_contentStack.leadingAnchor constraintEqualToAnchor:self.leadingAnchor constant:_horizontalPadding],
            [_contentStack.trailingAnchor constraintEqualToAnchor:self.trailingAnchor constant:-_horizontalPadding],
            [_contentStack.centerYAnchor constraintEqualToAnchor:self.centerYAnchor],
            [_iconView.widthAnchor constraintEqualToConstant:_iconSize],
            [_iconView.heightAnchor constraintEqualToConstant:_iconSize],
            [_spinner.centerXAnchor constraintEqualToAnchor:self.centerXAnchor],
            [_spinner.centerYAnchor constraintEqualToAnchor:self.centerYAnchor],
            [self.heightAnchor constraintEqualToConstant:(CGFloat)size],
        ]];

        self.layer.cornerRadius = size == MoosButtonSizeSmall ? 11 : kMoosRadiusButton;
        self.layer.masksToBounds = YES;
        self.isAccessibilityElement = YES;
        self.accessibilityTraits = UIAccessibilityTraitButton;
        self.accessibilityLabel = title;
        [self updateAppearance];
    }
    return self;
}

+ (instancetype)buttonWithTitle:(NSString *)title
                         symbol:(nullable NSString *)symbol
                          style:(MoosButtonStyle)style
                           size:(MoosButtonSize)size
                         target:(nullable id)target
                         action:(nullable SEL)action {
    MoosButton *button = [[MoosButton alloc] initWithTitle:title symbol:symbol style:style size:size];
    if (target && action) {
        [button addTarget:target action:action forControlEvents:UIControlEventTouchUpInside];
    }
    return button;
}

- (void)setTitle:(NSString *)title {
    _title = [title copy] ?: @"";
    self.titleLabel.text = _title;
    self.accessibilityLabel = _title;
    [self invalidateIntrinsicContentSize];
}

- (void)setTitleText:(NSString *)title {
    self.title = title;
}

- (void)setSymbolName:(nullable NSString *)symbol {
    if ((symbol == nil && _symbolName == nil) || [symbol isEqualToString:_symbolName]) {
        if (symbol.length > 0) {
            _symbolName = [symbol copy];
        }
        return;
    }
    _symbolName = [symbol copy];
    BOOL hasSymbol = symbol.length > 0;
    if (hasSymbol) {
        self.iconView.image = MoosSymbol(symbol, self.iconSize, UIImageSymbolWeightSemibold);
        [self.iconView setHidden:NO];
        if (![self.contentStack.arrangedSubviews containsObject:self.iconView]) {
            [self.contentStack insertArrangedSubview:self.iconView atIndex:0];
        }
    } else {
        [self.iconView removeFromSuperview];
    }
    [self updateAppearance];
    [self invalidateIntrinsicContentSize];
}

- (void)setStyle:(MoosButtonStyle)style {
    if (_style == style) return;
    _style = style;
    [self updateAppearance];
}

- (void)setLoading:(BOOL)loading {
    if (_loading == loading) return;
    _loading = loading;
    if (loading) {
        [self.spinner startAnimating];
        self.contentStack.alpha = 0;
        self.userInteractionEnabled = NO;
    } else {
        [self.spinner stopAnimating];
        self.contentStack.alpha = 1;
        self.userInteractionEnabled = YES;
    }
    [self updateAppearance];
}

- (void)setEnabled:(BOOL)enabled {
    [super setEnabled:enabled];
    [self updateAppearance];
}

- (void)setHighlighted:(BOOL)highlighted {
    [super setHighlighted:highlighted];
    [self updateAppearance];
}

- (void)updateAppearance {
    UIColor *background = [UIColor clearColor];
    UIColor *foreground = MoosColor(kMoosInk);
    BOOL border = NO;
    if (!self.enabled && !self.loading) {
        if (self.style == MoosButtonStyleOutline || self.style == MoosButtonStyleGhost) {
            background = [UIColor clearColor];
            foreground = MoosColor(kMoosInk4);
        } else {
            background = MoosColor(kMoosLineSoft);
            foreground = MoosColor(kMoosInk4);
        }
    } else {
        switch (self.style) {
            case MoosButtonStylePrimary:
                background = self.highlighted ? MoosColor(kMoosForest2) : MoosColor(kMoosForest);
                foreground = MoosColor(kMoosCard);
                break;
            case MoosButtonStyleAccent:
                background = self.highlighted ? MoosColor(0xD25A3Bu) : MoosColor(kMoosCoral);
                foreground = [UIColor whiteColor];
                break;
            case MoosButtonStyleOutline:
                background = self.highlighted ? MoosColor(kMoosOat) : MoosColor(kMoosCard);
                foreground = MoosColor(kMoosInk);
                border = YES;
                break;
            case MoosButtonStyleSoft:
                background = self.highlighted ? MoosColor(0xD5E1D9u) : MoosColor(kMoosForestSoft);
                foreground = MoosColor(kMoosForest);
                break;
            case MoosButtonStyleGhost:
                background = self.highlighted ? MoosColor(kMoosForestSoft) : [UIColor clearColor];
                foreground = MoosColor(kMoosForest);
                break;
            case MoosButtonStyleDanger:
                background = self.highlighted ? MoosColor(0xEFD3CCu) : MoosColor(kMoosRedSoft);
                foreground = MoosColor(kMoosRed);
                break;
        }
    }
    self.backgroundColor = background;
    self.layer.borderWidth = border ? 1 : 0;
    self.layer.borderColor = border ? MoosColor(kMoosLine).CGColor : [UIColor clearColor].CGColor;
    self.titleLabel.textColor = foreground;
    self.iconView.tintColor = foreground;
    self.spinner.color = foreground;
    CGFloat fontSize = self.buttonSize == MoosButtonSizeSmall ? 13 : 15;
    self.titleLabel.font = [UIFont systemFontOfSize:fontSize weight:UIFontWeightSemibold];
    if (self.loading) self.contentStack.alpha = 0;
}

- (CGSize)intrinsicContentSize {
    CGSize textSize = [self.titleLabel sizeThatFits:CGSizeMake(CGFLOAT_MAX, (CGFloat)self.buttonSize)];
    CGFloat width = ceil(textSize.width) + 2 * self.horizontalPadding;
    if (self.symbolName.length > 0) width += self.iconSize + 8;
    return CGSizeMake(width, (CGFloat)self.buttonSize);
}

- (BOOL)beginTracking:(UITouch *)touch withEvent:(UIEvent *)event {
    if (self.loading) return NO;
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
    if (inside && !self.loading) {
        [self sendActionsForControlEvents:UIControlEventTouchUpInside];
    }
}

- (void)cancelTrackingWithEvent:(nullable UIEvent *)event {
    self.highlighted = NO;
}

@end

#pragma mark - MoosTextField

@interface MoosTextField () <UITextFieldDelegate>
@property (nonatomic, assign) BOOL errorState;
@property (nonatomic, strong, nullable) UIButton *eyeButton;
@property (nonatomic, assign) BOOL updatingSecure;
@end

@implementation MoosTextField

- (instancetype)initWithPlaceholder:(nullable NSString *)placeholder {
    self = [super initWithFrame:CGRectZero];
    if (self) {
        self.translatesAutoresizingMaskIntoConstraints = NO;
        self.font = [MoosTheme bodyFont];
        self.textColor = MoosColor(kMoosInk);
        self.backgroundColor = MoosColor(kMoosCard);
        self.layer.cornerRadius = kMoosRadiusInput;
        self.layer.borderWidth = 1;
        self.layer.borderColor = MoosColor(kMoosLine).CGColor;
        self.tintColor = MoosColor(kMoosForest);
        self.autocorrectionType = UITextAutocorrectionTypeNo;
        self.autocapitalizationType = UITextAutocapitalizationTypeNone;
        self.enablesReturnKeyAutomatically = NO;
        self.delegate = self;
        [self.heightAnchor constraintEqualToConstant:46].active = YES;
        if (placeholder.length > 0) self.placeholder = placeholder;
    }
    return self;
}

- (void)setPlaceholder:(nullable NSString *)placeholder {
    if (placeholder.length == 0) {
        self.attributedPlaceholder = nil;
        return;
    }
    self.attributedPlaceholder = [[NSAttributedString alloc] initWithString:placeholder
                                                                 attributes:@{
        NSForegroundColorAttributeName: MoosColor(kMoosInk4),
        NSFontAttributeName: [MoosTheme bodyFont],
    }];
}

- (void)setErrorState:(BOOL)error {
    if (_errorState == error) return;
    _errorState = error;
    [self updateBorder];
}

- (void)updateBorder {
    if (self.errorState) {
        self.layer.borderColor = MoosColor(kMoosRed).CGColor;
        self.layer.borderWidth = 1.2f;
    } else if (self.isFirstResponder) {
        self.layer.borderColor = MoosColor(kMoosForest).CGColor;
        self.layer.borderWidth = 1.5f;
    } else {
        self.layer.borderColor = MoosColor(kMoosLine).CGColor;
        self.layer.borderWidth = 1;
    }
}

- (BOOL)becomeFirstResponder {
    BOOL result = [super becomeFirstResponder];
    [self updateBorder];
    return result;
}

- (BOOL)resignFirstResponder {
    BOOL result = [super resignFirstResponder];
    [self updateBorder];
    return result;
}

- (void)setShowsSecureToggle:(BOOL)showsSecureToggle {
    _showsSecureToggle = showsSecureToggle;
    if (showsSecureToggle) {
        UIButton *button = [UIButton buttonWithType:UIButtonTypeSystem];
        button.frame = CGRectMake(0, 0, 32, 32);
        [button setImage:MoosSymbol(@"eye", 16, UIImageSymbolWeightMedium) forState:UIControlStateNormal];
        button.tintColor = MoosColor(kMoosInk3);
        [button addTarget:self action:@selector(toggleSecureVisibility) forControlEvents:UIControlEventTouchUpInside];
        self.eyeButton = button;
        self.rightView = button;
        self.rightViewMode = UITextFieldViewModeAlways;
        if (!self.secureTextEntry) {
            self.updatingSecure = YES;
            self.secureTextEntry = YES;
            self.updatingSecure = NO;
        }
    } else {
        self.rightView = nil;
        self.rightViewMode = UITextFieldViewModeNever;
        self.eyeButton = nil;
    }
    [self setNeedsLayout];
}

- (void)toggleSecureVisibility {
    self.updatingSecure = YES;
    BOOL nowSecure = !self.secureTextEntry;
    NSString *text = self.text;
    self.secureTextEntry = nowSecure;
    self.text = text;
    self.updatingSecure = NO;
    [self.eyeButton setImage:MoosSymbol(nowSecure ? @"eye" : @"eye.slash", 16, UIImageSymbolWeightMedium) forState:UIControlStateNormal];
    [self updateBorder];
}

- (CGRect)textRectForBounds:(CGRect)bounds {
    CGFloat right = self.rightView ? 46 : 14;
    return CGRectMake(14, 0, MAX(bounds.size.width - 14 - right, 0), bounds.size.height);
}

- (CGRect)editingRectForBounds:(CGRect)bounds {
    return [self textRectForBounds:bounds];
}

- (CGRect)placeholderRectForBounds:(CGRect)bounds {
    return [self textRectForBounds:bounds];
}

- (CGRect)rightViewRectForBounds:(CGRect)bounds {
    return CGRectMake(bounds.size.width - 42, (bounds.size.height - 32) / 2.0f, 32, 32);
}

- (BOOL)textFieldShouldReturn:(UITextField *)textField {
    if (self.onReturn) {
        self.onReturn();
    } else {
        [textField resignFirstResponder];
    }
    return YES;
}

@end

#pragma mark - MoosFormField

@interface MoosFormField ()
@property (nonatomic, strong) UILabel *labelView;
@property (nonatomic, strong) UILabel *errorLabel;
@property (nonatomic, strong) UIStackView *stack;
@end

@implementation MoosFormField

- (instancetype)initWithLabel:(NSString *)label placeholder:(nullable NSString *)placeholder {
    self = [super initWithFrame:CGRectZero];
    if (self) {
        self.translatesAutoresizingMaskIntoConstraints = NO;
        _labelView = [MoosUI labelWithText:label font:[UIFont systemFontOfSize:13 weight:UIFontWeightSemibold] color:MoosColor(kMoosInk2)];
        _textField = [[MoosTextField alloc] initWithPlaceholder:placeholder];
        _errorLabel = [MoosUI wrappingLabelWithText:nil font:[MoosTheme smallFont] color:MoosColor(kMoosRed)];
        _errorLabel.hidden = YES;
        _stack = [MoosUI stackWithViews:@[_labelView, _textField, _errorLabel] axis:UILayoutConstraintAxisVertical spacing:6];
        _stack.spacing = 6;
        [self addSubview:_stack];
        [NSLayoutConstraint activateConstraints:@[
            [_stack.leadingAnchor constraintEqualToAnchor:self.leadingAnchor],
            [_stack.trailingAnchor constraintEqualToAnchor:self.trailingAnchor],
            [_stack.topAnchor constraintEqualToAnchor:self.topAnchor],
            [_stack.bottomAnchor constraintEqualToAnchor:self.bottomAnchor],
        ]];
        [_stack setCustomSpacing:2 afterView:_textField];
    }
    return self;
}

- (NSString *)text {
    return self.textField.text ?: @"";
}

- (void)setText:(NSString *)text {
    self.textField.text = text;
}

- (void)setErrorText:(NSString * _Nullable)errorText {
    _errorText = [errorText copy];
    BOOL hasError = errorText.length > 0;
    self.errorLabel.text = errorText;
    self.errorLabel.hidden = !hasError;
    [self.textField setErrorState:hasError];
}

@end

#pragma mark - MoosSearchField

@interface MoosSearchField () <UITextFieldDelegate>
@property (nonatomic, strong) UITextField *textField;
@property (nonatomic, strong) UIButton *clearButton;
@property (nonatomic, assign) BOOL editing;
@end

@implementation MoosSearchField

- (instancetype)initWithPlaceholder:(nullable NSString *)placeholder {
    self = [super initWithFrame:CGRectZero];
    if (self) {
        self.translatesAutoresizingMaskIntoConstraints = NO;
        [MoosUI styleInputContainer:self];
        self.backgroundColor = MoosColor(kMoosCard);

        UIImageView *icon = [[UIImageView alloc] initWithImage:MoosSymbol(@"magnifyingglass", 15, UIImageSymbolWeightMedium)];
        icon.translatesAutoresizingMaskIntoConstraints = NO;
        icon.tintColor = MoosColor(kMoosInk3);
        icon.contentMode = UIViewContentModeScaleAspectFit;
        [self addSubview:icon];

        _textField = [[UITextField alloc] init];
        _textField.translatesAutoresizingMaskIntoConstraints = NO;
        _textField.borderStyle = UITextBorderStyleNone;
        _textField.backgroundColor = [UIColor clearColor];
        _textField.font = [MoosTheme bodyFont];
        _textField.textColor = MoosColor(kMoosInk);
        _textField.tintColor = MoosColor(kMoosForest);
        _textField.autocorrectionType = UITextAutocorrectionTypeNo;
        _textField.autocapitalizationType = UITextAutocapitalizationTypeNone;
        _textField.returnKeyType = UIReturnKeySearch;
        _textField.clearButtonMode = UITextFieldViewModeNever;
        _textField.delegate = self;
        NSString *normalized = placeholder ?: @"搜索";
        _textField.attributedPlaceholder = [[NSAttributedString alloc] initWithString:normalized attributes:@{
            NSForegroundColorAttributeName: MoosColor(kMoosInk4),
            NSFontAttributeName: [MoosTheme bodyFont],
        }];
        [_textField addTarget:self action:@selector(textChanged) forControlEvents:UIControlEventEditingChanged];
        [self addSubview:_textField];

        _clearButton = [UIButton buttonWithType:UIButtonTypeSystem];
        _clearButton.translatesAutoresizingMaskIntoConstraints = NO;
        [_clearButton setImage:MoosSymbol(@"xmark.circle.fill", 16, UIImageSymbolWeightMedium) forState:UIControlStateNormal];
        _clearButton.tintColor = MoosColor(kMoosInk4);
        [_clearButton addTarget:self action:@selector(clearTapped) forControlEvents:UIControlEventTouchUpInside];
        _clearButton.hidden = YES;
        [self addSubview:_clearButton];

        [NSLayoutConstraint activateConstraints:@[
            [self.heightAnchor constraintEqualToConstant:44],
            [icon.leadingAnchor constraintEqualToAnchor:self.leadingAnchor constant:12],
            [icon.centerYAnchor constraintEqualToAnchor:self.centerYAnchor],
            [icon.widthAnchor constraintEqualToConstant:16],
            [icon.heightAnchor constraintEqualToConstant:16],
            [_textField.leadingAnchor constraintEqualToAnchor:icon.trailingAnchor constant:8],
            [_textField.trailingAnchor constraintEqualToAnchor:_clearButton.leadingAnchor constant:-2],
            [_textField.topAnchor constraintEqualToAnchor:self.topAnchor],
            [_textField.bottomAnchor constraintEqualToAnchor:self.bottomAnchor],
            [_clearButton.trailingAnchor constraintEqualToAnchor:self.trailingAnchor constant:-6],
            [_clearButton.centerYAnchor constraintEqualToAnchor:self.centerYAnchor],
            [_clearButton.widthAnchor constraintEqualToConstant:32],
            [_clearButton.heightAnchor constraintEqualToConstant:32],
        ]];
    }
    return self;
}

- (NSString *)text {
    return self.textField.text ?: @"";
}

- (void)setText:(NSString *)text {
    self.textField.text = text;
    self.clearButton.hidden = text.length == 0;
}

- (void)setTextSilently:(NSString *)text {
    if ([self.textField.text isEqualToString:text]) {
        self.clearButton.hidden = text.length == 0;
        return;
    }
    self.textField.text = text;
    self.clearButton.hidden = text.length == 0;
}

- (void)textChanged {
    self.clearButton.hidden = self.textField.text.length == 0;
    if (self.onChange) self.onChange(self.textField.text ?: @"");
}

- (void)clearTapped {
    self.textField.text = @"";
    self.clearButton.hidden = YES;
    if (self.onChange) self.onChange(@"");
}

- (void)becomeFirstResponder {
    [self.textField becomeFirstResponder];
}

- (void)resignFirstResponder {
    [self.textField resignFirstResponder];
}

- (BOOL)textFieldShouldReturn:(UITextField *)textField {
    if (self.onSubmit) {
        self.onSubmit(textField.text ?: @"");
    } else {
        [textField resignFirstResponder];
    }
    return YES;
}

@end

#pragma mark - MoosTopBar

@interface MoosTopBar ()
@property (nonatomic, strong) UIStackView *titleStack;
@property (nonatomic, strong) UIButton *backButton;
@property (nonatomic, strong) UIStackView *rightStack;
@property (nonatomic, strong) NSLayoutConstraint *titleLeadingWithBack;
@property (nonatomic, strong) NSLayoutConstraint *titleLeadingWithoutBack;
@property (nonatomic, assign) BOOL large;
@end

@implementation MoosTopBar

- (instancetype)initWithTitle:(NSString *)title
                     subtitle:(nullable NSString *)subtitle
                        large:(BOOL)large {
    self = [super initWithFrame:CGRectZero];
    if (self) {
        self.translatesAutoresizingMaskIntoConstraints = NO;
        _large = large;
        self.backgroundColor = MoosColor(kMoosPaper);

        _titleLabel = [MoosUI labelWithText:title font:large ? [MoosTheme screenTitleFont] : [MoosTheme barTitleFont] color:MoosColor(kMoosInk)];
        _subtitleLabel = [MoosUI labelWithText:subtitle font:[MoosTheme auxFont] color:MoosColor(kMoosInk3)];
        _subtitleLabel.hidden = (subtitle.length == 0);
        _titleStack = [MoosUI stackWithViews:@[_titleLabel, _subtitleLabel] axis:UILayoutConstraintAxisVertical spacing:1];
        _titleStack.alignment = UIStackViewAlignmentLeading;
        [self addSubview:_titleStack];

        _backButton = [UIButton buttonWithType:UIButtonTypeSystem];
        _backButton.translatesAutoresizingMaskIntoConstraints = NO;
        [_backButton setImage:MoosSymbol(@"chevron.left", 18, UIImageSymbolWeightSemibold) forState:UIControlStateNormal];
        _backButton.tintColor = MoosColor(kMoosInk);
        [_backButton addTarget:self action:@selector(backTapped) forControlEvents:UIControlEventTouchUpInside];
        _backButton.hidden = YES;
        _backButton.accessibilityLabel = @"返回";
        [self addSubview:_backButton];

        _rightStack = [[UIStackView alloc] init];
        _rightStack.translatesAutoresizingMaskIntoConstraints = NO;
        _rightStack.axis = UILayoutConstraintAxisHorizontal;
        _rightStack.spacing = 0;
        _rightStack.alignment = UIStackViewAlignmentCenter;
        [self addSubview:_rightStack];

        _titleLeadingWithBack = [_titleStack.leadingAnchor constraintEqualToAnchor:_backButton.trailingAnchor constant:0];
        _titleLeadingWithoutBack = [_titleStack.leadingAnchor constraintEqualToAnchor:self.leadingAnchor constant:16];

        [NSLayoutConstraint activateConstraints:@[
            [_backButton.leadingAnchor constraintEqualToAnchor:self.leadingAnchor constant:4],
            [_backButton.centerYAnchor constraintEqualToAnchor:self.centerYAnchor],
            [_backButton.widthAnchor constraintEqualToConstant:44],
            [_backButton.heightAnchor constraintEqualToConstant:44],
            [_rightStack.trailingAnchor constraintEqualToAnchor:self.trailingAnchor constant:-8],
            [_rightStack.centerYAnchor constraintEqualToAnchor:self.centerYAnchor],
            [_rightStack.heightAnchor constraintEqualToConstant:44],
            [_titleStack.centerYAnchor constraintEqualToAnchor:self.centerYAnchor],
            [_titleStack.trailingAnchor constraintLessThanOrEqualToAnchor:_rightStack.leadingAnchor constant:-6],
            [self.heightAnchor constraintEqualToConstant:large ? 60 : 52],
        ]];
        _titleLeadingWithoutBack.active = YES;
    }
    return self;
}

- (void)setShowBack:(BOOL)showBack {
    _showBack = showBack;
    self.backButton.hidden = !showBack;
    self.titleLeadingWithBack.active = showBack;
    self.titleLeadingWithoutBack.active = !showBack;
    if (showBack) {
        self.titleLeadingWithBack.constant = 2;
        self.titleLabel.font = [MoosTheme barTitleFont];
        self.titleStack.spacing = 0;
    } else if (self.large) {
        self.titleLabel.font = [MoosTheme screenTitleFont];
    }
}

- (void)backTapped {
    if (self.onBack) self.onBack();
}

- (UIButton *)addActionButtonWithSymbol:(NSString *)symbol accessibilityLabel:(NSString *)label {
    UIButton *button = [UIButton buttonWithType:UIButtonTypeSystem];
    button.translatesAutoresizingMaskIntoConstraints = NO;
    [button setImage:MoosSymbol(symbol, 17, UIImageSymbolWeightMedium) forState:UIControlStateNormal];
    button.tintColor = MoosColor(kMoosInk2);
    button.accessibilityLabel = label;
    [NSLayoutConstraint activateConstraints:@[
        [button.widthAnchor constraintEqualToConstant:44],
        [button.heightAnchor constraintEqualToConstant:44],
    ]];
    [self.rightStack addArrangedSubview:button];
    return button;
}

- (UIButton *)addTextActionWithTitle:(NSString *)title {
    UIButton *button = [UIButton buttonWithType:UIButtonTypeSystem];
    button.translatesAutoresizingMaskIntoConstraints = NO;
    [button setTitle:title forState:UIControlStateNormal];
    button.titleLabel.font = [UIFont systemFontOfSize:15 weight:UIFontWeightSemibold];
    [button setTitleColor:MoosColor(kMoosForest) forState:UIControlStateNormal];
    button.tintColor = MoosColor(kMoosForest);
    [NSLayoutConstraint activateConstraints:@[
        [button.heightAnchor constraintEqualToConstant:44],
        [button.widthAnchor constraintGreaterThanOrEqualToConstant:44],
    ]];
    [self.rightStack addArrangedSubview:button];
    return button;
}

- (void)setTitle:(NSString *)title subtitle:(nullable NSString *)subtitle {
    self.titleLabel.text = title;
    self.subtitleLabel.text = subtitle;
    self.subtitleLabel.hidden = (subtitle.length == 0);
}

@end

#pragma mark - MoosEmptyStateView

@interface MoosEmptyStateView ()
@property (nonatomic, strong) MoosButton *actionButton;
@end

@implementation MoosEmptyStateView

- (instancetype)initWithSymbol:(NSString *)symbol
                         title:(NSString *)title
                       message:(nullable NSString *)message
                   actionTitle:(nullable NSString *)actionTitle {
    self = [super initWithFrame:CGRectZero];
    if (self) {
        self.translatesAutoresizingMaskIntoConstraints = NO;

        UIView *iconCircle = [[UIView alloc] init];
        iconCircle.translatesAutoresizingMaskIntoConstraints = NO;
        iconCircle.backgroundColor = MoosColor(kMoosOat);
        iconCircle.layer.cornerRadius = 32;
        iconCircle.layer.masksToBounds = YES;
        UIImageView *iconView = [[UIImageView alloc] initWithImage:MoosSymbol(symbol, 24, UIImageSymbolWeightMedium)];
        iconView.translatesAutoresizingMaskIntoConstraints = NO;
        iconView.tintColor = MoosColor(kMoosInk3);
        iconView.contentMode = UIViewContentModeScaleAspectFit;
        [iconCircle addSubview:iconView];
        [NSLayoutConstraint activateConstraints:@[
            [iconCircle.widthAnchor constraintEqualToConstant:64],
            [iconCircle.heightAnchor constraintEqualToConstant:64],
            [iconView.centerXAnchor constraintEqualToAnchor:iconCircle.centerXAnchor],
            [iconView.centerYAnchor constraintEqualToAnchor:iconCircle.centerYAnchor],
        ]];

        UILabel *titleLabel = [MoosUI wrappingLabelWithText:title font:[MoosTheme listPrimaryFont] color:MoosColor(kMoosInk)];
        titleLabel.textAlignment = NSTextAlignmentCenter;
        UILabel *messageLabel = [MoosUI wrappingLabelWithText:message font:[MoosTheme auxFont] color:MoosColor(kMoosInk3)];
        messageLabel.textAlignment = NSTextAlignmentCenter;
        messageLabel.hidden = (message.length == 0);

        NSMutableArray<UIView *> *views = [NSMutableArray arrayWithObjects:iconCircle, titleLabel, messageLabel, nil];
        _actionButton = nil;
        if (actionTitle.length > 0) {
            MoosButton *button = [[MoosButton alloc] initWithTitle:actionTitle symbol:nil style:MoosButtonStyleSoft size:MoosButtonSizeMedium];
            [button addTarget:self action:@selector(actionTapped) forControlEvents:UIControlEventTouchUpInside];
            [button.widthAnchor constraintGreaterThanOrEqualToConstant:132].active = YES;
            _actionButton = button;
            [views addObject:button];
        }

        UIStackView *stack = [MoosUI stackWithViews:views axis:UILayoutConstraintAxisVertical spacing:10];
        stack.alignment = UIStackViewAlignmentCenter;
        [stack setCustomSpacing:16 afterView:iconCircle];
        [self addSubview:stack];
        [NSLayoutConstraint activateConstraints:@[
            [stack.centerXAnchor constraintEqualToAnchor:self.centerXAnchor],
            [stack.centerYAnchor constraintEqualToAnchor:self.centerYAnchor],
            [stack.leadingAnchor constraintGreaterThanOrEqualToAnchor:self.leadingAnchor constant:28],
            [stack.trailingAnchor constraintLessThanOrEqualToAnchor:self.trailingAnchor constant:-28],
            [stack.topAnchor constraintGreaterThanOrEqualToAnchor:self.topAnchor constant:24],
            [stack.bottomAnchor constraintLessThanOrEqualToAnchor:self.bottomAnchor constant:-24],
        ]];
    }
    return self;
}

- (void)actionTapped {
    if (self.onAction) self.onAction();
}

@end

#pragma mark - MoosToast

@implementation MoosToast

+ (void)showMessage:(NSString *)message style:(MoosToastStyle)style {
    if (message.length == 0) return;
    if (![NSThread isMainThread]) {
        dispatch_async(dispatch_get_main_queue(), ^{
            [self showMessage:message style:style];
        });
        return;
    }
    UIWindow *window = MoosKeyWindow();
    if (!window) return;
    static UIView *currentToast = nil;
    if (currentToast) {
        [currentToast removeFromSuperview];
        currentToast = nil;
    }

    UIColor *background = MoosColor(kMoosForest);
    NSString *symbol = @"checkmark.circle.fill";
    if (style == MoosToastStyleError) {
        background = MoosColor(kMoosRed);
        symbol = @"exclamationmark.triangle.fill";
    } else if (style == MoosToastStyleInfo) {
        background = MoosColor(kMoosInk);
        symbol = @"info.circle.fill";
    }

    UIView *toast = [[UIView alloc] init];
    toast.translatesAutoresizingMaskIntoConstraints = NO;
    toast.backgroundColor = background;
    toast.layer.cornerRadius = 14;
    toast.layer.masksToBounds = YES;
    toast.alpha = 0;

    UIImageView *iconView = [[UIImageView alloc] initWithImage:MoosSymbol(symbol, 15, UIImageSymbolWeightSemibold)];
    iconView.translatesAutoresizingMaskIntoConstraints = NO;
    iconView.tintColor = MoosColor(kMoosCard);
    iconView.contentMode = UIViewContentModeScaleAspectFit;
    iconView.hidden = YES;

    UILabel *label = [MoosUI wrappingLabelWithText:message font:[UIFont systemFontOfSize:14 weight:UIFontWeightMedium] color:MoosColor(kMoosCard)];
    label.textAlignment = NSTextAlignmentCenter;

    UIStackView *stack = [MoosUI stackWithViews:@[label] axis:UILayoutConstraintAxisHorizontal spacing:8];
    stack.alignment = UIStackViewAlignmentCenter;
    [toast addSubview:stack];
    [NSLayoutConstraint activateConstraints:@[
        [stack.leadingAnchor constraintEqualToAnchor:toast.leadingAnchor constant:16],
        [stack.trailingAnchor constraintEqualToAnchor:toast.trailingAnchor constant:-16],
        [stack.topAnchor constraintEqualToAnchor:toast.topAnchor constant:11],
        [stack.bottomAnchor constraintEqualToAnchor:toast.bottomAnchor constant:-11],
    ]];
    (void)iconView;

    [window addSubview:toast];
    [NSLayoutConstraint activateConstraints:@[
        [toast.centerXAnchor constraintEqualToAnchor:window.safeAreaLayoutGuide.centerXAnchor],
        [toast.bottomAnchor constraintEqualToAnchor:window.safeAreaLayoutGuide.bottomAnchor constant:-24],
        [toast.leadingAnchor constraintGreaterThanOrEqualToAnchor:window.leadingAnchor constant:24],
        [toast.trailingAnchor constraintLessThanOrEqualToAnchor:window.trailingAnchor constant:-24],
    ]];
    currentToast = toast;
    [UIView animateWithDuration:0.2 animations:^{
        toast.alpha = 1;
    }];
    __weak UIView *weakToast = toast;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(2.5 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
        UIView *strongToast = weakToast;
        if (!strongToast) return;
        [UIView animateWithDuration:0.25 animations:^{
            strongToast.alpha = 0;
        } completion:^(BOOL finished) {
            [strongToast removeFromSuperview];
            if (currentToast == strongToast) currentToast = nil;
        }];
    });
}

@end

#pragma mark - MoosSheetViewController

@interface MoosSheetViewController ()
@property (nonatomic, copy, readwrite) NSString *sheetTitle;
@property (nonatomic, strong) UIView *contentView;
@property (nonatomic, assign) BOOL largeSheet;
@end

@implementation MoosSheetViewController

- (instancetype)initWithTitle:(NSString *)title contentView:(UIView *)contentView large:(BOOL)large {
    self = [super initWithNibName:nil bundle:nil];
    if (self) {
        _sheetTitle = [title copy];
        _contentView = contentView;
        _largeSheet = large;
        self.modalPresentationStyle = UIModalPresentationPageSheet;
    }
    return self;
}

- (void)viewDidLoad {
    [super viewDidLoad];
    self.view.backgroundColor = MoosColor(kMoosPaper);

    UILabel *titleLabel = [MoosUI labelWithText:self.sheetTitle font:[MoosTheme sectionTitleFont] color:MoosColor(kMoosInk)];
    [self.view addSubview:titleLabel];

    UIButton *closeButton = [UIButton buttonWithType:UIButtonTypeSystem];
    closeButton.translatesAutoresizingMaskIntoConstraints = NO;
    [closeButton setImage:MoosSymbol(@"xmark", 14, UIImageSymbolWeightSemibold) forState:UIControlStateNormal];
    closeButton.tintColor = MoosColor(kMoosInk3);
    closeButton.backgroundColor = MoosColor(kMoosOat);
    closeButton.layer.cornerRadius = 15;
    closeButton.layer.masksToBounds = YES;
    closeButton.accessibilityLabel = @"关闭";
    [closeButton addTarget:self action:@selector(closeTapped) forControlEvents:UIControlEventTouchUpInside];
    [self.view addSubview:closeButton];

    UIView *content = self.contentView;
    content.translatesAutoresizingMaskIntoConstraints = NO;
    [self.view addSubview:content];

    [NSLayoutConstraint activateConstraints:@[
        [titleLabel.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor constant:20],
        [titleLabel.topAnchor constraintEqualToAnchor:self.view.topAnchor constant:22],
        [titleLabel.trailingAnchor constraintLessThanOrEqualToAnchor:closeButton.leadingAnchor constant:-8],
        [closeButton.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor constant:-14],
        [closeButton.centerYAnchor constraintEqualToAnchor:titleLabel.centerYAnchor],
        [closeButton.widthAnchor constraintEqualToConstant:30],
        [closeButton.heightAnchor constraintEqualToConstant:30],
        [content.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor],
        [content.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor],
        [content.topAnchor constraintEqualToAnchor:titleLabel.bottomAnchor constant:10],
        [content.bottomAnchor constraintEqualToAnchor:self.view.keyboardLayoutGuide.topAnchor],
    ]];
}

- (void)viewWillAppear:(BOOL)animated {
    [super viewWillAppear:animated];
    [self configureSheet];
}

- (void)configureSheet {
    UISheetPresentationController *sheet = self.sheetPresentationController;
    if (!sheet) return;
    if (self.largeSheet) {
        sheet.detents = @[UISheetPresentationControllerDetent.mediumDetent, UISheetPresentationControllerDetent.largeDetent];
    } else {
        sheet.detents = @[UISheetPresentationControllerDetent.mediumDetent];
    }
    sheet.prefersGrabberVisible = YES;
    sheet.preferredCornerRadius = 20;
    sheet.prefersScrollingExpandsWhenScrolledToEdge = YES;
}

- (void)closeTapped {
    [self dismissViewControllerAnimated:YES completion:nil];
}

+ (instancetype)presentFrom:(UIViewController *)presenter
                      title:(NSString *)title
                contentView:(UIView *)contentView
                      large:(BOOL)large {
    MoosSheetViewController *sheet = [[MoosSheetViewController alloc] initWithTitle:title contentView:contentView large:large];
    [presenter presentViewController:sheet animated:YES completion:nil];
    return sheet;
}

@end

NS_ASSUME_NONNULL_END
