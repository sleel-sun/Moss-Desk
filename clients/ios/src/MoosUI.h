//
//  MoosUI.h
//  MossDesk
//
//  Shared native UI kit implementing the warm-paper design system from
//  docs/NATIVE_APP_CONTRACT.md §3: cards, pills, avatars, chips, buttons,
//  form fields, search field, top bar, empty state, toast and bottom sheet.
//  Everything is programmatic UIKit (Auto Layout) with SF Symbols icons —
//  no emoji, no web views.
//

#import <UIKit/UIKit.h>
#import "MoosCommon.h"
#import "MoosTheme.h"

NS_ASSUME_NONNULL_BEGIN

/// SF Symbol helper: `[UIImage systemImageNamed:name withConfiguration:...]`,
/// tinted by the image view's `tintColor`. Never returns nil (falls back to a
/// small circle glyph) so image views keep their intrinsic size.
FOUNDATION_EXPORT UIImage * _Nonnull MoosSymbol(NSString *name, CGFloat pointSize, UIImageSymbolWeight weight);

#pragma mark - Small factory helpers

@interface MoosUI : NSObject

/// Single-line label (or multi-line when `numberOfLines == 0` via wrappingLabel).
+ (UILabel *)labelWithText:(nullable NSString *)text font:(UIFont *)font color:(UIColor *)color;
+ (UILabel *)wrappingLabelWithText:(nullable NSString *)text font:(UIFont *)font color:(UIColor *)color;

/// Vertical or horizontal stack with `spacing`; views must already be laid out.
+ (UIStackView *)stackWithViews:(NSArray<UIView *> *)views axis:(UILayoutConstraintAxis)axis spacing:(CGFloat)spacing;
/// Flexible spacer for horizontal stacks.
+ (UIView *)spacer;

/// 44x44 borderless symbol button (tints to `color`).
+ (UIButton *)iconButtonWithSymbol:(NSString *)symbol color:(UIColor *)color;
/// Borderless text button; minimum 44pt tall.
+ (UIButton *)textButtonWithTitle:(NSString *)title color:(UIColor *)color;

/// Applies the card look (card background, 1px line border, 16pt radius, soft shadow).
+ (void)styleCard:(UIView *)view;
/// Applies the "soft input" look (card background, 1px line border, 12pt radius).
+ (void)styleInputContainer:(UIView *)view;

/// Pins `view` to all four edges of `container` (Auto Layout, no insets).
+ (void)pinViewToEdges:(UIView *)view inView:(UIView *)container;

@end

#pragma mark - Card

/// Plain card container: kMoosCard fill, 1px kMoosLine border, 16pt radius and
/// a subtle shadow. Add subviews with Auto Layout inside.
@interface MoosCardView : UIView
@end

#pragma mark - Avatar

/// Circular initial avatar. Fill comes from `avatar_color`/`color` or a
/// deterministic warm palette entry based on the name.
@interface MoosAvatarView : UIView

@property (nonatomic, assign) CGFloat diameter;

- (instancetype)initWithName:(nullable NSString *)name colorHex:(nullable NSString *)hex diameter:(CGFloat)diameter;
- (void)configureWithName:(nullable NSString *)name colorHex:(nullable NSString *)hex;

@end

#pragma mark - Pill / badge

/// Insulated rounded label for statuses, priorities, categories and tags.
/// Height is 22pt, text is 12pt semibold, corner radius is fully rounded.
@interface MoosPillLabel : UILabel

- (instancetype)initWithText:(nullable NSString *)text color:(UIColor *)color background:(UIColor *)background;
- (void)setText:(nullable NSString *)text color:(UIColor *)color background:(UIColor *)background;

@end

/// Small coral unread counter bubble (hidden when count == 0, shows "99+").
@interface MoosBadgeView : UIView

@property (nonatomic, assign) NSInteger count;

@end

#pragma mark - Buttons

typedef NS_ENUM(NSInteger, MoosButtonStyle) {
    MoosButtonStylePrimary,   ///< forest green fill, cream text
    MoosButtonStyleAccent,    ///< coral fill, white text
    MoosButtonStyleOutline,   ///< card fill, line border, ink text
    MoosButtonStyleSoft,      ///< forest-soft fill, forest text
    MoosButtonStyleGhost,     ///< transparent, forest text
    MoosButtonStyleDanger,    ///< red-soft fill, red text
};

typedef NS_ENUM(NSInteger, MoosButtonSize) {
    MoosButtonSizeLarge = 48,
    MoosButtonSizeMedium = 40,
    MoosButtonSizeSmall = 32,
};

/// Custom UIControl-based button with optional leading SF Symbol and a built-in
/// spinner (`loading`). Use `addTarget:action:forControlEvents:UIControlEventTouchUpInside`
/// or the factory that takes target/action.
@interface MoosButton : UIControl

@property (nonatomic, assign, readonly) MoosButtonStyle style;
@property (nonatomic, assign, readonly) MoosButtonSize buttonSize;
@property (nonatomic, copy) NSString *title;
@property (nonatomic, assign) BOOL loading; // shows a spinner and blocks touches

- (instancetype)initWithTitle:(NSString *)title
                       symbol:(nullable NSString *)symbol
                        style:(MoosButtonStyle)style
                         size:(MoosButtonSize)size;

+ (instancetype)buttonWithTitle:(NSString *)title
                         symbol:(nullable NSString *)symbol
                          style:(MoosButtonStyle)style
                           size:(MoosButtonSize)size
                         target:(nullable id)target
                         action:(nullable SEL)action;

/// Changes the visible title (keeps symbol/style/size).
- (void)setTitleText:(NSString *)title;
/// Changes the leading symbol (nil removes it).
- (void)setSymbolName:(nullable NSString *)symbol;
/// Changes the visual style (primary ↔ soft ↔ outline …) without rebuilding.
- (void)setStyle:(MoosButtonStyle)style;

@end

#pragma mark - Text input

/// Inset text field with rounded card look, optional secure-toggle eye,
/// focus/error borders and a return-key callback.
@interface MoosTextField : UITextField

@property (nonatomic, assign) BOOL showsSecureToggle;
@property (nonatomic, copy, nullable) void (^onReturn)(void);
/// Red border when YES (validation error); forest border while editing.
- (void)setErrorState:(BOOL)error;
- (instancetype)initWithPlaceholder:(nullable NSString *)placeholder;

@end

/// Labelled form field: uppercase-ish small label, MoosTextField, optional error text.
@interface MoosFormField : UIView

@property (nonatomic, readonly) MoosTextField *textField;
@property (nonatomic, copy) NSString *text;
/// Shows a red helper line under the field when non-empty (hides when nil/@"").
@property (nonatomic, copy, nullable) NSString *errorText;

- (instancetype)initWithLabel:(NSString *)label placeholder:(nullable NSString *)placeholder;

@end

#pragma mark - Search field

/// Rounded search bar with leading magnifier and a clear button.
@interface MoosSearchField : UIView

@property (nonatomic, copy) NSString *text;
@property (nonatomic, copy, nullable) void (^onChange)(NSString *text);
/// Called when the user taps the keyboard's search/return key.
@property (nonatomic, copy, nullable) void (^onSubmit)(NSString *text);

- (instancetype)initWithPlaceholder:(nullable NSString *)placeholder;
- (void)setTextSilently:(NSString *)text;
- (void)becomeFirstResponder;
- (void)resignFirstResponder;

@end

#pragma mark - Filter chips

/// Horizontally scrolling single-select chip row. `items` is an array of
/// dictionaries: `@{@"value": @"all", @"title": @"全部 12"}` (value must be a
/// string; title is displayed verbatim, include counts yourself).
@interface MoosFilterChips : UIView

@property (nonatomic, copy, readonly) NSArray<NSDictionary *> *items;
@property (nonatomic, copy, readonly) NSString *selectedValue;
@property (nonatomic, copy, nullable) void (^onChange)(NSString *value);

- (instancetype)initWithItems:(NSArray<NSDictionary *> *)items selectedValue:(NSString *)selectedValue;
- (void)setItems:(NSArray<NSDictionary *> *)items selectedValue:(NSString *)selectedValue;

@end

#pragma mark - Top bar

/// Paper top bar pinned under the safe area by the owning controller.
/// Small mode: 52pt tall, 17pt semibold title. Large mode: 60pt tall, 26pt bold
/// title with optional 13pt subtitle. Left back chevron appears when
/// `showBack` is YES (calls `onBack`). Right buttons are added with the helpers;
/// the caller attaches target/action to the returned UIButton.
@interface MoosTopBar : UIView

@property (nonatomic, readonly) UILabel *titleLabel;
@property (nonatomic, readonly) UILabel *subtitleLabel;
@property (nonatomic, assign) BOOL showBack;
@property (nonatomic, copy, nullable) void (^onBack)(void);

- (instancetype)initWithTitle:(NSString *)title
                     subtitle:(nullable NSString *)subtitle
                        large:(BOOL)large;

/// 44x44 symbol button appended to the right cluster (vertical center).
- (UIButton *)addActionButtonWithSymbol:(NSString *)symbol accessibilityLabel:(NSString *)label;
/// 44pt-tall text button appended to the right cluster (e.g. 保存 / 新建).
- (UIButton *)addTextActionWithTitle:(NSString *)title;

- (void)setTitle:(NSString *)title subtitle:(nullable NSString *)subtitle;

@end

#pragma mark - Empty state

@interface MoosEmptyStateView : UIView

@property (nonatomic, copy, nullable) void (^onAction)(void);

/// `actionTitle` nil/empty hides the action button.
- (instancetype)initWithSymbol:(NSString *)symbol
                         title:(NSString *)title
                       message:(nullable NSString *)message
                   actionTitle:(nullable NSString *)actionTitle;

@end

#pragma mark - Toast

typedef NS_ENUM(NSInteger, MoosToastStyle) {
    MoosToastStyleSuccess,
    MoosToastStyleError,
    MoosToastStyleInfo,
};

@interface MoosToast : NSObject

/// Shows a 2.5s capsule toast near the bottom of the key window.
/// Safe to call from anywhere on the main queue.
+ (void)showMessage:(NSString *)message style:(MoosToastStyle)style;

@end

#pragma mark - Bottom sheet

/// Native sheet host (UISheetPresentationController, medium detent or
/// medium+large). The sheet shows a title row with a close button and pins
/// `contentView` edge-to-edge under it (leading/trailing 0, bottom to the
/// keyboard layout guide). Pass an internal top-aligned container or a
/// scroll/table view; the sheet background is paper.
@interface MoosSheetViewController : UIViewController

@property (nonatomic, copy, readonly) NSString *sheetTitle;

- (instancetype)initWithTitle:(NSString *)title contentView:(UIView *)contentView large:(BOOL)large;

/// Creates, presents and returns the sheet on `presenter` (must be on screen).
+ (instancetype)presentFrom:(UIViewController *)presenter
                      title:(NSString *)title
                contentView:(UIView *)contentView
                      large:(BOOL)large;

@end

NS_ASSUME_NONNULL_END
