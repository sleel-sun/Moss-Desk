//
//  MoosTheme.h
//  MossDesk
//
//  Typography, radii and semantic color mapping for the warm-paper design
//  system (docs/NATIVE_APP_CONTRACT.md §3). All fonts are system fonts
//  (PingFang SC on device) with Menlo for kickers / numeric readouts and
//  Georgia bold for the login wordmark.
//

#import <UIKit/UIKit.h>

NS_ASSUME_NONNULL_BEGIN

// Layout tokens
extern const CGFloat kMoosMargin;        // 16
extern const CGFloat kMoosCardPadding;   // 16
extern const CGFloat kMoosRowPadding;    // 12
extern const CGFloat kMoosRadiusCard;    // 16
extern const CGFloat kMoosRadiusInput;   // 12
extern const CGFloat kMoosRadiusButton;  // 14
extern const CGFloat kMoosRadiusChip;    // 999
extern const CGFloat kMoosTouchHeight;   // 48

@interface MoosTheme : NSObject

#pragma mark Fonts
+ (UIFont *)brandFont;            // Georgia-Bold 34 (login wordmark)
+ (UIFont *)screenTitleFont;      // 28 bold
+ (UIFont *)barTitleFont;         // 17 semibold
+ (UIFont *)sectionTitleFont;     // 18 semibold
+ (UIFont *)groupTitleFont;       // 13 semibold
+ (UIFont *)listPrimaryFont;      // 16 medium
+ (UIFont *)listSecondaryFont;    // 13 regular
+ (UIFont *)bodyFont;             // 15 regular
+ (UIFont *)bodyMediumFont;       // 15 medium
+ (UIFont *)auxFont;              // 13 regular
+ (UIFont *)smallFont;            // 12 regular
+ (UIFont *)buttonFont;           // 15 semibold
+ (UIFont *)kickerFont;           // 11 semibold (menlo, tracked)
+ (UIFont *)monoFont;             // Menlo 13
+ (UIFont *)monoSmallFont;        // Menlo 11
+ (UIFont *)metricFont;           // Menlo-Bold 26

/// Uppercase, letter-spaced kicker text (e.g. "INBOX · 会话").
+ (NSAttributedString *)kicker:(NSString *)text color:(UIColor *)color;

#pragma mark Semantic mapping
+ (NSString *)conversationStatusLabel:(NSString *)status;
+ (UIColor *)conversationStatusColor:(NSString *)status;
+ (UIColor *)conversationStatusBackground:(NSString *)status;

+ (NSString *)priorityLabel:(NSString *)priority;
+ (UIColor *)priorityColor:(NSString *)priority;
/// Ordered options: low / normal / high / urgent.
+ (NSArray<NSDictionary *> *)priorityOptions;
+ (NSArray<NSString *> *)commonTags;

+ (NSString *)roleLabel:(NSString *)role;
+ (UIColor *)roleColor:(NSString *)role;

+ (NSString *)channelLabel:(NSString *)channel;
+ (NSString *)channelSymbol:(NSString *)channel;
+ (NSString *)channelColorHex:(NSString *)channel;

+ (NSString *)planLabel:(NSString *)plan;
+ (NSString *)articleStatusLabel:(NSString *)status;
+ (UIColor *)articleStatusColor:(NSString *)status;
+ (UIColor *)articleStatusBackground:(NSString *)status;

/// Avatar fill for a contact/member: uses `avatar_color`/`color` when valid,
/// otherwise a deterministic warm palette entry chosen from `name`.
+ (UIColor *)avatarColorForHex:(nullable NSString *)hex name:(NSString *)name;
/// Foreground ink that reads well on the avatar fill.
+ (UIColor *)avatarInkForBackground:(UIColor *)background;

/// Parses "a, b，c" into trimmed, de-duplicated, non-empty tags.
+ (NSArray<NSString *> *)parseTags:(NSString *)text;
/// Joins tags with "，".
+ (NSString *)joinTags:(NSArray<NSString *> *)tags;

/// Changes text for analytics deltas, e.g. +12.5% / -3.2% / —.
+ (NSString *)deltaTextForValue:(nullable NSNumber *)value;

@end

NS_ASSUME_NONNULL_END
