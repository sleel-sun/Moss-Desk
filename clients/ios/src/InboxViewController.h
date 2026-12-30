//
//  InboxViewController.h
//  MossDesk
//
//  Tab 1 root — 「会话」Inbox: native top bar, collapsible search, filter chips
//  (全部 / 我的 / 未读 / 已解决 with counts), multi-site filter, pull-to-refresh
//  and a live card list driven by the store's `/api/events` SSE snapshot.
//

#import <UIKit/UIKit.h>

NS_ASSUME_NONNULL_BEGIN

@interface InboxViewController : UIViewController

/// Tab-root initializer (no arguments). Draws its own MoosTopBar; the owning
/// navigation controller keeps the system navigation bar hidden.
- (instancetype)init;

@end

NS_ASSUME_NONNULL_END
