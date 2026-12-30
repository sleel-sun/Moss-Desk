//
//  MoosPushManager.h
//  MoosDesk
//
//  MOSS PUSH v1 + APNs client runtime. Owns the device registration state
//  machine (status -> register -> /api/client/push/stream), the native routing
//  of notification taps to conversations and the user-visible push controls
//  surfaced in Me -> 推送通知.
//

#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

/// Posted (main thread) whenever registration / permission / connection state
/// changes. userInfo is empty — observers re-read the properties below.
extern NSString *const MoosPushStateDidChangeNotification;
/// Posted (main thread) when a notification tap asks the app to open a
/// conversation. userInfo: `MoosPushConversationIdKey` (NSString).
extern NSString *const MoosPushOpenConversationNotification;
/// userInfo key of MoosPushOpenConversationNotification (NSString conversation id).
extern NSString *const MoosPushConversationIdKey;

@interface MoosPushManager : NSObject

+ (instancetype)sharedManager;

/// YES once the device is registered with the server (config + device row).
@property (nonatomic, assign, readonly) BOOL registered;
/// User-facing "接收新消息通知" switch (server-side device.enabled).
@property (nonatomic, assign, readonly) BOOL enabled;
/// iOS notification authorization granted.
@property (nonatomic, assign, readonly) BOOL permissionGranted;
/// Device token received from APNs (independent of login cookie).
@property (nonatomic, assign, readonly) BOOL apnsReady;
/// Server reports APNs is configured for this deployment.
@property (nonatomic, assign, readonly) BOOL apnsConfigured;
/// /api/client/push/stream connected.
@property (nonatomic, assign, readonly) BOOL connected;
/// Stable per-install device key (displayed in the push settings).
@property (nonatomic, copy, readonly) NSString *deviceKey;
/// Human readable device name (e.g. "iPhone").
@property (nonatomic, copy, readonly) NSString *deviceName;
/// Last push error (Chinese, user presentable) or nil.
@property (nonatomic, copy, readonly, nullable) NSString *lastError;
/// Devices registered for the current user/tenant (raw or normalized rows).
@property (nonatomic, copy, readonly) NSArray<NSDictionary *> *devices;
/// One-line status for the Me row ("已开启 · 已连接" / "未开启" ...).
@property (nonatomic, copy, readonly) NSString *statusSummary;

/// Call after login/bootstrap is loaded. No-op when already started for the
/// same user + tenant + server. Safe to call repeatedly.
- (void)start;
/// Logout / session cleared: best-effort unregister disabled devices and drop
/// all local state (config, token, key). Keeps the APNs token.
- (void)stop;
/// App moved to background: pauses the events stream polling.
- (void)pause;
/// App returned to foreground: reconnects and refreshes unread/routing state.
- (void)resume;

/// Re-fetches /api/client/push/status + device list, registers (or unregisters) the
/// device as needed and updates properties. Completion on main thread.
- (void)refreshStatusWithCompletion:(nullable void (^)(NSError * _Nullable error))completion;
/// "接收新消息通知" toggle.
- (void)setEnabled:(BOOL)enabled completion:(nullable void (^)(NSError * _Nullable error))completion;
/// Sends a test notification through the server (POST /api/client/push/test).
- (void)sendTestNotificationWithCompletion:(nullable void (^)(NSError * _Nullable error, NSDictionary * _Nullable delivered))completion;

/// APNs callbacks (forwarded by AppDelegate).
- (void)handleDeviceToken:(NSData *)deviceToken;
- (void)handleRegistrationFailure:(NSError *)error;
/// Handles a notification tap: opens the referenced conversation.
- (void)handleRemoteNotificationUserInfo:(NSDictionary *)userInfo;

/// Routes to a conversation: posts MoosPushOpenConversationNotification when
/// the app is signed in and the store is loaded; otherwise stores the id as a
/// pending route (MOOS_PUSH_PENDING_CONVERSATION_KEY) consumed after login.
- (void)routeToConversationWithId:(NSString *)conversationId;
/// Returns and clears the pending conversation id (cold start / after login).
- (nullable NSString *)takePendingConversationId;

@end

NS_ASSUME_NONNULL_END
