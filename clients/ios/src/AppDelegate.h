//
//  AppDelegate.h
//  MossDesk
//
//  App entry point: single window, no scenes, no storyboards (keeps the build a
//  plain clang invocation on Linux). Owns the root switch between the launch /
//  auto-login screen, the native login flow and the five-tab workbench, and is
//  the UNUserNotificationCenter delegate for MOSS PUSH v1 / APNs.
//

#import <UIKit/UIKit.h>
#import <UserNotifications/UserNotifications.h>

NS_ASSUME_NONNULL_BEGIN

@interface AppDelegate : UIResponder <UIApplicationDelegate, UNUserNotificationCenterDelegate>

@property (nonatomic, strong, nullable) UIWindow *window;

@end

NS_ASSUME_NONNULL_END
