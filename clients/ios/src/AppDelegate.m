//
//  AppDelegate.m
//  MossDesk
//
//  Native app shell (no WebView): owns the window, switches between the
//  launch / auto-login screen, the native login flow and the five-tab
//  workbench, and forwards notifications + APNs callbacks to MoosPushManager.
//

#import "AppDelegate.h"
#import "MoosCommon.h"
#import "MoosTheme.h"
#import "MoosApi.h"
#import "MoosStore.h"
#import "MoosPushManager.h"
#import "LaunchViewController.h"
#import "LoginViewController.h"
#import "MainTabBarController.h"

@interface AppDelegate ()
@property (nonatomic, strong, nullable) MainTabBarController *mainController;
@property (nonatomic, strong, nullable) UINavigationController *loginNavigation;
@end

@implementation AppDelegate

- (BOOL)application:(UIApplication *)application didFinishLaunchingWithOptions:(NSDictionary<UIApplicationLaunchOptionsKey, id> *)launchOptions {
    UNUserNotificationCenter *center = [UNUserNotificationCenter currentNotificationCenter];
    center.delegate = self;

    // Cold start from a push notification: remember the target conversation so
    // it opens as soon as the workbench is ready.
    NSDictionary *launchPayload = launchOptions[UIApplicationLaunchOptionsRemoteNotificationKey];
    if ([launchPayload isKindOfClass:[NSDictionary class]]) {
        NSString *conversationId = MoosConversationIdFromPayload(launchPayload);
        if (conversationId.length > 0) {
            [[NSUserDefaults standardUserDefaults] setObject:conversationId forKey:MOOS_PUSH_PENDING_CONVERSATION_KEY];
        }
    }

    NSNotificationCenter *nc = [NSNotificationCenter defaultCenter];
    [nc addObserver:self selector:@selector(handleAuthExpired:) name:MOOS_AUTH_EXPIRED_NOTIFICATION object:nil];
    [nc addObserver:self selector:@selector(handleOpenConversation:) name:MoosPushOpenConversationNotification object:nil];

    UIWindow *window = [[UIWindow alloc] initWithFrame:UIScreen.mainScreen.bounds];
    window.backgroundColor = MoosColor(kMoosOat);
    self.window = window;

    if ([[MoosApi sharedApi] hasSession]) {
        [self showLaunchAnimated:NO];
    } else {
        [self showLoginAnimated:NO];
    }
    [window makeKeyAndVisible];
    return YES;
}

#pragma mark - Root switching

- (void)setRootViewController:(UIViewController *)controller animated:(BOOL)animated {
    UIViewController *current = self.window.rootViewController;
    if (current.presentedViewController != nil) {
        [current dismissViewControllerAnimated:NO completion:nil];
    }
    if (animated && current != nil && current != controller) {
        [UIView transitionWithView:self.window
                          duration:0.32
                           options:UIViewAnimationOptionTransitionCrossDissolve | UIViewAnimationOptionAllowAnimatedContent
                        animations:^{
            self.window.rootViewController = controller;
        } completion:nil];
    } else {
        self.window.rootViewController = controller;
    }
    [self.window makeKeyAndVisible];
}

- (void)showLaunchAnimated:(BOOL)animated {
    self.mainController = nil;
    self.loginNavigation = nil;
    LaunchViewController *launch = [[LaunchViewController alloc] init];
    __weak typeof(self) weakSelf = self;
    launch.onReady = ^{
        [weakSelf showMainAnimated:YES];
    };
    launch.onNeedsLogin = ^{
        [weakSelf showLoginAnimated:YES];
    };
    [self setRootViewController:launch animated:animated];
}

- (void)showLoginAnimated:(BOOL)animated {
    self.mainController = nil;
    if (self.loginNavigation != nil && self.window.rootViewController == self.loginNavigation) {
        // Already on the login screen (e.g. a second 401 while logging in).
        return;
    }
    LoginViewController *login = [[LoginViewController alloc] init];
    __weak typeof(self) weakSelf = self;
    login.onAuthenticated = ^{
        [weakSelf showMainAnimated:YES];
    };
    UINavigationController *nav = [[UINavigationController alloc] initWithRootViewController:login];
    nav.navigationBarHidden = YES;
    self.loginNavigation = nav;
    [self setRootViewController:nav animated:animated];
}

- (void)showMainAnimated:(BOOL)animated {
    self.loginNavigation = nil;
    MainTabBarController *main = [[MainTabBarController alloc] init];
    self.mainController = main;
    [self setRootViewController:main animated:animated];

    [[MoosStore sharedStore] startRealtime];
    [[MoosPushManager sharedManager] start];

    // Consume a deep link captured while signed out / cold starting.
    NSString *pending = [[MoosPushManager sharedManager] takePendingConversationId];
    if (pending.length > 0) {
        [main openConversationWithId:pending];
    }
}

#pragma mark - Session events

- (void)handleAuthExpired:(NSNotification *)notification {
    // MoosApi already cleared the stored cookie; drop the in-memory snapshot and
    // stop push + realtime before showing the login screen again.
    [[MoosStore sharedStore] reset];
    [[MoosPushManager sharedManager] stop];
    [self showLoginAnimated:YES];
}

- (void)handleOpenConversation:(NSNotification *)notification {
    NSString *conversationId = MoosString(notification.userInfo[MoosPushConversationIdKey]);
    if (conversationId.length == 0) return;
    if (self.mainController == nil || self.window.rootViewController != self.mainController) {
        // Not signed in yet: routeToConversationWithId stashes it as pending.
        [[MoosPushManager sharedManager] routeToConversationWithId:conversationId];
        return;
    }
    [self.mainController openConversationWithId:conversationId];
}

#pragma mark - App lifecycle

- (void)applicationDidEnterBackground:(UIApplication *)application {
    [[MoosStore sharedStore] pauseRealtime];
    [[MoosPushManager sharedManager] pause];
}

- (void)applicationWillEnterForeground:(UIApplication *)application {
    [[MoosStore sharedStore] resumeRealtime];
    [[MoosPushManager sharedManager] resume];
    // A deep link tapped while backgrounded may have been stashed before the
    // workbench finished loading; open it now if we are showing the workbench.
    NSString *pending = [[MoosPushManager sharedManager] takePendingConversationId];
    if (pending.length > 0 && self.mainController != nil && self.window.rootViewController == self.mainController) {
        [self.mainController openConversationWithId:pending];
    }
}

- (void)applicationDidBecomeActive:(UIApplication *)application {
    // Refresh badge-able unread state when returning to the app.
    if (self.mainController != nil) {
        [[MoosStore sharedStore] resumeRealtime];
    }
}

#pragma mark - APNs registration

- (void)application:(UIApplication *)application didRegisterForRemoteNotificationsWithDeviceToken:(NSData *)deviceToken {
    [[MoosPushManager sharedManager] handleDeviceToken:deviceToken];
}

- (void)application:(UIApplication *)application didFailToRegisterForRemoteNotificationsWithError:(NSError *)error {
    [[MoosPushManager sharedManager] handleRegistrationFailure:error];
}

- (void)application:(UIApplication *)application didReceiveRemoteNotification:(NSDictionary *)userInfo fetchCompletionHandler:(void (^)(UIBackgroundFetchResult))completionHandler {
    [[MoosPushManager sharedManager] handleRemoteNotificationUserInfo:userInfo];
    if (completionHandler) completionHandler(UIBackgroundFetchResultNewData);
}

#pragma mark - UNUserNotificationCenterDelegate

- (void)userNotificationCenter:(UNUserNotificationCenter *)center
       willPresentNotification:(UNNotification *)notification
         withCompletionHandler:(void (^)(UNNotificationPresentationOptions))completionHandler {
    // MOSS PUSH foreground notifications are local notifications posted by
    // MoosPushManager; show them as a banner while the app is active too.
    UNNotificationPresentationOptions options = UNNotificationPresentationOptionBanner | UNNotificationPresentationOptionList | UNNotificationPresentationOptionSound;
    if (completionHandler) completionHandler(options);
}

- (void)userNotificationCenter:(UNUserNotificationCenter *)center
didReceiveNotificationResponse:(UNNotificationResponse *)response
         withCompletionHandler:(void (^)(void))completionHandler {
    NSDictionary *userInfo = response.notification.request.content.userInfo;
    if ([userInfo isKindOfClass:[NSDictionary class]] && userInfo.count > 0) {
        [[MoosPushManager sharedManager] handleRemoteNotificationUserInfo:userInfo];
    }
    if (completionHandler) completionHandler();
}

@end
