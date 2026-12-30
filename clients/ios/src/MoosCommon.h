//
//  MoosCommon.h
//  MossDesk (客服工作台 iOS 原生客户端)
//
//  Shared constants, warm-paper design tokens and small pure helpers used by
//  every module. Header-only palette + helpers so there is no heavyweight
//  dependency between the theme, the API layer and the view controllers.
//

#import <Foundation/Foundation.h>
#import <UIKit/UIKit.h>

#ifndef MoosCommon_h
#define MoosCommon_h

NS_ASSUME_NONNULL_BEGIN

/// Default production workbench. Users can override it in 我的 → 服务器.
#define MOOS_DEFAULT_SERVER_URL @"https://moos.rust.eu.org"
/// NSUserDefaults key holding the normalized server URL (http/https).
#define MOOS_SERVER_URL_KEY     @"MoosDeskServerURL"
/// NSUserDefaults key holding the persisted `moss_session` cookie value.
#define MOOS_SESSION_TOKEN_KEY  @"MoosDeskSessionToken"
/// NSUserDefaults key holding the persisted `moss_session` cookie name/value pair.
#define MOOS_APP_VERSION        @"1.0.0"
#define MOOS_APP_BUILD          @"1"
#define MOOS_APP_NAME           @"客服工作台"
#define MOOS_USER_AGENT_TOKEN   @"MoosDesk/1.0 (iOS; native)"

/// Push (MOSS PUSH v1) — JSON string of the persisted device/push config
/// (`serverUrl`, `token`, `deviceKey`, `deviceId`, `latestSeq`, `enabled`,
/// `apnsConfigured`, `apnsReady`, `lastNotifiedSeq`, `tenantId`).
#define MOOS_PUSH_CONFIG_KEY                    @"moosPushConfig"
/// Conversation id waiting to be opened (cold start / not logged in yet).
#define MOOS_PUSH_PENDING_CONVERSATION_KEY      @"moosPushPendingConversation"
/// Local notification posted by MoosPushManager when push state changes.
#define MOOS_PUSH_STATE_NOTIFICATION            @"MoosPushStateDidChangeNotification"
/// Posted by MoosApi when any request returns HTTP 401 (session expired).
#define MOOS_AUTH_EXPIRED_NOTIFICATION          @"MoosAuthExpiredNotification"
/// Posted by MoosStore whenever its data snapshot changes.
#define MOOS_STORE_CHANGED_NOTIFICATION         @"MoosStoreDidChangeNotification"

/// Extracts a trimmed conversation id from a push payload / notification
/// userInfo. Accepts strings and numbers; returns nil when absent or empty.
static inline NSString * _Nullable MoosConversationIdFromPayload(id _Nullable payload) {
    if (![payload isKindOfClass:[NSDictionary class]]) {
        return nil;
    }
    id value = ((NSDictionary *)payload)[@"conversationId"];
    if (value == nil) {
        // APNs payloads may nest extra data; tolerate a `data` wrapper too.
        value = ((NSDictionary *)payload)[@"data"];
        if ([value isKindOfClass:[NSDictionary class]]) {
            value = ((NSDictionary *)value)[@"conversationId"];
        }
    }
    NSString *text = nil;
    if ([value isKindOfClass:[NSString class]]) {
        text = (NSString *)value;
    } else if ([value isKindOfClass:[NSNumber class]]) {
        text = [(NSNumber *)value stringValue];
    }
    if (text == nil) {
        return nil;
    }
    text = [text stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
    return text.length > 0 ? text : nil;
}

/// 0xRRGGBB -> UIColor
static inline UIColor * _Nonnull MoosColor(uint32_t rgb) {
    return [UIColor colorWithRed:((CGFloat)((rgb >> 16) & 0xFF)) / 255.0
                           green:((CGFloat)((rgb >> 8) & 0xFF)) / 255.0
                            blue:((CGFloat)(rgb & 0xFF)) / 255.0
                           alpha:1.0];
}

/// 0xRRGGBB + alpha -> UIColor
static inline UIColor * _Nonnull MoosColorA(uint32_t rgb, CGFloat alpha) {
    return [UIColor colorWithRed:((CGFloat)((rgb >> 16) & 0xFF)) / 255.0
                           green:((CGFloat)((rgb >> 8) & 0xFF)) / 255.0
                            blue:((CGFloat)(rgb & 0xFF)) / 255.0
                           alpha:alpha];
}

// ---------------------------------------------------------------------------
// Warm-paper palette (docs/NATIVE_APP_CONTRACT.md §3.1, mirrors src/styles/base.css)
// ---------------------------------------------------------------------------
#define kMoosPaper       0xFBF9F4u  // 页面主背景
#define kMoosOat         0xF3F0E8u  // 页面/分组背景
#define kMoosCard        0xFFFEFBu  // 卡片、列表底
#define kMoosInk         0x1B2A24u  // 主文字
#define kMoosInk2        0x3B4A43u  // 次文字
#define kMoosInk3        0x6E7A73u  // 弱文字/说明
#define kMoosInk4        0x9AA39Du  // 更弱（占位）
#define kMoosForest      0x16352Bu  // 品牌深绿、主按钮、客服气泡
#define kMoosForest2     0x1F4D3Eu  // 强调
#define kMoosForestSoft  0xE5ECE6u  // 浅绿底
#define kMoosCoral       0xE86745u  // 品牌点、未读/紧急、发送
#define kMoosCoralSoft   0xF8E4DCu  // 珊瑚浅底
#define kMoosLime        0xDDEB9Bu  // 高亮/数据强调
#define kMoosGold        0xB98B3Eu  // 内部备注、草稿/PENDING
#define kMoosGoldSoft    0xF5ECD9u
#define kMoosRed         0xB8432Eu  // 错误、紧急/危险
#define kMoosRedSoft     0xF6E2DDu
#define kMoosLine        0xDDD6C8u  // 描边/分隔
#define kMoosLineSoft    0xECE7DCu  // 轻分隔

/// Normalizes + validates a user supplied server address.
/// Accepts http:// and https:// (a bare host like "moos.rust.eu.org" or
/// "192.168.1.10:4310" gets https:// prepended for convenience).
/// Returns the canonical URL string (no trailing slash), or nil with `outError`
/// set to a user-facing Chinese message.
static inline NSString * _Nullable MoosNormalizeServerURL(NSString * _Nullable raw, NSString * _Nullable * _Nullable outError) {
    if (outError) *outError = nil;
    NSString *text = [(raw ?: @"") stringByTrimmingCharactersInSet:
                      [NSCharacterSet whitespaceAndNewlineCharacterSet]];
    if (text.length == 0) {
        if (outError) *outError = @"请输入服务器地址";
        return nil;
    }
    if ([text rangeOfString:@"://"].location == NSNotFound) {
        text = [@"https://" stringByAppendingString:text];
    }
    NSURLComponents *comp = [NSURLComponents componentsWithString:text];
    NSString *scheme = comp.scheme.lowercaseString ?: @"";
    if (comp == nil || !([scheme isEqualToString:@"http"] || [scheme isEqualToString:@"https"])) {
        if (outError) *outError = @"地址需以 http:// 或 https:// 开头";
        return nil;
    }
    NSString *host = comp.host ?: @"";
    if (host.length == 0) {
        if (outError) *outError = @"地址缺少主机名，例如 https://moos.rust.eu.org";
        return nil;
    }
    if (comp.query.length > 0 || comp.fragment.length > 0) {
        if (outError) *outError = @"服务器地址不能带 ? 参数或 # 锚点";
        return nil;
    }
    if ([host rangeOfString:@":"].location != NSNotFound) {
        host = [NSString stringWithFormat:@"[%@]", host]; // IPv6 literal
    }
    NSMutableString *out = [NSMutableString stringWithFormat:@"%@://%@", scheme, host];
    if (comp.port != nil) {
        [out appendFormat:@":%@", comp.port];
    }
    NSString *path = comp.percentEncodedPath ?: @"";
    while (path.length > 1 && [path hasSuffix:@"/"]) {
        path = [path substringToIndex:path.length - 1];
    }
    if (path.length == 0 || [path isEqualToString:@"/"]) {
        return [out copy];
    }
    if (![path hasPrefix:@"/"]) path = [@"/" stringByAppendingString:path];
    [out appendString:path];
    return [out copy];
}

/// The currently persisted server URL (falls back to the default).
static inline NSString * _Nonnull MoosCurrentServerURL(void) {
    NSString *value = [[NSUserDefaults standardUserDefaults] stringForKey:MOOS_SERVER_URL_KEY];
    value = [value stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
    return value.length > 0 ? value : MOOS_DEFAULT_SERVER_URL;
}

/// Persists a normalized server URL; returns the stored value.
static inline NSString * _Nonnull MoosSetCurrentServerURL(NSString * _Nullable url) {
    NSString *normalized = MoosNormalizeServerURL(url, NULL);
    if (normalized.length == 0) return MoosCurrentServerURL();
    [[NSUserDefaults standardUserDefaults] setObject:normalized forKey:MOOS_SERVER_URL_KEY];
    [[NSUserDefaults standardUserDefaults] synchronize];
    return normalized;
}

#pragma mark - Defensive JSON accessors

static inline NSString *MoosString(id _Nullable value) {
    if ([value isKindOfClass:[NSString class]]) return (NSString *)value;
    if ([value isKindOfClass:[NSNumber class]]) return [(NSNumber *)value stringValue];
    return @"";
}

static inline NSString *MoosStringOr(id _Nullable value, NSString * _Nullable fallback) {
    NSString *text = MoosString(value);
    return text.length > 0 ? text : (fallback ?: @"");
}

static inline NSDictionary *MoosDict(id _Nullable value) {
    return [value isKindOfClass:[NSDictionary class]] ? (NSDictionary *)value : @{};
}

static inline NSArray *MoosArray(id _Nullable value) {
    return [value isKindOfClass:[NSArray class]] ? (NSArray *)value : @[];
}

static inline BOOL MoosBool(id _Nullable value) {
    if ([value isKindOfClass:[NSNumber class]]) return [(NSNumber *)value boolValue];
    if ([value isKindOfClass:[NSString class]]) {
        NSString *s = [(NSString *)value lowercaseString];
        return [s isEqualToString:@"1"] || [s isEqualToString:@"true"] || [s isEqualToString:@"yes"];
    }
    return NO;
}

static inline double MoosDouble(id _Nullable value) {
    if ([value isKindOfClass:[NSNumber class]]) return [(NSNumber *)value doubleValue];
    if ([value isKindOfClass:[NSString class]]) return [(NSString *)value doubleValue];
    return 0;
}

static inline NSInteger MoosInteger(id _Nullable value) {
    return (NSInteger)llround(MoosDouble(value));
}

static inline NSString *MoosTrimmed(id _Nullable value) {
    return [MoosString(value) stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
}

#pragma mark - Pure formatting helpers (implemented in MoosCommon.m)

/// Parses ISO-8601 timestamps returned by the server ("2026-01-02T03:04:05.000Z").
NSDate * _Nullable MoosDateFromISO(id _Nullable value);

/// "HH:mm" in the device's local time zone.
NSString * _Nonnull MoosFormatTimeHM(NSDate * _Nullable date);
/// Inbox list timestamp: today → "HH:mm", yesterday → "昨天", this year → "M/d", else "yyyy/M/d".
NSString * _Nonnull MoosFormatListTime(NSDate * _Nullable date);
/// Message day separator: 今天 / 昨天 / M月d日 / yyyy年M月d日.
NSString * _Nonnull MoosFormatDayTitle(NSDate * _Nullable date);
/// Full timestamp "yyyy-MM-dd HH:mm".
NSString * _Nonnull MoosFormatDateTime(NSDate * _Nullable date);
/// Friendly relative last-seen text ("刚刚", "5 分钟前", "3 小时前", "昨天", "M月d日").
NSString * _Nonnull MoosFormatRelative(NSDate * _Nullable date);

/// 1234 -> "1,234"
NSString * _Nonnull MoosFormatNumber(long long value);
/// 1234 -> "1.2k" (compact for KPI tiles)
NSString * _Nonnull MoosFormatCompact(long long value);
/// 38 -> "38 秒"; 130 -> "2 分 10 秒"; 3900 -> "1 小时 5 分".
NSString * _Nonnull MoosFormatSeconds(double seconds);
/// 1536 -> "1.5 KB".
NSString * _Nonnull MoosFormatFileSize(long long bytes);
/// 0.932 -> "93%".
NSString * _Nonnull MoosFormatPercent(double fraction);
/// "2026-01-02" -> "1/2"; returns the raw string if unparseable.
NSString * _Nonnull MoosFormatShortDate(NSString * _Nullable isoDay);

/// First visible character (grapheme) of a name, uppercase; "?" when empty.
NSString * _Nonnull MoosInitialForName(NSString * _Nullable name);
/// "#RRGGBB" -> UIColor; returns fallback on parse failure.
UIColor * _Nonnull MoosColorFromHex(NSString * _Nullable hex, UIColor * _Nullable fallback);

/// Yes/No helper for Chinese booleans in payloads.
static inline NSString * _Nonnull MoosYesNo(BOOL flag) { return flag ? @"是" : @"否"; }

NS_ASSUME_NONNULL_END

#endif /* MoosCommon_h */
