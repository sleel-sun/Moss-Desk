//
//  SettingsViewController.m
//  MossDesk
//

#import "SettingsViewController.h"
#import "MoosCommon.h"

// Tiny button subclasses so the pressed state is visible without relying on
// UIButtonConfiguration (keeps the styling in one place and ARC-safe).
@interface MoosPrimaryButton : UIButton
@end
@implementation MoosPrimaryButton
- (void)setHighlighted:(BOOL)highlighted {
    [super setHighlighted:highlighted];
    self.backgroundColor = highlighted ? MoosColor(kMoosGreenDeep) : MoosColor(kMoosGreen);
}
@end

@interface MoosOutlineButton : UIButton
@end
@implementation MoosOutlineButton
- (void)setHighlighted:(BOOL)highlighted {
    [super setHighlighted:highlighted];
    self.backgroundColor = highlighted ? MoosColor(kMoosPaperAlt) : [UIColor whiteColor];
}
@end

@interface SettingsViewController () <UITextFieldDelegate>
@property (nonatomic, strong) UIScrollView *scrollView;
@property (nonatomic, strong) UIStackView *stack;
@property (nonatomic, strong) UIView *fieldContainer;
@property (nonatomic, strong) UITextField *urlField;
@property (nonatomic, strong) UILabel *errorLabel;
@property (nonatomic, strong) UIButton *closeButton;
@property (nonatomic, strong) MoosPrimaryButton *saveButton;
@property (nonatomic, strong) UIButton *resetButton;
@property (nonatomic, strong) UILabel *clearCaption;
@property (nonatomic, strong) MoosOutlineButton *clearButton;
@property (nonatomic, copy) NSString *savedValue;
@end

@implementation SettingsViewController

- (instancetype)init {
    self = [super initWithNibName:nil bundle:nil];
    if (self) {
        _savedValue = MOOS_DEFAULT_SERVER_URL;
    }
    return self;
}

#pragma mark - Lifecycle

- (void)viewDidLoad {
    [super viewDidLoad];
    self.view.backgroundColor = MoosColor(kMoosPaper);

    UIScrollView *scroll = [[UIScrollView alloc] init];
    scroll.translatesAutoresizingMaskIntoConstraints = NO;
    scroll.alwaysBounceVertical = YES;
    scroll.keyboardDismissMode = UIScrollViewKeyboardDismissModeInteractive;
    scroll.showsVerticalScrollIndicator = NO;
    [self.view addSubview:scroll];
    self.scrollView = scroll;

    UIStackView *stack = [[UIStackView alloc] init];
    stack.axis = UILayoutConstraintAxisVertical;
    stack.spacing = 12;
    stack.alignment = UIStackViewAlignmentFill;
    stack.translatesAutoresizingMaskIntoConstraints = NO;
    [scroll addSubview:stack];
    self.stack = stack;

    [NSLayoutConstraint activateConstraints:@[
        [scroll.topAnchor constraintEqualToAnchor:self.view.topAnchor],
        [scroll.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor],
        [scroll.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor],
        [scroll.bottomAnchor constraintEqualToAnchor:self.view.keyboardLayoutGuide.topAnchor],

        [stack.topAnchor constraintEqualToAnchor:scroll.contentLayoutGuide.topAnchor constant:18],
        [stack.leadingAnchor constraintEqualToAnchor:scroll.contentLayoutGuide.leadingAnchor constant:22],
        [stack.trailingAnchor constraintEqualToAnchor:scroll.contentLayoutGuide.trailingAnchor constant:-22],
        [stack.bottomAnchor constraintEqualToAnchor:scroll.contentLayoutGuide.bottomAnchor constant:-26],
        [stack.widthAnchor constraintEqualToAnchor:scroll.frameLayoutGuide.widthAnchor constant:-44],
    ]];

    [self buildHeader];
    [self buildForm];
    [self buildFooter];

    UITapGestureRecognizer *tap = [[UITapGestureRecognizer alloc] initWithTarget:self
                                                                         action:@selector(dismissKeyboard)];
    tap.cancelsTouchesInView = NO;
    [self.view addGestureRecognizer:tap];
}

- (void)viewWillAppear:(BOOL)animated {
    [super viewWillAppear:animated];
    if (self.urlField.text.length == 0) {
        self.urlField.text = self.initialURL.length > 0 ? self.initialURL : MOOS_DEFAULT_SERVER_URL;
    }
}

#pragma mark - UI construction

- (UILabel *)labelWithText:(NSString *)text font:(UIFont *)font color:(UIColor *)color {
    UILabel *label = [[UILabel alloc] init];
    label.text = text;
    label.font = font;
    label.textColor = color;
    label.numberOfLines = 0;
    label.translatesAutoresizingMaskIntoConstraints = NO;
    return label;
}

- (void)buildHeader {
    UILabel *title = [self labelWithText:(self.firstRun ? @"欢迎使用 Moss Desk 客服" : @"服务器设置")
                                    font:[UIFont systemFontOfSize:23 weight:UIFontWeightBold]
                                   color:MoosColor(kMoosInk)];

    UIButton *close = [UIButton buttonWithType:UIButtonTypeSystem];
    close.translatesAutoresizingMaskIntoConstraints = NO;
    [close setImage:[UIImage systemImageNamed:@"xmark"
                         withConfiguration:[UIImageSymbolConfiguration configurationWithPointSize:12
                                                                                               weight:UIImageSymbolWeightSemibold]]
           forState:UIControlStateNormal];
    close.tintColor = MoosColor(kMoosInkSoft);
    close.backgroundColor = MoosColor(kMoosPaperAlt);
    close.layer.cornerRadius = 15;
    close.layer.cornerCurve = kCACornerCurveContinuous;
    close.accessibilityLabel = @"关闭";
    [close addTarget:self action:@selector(closeTapped) forControlEvents:UIControlEventTouchUpInside];
    [NSLayoutConstraint activateConstraints:@[
        [close.widthAnchor constraintEqualToConstant:30],
        [close.heightAnchor constraintEqualToConstant:30],
    ]];
    close.hidden = self.firstRun; // first-run is finished via "开始使用" or swipe-down
    self.closeButton = close;

    UIView *spacer = [[UIView alloc] init];
    [spacer setContentHuggingPriority:UILayoutPriorityDefaultLow forAxis:UILayoutConstraintAxisHorizontal];

    UIStackView *row = [[UIStackView alloc] initWithArrangedSubviews:@[title, spacer, close]];
    row.axis = UILayoutConstraintAxisHorizontal;
    row.alignment = UIStackViewAlignmentCenter;
    row.spacing = 10;
    [self.stack addArrangedSubview:row];

    NSString *subtitleText = self.firstRun
        ? @"填写客服工作台的访问地址，即可开始处理工单。默认使用官方服务器，也可以改成你自己的自建地址。"
        : @"修改后将立即重新加载工作台。地址支持 http:// 与 https://，内网部署可以填写局域网 IP。";
    UILabel *subtitle = [self labelWithText:subtitleText
                                       font:[UIFont systemFontOfSize:13.5]
                                      color:MoosColor(kMoosInkSoft)];
    [self.stack addArrangedSubview:subtitle];
    [self.stack setCustomSpacing:18 afterView:row];
}

- (void)buildForm {
    UILabel *caption = [self labelWithText:@"服务器地址"
                                      font:[UIFont systemFontOfSize:12.5 weight:UIFontWeightSemibold]
                                     color:MoosColor(kMoosInkSoft)];
    [self.stack addArrangedSubview:caption];

    UIView *container = [[UIView alloc] init];
    container.translatesAutoresizingMaskIntoConstraints = NO;
    container.backgroundColor = [UIColor whiteColor];
    container.layer.cornerRadius = 12;
    container.layer.cornerCurve = kCACornerCurveContinuous;
    container.layer.borderWidth = 1.0;
    container.layer.borderColor = MoosColor(kMoosLine).CGColor;
    [container.heightAnchor constraintEqualToConstant:48].active = YES;
    self.fieldContainer = container;

    UITextField *field = [[UITextField alloc] init];
    field.translatesAutoresizingMaskIntoConstraints = NO;
    field.font = [UIFont systemFontOfSize:16];
    field.textColor = MoosColor(kMoosInk);
    field.tintColor = MoosColor(kMoosGreen);
    field.attributedPlaceholder = [[NSAttributedString alloc]
        initWithString:MOOS_DEFAULT_SERVER_URL
            attributes:@{NSForegroundColorAttributeName: MoosColor(kMoosInkSoft)}];
    field.keyboardType = UIKeyboardTypeURL;
    field.returnKeyType = UIReturnKeyGo;
    field.autocapitalizationType = UITextAutocapitalizationTypeNone;
    field.autocorrectionType = UITextAutocorrectionTypeNo;
    field.spellCheckingType = UITextSpellCheckingTypeNo;
    field.smartQuotesType = UITextSmartQuotesTypeNo;
    field.smartDashesType = UITextSmartDashesTypeNo;
    field.clearButtonMode = UITextFieldViewModeWhileEditing;
    field.textContentType = @"URL";
    field.delegate = self;
    field.text = self.initialURL.length > 0 ? self.initialURL : MOOS_DEFAULT_SERVER_URL;
    [container addSubview:field];
    [NSLayoutConstraint activateConstraints:@[
        [field.leadingAnchor constraintEqualToAnchor:container.leadingAnchor constant:14],
        [field.trailingAnchor constraintEqualToAnchor:container.trailingAnchor constant:-10],
        [field.topAnchor constraintEqualToAnchor:container.topAnchor],
        [field.bottomAnchor constraintEqualToAnchor:container.bottomAnchor],
    ]];
    [field addTarget:self action:@selector(fieldChanged) forControlEvents:UIControlEventEditingChanged];
    self.urlField = field;
    [self.stack addArrangedSubview:container];

    UILabel *error = [self labelWithText:@""
                                    font:[UIFont systemFontOfSize:12.5 weight:UIFontWeightMedium]
                                   color:MoosColor(kMoosDanger)];
    error.hidden = YES;
    self.errorLabel = error;
    [self.stack addArrangedSubview:error];
    [self.stack setCustomSpacing:6 afterView:container];

    MoosPrimaryButton *save = [MoosPrimaryButton buttonWithType:UIButtonTypeSystem];
    save.translatesAutoresizingMaskIntoConstraints = NO;
    [save setTitle:(self.firstRun ? @"开始使用" : @"保存并打开") forState:UIControlStateNormal];
    [save setTitleColor:[UIColor whiteColor] forState:UIControlStateNormal];
    save.titleLabel.font = [UIFont systemFontOfSize:16.5 weight:UIFontWeightSemibold];
    save.backgroundColor = MoosColor(kMoosGreen);
    save.layer.cornerRadius = 12;
    save.layer.cornerCurve = kCACornerCurveContinuous;
    [save.heightAnchor constraintEqualToConstant:48].active = YES;
    [save addTarget:self action:@selector(saveTapped) forControlEvents:UIControlEventTouchUpInside];
    self.saveButton = save;
    [self.stack addArrangedSubview:save];
    [self.stack setCustomSpacing:6 afterView:save];

    UIButton *reset = [UIButton buttonWithType:UIButtonTypeSystem];
    reset.translatesAutoresizingMaskIntoConstraints = NO;
    [reset setTitle:@"恢复默认地址" forState:UIControlStateNormal];
    [reset setTitleColor:MoosColor(kMoosGreen) forState:UIControlStateNormal];
    reset.titleLabel.font = [UIFont systemFontOfSize:14 weight:UIFontWeightMedium];
    [reset.heightAnchor constraintEqualToConstant:36].active = YES;
    [reset addTarget:self action:@selector(resetTapped) forControlEvents:UIControlEventTouchUpInside];
    reset.hidden = self.firstRun;
    self.resetButton = reset;
    [self.stack addArrangedSubview:reset];

    if (!self.firstRun) {
        UILabel *clearCaption = [self labelWithText:@"数据"
                                               font:[UIFont systemFontOfSize:12.5 weight:UIFontWeightSemibold]
                                              color:MoosColor(kMoosInkSoft)];
        [self.stack addArrangedSubview:clearCaption];
        [self.stack setCustomSpacing:8 afterView:reset];
        self.clearCaption = clearCaption;

        MoosOutlineButton *clear = [MoosOutlineButton buttonWithType:UIButtonTypeSystem];
        clear.translatesAutoresizingMaskIntoConstraints = NO;
        [clear setTitle:@"清除网站数据与缓存" forState:UIControlStateNormal];
        [clear setTitleColor:MoosColor(kMoosDanger) forState:UIControlStateNormal];
        clear.titleLabel.font = [UIFont systemFontOfSize:14.5 weight:UIFontWeightMedium];
        clear.backgroundColor = [UIColor whiteColor];
        clear.layer.cornerRadius = 12;
        clear.layer.cornerCurve = kCACornerCurveContinuous;
        clear.layer.borderWidth = 1.0;
        clear.layer.borderColor = MoosColor(kMoosLine).CGColor;
        [clear.heightAnchor constraintEqualToConstant:44].active = YES;
        [clear addTarget:self action:@selector(clearTapped) forControlEvents:UIControlEventTouchUpInside];
        self.clearButton = clear;
        [self.stack addArrangedSubview:clear];
    }
}

- (void)buildFooter {
    NSString *version = [[NSBundle mainBundle] objectForInfoDictionaryKey:@"CFBundleShortVersionString"] ?: @"1.0.0";
    NSString *build = [[NSBundle mainBundle] objectForInfoDictionaryKey:@"CFBundleVersion"] ?: @"1";
    NSString *text = [NSString stringWithFormat:
                      @"Moss Desk 客服 %@ (%@)\n默认服务器：%@\n未签名开发构建 · 仅用于自签侧载分发",
                      version, build, MOOS_DEFAULT_SERVER_URL];
    UILabel *footer = [self labelWithText:text
                                     font:[UIFont systemFontOfSize:11.5]
                                    color:MoosColor(kMoosInkSoft)];
    footer.textAlignment = NSTextAlignmentCenter;
    [self.stack addArrangedSubview:footer];
    [self.stack setCustomSpacing:20 afterView:self.stack.arrangedSubviews[self.stack.arrangedSubviews.count - 2]];
}

#pragma mark - Actions

- (void)dismissKeyboard {
    [self.view endEditing:YES];
}

- (void)fieldChanged {
    if (!self.errorLabel.hidden) {
        self.errorLabel.hidden = YES;
        self.fieldContainer.layer.borderColor = MoosColor(kMoosLine).CGColor;
    }
}

- (void)saveTapped {
    [self.view endEditing:YES];
    NSString *error = nil;
    NSString *normalized = MoosNormalizeServerURL(self.urlField.text, &error);
    if (normalized.length == 0) {
        self.errorLabel.text = error.length > 0 ? error : @"地址格式不正确";
        self.errorLabel.hidden = NO;
        self.fieldContainer.layer.borderColor = MoosColor(kMoosDanger).CGColor;
        [self shakeField];
        return;
    }
    self.errorLabel.hidden = YES;
    self.fieldContainer.layer.borderColor = MoosColor(kMoosLine).CGColor;
    self.urlField.text = normalized;
    void (^callback)(NSString *) = self.onSave;
    if (callback) {
        callback(normalized);
    }
}

- (void)resetTapped {
    self.urlField.text = MOOS_DEFAULT_SERVER_URL;
    self.errorLabel.hidden = YES;
    self.fieldContainer.layer.borderColor = MoosColor(kMoosLine).CGColor;
    [self.urlField becomeFirstResponder];
}

- (void)closeTapped {
    [self.view endEditing:YES];
    void (^callback)(void) = self.onCancel;
    if (callback) {
        callback();
    } else {
        [self dismissViewControllerAnimated:YES completion:nil];
    }
}

- (void)clearTapped {
    UIAlertController *alert = [UIAlertController alertControllerWithTitle:@"清除网站数据"
                                                                   message:@"将清空本机保存的登录状态、缓存与本地存储，并重新加载工作台。确定继续吗？"
                                                            preferredStyle:UIAlertControllerStyleAlert];
    __weak typeof(self) weakSelf = self;
    [alert addAction:[UIAlertAction actionWithTitle:@"取消" style:UIAlertActionStyleCancel handler:nil]];
    [alert addAction:[UIAlertAction actionWithTitle:@"清除" style:UIAlertActionStyleDestructive handler:^(UIAlertAction *action) {
        void (^callback)(void) = weakSelf.onClearData;
        if (callback) {
            callback();
        }
    }]];
    [self presentViewController:alert animated:YES completion:nil];
}

- (void)shakeField {
    UIView *target = self.fieldContainer;
    CABasicAnimation *anim = [CABasicAnimation animationWithKeyPath:@"transform.translation.x"];
    anim.duration = 0.07;
    anim.autoreverses = YES;
    anim.repeatCount = 2;
    anim.fromValue = @(-5.0);
    anim.toValue = @(5.0);
    [target.layer addAnimation:anim forKey:@"moos.shake"];
}

#pragma mark - UITextFieldDelegate

- (BOOL)textFieldShouldReturn:(UITextField *)textField {
    [self saveTapped];
    return NO;
}

- (void)textFieldDidBeginEditing:(UITextField *)textField {
    self.fieldContainer.layer.borderColor = MoosColor(kMoosGreen).CGColor;
    // Grow the medium sheet when the keyboard appears so the form stays visible.
    UISheetPresentationController *sheet = self.sheetPresentationController;
    if (sheet != nil && sheet.selectedDetentIdentifier != UISheetPresentationControllerDetentIdentifierLarge) {
        [sheet animateChanges:^{
            sheet.selectedDetentIdentifier = UISheetPresentationControllerDetentIdentifierLarge;
        }];
    }
}

- (void)textFieldDidEndEditing:(UITextField *)textField {
    if (self.errorLabel.hidden) {
        self.fieldContainer.layer.borderColor = MoosColor(kMoosLine).CGColor;
    }
}

@end
