//
//  MoosApi.m
//  MossDesk
//

#import "MoosApi.h"
#import "MoosCommon.h"

NSString *const MoosApiErrorDomain = @"MoosApiErrorDomain";
NSString *const MoosApiErrorStatusKey = @"MoosApiErrorStatus";
NSString *const MoosApiErrorCodeKey = @"MoosApiErrorCode";

static NSString *MoosPercentEncodeCookie(NSString *token) {
    NSCharacterSet *allowed = [NSCharacterSet characterSetWithCharactersInString:
                               @"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~"];
    return [token stringByAddingPercentEncodingWithAllowedCharacters:allowed] ?: token;
}

static NSError *MoosAPIError(NSInteger status, NSString *message, NSString *code) {
    NSMutableDictionary *info = [NSMutableDictionary dictionary];
    info[NSLocalizedDescriptionKey] = message.length > 0 ? message : @"请求失败";
    if (status > 0) info[MoosApiErrorStatusKey] = @(status);
    if (code.length > 0) info[MoosApiErrorCodeKey] = code;
    return [NSError errorWithDomain:MoosApiErrorDomain code:status > 0 ? status : -1 userInfo:info];
}

@interface MoosApi ()
@property (nonatomic, strong) NSURLSession *session;
@property (nonatomic, copy, readwrite, nullable) NSString *sessionToken;
@end

@implementation MoosApi

+ (instancetype)sharedApi {
    static MoosApi *instance = nil;
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{
        instance = [[MoosApi alloc] init];
    });
    return instance;
}

- (instancetype)init {
    self = [super init];
    if (self) {
        NSURLSessionConfiguration *config = [NSURLSessionConfiguration ephemeralSessionConfiguration];
        config.HTTPShouldSetCookies = NO;
        config.HTTPCookieAcceptPolicy = NSHTTPCookieAcceptPolicyNever;
        config.HTTPCookieStorage = nil;
        config.URLCache = nil;
        config.requestCachePolicy = NSURLRequestReloadIgnoringLocalCacheData;
        config.timeoutIntervalForRequest = 30;
        config.timeoutIntervalForResource = 180;
        config.HTTPMaximumConnectionsPerHost = 6;
        _session = [NSURLSession sessionWithConfiguration:config];
        _sessionToken = [[NSUserDefaults standardUserDefaults] stringForKey:MOOS_SESSION_TOKEN_KEY];
    }
    return self;
}

#pragma mark - Server / session

- (NSString *)serverURL {
    return MoosCurrentServerURL();
}

- (void)setServerURL:(NSString *)serverURL {
    NSString *previous = MoosCurrentServerURL();
    NSString *normalized = MoosSetCurrentServerURL(serverURL);
    if (![previous isEqualToString:normalized]) {
        // A session cookie is scoped to a server; never replay it elsewhere.
        [self clearSession];
    }
}

- (BOOL)hasSession {
    return self.sessionToken.length > 0;
}

- (void)saveSessionToken:(NSString *)token {
    NSString *clean = MoosTrimmed(token);
    self.sessionToken = clean.length > 0 ? clean : nil;
    NSUserDefaults *defaults = [NSUserDefaults standardUserDefaults];
    if (self.sessionToken) {
        [defaults setObject:self.sessionToken forKey:MOOS_SESSION_TOKEN_KEY];
    } else {
        [defaults removeObjectForKey:MOOS_SESSION_TOKEN_KEY];
    }
    [defaults synchronize];
}

- (void)clearSession {
    self.sessionToken = nil;
    NSUserDefaults *defaults = [NSUserDefaults standardUserDefaults];
    [defaults removeObjectForKey:MOOS_SESSION_TOKEN_KEY];
    [defaults synchronize];
}

- (NSUInteger)maxUploadBytes {
    return 8u * 1024u * 1024u;
}

- (NSURL *)absoluteURLForPath:(NSString *)path {
    NSString *text = MoosTrimmed(path);
    if (text.length == 0) return nil;
    NSString *lower = text.lowercaseString;
    if ([lower hasPrefix:@"http://"] || [lower hasPrefix:@"https://"]) {
        return [NSURL URLWithString:text];
    }
    if (![text hasPrefix:@"/"]) text = [@"/" stringByAppendingString:text];
    NSString *base = self.serverURL;
    while ([base hasSuffix:@"/"]) base = [base substringToIndex:base.length - 1];
    return [NSURL URLWithString:[base stringByAppendingString:text]];
}

#pragma mark - JSON requests

- (void)get:(NSString *)path completion:(MoosApiCompletion)completion {
    [self sendMethod:@"GET" path:path body:nil completion:completion];
}

- (void)get:(NSString *)path query:(NSDictionary<NSString *, NSString *> *)query completion:(MoosApiCompletion)completion {
    NSString *fullPath = path;
    if (query.count > 0) {
        NSURLComponents *components = [NSURLComponents componentsWithString:@"http://placeholder"];
        NSMutableArray<NSURLQueryItem *> *items = [NSMutableArray array];
        NSArray<NSString *> *keys = [query.allKeys sortedArrayUsingSelector:@selector(compare:)];
        for (NSString *key in keys) {
            NSString *value = query[key];
            if (value == nil) continue;
            [items addObject:[NSURLQueryItem queryItemWithName:key value:value]];
        }
        components.queryItems = items;
        NSString *queryString = components.percentEncodedQuery ?: @"";
        if (queryString.length > 0) {
            fullPath = [path containsString:@"?"]
                ? [NSString stringWithFormat:@"%@&%@", path, queryString]
                : [NSString stringWithFormat:@"%@?%@", path, queryString];
        }
    }
    [self sendMethod:@"GET" path:fullPath body:nil completion:completion];
}

- (void)post:(NSString *)path body:(id)body completion:(MoosApiCompletion)completion {
    [self sendMethod:@"POST" path:path body:body completion:completion];
}

- (void)patch:(NSString *)path body:(id)body completion:(MoosApiCompletion)completion {
    [self sendMethod:@"PATCH" path:path body:body completion:completion];
}

- (void)delete:(NSString *)path completion:(MoosApiCompletion)completion {
    [self sendMethod:@"DELETE" path:path body:nil completion:completion];
}

- (void)sendMethod:(NSString *)method path:(NSString *)path body:(id)body completion:(MoosApiCompletion)completion {
    [self sendMethod:method path:path body:body captureSession:NO bearerToken:nil completion:completion];
}

- (void)sendMethod:(NSString *)method
              path:(NSString *)path
              body:(id)body
       bearerToken:(NSString *)token
        completion:(MoosApiCompletion)completion {
    [self sendMethod:method path:path body:body captureSession:NO bearerToken:token completion:completion];
}

+ (NSString *)cookieHeaderValueForToken:(NSString *)token {
    return [NSString stringWithFormat:@"%@=%@", @"moss_session", MoosPercentEncodeCookie(token ?: @"")];
}

- (void)loginWithEmail:(NSString *)email
              password:(NSString *)password
            completion:(MoosApiCompletion)completion {
    NSDictionary *body = @{ @"email": MoosTrimmed(email), @"password": password ?: @"" };
    [self sendMethod:@"POST" path:@"/api/auth/login" body:body captureSession:YES bearerToken:nil completion:completion];
}

- (void)sendMethod:(NSString *)method
              path:(NSString *)path
              body:(id)body
    captureSession:(BOOL)captureSession
       bearerToken:(nullable NSString *)bearerToken
        completion:(MoosApiCompletion)completion {
    MoosApiCompletion done = [completion copy];
    NSURL *url = [self absoluteURLForPath:path];
    if (url == nil) {
        dispatch_async(dispatch_get_main_queue(), ^{
            if (done) done(nil, MoosAPIError(0, @"服务器地址无效，请检查服务器设置", nil));
        });
        return;
    }
    NSMutableURLRequest *request = [NSMutableURLRequest requestWithURL:url
                                                           cachePolicy:NSURLRequestReloadIgnoringLocalCacheData
                                                       timeoutInterval:30.0];
    request.HTTPMethod = method.uppercaseString;
    [request setValue:@"application/json" forHTTPHeaderField:@"Accept"];
    [request setValue:@"zh-CN" forHTTPHeaderField:@"Accept-Language"];
    [request setValue:MOOS_USER_AGENT_TOKEN forHTTPHeaderField:@"User-Agent"];
    NSString *token = bearerToken.length > 0 ? bearerToken : self.sessionToken;
    if (bearerToken.length > 0) {
        [request setValue:[NSString stringWithFormat:@"Bearer %@", bearerToken] forHTTPHeaderField:@"Authorization"];
    } else if (token.length > 0) {
        [request setValue:[MoosApi cookieHeaderValueForToken:token] forHTTPHeaderField:@"Cookie"];
    }
    if (body != nil) {
        NSError *jsonError = nil;
        NSData *payload = [NSJSONSerialization dataWithJSONObject:body options:0 error:&jsonError];
        if (payload == nil) {
            dispatch_async(dispatch_get_main_queue(), ^{
                if (done) done(nil, MoosAPIError(0, @"请求数据格式错误", nil));
            });
            return;
        }
        request.HTTPBody = payload;
        [request setValue:@"application/json; charset=utf-8" forHTTPHeaderField:@"Content-Type"];
    }
    NSURLSessionDataTask *task = [self.session dataTaskWithRequest:request
                                                 completionHandler:^(NSData *data, NSURLResponse *response, NSError *error) {
        id json = nil;
        NSError *outError = nil;
        NSString *issuedToken = nil;
        BOOL shouldClearSession = NO;
        NSInteger status = [response isKindOfClass:[NSHTTPURLResponse class]] ? ((NSHTTPURLResponse *)response).statusCode : 0;
        if (error != nil) {
            outError = [self errorForNetworkError:error];
        } else {
            id parsed = nil;
            if (data.length > 0) {
                parsed = [NSJSONSerialization JSONObjectWithData:data options:NSJSONReadingFragmentsAllowed error:NULL];
            }
            if (status >= 200 && status < 300) {
                json = parsed;
                if (captureSession) {
                    NSString *issued = nil;
                    if ([response isKindOfClass:[NSHTTPURLResponse class]]) {
                        issued = [MoosApi sessionTokenFromResponse:(NSHTTPURLResponse *)response];
                    }
                    if (issued.length > 0) {
                        issuedToken = issued;
                    } else {
                        json = nil;
                        outError = MoosAPIError(status, @"登录成功但未取得会话凭证，请检查服务器地址后重试", nil);
                    }
                }
            } else {
                NSString *message = nil;
                NSString *code = nil;
                if ([parsed isKindOfClass:[NSDictionary class]]) {
                    NSDictionary *dict = (NSDictionary *)parsed;
                    message = MoosTrimmed(dict[@"error"]);
                    code = MoosTrimmed(dict[@"code"]);
                }
                BOOL isLogin = [path isEqualToString:@"/api/auth/login"];
                if (status == 401 && !isLogin) {
                    if (token.length > 0) {
                        message = @"登录已过期，请重新登录";
                    }
                    if (bearerToken.length > 0) {
                        // The bearer credential is the session itself; the server
                        // rejected it, so drop the local session as well.
                        shouldClearSession = YES;
                    }
                    [self notifyUnauthorized];
                } else if (status == 401 && token.length > 0 && isLogin) {
                    // Stale cookie sent along with a fresh login attempt; drop it so
                    // the server-issued one can replace it.
                    shouldClearSession = YES;
                }
                if (message.length == 0) {
                    if (status == 0) {
                        message = @"服务器返回异常，请稍后重试";
                    } else {
                        message = [NSString stringWithFormat:@"服务器返回异常（HTTP %ld）", (long)status];
                    }
                }
                outError = MoosAPIError(status, message, code);
            }
        }
        dispatch_async(dispatch_get_main_queue(), ^{
            if (shouldClearSession) {
                [self clearSession];
            }
            if (issuedToken.length > 0) {
                [self saveSessionToken:issuedToken];
            }
            if (done) done(json, outError);
        });
    }];
    [task resume];
}

- (void)notifyUnauthorized {
    dispatch_async(dispatch_get_main_queue(), ^{
        [[NSNotificationCenter defaultCenter] postNotificationName:MOOS_AUTH_EXPIRED_NOTIFICATION object:nil];
    });
}

- (NSError *)errorForNetworkError:(NSError *)error {
    NSString *message = nil;
    if ([error.domain isEqualToString:NSURLErrorDomain]) {
        switch (error.code) {
            case NSURLErrorNotConnectedToInternet:
            case NSURLErrorNetworkConnectionLost:
                message = @"网络未连接，请检查网络后重试";
                break;
            case NSURLErrorTimedOut:
                message = @"请求超时，请检查服务器地址或网络";
                break;
            case NSURLErrorCannotFindHost:
            case NSURLErrorCannotConnectToHost:
            case NSURLErrorDNSLookupFailed:
                message = @"无法连接服务器，请确认服务器地址与网络";
                break;
            case NSURLErrorSecureConnectionFailed:
            case NSURLErrorServerCertificateUntrusted:
            case NSURLErrorServerCertificateHasBadDate:
            case NSURLErrorServerCertificateNotYetValid:
            case NSURLErrorServerCertificateHasUnknownRoot:
                message = @"无法建立安全连接（HTTPS 证书无效）";
                break;
            case NSURLErrorAppTransportSecurityRequiresSecureConnection:
                message = @"当前系统策略要求 HTTPS，请检查服务器地址";
                break;
            case NSURLErrorCancelled:
                message = @"请求已取消";
                break;
            default:
                message = [NSString stringWithFormat:@"网络请求失败（%ld）", (long)error.code];
                break;
        }
    } else {
        message = @"网络请求失败，请稍后重试";
    }
    return [NSError errorWithDomain:MoosApiErrorDomain
                               code:error.code
                           userInfo:@{
                               NSLocalizedDescriptionKey: message,
                               NSUnderlyingErrorKey: error,
                           }];
}

+ (NSString *)messageForError:(NSError *)error {
    if (error == nil) return @"操作失败，请稍后重试";
    NSString *message = error.localizedDescription;
    if (message.length > 0) return message;
    return @"操作失败，请稍后重试";
}

#pragma mark - Uploads

- (void)uploadData:(NSData *)data
          filename:(NSString *)filename
          mimeType:(NSString *)mimeType
        completion:(MoosUploadCompletion)completion {
    MoosUploadCompletion done = [completion copy];
    NSURL *url = [self absoluteURLForPath:@"/api/uploads"];
    if (url == nil || data.length == 0) {
        dispatch_async(dispatch_get_main_queue(), ^{
            if (done) done(nil, MoosAPIError(0, @"上传内容为空", nil));
        });
        return;
    }
    if (data.length > self.maxUploadBytes) {
        dispatch_async(dispatch_get_main_queue(), ^{
            if (done) done(nil, MoosAPIError(0, @"文件过大，单个文件不能超过 8 MB", nil));
        });
        return;
    }
    NSString *boundary = [NSString stringWithFormat:@"----MoosDeskBoundary%@", NSUUID.UUID.UUIDString];
    NSMutableData *body = [NSMutableData data];
    [body appendData:[[NSString stringWithFormat:@"--%@\r\n", boundary] dataUsingEncoding:NSUTF8StringEncoding]];
    [body appendData:[[NSString stringWithFormat:@"Content-Disposition: form-data; name=\"file\"; filename=\"%@\"\r\n",
                       filename] dataUsingEncoding:NSUTF8StringEncoding]];
    [body appendData:[[NSString stringWithFormat:@"Content-Type: %@\r\n\r\n", mimeType] dataUsingEncoding:NSUTF8StringEncoding]];
    [body appendData:data];
    [body appendData:[[NSString stringWithFormat:@"\r\n--%@--\r\n", boundary] dataUsingEncoding:NSUTF8StringEncoding]];

    NSMutableURLRequest *request = [NSMutableURLRequest requestWithURL:url
                                                           cachePolicy:NSURLRequestReloadIgnoringLocalCacheData
                                                       timeoutInterval:120.0];
    request.HTTPMethod = @"POST";
    [request setValue:@"application/json" forHTTPHeaderField:@"Accept"];
    [request setValue:@"zh-CN" forHTTPHeaderField:@"Accept-Language"];
    [request setValue:MOOS_USER_AGENT_TOKEN forHTTPHeaderField:@"User-Agent"];
    [request setValue:[NSString stringWithFormat:@"multipart/form-data; boundary=%@", boundary]
   forHTTPHeaderField:@"Content-Type"];
    request.HTTPBody = body;
    NSString *token = self.sessionToken;
    if (token.length > 0) {
        [request setValue:[NSString stringWithFormat:@"moss_session=%@", MoosPercentEncodeCookie(token)]
       forHTTPHeaderField:@"Cookie"];
    }

    NSURLSessionDataTask *task = [self.session dataTaskWithRequest:request
                                                 completionHandler:^(NSData *responseData, NSURLResponse *response, NSError *error) {
        NSDictionary *attachment = nil;
        NSError *outError = nil;
        NSInteger status = [response isKindOfClass:[NSHTTPURLResponse class]] ? ((NSHTTPURLResponse *)response).statusCode : 0;
        if (error != nil) {
            outError = [self errorForNetworkError:error];
        } else {
            id parsed = nil;
            if (responseData.length > 0) {
                parsed = [NSJSONSerialization JSONObjectWithData:responseData options:NSJSONReadingFragmentsAllowed error:NULL];
            }
            if (status >= 200 && status < 300) {
                id raw = [parsed isKindOfClass:[NSDictionary class]] ? ((NSDictionary *)parsed)[@"attachment"] : nil;
                if ([raw isKindOfClass:[NSDictionary class]] && MoosString(((NSDictionary *)raw)[@"id"]).length > 0) {
                    attachment = (NSDictionary *)raw;
                } else {
                    outError = MoosAPIError(status, @"上传响应异常，请重试", nil);
                }
            } else {
                NSString *message = nil;
                NSString *code = nil;
                if ([parsed isKindOfClass:[NSDictionary class]]) {
                    message = MoosTrimmed(((NSDictionary *)parsed)[@"error"]);
                    code = MoosTrimmed(((NSDictionary *)parsed)[@"code"]);
                }
                if (status == 401) {
                    if (token.length > 0) message = @"登录已过期，请重新登录";
                    [self notifyUnauthorized];
                }
                if (message.length == 0) {
                    message = [NSString stringWithFormat:@"上传失败（HTTP %ld）", (long)status];
                }
                outError = MoosAPIError(status, message, code);
            }
        }
        dispatch_async(dispatch_get_main_queue(), ^{
            if (done) done(attachment, outError);
        });
    }];
    [task resume];
}

- (void)uploadImage:(UIImage *)image completion:(MoosUploadCompletion)completion {
    [self uploadImage:image quality:0.82 completion:completion];
}

- (void)uploadImage:(UIImage *)image quality:(CGFloat)quality completion:(MoosUploadCompletion)completion {
    MoosUploadCompletion done = [completion copy];
    if (image == nil) {
        dispatch_async(dispatch_get_main_queue(), ^{
            if (done) done(nil, MoosAPIError(0, @"图片无法读取", nil));
        });
        return;
    }
    // Downscale very large camera photos before compression to stay well under 8 MB.
    UIImage *prepared = image;
    CGFloat maxSide = 2048.0;
    CGFloat longest = MAX(image.size.width * image.scale, image.size.height * image.scale);
    if (longest > maxSide) {
        CGFloat ratio = maxSide / longest;
        CGSize target = CGSizeMake(floor(image.size.width * image.scale * ratio),
                                   floor(image.size.height * image.scale * ratio));
        UIGraphicsBeginImageContextWithOptions(target, NO, 1.0);
        [image drawInRect:CGRectMake(0, 0, target.width, target.height)];
        UIImage *scaled = UIGraphicsGetImageFromCurrentImageContext();
        UIGraphicsEndImageContext();
        if (scaled != nil) prepared = scaled;
    }
    NSData *data = UIImageJPEGRepresentation(prepared, MAX(0.3, MIN(1.0, quality)));
    if (data == nil) {
        dispatch_async(dispatch_get_main_queue(), ^{
            if (done) done(nil, MoosAPIError(0, @"图片编码失败，请换一张图片", nil));
        });
        return;
    }
    NSString *name = [NSString stringWithFormat:@"image-%lld.jpg", (long long)([[NSDate date] timeIntervalSince1970] * 1000)];
    [self uploadData:data filename:name mimeType:@"image/jpeg" completion:done];
}

#pragma mark - Downloads

- (NSURLSessionDataTask *)downloadURL:(NSURL *)url
                           completion:(void (^)(NSData * _Nullable, NSError * _Nullable))completion {
    void (^done)(NSData *, NSError *) = [completion copy];
    if (url == nil) {
        dispatch_async(dispatch_get_main_queue(), ^{
            if (done) done(nil, MoosAPIError(0, @"文件地址无效", nil));
        });
        return nil;
    }
    NSMutableURLRequest *request = [NSMutableURLRequest requestWithURL:url
                                                           cachePolicy:NSURLRequestReturnCacheDataElseLoad
                                                       timeoutInterval:60.0];
    request.HTTPMethod = @"GET";
    [request setValue:MOOS_USER_AGENT_TOKEN forHTTPHeaderField:@"User-Agent"];
    NSURLSessionDataTask *task = [self.session dataTaskWithRequest:request
                                                 completionHandler:^(NSData *data, NSURLResponse *response, NSError *error) {
        NSData *outData = nil;
        NSError *outError = nil;
        NSInteger status = [response isKindOfClass:[NSHTTPURLResponse class]] ? ((NSHTTPURLResponse *)response).statusCode : 0;
        if (error != nil) {
            outError = [self errorForNetworkError:error];
        } else if (status < 200 || status >= 300) {
            outError = MoosAPIError(status, [NSString stringWithFormat:@"文件下载失败（HTTP %ld）", (long)status], nil);
        } else if (data.length == 0) {
            outError = MoosAPIError(status, @"文件内容为空", nil);
        } else {
            outData = data;
        }
        dispatch_async(dispatch_get_main_queue(), ^{
            if (done) done(outData, outError);
        });
    }];
    [task resume];
    return task;
}

#pragma mark - Set-Cookie parsing

/// Extracts `moss_session` from a login/switch response's Set-Cookie headers.
+ (nullable NSString *)sessionTokenFromResponse:(NSHTTPURLResponse *)response {
    if (![response isKindOfClass:[NSHTTPURLResponse class]]) return nil;
    NSDictionary *headers = response.allHeaderFields;
    NSString *cookieHeader = nil;
    for (id key in headers) {
        if ([[MoosString(key) lowercaseString] isEqualToString:@"set-cookie"]) {
            id value = headers[key];
            if ([value isKindOfClass:[NSString class]]) {
                cookieHeader = cookieHeader.length > 0 ? [cookieHeader stringByAppendingFormat:@", %@", value] : (NSString *)value;
            }
        }
    }
    if (cookieHeader.length == 0) return nil;
    NSRegularExpression *regex = [NSRegularExpression regularExpressionWithPattern:@"moss_session=([^;,\\s]+)"
                                                                           options:0
                                                                             error:NULL];
    NSTextCheckingResult *match = [regex firstMatchInString:cookieHeader options:0 range:NSMakeRange(0, cookieHeader.length)];
    if (match == nil || match.numberOfRanges < 2) return nil;
    NSString *raw = [cookieHeader substringWithRange:[match rangeAtIndex:1]];
    NSString *decoded = [raw stringByRemovingPercentEncoding] ?: raw;
    return decoded.length > 0 ? decoded : nil;
}

@end
