//
//  MoosCommon.m
//  MossDesk
//
//  Implementations of the shared formatting / date helpers declared in
//  MoosCommon.h. Pure Foundation — no UIKit layout code lives here.
//

#import "MoosCommon.h"

#pragma mark - ISO-8601 parsing

static NSISO8601DateFormatter *MoosISOFormatter(BOOL withFraction) {
    static NSISO8601DateFormatter *plain = nil;
    static NSISO8601DateFormatter *fraction = nil;
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{
        plain = [[NSISO8601DateFormatter alloc] init];
        plain.formatOptions = NSISO8601DateFormatWithInternetDateTime;
        fraction = [[NSISO8601DateFormatter alloc] init];
        fraction.formatOptions = NSISO8601DateFormatWithInternetDateTime | NSISO8601DateFormatWithFractionalSeconds;
    });
    return withFraction ? fraction : plain;
}

NSDate *MoosDateFromISO(id value) {
    if ([value isKindOfClass:[NSDate class]]) return (NSDate *)value;
    if ([value isKindOfClass:[NSNumber class]]) {
        double raw = [(NSNumber *)value doubleValue];
        if (raw <= 0) return nil;
        // Tolerate epoch seconds and epoch milliseconds.
        return [NSDate dateWithTimeIntervalSince1970:raw > 100000000000.0 ? raw / 1000.0 : raw];
    }
    if (![value isKindOfClass:[NSString class]]) return nil;
    NSString *text = [(NSString *)value stringByTrimmingCharactersInSet:
                      [NSCharacterSet whitespaceAndNewlineCharacterSet]];
    if (text.length == 0) return nil;
    NSDate *date = [MoosISOFormatter(YES) dateFromString:text];
    if (date == nil) date = [MoosISOFormatter(NO) dateFromString:text];
    if (date == nil) {
        // Fallback for "2026-01-02 03:04:05" style timestamps without a zone.
        static NSDateFormatter *fallback = nil;
        static dispatch_once_t onceToken;
        dispatch_once(&onceToken, ^{
            fallback = [[NSDateFormatter alloc] init];
            fallback.locale = [NSLocale localeWithLocaleIdentifier:@"en_US_POSIX"];
            fallback.dateFormat = @"yyyy-MM-dd HH:mm:ss";
            fallback.timeZone = [NSTimeZone localTimeZone];
        });
        date = [fallback dateFromString:text];
    }
    return date;
}

#pragma mark - Date formatting

static NSCalendar *MoosCalendar(void) {
    return [NSCalendar calendarWithIdentifier:NSCalendarIdentifierGregorian];
}

static NSDateFormatter *MoosFormatter(NSString *format) {
    NSDateFormatter *formatter = [[NSDateFormatter alloc] init];
    formatter.locale = [NSLocale localeWithLocaleIdentifier:@"zh_CN"];
    formatter.calendar = MoosCalendar();
    formatter.timeZone = [NSTimeZone localTimeZone];
    formatter.dateFormat = format;
    return formatter;
}

NSString *MoosFormatTimeHM(NSDate *date) {
    if (date == nil) return @"";
    return [MoosFormatter(@"HH:mm") stringFromDate:date];
}

NSString *MoosFormatListTime(NSDate *date) {
    if (date == nil) return @"";
    NSCalendar *cal = MoosCalendar();
    NSDate *now = [NSDate date];
    if ([cal isDate:date inSameDayAsDate:now]) {
        return [MoosFormatter(@"HH:mm") stringFromDate:date];
    }
    if ([cal isDate:date inSameDayAsDate:[cal dateByAddingUnit:NSCalendarUnitDay value:-1 toDate:now options:0]]) {
        return @"昨天";
    }
    if ([cal component:NSCalendarUnitYear fromDate:date] == [cal component:NSCalendarUnitYear fromDate:now]) {
        return [MoosFormatter(@"M/d") stringFromDate:date];
    }
    return [MoosFormatter(@"yyyy/M/d") stringFromDate:date];
}

NSString *MoosFormatDayTitle(NSDate *date) {
    if (date == nil) return @"";
    NSCalendar *cal = MoosCalendar();
    NSDate *now = [NSDate date];
    if ([cal isDate:date inSameDayAsDate:now]) return @"今天";
    if ([cal isDate:date inSameDayAsDate:[cal dateByAddingUnit:NSCalendarUnitDay value:-1 toDate:now options:0]]) {
        return @"昨天";
    }
    if ([cal component:NSCalendarUnitYear fromDate:date] == [cal component:NSCalendarUnitYear fromDate:now]) {
        return [MoosFormatter(@"M月d日") stringFromDate:date];
    }
    return [MoosFormatter(@"yyyy年M月d日") stringFromDate:date];
}

NSString *MoosFormatDateTime(NSDate *date) {
    if (date == nil) return @"";
    return [MoosFormatter(@"yyyy-MM-dd HH:mm") stringFromDate:date];
}

NSString *MoosFormatRelative(NSDate *date) {
    if (date == nil) return @"";
    NSTimeInterval delta = [[NSDate date] timeIntervalSinceDate:date];
    if (delta < 60) return @"刚刚";
    if (delta < 3600) return [NSString stringWithFormat:@"%ld 分钟前", (long)(delta / 60)];
    if (delta < 86400) return [NSString stringWithFormat:@"%ld 小时前", (long)(delta / 3600)];
    NSCalendar *cal = MoosCalendar();
    NSDate *now = [NSDate date];
    if ([cal isDate:date inSameDayAsDate:[cal dateByAddingUnit:NSCalendarUnitDay value:-1 toDate:now options:0]]) {
        return @"昨天";
    }
    if ([cal component:NSCalendarUnitYear fromDate:date] == [cal component:NSCalendarUnitYear fromDate:now]) {
        return [MoosFormatter(@"M月d日") stringFromDate:date];
    }
    return [MoosFormatter(@"yyyy年M月d日") stringFromDate:date];
}

NSString *MoosFormatShortDate(NSString *isoDay) {
    NSDate *date = MoosDateFromISO(isoDay);
    if (date == nil) return MoosString(isoDay);
    return [MoosFormatter(@"M/d") stringFromDate:date];
}

#pragma mark - Numbers

NSString *MoosFormatNumber(long long value) {
    static NSNumberFormatter *formatter = nil;
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{
        formatter = [[NSNumberFormatter alloc] init];
        formatter.numberStyle = NSNumberFormatterDecimalStyle;
        formatter.locale = [NSLocale localeWithLocaleIdentifier:@"zh_CN"];
        formatter.usesGroupingSeparator = YES;
    });
    NSString *out = [formatter stringFromNumber:@(value)];
    return out.length > 0 ? out : [NSString stringWithFormat:@"%lld", value];
}

NSString *MoosFormatCompact(long long value) {
    double absValue = fabs((double)value);
    if (absValue < 10000) return MoosFormatNumber(value);
    if (absValue < 1000000) {
        double k = (double)value / 1000.0;
        return [NSString stringWithFormat:@"%@k", k >= 100 ? [NSString stringWithFormat:@"%.0f", k] : [NSString stringWithFormat:@"%.1f", k]];
    }
    return [NSString stringWithFormat:@"%.1fM", (double)value / 1000000.0];
}

NSString *MoosFormatSeconds(double seconds) {
    if (seconds <= 0 || isnan(seconds) || isinf(seconds)) return @"—";
    long long total = llround(seconds);
    if (total < 60) return [NSString stringWithFormat:@"%lld 秒", total];
    if (total < 3600) {
        long long minutes = total / 60;
        long long secs = total % 60;
        return secs > 0 ? [NSString stringWithFormat:@"%lld 分 %lld 秒", minutes, secs]
                        : [NSString stringWithFormat:@"%lld 分钟", minutes];
    }
    long long hours = total / 3600;
    long long minutes = (total % 3600) / 60;
    return minutes > 0 ? [NSString stringWithFormat:@"%lld 小时 %lld 分", hours, minutes]
                       : [NSString stringWithFormat:@"%lld 小时", hours];
}

NSString *MoosFormatFileSize(long long bytes) {
    if (bytes < 1024) return [NSString stringWithFormat:@"%lld B", bytes];
    double value = (double)bytes / 1024.0;
    if (value < 1024) return [NSString stringWithFormat:@"%.1f KB", value];
    value /= 1024.0;
    return [NSString stringWithFormat:@"%.1f MB", value];
}

NSString *MoosFormatPercent(double fraction) {
    if (isnan(fraction) || isinf(fraction)) return @"—";
    return [NSString stringWithFormat:@"%ld%%", (long)llround(fraction * 100.0)];
}

NSString *MoosInitialForName(NSString *name) {
    NSString *text = [name stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
    if (text.length == 0) return @"?";
    // Prefer a Latin initial when the name starts with ASCII, otherwise the
    // first CJK character (or any grapheme cluster).
    unichar first = [text characterAtIndex:0];
    if (first < 0x80) {
        NSString *ascii = [[text substringToIndex:1] uppercaseString];
        return ascii;
    }
    NSRange range = [text rangeOfComposedCharacterSequenceAtIndex:0];
    return [text substringWithRange:range];
}

UIColor *MoosColorFromHex(NSString *hex, UIColor *fallback) {
    NSString *text = [(hex ?: @"") stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
    if ([text hasPrefix:@"#"]) text = [text substringFromIndex:1];
    if (text.length == 3) {
        text = [NSString stringWithFormat:@"%@%@%@%@%@%@",
                [text substringWithRange:NSMakeRange(0, 1)], [text substringWithRange:NSMakeRange(0, 1)],
                [text substringWithRange:NSMakeRange(1, 1)], [text substringWithRange:NSMakeRange(1, 1)],
                [text substringWithRange:NSMakeRange(2, 1)], [text substringWithRange:NSMakeRange(2, 1)]];
    }
    if (text.length != 6) return fallback ?: MoosColor(kMoosInk3);
    unsigned int rgb = 0;
    NSScanner *scanner = [NSScanner scannerWithString:text];
    if (![scanner scanHexInt:&rgb]) return fallback ?: MoosColor(kMoosInk3);
    return MoosColor(rgb);
}
