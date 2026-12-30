//
//  MoosPushManager.m
//  MoosDesk
//
//  MOSS PUSH v1 native runtime (docs/PUSH_CONTRACT.md).
//
//  Flow: GET /api/client/push/status -> find our deviceKey ->
//    enabled == NO  : stay idle (PATCH /api/client/push/devices/:deviceKey {enabled:false})
//    enabled == YES : ensure a device bearer token (POST /api/client/push/devices
//                     rotates it; stored in MOOS_PUSH_CONFIG_KEY) -> upload the
//                     APNs token (POST /api/client/push/apns-token) -> consume
//                     GET /api/client/push/stream?since=<lastSeq> (SSE, Bearer).
//  Events (`kind` message.new / conversation.new / test) are presented as local
//  notifications while the app is running; APNs handles the app being
//  suspended. Tapping a notification routes to the conversation.
//
//  All state is touched on the main thread only.
//

#import "MoosPushManager.h"
#import "MoosApi.h"
#import "MoosCommon.h"
#import "MoosSSE.h"
#import "MoosStore.h"

#import <UIKit/UIKit.h>
#import <UserNotifications/UserNotifications.h>

NSString *const MoosPushStateDidChangeNotification = @"MoosPushStateDidChangeNotification";
NSString *const MoosPushOpenConversationNotification = @"MoosPushOpenConversationNotification";
NSString *const MoosPushConversationIdKey = @"conversationId";

/// Sequence numbers arrive as NSNumber or NSString; normalize to a trimmed string.
static NSString *MoosSeqString(id _Nullable value) {
    if ([value isKindOfClass:[NSNumber class]]) return [(NSNumber *)value stringValue];
    if ([value isKindOfClass:[NSString class]]) {
        return [(NSString *)value stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
    }
    return @"";
}

static NSString *MoosCurrentTenantId(void) {
    return MoosString([MoosStore sharedStore].tenant[@"id"]);
}

static NSString *MoosCurrentUserId(void) {
    return MoosString([MoosStore sharedStore].user[@"id"]);
}

static NSString *MoosPushGenerateDeviceKey(void) {
    NSString *uuid = [[[NSUUID UUID] UUIDString] stringByReplacingOccurrencesOfString:@"-" withString:@""];
    uuid = uuid.lowercaseString;
    // Device keys must match ^[A-Za-z0-9._-]{8,80}$ — 24 hex characters.
    return uuid.length >= 24 ? [uuid substringToIndex:24] : uuid;
}

static NSError *MoosPushError(NSString *message) {
    return [NSError errorWithDomain:MoosApiErrorDomain
                               code:-1
                           userInfo:@{NSLocalizedDescriptionKey: message ?: @"推送操作失败"}];
}

@interface MoosPushManager () {
    NSMutableArray<void (^)(NSError * _Nullable)> *_pendingStatusCompletions;
    NSMutableArray<void (^)(NSError * _Nullable)> *_pendingRegisterCompletions;
}

// Public (readonly in the header) state, written only here.
@property (nonatomic, assign, readwrite) BOOL registered;
@property (nonatomic, assign, readwrite) BOOL enabled;
@property (nonatomic, assign, readwrite) BOOL permissionGranted;
@property (nonatomic, assign, readwrite) BOOL apnsReady;
@property (nonatomic, assign, readwrite) BOOL apnsConfigured;
@property (nonatomic, assign, readwrite) BOOL connected;
@property (nonatomic, copy, readwrite) NSString *deviceKey;
@property (nonatomic, copy, readwrite) NSString *deviceName;
@property (nonatomic, copy, readwrite, nullable) NSString *lastError;
@property (nonatomic, copy, readwrite) NSArray<NSDictionary *> *devices;

// Device bearer token registration (persisted under MOOS_PUSH_CONFIG_KEY).
@property (nonatomic, copy) NSString *deviceToken;
@property (nonatomic, copy) NSString *deviceId;
@property (nonatomic, copy) NSString *tokenTenantId;
@property (nonatomic, copy) NSString *tokenUserId;
@property (nonatomic, copy) NSString *tokenDeviceKey;
@property (nonatomic, copy) NSString *tokenServer;
@property (nonatomic, copy) NSString *lastSeq;
@property (nonatomic, copy) NSString *apnsToken;
@property (nonatomic, copy) NSString *apnsUploadedToken;
@property (nonatomic, copy) NSString *lastStreamError;

// Runtime state.
@property (nonatomic, assign) BOOL started;
@property (nonatomic, assign) BOOL paused;
@property (nonatomic, assign) BOOL forceDisabled;
@property (nonatomic, assign) BOOL refreshing;
@property (nonatomic, assign) BOOL registering;
@property (nonatomic, assign) BOOL uploadingApnsToken;
@property (nonatomic, copy, nullable) void (^pendingApnsUploadCompletion)(void);
@property (nonatomic, assign) NSInteger authRetryCount;
@property (nonatomic, copy) NSString *startedTenantId;
@property (nonatomic, copy) NSString *startedUserId;
@property (nonatomic, copy) NSString *startedServer;
@property (nonatomic, strong, nullable) MoosSSE *stream;

@end

@implementation MoosPushManager

+ (instancetype)sharedManager {
    static MoosPushManager *manager = nil;
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{
        manager = [[MoosPushManager alloc] init];
    });
    return manager;
}

- (instancetype)init {
    self = [super init];
    if (self) {
        _pendingStatusCompletions = [NSMutableArray array];
        _pendingRegisterCompletions = [NSMutableArray array];
        _devices = @[];
        _deviceKey = @"";
        _deviceToken = @"";
        _deviceId = @"";
        _tokenTenantId = @"";
        _tokenUserId = @"";
        _tokenDeviceKey = @"";
        _tokenServer = @"";
        _lastSeq = @"";
        _apnsToken = @"";
        _apnsUploadedToken = @"";
        _lastStreamError = @"";
        _startedTenantId = @"";
        _startedUserId = @"";
        _startedServer = @"";
        _deviceName = [self resolveDeviceName];
        [self loadConfig];
        if (self.deviceKey.length < 8) {
            self.deviceKey = MoosPushGenerateDeviceKey();
            [self persistConfig];
        }
        self.apnsReady = self.apnsToken.length > 0;
        [[NSNotificationCenter defaultCenter] addObserver:self
                                                 selector:@selector(handleStoreChanged:)
                                                     name:MOOS_STORE_CHANGED_NOTIFICATION
                                                   object:nil];
        [[NSNotificationCenter defaultCenter] addObserver:self
                                                 selector:@selector(handleAuthExpired:)
                                                     name:MOOS_AUTH_EXPIRED_NOTIFICATION
                                                   object:nil];
        [self refreshPermissionState];
    }
    return self;
}

- (void)dealloc {
    [[NSNotificationCenter defaultCenter] removeObserver:self];
}

- (NSString *)resolveDeviceName {
    NSString *name = UIDevice.currentDevice.name;
    name = MoosTrimmed(name);
    if (name.length == 0) name = @"iPhone";
    if (name.length > 60) name = [name substringToIndex:60];
    return name;
}

#pragma mark - Persistence

- (void)loadConfig {
    NSUserDefaults *defaults = [NSUserDefaults standardUserDefaults];
    NSDictionary *config = nil;
    id stored = [defaults objectForKey:MOOS_PUSH_CONFIG_KEY];
    if ([stored isKindOfClass:[NSString class]] && [(NSString *)stored length] > 0) {
        NSData *data = [(NSString *)stored dataUsingEncoding:NSUTF8StringEncoding];
        id parsed = data ? [NSJSONSerialization JSONObjectWithData:data options:0 error:NULL] : nil;
        if ([parsed isKindOfClass:[NSDictionary class]]) config = (NSDictionary *)parsed;
    } else if ([stored isKindOfClass:[NSData class]]) {
        id parsed = [NSJSONSerialization JSONObjectWithData:(NSData *)stored options:0 error:NULL];
        if ([parsed isKindOfClass:[NSDictionary class]]) config = (NSDictionary *)parsed;
    }
    if (config == nil) return;
    NSString *key = MoosString(config[@"deviceKey"]);
    if (key.length >= 8) self.deviceKey = key;
    self.apnsToken = MoosString(config[@"apnsToken"]).lowercaseString;
    self.apnsUploadedToken = MoosString(config[@"apnsUploaded"]).lowercaseString;
    NSString *token = MoosString(config[@"token"]);
    NSString *tenantId = MoosString(config[@"tenantId"]);
    NSString *userId = MoosString(config[@"userId"]);
    NSString *server = MoosString(config[@"serverUrl"]);
    if (token.length > 0 && tenantId.length > 0 && userId.length > 0) {
        self.deviceToken = token;
        self.deviceId = MoosString(config[@"deviceId"]);
        self.tokenTenantId = tenantId;
        self.tokenUserId = userId;
        self.tokenDeviceKey = key.length > 0 ? key : self.deviceKey;
        self.tokenServer = server;
        self.lastSeq = MoosSeqString(config[@"latestSeq"]);
    }
}

- (void)persistConfig {
    NSDictionary *config = @{
        @"deviceKey": self.deviceKey ?: @"",
        @"token": self.deviceToken ?: @"",
        @"deviceId": self.deviceId ?: @"",
        @"tenantId": self.tokenTenantId ?: @"",
        @"userId": self.tokenUserId ?: @"",
        @"serverUrl": self.tokenServer ?: @"",
        @"latestSeq": self.lastSeq ?: @"",
        @"apnsToken": self.apnsToken ?: @"",
        @"apnsUploaded": self.apnsUploadedToken ?: @"",
    };
    NSData *data = [NSJSONSerialization dataWithJSONObject:config options:0 error:NULL];
    if (data == nil) return;
    NSString *json = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
    if (json == nil) return;
    [[NSUserDefaults standardUserDefaults] setObject:json forKey:MOOS_PUSH_CONFIG_KEY];
    [[NSUserDefaults standardUserDefaults] synchronize];
}

- (void)notifyStateChanged {
    [[NSNotificationCenter defaultCenter] postNotificationName:MoosPushStateDidChangeNotification object:nil];
}

#pragma mark - Lifecycle

- (void)handleStoreChanged:(NSNotification *)note {
    if (!self.started) return;
    NSString *tenantId = MoosCurrentTenantId();
    NSString *userId = MoosCurrentUserId();
    if (tenantId.length == 0 || userId.length == 0) {
        // Store was reset (logout) — stop the stream and drop the registration.
        [self stop];
        return;
    }
    NSString *server = MoosCurrentServerURL();
    if ([tenantId isEqualToString:self.startedTenantId] &&
        [userId isEqualToString:self.startedUserId] &&
        [server isEqualToString:self.startedServer]) {
        return;
    }
    // Workspace / account / server changed while running: drop the old device
    // token (revoke it server-side) and start over for the new identity.
    [self stopStream];
    self.connected = NO;
    [self prepareForIdentityWithTenant:tenantId user:userId server:server];
    self.startedTenantId = tenantId;
    self.startedUserId = userId;
    self.startedServer = server;
    self.enabled = YES;
    self.forceDisabled = NO;
    self.lastError = nil;
    self.authRetryCount = 0;
    self.registered = self.deviceToken.length > 0;
    [self notifyStateChanged];
    [self refreshStatusWithCompletion:nil];
}

- (void)handleAuthExpired:(NSNotification *)note {
    if (self.started || self.deviceToken.length > 0) {
        [self stop];
    }
}

/// Revokes the previous device token (best effort) when the identity does not
/// match the stored registration, then clears the token-bound fields.
- (void)prepareForIdentityWithTenant:(NSString *)tenantId user:(NSString *)userId server:(NSString *)server {
    BOOL matches = self.deviceToken.length > 0 &&
                   [self.tokenTenantId isEqualToString:tenantId] &&
                   [self.tokenUserId isEqualToString:userId] &&
                   [self.tokenServer isEqualToString:server] &&
                   [self.tokenDeviceKey isEqualToString:self.deviceKey];
    if (matches) return;
    NSString *oldToken = self.deviceToken;
    if (oldToken.length > 0) {
        [[MoosApi sharedApi] sendMethod:@"POST" path:@"/api/client/push/unregister" body:@{} bearerToken:oldToken completion:^(id _Nullable json, NSError * _Nullable error) {
            // Best effort: the local token is dropped regardless.
        }];
    }
    self.deviceToken = @"";
    self.deviceId = @"";
    self.tokenTenantId = @"";
    self.tokenUserId = @"";
    self.tokenDeviceKey = @"";
    self.tokenServer = @"";
    self.lastSeq = @"";
    self.apnsUploadedToken = @"";
    self.lastStreamError = @"";
    [self persistConfig];
}

- (void)start {
    if (![[MoosApi sharedApi] hasSession]) return;
    NSString *tenantId = MoosCurrentTenantId();
    NSString *userId = MoosCurrentUserId();
    if (tenantId.length == 0 || userId.length == 0) return;
    NSString *server = MoosCurrentServerURL();
    BOOL sameIdentity = self.started &&
                        [tenantId isEqualToString:self.startedTenantId] &&
                        [userId isEqualToString:self.startedUserId] &&
                        [server isEqualToString:self.startedServer];
    if (sameIdentity) {
        self.paused = NO;
        [self refreshStatusWithCompletion:nil];
        return;
    }
    [self stopStream];
    self.connected = NO;
    [self prepareForIdentityWithTenant:tenantId user:userId server:server];
    self.started = YES;
    self.startedTenantId = tenantId;
    self.startedUserId = userId;
    self.startedServer = server;
    self.paused = NO;
    self.forceDisabled = NO;
    self.enabled = YES;
    self.lastError = nil;
    self.lastStreamError = @"";
    self.authRetryCount = 0;
    self.registered = self.deviceToken.length > 0;
    [self notifyStateChanged];
    [self requestNotificationAuthorization];
    [self refreshStatusWithCompletion:nil];
}

- (void)stop {
    [self stopStream];
    NSString *oldToken = self.deviceToken;
    if (oldToken.length > 0) {
        [[MoosApi sharedApi] sendMethod:@"POST" path:@"/api/client/push/unregister" body:@{} bearerToken:oldToken completion:^(id _Nullable json, NSError * _Nullable error) {
            // Best effort: local state is cleared either way.
        }];
    }
    self.started = NO;
    self.paused = NO;
    self.forceDisabled = NO;
    self.connected = NO;
    self.registered = NO;
    self.enabled = NO;
    self.deviceToken = @"";
    self.deviceId = @"";
    self.tokenTenantId = @"";
    self.tokenUserId = @"";
    self.tokenDeviceKey = @"";
    self.tokenServer = @"";
    self.lastSeq = @"";
    self.lastError = nil;
    self.lastStreamError = @"";
    self.apnsUploadedToken = @"";
    self.authRetryCount = 0;
    self.startedTenantId = @"";
    self.startedUserId = @"";
    self.startedServer = @"";
    self.devices = @[];
    [self persistConfig];
    [self notifyStateChanged];
    [self finishStatusWithError:nil];
    [self finishRegisterWithError:nil];
}

- (void)pause {
    if (!self.started) return;
    self.paused = YES;
    [self stopStream];
    if (self.connected) {
        self.connected = NO;
        [self notifyStateChanged];
    }
}

- (void)resume {
    if (!self.started) return;
    self.paused = NO;
    self.authRetryCount = 0;
    if (self.enabled && self.deviceToken.length > 0) {
        [self startStreamIfNeeded];
    }
    [self refreshStatusWithCompletion:nil];
}

#pragma mark - Status / registration

- (void)finishStatusWithError:(nullable NSError *)error {
    NSArray<void (^)(NSError * _Nullable)> *blocks = [_pendingStatusCompletions copy];
    [_pendingStatusCompletions removeAllObjects];
    for (void (^block)(NSError * _Nullable) in blocks) {
        block(error);
    }
}

- (void)finishRegisterWithError:(nullable NSError *)error {
    NSArray<void (^)(NSError * _Nullable)> *blocks = [_pendingRegisterCompletions copy];
    [_pendingRegisterCompletions removeAllObjects];
    for (void (^block)(NSError * _Nullable) in blocks) {
        block(error);
    }
}

- (void)refreshStatusWithCompletion:(nullable void (^)(NSError * _Nullable error))completion {
    if (completion) [_pendingStatusCompletions addObject:[completion copy]];
    if (self.refreshing) return;
    self.refreshing = YES;
    __weak typeof(self) weakSelf = self;
    [[MoosApi sharedApi] get:@"/api/client/push/status" completion:^(id _Nullable json, NSError * _Nullable error) {
        MoosPushManager *strong = weakSelf;
        if (strong == nil) return;
        strong.refreshing = NO;
        if (error != nil) {
            if (strong.started) strong.lastError = [MoosApi messageForError:error];
            [strong notifyStateChanged];
            [strong finishStatusWithError:error];
            return;
        }
        [strong applyStatusPayload:MoosDict(json)];
    }];
}

- (void)applyStatusPayload:(NSDictionary *)payload {
    self.apnsConfigured = MoosBool(payload[@"apnsConfigured"]);
    self.devices = MoosArray(payload[@"devices"]);
    NSString *latestSeq = MoosSeqString(payload[@"latestSeq"]);
    if (!self.started) {
        [self notifyStateChanged];
        [self finishStatusWithError:nil];
        return;
    }
    NSDictionary *mine = nil;
    for (id item in self.devices) {
        if (![item isKindOfClass:[NSDictionary class]]) continue;
        NSDictionary *device = (NSDictionary *)item;
        if ([MoosString(device[@"deviceKey"]) isEqualToString:self.deviceKey]) {
            mine = device;
            break;
        }
    }
    if (mine != nil) {
        self.registered = YES;
        self.enabled = !self.forceDisabled && MoosBool(mine[@"enabled"]);
        NSString *deviceId = MoosString(mine[@"id"]);
        if (deviceId.length > 0) self.deviceId = deviceId;
    } else {
        self.registered = NO;
        self.enabled = !self.forceDisabled;
    }
    if (!self.enabled) {
        [self stopStream];
        self.connected = NO;
        [self notifyStateChanged];
        [self finishStatusWithError:nil];
        return;
    }
    BOOL tokenValid = self.deviceToken.length > 0 &&
                      [self.tokenTenantId isEqualToString:self.startedTenantId] &&
                      [self.tokenUserId isEqualToString:self.startedUserId] &&
                      [self.tokenDeviceKey isEqualToString:self.deviceKey] &&
                      [self.tokenServer isEqualToString:self.startedServer];
    if (!tokenValid) {
        [self registerDeviceWithLatestSeq:latestSeq completion:^(NSError * _Nullable registerError) {
            if (registerError != nil) {
                [self notifyStateChanged];
                [self finishStatusWithError:registerError];
                return;
            }
            [self uploadApnsTokenWithCompletion:^{
                [self startStreamIfNeeded];
                [self notifyStateChanged];
                [self finishStatusWithError:nil];
            }];
        }];
        return;
    }
    if (self.lastSeq.length == 0 && latestSeq.length > 0) {
        self.lastSeq = latestSeq;
        [self persistConfig];
    }
    [self uploadApnsTokenWithCompletion:^{
        [self startStreamIfNeeded];
        [self notifyStateChanged];
        [self finishStatusWithError:nil];
    }];
}

- (void)registerDeviceWithLatestSeq:(nullable NSString *)latestSeq completion:(nullable void (^)(NSError * _Nullable error))completion {
    if (completion) [_pendingRegisterCompletions addObject:[completion copy]];
    if (self.registering) return;
    self.registering = YES;
    NSString *tenantId = MoosCurrentTenantId();
    NSString *userId = MoosCurrentUserId();
    NSString *server = MoosCurrentServerURL();
    NSDictionary *body = @{
        @"platform": @"ios",
        @"deviceKey": self.deviceKey ?: @"",
        @"deviceName": self.deviceName ?: @"iPhone",
        @"appVersion": MOOS_APP_VERSION,
    };
    __weak typeof(self) weakSelf = self;
    [[MoosApi sharedApi] post:@"/api/client/push/devices" body:body completion:^(id _Nullable json, NSError * _Nullable error) {
        MoosPushManager *strong = weakSelf;
        if (strong == nil) return;
        strong.registering = NO;
        if (error != nil) {
            strong.lastError = [MoosApi messageForError:error];
            strong.registered = NO;
            [strong finishRegisterWithError:error];
            return;
        }
        NSDictionary *payload = MoosDict(json);
        NSString *token = MoosString(payload[@"token"]);
        if (token.length == 0) {
            strong.lastError = @"推送设备注册失败，请稍后重试";
            [strong finishRegisterWithError:MoosPushError(strong.lastError)];
            return;
        }
        NSDictionary *device = MoosDict(payload[@"device"]);
        strong.deviceToken = token;
        strong.deviceId = MoosString(device[@"id"]);
        strong.tokenTenantId = tenantId;
        strong.tokenUserId = userId;
        strong.tokenDeviceKey = strong.deviceKey;
        strong.tokenServer = server;
        strong.registered = YES;
        strong.enabled = strong.forceDisabled ? NO : (device.count > 0 ? MoosBool(device[@"enabled"]) : YES);
        if (payload[@"apnsConfigured"] != nil) strong.apnsConfigured = MoosBool(payload[@"apnsConfigured"]);
        NSString *seq = MoosSeqString(payload[@"latestSeq"]);
        if (seq.length > 0) strong.lastSeq = seq;
        else if (latestSeq.length > 0) strong.lastSeq = latestSeq;
        strong.lastError = nil;
        strong.authRetryCount = 0;
        [strong persistConfig];
        [strong notifyStateChanged];
        [strong finishRegisterWithError:nil];
    }];
}

- (void)uploadApnsTokenWithCompletion:(nullable void (^)(void))completion {
    NSString *token = self.apnsToken;
    if (token.length < 64 || self.deviceToken.length == 0 || [token isEqualToString:self.apnsUploadedToken]) {
        if (completion) completion();
        return;
    }
    if (self.uploadingApnsToken) {
        if (completion) self.pendingApnsUploadCompletion = [completion copy];
        return;
    }
    self.uploadingApnsToken = YES;
    NSString *bearer = self.deviceToken;
    __weak typeof(self) weakSelf = self;
    [[MoosApi sharedApi] sendMethod:@"POST" path:@"/api/client/push/apns-token" body:@{@"token": token} bearerToken:bearer completion:^(id _Nullable json, NSError * _Nullable error) {
        MoosPushManager *strong = weakSelf;
        if (strong == nil) return;
        strong.uploadingApnsToken = NO;
        if (error == nil) {
            strong.apnsUploadedToken = token;
            [strong persistConfig];
            [strong notifyStateChanged];
        } else {
            NSInteger status = [error.userInfo[MoosApiErrorStatusKey] integerValue];
            if (status != 401) strong.lastError = [MoosApi messageForError:error];
        }
        void (^pending)(void) = strong.pendingApnsUploadCompletion;
        strong.pendingApnsUploadCompletion = nil;
        if (completion) completion();
        if (pending) pending();
    }];
}

#pragma mark - Push stream

- (void)startStreamIfNeeded {
    if (!self.started || self.paused || !self.enabled || self.deviceToken.length == 0) return;
    if (self.stream.running) return;
    __weak typeof(self) weakSelf = self;
    MoosSSE *stream = [[MoosSSE alloc] initWithPath:@"/api/client/push/stream"
                                   headersProvider:^NSDictionary<NSString *, NSString *> * _Nullable {
        MoosPushManager *strong = weakSelf;
        if (strong == nil) return @{};
        NSString *token = strong.deviceToken;
        if (token.length == 0) return @{};
        return @{@"Authorization": [@"Bearer " stringByAppendingString:token]};
    }
                                     queryProvider:^NSDictionary<NSString *, NSString *> * _Nullable {
        MoosPushManager *strong = weakSelf;
        if (strong == nil) return @{};
        NSString *since = strong.lastSeq;
        return @{@"since": since.length > 0 ? since : @"0"};
    }];
    stream.initialRetryDelay = 1.0;
    stream.maxRetryDelay = 30.0;
    stream.onOpen = ^{
        MoosPushManager *strong = weakSelf;
        if (strong == nil) return;
        strong.connected = YES;
        strong.lastStreamError = @"";
        strong.authRetryCount = 0;
        if (strong.lastError.length > 0) strong.lastError = nil;
        [strong notifyStateChanged];
    };
    stream.onError = ^(NSError *error, BOOL willRetry) {
        MoosPushManager *strong = weakSelf;
        if (strong == nil) return;
        BOOL wasConnected = strong.connected;
        strong.connected = NO;
        NSInteger status = [error.userInfo[MoosSSEErrorStatusKey] integerValue];
        if (!willRetry) {
            if (status == 401) {
                // The device token was rotated or revoked server-side: fetch a
                // fresh one once and reconnect.
                if (strong.authRetryCount < 1) {
                    strong.authRetryCount += 1;
                    strong.deviceToken = @"";
                    strong.tokenTenantId = @"";
                    strong.tokenUserId = @"";
                    strong.tokenDeviceKey = @"";
                    strong.tokenServer = @"";
                    strong.lastStreamError = @"推送凭证已失效，正在重新注册";
                    [strong persistConfig];
                    strong.stream = nil;
                    [strong refreshStatusWithCompletion:nil];
                } else {
                    strong.lastError = @"推送凭证无效，请重新开启通知";
                }
            } else if (status == 403) {
                strong.enabled = NO;
                strong.lastError = @"消息推送已在服务端停用";
            } else if (status == 404) {
                strong.lastError = @"服务端不支持消息推送";
            } else {
                strong.lastError = [MoosApi messageForError:error];
            }
        } else if (wasConnected || strong.lastStreamError.length == 0) {
            strong.lastStreamError = @"连接中断，正在重连…";
        }
        [strong notifyStateChanged];
    };
    stream.onEvent = ^(NSString *event, NSString *data, NSString * _Nullable lastEventId) {
        MoosPushManager *strong = weakSelf;
        if (strong == nil) return;
        [strong handleStreamEvent:event data:data lastEventId:lastEventId];
    };
    self.stream = stream;
    [stream start];
}

- (void)stopStream {
    MoosSSE *stream = self.stream;
    self.stream = nil;
    if (stream != nil) {
        stream.onEvent = nil;
        stream.onOpen = nil;
        stream.onError = nil;
        [stream stop];
    }
}

- (void)handleStreamEvent:(NSString *)event data:(NSString *)data lastEventId:(nullable NSString *)lastEventId {
    if (data.length == 0) return;
    NSData *raw = [data dataUsingEncoding:NSUTF8StringEncoding];
    id parsed = raw ? [NSJSONSerialization JSONObjectWithData:raw options:0 error:NULL] : nil;
    if (![parsed isKindOfClass:[NSDictionary class]]) return;
    NSDictionary *payload = (NSDictionary *)parsed;
    NSString *seq = MoosSeqString(payload[@"seq"]);
    if (seq.length == 0) seq = MoosSeqString(lastEventId);
    if (seq.length > 0 && ![seq isEqualToString:self.lastSeq]) {
        self.lastSeq = seq;
        [self persistConfig];
    }
    [self handlePushEvent:payload];
}

- (void)handlePushEvent:(NSDictionary *)event {
    NSString *kind = MoosString(event[@"kind"]);
    NSString *title = MoosStringOr(event[@"title"], @"新消息");
    NSString *body = MoosStringOr(event[@"body"], @"");
    NSString *conversationId = MoosString(event[@"conversationId"]);
    NSString *seq = MoosSeqString(event[@"seq"]);
    if ([kind isEqualToString:@"test"]) {
        [self presentLocalNotificationWithTitle:title body:body conversationId:@"" kind:kind seq:seq];
        return;
    }
    BOOL active = [UIApplication sharedApplication].applicationState == UIApplicationStateActive;
    NSString *viewing = [MoosStore sharedStore].viewingConversationId;
    if (active && conversationId.length > 0 && viewing.length > 0 && [viewing isEqualToString:conversationId]) {
        // The user is already reading this conversation in the foreground.
        return;
    }
    [self presentLocalNotificationWithTitle:title body:body conversationId:conversationId kind:kind seq:seq];
}

- (void)presentLocalNotificationWithTitle:(NSString *)title body:(NSString *)body conversationId:(NSString *)conversationId kind:(NSString *)kind seq:(NSString *)seq {
    if (!self.permissionGranted) return;
    if (title.length == 0 && body.length == 0) return;
    UNMutableNotificationContent *content = [[UNMutableNotificationContent alloc] init];
    content.title = title.length > 0 ? title : @"Moss Desk";
    content.body = body ?: @"";
    content.sound = [UNNotificationSound defaultSound];
    NSMutableDictionary *info = [NSMutableDictionary dictionary];
    if (conversationId.length > 0) info[@"conversationId"] = conversationId;
    if (kind.length > 0) info[@"kind"] = kind;
    if (seq.length > 0) info[@"seq"] = seq;
    info[@"source"] = @"moss-push-local";
    content.userInfo = info;
    content.threadIdentifier = conversationId.length > 0 ? conversationId : @"moss";
    NSString *identifier = [NSString stringWithFormat:@"moss-push-%@", seq.length > 0 ? seq : [[NSUUID UUID] UUIDString]];
    UNNotificationRequest *request = [UNNotificationRequest requestWithIdentifier:identifier content:content trigger:nil];
    [[UNUserNotificationCenter currentNotificationCenter] addNotificationRequest:request withCompletionHandler:^(NSError * _Nullable error) {
        // Delivery errors are not actionable here.
    }];
}

#pragma mark - Permission / APNs

- (void)refreshPermissionState {
    __weak typeof(self) weakSelf = self;
    [[UNUserNotificationCenter currentNotificationCenter] getNotificationSettingsWithCompletionHandler:^(UNNotificationSettings *settings) {
        BOOL granted = NO;
        switch (settings.authorizationStatus) {
            case UNAuthorizationStatusAuthorized:
            case UNAuthorizationStatusProvisional:
            case UNAuthorizationStatusEphemeral:
                granted = YES;
                break;
            default:
                granted = NO;
                break;
        }
        dispatch_async(dispatch_get_main_queue(), ^{
            MoosPushManager *strong = weakSelf;
            if (strong == nil) return;
            if (strong.permissionGranted != granted) {
                strong.permissionGranted = granted;
                [strong notifyStateChanged];
            }
        });
    }];
}

- (void)requestNotificationAuthorization {
    __weak typeof(self) weakSelf = self;
    UNUserNotificationCenter *center = [UNUserNotificationCenter currentNotificationCenter];
    [center getNotificationSettingsWithCompletionHandler:^(UNNotificationSettings *settings) {
        UNAuthorizationStatus status = settings.authorizationStatus;
        if (status == UNAuthorizationStatusNotDetermined) {
            [center requestAuthorizationWithOptions:(UNAuthorizationOptionAlert | UNAuthorizationOptionSound | UNAuthorizationOptionBadge)
                                  completionHandler:^(BOOL granted, NSError * _Nullable error) {
                dispatch_async(dispatch_get_main_queue(), ^{
                    MoosPushManager *strong = weakSelf;
                    if (strong == nil) return;
                    strong.permissionGranted = granted;
                    [strong notifyStateChanged];
                    if (granted) {
                        [[UIApplication sharedApplication] registerForRemoteNotifications];
                    }
                    (void)error;
                });
            }];
        } else {
            BOOL granted = (status == UNAuthorizationStatusAuthorized ||
                            status == UNAuthorizationStatusProvisional ||
                            status == UNAuthorizationStatusEphemeral);
            dispatch_async(dispatch_get_main_queue(), ^{
                MoosPushManager *strong = weakSelf;
                if (strong == nil) return;
                strong.permissionGranted = granted;
                [strong notifyStateChanged];
                if (granted && strong.apnsToken.length == 0) {
                    [[UIApplication sharedApplication] registerForRemoteNotifications];
                }
            });
        }
    }];
}

- (void)handleDeviceToken:(NSData *)deviceToken {
    if (![deviceToken isKindOfClass:[NSData class]] || deviceToken.length == 0) return;
    NSMutableString *hex = [NSMutableString stringWithCapacity:deviceToken.length * 2];
    const unsigned char *bytes = deviceToken.bytes;
    for (NSUInteger i = 0; i < deviceToken.length; i++) {
        [hex appendFormat:@"%02x", bytes[i]];
    }
    NSString *token = [hex copy];
    if (token.length < 64) return;
    self.apnsToken = token;
    self.apnsReady = YES;
    [self persistConfig];
    [self notifyStateChanged];
    if (self.started && self.enabled && self.deviceToken.length > 0) {
        __weak typeof(self) weakSelf = self;
        [self uploadApnsTokenWithCompletion:^{
            MoosPushManager *strong = weakSelf;
            if (strong == nil) return;
            [strong startStreamIfNeeded];
        }];
    }
}

- (void)handleRegistrationFailure:(NSError *)error {
    self.apnsReady = NO;
    if (self.started && self.enabled) {
        self.lastError = @"未取得 APNs 令牌（未签名或未开启推送权限时仅前台提醒）";
    }
    [self notifyStateChanged];
    (void)error;
}

#pragma mark - User actions

- (void)setEnabled:(BOOL)enabled completion:(nullable void (^)(NSError * _Nullable error))completion {
    if (!self.started) [self start];
    if (!self.started) {
        if (completion) completion(MoosPushError(@"请先登录"));
        return;
    }
    if (enabled) {
        self.forceDisabled = NO;
        self.enabled = YES;
        self.lastError = nil;
        [self requestNotificationAuthorization];
        [self stopStream];
        self.connected = NO;
        [self notifyStateChanged];
        __weak typeof(self) weakSelf = self;
        [self registerDeviceWithLatestSeq:nil completion:^(NSError * _Nullable error) {
            MoosPushManager *strong = weakSelf;
            if (strong == nil) return;
            if (error != nil) {
                if (completion) completion(error);
                return;
            }
            [strong uploadApnsTokenWithCompletion:^{
                [strong startStreamIfNeeded];
                [strong notifyStateChanged];
                if (completion) completion(nil);
            }];
        }];
        return;
    }
    self.forceDisabled = YES;
    self.enabled = NO;
    [self stopStream];
    self.connected = NO;
    [self notifyStateChanged];
    __weak typeof(self) weakSelf = self;
    NSString *path = [@"/api/client/push/devices/" stringByAppendingString:self.deviceKey ?: @""];
    [[MoosApi sharedApi] patch:path body:@{@"enabled": @NO} completion:^(id _Nullable json, NSError * _Nullable error) {
        MoosPushManager *strong = weakSelf;
        if (strong == nil) return;
        if (error != nil) {
            NSInteger status = [error.userInfo[MoosApiErrorStatusKey] integerValue];
            if (status != 404) {
                strong.forceDisabled = NO;
                strong.enabled = YES;
                [strong startStreamIfNeeded];
                [strong notifyStateChanged];
                if (completion) completion(error);
                return;
            }
        }
        if (completion) completion(nil);
    }];
}

- (void)sendTestNotificationWithCompletion:(nullable void (^)(NSError * _Nullable error, NSDictionary * _Nullable delivered))completion {
    __weak typeof(self) weakSelf = self;
    [[MoosApi sharedApi] post:@"/api/client/push/test" body:@{} completion:^(id _Nullable json, NSError * _Nullable error) {
        MoosPushManager *strong = weakSelf;
        if (strong == nil) return;
        if (error != nil) {
            if (completion) completion(error, nil);
            return;
        }
        NSDictionary *result = MoosDict(json);
        NSDictionary *event = MoosDict(result[@"event"]);
        if (!strong.connected) {
            // Foreground fallback: the push stream is not delivering events, so
            // present the test notification locally.
            NSString *title = MoosStringOr(event[@"title"], @"Moss Desk 推送测试");
            NSString *body = MoosStringOr(event[@"body"], @"如果你看到这条通知，说明消息推送已打通。");
            [strong presentLocalNotificationWithTitle:title body:body conversationId:@"" kind:@"test" seq:MoosSeqString(event[@"seq"])];
        }
        if (completion) completion(nil, result);
    }];
}

- (NSString *)statusSummary {
    if (!self.started) return @"未登录";
    if (!self.enabled) return @"未开启";
    if (self.connected) {
        if (self.apnsReady && self.apnsConfigured) return @"已开启 · 实时连接中";
        return @"已开启 · 前台提醒模式";
    }
    if (self.lastError.length > 0) return @"已开启 · 连接异常";
    return @"已开启 · 连接中…";
}

#pragma mark - Notification routing

- (void)handleRemoteNotificationUserInfo:(NSDictionary *)userInfo {
    if (![userInfo isKindOfClass:[NSDictionary class]]) return;
    NSString *conversationId = MoosConversationIdFromPayload(userInfo);
    if (conversationId.length == 0) {
        NSString *url = MoosString(userInfo[@"url"]);
        if (url.length > 0) {
            NSURLComponents *components = [NSURLComponents componentsWithString:url];
            for (NSURLQueryItem *item in components.queryItems) {
                if ([item.name isEqualToString:@"c"] && item.value.length > 0) {
                    conversationId = item.value;
                    break;
                }
            }
        }
    }
    if (conversationId.length > 0) {
        [self routeToConversationWithId:conversationId];
    }
}

- (void)routeToConversationWithId:(NSString *)conversationId {
    if (conversationId.length == 0) return;
    MoosStore *store = [MoosStore sharedStore];
    BOOL ready = [[MoosApi sharedApi] hasSession] && store.loaded;
    if (ready) {
        [[NSUserDefaults standardUserDefaults] removeObjectForKey:MOOS_PUSH_PENDING_CONVERSATION_KEY];
        [[NSUserDefaults standardUserDefaults] synchronize];
        [[NSNotificationCenter defaultCenter] postNotificationName:MoosPushOpenConversationNotification
                                                            object:nil
                                                          userInfo:@{MoosPushConversationIdKey: conversationId}];
    } else {
        [[NSUserDefaults standardUserDefaults] setObject:conversationId forKey:MOOS_PUSH_PENDING_CONVERSATION_KEY];
        [[NSUserDefaults standardUserDefaults] synchronize];
    }
}

- (nullable NSString *)takePendingConversationId {
    NSString *conversationId = [[NSUserDefaults standardUserDefaults] stringForKey:MOOS_PUSH_PENDING_CONVERSATION_KEY];
    if (conversationId.length == 0) return nil;
    [[NSUserDefaults standardUserDefaults] removeObjectForKey:MOOS_PUSH_PENDING_CONVERSATION_KEY];
    [[NSUserDefaults standardUserDefaults] synchronize];
    return conversationId;
}

@end
