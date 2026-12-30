//
//  MoosTheme.m
//  MossDesk
//

#import "MoosTheme.h"
#import "MoosCommon.h"

const CGFloat kMoosMargin = 16.0;
const CGFloat kMoosCardPadding = 16.0;
const CGFloat kMoosRowPadding = 12.0;
const CGFloat kMoosRadiusCard = 16.0;
const CGFloat kMoosRadiusInput = 12.0;
const CGFloat kMoosRadiusButton = 14.0;
const CGFloat kMoosRadiusChip = 999.0;
const CGFloat kMoosTouchHeight = 48.0;

@implementation MoosTheme

#pragma mark - Fonts

+ (UIFont *)brandFont {
    UIFont *georgia = [UIFont fontWithName:@"Georgia-Bold" size:34];
    return georgia ?: [UIFont systemFontOfSize:34 weight:UIFontWeightBold];
}
+ (UIFont *)screenTitleFont { return [UIFont systemFontOfSize:28 weight:UIFontWeightBold]; }
+ (UIFont *)barTitleFont { return [UIFont systemFontOfSize:17 weight:UIFontWeightSemibold]; }
+ (UIFont *)sectionTitleFont { return [UIFont systemFontOfSize:18 weight:UIFontWeightSemibold]; }
+ (UIFont *)groupTitleFont { return [UIFont systemFontOfSize:13 weight:UIFontWeightSemibold]; }
+ (UIFont *)listPrimaryFont { return [UIFont systemFontOfSize:16 weight:UIFontWeightMedium]; }
+ (UIFont *)listSecondaryFont { return [UIFont systemFontOfSize:13 weight:UIFontWeightRegular]; }
+ (UIFont *)bodyFont { return [UIFont systemFontOfSize:15 weight:UIFontWeightRegular]; }
+ (UIFont *)bodyMediumFont { return [UIFont systemFontOfSize:15 weight:UIFontWeightMedium]; }
+ (UIFont *)auxFont { return [UIFont systemFontOfSize:13 weight:UIFontWeightRegular]; }
+ (UIFont *)smallFont { return [UIFont systemFontOfSize:12 weight:UIFontWeightRegular]; }
+ (UIFont *)buttonFont { return [UIFont systemFontOfSize:15 weight:UIFontWeightSemibold]; }
+ (UIFont *)kickerFont { return [UIFont fontWithName:@"Menlo-Bold" size:11] ?: [UIFont monospacedSystemFontOfSize:11 weight:UIFontWeightSemibold]; }
+ (UIFont *)monoFont { return [UIFont fontWithName:@"Menlo-Regular" size:13] ?: [UIFont monospacedSystemFontOfSize:13 weight:UIFontWeightRegular]; }
+ (UIFont *)monoSmallFont { return [UIFont fontWithName:@"Menlo-Regular" size:11] ?: [UIFont monospacedSystemFontOfSize:11 weight:UIFontWeightRegular]; }
+ (UIFont *)metricFont { return [UIFont fontWithName:@"Menlo-Bold" size:26] ?: [UIFont monospacedSystemFontOfSize:26 weight:UIFontWeightBold]; }

+ (NSAttributedString *)kicker:(NSString *)text color:(UIColor *)color {
    NSMutableParagraphStyle *style = [[NSMutableParagraphStyle alloc] init];
    style.lineBreakMode = NSLineBreakByTruncatingTail;
    NSDictionary *attrs = @{
        NSFontAttributeName: [self kickerFont],
        NSForegroundColorAttributeName: color ?: MoosColor(kMoosInk3),
        NSKernAttributeName: @1.4,
        NSParagraphStyleAttributeName: style,
    };
    return [[NSAttributedString alloc] initWithString:(text ?: @"").uppercaseString attributes:attrs];
}

#pragma mark - Conversation status / priority

+ (NSString *)conversationStatusLabel:(NSString *)status {
    NSString *value = [status lowercaseString];
    if ([value isEqualToString:@"open"]) return @"待回复";
    if ([value isEqualToString:@"pending"]) return @"等待客户";
    if ([value isEqualToString:@"resolved"]) return @"已解决";
    return status.length > 0 ? status : @"待回复";
}

+ (UIColor *)conversationStatusColor:(NSString *)status {
    NSString *value = [status lowercaseString];
    if ([value isEqualToString:@"pending"]) return MoosColor(kMoosGold);
    if ([value isEqualToString:@"resolved"]) return MoosColor(kMoosInk3);
    return MoosColor(kMoosForest);
}

+ (UIColor *)conversationStatusBackground:(NSString *)status {
    NSString *value = [status lowercaseString];
    if ([value isEqualToString:@"pending"]) return MoosColor(kMoosGoldSoft);
    if ([value isEqualToString:@"resolved"]) return MoosColor(kMoosForestSoft);
    return MoosColor(kMoosForestSoft);
}

+ (NSString *)priorityLabel:(NSString *)priority {
    NSString *value = [priority lowercaseString];
    if ([value isEqualToString:@"urgent"]) return @"紧急";
    if ([value isEqualToString:@"high"]) return @"高";
    if ([value isEqualToString:@"low"]) return @"低";
    return @"普通";
}

+ (UIColor *)priorityColor:(NSString *)priority {
    NSString *value = [priority lowercaseString];
    if ([value isEqualToString:@"urgent"]) return MoosColor(kMoosRed);
    if ([value isEqualToString:@"high"]) return MoosColor(kMoosCoral);
    if ([value isEqualToString:@"low"]) return MoosColor(kMoosInk4);
    return MoosColor(kMoosInk3);
}

+ (NSArray<NSDictionary *> *)priorityOptions {
    return @[
        @{ @"value": @"low", @"label": @"低" },
        @{ @"value": @"normal", @"label": @"普通" },
        @{ @"value": @"high", @"label": @"高" },
        @{ @"value": @"urgent", @"label": @"紧急" },
    ];
}

+ (NSArray<NSString *> *)commonTags {
    return @[ @"物流", @"退换货", @"发票", @"产品咨询", @"投诉", @"催单", @"VIP", @"已回访" ];
}

+ (NSString *)roleLabel:(NSString *)role {
    // The server stores display labels (e.g. "客服主管") for tenant members and
    // machine roles ("owner"/"admin"/"agent") for legacy rows.
    NSString *value = MoosTrimmed(role);
    if (value.length == 0) return @"成员";
    NSString *lower = value.lowercaseString;
    if ([lower isEqualToString:@"owner"]) return @"所有者";
    if ([lower isEqualToString:@"admin"]) return @"管理员";
    if ([lower isEqualToString:@"agent"]) return @"客服";
    return value;
}

+ (UIColor *)roleColor:(NSString *)role {
    NSString *lower = MoosTrimmed(role).lowercaseString;
    if ([lower isEqualToString:@"owner"] || [lower containsString:@"主管"] || [lower containsString:@"负责"]) {
        return MoosColor(kMoosForest);
    }
    if ([lower isEqualToString:@"admin"] || [lower containsString:@"管理"]) return MoosColor(kMoosCoral);
    return MoosColor(kMoosInk3);
}

#pragma mark - Channels

+ (NSString *)channelLabel:(NSString *)channel {
    NSString *value = [channel lowercaseString];
    if ([value isEqualToString:@"web"]) return @"网站聊天";
    if ([value isEqualToString:@"email"]) return @"邮件";
    if ([value isEqualToString:@"instagram"]) return @"Instagram";
    if ([value isEqualToString:@"whatsapp"]) return @"WhatsApp";
    if ([value isEqualToString:@"phone"]) return @"电话";
    if ([value isEqualToString:@"chat"]) return @"在线聊天";
    return channel.length > 0 ? channel : @"网站聊天";
}

+ (NSString *)channelSymbol:(NSString *)channel {
    NSString *value = [channel lowercaseString];
    if ([value isEqualToString:@"email"]) return @"envelope";
    if ([value isEqualToString:@"instagram"]) return @"camera";
    if ([value isEqualToString:@"whatsapp"]) return @"phone.bubble.left";
    if ([value isEqualToString:@"phone"]) return @"phone";
    return @"globe";
}

+ (NSString *)channelColorHex:(NSString *)channel {
    NSString *value = [channel lowercaseString];
    if ([value isEqualToString:@"email"]) return @"#B98B3E";
    if ([value isEqualToString:@"instagram"]) return @"#C46D45";
    if ([value isEqualToString:@"whatsapp"]) return @"#1F7A5A";
    return @"#3E6F8A";
}

#pragma mark - Plans / article status

+ (NSString *)planLabel:(NSString *)plan {
    NSString *value = MoosTrimmed(plan);
    if (value.length == 0) return @"";
    NSString *lower = value.lowercaseString;
    if ([lower isEqualToString:@"starter"] || [lower isEqualToString:@"free"]) return @"入门版";
    if ([lower isEqualToString:@"growth"] || [lower isEqualToString:@"pro"]) return @"成长版";
    if ([lower isEqualToString:@"scale"] || [lower isEqualToString:@"enterprise"]) return @"企业版";
    if ([lower isEqualToString:@"trial"]) return @"试用版";
    return value;
}

+ (NSString *)articleStatusLabel:(NSString *)status {
    return [[status lowercaseString] isEqualToString:@"published"] ? @"已发布" : @"草稿";
}

+ (UIColor *)articleStatusColor:(NSString *)status {
    return [[status lowercaseString] isEqualToString:@"published"] ? MoosColor(kMoosForest) : MoosColor(kMoosGold);
}

+ (UIColor *)articleStatusBackground:(NSString *)status {
    return [[status lowercaseString] isEqualToString:@"published"] ? MoosColor(kMoosForestSoft) : MoosColor(kMoosGoldSoft);
}

#pragma mark - Avatars

+ (UIColor *)avatarColorForHex:(NSString *)hex name:(NSString *)name {
    NSString *trimmed = MoosTrimmed(hex);
    if (trimmed.length > 0 && [trimmed rangeOfString:@"#"].location != NSNotFound) {
        BOOL valid = YES;
        NSString *digits = [trimmed hasPrefix:@"#"] ? [trimmed substringFromIndex:1] : trimmed;
        if (digits.length != 6 && digits.length != 3) valid = NO;
        NSCharacterSet *hexSet = [NSCharacterSet characterSetWithCharactersInString:@"0123456789abcdefABCDEF"];
        if (valid && [digits rangeOfCharacterFromSet:[hexSet invertedSet]].location != NSNotFound) valid = NO;
        if (valid) return MoosColorFromHex(trimmed, MoosColor(kMoosForest));
    }
    // Deterministic warm palette for contacts without an avatar color.
    static NSArray<NSNumber *> *palette = nil;
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{
        palette = @[ @0x1F4D3Eu, @0xC46D45u, @0x3E6F8Au, @0x8B7B3Eu, @0x9C5C6Eu, @0x4F6B57u, @0xB05A3Cu, @0x5E6472u ];
    });
    NSString *seed = name.length > 0 ? name : @"?";
    NSUInteger hash = 0;
    for (NSUInteger i = 0; i < seed.length; i++) {
        hash = (hash * 131 + [seed characterAtIndex:i]) % 1000003;
    }
    return MoosColor([palette[hash % palette.count] unsignedIntValue]);
}

+ (UIColor *)avatarInkForBackground:(UIColor *)background {
    CGFloat r = 0, g = 0, b = 0, a = 0;
    if (![background getRed:&r green:&g blue:&b alpha:&a]) return MoosColor(kMoosCard);
    // Perceived luminance; dark fills use cream ink and light fills use forest ink.
    CGFloat luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    return luminance > 0.62 ? MoosColor(kMoosForest) : MoosColor(0xFFFEFB);
}

#pragma mark - Tags

+ (NSArray<NSString *> *)parseTags:(NSString *)text {
    NSString *raw = text ?: @"";
    NSCharacterSet *separators = [NSCharacterSet characterSetWithCharactersInString:@",，、;；\n"];
    NSArray<NSString *> *parts = [raw componentsSeparatedByCharactersInSet:separators];
    NSMutableArray<NSString *> *out = [NSMutableArray array];
    NSMutableSet<NSString *> *seen = [NSMutableSet set];
    for (NSString *part in parts) {
        NSString *tag = [part stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
        if (tag.length == 0) continue;
        if (tag.length > 24) tag = [tag substringToIndex:24];
        if ([seen containsObject:tag.lowercaseString]) continue;
        [seen addObject:tag.lowercaseString];
        [out addObject:tag];
    }
    return [out copy];
}

+ (NSString *)joinTags:(NSArray<NSString *> *)tags {
    return [tags componentsJoinedByString:@"，"];
}

#pragma mark - Deltas

+ (NSString *)deltaTextForValue:(NSNumber *)value {
    if (value == nil || ![value isKindOfClass:[NSNumber class]]) return @"—";
    double number = [value doubleValue];
    if (isnan(number) || isinf(number)) return @"—";
    if (fabs(number) < 0.05) return @"0%";
    return [NSString stringWithFormat:@"%@%.1f%%", number > 0 ? @"+" : @"", number];
}

@end
