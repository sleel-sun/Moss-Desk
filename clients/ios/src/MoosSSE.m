//
//  MoosSSE.m
//  MossDesk
//

#import "MoosSSE.h"
#import "MoosApi.h"
#import "MoosCommon.h"
#import <string.h>

NSString *const MoosSSEErrorDomain = @"MoosSSEErrorDomain";
NSString *const MoosSSEErrorStatusKey = @"MoosSSEErrorStatus";

static NSError *MoosMakeSSEError(NSInteger status, NSString *message) {
    NSMutableDictionary *info = [NSMutableDictionary dictionary];
    info[NSLocalizedDescriptionKey] = message ?: @"实时连接异常";
    if (status > 0) info[MoosSSEErrorStatusKey] = @(status);
    return [NSError errorWithDomain:MoosSSEErrorDomain code:status > 0 ? status : -1 userInfo:info];
}

@interface MoosSSE () <NSURLSessionDataDelegate>
@property (nonatomic, copy, readwrite) NSString *path;
@property (nonatomic, copy) NSDictionary<NSString *, NSString *> * (^headersProvider)(void);
@property (nonatomic, copy) NSDictionary<NSString *, NSString *> * (^queryProvider)(void);
@property (nonatomic, strong, nullable) NSURLSession *session;
@property (nonatomic, strong, nullable) NSURLSessionDataTask *task;
@property (nonatomic, assign, readwrite) BOOL running;
@property (nonatomic, copy, readwrite) NSString *lastEventId;

@property (nonatomic, strong) NSMutableData *buffer;
@property (nonatomic, copy, nullable) NSString *pendingEventName;
@property (nonatomic, strong) NSMutableArray<NSString *> *pendingDataLines;
@property (nonatomic, assign) BOOL receivedHTTPResponse;
@property (nonatomic, assign) NSInteger pendingHTTPStatus;
@property (nonatomic, assign) NSTimeInterval currentRetryDelay;
@property (nonatomic, assign) BOOL stopping;
@end

@implementation MoosSSE

- (instancetype)initWithPath:(NSString *)path
              headersProvider:(NSDictionary<NSString *, NSString *> * (^)(void))headersProvider
                queryProvider:(NSDictionary<NSString *, NSString *> * (^)(void))queryProvider {
    self = [super init];
    if (self) {
        _path = [path copy] ?: @"/api/events";
        _headersProvider = [headersProvider copy];
        _queryProvider = [queryProvider copy];
        _initialRetryDelay = 1.0;
        _maxRetryDelay = 30.0;
        _currentRetryDelay = _initialRetryDelay;
        _buffer = [NSMutableData data];
        _pendingDataLines = [NSMutableArray array];
        _lastEventId = @"";
    }
    return self;
}

- (void)dealloc {
    _stopping = YES;
    [_task cancel];
    [_session invalidateAndCancel];
}

#pragma mark - Lifecycle

- (void)start {
    if (self.running) return;
    self.running = YES;
    self.stopping = NO;
    self.currentRetryDelay = self.initialRetryDelay;
    [self openConnection];
}

- (void)stop {
    self.stopping = YES;
    self.running = NO;
    [self teardown];
}

- (void)teardown {
    self.receivedHTTPResponse = NO;
    self.pendingHTTPStatus = 0;
    [self.task cancel];
    self.task = nil;
    [self.session invalidateAndCancel];
    self.session = nil;
    [self.buffer setLength:0];
    [self.pendingDataLines removeAllObjects];
    self.pendingEventName = nil;
}

- (void)openConnection {
    if (!self.running || self.stopping) return;
    [self teardown];

    NSURL *baseURL = [[MoosApi sharedApi] absoluteURLForPath:self.path];
    if (baseURL == nil) {
        [self reportTerminalError:MoosMakeSSEError(0, @"服务器地址无效")];
        return;
    }
    NSURL *url = baseURL;
    NSDictionary<NSString *, NSString *> *query = self.queryProvider ? self.queryProvider() : nil;
    if (query.count > 0) {
        NSURLComponents *components = [NSURLComponents componentsWithURL:baseURL resolvingAgainstBaseURL:NO];
        NSMutableArray<NSURLQueryItem *> *items = [NSMutableArray array];
        NSArray<NSString *> *keys = [query.allKeys sortedArrayUsingSelector:@selector(compare:)];
        for (NSString *key in keys) {
            NSString *value = query[key];
            if (value == nil) continue;
            [items addObject:[NSURLQueryItem queryItemWithName:key value:value]];
        }
        components.queryItems = items;
        url = components.URL ?: baseURL;
    }

    NSURLSessionConfiguration *config = [NSURLSessionConfiguration ephemeralSessionConfiguration];
    config.HTTPShouldSetCookies = NO;
    config.HTTPCookieAcceptPolicy = NSHTTPCookieAcceptPolicyNever;
    config.HTTPCookieStorage = nil;
    config.URLCache = nil;
    config.requestCachePolicy = NSURLRequestReloadIgnoringLocalCacheData;
    config.timeoutIntervalForRequest = 90.0;   // server sends `: ping` every 15s
    config.timeoutIntervalForResource = 0;     // stream is long-lived
    NSURLSession *session = [NSURLSession sessionWithConfiguration:config delegate:self delegateQueue:[NSOperationQueue mainQueue]];
    self.session = session;

    NSMutableURLRequest *request = [NSMutableURLRequest requestWithURL:url
                                                           cachePolicy:NSURLRequestReloadIgnoringLocalCacheData
                                                       timeoutInterval:90.0];
    request.HTTPMethod = @"GET";
    [request setValue:@"text/event-stream" forHTTPHeaderField:@"Accept"];
    [request setValue:@"no-cache" forHTTPHeaderField:@"Cache-Control"];
    [request setValue:@"zh-CN" forHTTPHeaderField:@"Accept-Language"];
    [request setValue:MOOS_USER_AGENT_TOKEN forHTTPHeaderField:@"User-Agent"];
    NSDictionary<NSString *, NSString *> *headers = self.headersProvider ? self.headersProvider() : nil;
    for (NSString *key in headers) {
        NSString *value = headers[key];
        if (key.length > 0 && value.length > 0) {
            [request setValue:value forHTTPHeaderField:key];
        }
    }
    self.receivedHTTPResponse = NO;
    self.pendingHTTPStatus = 0;
    self.task = [session dataTaskWithRequest:request];
    [self.task resume];
}

- (NSError *)errorWithStatus:(NSInteger)status message:(NSString *)message {
    NSMutableDictionary *info = [NSMutableDictionary dictionary];
    info[NSLocalizedDescriptionKey] = message ?: @"实时连接异常";
    if (status > 0) info[MoosSSEErrorStatusKey] = @(status);
    return [NSError errorWithDomain:MoosSSEErrorDomain code:status > 0 ? status : -1 userInfo:info];
}

- (void)reportTerminalError:(NSError *)error {
    self.running = NO;
    self.stopping = YES;
    [self teardown];
    MoosSSEErrorHandler handler = self.onError;
    if (handler) handler(error, NO);
}

#pragma mark - Retry

- (void)scheduleReconnect {
    if (!self.running || self.stopping) return;
    NSTimeInterval delay = MIN(MAX(self.currentRetryDelay, 0.2), self.maxRetryDelay);
    self.currentRetryDelay = MIN(self.currentRetryDelay * 2.0, self.maxRetryDelay);
    __weak typeof(self) weakSelf = self;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(delay * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
        typeof(self) strongSelf = weakSelf;
        if (!strongSelf) return;
        if (!strongSelf.running || strongSelf.stopping) return;
        [strongSelf openConnection];
    });
}

#pragma mark - NSURLSessionDataDelegate

- (void)URLSession:(NSURLSession *)session
          dataTask:(NSURLSessionDataTask *)dataTask
didReceiveResponse:(NSURLResponse *)response
 completionHandler:(void (^)(NSURLSessionResponseDisposition))completionHandler {
    NSInteger status = [response isKindOfClass:[NSHTTPURLResponse class]] ? ((NSHTTPURLResponse *)response).statusCode : 0;
    self.receivedHTTPResponse = YES;
    self.pendingHTTPStatus = status;
    if (status == 200) {
        // Keep a small buffer of nothing from the previous connection.
        [self.buffer setLength:0];
        [self.pendingDataLines removeAllObjects];
        self.pendingEventName = nil;
        self.currentRetryDelay = self.initialRetryDelay;
        MoosSSEOpenHandler handler = self.onOpen;
        if (handler) handler();
        completionHandler(NSURLSessionResponseAllow);
    } else {
        // Do not consume an error body as an event stream.
        completionHandler(NSURLSessionResponseCancel);
    }
}

- (void)URLSession:(NSURLSession *)session dataTask:(NSURLSessionDataTask *)dataTask didReceiveData:(NSData *)data {
    if (data.length == 0) return;
    [self.buffer appendData:data];
    [self drainBuffer];
    if (self.buffer.length > 2u * 1024u * 1024u) {   // malformed stream guard
        [self.buffer setLength:0];
    }
}

- (void)drainBuffer {
    const char newline = '\n';
    while (YES) {
        NSUInteger length = self.buffer.length;
        if (length == 0) break;
        const char *bytes = (const char *)self.buffer.bytes;
        const char *found = memchr(bytes, newline, length);
        if (found == NULL) break;
        NSUInteger location = (NSUInteger)(found - bytes);
        NSData *lineData = [self.buffer subdataWithRange:NSMakeRange(0, location)];
        [self.buffer replaceBytesInRange:NSMakeRange(0, location + 1) withBytes:NULL length:0];
        NSString *line = [[NSString alloc] initWithData:lineData encoding:NSUTF8StringEncoding] ?: @"";
        if ([line hasSuffix:@"\r"]) line = [line substringToIndex:line.length - 1];
        [self processLine:line];
    }
}

- (void)processLine:(NSString *)line {
    if (line.length == 0) {
        [self dispatchPendingEvent];
        return;
    }
    if ([line hasPrefix:@":"]) {
        return; // comment / keep-alive (`: connected`, `: ping`)
    }
    NSString *field = line;
    NSString *value = @"";
    NSRange colon = [line rangeOfString:@":"];
    if (colon.location != NSNotFound) {
        field = [line substringToIndex:colon.location];
        value = [line substringFromIndex:colon.location + 1];
        if ([value hasPrefix:@" "]) value = [value substringFromIndex:1];
    }
    if ([field isEqualToString:@"event"]) {
        self.pendingEventName = value;
    } else if ([field isEqualToString:@"data"]) {
        [self.pendingDataLines addObject:value];
    } else if ([field isEqualToString:@"id"]) {
        if ([value rangeOfString:@"\0"].location == NSNotFound) {
            self.lastEventId = value;
        }
    } else if ([field isEqualToString:@"retry"]) {
        NSTimeInterval requested = [value doubleValue];
        if (requested > 0) {
            self.initialRetryDelay = MAX(0.5, MIN(requested / 1000.0, 30.0));
        }
    }
}

- (void)dispatchPendingEvent {
    if (self.pendingDataLines.count == 0) {
        self.pendingEventName = nil;
        return;
    }
    NSString *event = self.pendingEventName.length > 0 ? self.pendingEventName : @"message";
    NSString *data = [self.pendingDataLines componentsJoinedByString:@"\n"];
    self.pendingEventName = nil;
    [self.pendingDataLines removeAllObjects];
    MoosSSEEventHandler handler = self.onEvent;
    if (handler) handler(event, data, self.lastEventId.length > 0 ? self.lastEventId : nil);
}

- (void)URLSession:(NSURLSession *)session task:(NSURLSessionTask *)task didCompleteWithError:(NSError *)error {
    if (self.stopping || !self.running) return;
    NSInteger status = self.receivedHTTPResponse ? self.pendingHTTPStatus : 0;

    if (status != 0 && status != 200) {
        // Terminal for auth/permission/missing-route; retry transient server errors.
        BOOL retryable = !(status == 401 || status == 403 || status == 404);
        NSString *message = status == 401 ? @"实时连接未授权，请重新登录"
                          : status == 403 ? @"推送通道不可用（服务器未开启或设备已停用）"
                          : [NSString stringWithFormat:@"实时连接失败（HTTP %ld）", (long)status];
        NSError *httpError = [self errorWithStatus:status message:message];
        if (!retryable) {
            [self reportTerminalError:httpError];
        } else {
            MoosSSEErrorHandler handler = self.onError;
            if (handler) handler(httpError, YES);
            [self scheduleReconnect];
        }
        return;
    }

    // 200 then closed, or a transport error: retry with backoff.
    NSString *message = error != nil && error.localizedDescription.length > 0
        ? [NSString stringWithFormat:@"实时连接中断：%@", error.localizedDescription]
        : @"实时连接已断开";
    NSError *streamError = [self errorWithStatus:0 message:message];
    MoosSSEErrorHandler handler = self.onError;
    if (handler) handler(streamError, YES);
    [self scheduleReconnect];
}

@end
