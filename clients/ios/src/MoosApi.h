//
//  MoosApi.h
//  MossDesk
//
//  Thin, dependency-free HTTP layer around the Moss Desk workbench API.
//
//  • Base URL is the persisted server address (see MoosCurrentServerURL()).
//  • Auth uses the `moss_session` cookie captured from the login response's
//    `Set-Cookie` header and replayed on every request. The app intentionally
//    does not share a cookie jar with any web view — there is no web view.
//  • Any 401 on a request that was sent with a session token posts
//    MOOS_AUTH_EXPIRED_NOTIFICATION on the main thread so the app can return
//    to the login screen. `login`/`bootstrap` callers also receive the error.
//  • Errors are surfaced as NSError in MoosApiErrorDomain with the server's
//    Chinese `error` message in NSLocalizedDescriptionKey, the HTTP status in
//    MoosApiErrorStatusKey and the machine `code` in MoosApiErrorCodeKey.
//

#import <Foundation/Foundation.h>
#import <UIKit/UIKit.h>

NS_ASSUME_NONNULL_BEGIN

extern NSString *const MoosApiErrorDomain;
extern NSString *const MoosApiErrorStatusKey;
extern NSString *const MoosApiErrorCodeKey;

typedef void (^MoosApiCompletion)(id _Nullable json, NSError * _Nullable error);
typedef void (^MoosUploadCompletion)(NSDictionary * _Nullable attachment, NSError * _Nullable error);

@interface MoosApi : NSObject

/// Current server origin (no trailing slash). Setting it persists the value.
@property (nonatomic, copy) NSString *serverURL;
/// Session cookie value for `moss_session` taken from Set-Cookie.
@property (nonatomic, copy, readonly, nullable) NSString *sessionToken;
/// YES when a non-empty session token is stored.
@property (nonatomic, assign, readonly) BOOL hasSession;
/// Maximum request body size accepted by the server's upload endpoint (8 MB).
@property (nonatomic, assign, readonly) NSUInteger maxUploadBytes;

+ (instancetype)sharedApi;

/// Persists the token and returns the normalized value.
- (void)saveSessionToken:(nullable NSString *)token;
/// Clears the persisted session token (does not call the server).
- (void)clearSession;

/// Resolves API paths ("/api/...") and server-relative file URLs
/// ("/api/files/...") against the current server. Absolute http(s) URLs pass
/// through unchanged.
- (nullable NSURL *)absoluteURLForPath:(NSString *)path;

#pragma mark JSON requests

- (void)sendMethod:(NSString *)method
              path:(NSString *)path
              body:(nullable id)body
        completion:(MoosApiCompletion)completion;

- (void)get:(NSString *)path completion:(MoosApiCompletion)completion;
- (void)get:(NSString *)path query:(nullable NSDictionary<NSString *, NSString *> *)query completion:(MoosApiCompletion)completion;
- (void)post:(NSString *)path body:(nullable id)body completion:(MoosApiCompletion)completion;
- (void)patch:(NSString *)path body:(nullable id)body completion:(MoosApiCompletion)completion;
- (void)delete:(NSString *)path completion:(MoosApiCompletion)completion;

/// POST /api/auth/login — on success captures the `moss_session` cookie from
/// the response's Set-Cookie header and persists it, then returns the
/// auth payload ({user, tenant, member, tenants}).
- (void)loginWithEmail:(NSString *)email
              password:(NSString *)password
            completion:(MoosApiCompletion)completion;

/// Extracts `moss_session` from a response's Set-Cookie headers. Exposed for
/// callers that need to inspect a login response directly (e.g. workspace
/// switching on the native login flow).
+ (nullable NSString *)sessionTokenFromResponse:(NSHTTPURLResponse *)response;

/// Value for the `Cookie` request header (`moss_session=<encoded>`).
+ (NSString *)cookieHeaderValueForToken:(NSString *)token;

#pragma mark Bearer requests (push device endpoints)

/// Sends a request authenticated with `Authorization: Bearer <token>` and no
/// cookie. Used by the push device/stream endpoints, whose `deviceToken` is a
/// bearer credential. A 401 clears the stored session and posts
/// MOOS_AUTH_EXPIRED_NOTIFICATION exactly like cookie requests.
- (void)sendMethod:(NSString *)method
              path:(NSString *)path
              body:(nullable id)body
       bearerToken:(NSString *)token
        completion:(MoosApiCompletion)completion;

#pragma mark Uploads (multipart/form-data, field name "file")

/// Uploads raw bytes as field `file`. `completion` receives the `attachment`
/// object ({id,name,mime,size,url,kind}); the caller keeps the id for send.
- (void)uploadData:(NSData *)data
          filename:(NSString *)filename
          mimeType:(NSString *)mimeType
        completion:(MoosUploadCompletion)completion;

/// Compresses a UIImage to JPEG (or PNG for alpha) and uploads it as an image.
- (void)uploadImage:(UIImage *)image completion:(MoosUploadCompletion)completion;

/// Image upload with a caller-chosen compression quality (0…1).
- (void)uploadImage:(UIImage *)image quality:(CGFloat)quality completion:(MoosUploadCompletion)completion;

#pragma mark File download

/// Plain data download for public token URLs (`/api/files/:id?token=…`).
- (NSURLSessionDataTask *)downloadURL:(NSURL *)url
                           completion:(void (^)(NSData * _Nullable data, NSError * _Nullable error))completion;

/// Builds a user-presentable message from any error (network, HTTP, timeout).
+ (NSString *)messageForError:(nullable NSError *)error;

@end

NS_ASSUME_NONNULL_END
