//
//  AnalyticsViewController.m
//  MossDesk
//
//  Tab 4 — 数据洞察. Fetches GET /api/analytics?range=7|30|90 and renders a
//  native dashboard: tinted auto-summary, a 2-column KPI grid, the
//  CoreGraphics trend chart (会话趋势), channel distribution, hot topics and
//  team performance. Every value is read defensively from the JSON payload
//  (missing keys / NSNull / wrong types fall back to zero or "—").
//
//  Data contract (server/index.js, GET /api/analytics):
//    { range, totals: { conversations, resolved, resolutionRate (0–1),
//                       csat (0–5), firstResponseSec, resolutionSec },
//      deltas: null | { conversations, resolutionRate, csat,
//                       firstResponseSec, resolutionSec }  // percent numbers
//      series:    [ { date, conversations, resolved, csat,
//                     firstResponseSec, resolutionSec } ],
//      channels:  [ { key, label, value, share } ],
//      topics:    [ { label, value } ],
//      teamStats: [ { id, handled, firstResponse, csat, resolution,
//                     member: { id, name, role, color, ... } } ] }
//

#import "AnalyticsViewController.h"
#import "MoosApi.h"
#import "MoosChartView.h"
#import "MoosCommon.h"
#import "MoosTheme.h"
#import "MoosUI.h"

NS_ASSUME_NONNULL_BEGIN

#pragma mark - Local formatting helpers

static NSString *MoosAnalyticsRangeTitle(NSInteger range) {
    return [NSString stringWithFormat:@"近 %ld 天", (long)range];
}

/// 45 -> "45 秒", 90 -> "1 分 30 秒", 3900 -> "1 小时 5 分"; 0 / invalid -> "—".
static NSString *MoosAnalyticsDuration(double seconds) {
    if (!(seconds > 0.0) || isnan(seconds) || isinf(seconds)) return @"—";
    long long total = (long long)llround(seconds);
    if (total < 60) return [NSString stringWithFormat:@"%lld 秒", total];
    long long minutes = total / 60;
    long long secs = total % 60;
    if (minutes < 60) {
        return secs == 0
            ? [NSString stringWithFormat:@"%lld 分", minutes]
            : [NSString stringWithFormat:@"%lld 分 %lld 秒", minutes, secs];
    }
    long long hours = minutes / 60;
    long long rem = minutes % 60;
    return rem == 0
        ? [NSString stringWithFormat:@"%lld 小时", hours]
        : [NSString stringWithFormat:@"%lld 小时 %lld 分", hours, rem];
}

/// 0.932 -> "93.2%" (digits == 1) or "93%" (digits == 0).
static NSString *MoosAnalyticsPercentText(double fraction, int digits) {
    if (isnan(fraction) || isinf(fraction)) return @"—";
    return [NSString stringWithFormat:@"%.*f%%", digits, fraction * 100.0];
}

/// "2026-01-02" -> "1/2" (mirrors dayTick() in the web analytics page).
static NSString *MoosAnalyticsDayTick(NSString * _Nullable rawDate) {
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

static UIFont *MoosAnalyticsMonoBold(CGFloat size) {
    UIFont *font = [UIFont fontWithName:@"Menlo-Bold" size:size];
    return font ?: [UIFont monospacedDigitSystemFontOfSize:size weight:UIFontWeightBold];
}

/// Pins `content` to all four edges of `container` with a uniform inset.
static void MoosAnalyticsPin(UIView *content, UIView *container, CGFloat inset) {
    content.translatesAutoresizingMaskIntoConstraints = NO;
    [container addSubview:content];
    [NSLayoutConstraint activateConstraints:@[
        [content.topAnchor constraintEqualToAnchor:container.topAnchor constant:inset],
        [content.leadingAnchor constraintEqualToAnchor:container.leadingAnchor constant:inset],
        [content.trailingAnchor constraintEqualToAnchor:container.trailingAnchor constant:-inset],
        [content.bottomAnchor constraintEqualToAnchor:container.bottomAnchor constant:-inset],
    ]];
}

static UIView *MoosAnalyticsHairline(void) {
    UIView *line = [[UIView alloc] init];
    line.translatesAutoresizingMaskIntoConstraints = NO;
    line.backgroundColor = MoosColor(kMoosLineSoft);
    [line.heightAnchor constraintEqualToConstant:1.0].active = YES;
    return line;
}

static UIView *MoosAnalyticsDot(UIColor *color, CGFloat diameter) {
    UIView *dot = [[UIView alloc] init];
    dot.translatesAutoresizingMaskIntoConstraints = NO;
    dot.backgroundColor = color;
    dot.layer.cornerRadius = diameter / 2.0;
    [dot.widthAnchor constraintEqualToConstant:diameter].active = YES;
    [dot.heightAnchor constraintEqualToConstant:diameter].active = YES;
    return dot;
}

#pragma mark - MoosProgressBarView

/// Tiny rounded progress bar (track + fill), drawn in -drawRect:.
@interface MoosProgressBarView : UIView

/// 0…1, clamped. Setting it redraws.
@property (nonatomic, assign) CGFloat progress;
@property (nonatomic, strong) UIColor *fillColor;
@property (nonatomic, strong) UIColor *trackColor;
/// Bar thickness; intrinsic height follows it. Default 6.
@property (nonatomic, assign) CGFloat barHeight;

+ (instancetype)barWithProgress:(CGFloat)progress fillColor:(UIColor *)fillColor;

@end

@implementation MoosProgressBarView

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
    _progress = 0.0;
    _fillColor = MoosColor(kMoosForest2);
    _trackColor = MoosColor(kMoosLineSoft);
    _barHeight = 6.0;
}

+ (instancetype)barWithProgress:(CGFloat)progress fillColor:(UIColor *)fillColor {
    MoosProgressBarView *bar = [[MoosProgressBarView alloc] initWithFrame:CGRectZero];
    bar.progress = progress;
    bar.fillColor = fillColor;
    return bar;
}

- (void)setProgress:(CGFloat)progress {
    if (isnan(progress) || isinf(progress)) progress = 0.0;
    progress = MAX(0.0, MIN(1.0, progress));
    if (_progress == progress) return;
    _progress = progress;
    [self setNeedsDisplay];
}

- (void)setFillColor:(UIColor *)fillColor {
    _fillColor = fillColor ?: MoosColor(kMoosForest2);
    [self setNeedsDisplay];
}

- (void)setTrackColor:(UIColor *)trackColor {
    _trackColor = trackColor ?: MoosColor(kMoosLineSoft);
    [self setNeedsDisplay];
}

- (void)setBarHeight:(CGFloat)barHeight {
    if (_barHeight == barHeight) return;
    _barHeight = MAX(1.0, barHeight);
    [self invalidateIntrinsicContentSize];
    [self setNeedsDisplay];
}

- (CGSize)intrinsicContentSize {
    return CGSizeMake(UIViewNoIntrinsicMetric, self.barHeight);
}

- (void)drawRect:(CGRect)rect {
    CGFloat height = MIN(self.barHeight, CGRectGetHeight(rect));
    CGFloat width = CGRectGetWidth(rect);
    if (height <= 0.0 || width <= 0.0) return;
    CGFloat y = (CGRectGetHeight(rect) - height) / 2.0;
    CGFloat radius = height / 2.0;

    UIBezierPath *track = [UIBezierPath bezierPathWithRoundedRect:CGRectMake(0.0, y, width, height) cornerRadius:radius];
    [self.trackColor setFill];
    [track fill];

    CGFloat progress = MAX(0.0, MIN(1.0, self.progress));
    if (progress <= 0.001) return;
    CGFloat fillWidth = MAX(height, width * progress);
    fillWidth = MIN(fillWidth, width);
    UIBezierPath *fill = [UIBezierPath bezierPathWithRoundedRect:CGRectMake(0.0, y, fillWidth, height) cornerRadius:radius];
    [self.fillColor setFill];
    [fill fill];
}

@end

#pragma mark - AnalyticsViewController

@interface AnalyticsViewController ()

@property (nonatomic, strong) MoosTopBar *topBar;
@property (nonatomic, strong) UIScrollView *scrollView;
@property (nonatomic, strong) UIRefreshControl *refreshControl;
@property (nonatomic, strong) UIStackView *contentStack;
@property (nonatomic, strong) UISegmentedControl *rangeControl;
@property (nonatomic, strong) UIStackView *sectionsStack;
@property (nonatomic, strong) UIStackView *stateStack;
@property (nonatomic, strong) UIView *loadingContainer;
@property (nonatomic, strong) UIActivityIndicatorView *loadingIndicator;
@property (nonatomic, strong) UIView *errorContainer;
@property (nonatomic, strong) UIView *emptyContainer;
@property (nonatomic, strong, nullable) MoosChartView *chartView;

@property (nonatomic, assign) MoosChartStyle chartStyle;
@property (nonatomic, assign) NSInteger selectedRange;
@property (nonatomic, assign) NSInteger requestToken;
@property (nonatomic, assign) BOOL loading;
@property (nonatomic, assign) BOOL hasAppeared;
@property (nonatomic, assign) BOOL hasActivity;

@property (nonatomic, strong, nullable) NSDictionary *analytics;
@property (nonatomic, copy, nullable) NSString *errorMessage;
@property (nonatomic, copy, nullable) NSString *renderedErrorMessage;

@property (nonatomic, strong) NSMutableDictionary<NSString *, NSDictionary *> *cacheByRange;
@property (nonatomic, strong) NSMutableDictionary<NSString *, NSDate *> *cacheDatesByRange;

@end

@implementation AnalyticsViewController

#pragma mark Lifecycle

- (instancetype)init {
    self = [super initWithNibName:nil bundle:nil];
    if (self) {
        _chartStyle = MoosChartStyleLine;
        _selectedRange = 7;
        _requestToken = 0;
        _loading = NO;
        _hasAppeared = NO;
        _hasActivity = NO;
        _cacheByRange = [NSMutableDictionary dictionary];
        _cacheDatesByRange = [NSMutableDictionary dictionary];
    }
    return self;
}

- (void)viewDidLoad {
    [super viewDidLoad];
    self.view.backgroundColor = MoosColor(kMoosPaper);

    [self buildTopBar];
    [self buildScrollView];
    [self buildRangeControl];
    [self buildStateViews];
    [self buildSectionsStack];

    [self updateSubtitle];
    [self updateStateViews];
    [self loadDataForRange:self.selectedRange];
}

- (void)viewWillAppear:(BOOL)animated {
    [super viewWillAppear:animated];
    if (!self.hasAppeared) {
        self.hasAppeared = YES;
        return;
    }
    if (self.loading) return;
    NSDate *date = self.cacheDatesByRange[[self keyForRange:self.selectedRange]];
    if (date == nil || [[NSDate date] timeIntervalSinceDate:date] > 120.0) {
        [self loadDataForRange:self.selectedRange];
    }
}

#pragma mark View construction

- (void)buildTopBar {
    self.topBar = [[MoosTopBar alloc] initWithTitle:@"数据洞察" subtitle:nil large:YES];
    [self.view addSubview:self.topBar];
    UIButton *refreshButton = [self.topBar addActionButtonWithSymbol:@"arrow.clockwise" accessibilityLabel:@"刷新数据"];
    [refreshButton addTarget:self action:@selector(handleRefreshTapped) forControlEvents:UIControlEventTouchUpInside];
}

- (void)buildScrollView {
    self.scrollView = [[UIScrollView alloc] init];
    self.scrollView.translatesAutoresizingMaskIntoConstraints = NO;
    self.scrollView.backgroundColor = MoosColor(kMoosPaper);
    self.scrollView.alwaysBounceVertical = YES;
    self.scrollView.showsVerticalScrollIndicator = NO;
    self.scrollView.contentInsetAdjustmentBehavior = UIScrollViewContentInsetAdjustmentNever;
    [self.view addSubview:self.scrollView];

    self.refreshControl = [[UIRefreshControl alloc] init];
    self.refreshControl.tintColor = MoosColor(kMoosForest);
    [self.refreshControl addTarget:self action:@selector(handlePullToRefresh) forControlEvents:UIControlEventValueChanged];
    [self.scrollView addSubview:self.refreshControl];

    self.contentStack = [MoosUI stackWithViews:@[] axis:UILayoutConstraintAxisVertical spacing:12.0];
    [self.scrollView addSubview:self.contentStack];

    [NSLayoutConstraint activateConstraints:@[
        [self.topBar.topAnchor constraintEqualToAnchor:self.view.safeAreaLayoutGuide.topAnchor],
        [self.topBar.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor],
        [self.topBar.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor],
        [self.scrollView.topAnchor constraintEqualToAnchor:self.topBar.bottomAnchor],
        [self.scrollView.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor],
        [self.scrollView.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor],
        [self.scrollView.bottomAnchor constraintEqualToAnchor:self.view.safeAreaLayoutGuide.bottomAnchor],
        [self.contentStack.topAnchor constraintEqualToAnchor:self.scrollView.contentLayoutGuide.topAnchor constant:10.0],
        [self.contentStack.leadingAnchor constraintEqualToAnchor:self.scrollView.contentLayoutGuide.leadingAnchor constant:kMoosMargin],
        [self.contentStack.trailingAnchor constraintEqualToAnchor:self.scrollView.contentLayoutGuide.trailingAnchor constant:-kMoosMargin],
        [self.contentStack.bottomAnchor constraintEqualToAnchor:self.scrollView.contentLayoutGuide.bottomAnchor constant:-28.0],
        [self.contentStack.widthAnchor constraintEqualToAnchor:self.scrollView.frameLayoutGuide.widthAnchor constant:-2.0 * kMoosMargin],
    ]];
}

- (void)buildRangeControl {
    self.rangeControl = [[UISegmentedControl alloc] initWithItems:@[@"近 7 天", @"近 30 天", @"近 90 天"]];
    self.rangeControl.translatesAutoresizingMaskIntoConstraints = NO;
    self.rangeControl.selectedSegmentIndex = 0;
    self.rangeControl.selectedSegmentTintColor = MoosColor(kMoosForest);
    self.rangeControl.backgroundColor = MoosColor(kMoosCard);
    self.rangeControl.apportionsSegmentWidthsByContent = NO;
    self.rangeControl.layer.cornerRadius = 8.0;
    self.rangeControl.clipsToBounds = YES;
    [self.rangeControl setTitleTextAttributes:@{
        NSFontAttributeName: [UIFont systemFontOfSize:13.0 weight:UIFontWeightSemibold],
        NSForegroundColorAttributeName: MoosColor(kMoosCard),
    } forState:UIControlStateSelected];
    [self.rangeControl setTitleTextAttributes:@{
        NSFontAttributeName: [UIFont systemFontOfSize:13.0 weight:UIFontWeightMedium],
        NSForegroundColorAttributeName: MoosColor(kMoosInk2),
    } forState:UIControlStateNormal];
    [self.rangeControl addTarget:self action:@selector(handleRangeChanged:) forControlEvents:UIControlEventValueChanged];
    [self.rangeControl.heightAnchor constraintEqualToConstant:36.0].active = YES;

    UIView *shell = [[UIView alloc] init];
    shell.translatesAutoresizingMaskIntoConstraints = NO;
    [MoosUI styleInputContainer:shell];
    MoosAnalyticsPin(self.rangeControl, shell, 4.0);
    [self.contentStack addArrangedSubview:shell];
    [self.contentStack setCustomSpacing:14.0 afterView:shell];
}

- (void)buildStateViews {
    // Loading: spinner + 加载中…
    self.loadingContainer = [[UIView alloc] init];
    self.loadingContainer.translatesAutoresizingMaskIntoConstraints = NO;
    UIActivityIndicatorView *spinner = [[UIActivityIndicatorView alloc] initWithActivityIndicatorStyle:UIActivityIndicatorViewStyleMedium];
    spinner.translatesAutoresizingMaskIntoConstraints = NO;
    spinner.color = MoosColor(kMoosForest);
    spinner.hidesWhenStopped = YES;
    self.loadingIndicator = spinner;
    UILabel *loadingLabel = [MoosUI labelWithText:@"加载中…" font:[MoosTheme auxFont] color:MoosColor(kMoosInk3)];
    UIStackView *loadingStack = [MoosUI stackWithViews:@[spinner, loadingLabel] axis:UILayoutConstraintAxisVertical spacing:10.0];
    loadingStack.alignment = UIStackViewAlignmentCenter;
    [self.loadingContainer addSubview:loadingStack];
    [NSLayoutConstraint activateConstraints:@[
        [loadingStack.centerXAnchor constraintEqualToAnchor:self.loadingContainer.centerXAnchor],
        [loadingStack.centerYAnchor constraintEqualToAnchor:self.loadingContainer.centerYAnchor],
        [self.loadingContainer.heightAnchor constraintEqualToConstant:220.0],
    ]];

    // Error: rebuilt by -renderErrorStateWithMessage: when the message changes.
    self.errorContainer = [[UIView alloc] init];
    self.errorContainer.translatesAutoresizingMaskIntoConstraints = NO;
    [self.errorContainer.heightAnchor constraintEqualToConstant:300.0].active = YES;

    // Empty: no activity in the selected range.
    self.emptyContainer = [[UIView alloc] init];
    self.emptyContainer.translatesAutoresizingMaskIntoConstraints = NO;
    MoosEmptyStateView *emptyState = [[MoosEmptyStateView alloc] initWithSymbol:@"chart.bar.xaxis"
                                                                          title:@"暂无数据"
                                                                        message:@"所选时间范围内还没有会话统计，换个时间范围试试。"
                                                                    actionTitle:@"刷新"];
    __weak typeof(self) weakSelf = self;
    emptyState.onAction = ^{
        [weakSelf handleRefreshTapped];
    };
    MoosAnalyticsPin(emptyState, self.emptyContainer, 0.0);
    [self.emptyContainer.heightAnchor constraintEqualToConstant:300.0].active = YES;

    self.stateStack = [MoosUI stackWithViews:@[self.loadingContainer, self.errorContainer, self.emptyContainer]
                                        axis:UILayoutConstraintAxisVertical
                                     spacing:0.0];
    [self.contentStack addArrangedSubview:self.stateStack];
}

- (void)buildSectionsStack {
    self.sectionsStack = [MoosUI stackWithViews:@[] axis:UILayoutConstraintAxisVertical spacing:12.0];
    [self.contentStack addArrangedSubview:self.sectionsStack];
}

#pragma mark Data loading

- (NSString *)keyForRange:(NSInteger)range {
    return [NSString stringWithFormat:@"%ld", (long)range];
}

- (void)loadDataForRange:(NSInteger)range {
    NSString *key = [self keyForRange:range];
    NSDictionary *cached = self.cacheByRange[key];
    if (cached != nil) {
        // Instant paint from the in-memory cache while the fresh request runs.
        if (range == self.selectedRange) {
            [self applyAnalytics:cached range:range animated:NO];
        }
    } else if (range == self.selectedRange) {
        self.analytics = nil;
        self.hasActivity = NO;
        [self clearSections];
    }

    self.errorMessage = nil;
    self.renderedErrorMessage = nil;
    self.loading = YES;
    self.requestToken += 1;
    NSInteger token = self.requestToken;
    [self updateSubtitle];
    [self updateStateViews];

    __weak typeof(self) weakSelf = self;
    [[MoosApi sharedApi] get:@"/api/analytics"
                       query:@{ @"range": key }
                  completion:^(id _Nullable json, NSError * _Nullable error) {
        __strong typeof(weakSelf) self = weakSelf;
        if (self == nil) return;
        if (token != self.requestToken) return; // superseded by a newer request

        self.loading = NO;
        [self endRefreshing];

        if (error != nil) {
            [self handleLoadFailureWithError:error range:range key:key];
            return;
        }
        if (![json isKindOfClass:[NSDictionary class]]) {
            [self handleLoadFailureWithError:nil range:range key:key];
            return;
        }

        NSDictionary *payload = (NSDictionary *)json;
        self.cacheByRange[key] = payload;
        self.cacheDatesByRange[key] = [NSDate date];
        self.errorMessage = nil;
        self.renderedErrorMessage = nil;
        if (range == self.selectedRange) {
            [self applyAnalytics:payload range:range animated:YES];
        }
        [self updateStateViews];
    }];
}

- (void)handleLoadFailureWithError:(nullable NSError *)error range:(NSInteger)range key:(NSString *)key {
    NSString *message = error != nil ? [MoosApi messageForError:error] : @"数据格式异常，请稍后重试";
    if (message.length == 0) message = @"加载失败，请稍后重试";

    if (self.cacheByRange[key] != nil) {
        // Keep the previously loaded data on screen; just surface the failure.
        [self updateStateViews];
        [MoosToast showMessage:message style:MoosToastStyleError];
        return;
    }
    if (range == self.selectedRange) {
        self.errorMessage = message;
    }
    [self updateStateViews];
    [MoosToast showMessage:message style:MoosToastStyleError];
}

- (void)endRefreshing {
    if (self.refreshControl.isRefreshing) {
        [self.refreshControl endRefreshing];
    }
}

#pragma mark Actions

- (void)handleRangeChanged:(UISegmentedControl *)sender {
    NSInteger index = sender.selectedSegmentIndex;
    NSInteger range = index == 1 ? 30 : (index == 2 ? 90 : 7);
    if (range == self.selectedRange) return;
    self.selectedRange = range;
    [self loadDataForRange:range];
}

- (void)handleChartStyleChanged:(UISegmentedControl *)sender {
    self.chartStyle = sender.selectedSegmentIndex == 1 ? MoosChartStyleBar : MoosChartStyleLine;
    self.chartView.chartStyle = self.chartStyle;
}

- (void)handleRefreshTapped {
    [self loadDataForRange:self.selectedRange];
}

- (void)handlePullToRefresh {
    [self loadDataForRange:self.selectedRange];
}

#pragma mark State plumbing

- (void)updateSubtitle {
    NSString *rangeText = MoosAnalyticsRangeTitle(self.selectedRange);
    NSDate *date = self.cacheDatesByRange[[self keyForRange:self.selectedRange]];
    NSString *subtitle = date != nil
        ? [NSString stringWithFormat:@"%@ · 更新于 %@", rangeText, MoosFormatTimeHM(date)]
        : [NSString stringWithFormat:@"%@ · 加载中…", rangeText];
    [self.topBar setTitle:@"数据洞察" subtitle:subtitle];
}

- (void)updateStateViews {
    BOOL hasData = (self.analytics != nil);
    BOOL showSections = hasData && self.hasActivity;
    BOOL showEmpty = hasData && !self.hasActivity;
    BOOL showError = !hasData && !self.loading && self.errorMessage.length > 0;
    BOOL showLoading = !hasData && !showError;

    self.sectionsStack.hidden = !showSections;
    self.emptyContainer.hidden = !showEmpty;
    self.errorContainer.hidden = !showError;
    self.loadingContainer.hidden = !showLoading;

    if (showLoading) {
        [self.loadingIndicator startAnimating];
    } else {
        [self.loadingIndicator stopAnimating];
    }
    if (showError && ![self.renderedErrorMessage isEqualToString:self.errorMessage]) {
        [self renderErrorStateWithMessage:self.errorMessage ?: @"请稍后重试"];
        self.renderedErrorMessage = self.errorMessage;
    }
}

- (void)renderErrorStateWithMessage:(NSString *)message {
    for (UIView *subview in [self.errorContainer.subviews copy]) {
        [subview removeFromSuperview];
    }
    MoosEmptyStateView *state = [[MoosEmptyStateView alloc] initWithSymbol:@"exclamationmark.triangle"
                                                                     title:@"加载失败"
                                                                   message:message
                                                               actionTitle:@"重试"];
    __weak typeof(self) weakSelf = self;
    state.onAction = ^{
        [weakSelf handleRefreshTapped];
    };
    MoosAnalyticsPin(state, self.errorContainer, 0.0);
}

- (void)clearSections {
    for (UIView *view in [self.sectionsStack.arrangedSubviews copy]) {
        [self.sectionsStack removeArrangedSubview:view];
        [view removeFromSuperview];
    }
    self.chartView = nil;
}

#pragma mark Apply payload

- (void)applyAnalytics:(NSDictionary *)payload range:(NSInteger)range animated:(BOOL)animated {
    NSDictionary *totals = MoosDict(payload[@"totals"]);
    NSDictionary *deltas = MoosDict(payload[@"deltas"]);
    NSArray *series = MoosArray(payload[@"series"]);
    NSArray *channels = MoosArray(payload[@"channels"]);
    NSArray *topics = MoosArray(payload[@"topics"]);
    NSArray *teamStats = MoosArray(payload[@"teamStats"]);

    self.analytics = payload;
    self.hasActivity = [self payloadHasActivityWithTotals:totals
                                                   series:series
                                                 channels:channels
                                                   topics:topics
                                                teamStats:teamStats];
    [self rebuildSectionsWithTotals:totals
                             deltas:deltas
                             series:series
                           channels:channels
                             topics:topics
                          teamStats:teamStats
                              range:range
                           animated:animated];
    [self updateSubtitle];
    [self updateStateViews];
}

- (BOOL)payloadHasActivityWithTotals:(NSDictionary *)totals
                              series:(NSArray *)series
                            channels:(NSArray *)channels
                              topics:(NSArray *)topics
                           teamStats:(NSArray *)teamStats {
    if (MoosInteger(totals[@"conversations"]) > 0) return YES;
    for (id item in series) {
        if (![item isKindOfClass:[NSDictionary class]]) continue;
        NSDictionary *row = (NSDictionary *)item;
        if (MoosInteger(row[@"conversations"]) > 0 || MoosInteger(row[@"resolved"]) > 0) return YES;
    }
    for (id item in channels) {
        if (![item isKindOfClass:[NSDictionary class]]) continue;
        if (MoosInteger(((NSDictionary *)item)[@"value"]) > 0) return YES;
    }
    for (id item in topics) {
        if (![item isKindOfClass:[NSDictionary class]]) continue;
        if (MoosInteger(((NSDictionary *)item)[@"value"]) > 0) return YES;
    }
    for (id item in teamStats) {
        if (![item isKindOfClass:[NSDictionary class]]) continue;
        if (MoosInteger(((NSDictionary *)item)[@"handled"]) > 0) return YES;
    }
    return NO;
}

- (void)rebuildSectionsWithTotals:(NSDictionary *)totals
                           deltas:(NSDictionary *)deltas
                           series:(NSArray *)series
                         channels:(NSArray *)channels
                           topics:(NSArray *)topics
                        teamStats:(NSArray *)teamStats
                            range:(NSInteger)range
                         animated:(BOOL)animated {
    [self clearSections];

    [self.sectionsStack addArrangedSubview:[self buildSummaryCardWithTotals:totals
                                                                     deltas:deltas
                                                                     series:series
                                                                   channels:channels
                                                                  teamStats:teamStats
                                                                      range:range]];
    [self.sectionsStack addArrangedSubview:[self buildKPIGridWithTotals:totals deltas:deltas]];
    [self.sectionsStack addArrangedSubview:[self buildTrendCardWithSeries:series animated:animated]];
    [self.sectionsStack addArrangedSubview:[self buildChannelsCardWithChannels:channels]];
    [self.sectionsStack addArrangedSubview:[self buildTopicsCardWithTopics:topics]];
    [self.sectionsStack addArrangedSubview:[self buildTeamCardWithTeamStats:teamStats]];
}

#pragma mark Delta helpers

- (nullable NSNumber *)deltaNumber:(id _Nullable)raw {
    if (![raw isKindOfClass:[NSNumber class]]) return nil;
    double number = [(NSNumber *)raw doubleValue];
    if (isnan(number) || isinf(number)) return nil;
    return @(number);
}

- (UIColor *)deltaColorForValue:(nullable NSNumber *)value lowerIsBetter:(BOOL)lowerIsBetter {
    if (![value isKindOfClass:[NSNumber class]]) return MoosColor(kMoosInk3);
    double number = value.doubleValue;
    if (isnan(number) || isinf(number) || fabs(number) < 0.05) return MoosColor(kMoosInk3);
    BOOL rising = number > 0.0;
    BOOL good = lowerIsBetter ? !rising : rising;
    return good ? MoosColor(kMoosForest2) : MoosColor(kMoosRed);
}

- (nullable NSString *)deltaSymbolForValue:(nullable NSNumber *)value {
    if (![value isKindOfClass:[NSNumber class]]) return nil;
    double number = value.doubleValue;
    if (isnan(number) || isinf(number) || fabs(number) < 0.05) return nil;
    return number > 0.0 ? @"arrow.up.right" : @"arrow.down.right";
}

- (UIView *)noteViewWithText:(NSString *)text color:(UIColor *)color symbol:(nullable NSString *)symbol {
    NSMutableArray<UIView *> *views = [NSMutableArray array];
    if (symbol.length > 0) {
        UIImageView *icon = [[UIImageView alloc] initWithImage:MoosSymbol(symbol, 9.0, UIImageSymbolWeightBold)];
        icon.translatesAutoresizingMaskIntoConstraints = NO;
        icon.tintColor = color;
        icon.contentMode = UIViewContentModeScaleAspectFit;
        [views addObject:icon];
    }
    UILabel *label = [MoosUI labelWithText:text font:[UIFont systemFontOfSize:11.0 weight:UIFontWeightMedium] color:color];
    label.adjustsFontSizeToFitWidth = YES;
    label.minimumScaleFactor = 0.8;
    [label setContentHuggingPriority:(UILayoutPriority)250 forAxis:UILayoutConstraintAxisHorizontal];
    [views addObject:label];
    UIStackView *row = [MoosUI stackWithViews:views axis:UILayoutConstraintAxisHorizontal spacing:3.0];
    row.alignment = UIStackViewAlignmentCenter;
    return row;
}

- (UIView *)deltaNoteViewForValue:(nullable NSNumber *)value lowerIsBetter:(BOOL)lowerIsBetter {
    if (![value isKindOfClass:[NSNumber class]]) {
        return [self noteViewWithText:@"暂无上期对比" color:MoosColor(kMoosInk4) symbol:nil];
    }
    NSString *text = [NSString stringWithFormat:@"较上期 %@", [MoosTheme deltaTextForValue:value]];
    UIColor *color = [self deltaColorForValue:value lowerIsBetter:lowerIsBetter];
    return [self noteViewWithText:text color:color symbol:[self deltaSymbolForValue:value]];
}

#pragma mark Summary hero

- (NSAttributedString *)summaryAttributedStringWithTotals:(NSDictionary *)totals
                                                   deltas:(NSDictionary *)deltas
                                                   series:(NSArray *)series
                                                 channels:(NSArray *)channels
                                                teamStats:(NSArray *)teamStats
                                                    range:(NSInteger)range {
    NSMutableAttributedString *out = [[NSMutableAttributedString alloc] init];
    UIFont *normal = [UIFont systemFontOfSize:13.5 weight:UIFontWeightRegular];
    UIFont *strong = MoosAnalyticsMonoBold(12.5);
    UIColor *normalColor = MoosColor(kMoosInk2);
    UIColor *strongColor = MoosColor(kMoosForest);

    void (^append)(NSString *, UIFont *, UIColor *) = ^(NSString *text, UIFont *font, UIColor *color) {
        if (text.length == 0) return;
        [out appendAttributedString:[[NSAttributedString alloc] initWithString:text attributes:@{
            NSFontAttributeName: font,
            NSForegroundColorAttributeName: color,
        }]];
    };

    NSInteger conversations = MoosInteger(totals[@"conversations"]);
    double rate = MoosDouble(totals[@"resolutionRate"]);

    if (conversations <= 0) {
        append([NSString stringWithFormat:@"%@内还没有会话记录，接入渠道后这里会自动汇总关键指标。", MoosAnalyticsRangeTitle(range)],
               normal, normalColor);
    } else {
        append([NSString stringWithFormat:@"%@ · 共接待 ", MoosAnalyticsRangeTitle(range)], normal, normalColor);
        append(MoosFormatNumber(conversations), strong, strongColor);
        append(@" 次会话，解决率 ", normal, normalColor);
        append(MoosAnalyticsPercentText(rate, 1), strong, strongColor);
        NSNumber *rateDelta = [self deltaNumber:deltas[@"resolutionRate"]];
        if (rateDelta != nil) {
            append(@"（较上期 ", normal, normalColor);
            append([MoosTheme deltaTextForValue:rateDelta], strong, [self deltaColorForValue:rateDelta lowerIsBetter:NO]);
            append(@"）", normal, normalColor);
        }
        append(@"。", normal, normalColor);

        // Peak day.
        NSInteger peak = 0;
        NSString *peakDate = @"";
        for (id item in series) {
            if (![item isKindOfClass:[NSDictionary class]]) continue;
            NSDictionary *row = (NSDictionary *)item;
            NSInteger count = MoosInteger(row[@"conversations"]);
            if (count > peak) {
                peak = count;
                peakDate = MoosString(row[@"date"]);
            }
        }
        if (peak > 0 && peakDate.length > 0) {
            append(@"峰值出现在 ", normal, normalColor);
            append(MoosAnalyticsDayTick(peakDate), strong, strongColor);
            append(@"（", normal, normalColor);
            append([NSString stringWithFormat:@"%ld", (long)peak], strong, strongColor);
            append(@" 次）。", normal, normalColor);
        }

        // Dominant channel.
        NSDictionary *topChannel = nil;
        double topShare = 0.0;
        for (id item in channels) {
            if (![item isKindOfClass:[NSDictionary class]]) continue;
            NSDictionary *row = (NSDictionary *)item;
            double share = MoosDouble(row[@"share"]);
            if (share > topShare) {
                topShare = share;
                topChannel = row;
            }
        }
        if (topChannel != nil && topShare > 0.0) {
            NSString *label = MoosStringOr(topChannel[@"label"], [MoosTheme channelLabel:MoosString(topChannel[@"key"])]);
            if (label.length > 0) {
                append(@"流量主要来自 ", normal, normalColor);
                append(label, strong, strongColor);
                append(@"（", normal, normalColor);
                append(MoosAnalyticsPercentText(topShare, 0), strong, strongColor);
                append(@"）。", normal, normalColor);
            }
        }

        // Top-handling member.
        NSDictionary *topMemberStat = nil;
        NSInteger topHandled = 0;
        for (id item in teamStats) {
            if (![item isKindOfClass:[NSDictionary class]]) continue;
            NSDictionary *row = (NSDictionary *)item;
            NSInteger handled = MoosInteger(row[@"handled"]);
            if (handled > topHandled) {
                topHandled = handled;
                topMemberStat = row;
            }
        }
        if (topMemberStat != nil && topHandled > 0) {
            NSDictionary *member = MoosDict(topMemberStat[@"member"]);
            NSString *name = MoosStringOr(member[@"name"], @"客服成员");
            append(@"处理量最高的是 ", normal, normalColor);
            append(name, strong, strongColor);
            append(@"（", normal, normalColor);
            append([NSString stringWithFormat:@"%ld", (long)topHandled], strong, strongColor);
            append(@" 次）。", normal, normalColor);
        }
    }

    NSMutableParagraphStyle *paragraph = [[NSMutableParagraphStyle alloc] init];
    paragraph.lineSpacing = 5.0;
    paragraph.lineBreakMode = NSLineBreakByWordWrapping;
    if (out.length > 0) {
        [out addAttribute:NSParagraphStyleAttributeName value:paragraph range:NSMakeRange(0, out.length)];
    }
    return out;
}

- (UIView *)buildSummaryCardWithTotals:(NSDictionary *)totals
                                 deltas:(NSDictionary *)deltas
                                 series:(NSArray *)series
                               channels:(NSArray *)channels
                              teamStats:(NSArray *)teamStats
                                  range:(NSInteger)range {
    UIView *card = [[UIView alloc] init];
    card.translatesAutoresizingMaskIntoConstraints = NO;
    card.backgroundColor = MoosColor(kMoosForestSoft);
    card.layer.cornerRadius = kMoosRadiusCard;
    card.layer.borderWidth = 1.0;
    card.layer.borderColor = MoosColorA(kMoosForest, 0.08).CGColor;

    UIImageView *icon = [[UIImageView alloc] initWithImage:MoosSymbol(@"sparkles", 11.0, UIImageSymbolWeightSemibold)];
    icon.translatesAutoresizingMaskIntoConstraints = NO;
    icon.tintColor = MoosColor(kMoosForest2);
    icon.contentMode = UIViewContentModeScaleAspectFit;

    UILabel *kickerLabel = [MoosUI labelWithText:nil font:[MoosTheme kickerFont] color:MoosColor(kMoosForest2)];
    kickerLabel.attributedText = [MoosTheme kicker:@"AUTO SUMMARY" color:MoosColor(kMoosForest2)];
    UIStackView *header = [MoosUI stackWithViews:@[icon, kickerLabel, [MoosUI spacer]] axis:UILayoutConstraintAxisHorizontal spacing:6.0];
    header.alignment = UIStackViewAlignmentCenter;

    UILabel *body = [MoosUI wrappingLabelWithText:nil
                                             font:[UIFont systemFontOfSize:13.5 weight:UIFontWeightRegular]
                                            color:MoosColor(kMoosInk2)];
    body.attributedText = [self summaryAttributedStringWithTotals:totals
                                                           deltas:deltas
                                                           series:series
                                                         channels:channels
                                                        teamStats:teamStats
                                                            range:range];

    UIStackView *content = [MoosUI stackWithViews:@[header, body] axis:UILayoutConstraintAxisVertical spacing:8.0];
    content.alignment = UIStackViewAlignmentFill;
    MoosAnalyticsPin(content, card, 14.0);
    return card;
}

#pragma mark KPI grid

- (UIView *)kpiCardWithTitle:(NSString *)title
                       value:(NSString *)value
                        unit:(NSString *)unit
                      symbol:(NSString *)symbol
                    accentFG:(UIColor *)accentFG
                    accentBG:(UIColor *)accentBG
                    noteView:(UIView *)noteView {
    MoosCardView *card = [[MoosCardView alloc] initWithFrame:CGRectZero];

    UIView *tile = [[UIView alloc] init];
    tile.translatesAutoresizingMaskIntoConstraints = NO;
    tile.backgroundColor = accentBG;
    tile.layer.cornerRadius = 9.0;
    [tile.widthAnchor constraintEqualToConstant:28.0].active = YES;
    [tile.heightAnchor constraintEqualToConstant:28.0].active = YES;
    UIImageView *icon = [[UIImageView alloc] initWithImage:MoosSymbol(symbol, 13.0, UIImageSymbolWeightSemibold)];
    icon.translatesAutoresizingMaskIntoConstraints = NO;
    icon.tintColor = accentFG;
    icon.contentMode = UIViewContentModeScaleAspectFit;
    [tile addSubview:icon];
    [NSLayoutConstraint activateConstraints:@[
        [icon.centerXAnchor constraintEqualToAnchor:tile.centerXAnchor],
        [icon.centerYAnchor constraintEqualToAnchor:tile.centerYAnchor],
    ]];

    UILabel *titleLabel = [MoosUI labelWithText:title
                                           font:[UIFont systemFontOfSize:12.5 weight:UIFontWeightMedium]
                                          color:MoosColor(kMoosInk3)];
    [titleLabel setContentCompressionResistancePriority:(UILayoutPriority)751 forAxis:UILayoutConstraintAxisHorizontal];
    UIStackView *header = [MoosUI stackWithViews:@[titleLabel, [MoosUI spacer], tile]
                                            axis:UILayoutConstraintAxisHorizontal
                                         spacing:6.0];
    header.alignment = UIStackViewAlignmentCenter;

    UILabel *valueLabel = [MoosUI labelWithText:value font:[MoosTheme metricFont] color:MoosColor(kMoosInk)];
    valueLabel.adjustsFontSizeToFitWidth = YES;
    valueLabel.minimumScaleFactor = 0.5;
    valueLabel.numberOfLines = 1;
    valueLabel.lineBreakMode = NSLineBreakByTruncatingTail;
    [valueLabel setContentCompressionResistancePriority:(UILayoutPriority)750 forAxis:UILayoutConstraintAxisHorizontal];
    [valueLabel setContentHuggingPriority:(UILayoutPriority)250 forAxis:UILayoutConstraintAxisHorizontal];

    UILabel *unitLabel = [MoosUI labelWithText:unit font:[MoosTheme monoSmallFont] color:MoosColor(kMoosInk3)];
    [unitLabel setContentCompressionResistancePriority:(UILayoutPriority)751 forAxis:UILayoutConstraintAxisHorizontal];
    [unitLabel setContentHuggingPriority:(UILayoutPriority)252 forAxis:UILayoutConstraintAxisHorizontal];

    UIStackView *valueRow = [MoosUI stackWithViews:@[valueLabel, unitLabel]
                                              axis:UILayoutConstraintAxisHorizontal
                                           spacing:2.0];
    valueRow.alignment = UIStackViewAlignmentLastBaseline;

    UIStackView *content = [MoosUI stackWithViews:@[header, valueRow, noteView]
                                             axis:UILayoutConstraintAxisVertical
                                          spacing:8.0];
    content.alignment = UIStackViewAlignmentFill;
    MoosAnalyticsPin(content, card, 14.0);
    return card;
}

- (UIView *)buildKPIGridWithTotals:(NSDictionary *)totals deltas:(NSDictionary *)deltas {
    NSInteger conversations = MoosInteger(totals[@"conversations"]);
    NSInteger resolved = MoosInteger(totals[@"resolved"]);
    double rate = MoosDouble(totals[@"resolutionRate"]);
    double csat = MoosDouble(totals[@"csat"]);
    double firstResponse = MoosDouble(totals[@"firstResponseSec"]);
    double resolutionSec = MoosDouble(totals[@"resolutionSec"]);
    BOOL hasConversations = conversations > 0;

    NSNumber *conversationsDelta = [self deltaNumber:deltas[@"conversations"]];
    NSNumber *rateDelta = [self deltaNumber:deltas[@"resolutionRate"]];
    NSNumber *csatDelta = [self deltaNumber:deltas[@"csat"]];
    NSNumber *firstResponseDelta = [self deltaNumber:deltas[@"firstResponseSec"]];
    NSNumber *resolutionDelta = [self deltaNumber:deltas[@"resolutionSec"]];

    // 会话总数
    UIView *conversationsCard = [self kpiCardWithTitle:@"会话总数"
                                                 value:hasConversations ? MoosFormatNumber(conversations) : @"—"
                                                  unit:@""
                                                symbol:@"bubble.left.and.bubble.right"
                                              accentFG:MoosColor(kMoosForest)
                                              accentBG:MoosColor(kMoosForestSoft)
                                              noteView:[self deltaNoteViewForValue:conversationsDelta lowerIsBetter:NO]];

    // 解决率
    UIView *rateCard = [self kpiCardWithTitle:@"解决率"
                                        value:hasConversations ? [NSString stringWithFormat:@"%.1f", rate * 100.0] : @"—"
                                         unit:hasConversations ? @"%" : @""
                                       symbol:@"checkmark.seal"
                                     accentFG:MoosColor(kMoosForest2)
                                     accentBG:MoosColor(kMoosForestSoft)
                                     noteView:[self deltaNoteViewForValue:rateDelta lowerIsBetter:NO]];

    // CSAT
    BOOL hasCsat = hasConversations && csat > 0.0;
    UIView *csatCard = [self kpiCardWithTitle:@"CSAT"
                                        value:hasCsat ? [NSString stringWithFormat:@"%.1f", csat] : @"—"
                                         unit:hasCsat ? @"/ 5" : @""
                                       symbol:@"star"
                                     accentFG:MoosColor(kMoosGold)
                                     accentBG:MoosColor(kMoosGoldSoft)
                                     noteView:[self deltaNoteViewForValue:csatDelta lowerIsBetter:NO]];

    // 首次响应（越低越好）
    UIView *firstResponseCard = [self kpiCardWithTitle:@"首次响应"
                                                 value:MoosAnalyticsDuration(firstResponse)
                                                  unit:@""
                                                symbol:@"bolt"
                                              accentFG:MoosColor(kMoosCoral)
                                              accentBG:MoosColor(kMoosCoralSoft)
                                              noteView:[self deltaNoteViewForValue:firstResponseDelta lowerIsBetter:YES]];

    // 平均解决时长（越低越好）
    UIView *resolutionCard = [self kpiCardWithTitle:@"平均解决时长"
                                              value:MoosAnalyticsDuration(resolutionSec)
                                               unit:@""
                                             symbol:@"clock"
                                           accentFG:MoosColor(kMoosInk2)
                                           accentBG:MoosColor(kMoosOat)
                                           noteView:[self deltaNoteViewForValue:resolutionDelta lowerIsBetter:YES]];

    // 已解决会话（no delta from the server; show the share instead）
    NSString *resolvedNote = hasConversations
        ? [NSString stringWithFormat:@"占本期会话 %@", MoosAnalyticsPercentText(rate, 0)]
        : @"暂无已解决会话";
    UIView *resolvedNoteView = [self noteViewWithText:resolvedNote
                                                color:MoosColor(kMoosInk3)
                                               symbol:nil];
    UIView *resolvedCard = [self kpiCardWithTitle:@"已解决会话"
                                            value:hasConversations ? MoosFormatNumber(resolved) : @"—"
                                             unit:@""
                                           symbol:@"checkmark.circle"
                                         accentFG:MoosColor(kMoosForest)
                                         accentBG:MoosColor(kMoosLime)
                                         noteView:resolvedNoteView];

    UIStackView *row1 = [MoosUI stackWithViews:@[conversationsCard, rateCard] axis:UILayoutConstraintAxisHorizontal spacing:10.0];
    row1.distribution = UIStackViewDistributionFillEqually;
    UIStackView *row2 = [MoosUI stackWithViews:@[csatCard, firstResponseCard] axis:UILayoutConstraintAxisHorizontal spacing:10.0];
    row2.distribution = UIStackViewDistributionFillEqually;
    UIStackView *row3 = [MoosUI stackWithViews:@[resolutionCard, resolvedCard] axis:UILayoutConstraintAxisHorizontal spacing:10.0];
    row3.distribution = UIStackViewDistributionFillEqually;

    UIStackView *grid = [MoosUI stackWithViews:@[row1, row2, row3] axis:UILayoutConstraintAxisVertical spacing:10.0];
    grid.alignment = UIStackViewAlignmentFill;
    return grid;
}

#pragma mark Trend card

- (UIView *)statColumnWithCaption:(NSString *)caption value:(NSString *)value {
    UILabel *captionLabel = [MoosUI labelWithText:caption
                                             font:[UIFont systemFontOfSize:11.0 weight:UIFontWeightMedium]
                                            color:MoosColor(kMoosInk3)];
    UILabel *valueLabel = [MoosUI labelWithText:value font:[MoosTheme monoFont] color:MoosColor(kMoosInk2)];
    valueLabel.adjustsFontSizeToFitWidth = YES;
    valueLabel.minimumScaleFactor = 0.7;
    UIStackView *column = [MoosUI stackWithViews:@[captionLabel, valueLabel] axis:UILayoutConstraintAxisVertical spacing:2.0];
    column.alignment = UIStackViewAlignmentLeading;
    return column;
}

- (UIView *)buildTrendCardWithSeries:(NSArray *)series animated:(BOOL)animated {
    NSMutableArray<NSDictionary *> *rows = [NSMutableArray array];
    for (id item in series) {
        if ([item isKindOfClass:[NSDictionary class]]) {
            [rows addObject:(NSDictionary *)item];
        }
    }

    UILabel *titleLabel = [MoosUI labelWithText:@"会话趋势" font:[MoosTheme barTitleFont] color:MoosColor(kMoosInk)];

    UISegmentedControl *toggle = [[UISegmentedControl alloc] initWithItems:@[@"折线", @"柱状"]];
    toggle.translatesAutoresizingMaskIntoConstraints = NO;
    toggle.selectedSegmentIndex = (self.chartStyle == MoosChartStyleBar) ? 1 : 0;
    toggle.selectedSegmentTintColor = MoosColor(kMoosCard);
    toggle.backgroundColor = MoosColor(kMoosOat);
    toggle.layer.cornerRadius = 7.0;
    toggle.clipsToBounds = YES;
    [toggle setTitleTextAttributes:@{
        NSFontAttributeName: [UIFont systemFontOfSize:11.5 weight:UIFontWeightSemibold],
        NSForegroundColorAttributeName: MoosColor(kMoosForest),
    } forState:UIControlStateSelected];
    [toggle setTitleTextAttributes:@{
        NSFontAttributeName: [UIFont systemFontOfSize:11.5 weight:UIFontWeightMedium],
        NSForegroundColorAttributeName: MoosColor(kMoosInk3),
    } forState:UIControlStateNormal];
    [toggle addTarget:self action:@selector(handleChartStyleChanged:) forControlEvents:UIControlEventValueChanged];
    [toggle.widthAnchor constraintEqualToConstant:96.0].active = YES;
    [toggle.heightAnchor constraintEqualToConstant:28.0].active = YES;

    UIStackView *header = [MoosUI stackWithViews:@[titleLabel, [MoosUI spacer], toggle]
                                            axis:UILayoutConstraintAxisHorizontal
                                         spacing:8.0];
    header.alignment = UIStackViewAlignmentCenter;

    MoosChartView *chart = [[MoosChartView alloc] initWithFrame:CGRectZero];
    chart.primaryColor = MoosColor(kMoosForest2);
    chart.secondaryColor = MoosColor(kMoosCoral);
    chart.primaryLabel = @"会话";
    chart.secondaryLabel = @"已解决";
    chart.primaryValueKey = @"conversations";
    chart.secondaryValueKey = @"resolved";
    chart.emptyText = @"暂无趋势数据";
    chart.chartStyle = self.chartStyle;
    [chart.heightAnchor constraintEqualToConstant:208.0].active = YES;
    [chart setSeries:rows animated:animated];
    self.chartView = chart;

    NSInteger sum = 0;
    NSInteger peak = 0;
    NSString *peakDate = @"";
    for (NSDictionary *row in rows) {
        NSInteger count = MoosInteger(row[@"conversations"]);
        sum += count;
        if (count > peak) {
            peak = count;
            peakDate = MoosString(row[@"date"]);
        }
    }
    NSString *averageText = rows.count > 0
        ? [NSString stringWithFormat:@"%.1f 次", (double)sum / (double)rows.count]
        : @"—";
    NSString *peakText = (peak > 0 && peakDate.length > 0)
        ? [NSString stringWithFormat:@"%ld 次 · %@", (long)peak, MoosAnalyticsDayTick(peakDate)]
        : @"—";

    UIStackView *footer = [MoosUI stackWithViews:@[[self statColumnWithCaption:@"日均会话" value:averageText],
                                                   [self statColumnWithCaption:@"最高一天" value:peakText]]
                                            axis:UILayoutConstraintAxisHorizontal
                                         spacing:12.0];
    footer.distribution = UIStackViewDistributionFillEqually;

    UIStackView *content = [MoosUI stackWithViews:@[header, chart, footer]
                                             axis:UILayoutConstraintAxisVertical
                                          spacing:12.0];
    content.alignment = UIStackViewAlignmentFill;

    MoosCardView *card = [[MoosCardView alloc] initWithFrame:CGRectZero];
    MoosAnalyticsPin(content, card, kMoosCardPadding);
    return card;
}

#pragma mark Channels card

- (UIView *)cardHeaderWithTitle:(NSString *)title kicker:(nullable NSString *)kicker trailing:(nullable UIView *)trailing {
    UILabel *titleLabel = [MoosUI labelWithText:title font:[MoosTheme barTitleFont] color:MoosColor(kMoosInk)];
    NSMutableArray<UIView *> *views = [NSMutableArray arrayWithObjects:titleLabel, [MoosUI spacer], nil];
    if (trailing != nil) {
        [views addObject:trailing];
    } else if (kicker.length > 0) {
        UILabel *kickerLabel = [MoosUI labelWithText:nil font:[MoosTheme kickerFont] color:MoosColor(kMoosInk4)];
        kickerLabel.attributedText = [MoosTheme kicker:kicker color:MoosColor(kMoosInk4)];
        [views addObject:kickerLabel];
    }
    UIStackView *row = [MoosUI stackWithViews:views axis:UILayoutConstraintAxisHorizontal spacing:8.0];
    row.alignment = UIStackViewAlignmentCenter;
    return row;
}

- (UIView *)buildChannelsCardWithChannels:(NSArray *)channels {
    NSMutableArray<NSDictionary *> *rows = [NSMutableArray array];
    NSInteger total = 0;
    for (id item in channels) {
        if (![item isKindOfClass:[NSDictionary class]]) continue;
        NSDictionary *row = (NSDictionary *)item;
        [rows addObject:row];
        total += MoosInteger(row[@"value"]);
    }

    UIStackView *body;
    if (rows.count == 0) {
        UILabel *placeholder = [MoosUI wrappingLabelWithText:@"暂无渠道数据"
                                                       font:[MoosTheme auxFont]
                                                      color:MoosColor(kMoosInk3)];
        body = [MoosUI stackWithViews:@[placeholder] axis:UILayoutConstraintAxisVertical spacing:0.0];
        body.alignment = UIStackViewAlignmentLeading;
    } else {
        NSMutableArray<UIView *> *channelRows = [NSMutableArray array];
        for (NSDictionary *row in rows) {
            NSString *key = MoosString(row[@"key"]);
            NSString *label = MoosStringOr(row[@"label"], [MoosTheme channelLabel:key]);
            if (label.length == 0) label = @"其他渠道";
            NSInteger value = MoosInteger(row[@"value"]);
            double share = MoosDouble(row[@"share"]);
            if (share <= 0.0 && total > 0) {
                share = (double)value / (double)total;
            }
            share = MAX(0.0, MIN(1.0, share));
            UIColor *color = MoosColorFromHex([MoosTheme channelColorHex:key], MoosColor(kMoosForest2));

            UILabel *nameLabel = [MoosUI labelWithText:label
                                                  font:[UIFont systemFontOfSize:14.0 weight:UIFontWeightMedium]
                                                 color:MoosColor(kMoosInk)];
            nameLabel.lineBreakMode = NSLineBreakByTruncatingTail;
            UILabel *countLabel = [MoosUI labelWithText:[NSString stringWithFormat:@"%ld 次", (long)value]
                                                   font:[MoosTheme monoSmallFont]
                                                  color:MoosColor(kMoosInk2)];
            UILabel *shareLabel = [MoosUI labelWithText:MoosAnalyticsPercentText(share, 0)
                                                   font:[MoosTheme monoSmallFont]
                                                  color:MoosColor(kMoosInk3)];
            shareLabel.textAlignment = NSTextAlignmentRight;
            [shareLabel.widthAnchor constraintEqualToConstant:42.0].active = YES;

            UIStackView *topRow = [MoosUI stackWithViews:@[MoosAnalyticsDot(color, 8.0), nameLabel, [MoosUI spacer], countLabel, shareLabel]
                                                    axis:UILayoutConstraintAxisHorizontal
                                                 spacing:8.0];
            topRow.alignment = UIStackViewAlignmentCenter;

            MoosProgressBarView *bar = [MoosProgressBarView barWithProgress:share fillColor:color];
            UIStackView *itemStack = [MoosUI stackWithViews:@[topRow, bar] axis:UILayoutConstraintAxisVertical spacing:6.0];
            itemStack.alignment = UIStackViewAlignmentFill;
            [channelRows addObject:itemStack];
        }
        body = [MoosUI stackWithViews:channelRows axis:UILayoutConstraintAxisVertical spacing:14.0];
        body.alignment = UIStackViewAlignmentFill;
    }

    UIStackView *content = [MoosUI stackWithViews:@[[self cardHeaderWithTitle:@"渠道分布" kicker:@"CHANNELS" trailing:nil], body]
                                             axis:UILayoutConstraintAxisVertical
                                          spacing:14.0];
    content.alignment = UIStackViewAlignmentFill;

    MoosCardView *card = [[MoosCardView alloc] initWithFrame:CGRectZero];
    MoosAnalyticsPin(content, card, kMoosCardPadding);
    return card;
}

#pragma mark Topics card

- (UIView *)buildTopicsCardWithTopics:(NSArray *)topics {
    NSMutableArray<NSDictionary *> *rows = [NSMutableArray array];
    NSInteger maxValue = 0;
    for (id item in topics) {
        if (![item isKindOfClass:[NSDictionary class]]) continue;
        NSDictionary *row = (NSDictionary *)item;
        NSInteger value = MoosInteger(row[@"value"]);
        if (value <= 0) continue;
        [rows addObject:row];
        if (value > maxValue) maxValue = value;
    }

    UIStackView *body;
    if (rows.count == 0) {
        UILabel *placeholder = [MoosUI wrappingLabelWithText:@"暂无话题数据"
                                                       font:[MoosTheme auxFont]
                                                      color:MoosColor(kMoosInk3)];
        body = [MoosUI stackWithViews:@[placeholder] axis:UILayoutConstraintAxisVertical spacing:0.0];
        body.alignment = UIStackViewAlignmentLeading;
    } else {
        NSMutableArray<UIView *> *topicRows = [NSMutableArray array];
        NSInteger limit = MIN((NSInteger)rows.count, (NSInteger)6);
        for (NSInteger index = 0; index < limit; index++) {
            NSDictionary *row = rows[(NSUInteger)index];
            NSString *label = MoosStringOr(row[@"label"], @"未分类");
            NSInteger value = MoosInteger(row[@"value"]);
            double progress = maxValue > 0 ? (double)value / (double)maxValue : 0.0;

            UILabel *rankLabel = [MoosUI labelWithText:[NSString stringWithFormat:@"%02ld", (long)(index + 1)]
                                                  font:[MoosTheme monoSmallFont]
                                                 color:MoosColor(kMoosInk3)];
            [rankLabel.widthAnchor constraintEqualToConstant:20.0].active = YES;
            UILabel *nameLabel = [MoosUI labelWithText:label
                                                  font:[UIFont systemFontOfSize:14.0 weight:UIFontWeightMedium]
                                                 color:MoosColor(kMoosInk)];
            nameLabel.lineBreakMode = NSLineBreakByTruncatingTail;
            UILabel *countLabel = [MoosUI labelWithText:[NSString stringWithFormat:@"%ld 次", (long)value]
                                                   font:[MoosTheme monoSmallFont]
                                                  color:MoosColor(kMoosInk2)];

            UIStackView *topRow = [MoosUI stackWithViews:@[rankLabel, nameLabel, [MoosUI spacer], countLabel]
                                                    axis:UILayoutConstraintAxisHorizontal
                                                 spacing:8.0];
            topRow.alignment = UIStackViewAlignmentCenter;

            UIColor *fill = index == 0 ? MoosColor(kMoosLime) : MoosColor(kMoosForest2);
            MoosProgressBarView *bar = [MoosProgressBarView barWithProgress:progress fillColor:fill];
            bar.barHeight = 5.0;
            UIStackView *itemStack = [MoosUI stackWithViews:@[topRow, bar] axis:UILayoutConstraintAxisVertical spacing:6.0];
            itemStack.alignment = UIStackViewAlignmentFill;
            [topicRows addObject:itemStack];
        }
        body = [MoosUI stackWithViews:topicRows axis:UILayoutConstraintAxisVertical spacing:14.0];
        body.alignment = UIStackViewAlignmentFill;
    }

    UIStackView *content = [MoosUI stackWithViews:@[[self cardHeaderWithTitle:@"热点话题" kicker:@"TOPICS" trailing:nil], body]
                                             axis:UILayoutConstraintAxisVertical
                                          spacing:14.0];
    content.alignment = UIStackViewAlignmentFill;

    MoosCardView *card = [[MoosCardView alloc] initWithFrame:CGRectZero];
    MoosAnalyticsPin(content, card, kMoosCardPadding);
    return card;
}

#pragma mark Team card

- (UIView *)teamStatColumnWithCaption:(NSString *)caption value:(NSString *)value {
    UILabel *captionLabel = [MoosUI labelWithText:caption
                                             font:[UIFont systemFontOfSize:10.5 weight:UIFontWeightMedium]
                                            color:MoosColor(kMoosInk3)];
    UILabel *valueLabel = [MoosUI labelWithText:value
                                           font:[UIFont fontWithName:@"Menlo" size:12.0] ?: [MoosTheme monoSmallFont]
                                          color:MoosColor(kMoosInk)];
    valueLabel.adjustsFontSizeToFitWidth = YES;
    valueLabel.minimumScaleFactor = 0.7;
    UIStackView *column = [MoosUI stackWithViews:@[captionLabel, valueLabel] axis:UILayoutConstraintAxisVertical spacing:1.0];
    column.alignment = UIStackViewAlignmentLeading;
    return column;
}

- (UIView *)buildTeamRowWithStat:(NSDictionary *)stat isTop:(BOOL)isTop {
    NSDictionary *member = MoosDict(stat[@"member"]);
    NSString *name = MoosStringOr(member[@"name"], @"客服成员");
    NSString *colorHex = MoosString(member[@"color"]);
    NSString *role = [MoosTheme roleLabel:MoosString(member[@"role"])];
    NSInteger handled = MoosInteger(stat[@"handled"]);
    double firstResponse = MoosDouble(stat[@"firstResponse"]);
    double csat = MoosDouble(stat[@"csat"]);
    double resolution = MoosDouble(stat[@"resolution"]);

    MoosAvatarView *avatar = [[MoosAvatarView alloc] initWithName:name colorHex:colorHex diameter:36.0];

    UILabel *nameLabel = [MoosUI labelWithText:name font:[MoosTheme listPrimaryFont] color:MoosColor(kMoosInk)];
    nameLabel.lineBreakMode = NSLineBreakByTruncatingTail;
    [nameLabel setContentCompressionResistancePriority:(UILayoutPriority)740 forAxis:UILayoutConstraintAxisHorizontal];
    [nameLabel setContentHuggingPriority:(UILayoutPriority)250 forAxis:UILayoutConstraintAxisHorizontal];
    NSMutableArray<UIView *> *nameViews = [NSMutableArray arrayWithObject:nameLabel];
    if (isTop) {
        MoosPillLabel *pill = [[MoosPillLabel alloc] initWithText:@"处理量最高"
                                                           color:MoosColor(kMoosForest)
                                                      background:MoosColor(kMoosForestSoft)];
        [pill setContentCompressionResistancePriority:(UILayoutPriority)760 forAxis:UILayoutConstraintAxisHorizontal];
        [nameViews addObject:pill];
    }
    UIStackView *nameRow = [MoosUI stackWithViews:nameViews axis:UILayoutConstraintAxisHorizontal spacing:6.0];
    nameRow.alignment = UIStackViewAlignmentCenter;

    UILabel *metaLabel = [MoosUI labelWithText:[NSString stringWithFormat:@"%@ · 处理 %ld 次", role, (long)handled]
                                          font:[MoosTheme smallFont]
                                         color:MoosColor(kMoosInk3)];
    metaLabel.lineBreakMode = NSLineBreakByTruncatingTail;
    UIStackView *identity = [MoosUI stackWithViews:@[nameRow, metaLabel] axis:UILayoutConstraintAxisVertical spacing:2.0];
    identity.alignment = UIStackViewAlignmentLeading;
    [identity setContentCompressionResistancePriority:(UILayoutPriority)745 forAxis:UILayoutConstraintAxisHorizontal];

    UILabel *resolutionLabel = [MoosUI labelWithText:(resolution > 0.0 ? MoosAnalyticsPercentText(resolution, 0) : @"—")
                                                font:MoosAnalyticsMonoBold(15.0)
                                               color:MoosColor(kMoosInk)];
    resolutionLabel.textAlignment = NSTextAlignmentRight;
    UILabel *resolutionCaption = [MoosUI labelWithText:@"解决率"
                                                  font:[UIFont systemFontOfSize:10.5 weight:UIFontWeightMedium]
                                                 color:MoosColor(kMoosInk3)];
    resolutionCaption.textAlignment = NSTextAlignmentRight;
    UIStackView *resolutionColumn = [MoosUI stackWithViews:@[resolutionLabel, resolutionCaption]
                                                      axis:UILayoutConstraintAxisVertical
                                                   spacing:1.0];
    resolutionColumn.alignment = UIStackViewAlignmentTrailing;
    [resolutionColumn setContentCompressionResistancePriority:(UILayoutPriority)752 forAxis:UILayoutConstraintAxisHorizontal];
    [resolutionColumn setContentHuggingPriority:(UILayoutPriority)252 forAxis:UILayoutConstraintAxisHorizontal];

    UIStackView *header = [MoosUI stackWithViews:@[avatar, identity, [MoosUI spacer], resolutionColumn]
                                            axis:UILayoutConstraintAxisHorizontal
                                         spacing:10.0];
    header.alignment = UIStackViewAlignmentCenter;

    UIView *statA = [self teamStatColumnWithCaption:@"首次响应" value:MoosAnalyticsDuration(firstResponse)];
    UIView *statB = [self teamStatColumnWithCaption:@"满意度" value:(csat > 0.0 ? [NSString stringWithFormat:@"%.1f / 5", csat] : @"—")];
    UIView *statC = [self teamStatColumnWithCaption:@"处理对话" value:[NSString stringWithFormat:@"%ld", (long)handled]];
    UIStackView *statsRow = [MoosUI stackWithViews:@[statA, statB, statC] axis:UILayoutConstraintAxisHorizontal spacing:8.0];
    statsRow.distribution = UIStackViewDistributionFillEqually;

    UIView *statsBox = [[UIView alloc] init];
    statsBox.translatesAutoresizingMaskIntoConstraints = NO;
    statsBox.backgroundColor = MoosColor(kMoosOat);
    statsBox.layer.cornerRadius = 10.0;
    MoosAnalyticsPin(statsRow, statsBox, 10.0);

    UIStackView *row = [MoosUI stackWithViews:@[header, statsBox] axis:UILayoutConstraintAxisVertical spacing:10.0];
    row.alignment = UIStackViewAlignmentFill;
    return row;
}

- (UIView *)buildTeamCardWithTeamStats:(NSArray *)teamStats {
    NSMutableArray<NSDictionary *> *stats = [NSMutableArray array];
    for (id item in teamStats) {
        if ([item isKindOfClass:[NSDictionary class]]) {
            [stats addObject:(NSDictionary *)item];
        }
    }
    NSArray<NSDictionary *> *sorted = [stats sortedArrayUsingComparator:^NSComparisonResult(id objA, id objB) {
        NSDictionary *a = (NSDictionary *)objA;
        NSDictionary *b = (NSDictionary *)objB;
        NSInteger handledA = MoosInteger(a[@"handled"]);
        NSInteger handledB = MoosInteger(b[@"handled"]);
        if (handledA != handledB) return handledA > handledB ? NSOrderedAscending : NSOrderedDescending;
        NSString *nameA = MoosString(MoosDict(a[@"member"])[@"name"]);
        NSString *nameB = MoosString(MoosDict(b[@"member"])[@"name"]);
        return [nameA compare:nameB];
    }];

    UIStackView *body;
    if (sorted.count == 0) {
        UILabel *placeholder = [MoosUI wrappingLabelWithText:@"暂无成员数据"
                                                       font:[MoosTheme auxFont]
                                                      color:MoosColor(kMoosInk3)];
        body = [MoosUI stackWithViews:@[placeholder] axis:UILayoutConstraintAxisVertical spacing:0.0];
        body.alignment = UIStackViewAlignmentLeading;
    } else {
        NSMutableArray<UIView *> *rows = [NSMutableArray array];
        NSInteger limit = MIN((NSInteger)sorted.count, (NSInteger)8);
        for (NSInteger index = 0; index < limit; index++) {
            NSDictionary *stat = sorted[(NSUInteger)index];
            if (index > 0) {
                [rows addObject:MoosAnalyticsHairline()];
            }
            BOOL isTop = (index == 0) && (MoosInteger(stat[@"handled"]) > 0);
            [rows addObject:[self buildTeamRowWithStat:stat isTop:isTop]];
        }
        body = [MoosUI stackWithViews:rows axis:UILayoutConstraintAxisVertical spacing:12.0];
        body.alignment = UIStackViewAlignmentFill;
    }

    UIStackView *content = [MoosUI stackWithViews:@[[self cardHeaderWithTitle:@"团队表现" kicker:@"TEAM" trailing:nil], body]
                                             axis:UILayoutConstraintAxisVertical
                                          spacing:14.0];
    content.alignment = UIStackViewAlignmentFill;

    MoosCardView *card = [[MoosCardView alloc] initWithFrame:CGRectZero];
    MoosAnalyticsPin(content, card, kMoosCardPadding);
    return card;
}

@end

NS_ASSUME_NONNULL_END
