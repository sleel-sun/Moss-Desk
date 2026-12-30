//
//  MainTabBarController.h
//  MossDesk
//
//  Five-tab native workbench shell: 会话 / 联系人 / 知识库 / 数据洞察 / 我的.
//  Each tab owns a hidden-bar UINavigationController so its root draws the
//  warm-paper MoosTopBar and can push detail screens natively.
//

#import <UIKit/UIKit.h>

NS_ASSUME_NONNULL_BEGIN

@interface MainTabBarController : UITabBarController

/// Brings the 会话 tab to the front and pushes the conversation detail for
/// `conversationId` (used for MOSS PUSH tap / cold-start deep links).
- (void)openConversationWithId:(NSString *)conversationId;

/// Refreshes the coral unread badge on the 会话 tab from MoosStore.
- (void)refreshUnreadBadge;

@end

NS_ASSUME_NONNULL_END
