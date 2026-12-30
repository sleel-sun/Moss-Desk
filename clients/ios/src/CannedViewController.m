//
//  CannedViewController.m
//  MossDesk
//
//  「快捷回复」— searchable canned reply list, create through a bottom sheet,
//  delete with confirmation (swipe action).
//

#import "CannedViewController.h"

#import "MoosUI.h"
#import "MoosStore.h"
#import "MoosApi.h"

NS_ASSUME_NONNULL_BEGIN

#pragma mark - Helpers

static NSString *CannedTrim(NSString *text) {
    return [text stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
}

static NSString *CannedFilterShortcut(NSString *text) {
    NSCharacterSet *allowed = [NSCharacterSet characterSetWithCharactersInString:@"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-"];
    NSArray<NSString *> *parts = [text componentsSeparatedByCharactersInSet:[allowed invertedSet]];
    NSString *filtered = [parts componentsJoinedByString:@""];
    if (filtered.length > 20) filtered = [filtered substringToIndex:20];
    return filtered;
}


#pragma mark - CannedCell

@interface CannedCell : UITableViewCell

- (void)configureWithItem:(NSDictionary *)item;

@end

@implementation CannedCell {
    MoosCardView *_card;
    UILabel *_titleLabel;
    MoosPillLabel *_categoryPill;
    UILabel *_shortcutPill;
    UILabel *_bodyLabel;
}

- (instancetype)initWithStyle:(UITableViewCellStyle)style reuseIdentifier:(nullable NSString *)reuseIdentifier {
    self = [super initWithStyle:style reuseIdentifier:reuseIdentifier];
    if (self) {
        self.backgroundColor = [UIColor clearColor];
        self.contentView.backgroundColor = [UIColor clearColor];
        self.selectionStyle = UITableViewCellSelectionStyleNone;

        _card = [[MoosCardView alloc] init];
        [self.contentView addSubview:_card];
        [NSLayoutConstraint activateConstraints:@[
            [_card.leadingAnchor constraintEqualToAnchor:self.contentView.leadingAnchor constant:16],
            [_card.trailingAnchor constraintEqualToAnchor:self.contentView.trailingAnchor constant:-16],
            [_card.topAnchor constraintEqualToAnchor:self.contentView.topAnchor constant:5],
            [_card.bottomAnchor constraintEqualToAnchor:self.contentView.bottomAnchor constant:-5],
        ]];

        _titleLabel = [MoosUI labelWithText:nil font:[MoosTheme listPrimaryFont] color:MoosColor(kMoosInk)];
        _titleLabel.numberOfLines = 1;
        _titleLabel.lineBreakMode = NSLineBreakByTruncatingTail;
        [_titleLabel setContentCompressionResistancePriority:(UILayoutPriority)750 forAxis:UILayoutConstraintAxisHorizontal];

        _categoryPill = [[MoosPillLabel alloc] initWithText:@"通用" color:MoosColor(kMoosForest) background:MoosColor(kMoosForestSoft)];

        UIStackView *headerRow = [MoosUI stackWithViews:@[_titleLabel, _categoryPill]
                                                   axis:UILayoutConstraintAxisHorizontal
                                                spacing:8];
        headerRow.alignment = UIStackViewAlignmentCenter;

        _bodyLabel = [MoosUI wrappingLabelWithText:nil font:[MoosTheme auxFont] color:MoosColor(kMoosInk3)];
        _bodyLabel.numberOfLines = 2;
        _bodyLabel.lineBreakMode = NSLineBreakByTruncatingTail;

        _shortcutPill = [[MoosPillLabel alloc] initWithText:@"/quick" color:MoosColor(kMoosForest2) background:MoosColor(kMoosForestSoft)];
        _shortcutPill.font = [MoosTheme monoSmallFont];
        _shortcutPill.textAlignment = NSTextAlignmentLeft;
        [_shortcutPill invalidateIntrinsicContentSize];

        UIStackView *footerRow = [MoosUI stackWithViews:@[_shortcutPill, [MoosUI spacer]]
                                                   axis:UILayoutConstraintAxisHorizontal
                                                spacing:0];
        footerRow.alignment = UIStackViewAlignmentCenter;

        UIStackView *stack = [MoosUI stackWithViews:@[headerRow, _bodyLabel, footerRow]
                                               axis:UILayoutConstraintAxisVertical
                                            spacing:7];
        [stack setCustomSpacing:5 afterView:headerRow];
        [_card addSubview:stack];
        [NSLayoutConstraint activateConstraints:@[
            [stack.leadingAnchor constraintEqualToAnchor:_card.leadingAnchor constant:14],
            [stack.trailingAnchor constraintEqualToAnchor:_card.trailingAnchor constant:-14],
            [stack.topAnchor constraintEqualToAnchor:_card.topAnchor constant:12],
            [stack.bottomAnchor constraintEqualToAnchor:_card.bottomAnchor constant:-12],
        ]];
    }
    return self;
}

- (void)configureWithItem:(NSDictionary *)item {
    NSString *title = MoosString(item[@"title"]);
    if (title.length == 0) title = @"未命名快捷回复";
    NSString *category = MoosString(item[@"category"]);
    if (category.length == 0) category = @"通用";
    NSString *shortcut = MoosString(item[@"shortcut"]);
    NSString *body = MoosString(item[@"body"]);
    NSString *preview = [body stringByReplacingOccurrencesOfString:@"\n" withString:@" "];

    _titleLabel.text = title;
    [_categoryPill setText:category color:MoosColor(kMoosForest) background:MoosColor(kMoosForestSoft)];
    if (shortcut.length > 0) {
        _shortcutPill.hidden = NO;
        _shortcutPill.text = [NSString stringWithFormat:@"/%@", shortcut];
    } else {
        _shortcutPill.hidden = YES;
        _shortcutPill.text = nil;
    }
    if (preview.length > 0) {
        _bodyLabel.hidden = NO;
        _bodyLabel.text = preview;
    } else {
        _bodyLabel.hidden = YES;
        _bodyLabel.text = nil;
    }
    self.accessibilityLabel = shortcut.length > 0
        ? [NSString stringWithFormat:@"%@，分类 %@，快捷码 /%@，%@", title, category, shortcut, preview]
        : [NSString stringWithFormat:@"%@，分类 %@，%@", title, category, preview];
}

@end

#pragma mark - CannedBodyField

/// Multi-line 「回复内容」 field with placeholder + error line, matching
/// the look of MoosFormField.
@interface CannedBodyField : UIView <UITextViewDelegate>

@property (nonatomic, strong, readonly) UITextView *textView;
@property (nonatomic, copy) NSString *text;
@property (nonatomic, copy, nullable) NSString *errorText;

@end

@implementation CannedBodyField {
    UILabel *_labelView;
    UILabel *_placeholderLabel;
    UILabel *_errorLabel;
}

- (instancetype)initWithLabel:(NSString *)label placeholder:(NSString *)placeholder {
    self = [super initWithFrame:CGRectZero];
    if (self) {
        self.translatesAutoresizingMaskIntoConstraints = NO;

        _labelView = [MoosUI labelWithText:label font:[UIFont systemFontOfSize:13 weight:UIFontWeightSemibold] color:MoosColor(kMoosInk2)];

        _textView = [[UITextView alloc] init];
        _textView.translatesAutoresizingMaskIntoConstraints = NO;
        _textView.backgroundColor = MoosColor(kMoosCard);
        _textView.textColor = MoosColor(kMoosInk);
        _textView.font = [MoosTheme bodyFont];
        _textView.tintColor = MoosColor(kMoosForest);
        _textView.textContainerInset = UIEdgeInsetsMake(11, 8, 11, 8);
        _textView.scrollEnabled = NO;
        _textView.delegate = self;
        _textView.layer.cornerRadius = 12;
        _textView.layer.borderWidth = 1.2f;
        _textView.layer.borderColor = MoosColor(kMoosLine).CGColor;
        [_textView.heightAnchor constraintGreaterThanOrEqualToConstant:116].active = YES;

        _placeholderLabel = [MoosUI wrappingLabelWithText:placeholder font:[MoosTheme bodyFont] color:MoosColor(kMoosInk4)];
        _placeholderLabel.userInteractionEnabled = NO;
        _placeholderLabel.translatesAutoresizingMaskIntoConstraints = NO;

        _errorLabel = [MoosUI wrappingLabelWithText:nil font:[MoosTheme smallFont] color:MoosColor(kMoosRed)];
        _errorLabel.hidden = YES;

        [self addSubview:_labelView];
        [self addSubview:_textView];
        [self addSubview:_placeholderLabel];
        [self addSubview:_errorLabel];

        [NSLayoutConstraint activateConstraints:@[
            [_labelView.topAnchor constraintEqualToAnchor:self.topAnchor],
            [_labelView.leadingAnchor constraintEqualToAnchor:self.leadingAnchor],
            [_labelView.trailingAnchor constraintEqualToAnchor:self.trailingAnchor],
            [_textView.topAnchor constraintEqualToAnchor:_labelView.bottomAnchor constant:6],
            [_textView.leadingAnchor constraintEqualToAnchor:self.leadingAnchor],
            [_textView.trailingAnchor constraintEqualToAnchor:self.trailingAnchor],
            [_placeholderLabel.topAnchor constraintEqualToAnchor:_textView.topAnchor constant:11],
            [_placeholderLabel.leadingAnchor constraintEqualToAnchor:_textView.leadingAnchor constant:13],
            [_placeholderLabel.trailingAnchor constraintEqualToAnchor:_textView.trailingAnchor constant:-13],
            [_errorLabel.topAnchor constraintEqualToAnchor:_textView.bottomAnchor constant:2],
            [_errorLabel.leadingAnchor constraintEqualToAnchor:self.leadingAnchor],
            [_errorLabel.trailingAnchor constraintEqualToAnchor:self.trailingAnchor],
            [_errorLabel.bottomAnchor constraintEqualToAnchor:self.bottomAnchor],
        ]];
    }
    return self;
}

- (NSString *)text {
    return self.textView.text ?: @"";
}

- (void)setText:(NSString *)text {
    self.textView.text = text ?: @"";
    [self updatePlaceholder];
}

- (void)setErrorText:(nullable NSString *)errorText {
    _errorText = [errorText copy];
    BOOL hasError = errorText.length > 0;
    _errorLabel.text = errorText;
    _errorLabel.hidden = !hasError;
    _textView.layer.borderColor = (hasError ? MoosColor(kMoosRed) : MoosColor(kMoosLine)).CGColor;
}

- (void)updatePlaceholder {
    _placeholderLabel.hidden = self.textView.text.length > 0;
}

- (void)textViewDidChange:(UITextView *)textView {
    [self updatePlaceholder];
    if (self.errorText.length > 0) {
        self.errorText = nil;
    }
}

- (void)textViewDidBeginEditing:(UITextView *)textView {
    if (self.errorText.length == 0) {
        textView.layer.borderColor = MoosColor(kMoosForest).CGColor;
    }
}

- (void)textViewDidEndEditing:(UITextView *)textView {
    if (self.errorText.length == 0) {
        textView.layer.borderColor = MoosColor(kMoosLine).CGColor;
    }
}

@end

#pragma mark - CannedViewController

@interface CannedViewController () <UITableViewDataSource, UITableViewDelegate, UITextFieldDelegate>

@property (nonatomic, strong) MoosTopBar *topBar;
@property (nonatomic, strong) MoosSearchField *searchField;
@property (nonatomic, strong) UITableView *tableView;
@property (nonatomic, strong) UIView *stateContainer;

@property (nonatomic, copy) NSArray<NSDictionary *> *items;
@property (nonatomic, strong, nullable) NSError *loadError;

// Create sheet
@property (nonatomic, strong, nullable) MoosFormField *titleField;
@property (nonatomic, strong, nullable) MoosFormField *shortcutField;
@property (nonatomic, strong, nullable) MoosFormField *categoryField;
@property (nonatomic, strong, nullable) CannedBodyField *bodyField;
@property (nonatomic, strong, nullable) MoosButton *createButton;
@property (nonatomic, strong, nullable) UIView *sheetContentView;
@property (nonatomic, assign) BOOL sheetInFlight;

@property (nonatomic, copy, nullable) NSString *deletingId;

@end

@implementation CannedViewController

- (instancetype)init {
    self = [super initWithNibName:nil bundle:nil];
    if (self) {
        self.title = @"快捷回复";
        _items = @[];
    }
    return self;
}

- (void)dealloc {
    [[NSNotificationCenter defaultCenter] removeObserver:self];
}

- (void)viewDidLoad {
    [super viewDidLoad];
    self.view.backgroundColor = MoosColor(kMoosPaper);

    self.topBar = [[MoosTopBar alloc] initWithTitle:@"快捷回复" subtitle:nil large:NO];
    self.topBar.showBack = YES;
    __weak typeof(self) weakSelf = self;
    self.topBar.onBack = ^{
        [weakSelf.navigationController popViewControllerAnimated:YES];
    };
    [self.view addSubview:self.topBar];
    UIButton *addButton = [self.topBar addTextActionWithTitle:@"新增"];
    [addButton addTarget:self action:@selector(addTapped) forControlEvents:UIControlEventTouchUpInside];

    self.searchField = [[MoosSearchField alloc] initWithPlaceholder:@"搜索标题、内容或快捷码"];
    self.searchField.onChange = ^(NSString *text) {
        (void)text;
        [weakSelf reloadUI];
    };
    [self.view addSubview:self.searchField];

    self.tableView = [[UITableView alloc] initWithFrame:CGRectZero style:UITableViewStylePlain];
    self.tableView.translatesAutoresizingMaskIntoConstraints = NO;
    self.tableView.backgroundColor = MoosColor(kMoosPaper);
    self.tableView.separatorStyle = UITableViewCellSeparatorStyleNone;
    self.tableView.rowHeight = UITableViewAutomaticDimension;
    self.tableView.estimatedRowHeight = 108;
    self.tableView.contentInset = UIEdgeInsetsMake(6, 0, 28, 0);
    self.tableView.showsVerticalScrollIndicator = NO;
    self.tableView.dataSource = self;
    self.tableView.delegate = self;
    self.tableView.keyboardDismissMode = UIScrollViewKeyboardDismissModeOnDrag;
    [self.tableView registerClass:[CannedCell class] forCellReuseIdentifier:@"CannedCell"];
    [self.view addSubview:self.tableView];

    self.stateContainer = [[UIView alloc] init];
    self.stateContainer.translatesAutoresizingMaskIntoConstraints = NO;
    self.stateContainer.backgroundColor = MoosColor(kMoosPaper);
    self.stateContainer.hidden = YES;
    [self.view addSubview:self.stateContainer];

    UILayoutGuide *safe = self.view.safeAreaLayoutGuide;
    [NSLayoutConstraint activateConstraints:@[
        [self.topBar.topAnchor constraintEqualToAnchor:safe.topAnchor],
        [self.topBar.leadingAnchor constraintEqualToAnchor:safe.leadingAnchor],
        [self.topBar.trailingAnchor constraintEqualToAnchor:safe.trailingAnchor],

        [self.searchField.topAnchor constraintEqualToAnchor:self.topBar.bottomAnchor constant:4],
        [self.searchField.leadingAnchor constraintEqualToAnchor:safe.leadingAnchor constant:16],
        [self.searchField.trailingAnchor constraintEqualToAnchor:safe.trailingAnchor constant:-16],

        [self.tableView.topAnchor constraintEqualToAnchor:self.searchField.bottomAnchor constant:6],
        [self.tableView.leadingAnchor constraintEqualToAnchor:safe.leadingAnchor],
        [self.tableView.trailingAnchor constraintEqualToAnchor:safe.trailingAnchor],
        [self.tableView.bottomAnchor constraintEqualToAnchor:safe.bottomAnchor],

        [self.stateContainer.topAnchor constraintEqualToAnchor:self.searchField.bottomAnchor constant:6],
        [self.stateContainer.leadingAnchor constraintEqualToAnchor:safe.leadingAnchor constant:16],
        [self.stateContainer.trailingAnchor constraintEqualToAnchor:safe.trailingAnchor constant:-16],
        [self.stateContainer.bottomAnchor constraintEqualToAnchor:safe.bottomAnchor],
    ]];

    [[NSNotificationCenter defaultCenter] addObserver:self
                                             selector:@selector(storeChanged:)
                                                 name:MOOS_STORE_CHANGED_NOTIFICATION
                                               object:nil];

    [self reloadUI];
    MoosStore *store = [MoosStore sharedStore];
    if (!store.loaded && store.canned.count == 0) {
        [self reloadBootstrap];
    }
}

#pragma mark - Data

- (void)reloadBootstrap {
    __weak typeof(self) weakSelf = self;
    [[MoosStore sharedStore] loadBootstrapWithCompletion:^(NSError * _Nullable error) {
        __strong typeof(weakSelf) strongSelf = weakSelf;
        if (strongSelf == nil) return;
        strongSelf.loadError = error;
        [strongSelf reloadUI];
        if (error != nil) {
            [MoosToast showMessage:[MoosApi messageForError:error] style:MoosToastStyleError];
        }
    }];
}

- (void)storeChanged:(NSNotification *)note {
    (void)note;
    [self reloadUI];
}

- (void)reloadUI {
    MoosStore *store = [MoosStore sharedStore];
    NSString *search = self.searchField.text ?: @"";
    NSArray<NSDictionary *> *items = [store filteredCannedWithSearch:search] ?: @[];
    self.items = items;
    [self.tableView reloadData];
    [self updateStateWithItems:items search:search];
}

- (void)updateStateWithItems:(NSArray<NSDictionary *> *)items search:(NSString *)search {
    for (UIView *view in [self.stateContainer.subviews copy]) {
        [view removeFromSuperview];
    }
    MoosStore *store = [MoosStore sharedStore];
    BOOL loading = (!store.loaded && store.canned.count == 0 && self.loadError == nil);

    if (items.count > 0) {
        self.stateContainer.hidden = YES;
        self.tableView.hidden = NO;
        return;
    }
    self.stateContainer.hidden = NO;
    self.tableView.hidden = YES;

    __weak typeof(self) weakSelf = self;
    if (loading) {
        UIActivityIndicatorView *spinner = [[UIActivityIndicatorView alloc] initWithActivityIndicatorStyle:UIActivityIndicatorViewStyleMedium];
        spinner.translatesAutoresizingMaskIntoConstraints = NO;
        spinner.color = MoosColor(kMoosForest);
        [spinner startAnimating];
        UILabel *label = [MoosUI labelWithText:@"正在加载快捷回复…" font:[MoosTheme auxFont] color:MoosColor(kMoosInk3)];
        [self.stateContainer addSubview:spinner];
        [self.stateContainer addSubview:label];
        [NSLayoutConstraint activateConstraints:@[
            [spinner.centerXAnchor constraintEqualToAnchor:self.stateContainer.centerXAnchor],
            [spinner.centerYAnchor constraintEqualToAnchor:self.stateContainer.centerYAnchor constant:-8],
            [label.topAnchor constraintEqualToAnchor:spinner.bottomAnchor constant:10],
            [label.centerXAnchor constraintEqualToAnchor:self.stateContainer.centerXAnchor],
        ]];
        return;
    }

    NSString *symbol = @"text.bubble";
    NSString *title = @"还没有快捷回复";
    NSString *message = @"添加常用话术，回复客户时一键发送。";
    NSString *actionTitle = @"新增快捷回复";
    NSString *trimmedSearch = CannedTrim(search);
    if (trimmedSearch.length > 0) {
        symbol = @"magnifyingglass";
        title = @"没有匹配的快捷回复";
        message = @"换个关键词试试，或清除搜索查看全部。";
        actionTitle = @"清除搜索";
    } else if (self.loadError != nil) {
        symbol = @"wifi.exclamationmark";
        title = @"快捷回复加载失败";
        message = [MoosApi messageForError:self.loadError];
        actionTitle = @"重试";
    }

    MoosEmptyStateView *empty = [[MoosEmptyStateView alloc] initWithSymbol:symbol
                                                                     title:title
                                                                   message:message
                                                               actionTitle:actionTitle];
    [self.stateContainer addSubview:empty];
    [NSLayoutConstraint activateConstraints:@[
        [empty.leadingAnchor constraintEqualToAnchor:self.stateContainer.leadingAnchor],
        [empty.trailingAnchor constraintEqualToAnchor:self.stateContainer.trailingAnchor],
        [empty.topAnchor constraintEqualToAnchor:self.stateContainer.topAnchor constant:40],
        [empty.heightAnchor constraintEqualToConstant:280],
    ]];
    empty.onAction = ^{
        __strong typeof(weakSelf) strongSelf = weakSelf;
        if (strongSelf == nil) return;
        if (trimmedSearch.length > 0) {
            [strongSelf.searchField setTextSilently:@""];
            [strongSelf.searchField resignFirstResponder];
            [strongSelf reloadUI];
        } else if (strongSelf.loadError != nil) {
            strongSelf.loadError = nil;
            [strongSelf reloadUI];
            [strongSelf reloadBootstrap];
        } else {
            [strongSelf addTapped];
        }
    };
}

#pragma mark - Table

- (NSInteger)tableView:(UITableView *)tableView numberOfRowsInSection:(NSInteger)section {
    (void)tableView;
    (void)section;
    return (NSInteger)self.items.count;
}

- (UITableViewCell *)tableView:(UITableView *)tableView cellForRowAtIndexPath:(NSIndexPath *)indexPath {
    CannedCell *cell = [tableView dequeueReusableCellWithIdentifier:@"CannedCell" forIndexPath:indexPath];
    if (indexPath.row >= 0 && (NSUInteger)indexPath.row < self.items.count) {
        [cell configureWithItem:self.items[(NSUInteger)indexPath.row]];
    }
    return cell;
}

- (UISwipeActionsConfiguration * _Nullable)tableView:(UITableView *)tableView
    trailingSwipeActionsConfigurationForRowAtIndexPath:(NSIndexPath *)indexPath {
    (void)tableView;
    if (indexPath.row < 0 || (NSUInteger)indexPath.row >= self.items.count) return nil;
    NSDictionary *item = self.items[(NSUInteger)indexPath.row];
    UIContextualAction *action = [UIContextualAction contextualActionWithStyle:UIContextualActionStyleDestructive
                                                                         title:@"删除"
                                                                       handler:^(UIContextualAction *contextualAction, UIView *sourceView, void (^completionHandler)(BOOL)) {
        (void)contextualAction;
        (void)sourceView;
        __weak typeof(self) weakSelf = self;
        [weakSelf confirmDeleteItem:item completion:^(BOOL proceed) {
            completionHandler(proceed);
        }];
    }];
    action.backgroundColor = MoosColor(kMoosRed);
    action.image = MoosSymbol(@"trash", 16, UIImageSymbolWeightSemibold);
    UISwipeActionsConfiguration *config = [UISwipeActionsConfiguration configurationWithActions:@[action]];
    config.performsFirstActionWithFullSwipe = NO;
    return config;
}

- (void)confirmDeleteItem:(NSDictionary *)item completion:(void (^)(BOOL proceed))completion {
    NSString *title = MoosString(item[@"title"]);
    NSString *message = [NSString stringWithFormat:@"确定要删除「%@」吗？删除后无法恢复。", title.length > 0 ? title : @"该快捷回复"];
    UIAlertController *alert = [UIAlertController alertControllerWithTitle:@"删除快捷回复"
                                                                   message:message
                                                            preferredStyle:UIAlertControllerStyleAlert];
    [alert addAction:[UIAlertAction actionWithTitle:@"取消" style:UIAlertActionStyleCancel handler:^(UIAlertAction * _Nonnull action) {
        (void)action;
        if (completion) completion(NO);
    }]];
    __weak typeof(self) weakSelf = self;
    [alert addAction:[UIAlertAction actionWithTitle:@"删除" style:UIAlertActionStyleDestructive handler:^(UIAlertAction * _Nonnull action) {
        (void)action;
        if (completion) completion(YES);
        [weakSelf performDeleteItem:item];
    }]];
    [self presentViewController:alert animated:YES completion:nil];
}

- (void)performDeleteItem:(NSDictionary *)item {
    NSString *cannedId = MoosString(item[@"id"]);
    if (cannedId.length == 0 || self.deletingId.length > 0) return;
    self.deletingId = cannedId;
    NSString *title = MoosString(item[@"title"]);
    __weak typeof(self) weakSelf = self;
    [[MoosStore sharedStore] deleteCanned:cannedId completion:^(NSError * _Nullable error) {
        __strong typeof(weakSelf) strongSelf = weakSelf;
        if (strongSelf == nil) return;
        strongSelf.deletingId = nil;
        if (error != nil) {
            [MoosToast showMessage:[MoosApi messageForError:error] style:MoosToastStyleError];
            [strongSelf reloadUI];
            return;
        }
        NSString *name = title.length > 0 ? title : @"该快捷回复";
        [MoosToast showMessage:[NSString stringWithFormat:@"已删除「%@」", name] style:MoosToastStyleSuccess];
        [strongSelf reloadUI];
    }];
}

#pragma mark - Create sheet

- (void)addTapped {
    self.sheetInFlight = NO;
    [self buildCreateSheet];
    [MoosSheetViewController presentFrom:self title:@"新增快捷回复" contentView:self.sheetContentView large:YES];
}

- (void)buildCreateSheet {
    UIView *content = [[UIView alloc] init];
    content.backgroundColor = MoosColor(kMoosPaper);
    self.sheetContentView = content;

    UIScrollView *scroll = [[UIScrollView alloc] init];
    scroll.translatesAutoresizingMaskIntoConstraints = NO;
    scroll.alwaysBounceVertical = YES;
    scroll.keyboardDismissMode = UIScrollViewKeyboardDismissModeInteractive;
    scroll.showsVerticalScrollIndicator = NO;
    [content addSubview:scroll];
    [NSLayoutConstraint activateConstraints:@[
        [scroll.topAnchor constraintEqualToAnchor:content.topAnchor],
        [scroll.leadingAnchor constraintEqualToAnchor:content.leadingAnchor],
        [scroll.trailingAnchor constraintEqualToAnchor:content.trailingAnchor],
        [scroll.bottomAnchor constraintEqualToAnchor:content.bottomAnchor],
    ]];

    UIStackView *stack = [MoosUI stackWithViews:@[] axis:UILayoutConstraintAxisVertical spacing:14];
    [scroll addSubview:stack];
    [NSLayoutConstraint activateConstraints:@[
        [stack.topAnchor constraintEqualToAnchor:scroll.contentLayoutGuide.topAnchor constant:4],
        [stack.leadingAnchor constraintEqualToAnchor:scroll.contentLayoutGuide.leadingAnchor constant:16],
        [stack.trailingAnchor constraintEqualToAnchor:scroll.contentLayoutGuide.trailingAnchor constant:-16],
        [stack.bottomAnchor constraintEqualToAnchor:scroll.contentLayoutGuide.bottomAnchor constant:-24],
        [stack.widthAnchor constraintEqualToAnchor:scroll.frameLayoutGuide.widthAnchor constant:-32],
    ]];

    MoosFormField *titleField = [[MoosFormField alloc] initWithLabel:@"标题" placeholder:@"例如：物流查询（必填）"];
    titleField.textField.returnKeyType = UIReturnKeyNext;
    [titleField.textField addTarget:self action:@selector(sheetFieldsChanged:) forControlEvents:UIControlEventEditingChanged];
    self.titleField = titleField;
    [stack addArrangedSubview:titleField];

    MoosFormField *categoryField = [[MoosFormField alloc] initWithLabel:@"分类" placeholder:@"默认：通用"];
    categoryField.text = @"通用";
    categoryField.textField.returnKeyType = UIReturnKeyNext;
    [categoryField.textField addTarget:self action:@selector(sheetFieldsChanged:) forControlEvents:UIControlEventEditingChanged];
    self.categoryField = categoryField;
    [stack addArrangedSubview:categoryField];

    MoosFormField *shortcutField = [[MoosFormField alloc] initWithLabel:@"快捷码" placeholder:@"例如：logi（可选）"];
    shortcutField.textField.returnKeyType = UIReturnKeyNext;
    shortcutField.textField.autocapitalizationType = UITextAutocapitalizationTypeNone;
    [shortcutField.textField addTarget:self action:@selector(sheetShortcutChanged:) forControlEvents:UIControlEventEditingChanged];
    self.shortcutField = shortcutField;
    [stack addArrangedSubview:shortcutField];

    UILabel *shortcutHint = [MoosUI wrappingLabelWithText:@"仅支持字母、数字、下划线与连字符，最多 20 个字符。"
                                                     font:[MoosTheme smallFont]
                                                    color:MoosColor(kMoosInk3)];
    [stack addArrangedSubview:shortcutHint];
    [stack setCustomSpacing:4 afterView:shortcutField];

    CannedBodyField *bodyField = [[CannedBodyField alloc] initWithLabel:@"回复内容" placeholder:@"写下可直接发给客户的话术…"];
    self.bodyField = bodyField;
    [stack addArrangedSubview:bodyField];

    MoosButton *createButton = [[MoosButton alloc] initWithTitle:@"创建"
                                                           symbol:@"plus"
                                                            style:MoosButtonStylePrimary
                                                             size:MoosButtonSizeLarge];
    [createButton addTarget:self action:@selector(sheetCreateTapped) forControlEvents:UIControlEventTouchUpInside];
    self.createButton = createButton;
    [stack addArrangedSubview:createButton];

    UITapGestureRecognizer *tap = [[UITapGestureRecognizer alloc] initWithTarget:self action:@selector(sheetDismissKeyboard)];
    tap.cancelsTouchesInView = NO;
    [scroll addGestureRecognizer:tap];
}

- (void)sheetDismissKeyboard {
    [self.sheetContentView endEditing:YES];
}

- (void)sheetFieldsChanged:(UITextField *)sender {
    if (sender == self.titleField.textField) {
        self.titleField.errorText = nil;
    } else if (sender == self.categoryField.textField) {
        self.categoryField.errorText = nil;
    }
}

- (void)sheetShortcutChanged:(UITextField *)sender {
    self.shortcutField.errorText = nil;
    NSString *filtered = CannedFilterShortcut(sender.text ?: @"");
    if (![filtered isEqualToString:(sender.text ?: @"")]) {
        sender.text = filtered;
    }
}

- (void)sheetCreateTapped {
    if (self.sheetInFlight) return;
    MoosFormField *titleField = self.titleField;
    MoosFormField *categoryField = self.categoryField;
    MoosFormField *shortcutField = self.shortcutField;
    CannedBodyField *bodyField = self.bodyField;
    if (titleField == nil || bodyField == nil) return;

    NSString *title = CannedTrim(titleField.text);
    NSString *category = CannedTrim(categoryField.text);
    NSString *shortcut = CannedFilterShortcut(CannedTrim(shortcutField.text));
    NSString *body = CannedTrim(bodyField.text);

    titleField.errorText = nil;
    categoryField.errorText = nil;
    shortcutField.errorText = nil;
    bodyField.errorText = nil;

    if (title.length == 0) {
        titleField.errorText = @"请填写快捷回复标题";
        return;
    }
    if (title.length > 40) {
        titleField.errorText = @"快捷回复标题不能超过 40 个字";
        return;
    }
    if (body.length == 0) {
        bodyField.errorText = @"请填写回复内容";
        return;
    }
    if (body.length > 2000) {
        bodyField.errorText = @"回复内容不能超过 2000 个字";
        return;
    }
    if (category.length > 20) {
        categoryField.errorText = @"分类不能超过 20 个字";
        return;
    }

    self.sheetInFlight = YES;
    MoosButton *createButton = self.createButton;
    createButton.enabled = NO;
    createButton.loading = YES;
    __weak typeof(self) weakSelf = self;
    NSDictionary *fields = @{
        @"title": title,
        @"shortcut": shortcut,
        @"category": category.length > 0 ? category : @"通用",
        @"body": body,
    };
    [[MoosStore sharedStore] createCannedWithFields:fields completion:^(NSError * _Nullable error) {
        __strong typeof(weakSelf) strongSelf = weakSelf;
        if (strongSelf == nil) return;
        strongSelf.sheetInFlight = NO;
        createButton.loading = NO;
        createButton.enabled = YES;
        if (error != nil) {
            NSString *message = [MoosApi messageForError:error];
            strongSelf.titleField.errorText = message;
            [MoosToast showMessage:message style:MoosToastStyleError];
            return;
        }
        [strongSelf dismissSheetWithCompletion:^{
            [strongSelf sheetCleanup];
        }];
        [MoosToast showMessage:[NSString stringWithFormat:@"已创建快捷回复「%@」", title] style:MoosToastStyleSuccess];
        [strongSelf.searchField setTextSilently:@""];
        [strongSelf reloadUI];
    }];
}

- (void)dismissSheetWithCompletion:(nullable void (^)(void))completion {
    UIViewController *presented = self.presentedViewController;
    if (presented != nil) {
        [presented dismissViewControllerAnimated:YES completion:completion];
    } else if (completion != nil) {
        completion();
    }
}

- (void)sheetCleanup {
    self.titleField = nil;
    self.categoryField = nil;
    self.shortcutField = nil;
    self.bodyField = nil;
    self.createButton = nil;
    self.sheetContentView = nil;
    self.sheetInFlight = NO;
}

@end

NS_ASSUME_NONNULL_END
