//
//  AnalyticsViewController.h
//  MossDesk
//
//  Tab 4 — 数据洞察 (Analytics). Native replacement for the old web
//  analytics page: KPI cards, a CoreGraphics trend chart, channel/topic
//  breakdowns and team performance, all backed by GET /api/analytics.
//
//  The controller is hosted inside the tab bar's hidden-navigation-bar
//  UINavigationController and draws its own MoosTopBar; it does not touch
//  `navigationItem` and does not nest another navigation controller.
//

#import <UIKit/UIKit.h>

NS_ASSUME_NONNULL_BEGIN

@interface AnalyticsViewController : UIViewController

/// Designated (and only) initializer — no arguments, per the tab bar contract.
- (instancetype)init;

@end

NS_ASSUME_NONNULL_END
