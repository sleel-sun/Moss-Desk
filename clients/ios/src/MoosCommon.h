//
//  MoosCommon.h
//  MossDesk (客服工作台 iOS 客户端)
//
//  Shared brand constants + server URL helpers used by both the web view
//  controller and the settings sheet. Header-only so the build stays a plain
//  clang invocation with no extra translation units.
//

#import <Foundation/Foundation.h>
#import <UIKit/UIKit.h>

#ifndef MoosCommon_h
#define MoosCommon_h

/// Default production workbench. Users can override it in Settings.
#define MOOS_DEFAULT_SERVER_URL @"https://moos.rust.eu.org"
/// NSUserDefaults key holding the normalized server URL (http/https).
#define MOOS_SERVER_URL_KEY     @"MoosDeskServerURL"
/// NSUserDefaults flag set once the first-run welcome sheet has been finished.
#define MOOS_FIRST_RUN_KEY      @"MoosDeskFirstRunDone"
/// User-Agent suffix so the web app / access logs can identify the shell.
#define MOOS_USER_AGENT_TOKEN   @"MoosDesk/1.0"

/// Push (MOSS PUSH v1): JSON string of the last `pushStart` config
/// (`serverUrl`, `token`, `deviceKey`, `deviceId`, `latestSeq`, `enabled`,
/// `apnsConfigured`) written by WebViewController.
#define MOOS_PUSH_CONFIG_KEY                    @"moosPushConfig"
/// Conversation id waiting to be opened (cold start / page not ready yet).
/// Mirrors the Android shell's extra and the Web's `__mossPendingConversation`.
#define MOOS_PUSH_PENDING_CONVERSATION_KEY      @"moosPushPendingConversation"
/// Posted by AppDelegate (on the main thread) with userInfo @{@"token": hex}.
#define MOOS_PUSH_DEVICE_TOKEN_NOTIFICATION     @"MoosPushDeviceTokenNotification"
/// Posted by AppDelegate (on the main thread) with userInfo @{@"error": msg}.
#define MOOS_PUSH_REGISTRATION_FAILED_NOTIFICATION @"MoosPushRegistrationFailedNotification"

/// Extracts a trimmed conversation id from a push payload / notification
/// userInfo. Accepts strings and numbers; returns nil when absent or empty.
static inline NSString *MoosConversationIdFromPayload(id payload) {
    if (![payload isKindOfClass:[NSDictionary class]]) {
        return nil;
    }
    id value = ((NSDictionary *)payload)[@"conversationId"];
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
static inline UIColor *MoosColor(uint32_t rgb) {
    return [UIColor colorWithRed:((CGFloat)((rgb >> 16) & 0xFF)) / 255.0
                           green:((CGFloat)((rgb >> 8) & 0xFF)) / 255.0
                            blue:((CGFloat)(rgb & 0xFF)) / 255.0
                           alpha:1.0];
}

// Brand palette (mirrors the web app: moss green primary, warm paper base).
static const uint32_t kMoosPaper      = 0xF6F4EF; // page / chrome background
static const uint32_t kMoosPaperAlt   = 0xEFEBE2; // pressed / tracks
static const uint32_t kMoosLine       = 0xE4DFD3; // hairlines / field borders
static const uint32_t kMoosInk        = 0x1F3D32; // primary text
static const uint32_t kMoosInkSoft    = 0x7A8A80; // secondary text
static const uint32_t kMoosGreen      = 0x2F5D43; // primary moss green
static const uint32_t kMoosGreenDeep  = 0x1E3E31; // pressed green
static const uint32_t kMoosGreenPale  = 0xE6EEE7; // tinted surfaces
static const uint32_t kMoosDanger     = 0xB4472F; // validation errors

/// Normalizes + validates a user supplied server address.
/// Accepts http:// and https:// (a bare host like "moos.rust.eu.org" or
/// "192.168.1.10:4310" gets https:// prepended for convenience).
/// Returns the canonical URL string, or nil with `outError` set to a
/// user-facing Chinese message.
static inline NSString *MoosNormalizeServerURL(NSString *raw, NSString **outError) {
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
    if (path.length == 0) path = @"/";
    if (![path hasPrefix:@"/"]) path = [@"/" stringByAppendingString:path];
    [out appendString:path];
    return out;
}

/// The currently persisted server URL (falls back to the default).
static inline NSString *MoosCurrentServerURL(void) {
    NSString *value = [[NSUserDefaults standardUserDefaults] stringForKey:MOOS_SERVER_URL_KEY];
    return value.length > 0 ? value : MOOS_DEFAULT_SERVER_URL;
}

#endif /* MoosCommon_h */
