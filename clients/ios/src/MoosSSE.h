//
//  MoosSSE.h
//  MossDesk
//
//  Server-Sent Events client used for the live workbench stream
//  (`/api/events`) and the MOSS PUSH stream (`/api/client/push/stream`).
//
//  • Runs entirely on the main queue (URLSession delegate queue = main).
//  • Parses the text/event-stream framing: `event:`, `data:` (multi-line
//    joined with \n), `id:` and comments (`: connected`, `: ping`).
//  • Reconnects automatically with exponential backoff 1s → 2s → … → 30s.
//  • Treats HTTP 401/403/404 as terminal (no retry) and reports the status
//    through `MoosSSEErrorStatusKey`; headers/query blocks are re-evaluated on
//    every reconnect so a rotated Bearer token or `since` cursor is picked up.
//

#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

extern NSString *const MoosSSEErrorDomain;
extern NSString *const MoosSSEErrorStatusKey;

typedef void (^MoosSSEEventHandler)(NSString *event, NSString *data, NSString * _Nullable lastEventId);
typedef void (^MoosSSEOpenHandler)(void);
typedef void (^MoosSSEErrorHandler)(NSError *error, BOOL willRetry);

@interface MoosSSE : NSObject

/// Path relative to the server, e.g. "/api/events".
@property (nonatomic, copy, readonly) NSString *path;
/// Reconnect backoff start (default 1.0) and cap (default 30.0).
@property (nonatomic, assign) NSTimeInterval initialRetryDelay;
@property (nonatomic, assign) NSTimeInterval maxRetryDelay;
/// YES between `start` and `stop`.
@property (nonatomic, assign, readonly) BOOL running;
/// Most recent `id:` field seen on the stream (empty when none).
@property (nonatomic, copy, readonly) NSString *lastEventId;

@property (nonatomic, copy, nullable) MoosSSEEventHandler onEvent;
@property (nonatomic, copy, nullable) MoosSSEOpenHandler onOpen;
/// `willRetry` is NO for terminal failures (401/403/404, invalid URL).
@property (nonatomic, copy, nullable) MoosSSEErrorHandler onError;

/// `headersProvider` and `queryProvider` are evaluated on every (re)connect;
/// both may be nil. Example: Bearer token header + `since` cursor query.
- (instancetype)initWithPath:(NSString *)path
              headersProvider:(nullable NSDictionary<NSString *, NSString *> * (^)(void))headersProvider
                queryProvider:(nullable NSDictionary<NSString *, NSString *> * (^)(void))queryProvider;

- (void)start;
- (void)stop;

@end

NS_ASSUME_NONNULL_END
