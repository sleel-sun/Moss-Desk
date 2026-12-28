//
//  AppDelegate.m
//  MossDesk
//
//  Window + push plumbing (MOSS PUSH v1, see docs/PUSH_CONTRACT.md §9):
//  - installs itself as UNUserNotificationCenter delegate at launch;
//  - registers APNs through `registerForRemoteNotifications` once Web calls
//    `pushStart` and notification authorization is granted (WebViewController);
//  - turns the device token into hex and hands it to WebViewController via
//    NSNotificationCenter;
//  - always presents notifications while the app is in the foreground;
//  - opens the tapped conversation (`conversationId` in userInfo), stashing it
//    in NSUserDefaults when the page is not ready (cold start / still loading).
//

#import "AppDelegate.h"
#import "WebViewController.h"
#import "MoosCommon.h"

@implementation AppDelegate

- (BOOL)application:(UIApplication *)application didFinishLaunchingWithOptions:(NSDictionary *)launchOptions {
    (void)application;

    // Must be set before any notification can be delivered (cold start from a
    // notification tap included), so install the delegate before the window.
    [UNUserNotificationCenter currentNotificationCenter].delegate = self;

    // Cold start by tapping a remote notification: stash the conversation id.
    // WebViewController delivers it after the page finishes loading (and
    // `didReceiveNotificationResponse` covers the same tap, deduplicated by the
    // single pending key).
    NSDictionary *remotePayload = launchOptions[UIApplicationLaunchOptionsRemoteNotificationKey];
    NSString *launchConversationId = MoosConversationIdFromPayload(remotePayload);
    if (launchConversationId.length > 0) {
        [[NSUserDefaults standardUserDefaults] setObject:launchConversationId
                                                  forKey:MOOS_PUSH_PENDING_CONVERSATION_KEY];
        [[NSUserDefaults standardUserDefaults] synchronize];
    }

    // The app deliberately ships without a LaunchScreen storyboard; paint the
    // window in the workbench paper colour so the first frame matches the UI.
    UIWindow *window = [[UIWindow alloc] initWithFrame:UIScreen.mainScreen.bounds];
    window.backgroundColor = MoosColor(kMoosPaper);
    WebViewController *root = [[WebViewController alloc] init];
    window.rootViewController = root;
    self.window = window;
    [window makeKeyAndVisible];
    return YES;
}

- (void)applicationDidReceiveMemoryWarning:(UIApplication *)application {
    (void)application;
    [[NSURLCache sharedURLCache] removeAllCachedResponses];
}

#pragma mark - Remote notification registration

- (void)application:(UIApplication *)application
    didRegisterForRemoteNotificationsWithDeviceToken:(NSData *)deviceToken {
    (void)application;
    if (deviceToken.length == 0) {
        return;
    }
    const unsigned char *bytes = (const unsigned char *)deviceToken.bytes;
    NSMutableString *hex = [NSMutableString stringWithCapacity:deviceToken.length * 2];
    for (NSUInteger i = 0; i < deviceToken.length; i++) {
        [hex appendFormat:@"%02x", bytes[i]];
    }
    NSString *token = [hex copy];
    void (^deliver)(void) = ^{
        [[NSNotificationCenter defaultCenter] postNotificationName:MOOS_PUSH_DEVICE_TOKEN_NOTIFICATION
                                                            object:nil
                                                          userInfo:@{@"token": token}];
    };
    if ([NSThread isMainThread]) {
        deliver();
    } else {
        dispatch_async(dispatch_get_main_queue(), deliver);
    }
}

- (void)application:(UIApplication *)application
    didFailToRegisterForRemoteNotificationsWithError:(NSError *)error {
    (void)application;
    NSString *message = error.localizedDescription.length > 0 ? error.localizedDescription : @"无法注册远程通知";
    void (^deliver)(void) = ^{
        [[NSNotificationCenter defaultCenter] postNotificationName:MOOS_PUSH_REGISTRATION_FAILED_NOTIFICATION
                                                            object:nil
                                                          userInfo:@{@"error": message}];
    };
    if ([NSThread isMainThread]) {
        deliver();
    } else {
        dispatch_async(dispatch_get_main_queue(), deliver);
    }
}

#pragma mark - UNUserNotificationCenterDelegate

- (void)userNotificationCenter:(UNUserNotificationCenter *)center
       willPresentNotification:(UNNotification *)notification
         withCompletionHandler:(void (^)(UNNotificationPresentationOptions options))completionHandler {
    (void)center;
    (void)notification;
    // Always show APNs notifications while the app is in the foreground. The
    // Web bridge only posts a local fallback when `apnsReady === false`, so a
    // properly signed build never gets duplicate banners.
    completionHandler(UNNotificationPresentationOptionBanner |
                      UNNotificationPresentationOptionList |
                      UNNotificationPresentationOptionSound);
}

- (void)userNotificationCenter:(UNUserNotificationCenter *)center
didReceiveNotificationResponse:(UNNotificationResponse *)response
         withCompletionHandler:(void (^)(void))completionHandler {
    (void)center;
    NSDictionary *userInfo = response.notification.request.content.userInfo;
    NSString *conversationId = MoosConversationIdFromPayload(userInfo);
    void (^deliver)(void) = ^{
        if (conversationId.length > 0) {
            WebViewController *controller = [self rootWebViewController];
            if (controller != nil) {
                // Stores the id as pending itself when the page is not ready.
                [controller openConversation:conversationId];
            } else {
                [[NSUserDefaults standardUserDefaults] setObject:conversationId
                                                          forKey:MOOS_PUSH_PENDING_CONVERSATION_KEY];
                [[NSUserDefaults standardUserDefaults] synchronize];
            }
        }
        if (completionHandler != nil) {
            completionHandler();
        }
    };
    if ([NSThread isMainThread]) {
        deliver();
    } else {
        dispatch_async(dispatch_get_main_queue(), deliver);
    }
}

#pragma mark - Helpers

- (nullable WebViewController *)rootWebViewController {
    UIViewController *root = self.window.rootViewController;
    if ([root isKindOfClass:[WebViewController class]]) {
        return (WebViewController *)root;
    }
    return nil;
}

@end
