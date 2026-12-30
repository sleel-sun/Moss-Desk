//
//  MoosMarkdown.h
//  MossDesk
//
//  Native Markdown renderer for the knowledge base (docs/NATIVE_APP_CONTRACT.md
//  §2.5 / §3). Pure UIKit + Foundation — no HTML import, no web view and no
//  JavaScript. Two entry points share one parser:
//
//    • +[MoosMarkdown attributedStringFromMarkdown:] returns a styled
//      NSAttributedString (headings, paragraphs & line breaks, unordered /
//      ordered lists, **bold**, *italic* / _italic_, inline code, fenced code
//      blocks, blockquotes, links and horizontal rules).
//    • MoosMarkdownView renders the same blocks as a non-scrolling, vertically
//      stacked native view (headings as labels, code blocks on an oat rounded
//      panel, blockquotes with a coral accent bar, rules as hairlines, lists
//      with styled markers, body text in self-sizing UITextViews whose links
//      are tappable). Its height is derived from Auto Layout constraints
//      (internal stack pinned to all four edges), so it self-sizes inside a
//      UIScrollView's content stack and `-systemLayoutSizeFittingSize:`
//      reports the correct height.
//
//  Malformed markup degrades gracefully to literal text; nil / empty input
//  produces an empty view.
//

#import <UIKit/UIKit.h>

NS_ASSUME_NONNULL_BEGIN

/// Design tokens used by the knowledge base typography (exposed for screens
/// that need to match the article title / body scale).
FOUNDATION_EXPORT CGFloat const MoosMarkdownBodyFontSize;      // 15
FOUNDATION_EXPORT CGFloat const MoosMarkdownHeading1FontSize;  // 21
FOUNDATION_EXPORT CGFloat const MoosMarkdownHeading2FontSize;  // 19
FOUNDATION_EXPORT CGFloat const MoosMarkdownHeading3FontSize;  // 17
FOUNDATION_EXPORT CGFloat const MoosMarkdownCodeFontSize;      // 12.5

@interface MoosMarkdown : NSObject

/// Parses Markdown into a styled attributed string.
///
/// Supported syntax:
///   - `#` / `##` / `###` headings (levels 4–6 reuse the level-3 style),
///   - paragraphs, single line breaks and blank lines,
///   - unordered lists (`-`, `*`, `+`) and ordered lists (`1.`, `1)`),
///     including simple two-space nested indentation,
///   - `**bold**` / `__bold__`, `*italic*` / `_italic_`,
///     `***bold italic***`,
///   - inline code (`` `code` ``), fenced code blocks (``` / ~~~),
///   - `>` blockquotes,
///   - links: `[label](url)`, `<https://…>` autolinks, bare `http(s)://…`,
///   - horizontal rules (`---`, `***`, `___`).
///
/// Unclosed markup is rendered literally; nil or empty input returns an empty
/// attributed string. The returned string never contains HTML or attachments.
+ (NSAttributedString *)attributedStringFromMarkdown:(nullable NSString *)markdown;

/// Convenience: plain-text projection of the Markdown (markers stripped), e.g.
/// for list previews or search snippets.
+ (NSString *)plainTextFromMarkdown:(nullable NSString *)markdown;

@end

/// Non-scrolling, self-sizing Markdown view.
///
/// Usage inside a scroll view's content stack:
///
///     MoosMarkdownView *markdownView = [[MoosMarkdownView alloc] init];
///     [stack addArrangedSubview:markdownView]; // leading/trailing come from the stack
///     markdownView.markdown = article[@"body"];
///
/// The view owns an internal vertical UIStackView pinned to its edges; each
/// block is a native label / self-sizing UITextView / container. Therefore no
/// explicit height constraint is needed — Auto Layout and
/// `-systemLayoutSizeFittingSize:` resolve the height from the rendered blocks.
@interface MoosMarkdownView : UIView

/// Raw Markdown source. Setting it re-renders the blocks (no-op when the same
/// string is assigned again, so observing the store is cheap). nil / @"" shows
/// nothing.
@property (nonatomic, copy, nullable) NSString *markdown;

/// Invoked when the user taps a link (`NSLinkAttributeName` range) in the
/// rendered text. Set this to route links yourself. When nil, the view opens
/// the URL with `UIApplication -openURL:options:completionHandler:` (system
/// browser for http/https links).
@property (nonatomic, copy, nullable) void (^onLinkTapped)(NSURL *url);

@end

NS_ASSUME_NONNULL_END
