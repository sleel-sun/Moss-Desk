//
//  MoosMarkdown.m
//  MossDesk
//
//  Native Markdown parser + self-sizing view. See MoosMarkdown.h for the
//  supported syntax and the design-system mapping.
//

#import "MoosMarkdown.h"
#import "MoosCommon.h"
#import "MoosTheme.h"

NS_ASSUME_NONNULL_BEGIN

CGFloat const MoosMarkdownBodyFontSize = 15.0;
CGFloat const MoosMarkdownHeading1FontSize = 21.0;
CGFloat const MoosMarkdownHeading2FontSize = 19.0;
CGFloat const MoosMarkdownHeading3FontSize = 17.0;
CGFloat const MoosMarkdownCodeFontSize = 12.5;

#pragma mark - Fonts

typedef struct {
    CGFloat size;
    BOOL bold;
    BOOL italic;
    BOOL mono;
} MoosMDFontSpec;

static UIFont *MoosMDFontForSpec(MoosMDFontSpec spec) {
    if (spec.mono) {
        NSString *name = spec.bold ? @"Menlo-Bold" : @"Menlo-Regular";
        UIFont *font = [UIFont fontWithName:name size:spec.size];
        if (font != nil) return font;
        return [UIFont monospacedSystemFontOfSize:spec.size weight:spec.bold ? UIFontWeightBold : UIFontWeightRegular];
    }
    UIFont *base = [UIFont systemFontOfSize:spec.size weight:spec.bold ? UIFontWeightBold : UIFontWeightRegular];
    if (!spec.italic) return base;
    UIFontDescriptor *descriptor = base.fontDescriptor;
    UIFontDescriptorSymbolicTraits traits = descriptor.symbolicTraits;
    traits |= UIFontDescriptorTraitItalic;
    if (spec.bold) traits |= UIFontDescriptorTraitBold;
    UIFontDescriptor *italicDescriptor = [descriptor fontDescriptorWithSymbolicTraits:traits];
    if (italicDescriptor != nil) {
        UIFont *italicFont = [UIFont fontWithDescriptor:italicDescriptor size:spec.size];
        if (italicFont != nil) return italicFont;
    }
    return [UIFont italicSystemFontOfSize:spec.size];
}

static NSDictionary<NSAttributedStringKey, id> *MoosMDAttributes(MoosMDFontSpec spec, UIColor *color, NSParagraphStyle * _Nullable para, NSDictionary<NSAttributedStringKey, id> * _Nullable extra) {
    NSMutableDictionary<NSAttributedStringKey, id> *attrs = [NSMutableDictionary dictionary];
    attrs[NSFontAttributeName] = MoosMDFontForSpec(spec);
    attrs[NSForegroundColorAttributeName] = color;
    if (para != nil) attrs[NSParagraphStyleAttributeName] = para;
    if (extra != nil) [attrs addEntriesFromDictionary:extra];
    return attrs;
}

static NSMutableParagraphStyle *MoosMDParagraphStyle(CGFloat lineSpacing, CGFloat paragraphSpacing, CGFloat headIndent, CGFloat firstLineHeadIndent) {
    NSMutableParagraphStyle *p = [[NSMutableParagraphStyle alloc] init];
    p.lineSpacing = lineSpacing;
    p.paragraphSpacing = paragraphSpacing;
    p.headIndent = headIndent;
    p.firstLineHeadIndent = firstLineHeadIndent;
    p.alignment = NSTextAlignmentLeft;
    p.lineBreakMode = NSLineBreakByWordWrapping;
    return p;
}

#pragma mark - Block model

typedef NS_ENUM(NSInteger, MoosMDBlockKind) {
    MoosMDBlockKindParagraph = 0,
    MoosMDBlockKindHeading,
    MoosMDBlockKindCode,
    MoosMDBlockKindQuote,
    MoosMDBlockKindList,
    MoosMDBlockKindRule,
};

@interface MoosMDBlock : NSObject
@property (nonatomic, assign) MoosMDBlockKind kind;
@property (nonatomic, assign) NSInteger level;
@property (nonatomic, copy) NSString *text;
@property (nonatomic, copy) NSArray<NSDictionary *> *items;
@end

@implementation MoosMDBlock
- (instancetype)init {
    self = [super init];
    if (self) {
        _text = @"";
        _items = @[];
    }
    return self;
}
@end

static MoosMDBlock *MoosMDMakeBlock(MoosMDBlockKind kind) {
    MoosMDBlock *block = [[MoosMDBlock alloc] init];
    block.kind = kind;
    return block;
}

#pragma mark - Line scanners

static BOOL MoosMDIsBlank(NSString *line) {
    return [[line stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]] length] == 0;
}

static BOOL MoosMDFenceOpen(NSString *line) {
    NSString *trimmed = [line stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceCharacterSet]];
    return [trimmed hasPrefix:@"```"] || [trimmed hasPrefix:@"~~~"];
}

static BOOL MoosMDFenceClose(NSString *line) {
    NSString *trimmed = [line stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceCharacterSet]];
    if (trimmed.length < 3) return NO;
    unichar marker = [trimmed characterAtIndex:0];
    if (marker != '`' && marker != '~') return NO;
    for (NSUInteger i = 0; i < trimmed.length; i++) {
        if ([trimmed characterAtIndex:i] != marker) return NO;
    }
    return YES;
}

/// Returns 1…3 for `#`…`###` (levels 4–6 collapse to 3), 0 when the line is not
/// a heading. The optional closing `###` sequence is stripped.
static NSInteger MoosMDHeadingLevel(NSString *line, NSString * _Nullable * _Nullable outText) {
    NSUInteger len = line.length;
    NSUInteger i = 0;
    while (i < len && [line characterAtIndex:i] == ' ') i++;
    if (i > 3) return 0;
    NSUInteger hashes = 0;
    while (i + hashes < len && [line characterAtIndex:i + hashes] == '#') hashes++;
    if (hashes == 0) return 0;
    NSUInteger after = i + hashes;
    if (after < len) {
        unichar c = [line characterAtIndex:after];
        if (c != ' ' && c != '\t') return 0;
    }
    NSString *rest = after < len ? [line substringFromIndex:after] : @"";
    rest = [rest stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceCharacterSet]];
    NSInteger end = (NSInteger)rest.length;
    while (end > 0 && [rest characterAtIndex:(NSUInteger)(end - 1)] == '#') end--;
    if (end < (NSInteger)rest.length) {
        if (end == 0) {
            rest = @"";
        } else if ([[NSCharacterSet whitespaceCharacterSet] characterIsMember:[rest characterAtIndex:(NSUInteger)(end - 1)]]) {
            rest = [[rest substringToIndex:(NSUInteger)end] stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceCharacterSet]];
        }
    }
    if (outText != NULL) *outText = rest;
    return (NSInteger)MIN(hashes, (NSUInteger)3);
}

static BOOL MoosMDIsRule(NSString *line) {
    NSString *trimmed = [line stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceCharacterSet]];
    if (trimmed.length < 3) return NO;
    unichar marker = [trimmed characterAtIndex:0];
    if (marker != '-' && marker != '*' && marker != '_') return NO;
    NSInteger count = 0;
    for (NSUInteger i = 0; i < trimmed.length; i++) {
        unichar c = [trimmed characterAtIndex:i];
        if (c == marker) count++;
        else if (c == ' ' || c == '\t') continue;
        else return NO;
    }
    return count >= 3;
}

static BOOL MoosMDQuoteLine(NSString *line, NSString * _Nullable * _Nullable outRest) {
    NSUInteger len = line.length;
    NSUInteger i = 0;
    while (i < len && i < 3 && [line characterAtIndex:i] == ' ') i++;
    if (i >= len || [line characterAtIndex:i] != '>') return NO;
    i++;
    if (i < len && [line characterAtIndex:i] == ' ') i++;
    if (outRest != NULL) *outRest = i < len ? [line substringFromIndex:i] : @"";
    return YES;
}

static BOOL MoosMDListItem(NSString *line, NSDictionary * _Nullable * _Nullable outItem) {
    NSUInteger len = line.length;
    NSUInteger i = 0;
    NSUInteger indentSpaces = 0;
    while (i < len) {
        unichar c = [line characterAtIndex:i];
        if (c == ' ') {
            indentSpaces++;
            i++;
        } else if (c == '\t') {
            indentSpaces += 4;
            i++;
        } else {
            break;
        }
    }
    if (i >= len) return NO;
    unichar marker = [line characterAtIndex:i];
    BOOL ordered = NO;
    NSInteger number = 0;
    NSUInteger after = 0;
    if (marker == '-' || marker == '*' || marker == '+') {
        after = i + 1;
    } else if (marker >= '0' && marker <= '9') {
        NSUInteger digits = 0;
        NSInteger value = 0;
        while (i + digits < len) {
            unichar d = [line characterAtIndex:i + digits];
            if (d < '0' || d > '9') break;
            if (digits < 6) value = value * 10 + (NSInteger)(d - '0');
            digits++;
        }
        if (digits == 0 || digits > 9 || i + digits >= len) return NO;
        unichar delimiter = [line characterAtIndex:i + digits];
        if (delimiter != '.' && delimiter != ')') return NO;
        ordered = YES;
        number = value;
        after = i + digits + 1;
    } else {
        return NO;
    }
    if (after >= len) return NO;
    unichar space = [line characterAtIndex:after];
    if (space != ' ' && space != '\t') return NO;
    NSUInteger textStart = after + 1;
    while (textStart < len && [line characterAtIndex:textStart] == ' ') textStart++;
    NSString *text = textStart < len ? [line substringFromIndex:textStart] : @"";
    if (outItem != NULL) {
        *outItem = @{
            @"text": text,
            @"ordered": @(ordered),
            @"number": @(number),
            @"indent": @(MIN(indentSpaces / 2, (NSUInteger)3)),
        };
    }
    return YES;
}

static BOOL MoosMDLineStartsBlock(NSString *line) {
    if (MoosMDFenceOpen(line)) return YES;
    if (MoosMDHeadingLevel(line, NULL) > 0) return YES;
    if (MoosMDIsRule(line)) return YES;
    if (MoosMDQuoteLine(line, NULL)) return YES;
    if (MoosMDListItem(line, NULL)) return YES;
    return NO;
}

#pragma mark - Block parser

static NSString *MoosMDNormalize(NSString * _Nullable raw) {
    if (raw == nil || raw.length == 0) return @"";
    NSString *text = raw;
    if ([text rangeOfString:@"\r"].location != NSNotFound) {
        text = [text stringByReplacingOccurrencesOfString:@"\r\n" withString:@"\n"];
        text = [text stringByReplacingOccurrencesOfString:@"\r" withString:@"\n"];
    }
    return text;
}

static NSArray<MoosMDBlock *> *MoosMDBlocksFromMarkdown(NSString * _Nullable markdown) {
    NSString *source = MoosMDNormalize(markdown);
    if (source.length == 0) return @[];
    NSArray<NSString *> *lines = [source componentsSeparatedByString:@"\n"];
    NSMutableArray<MoosMDBlock *> *blocks = [NSMutableArray array];
    NSUInteger count = lines.count;
    NSUInteger i = 0;
    while (i < count) {
        NSString *line = lines[i];
        if (MoosMDIsBlank(line)) {
            i++;
            continue;
        }

        // Fenced code block.
        if (MoosMDFenceOpen(line)) {
            i++;
            NSMutableArray<NSString *> *codeLines = [NSMutableArray array];
            while (i < count && !MoosMDFenceClose(lines[i])) {
                [codeLines addObject:lines[i]];
                i++;
            }
            if (i < count) i++; // consume the closing fence
            MoosMDBlock *block = MoosMDMakeBlock(MoosMDBlockKindCode);
            block.text = [codeLines componentsJoinedByString:@"\n"];
            [blocks addObject:block];
            continue;
        }

        // Heading.
        NSString *headingText = nil;
        NSInteger level = MoosMDHeadingLevel(line, &headingText);
        if (level > 0) {
            if (headingText.length > 0) {
                MoosMDBlock *block = MoosMDMakeBlock(MoosMDBlockKindHeading);
                block.level = level;
                block.text = headingText;
                [blocks addObject:block];
            }
            i++;
            continue;
        }

        // Horizontal rule (checked before lists so "- - -" is a rule).
        if (MoosMDIsRule(line)) {
            [blocks addObject:MoosMDMakeBlock(MoosMDBlockKindRule)];
            i++;
            continue;
        }

        // Blockquote: consecutive `>` lines.
        NSString *quoteRest = nil;
        if (MoosMDQuoteLine(line, &quoteRest)) {
            NSMutableArray<NSString *> *quoteLines = [NSMutableArray array];
            while (i < count) {
                NSString *rest = nil;
                if (!MoosMDQuoteLine(lines[i], &rest)) break;
                [quoteLines addObject:rest];
                i++;
            }
            while (quoteLines.count > 0 && MoosMDIsBlank(quoteLines.firstObject)) {
                [quoteLines removeObjectAtIndex:0];
            }
            while (quoteLines.count > 0 && MoosMDIsBlank(quoteLines.lastObject)) {
                [quoteLines removeLastObject];
            }
            if (quoteLines.count > 0) {
                MoosMDBlock *block = MoosMDMakeBlock(MoosMDBlockKindQuote);
                block.text = [quoteLines componentsJoinedByString:@"\n"];
                [blocks addObject:block];
            }
            continue;
        }

        // List: consecutive list items.
        NSDictionary *firstItem = nil;
        if (MoosMDListItem(line, &firstItem)) {
            NSMutableArray<NSDictionary *> *items = [NSMutableArray array];
            while (i < count) {
                NSDictionary *item = nil;
                if (!MoosMDListItem(lines[i], &item)) break;
                [items addObject:item];
                i++;
            }
            MoosMDBlock *block = MoosMDMakeBlock(MoosMDBlockKindList);
            block.items = items;
            [blocks addObject:block];
            continue;
        }

        // Paragraph: until a blank line or the start of another block.
        NSMutableArray<NSString *> *paragraphLines = [NSMutableArray array];
        while (i < count) {
            NSString *current = lines[i];
            if (MoosMDIsBlank(current)) break;
            if (paragraphLines.count > 0 && MoosMDLineStartsBlock(current)) break;
            [paragraphLines addObject:current];
            i++;
        }
        if (paragraphLines.count > 0) {
            MoosMDBlock *block = MoosMDMakeBlock(MoosMDBlockKindParagraph);
            block.text = [paragraphLines componentsJoinedByString:@"\n"];
            [blocks addObject:block];
        }
    }
    return blocks;
}

#pragma mark - Inline parser

static BOOL MoosMDIsWhitespace(unichar c) {
    return c == ' ' || c == '\t' || c == '\n' || c == '\r';
}

static BOOL MoosMDIsAlphanumeric(unichar c) {
    return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9');
}

static NSURL * _Nullable MoosMDURLFromString(NSString *raw) {
    NSString *text = [raw stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
    if (text.length == 0) return nil;
    if ([text hasPrefix:@"//"]) {
        text = [@"https:" stringByAppendingString:text];
    }
    NSString *lower = text.lowercaseString;
    if (![lower hasPrefix:@"http://"] && ![lower hasPrefix:@"https://"] && ![lower hasPrefix:@"mailto:"] && ![lower hasPrefix:@"tel:"]) {
        text = [@"https://" stringByAppendingString:text];
    }
    NSURL *url = [NSURL URLWithString:text];
    if (url == nil) {
        NSString *encoded = [text stringByAddingPercentEncodingWithAllowedCharacters:[NSCharacterSet URLFragmentAllowedCharacterSet]];
        if (encoded.length > 0) url = [NSURL URLWithString:encoded];
    }
    if (url == nil || url.scheme.length == 0) return nil;
    return url;
}

static void MoosMDAppendText(NSMutableAttributedString *out, NSString *text, MoosMDFontSpec spec, UIColor *color, NSParagraphStyle *para) {
    if (text.length == 0) return;
    [out appendAttributedString:[[NSAttributedString alloc] initWithString:text attributes:MoosMDAttributes(spec, color, para, nil)]];
}

static void MoosMDParseInline(NSMutableAttributedString *out, NSString *source, MoosMDFontSpec spec, UIColor *color, NSParagraphStyle *para);

static void MoosMDAppendLink(NSMutableAttributedString *out, NSString *label, NSURL *url, MoosMDFontSpec spec, UIColor *color, NSParagraphStyle *para) {
    NSMutableAttributedString *inner = [[NSMutableAttributedString alloc] init];
    MoosMDParseInline(inner, label.length > 0 ? label : url.absoluteString, spec, color, para);
    if (inner.length == 0) return;
    [inner addAttributes:@{
        NSLinkAttributeName: url,
        NSForegroundColorAttributeName: MoosColor(kMoosForest),
        NSUnderlineStyleAttributeName: @(NSUnderlineStyleSingle),
    } range:NSMakeRange(0, inner.length)];
    [out appendAttributedString:inner];
}


/// Parses `[label](target)` starting at `openBracket` (which must point at `[`).
/// Returns YES and, on success, the label text, the resolved URL and the index
/// just past the closing `)`. Bracket/paren nesting and optional `<url>` / title
/// forms are tolerated; newlines inside the target are rejected.
static BOOL MoosMDLinkAt(NSString *source, NSUInteger openBracket, NSString * _Nullable * _Nullable outLabel, NSURL * _Nullable * _Nullable outURL, NSUInteger * _Nullable outEnd) {
    NSUInteger len = source.length;
    if (openBracket >= len || [source characterAtIndex:openBracket] != '[') return NO;
    NSInteger depth = 0;
    NSInteger closeBracket = -1;
    for (NSUInteger j = openBracket; j < len; j++) {
        unichar ch = [source characterAtIndex:j];
        if (ch == '\\') {
            j++;
            continue;
        }
        if (ch == '[') {
            depth++;
        } else if (ch == ']') {
            depth--;
            if (depth == 0) {
                closeBracket = (NSInteger)j;
                break;
            }
        }
    }
    if (closeBracket < 0) return NO;
    NSUInteger parenStart = (NSUInteger)closeBracket + 1;
    if (parenStart >= len || [source characterAtIndex:parenStart] != '(') return NO;
    NSInteger parenDepth = 0;
    NSInteger closeParen = -1;
    for (NSUInteger j = parenStart; j < len; j++) {
        unichar ch = [source characterAtIndex:j];
        if (ch == '(') {
            parenDepth++;
        } else if (ch == ')') {
            parenDepth--;
            if (parenDepth == 0) {
                closeParen = (NSInteger)j;
                break;
            }
        } else if (ch == '\n') {
            break;
        }
    }
    if (closeParen < 0) return NO;

    NSString *label = [source substringWithRange:NSMakeRange(openBracket + 1, (NSUInteger)closeBracket - openBracket - 1)];
    NSString *target = [source substringWithRange:NSMakeRange(parenStart + 1, (NSUInteger)closeParen - parenStart - 1)];
    target = [target stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceCharacterSet]];
    if ([target hasPrefix:@"<"] && [target rangeOfString:@">"].location != NSNotFound) {
        NSRange r = [target rangeOfString:@">"];
        target = [target substringWithRange:NSMakeRange(1, r.location - 1)];
    } else {
        NSRange ws = [target rangeOfCharacterFromSet:[NSCharacterSet whitespaceCharacterSet]];
        if (ws.location != NSNotFound) target = [target substringToIndex:ws.location];
    }
    NSURL *url = MoosMDURLFromString(target);
    if (url == nil) return NO;
    if (outLabel != NULL) *outLabel = label;
    if (outURL != NULL) *outURL = url;
    if (outEnd != NULL) *outEnd = (NSUInteger)closeParen + 1;
    return YES;
}

static void MoosMDParseInline(NSMutableAttributedString *out, NSString *source, MoosMDFontSpec spec, UIColor *color, NSParagraphStyle *para) {
    NSUInteger len = source.length;
    if (len == 0) return;
    NSMutableString *run = [NSMutableString string];
    NSUInteger i = 0;

    while (i < len) {
        unichar c = [source characterAtIndex:i];

        // Backslash escapes.
        if (c == '\\' && i + 1 < len) {
            unichar next = [source characterAtIndex:i + 1];
            if (next == '\\' || next == '*' || next == '_' || next == '`' || next == '[' || next == ']' || next == '(' || next == ')' || next == '#' || next == '>' || next == '-' || next == '+' || next == '.' || next == '!' || next == '~') {
                [run appendFormat:@"%C", next];
                i += 2;
                continue;
            }
        }

        // Inline code span.
        if (c == '`') {
            NSUInteger ticks = 0;
            while (i + ticks < len && [source characterAtIndex:i + ticks] == '`') ticks++;
            NSUInteger search = i + ticks;
            NSInteger closeStart = -1;
            while (search < len) {
                if ([source characterAtIndex:search] == '`') {
                    NSUInteger runLen = 0;
                    while (search + runLen < len && [source characterAtIndex:search + runLen] == '`') runLen++;
                    if (runLen == ticks) {
                        closeStart = (NSInteger)search;
                        break;
                    }
                    search += runLen;
                } else {
                    search++;
                }
            }
            if (closeStart >= 0) {
                if (run.length > 0) {
                    MoosMDAppendText(out, run, spec, color, para);
                    [run setString:@""];
                }
                NSString *code = [source substringWithRange:NSMakeRange(i + ticks, (NSUInteger)closeStart - (i + ticks))];
                code = [code stringByReplacingOccurrencesOfString:@"\n" withString:@" "];
                if (code.length >= 2 && [code hasPrefix:@" "] && [code hasSuffix:@" "]) {
                    NSString *trimmed = [code stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceCharacterSet]];
                    if (trimmed.length > 0) code = [code substringWithRange:NSMakeRange(1, code.length - 2)];
                }
                MoosMDFontSpec codeSpec = spec;
                codeSpec.mono = YES;
                codeSpec.size = spec.size >= 16.0 ? 14.0 : 13.0;
                NSDictionary<NSAttributedStringKey, id> *attrs = MoosMDAttributes(codeSpec, MoosColor(kMoosForest), para, @{
                    NSBackgroundColorAttributeName: MoosColor(kMoosForestSoft),
                });
                NSString *padded = [NSString stringWithFormat:@"\u2009%@\u2009", code];
                [out appendAttributedString:[[NSAttributedString alloc] initWithString:padded attributes:attrs]];
                i = (NSUInteger)closeStart + ticks;
                continue;
            }
            [run appendString:[source substringWithRange:NSMakeRange(i, ticks)]];
            i += ticks;
            continue;
        }

        // Image syntax `![alt](url)` — rendered as a link labelled with the alt text.
        if (c == '!' && i + 1 < len && [source characterAtIndex:i + 1] == '[') {
            NSString *alt = nil;
            NSURL *url = nil;
            NSUInteger end = i;
            if (MoosMDLinkAt(source, i + 1, &alt, &url, &end)) {
                if (run.length > 0) {
                    MoosMDAppendText(out, run, spec, color, para);
                    [run setString:@""];
                }
                MoosMDAppendLink(out, alt ?: @"", url, spec, color, para);
                i = end;
                continue;
            }
        }

        // Link `[label](url)`.
        if (c == '[') {
            NSString *label = nil;
            NSURL *url = nil;
            NSUInteger end = i;
            if (MoosMDLinkAt(source, i, &label, &url, &end)) {
                if (run.length > 0) {
                    MoosMDAppendText(out, run, spec, color, para);
                    [run setString:@""];
                }
                MoosMDAppendLink(out, label ?: @"", url, spec, color, para);
                i = end;
                continue;
            }
            [run appendString:@"["];
            i++;
            continue;
        }

        // Autolink `<https://…>`.
        if (c == '<') {
            NSRange close = [source rangeOfString:@">" options:0 range:NSMakeRange(i + 1, len - i - 1)];
            if (close.location != NSNotFound) {
                NSString *inside = [source substringWithRange:NSMakeRange(i + 1, close.location - i - 1)];
                NSString *lower = inside.lowercaseString;
                if (([lower hasPrefix:@"http://"] || [lower hasPrefix:@"https://"] || [lower hasPrefix:@"mailto:"]) &&
                    [inside rangeOfCharacterFromSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]].location == NSNotFound) {
                    NSURL *url = MoosMDURLFromString(inside);
                    if (url != nil) {
                        if (run.length > 0) {
                            MoosMDAppendText(out, run, spec, color, para);
                            [run setString:@""];
                        }
                        NSDictionary<NSAttributedStringKey, id> *attrs = MoosMDAttributes(spec, MoosColor(kMoosForest), para, @{
                            NSLinkAttributeName: url,
                            NSUnderlineStyleAttributeName: @(NSUnderlineStyleSingle),
                        });
                        [out appendAttributedString:[[NSAttributedString alloc] initWithString:inside attributes:attrs]];
                        i = close.location + 1;
                        continue;
                    }
                }
            }
            [run appendString:@"<"];
            i++;
            continue;
        }

        // Bare URL.
        if ((c == 'h' || c == 'H') && i + 7 <= len) {
            NSString *prefix = [[source substringWithRange:NSMakeRange(i, MIN(len - i, (NSUInteger)8))] lowercaseString];
            BOOL isHTTP = [prefix hasPrefix:@"http://"] || [prefix hasPrefix:@"https://"];
            BOOL leftBoundary = (i == 0) || MoosMDIsWhitespace([source characterAtIndex:i - 1]) || [source characterAtIndex:i - 1] == '(';
            if (isHTTP && leftBoundary) {
                NSUInteger j = i;
                while (j < len) {
                    unichar ch = [source characterAtIndex:j];
                    if (MoosMDIsWhitespace(ch) || ch == '<' || ch == '>' || ch == '"' || ch == '\'' ||
                        ch == 0xFF0C || ch == 0x3002 || ch == 0xFF1B || ch == 0xFF1A || ch == 0xFF01 || ch == 0xFF1F || ch == 0x3001 || ch == 0xFF09 || ch == 0x3011) break;
                    j++;
                }
                while (j > i) {
                    unichar last = [source characterAtIndex:j - 1];
                    if (last == '.' || last == ',' || last == ';' || last == ':' || last == '!' || last == '?') {
                        j--;
                    } else if (last == ')') {
                        NSString *candidate = [source substringWithRange:NSMakeRange(i, j - i)];
                        NSInteger opens = 0;
                        NSInteger closes = 0;
                        for (NSUInteger k = 0; k < candidate.length; k++) {
                            unichar cc = [candidate characterAtIndex:k];
                            if (cc == '(') opens++;
                            else if (cc == ')') closes++;
                        }
                        if (closes > opens) j--;
                        else break;
                    } else {
                        break;
                    }
                }
                if (j > i) {
                    NSString *urlText = [source substringWithRange:NSMakeRange(i, j - i)];
                    NSURL *url = MoosMDURLFromString(urlText);
                    if (url != nil) {
                        if (run.length > 0) {
                            MoosMDAppendText(out, run, spec, color, para);
                            [run setString:@""];
                        }
                        NSDictionary<NSAttributedStringKey, id> *attrs = MoosMDAttributes(spec, MoosColor(kMoosForest), para, @{
                            NSLinkAttributeName: url,
                            NSUnderlineStyleAttributeName: @(NSUnderlineStyleSingle),
                        });
                        [out appendAttributedString:[[NSAttributedString alloc] initWithString:urlText attributes:attrs]];
                        i = j;
                        continue;
                    }
                }
            }
        }

        // ***bold italic*** / ___bold italic___.
        if ((c == '*' || c == '_') && i + 2 < len && [source characterAtIndex:i + 1] == c && [source characterAtIndex:i + 2] == c) {
            NSString *delimiter = c == '*' ? @"***" : @"___";
            NSRange close = [source rangeOfString:delimiter options:0 range:NSMakeRange(i + 3, len - i - 3)];
            if (close.location != NSNotFound && close.location > i + 3) {
                if (run.length > 0) {
                    MoosMDAppendText(out, run, spec, color, para);
                    [run setString:@""];
                }
                MoosMDFontSpec innerSpec = spec;
                innerSpec.bold = YES;
                innerSpec.italic = YES;
                MoosMDParseInline(out, [source substringWithRange:NSMakeRange(i + 3, close.location - i - 3)], innerSpec, color, para);
                i = close.location + 3;
                continue;
            }
        }

        // **bold** / __bold__.
        if ((c == '*' || c == '_') && i + 1 < len && [source characterAtIndex:i + 1] == c) {
            if (i + 2 < len && !MoosMDIsWhitespace([source characterAtIndex:i + 2])) {
                NSString *delimiter = c == '*' ? @"**" : @"__";
                NSRange search = NSMakeRange(i + 2, len - i - 2);
                NSRange close = [source rangeOfString:delimiter options:0 range:search];
                while (close.location != NSNotFound) {
                    BOOL validBefore = close.location > i + 2 && !MoosMDIsWhitespace([source characterAtIndex:close.location - 1]);
                    BOOL validAfter = !(c == '_') || close.location + 2 >= len || !MoosMDIsAlphanumeric([source characterAtIndex:close.location + 2]);
                    if (validBefore && validAfter) break;
                    NSUInteger next = close.location + 2;
                    if (next >= len) {
                        close = NSMakeRange(NSNotFound, 0);
                        break;
                    }
                    close = [source rangeOfString:delimiter options:0 range:NSMakeRange(next, len - next)];
                }
                if (close.location != NSNotFound && close.location > i + 2) {
                    if (run.length > 0) {
                        MoosMDAppendText(out, run, spec, color, para);
                        [run setString:@""];
                    }
                    MoosMDFontSpec innerSpec = spec;
                    innerSpec.bold = YES;
                    MoosMDParseInline(out, [source substringWithRange:NSMakeRange(i + 2, close.location - i - 2)], innerSpec, color, para);
                    i = close.location + 2;
                    continue;
                }
            }
        }

        // *italic* / _italic_.
        if (c == '*' || c == '_') {
            BOOL underscore = (c == '_');
            BOOL canOpen = i + 1 < len && !MoosMDIsWhitespace([source characterAtIndex:i + 1]);
            if (underscore && i > 0 && MoosMDIsAlphanumeric([source characterAtIndex:i - 1])) canOpen = NO;
            if (underscore && i + 1 < len && [source characterAtIndex:i + 1] == '_') canOpen = NO;
            if (canOpen) {
                NSUInteger j = i + 1;
                NSInteger closeAt = -1;
                while (j < len) {
                    unichar ch = [source characterAtIndex:j];
                    if (ch == '\\') {
                        j += 2;
                        continue;
                    }
                    if (ch == c) {
                        if (j + 1 < len && [source characterAtIndex:j + 1] == c) {
                            j += 2;
                            continue;
                        }
                        BOOL okBefore = j > i + 1 && !MoosMDIsWhitespace([source characterAtIndex:j - 1]);
                        BOOL okAfter = !underscore || j + 1 >= len || !MoosMDIsAlphanumeric([source characterAtIndex:j + 1]);
                        if (okBefore && okAfter) {
                            closeAt = (NSInteger)j;
                            break;
                        }
                    }
                    j++;
                }
                if (closeAt > (NSInteger)i + 1) {
                    if (run.length > 0) {
                        MoosMDAppendText(out, run, spec, color, para);
                        [run setString:@""];
                    }
                    MoosMDFontSpec innerSpec = spec;
                    innerSpec.italic = YES;
                    MoosMDParseInline(out, [source substringWithRange:NSMakeRange(i + 1, (NSUInteger)closeAt - i - 1)], innerSpec, color, para);
                    i = (NSUInteger)closeAt + 1;
                    continue;
                }
            }
        }

        // Plain character.
        [run appendFormat:@"%C", c];
        i++;
    }

    if (run.length > 0) {
        MoosMDAppendText(out, run, spec, color, para);
    }
}

#pragma mark - Block attributed strings

static NSAttributedString *MoosMDParagraphAttributed(NSString *text) {
    NSParagraphStyle *para = MoosMDParagraphStyle(5.0, 10.0, 0.0, 0.0);
    MoosMDFontSpec spec = {MoosMarkdownBodyFontSize, NO, NO, NO};
    NSMutableAttributedString *out = [[NSMutableAttributedString alloc] init];
    MoosMDParseInline(out, text, spec, MoosColor(kMoosInk), para);
    if (out.length == 0) {
        [out appendAttributedString:[[NSAttributedString alloc] initWithString:@" " attributes:MoosMDAttributes(spec, MoosColor(kMoosInk), para, nil)]];
    }
    return out;
}

static NSAttributedString *MoosMDHeadingAttributed(NSString *text, NSInteger level) {
    CGFloat size = level <= 1 ? MoosMarkdownHeading1FontSize : (level == 2 ? MoosMarkdownHeading2FontSize : MoosMarkdownHeading3FontSize);
    NSParagraphStyle *para = MoosMDParagraphStyle(3.0, 2.0, 0.0, 0.0);
    MoosMDFontSpec spec = {size, YES, NO, NO};
    NSMutableAttributedString *out = [[NSMutableAttributedString alloc] init];
    MoosMDParseInline(out, text, spec, MoosColor(kMoosInk), para);
    if (out.length == 0) {
        [out appendAttributedString:[[NSAttributedString alloc] initWithString:@" " attributes:MoosMDAttributes(spec, MoosColor(kMoosInk), para, nil)]];
    }
    return out;
}

static NSAttributedString *MoosMDListAttributed(NSArray<NSDictionary *> *items) {
    NSMutableAttributedString *out = [[NSMutableAttributedString alloc] init];
    NSUInteger count = items.count;
    for (NSUInteger idx = 0; idx < count; idx++) {
        NSDictionary *item = items[idx];
        NSString *text = MoosString(item[@"text"]);
        BOOL ordered = MoosBool(item[@"ordered"]);
        NSInteger number = MoosInteger(item[@"number"]);
        NSInteger indent = MIN(MAX(0, MoosInteger(item[@"indent"])), (NSInteger)3);
        CGFloat baseIndent = 26.0 + (CGFloat)indent * 16.0;
        CGFloat markerIndent = (CGFloat)indent * 16.0;
        NSMutableParagraphStyle *p = [[NSMutableParagraphStyle alloc] init];
        p.lineSpacing = 4.0;
        p.paragraphSpacing = (idx + 1 == count) ? 0.0 : 6.0;
        p.firstLineHeadIndent = markerIndent;
        p.headIndent = baseIndent;
        p.tabStops = @[[[NSTextTab alloc] initWithTextAlignment:NSTextAlignmentLeft location:baseIndent options:@{}]];
        p.defaultTabInterval = baseIndent;
        p.alignment = NSTextAlignmentLeft;
        p.lineBreakMode = NSLineBreakByWordWrapping;

        MoosMDFontSpec markerSpec = {MoosMarkdownBodyFontSize, YES, NO, NO};
        NSString *marker = ordered ? [NSString stringWithFormat:@"%ld.", (long)number] : @"\u2022";
        NSDictionary<NSAttributedStringKey, id> *markerAttrs = @{
            NSFontAttributeName: MoosMDFontForSpec(markerSpec),
            NSForegroundColorAttributeName: ordered ? MoosColor(kMoosForest) : MoosColor(kMoosCoral),
            NSParagraphStyleAttributeName: p,
        };
        NSString *markerText = [marker stringByAppendingString:@"\t"];
        [out appendAttributedString:[[NSAttributedString alloc] initWithString:markerText attributes:markerAttrs]];

        MoosMDFontSpec bodySpec = {MoosMarkdownBodyFontSize, NO, NO, NO};
        MoosMDParseInline(out, text, bodySpec, MoosColor(kMoosInk), p);
        if (idx + 1 != count) {
            [out appendAttributedString:[[NSAttributedString alloc] initWithString:@"\n" attributes:markerAttrs]];
        }
    }
    if (out.length == 0) {
        NSParagraphStyle *para = MoosMDParagraphStyle(0.0, 0.0, 0.0, 0.0);
        MoosMDFontSpec spec = {MoosMarkdownBodyFontSize, NO, NO, NO};
        [out appendAttributedString:[[NSAttributedString alloc] initWithString:@" " attributes:MoosMDAttributes(spec, MoosColor(kMoosInk), para, nil)]];
    }
    return out;
}

static NSAttributedString *MoosMDQuoteAttributed(NSString *text) {
    NSParagraphStyle *para = MoosMDParagraphStyle(4.0, 0.0, 0.0, 0.0);
    MoosMDFontSpec spec = {14.5, NO, NO, NO};
    NSMutableAttributedString *out = [[NSMutableAttributedString alloc] init];
    MoosMDParseInline(out, text, spec, MoosColor(kMoosInk2), para);
    if (out.length == 0) {
        [out appendAttributedString:[[NSAttributedString alloc] initWithString:@" " attributes:MoosMDAttributes(spec, MoosColor(kMoosInk2), para, nil)]];
    }
    return out;
}

static NSAttributedString *MoosMDCodeBlockAttributed(NSString *code) {
    NSMutableParagraphStyle *p = [[NSMutableParagraphStyle alloc] init];
    p.lineSpacing = 3.0;
    p.lineBreakMode = NSLineBreakByCharWrapping;
    p.alignment = NSTextAlignmentLeft;
    MoosMDFontSpec spec = {MoosMarkdownCodeFontSize, NO, NO, YES};
    NSDictionary<NSAttributedStringKey, id> *attrs = @{
        NSFontAttributeName: MoosMDFontForSpec(spec),
        NSForegroundColorAttributeName: MoosColor(kMoosInk),
        NSParagraphStyleAttributeName: p,
    };
    return [[NSAttributedString alloc] initWithString:code.length > 0 ? code : @" " attributes:attrs];
}

static NSAttributedString *MoosMDQuoteFlatAttributed(NSString *text) {
    NSMutableParagraphStyle *p = MoosMDParagraphStyle(4.0, 10.0, 14.0, 14.0);
    p.tailIndent = -14.0;
    MoosMDFontSpec spec = {14.5, NO, NO, NO};
    NSMutableAttributedString *out = [[NSMutableAttributedString alloc] init];
    MoosMDParseInline(out, text, spec, MoosColor(kMoosInk2), p);
    if (out.length == 0) {
        [out appendAttributedString:[[NSAttributedString alloc] initWithString:@" " attributes:MoosMDAttributes(spec, MoosColor(kMoosInk2), p, nil)]];
    }
    [out addAttribute:NSBackgroundColorAttributeName value:MoosColorA(kMoosCoralSoft, 0.55) range:NSMakeRange(0, out.length)];
    return out;
}

static NSAttributedString *MoosMDCodeFlatAttributed(NSString *code) {
    NSMutableParagraphStyle *p = MoosMDParagraphStyle(3.0, 10.0, 12.0, 12.0);
    p.tailIndent = -12.0;
    MoosMDFontSpec spec = {MoosMarkdownCodeFontSize, NO, NO, YES};
    NSDictionary<NSAttributedStringKey, id> *attrs = @{
        NSFontAttributeName: MoosMDFontForSpec(spec),
        NSForegroundColorAttributeName: MoosColor(kMoosInk),
        NSBackgroundColorAttributeName: MoosColor(kMoosOat),
        NSParagraphStyleAttributeName: p,
    };
    return [[NSAttributedString alloc] initWithString:code.length > 0 ? code : @" " attributes:attrs];
}

static NSAttributedString *MoosMDRuleFlatAttributed(void) {
    NSMutableParagraphStyle *p = MoosMDParagraphStyle(2.0, 10.0, 0.0, 0.0);
    MoosMDFontSpec spec = {9.0, NO, NO, NO};
    NSDictionary<NSAttributedStringKey, id> *attrs = @{
        NSFontAttributeName: MoosMDFontForSpec(spec),
        NSForegroundColorAttributeName: MoosColor(kMoosLine),
        NSParagraphStyleAttributeName: p,
    };
    return [[NSAttributedString alloc] initWithString:@"\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500" attributes:attrs];
}

static BOOL MoosMDAttributedHasLink(NSAttributedString *text) {
    if (text.length == 0) return NO;
    __block BOOL has = NO;
    [text enumerateAttribute:NSLinkAttributeName inRange:NSMakeRange(0, text.length) options:0 usingBlock:^(id _Nullable value, NSRange range, BOOL * _Nonnull stop) {
        if (value != nil) {
            has = YES;
            *stop = YES;
        }
    }];
    return has;
}

#pragma mark - MoosMarkdown

@implementation MoosMarkdown

+ (NSAttributedString *)attributedStringFromMarkdown:(NSString * _Nullable)markdown {
    NSArray<MoosMDBlock *> *blocks = MoosMDBlocksFromMarkdown(markdown);
    NSMutableAttributedString *out = [[NSMutableAttributedString alloc] init];
    for (MoosMDBlock *block in blocks) {
        NSAttributedString *piece = nil;
        switch (block.kind) {
            case MoosMDBlockKindHeading:
                piece = MoosMDHeadingAttributed(block.text, block.level);
                break;
            case MoosMDBlockKindCode:
                piece = MoosMDCodeFlatAttributed(block.text);
                break;
            case MoosMDBlockKindQuote:
                piece = MoosMDQuoteFlatAttributed(block.text);
                break;
            case MoosMDBlockKindList:
                piece = MoosMDListAttributed(block.items);
                break;
            case MoosMDBlockKindRule:
                piece = MoosMDRuleFlatAttributed();
                break;
            case MoosMDBlockKindParagraph:
            default:
                piece = MoosMDParagraphAttributed(block.text);
                break;
        }
        if (piece.length == 0) continue;
        if (out.length > 0 && ![[out.string substringFromIndex:out.length - 1] isEqualToString:@"\n"]) {
            NSDictionary<NSAttributedStringKey, id> *tail = [out attributesAtIndex:out.length - 1 effectiveRange:NULL];
            [out appendAttributedString:[[NSAttributedString alloc] initWithString:@"\n" attributes:tail]];
        }
        [out appendAttributedString:piece];
    }
    return [out copy];
}

+ (NSString *)plainTextFromMarkdown:(NSString * _Nullable)markdown {
    NSArray<MoosMDBlock *> *blocks = MoosMDBlocksFromMarkdown(markdown);
    NSMutableArray<NSString *> *parts = [NSMutableArray array];
    for (MoosMDBlock *block in blocks) {
        switch (block.kind) {
            case MoosMDBlockKindList: {
                NSMutableArray<NSString *> *items = [NSMutableArray array];
                for (NSDictionary *item in block.items) {
                    [items addObject:MoosString(item[@"text"])];
                }
                [parts addObject:[items componentsJoinedByString:@"\n"]];
                break;
            }
            case MoosMDBlockKindRule:
                break;
            default:
                if (block.text.length > 0) [parts addObject:block.text];
                break;
        }
    }
    return [parts componentsJoinedByString:@"\n"];
}

@end

#pragma mark - Self-sizing text block

/// Non-editable, non-scrolling text view that reports its laid-out height as
/// its intrinsic height. Used for paragraphs, list groups and blockquotes so
/// body text wraps correctly inside Auto Layout stacks.
@interface MoosMarkdownTextView : UITextView
@property (nonatomic, assign) CGFloat lastLayoutWidth;
@end

@implementation MoosMarkdownTextView

- (instancetype)initWithFrame:(CGRect)frame {
    self = [super initWithFrame:frame];
    if (self) {
        self.translatesAutoresizingMaskIntoConstraints = NO;
        self.editable = NO;
        self.scrollEnabled = NO;
        self.selectable = NO;
        self.userInteractionEnabled = NO;
        self.backgroundColor = [UIColor clearColor];
        self.textContainerInset = UIEdgeInsetsZero;
        self.contentInset = UIEdgeInsetsZero;
        self.contentInsetAdjustmentBehavior = UIScrollViewContentInsetAdjustmentNever;
        self.textContainer.lineFragmentPadding = 0.0;
        self.textContainer.lineBreakMode = NSLineBreakByWordWrapping;
        self.textContainer.widthTracksTextView = YES;
        self.textContainer.heightTracksTextView = NO;
        self.dataDetectorTypes = UIDataDetectorTypeNone;
        self.adjustsFontForContentSizeCategory = NO;
        self.textAlignment = NSTextAlignmentLeft;
        self.linkTextAttributes = @{
            NSForegroundColorAttributeName: MoosColor(kMoosForest),
            NSUnderlineStyleAttributeName: @(NSUnderlineStyleSingle),
        };
        self.lastLayoutWidth = 0.0;
        // Force TextKit 1 for predictable `sizeThatFits:` measurement of
        // non-scrolling text views.
        (void)self.layoutManager;
    }
    return self;
}

- (void)setAttributedText:(NSAttributedString * _Nullable)attributedText {
    [super setAttributedText:attributedText];
    [self invalidateIntrinsicContentSize];
}

- (void)setText:(NSString * _Nullable)text {
    [super setText:text];
    [self invalidateIntrinsicContentSize];
}

- (CGSize)intrinsicContentSize {
    CGFloat width = self.bounds.size.width;
    if (width <= 1.0 || !isfinite(width)) {
        width = MAX([UIScreen mainScreen].bounds.size.width - 32.0, 200.0);
    }
    CGSize fitted = [self sizeThatFits:CGSizeMake(width, CGFLOAT_MAX)];
    return CGSizeMake(UIViewNoIntrinsicMetric, ceil(fitted.height));
}

- (void)layoutSubviews {
    [super layoutSubviews];
    CGFloat width = self.bounds.size.width;
    if (width > 1.0 && fabs(width - self.lastLayoutWidth) > 0.5) {
        self.lastLayoutWidth = width;
        [self invalidateIntrinsicContentSize];
    }
}

@end

#pragma mark - Markdown view

@interface MoosMarkdownView () <UITextViewDelegate>
@property (nonatomic, strong) UIStackView *stackView;
@property (nonatomic, copy) NSArray<MoosMDBlock *> *blocks;
@end

@implementation MoosMarkdownView

- (instancetype)initWithFrame:(CGRect)frame {
    self = [super initWithFrame:frame];
    if (self) {
        self.translatesAutoresizingMaskIntoConstraints = NO;
        self.backgroundColor = [UIColor clearColor];
        _blocks = @[];
        _stackView = [[UIStackView alloc] init];
        _stackView.translatesAutoresizingMaskIntoConstraints = NO;
        _stackView.axis = UILayoutConstraintAxisVertical;
        _stackView.alignment = UIStackViewAlignmentFill;
        _stackView.spacing = 10.0;
        [self addSubview:_stackView];
        [NSLayoutConstraint activateConstraints:@[
            [_stackView.leadingAnchor constraintEqualToAnchor:self.leadingAnchor],
            [_stackView.trailingAnchor constraintEqualToAnchor:self.trailingAnchor],
            [_stackView.topAnchor constraintEqualToAnchor:self.topAnchor],
            [_stackView.bottomAnchor constraintEqualToAnchor:self.bottomAnchor],
        ]];
    }
    return self;
}

- (void)setMarkdown:(NSString * _Nullable)markdown {
    NSString *value = (markdown != nil && [markdown isKindOfClass:[NSString class]]) ? [markdown copy] : @"";
    if (_markdown == value || (_markdown != nil && [value isEqualToString:_markdown])) {
        return;
    }
    _markdown = [value copy];
    [self rebuild];
}

- (void)rebuild {
    for (UIView *view in [self.stackView.arrangedSubviews copy]) {
        [self.stackView removeArrangedSubview:view];
        [view removeFromSuperview];
    }
    self.blocks = MoosMDBlocksFromMarkdown(self.markdown);
    NSMutableArray<UIView *> *views = [NSMutableArray array];
    NSMutableArray<MoosMDBlock *> *viewBlocks = [NSMutableArray array];
    for (MoosMDBlock *block in self.blocks) {
        UIView *view = [self viewForBlock:block];
        if (view == nil) continue;
        [views addObject:view];
        [viewBlocks addObject:block];
    }
    NSUInteger count = views.count;
    for (NSUInteger i = 0; i < count; i++) {
        UIView *view = views[i];
        [self.stackView addArrangedSubview:view];
        if (i + 1 < count) {
            MoosMDBlock *next = viewBlocks[i + 1];
            [self.stackView setCustomSpacing:[self spacingAfterBlock:viewBlocks[i] next:next] afterView:view];
        }
    }
    [self invalidateIntrinsicContentSize];
    [self setNeedsLayout];
}

- (CGFloat)spacingAfterBlock:(MoosMDBlock *)block next:(MoosMDBlock *)next {
    if (next.kind == MoosMDBlockKindHeading) return 18.0;
    if (block.kind == MoosMDBlockKindHeading) return 6.0;
    if (block.kind == MoosMDBlockKindRule || next.kind == MoosMDBlockKindRule) return 8.0;
    if (block.kind == MoosMDBlockKindCode || next.kind == MoosMDBlockKindCode) return 10.0;
    if (block.kind == MoosMDBlockKindList || next.kind == MoosMDBlockKindList) return 8.0;
    return 10.0;
}

- (UIView *)viewForBlock:(MoosMDBlock *)block {
    switch (block.kind) {
        case MoosMDBlockKindHeading: {
            NSAttributedString *text = MoosMDHeadingAttributed(block.text, block.level);
            if (text.length == 0) return nil;
            UILabel *label = [[UILabel alloc] init];
            label.translatesAutoresizingMaskIntoConstraints = NO;
            label.numberOfLines = 0;
            label.lineBreakMode = NSLineBreakByWordWrapping;
            label.attributedText = text;
            label.accessibilityTraits = UIAccessibilityTraitHeader;
            return label;
        }
        case MoosMDBlockKindParagraph:
            return [self textBlockViewWithText:MoosMDParagraphAttributed(block.text)];
        case MoosMDBlockKindList: {
            if (block.items.count == 0) return nil;
            return [self textBlockViewWithText:MoosMDListAttributed(block.items)];
        }
        case MoosMDBlockKindQuote:
            return [self quoteViewWithText:MoosMDQuoteAttributed(block.text)];
        case MoosMDBlockKindCode:
            return [self codeViewWithText:MoosMDCodeBlockAttributed(block.text)];
        case MoosMDBlockKindRule: {
            UIView *rule = [[UIView alloc] init];
            rule.translatesAutoresizingMaskIntoConstraints = NO;
            rule.backgroundColor = MoosColor(kMoosLine);
            [rule.heightAnchor constraintEqualToConstant:1.0].active = YES;
            return rule;
        }
    }
    return nil;
}

- (MoosMarkdownTextView *)textBlockViewWithText:(NSAttributedString *)text {
    MoosMarkdownTextView *textView = [[MoosMarkdownTextView alloc] initWithFrame:CGRectZero];
    if (text.length == 0) {
        NSParagraphStyle *para = MoosMDParagraphStyle(0.0, 0.0, 0.0, 0.0);
        MoosMDFontSpec spec = {MoosMarkdownBodyFontSize, NO, NO, NO};
        text = [[NSAttributedString alloc] initWithString:@" " attributes:MoosMDAttributes(spec, MoosColor(kMoosInk), para, nil)];
    }
    textView.attributedText = text;
    if (MoosMDAttributedHasLink(text)) {
        textView.selectable = YES;
        textView.userInteractionEnabled = YES;
        textView.delegate = self;
    }
    return textView;
}

- (UIView *)quoteViewWithText:(NSAttributedString *)text {
    UIView *container = [[UIView alloc] init];
    container.translatesAutoresizingMaskIntoConstraints = NO;
    container.backgroundColor = MoosColorA(kMoosCoralSoft, 0.5);
    container.layer.cornerRadius = 10.0;
    container.layer.masksToBounds = YES;

    UIView *bar = [[UIView alloc] init];
    bar.translatesAutoresizingMaskIntoConstraints = NO;
    bar.backgroundColor = MoosColor(kMoosCoral);
    [container addSubview:bar];

    MoosMarkdownTextView *textView = [self textBlockViewWithText:text];
    [container addSubview:textView];

    [NSLayoutConstraint activateConstraints:@[
        [bar.leadingAnchor constraintEqualToAnchor:container.leadingAnchor],
        [bar.topAnchor constraintEqualToAnchor:container.topAnchor],
        [bar.bottomAnchor constraintEqualToAnchor:container.bottomAnchor],
        [bar.widthAnchor constraintEqualToConstant:3.0],
        [textView.leadingAnchor constraintEqualToAnchor:container.leadingAnchor constant:15.0],
        [textView.trailingAnchor constraintEqualToAnchor:container.trailingAnchor constant:-12.0],
        [textView.topAnchor constraintEqualToAnchor:container.topAnchor constant:10.0],
        [textView.bottomAnchor constraintEqualToAnchor:container.bottomAnchor constant:-10.0],
    ]];
    return container;
}

- (UIView *)codeViewWithText:(NSAttributedString *)text {
    UIView *container = [[UIView alloc] init];
    container.translatesAutoresizingMaskIntoConstraints = NO;
    container.backgroundColor = MoosColor(kMoosOat);
    container.layer.cornerRadius = 10.0;
    container.layer.masksToBounds = YES;

    UILabel *label = [[UILabel alloc] init];
    label.translatesAutoresizingMaskIntoConstraints = NO;
    label.numberOfLines = 0;
    label.lineBreakMode = NSLineBreakByCharWrapping;
    label.attributedText = text;
    [container addSubview:label];

    [NSLayoutConstraint activateConstraints:@[
        [label.leadingAnchor constraintEqualToAnchor:container.leadingAnchor constant:14.0],
        [label.trailingAnchor constraintEqualToAnchor:container.trailingAnchor constant:-14.0],
        [label.topAnchor constraintEqualToAnchor:container.topAnchor constant:12.0],
        [label.bottomAnchor constraintEqualToAnchor:container.bottomAnchor constant:-12.0],
    ]];
    return container;
}

#pragma mark Link handling

- (void)handleLink:(NSURL *)url {
    if (url == nil) return;
    if (self.onLinkTapped != nil) {
        self.onLinkTapped(url);
        return;
    }
    UIApplication *app = [UIApplication sharedApplication];
    if ([app canOpenURL:url]) {
        [app openURL:url options:@{} completionHandler:nil];
    }
}

- (BOOL)textView:(UITextView *)textView shouldInteractWithURL:(NSURL *)URL inRange:(NSRange)characterRange interaction:(UITextItemInteraction)interaction {
    [self handleLink:URL];
    return NO;
}

@end

NS_ASSUME_NONNULL_END
