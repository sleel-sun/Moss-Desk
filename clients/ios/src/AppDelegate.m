//
//  AppDelegate.m
//  MossDesk
//

#import "AppDelegate.h"
#import "WebViewController.h"
#import "MoosCommon.h"

@implementation AppDelegate

- (BOOL)application:(UIApplication *)application didFinishLaunchingWithOptions:(NSDictionary *)launchOptions {
    (void)application;
    (void)launchOptions;

    // The app deliberately ships without a LaunchScreen storyboard; paint the
    // window in the workbench paper colour so the first frame matches the UI.
    UIWindow *window = [[UIWindow alloc] initWithFrame:UIScreen.mainScreen.bounds];
    window.backgroundColor = MoosColor(kMoosPaper);
    window.rootViewController = [[WebViewController alloc] init];
    self.window = window;
    [window makeKeyAndVisible];
    return YES;
}

- (void)applicationDidReceiveMemoryWarning:(UIApplication *)application {
    (void)application;
    [[NSURLCache sharedURLCache] removeAllCachedResponses];
}

@end
