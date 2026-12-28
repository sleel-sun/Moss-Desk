//
//  AppDelegate.h
//  MossDesk
//
//  App entry point. The whole app is a single WebViewController window; no
//  scenes, no storyboards (keeps the build a plain clang invocation on Linux).
//  Also the UNUserNotificationCenter delegate for MOSS PUSH v1 (APNs device
//  token registration, foreground presentation, notification taps).
//

#import <UIKit/UIKit.h>
#import <UserNotifications/UserNotifications.h>

NS_ASSUME_NONNULL_BEGIN

@interface AppDelegate : UIResponder <UIApplicationDelegate, UNUserNotificationCenterDelegate>

@property (nonatomic, strong, nullable) UIWindow *window;

@end

NS_ASSUME_NONNULL_END
