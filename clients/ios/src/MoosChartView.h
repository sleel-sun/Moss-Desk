//
//  MoosChartView.h
//  MossDesk
//
//  Reusable CoreGraphics dual-series chart for the 数据洞察 tab.
//  Draws entirely in -drawRect: (pure UIKit + CoreGraphics, no third-party
//  chart library) with:
//    • Y-axis ticks + horizontal grid lines
//    • X-axis date labels (sampled so they never collide)
//    • a small legend (primary / secondary series)
//    • two presentations: line + gradient area, or grouped bars
//    • a short baseline-reveal animation when data arrives
//    • a centered "暂无数据" fallback for empty series
//
//  Series items are dictionaries shaped like the `/api/analytics` rows:
//      @{ @"date": @"2026-01-02", @"conversations": @12, @"resolved": @9 }
//  The value keys default to `conversations` / `resolved` and can be changed
//  with `primaryValueKey` / `secondaryValueKey`; callers that already have
//  plain arrays can use -setPrimaryValues:secondaryValues:dates:animated:.
//

#import <UIKit/UIKit.h>

NS_ASSUME_NONNULL_BEGIN

typedef NS_ENUM(NSInteger, MoosChartStyle) {
    /// Solid primary line with a soft gradient area underneath, dashed
    /// secondary line on top (the default).
    MoosChartStyleLine = 0,
    /// Two bars per date, side by side (primary on the left).
    MoosChartStyleBar = 1,
};

@interface MoosChartView : UIView

/// Line + area (default) or grouped bars. Changing it redraws immediately.
@property (nonatomic, assign) MoosChartStyle chartStyle;
/// First series stroke/fill. Default: forest2 (#1F4D3E).
@property (nonatomic, strong) UIColor *primaryColor;
/// Second series stroke/fill. Default: coral (#E86745).
@property (nonatomic, strong) UIColor *secondaryColor;
/// Legend labels. When both are empty the legend strip is omitted.
@property (nonatomic, copy) NSString *primaryLabel;
@property (nonatomic, copy) NSString *secondaryLabel;
/// Centered text shown when there is no data. Default: "暂无数据".
@property (nonatomic, copy) NSString *emptyText;
/// Intrinsic height (width is unconstrained). Default: 208.
@property (nonatomic, assign) CGFloat chartHeight;
/// Keys read from each `series` dictionary. Defaults: conversations / resolved.
@property (nonatomic, copy) NSString *primaryValueKey;
@property (nonatomic, copy) NSString *secondaryValueKey;
/// Decimal places for Y-axis tick labels (0 for integer counts, the default).
@property (nonatomic, assign) NSInteger yAxisFractionDigits;

/// Replaces the plotted data without animating.
- (void)setSeries:(NSArray<NSDictionary *> *)series;
/// Replaces the plotted data, optionally playing the reveal animation.
- (void)setSeries:(NSArray<NSDictionary *> *)series animated:(BOOL)animated;

/// Explicit-array entry point. Arrays are aligned by index; missing entries
/// are treated as 0 / ""; NaN, infinity and negative values are clamped to 0.
- (void)setPrimaryValues:(NSArray<NSNumber *> *)primaryValues
         secondaryValues:(NSArray<NSNumber *> *)secondaryValues
                   dates:(NSArray<NSString *> *)dates
                animated:(BOOL)animated;

/// Convenience wrapper for the explicit-array entry point (no animation).
- (void)setPrimaryValues:(NSArray<NSNumber *> *)primaryValues
         secondaryValues:(NSArray<NSNumber *> *)secondaryValues
                   dates:(NSArray<NSString *> *)dates;

@end

NS_ASSUME_NONNULL_END
