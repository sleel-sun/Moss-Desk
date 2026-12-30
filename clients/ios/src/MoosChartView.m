//
//  MoosChartView.m
//  MossDesk
//
//  CoreGraphics dual-series chart (see MoosChartView.h). Everything is drawn
//  in -drawRect: with UIKit/CoreGraphics primitives so the view is resolution
//  independent and needs no image assets.
//

#import "MoosChartView.h"
#import "MoosCommon.h"
#import <QuartzCore/QuartzCore.h>

NS_ASSUME_NONNULL_BEGIN

static const CFTimeInterval kMoosChartRevealDuration = 0.42;
static const NSInteger kMoosChartTickCount = 4; // 5 grid lines / labels

#pragma mark - Small pure helpers

static UIFont *MoosChartAxisFont(void) {
    UIFont *font = [UIFont fontWithName:@"Menlo" size:9.5];
    return font ?: [UIFont monospacedDigitSystemFontOfSize:9.5 weight:UIFontWeightRegular];
}

static UIFont *MoosChartLegendFont(void) {
    return [UIFont systemFontOfSize:10.5 weight:UIFontWeightMedium];
}

/// Coerces a raw value to a plottable non-negative finite double.
static double MoosChartCleanValue(id _Nullable value) {
    double number = MoosDouble(value);
    if (isnan(number) || isinf(number) || number < 0.0) return 0.0;
    return number;
}

/// Rounds `rawMax` up to a "nice" axis ceiling with `kMoosChartTickCount`
/// intervals. Integer data (fractionDigits == 0) gets integer tick steps so
/// labels read 0 / 6 / 12 / 18 / 24 rather than 0 / 5.5 / 11 …
static double MoosChartNiceMax(double rawMax, NSInteger fractionDigits) {
    if (!(rawMax > 0.0) || isnan(rawMax) || isinf(rawMax)) {
        return fractionDigits > 0 ? (double)kMoosChartTickCount : 4.0;
    }
    double step = rawMax / (double)kMoosChartTickCount;
    double magnitude = pow(10.0, floor(log10(step)));
    if (!(magnitude > 0.0) || isinf(magnitude)) magnitude = 1.0;
    double norm = step / magnitude;
    static const double candidates[] = { 1.0, 1.5, 2.0, 2.5, 3.0, 4.0, 5.0, 6.0, 8.0, 10.0 };
    double niceNorm = 10.0;
    const size_t candidateCount = sizeof(candidates) / sizeof(candidates[0]);
    for (size_t i = 0; i < candidateCount; i++) {
        if (norm <= candidates[i] + 1e-9) {
            niceNorm = candidates[i];
            break;
        }
    }
    double niceStep = niceNorm * magnitude;
    if (fractionDigits <= 0) {
        niceStep = MAX(1.0, ceil(niceStep - 1e-9));
    }
    return niceStep * (double)kMoosChartTickCount;
}

/// "2026-01-02" -> "1/2" (mirrors dayTick() in src/pages/Analytics.jsx).
static NSString *MoosChartDayTick(NSString * _Nullable rawDate) {
    NSString *date = MoosString(rawDate);
    NSArray<NSString *> *parts = [date componentsSeparatedByString:@"-"];
    if (parts.count >= 3) {
        NSInteger month = parts[1].integerValue;
        NSInteger day = parts[2].integerValue;
        if (month > 0 && day > 0) {
            return [NSString stringWithFormat:@"%ld/%ld", (long)month, (long)day];
        }
    }
    return date;
}

#pragma mark - MoosChartView

@interface MoosChartView ()
@property (nonatomic, copy) NSArray<NSString *> *dates;
@property (nonatomic, copy) NSArray<NSNumber *> *primaryValues;
@property (nonatomic, copy) NSArray<NSNumber *> *secondaryValues;
/// 0…1 baseline reveal factor for the entry animation.
@property (nonatomic, assign) CGFloat reveal;
@property (nonatomic, assign) CFTimeInterval animationStartTime;
@property (nonatomic, assign) BOOL pendingAnimation;
@property (nonatomic, strong, nullable) CADisplayLink *displayLink;
@end

@implementation MoosChartView

- (instancetype)initWithFrame:(CGRect)frame {
    self = [super initWithFrame:frame];
    if (self) {
        [self commonInit];
    }
    return self;
}

- (nullable instancetype)initWithCoder:(NSCoder *)coder {
    self = [super initWithCoder:coder];
    if (self) {
        [self commonInit];
    }
    return self;
}

- (void)commonInit {
    self.translatesAutoresizingMaskIntoConstraints = NO;
    self.backgroundColor = [UIColor clearColor];
    self.opaque = NO;
    self.contentMode = UIViewContentModeRedraw;
    self.clipsToBounds = YES;

    _chartStyle = MoosChartStyleLine;
    _primaryColor = MoosColor(kMoosForest2);
    _secondaryColor = MoosColor(kMoosCoral);
    _primaryLabel = @"";
    _secondaryLabel = @"";
    _emptyText = @"暂无数据";
    _chartHeight = 208.0;
    _primaryValueKey = @"conversations";
    _secondaryValueKey = @"resolved";
    _yAxisFractionDigits = 0;

    _dates = @[];
    _primaryValues = @[];
    _secondaryValues = @[];
    _reveal = 1.0;

    self.isAccessibilityElement = YES;
    self.accessibilityLabel = @"会话趋势图";
    self.accessibilityValue = @"暂无数据";
}

- (void)dealloc {
    [_displayLink invalidate];
}

#pragma mark Data

- (void)setSeries:(NSArray<NSDictionary *> *)series {
    [self setSeries:series animated:NO];
}

- (void)setSeries:(NSArray<NSDictionary *> *)series animated:(BOOL)animated {
    NSMutableArray<NSString *> *dates = [NSMutableArray array];
    NSMutableArray<NSNumber *> *primary = [NSMutableArray array];
    NSMutableArray<NSNumber *> *secondary = [NSMutableArray array];
    for (id item in (series ?: @[])) {
        if (![item isKindOfClass:[NSDictionary class]]) continue;
        NSDictionary *row = (NSDictionary *)item;
        [dates addObject:MoosStringOr(row[@"date"], @"")];
        [primary addObject:@(MoosChartCleanValue(row[self.primaryValueKey]))];
        [secondary addObject:@(MoosChartCleanValue(row[self.secondaryValueKey]))];
    }
    [self setPrimaryValues:primary secondaryValues:secondary dates:dates animated:animated];
}

- (void)setPrimaryValues:(NSArray<NSNumber *> *)primaryValues
         secondaryValues:(NSArray<NSNumber *> *)secondaryValues
                   dates:(NSArray<NSString *> *)dates {
    [self setPrimaryValues:primaryValues secondaryValues:secondaryValues dates:dates animated:NO];
}

- (void)setPrimaryValues:(NSArray<NSNumber *> *)primaryValues
         secondaryValues:(NSArray<NSNumber *> *)secondaryValues
                   dates:(NSArray<NSString *> *)dates
                animated:(BOOL)animated {
    NSArray<NSNumber *> *safePrimary = [primaryValues isKindOfClass:[NSArray class]] ? primaryValues : @[];
    NSArray<NSNumber *> *safeSecondary = [secondaryValues isKindOfClass:[NSArray class]] ? secondaryValues : @[];
    NSArray<NSString *> *safeDates = [dates isKindOfClass:[NSArray class]] ? dates : @[];
    NSUInteger count = MAX(safeDates.count, MAX(safePrimary.count, safeSecondary.count));

    NSMutableArray<NSString *> *normalizedDates = [NSMutableArray arrayWithCapacity:count];
    NSMutableArray<NSNumber *> *normalizedPrimary = [NSMutableArray arrayWithCapacity:count];
    NSMutableArray<NSNumber *> *normalizedSecondary = [NSMutableArray arrayWithCapacity:count];
    double primarySum = 0.0;
    double secondarySum = 0.0;
    for (NSUInteger i = 0; i < count; i++) {
        id date = i < safeDates.count ? safeDates[i] : nil;
        [normalizedDates addObject:[date isKindOfClass:[NSString class]] ? (NSString *)date : @""];
        double primaryValue = i < safePrimary.count ? MoosChartCleanValue(safePrimary[i]) : 0.0;
        double secondaryValue = i < safeSecondary.count ? MoosChartCleanValue(safeSecondary[i]) : 0.0;
        [normalizedPrimary addObject:@(primaryValue)];
        [normalizedSecondary addObject:@(secondaryValue)];
        primarySum += primaryValue;
        secondarySum += secondaryValue;
    }

    self.dates = normalizedDates;
    self.primaryValues = normalizedPrimary;
    self.secondaryValues = normalizedSecondary;

    if (count == 0) {
        self.accessibilityValue = self.emptyText.length > 0 ? self.emptyText : @"暂无数据";
    } else {
        self.accessibilityValue = [NSString stringWithFormat:@"共 %lu 个数据点，%@合计 %ld，%@合计 %ld",
                                   (unsigned long)count,
                                   self.primaryLabel.length > 0 ? self.primaryLabel : @"第一组",
                                   (long)llround(primarySum),
                                   self.secondaryLabel.length > 0 ? self.secondaryLabel : @"第二组",
                                   (long)llround(secondarySum)];
    }

    [self.displayLink invalidate];
    self.displayLink = nil;
    self.pendingAnimation = animated;
    self.reveal = animated ? 0.0 : 1.0;
    [self setNeedsDisplay];
    if (animated && self.window != nil) {
        [self startRevealAnimation];
    }
}

#pragma mark Animation

- (void)startRevealAnimation {
    [self.displayLink invalidate];
    self.pendingAnimation = NO;
    self.reveal = 0.0;
    self.animationStartTime = CACurrentMediaTime();
    CADisplayLink *link = [CADisplayLink displayLinkWithTarget:self selector:@selector(handleDisplayLink:)];
    [link addToRunLoop:[NSRunLoop mainRunLoop] forMode:NSRunLoopCommonModes];
    self.displayLink = link;
    [self setNeedsDisplay];
}

- (void)handleDisplayLink:(CADisplayLink *)link {
    CFTimeInterval elapsed = CACurrentMediaTime() - self.animationStartTime;
    CGFloat progress = (CGFloat)MIN(1.0, MAX(0.0, elapsed / kMoosChartRevealDuration));
    // Ease-out cubic: quick lift off the baseline, gentle settle.
    CGFloat eased = 1.0f - powf(1.0f - progress, 3.0f);
    self.reveal = eased;
    if (progress >= 1.0f) {
        self.reveal = 1.0;
        [link invalidate];
        self.displayLink = nil;
    }
    [self setNeedsDisplay];
}

- (void)didMoveToWindow {
    [super didMoveToWindow];
    if (self.window != nil && self.pendingAnimation && self.displayLink == nil) {
        [self startRevealAnimation];
    }
}

- (void)willMoveToWindow:(UIWindow * _Nullable)newWindow {
    [super willMoveToWindow:newWindow];
    if (newWindow == nil) {
        [self.displayLink invalidate];
        self.displayLink = nil;
        self.pendingAnimation = NO;
        self.reveal = 1.0;
    }
}

#pragma mark Property setters

- (void)setChartStyle:(MoosChartStyle)chartStyle {
    if (_chartStyle == chartStyle) return;
    _chartStyle = chartStyle;
    [self setNeedsDisplay];
}

- (void)setPrimaryColor:(UIColor *)primaryColor {
    _primaryColor = primaryColor ?: MoosColor(kMoosForest2);
    [self setNeedsDisplay];
}

- (void)setSecondaryColor:(UIColor *)secondaryColor {
    _secondaryColor = secondaryColor ?: MoosColor(kMoosCoral);
    [self setNeedsDisplay];
}

- (void)setPrimaryLabel:(NSString *)primaryLabel {
    _primaryLabel = [primaryLabel copy] ?: @"";
    [self setNeedsDisplay];
}

- (void)setSecondaryLabel:(NSString *)secondaryLabel {
    _secondaryLabel = [secondaryLabel copy] ?: @"";
    [self setNeedsDisplay];
}

- (void)setEmptyText:(NSString *)emptyText {
    _emptyText = [emptyText copy] ?: @"";
    [self setNeedsDisplay];
}

- (void)setChartHeight:(CGFloat)chartHeight {
    if (_chartHeight == chartHeight) return;
    _chartHeight = chartHeight;
    [self invalidateIntrinsicContentSize];
    [self setNeedsDisplay];
}

- (void)setPrimaryValueKey:(NSString *)primaryValueKey {
    _primaryValueKey = [primaryValueKey copy] ?: @"conversations";
    [self setNeedsDisplay];
}

- (void)setSecondaryValueKey:(NSString *)secondaryValueKey {
    _secondaryValueKey = [secondaryValueKey copy] ?: @"resolved";
    [self setNeedsDisplay];
}

- (void)setYAxisFractionDigits:(NSInteger)yAxisFractionDigits {
    if (_yAxisFractionDigits == yAxisFractionDigits) return;
    _yAxisFractionDigits = MAX(0, yAxisFractionDigits);
    [self setNeedsDisplay];
}

- (CGSize)intrinsicContentSize {
    CGFloat height = self.chartHeight > 0.0 ? self.chartHeight : 208.0;
    return CGSizeMake(UIViewNoIntrinsicMetric, height);
}

- (void)traitCollectionDidChange:(UITraitCollection * _Nullable)previousTraitCollection {
    [super traitCollectionDidChange:previousTraitCollection];
    [self setNeedsDisplay];
}

#pragma mark Geometry helpers

- (CGFloat)xForIndex:(NSUInteger)index
                count:(NSUInteger)count
                plotX:(CGFloat)plotX
                plotW:(CGFloat)plotW {
    if (count <= 1) return plotX + plotW / 2.0;
    if (self.chartStyle == MoosChartStyleBar) {
        return plotX + plotW * (((CGFloat)index + 0.5f) / (CGFloat)count);
    }
    return plotX + plotW * ((CGFloat)index / (CGFloat)(count - 1));
}

/// Picks at most `plotW / 48` X labels, always including the first and last.
- (NSArray<NSNumber *> *)xLabelIndicesForCount:(NSUInteger)count plotW:(CGFloat)plotW {
    if (count == 0) return @[];
    if (count == 1) return @[@0];
    NSInteger maxLabels = (NSInteger)floor(plotW / 48.0);
    maxLabels = MAX(2, MIN((NSInteger)count, maxLabels));
    if ((NSInteger)count <= maxLabels) {
        NSMutableArray<NSNumber *> *all = [NSMutableArray arrayWithCapacity:count];
        for (NSUInteger i = 0; i < count; i++) {
            [all addObject:@(i)];
        }
        return all;
    }
    NSInteger step = (NSInteger)ceil((double)(count - 1) / (double)(maxLabels - 1));
    step = MAX(1, step);
    NSMutableArray<NSNumber *> *indices = [NSMutableArray array];
    NSUInteger index = 0;
    while (index < count) {
        [indices addObject:@(index)];
        index += (NSUInteger)step;
    }
    NSNumber *last = @(count - 1);
    if (indices.lastObject.integerValue != last.integerValue) {
        // Avoid a label collision with the sampled predecessor: replace it or
        // append the final index when there is room.
        if (indices.count >= 2 &&
            (count - 1) - (NSUInteger)indices[indices.count - 2].integerValue < (NSUInteger)MAX(1, step / 2)) {
            [indices removeLastObject];
        }
        [indices addObject:last];
    }
    return indices;
}

- (NSString *)axisLabelForValue:(double)value {
    if (self.yAxisFractionDigits <= 0) {
        double rounded = round(value);
        if (fabs(rounded) >= 10000.0) {
            return MoosFormatCompact((long long)llround(rounded));
        }
        return [NSString stringWithFormat:@"%.0f", rounded];
    }
    return [NSString stringWithFormat:@"%.*f", (int)self.yAxisFractionDigits, value];
}

- (void)drawLegendInRect:(CGRect)rect {
    UIFont *font = MoosChartLegendFont();
    NSDictionary<NSAttributedStringKey, id> *attrs = @{
        NSFontAttributeName: font,
        NSForegroundColorAttributeName: MoosColor(kMoosInk2),
    };
    NSMutableArray<NSDictionary *> *items = [NSMutableArray array];
    if (self.primaryLabel.length > 0) {
        [items addObject:@{ @"label": self.primaryLabel, @"color": self.primaryColor ?: MoosColor(kMoosForest2) }];
    }
    if (self.secondaryLabel.length > 0) {
        [items addObject:@{ @"label": self.secondaryLabel, @"color": self.secondaryColor ?: MoosColor(kMoosCoral) }];
    }
    if (items.count == 0) return;

    CGFloat x = round(CGRectGetMinX(rect));
    CGFloat midY = round(CGRectGetMidY(rect));
    for (NSDictionary *item in items) {
        NSString *label = item[@"label"];
        UIColor *color = item[@"color"];
        CGFloat swatchWidth = 14.0;
        if (self.chartStyle == MoosChartStyleBar) {
            swatchWidth = 8.0;
            UIBezierPath *swatch = [UIBezierPath bezierPathWithRoundedRect:CGRectMake(x, midY - 4.0, 8.0, 8.0) cornerRadius:2.0];
            [color setFill];
            [swatch fill];
        } else {
            UIBezierPath *swatch = [UIBezierPath bezierPathWithRoundedRect:CGRectMake(x, midY - 1.5, swatchWidth, 3.0) cornerRadius:1.5];
            [color setFill];
            [swatch fill];
        }
        CGSize labelSize = [label sizeWithAttributes:attrs];
        CGFloat labelX = x + swatchWidth + 5.0;
        [label drawAtPoint:CGPointMake(labelX, midY - labelSize.height / 2.0) withAttributes:attrs];
        x = labelX + ceil(labelSize.width) + 16.0;
    }
}

- (void)drawEmptyTextInRect:(CGRect)bounds {
    NSString *text = self.emptyText.length > 0 ? self.emptyText : @"暂无数据";
    NSMutableParagraphStyle *paragraph = [[NSMutableParagraphStyle alloc] init];
    paragraph.alignment = NSTextAlignmentCenter;
    NSDictionary<NSAttributedStringKey, id> *attrs = @{
        NSFontAttributeName: [UIFont systemFontOfSize:13 weight:UIFontWeightMedium],
        NSForegroundColorAttributeName: MoosColor(kMoosInk3),
        NSParagraphStyleAttributeName: paragraph,
    };
    CGSize size = [text sizeWithAttributes:attrs];
    CGRect textRect = CGRectMake(0.0, round((CGRectGetHeight(bounds) - size.height) / 2.0), CGRectGetWidth(bounds), ceil(size.height));
    [text drawInRect:textRect withAttributes:attrs];
}

#pragma mark Drawing

- (void)drawRect:(CGRect)rect {
    CGContextRef ctx = UIGraphicsGetCurrentContext();
    if (ctx == NULL) return;
    CGRect bounds = self.bounds;
    if (bounds.size.width < 48.0 || bounds.size.height < 48.0) return;

    NSUInteger count = self.dates.count;
    if (count == 0) {
        [self drawEmptyTextInRect:bounds];
        return;
    }

    CGFloat left = 36.0;
    CGFloat right = 10.0;
    CGFloat bottom = 22.0;
    BOOL hasLegend = (self.primaryLabel.length > 0 || self.secondaryLabel.length > 0);
    CGFloat top = hasLegend ? 24.0 : 8.0;

    if (hasLegend) {
        [self drawLegendInRect:CGRectMake(left - 2.0, 1.0, bounds.size.width - left - right + 2.0, 16.0)];
    }

    CGFloat plotX = left;
    CGFloat plotY = top;
    CGFloat plotW = MAX(1.0, bounds.size.width - left - right);
    CGFloat plotH = MAX(1.0, bounds.size.height - top - bottom);
    CGFloat baseY = plotY + plotH;

    double rawMax = 0.0;
    for (NSNumber *value in self.primaryValues) {
        if (value.doubleValue > rawMax) rawMax = value.doubleValue;
    }
    for (NSNumber *value in self.secondaryValues) {
        if (value.doubleValue > rawMax) rawMax = value.doubleValue;
    }
    double axisMax = MoosChartNiceMax(rawMax, self.yAxisFractionDigits);
    if (!(axisMax > 0.0)) axisMax = 4.0;
    CGFloat reveal = MAX(0.0f, MIN(1.0f, self.reveal));

    CGFloat scale = UIScreen.mainScreen.scale > 0.0 ? UIScreen.mainScreen.scale : 1.0;
    CGFloat hairline = 1.0 / scale;

    // ---- Y grid lines + tick labels -------------------------------------
    NSMutableParagraphStyle *rightParagraph = [[NSMutableParagraphStyle alloc] init];
    rightParagraph.alignment = NSTextAlignmentRight;
    NSDictionary<NSAttributedStringKey, id> *yAttrs = @{
        NSFontAttributeName: MoosChartAxisFont(),
        NSForegroundColorAttributeName: MoosColor(kMoosInk3),
        NSParagraphStyleAttributeName: rightParagraph,
    };
    for (NSInteger tick = 0; tick <= kMoosChartTickCount; tick++) {
        double value = axisMax * ((double)tick / (double)kMoosChartTickCount);
        CGFloat y = round(baseY - (CGFloat)(value / axisMax) * plotH);
        if (y < plotY) y = plotY;
        if (y > baseY) y = baseY;
        BOOL isBaseline = (tick == 0);
        CGContextSaveGState(ctx);
        CGContextSetLineWidth(ctx, hairline);
        if (isBaseline) {
            CGContextSetStrokeColorWithColor(ctx, MoosColor(kMoosLine).CGColor);
        } else {
            CGContextSetStrokeColorWithColor(ctx, MoosColor(kMoosLineSoft).CGColor);
        }
        CGContextMoveToPoint(ctx, plotX, y);
        CGContextAddLineToPoint(ctx, plotX + plotW, y);
        CGContextStrokePath(ctx);
        CGContextRestoreGState(ctx);

        NSString *label = [self axisLabelForValue:value];
        CGSize size = [label sizeWithAttributes:yAttrs];
        CGFloat labelWidth = ceil(size.width) + 2.0;
        [label drawInRect:CGRectMake(plotX - 7.0 - labelWidth, y - size.height / 2.0, labelWidth, ceil(size.height))
           withAttributes:yAttrs];
    }

    // ---- X axis date labels ---------------------------------------------
    NSMutableParagraphStyle *centerParagraph = [[NSMutableParagraphStyle alloc] init];
    centerParagraph.alignment = NSTextAlignmentCenter;
    NSDictionary<NSAttributedStringKey, id> *xAttrs = @{
        NSFontAttributeName: MoosChartAxisFont(),
        NSForegroundColorAttributeName: MoosColor(kMoosInk3),
        NSParagraphStyleAttributeName: centerParagraph,
    };
    NSArray<NSNumber *> *labelIndices = [self xLabelIndicesForCount:count plotW:plotW];
    CGFloat labelY = baseY + 6.0;
    CGFloat labelHeight = ceil([@"0" sizeWithAttributes:xAttrs].height);
    for (NSNumber *indexNumber in labelIndices) {
        NSUInteger index = (NSUInteger)indexNumber.integerValue;
        if (index >= count) continue;
        NSString *label = MoosChartDayTick(self.dates[index]);
        if (label.length == 0) continue;
        CGFloat centerX = [self xForIndex:index count:count plotX:plotX plotW:plotW];
        CGFloat halfWidth = 30.0;
        centerX = MAX(halfWidth, MIN(bounds.size.width - halfWidth, centerX));
        [label drawInRect:CGRectMake(centerX - halfWidth, labelY, halfWidth * 2.0, labelHeight)
           withAttributes:xAttrs];
    }

    // ---- Series ----------------------------------------------------------
    if (self.chartStyle == MoosChartStyleBar) {
        [self drawBarsInContext:ctx
                          plotX:plotX
                          plotY:plotY
                          plotW:plotW
                          plotH:plotH
                         baseY:baseY
                       axisMax:axisMax
                          count:count
                         reveal:reveal];
    } else {
        [self drawLinesInContext:ctx
                           plotX:plotX
                           plotY:plotY
                           plotW:plotW
                           plotH:plotH
                          baseY:baseY
                        axisMax:axisMax
                           count:count
                          reveal:reveal];
    }
}

#pragma mark Line + area

- (NSArray<NSValue *> *)pointsForValues:(NSArray<NSNumber *> *)values
                                  count:(NSUInteger)count
                                  plotX:(CGFloat)plotX
                                  plotW:(CGFloat)plotW
                                  baseY:(CGFloat)baseY
                                  plotH:(CGFloat)plotH
                                axisMax:(double)axisMax
                                 reveal:(CGFloat)reveal {
    NSMutableArray<NSValue *> *points = [NSMutableArray arrayWithCapacity:count];
    for (NSUInteger i = 0; i < count; i++) {
        double value = i < values.count ? values[i].doubleValue : 0.0;
        CGFloat ratio = (CGFloat)(value / axisMax);
        if (ratio < 0.0f) ratio = 0.0f;
        CGFloat x = [self xForIndex:i count:count plotX:plotX plotW:plotW];
        CGFloat y = baseY - ratio * plotH * reveal;
        [points addObject:[NSValue valueWithCGPoint:CGPointMake(x, y)]];
    }
    return points;
}

- (void)drawLinesInContext:(CGContextRef)ctx
                     plotX:(CGFloat)plotX
                     plotY:(CGFloat)plotY
                     plotW:(CGFloat)plotW
                     plotH:(CGFloat)plotH
                     baseY:(CGFloat)baseY
                   axisMax:(double)axisMax
                     count:(NSUInteger)count
                    reveal:(CGFloat)reveal {
    NSArray<NSValue *> *primaryPoints = [self pointsForValues:self.primaryValues count:count plotX:plotX plotW:plotW baseY:baseY plotH:plotH axisMax:axisMax reveal:reveal];
    NSArray<NSValue *> *secondaryPoints = [self pointsForValues:self.secondaryValues count:count plotX:plotX plotW:plotW baseY:baseY plotH:plotH axisMax:axisMax reveal:reveal];
    UIColor *primary = self.primaryColor ?: MoosColor(kMoosForest2);
    UIColor *secondary = self.secondaryColor ?: MoosColor(kMoosCoral);
    UIColor *cardColor = MoosColor(kMoosCard);

    // Soft gradient area under the primary line (only meaningful with 2+ points).
    if (primaryPoints.count >= 2) {
        UIBezierPath *area = [UIBezierPath bezierPath];
        CGPoint first = primaryPoints.firstObject.CGPointValue;
        [area moveToPoint:first];
        for (NSUInteger i = 1; i < primaryPoints.count; i++) {
            [area addLineToPoint:primaryPoints[i].CGPointValue];
        }
        CGPoint last = primaryPoints.lastObject.CGPointValue;
        [area addLineToPoint:CGPointMake(last.x, baseY)];
        [area addLineToPoint:CGPointMake(first.x, baseY)];
        [area closePath];

        CGColorSpaceRef space = CGColorGetColorSpace(primary.CGColor);
        if (space != NULL) {
            NSArray *gradientColors = @[
                (__bridge id)[primary colorWithAlphaComponent:0.24f].CGColor,
                (__bridge id)[primary colorWithAlphaComponent:0.0f].CGColor,
            ];
            CGGradientRef gradient = CGGradientCreateWithColors(space, (__bridge CFArrayRef)gradientColors, NULL);
            if (gradient != NULL) {
                CGContextSaveGState(ctx);
                CGContextAddPath(ctx, area.CGPath);
                CGContextClip(ctx);
                CGContextDrawLinearGradient(ctx,
                                            gradient,
                                            CGPointMake(0.0, plotY),
                                            CGPointMake(0.0, baseY),
                                            (CGGradientDrawingOptions)(kCGGradientDrawsBeforeStartLocation | kCGGradientDrawsAfterEndLocation));
                CGContextRestoreGState(ctx);
                CGGradientRelease(gradient);
            }
        }
    }

    // Primary solid line.
    if (primaryPoints.count >= 2) {
        UIBezierPath *path = [UIBezierPath bezierPath];
        [path moveToPoint:primaryPoints.firstObject.CGPointValue];
        for (NSUInteger i = 1; i < primaryPoints.count; i++) {
            [path addLineToPoint:primaryPoints[i].CGPointValue];
        }
        path.lineWidth = 2.4;
        path.lineJoinStyle = kCGLineJoinRound;
        path.lineCapStyle = kCGLineCapRound;
        [primary setStroke];
        [path stroke];
    }

    // Secondary dashed line.
    if (secondaryPoints.count >= 2) {
        UIBezierPath *path = [UIBezierPath bezierPath];
        [path moveToPoint:secondaryPoints.firstObject.CGPointValue];
        for (NSUInteger i = 1; i < secondaryPoints.count; i++) {
            [path addLineToPoint:secondaryPoints[i].CGPointValue];
        }
        CGFloat dash[2] = { 5.0, 4.0 };
        [path setLineDash:dash count:2 phase:0.0];
        path.lineWidth = 2.0;
        path.lineJoinStyle = kCGLineJoinRound;
        path.lineCapStyle = kCGLineCapRound;
        [secondary setStroke];
        [path stroke];
    }

    // End-point dots (also the only mark when there is a single data point).
    if (reveal > 0.02f) {
        if (primaryPoints.count == 1) {
            [self drawDotAtPoint:primaryPoints.firstObject.CGPointValue color:primary ringColor:cardColor];
        } else if (primaryPoints.count > 1) {
            [self drawDotAtPoint:primaryPoints.lastObject.CGPointValue color:primary ringColor:cardColor];
        }
        if (secondaryPoints.count == 1) {
            [self drawDotAtPoint:secondaryPoints.firstObject.CGPointValue color:secondary ringColor:cardColor];
        } else if (secondaryPoints.count > 1) {
            [self drawDotAtPoint:secondaryPoints.lastObject.CGPointValue color:secondary ringColor:cardColor];
        }
    }
}

- (void)drawDotAtPoint:(CGPoint)point color:(UIColor *)color ringColor:(UIColor *)ringColor {
    CGRect dotRect = CGRectMake(point.x - 3.8, point.y - 3.8, 7.6, 7.6);
    UIBezierPath *dot = [UIBezierPath bezierPathWithOvalInRect:dotRect];
    [color setFill];
    [dot fill];
    dot.lineWidth = 1.8;
    [ringColor setStroke];
    [dot stroke];
}

#pragma mark Grouped bars

- (void)drawBarsInContext:(CGContextRef)ctx
                    plotX:(CGFloat)plotX
                    plotY:(CGFloat)plotY
                    plotW:(CGFloat)plotW
                    plotH:(CGFloat)plotH
                    baseY:(CGFloat)baseY
                  axisMax:(double)axisMax
                    count:(NSUInteger)count
                   reveal:(CGFloat)reveal {
    UIColor *primary = self.primaryColor ?: MoosColor(kMoosForest2);
    UIColor *secondary = self.secondaryColor ?: MoosColor(kMoosCoral);
    CGFloat slotW = plotW / (CGFloat)count;
    CGFloat groupW = MIN(slotW * 0.64f, 30.0f);
    CGFloat gap = slotW < 6.0f ? 0.6f : 2.0f;
    CGFloat barW = (groupW - gap) / 2.0f;
    barW = MIN(11.0f, MAX(1.2f, barW));

    for (NSUInteger i = 0; i < count; i++) {
        double primaryValue = i < self.primaryValues.count ? self.primaryValues[i].doubleValue : 0.0;
        double secondaryValue = i < self.secondaryValues.count ? self.secondaryValues[i].doubleValue : 0.0;
        CGFloat centerX = plotX + slotW * ((CGFloat)i + 0.5f);
        CGFloat primaryX = centerX - gap / 2.0f - barW;
        CGFloat secondaryX = centerX + gap / 2.0f;
        [self drawBarInContext:ctx x:primaryX width:barW baseY:baseY plotH:plotH value:primaryValue axisMax:axisMax reveal:reveal color:primary];
        [self drawBarInContext:ctx x:secondaryX width:barW baseY:baseY plotH:plotH value:secondaryValue axisMax:axisMax reveal:reveal color:secondary];
    }
    // Keep the unused parameter documented: plotY is part of the shared
    // drawing signature even though bars are anchored to the baseline.
    (void)plotY;
}

- (void)drawBarInContext:(CGContextRef)ctx
                       x:(CGFloat)x
                   width:(CGFloat)width
                   baseY:(CGFloat)baseY
                   plotH:(CGFloat)plotH
                   value:(double)value
                 axisMax:(double)axisMax
                  reveal:(CGFloat)reveal
                   color:(UIColor *)color {
    if (!(value > 0.0) || width <= 0.0f) return;
    CGFloat ratio = (CGFloat)(value / axisMax);
    if (ratio < 0.0f) ratio = 0.0f;
    CGFloat height = ratio * plotH * reveal;
    if (height < 1.5f) height = 1.5f;
    if (height > plotH) height = plotH;
    CGFloat radius = MIN(2.5f, MIN(width / 2.0f, height / 2.0f));
    CGRect barRect = CGRectMake(x, baseY - height, width, height);
    UIBezierPath *bar = [UIBezierPath bezierPathWithRoundedRect:barRect
                                              byRoundingCorners:(UIRectCornerTopLeft | UIRectCornerTopRight)
                                                    cornerRadii:CGSizeMake(radius, radius)];
    [color setFill];
    [bar fill];
}

@end

NS_ASSUME_NONNULL_END
