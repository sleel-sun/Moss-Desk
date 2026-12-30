//
//  LaunchViewController.h
//  MossDesk
//
//  Launch / auto-login screen: restores the saved session by loading
//  `GET /api/bootstrap`, then hands off to the five-tab workbench. Shows a
//  branded loading state, and on failure a clear error state with 重试 and
//  修改服务器地址.
//

#import <UIKit/UIKit.h>

NS_ASSUME_NONNULL_BEGIN

@interface LaunchViewController : UIViewController

/// Called on the main thread once the bootstrap snapshot is loaded.
@property (nonatomic, copy, nullable) void (^onReady)(void);
/// Called when there is no valid session (401/403) and the login screen
/// should be shown instead.
@property (nonatomic, copy, nullable) void (^onNeedsLogin)(void);

@end

NS_ASSUME_NONNULL_END
