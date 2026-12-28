//
//  AppDelegate.h
//  MossDesk
//
//  App entry point. The whole app is a single WebViewController window; no
//  scenes, no storyboards (keeps the build a plain clang invocation on Linux).
//

#import <UIKit/UIKit.h>

NS_ASSUME_NONNULL_BEGIN

@interface AppDelegate : UIResponder <UIApplicationDelegate>

@property (nonatomic, strong, nullable) UIWindow *window;

@end

NS_ASSUME_NONNULL_END
