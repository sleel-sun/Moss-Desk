//
//  ConversationViewController.m
//  MoosDesk
//
//  100% native conversation detail:
//    • message stream (visitor / agent / internal note / AI / system) with
//      date separators, image thumbnails, file cards and email badges
//    • composer with reply / internal-note modes, sendEmail toggle,
//      attachments (camera / photo library / files + multipart upload),
//      canned quick replies and AI assistant sheets
//    • actions sheet: assignee / priority / tags / resolve-reopen / contact
//    • realtime SSE append/dedupe via MoosStore change notifications
//

#import "ConversationViewController.h"
#import "MoosCommon.h"
#import "MoosTheme.h"
#import "MoosUI.h"
#import "MoosApi.h"
#import "MoosStore.h"
#import "MoosMessageCell.h"
#import "MoosImageLoader.h"
#import "ImageViewerViewController.h"
#import "ContactDetailViewController.h"
#import <PhotosUI/PhotosUI.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>
#import <QuickLook/QuickLook.h>
#import <objc/runtime.h>

static CGFloat const kComposerMaxHeight = 120.0;
static NSUInteger const kMaxPendingAttachments = 6;

@interface MoosSimpleTableDataSource : NSObject <UITableViewDataSource, UITableViewDelegate>
@property (nonatomic, copy) NSArray<NSDictionary *> *items;
@property (nonatomic, weak, nullable) UITableView *table;
@property (nonatomic, copy) NSString *titleKey;
@property (nonatomic, copy) NSString *subtitleKey;
@property (nonatomic, copy) void (^onSelect)(NSDictionary *item);
- (instancetype)initWithItems:(NSArray<NSDictionary *> *)items
                    titleKey:(NSString *)titleKey
                 subtitleKey:(NSString *)subtitleKey
                    onSelect:(void (^)(NSDictionary *item))onSelect;
@end

@implementation MoosSimpleTableDataSource

- (instancetype)initWithItems:(NSArray<NSDictionary *> *)items
                    titleKey:(NSString *)titleKey
                 subtitleKey:(NSString *)subtitleKey
                    onSelect:(void (^)(NSDictionary *item))onSelect {
    self = [super init];
    if (self) {
        _items = [items copy] ?: @[];
        _titleKey = [titleKey copy];
        _subtitleKey = [subtitleKey copy];
        _onSelect = [onSelect copy];
    }
    return self;
}

- (void)setItems:(NSArray<NSDictionary *> *)items {
    _items = [items copy] ?: @[];
    [self.table reloadData];
}

- (NSInteger)tableView:(UITableView *)tableView numberOfRowsInSection:(NSInteger)section {
    (void)tableView;
    (void)section;
    return (NSInteger)self.items.count;
}

- (UITableViewCell *)tableView:(UITableView *)tableView cellForRowAtIndexPath:(NSIndexPath *)indexPath {
    UITableViewCell *cell = [tableView dequeueReusableCellWithIdentifier:@"MoosSimpleCell"];
    if (cell == nil) {
        cell = [[UITableViewCell alloc] initWithStyle:UITableViewCellStyleSubtitle reuseIdentifier:@"MoosSimpleCell"];
        cell.textLabel.font = [MoosTheme listPrimaryFont];
        cell.textLabel.textColor = MoosColor(kMoosInk);
        cell.detailTextLabel.font = [MoosTheme smallFont];
        cell.detailTextLabel.textColor = MoosColor(kMoosInk3);
        cell.detailTextLabel.numberOfLines = 1;
    }
    if (indexPath.row < (NSInteger)self.items.count) {
        NSDictionary *item = self.items[(NSUInteger)indexPath.row];
        cell.textLabel.text = MoosString(item[self.titleKey]);
        cell.detailTextLabel.text = MoosString(item[self.subtitleKey]);
    }
    return cell;
}

- (void)tableView:(UITableView *)tableView didSelectRowAtIndexPath:(NSIndexPath *)indexPath {
    [tableView deselectRowAtIndexPath:indexPath animated:YES];
    if (indexPath.row >= (NSInteger)self.items.count) return;
    if (self.onSelect) self.onSelect(self.items[(NSUInteger)indexPath.row]);
}

@end

#pragma mark - Pending attachment chip

@interface MoosPendingAttachmentView : UIView
@property (nonatomic, copy) NSString *attachmentId;
@property (nonatomic, assign) BOOL uploading;
@property (nonatomic, copy, nullable) void (^onRemove)(void);
- (instancetype)initWithName:(NSString *)name uploading:(BOOL)uploading;
@end

@implementation MoosPendingAttachmentView

- (instancetype)initWithName:(NSString *)name uploading:(BOOL)uploading {
    self = [super initWithFrame:CGRectZero];
    if (self) {
        _uploading = uploading;
        self.backgroundColor = MoosColor(kMoosForestSoft);
        self.layer.cornerRadius = 12;
        self.translatesAutoresizingMaskIntoConstraints = NO;

        UIImageView *icon = [[UIImageView alloc] initWithImage:MoosSymbol(uploading ? @"arrow.triangle.2.circlepath" : @"paperclip", 13, UIImageSymbolWeightMedium)];
        icon.translatesAutoresizingMaskIntoConstraints = NO;
        icon.tintColor = MoosColor(kMoosForest);
        [self addSubview:icon];

        UILabel *label = [MoosUI labelWithText:name font:[MoosTheme smallFont] color:MoosColor(kMoosForest)];
        label.lineBreakMode = NSLineBreakByTruncatingMiddle;
        label.translatesAutoresizingMaskIntoConstraints = NO;
        [self addSubview:label];

        UIButton *remove = [UIButton buttonWithType:UIButtonTypeSystem];
        remove.translatesAutoresizingMaskIntoConstraints = NO;
        [remove setImage:MoosSymbol(@"xmark", 11, UIImageSymbolWeightSemibold) forState:UIControlStateNormal];
        remove.tintColor = MoosColor(kMoosInk3);
        [remove addTarget:self action:@selector(removeTapped) forControlEvents:UIControlEventTouchUpInside];
        [self addSubview:remove];

        [NSLayoutConstraint activateConstraints:@[
            [icon.leadingAnchor constraintEqualToAnchor:self.leadingAnchor constant:10],
            [icon.centerYAnchor constraintEqualToAnchor:self.centerYAnchor],
            [icon.widthAnchor constraintEqualToConstant:16],
            [label.leadingAnchor constraintEqualToAnchor:icon.trailingAnchor constant:4],
            [label.centerYAnchor constraintEqualToAnchor:self.centerYAnchor],
            [label.trailingAnchor constraintEqualToAnchor:remove.leadingAnchor constant:-2],
            [remove.trailingAnchor constraintEqualToAnchor:self.trailingAnchor constant:-4],
            [remove.centerYAnchor constraintEqualToAnchor:self.centerYAnchor],
            [remove.widthAnchor constraintEqualToConstant:26],
            [self.heightAnchor constraintEqualToConstant:32],
        ]];
    }
    return self;
}

- (void)removeTapped {
    if (self.onRemove) self.onRemove();
}

@end

#pragma mark - Conversation view controller

@interface ConversationViewController () <
    UITableViewDataSource, UITableViewDelegate, UITextViewDelegate,
    UIImagePickerControllerDelegate, UINavigationControllerDelegate,
    PHPickerViewControllerDelegate, UIDocumentPickerDelegate,
    QLPreviewControllerDataSource>

@property (nonatomic, copy, readwrite) NSString *conversationId;
@property (nonatomic, strong, nullable) NSDictionary *conversation;
@property (nonatomic, strong) NSArray<NSDictionary *> *messages;
@property (nonatomic, strong) NSArray<NSDictionary *> *rows;
@property (nonatomic, assign) BOOL loaded;
@property (nonatomic, assign) BOOL loading;
@property (nonatomic, strong, nullable) NSError *loadError;
@property (nonatomic, assign) BOOL sending;

@property (nonatomic, strong) MoosTopBar *topBar;
@property (nonatomic, strong) UIStackView *rootStack;
@property (nonatomic, strong) UIView *headerView;
@property (nonatomic, strong) UILabel *headerTitle;
@property (nonatomic, strong) UILabel *headerSubtitle;
@property (nonatomic, strong) MoosPillLabel *statusPill;
@property (nonatomic, strong) UIButton *starButton;
@property (nonatomic, strong) UITableView *tableView;
@property (nonatomic, strong) UIView *stateOverlay;
@property (nonatomic, strong) UIActivityIndicatorView *stateSpinner;
@property (nonatomic, strong) UILabel *stateLabel;
@property (nonatomic, strong) MoosButton *stateRetryButton;

@property (nonatomic, strong) UIView *composer;
@property (nonatomic, strong) UISegmentedControl *modeControl;
@property (nonatomic, strong) UITextView *textView;
@property (nonatomic, strong) NSLayoutConstraint *textViewHeight;
@property (nonatomic, strong) NSLayoutConstraint *composerBottom;
@property (nonatomic, strong) UIStackView *pendingStack;
@property (nonatomic, strong) UIButton *sendEmailButton;
@property (nonatomic, strong) UIButton *attachButton;
@property (nonatomic, strong) UIButton *cannedButton;
@property (nonatomic, strong) UIButton *aiButton;
@property (nonatomic, strong) MoosButton *sendButton;
@property (nonatomic, assign) BOOL internalMode;
@property (nonatomic, assign) BOOL sendEmail;

@property (nonatomic, strong) NSMutableArray<NSDictionary *> *pending; // {name, data, mime, attachmentId, uploading}
@property (nonatomic, strong, nullable) NSDictionary *previewAttachment;
@property (nonatomic, strong, nullable) MoosTextField *tagField;

@end

@implementation ConversationViewController

- (instancetype)initWithConversationId:(NSString *)conversationId {
    self = [super initWithNibName:nil bundle:nil];
    if (self) {
        _conversationId = [conversationId copy] ?: @"";
        _messages = @[];
        _rows = @[];
        _pending = [NSMutableArray array];
        self.hidesBottomBarWhenPushed = YES;
    }
    return self;
}

- (void)dealloc {
    [[NSNotificationCenter defaultCenter] removeObserver:self];
}

- (void)viewDidLoad {
    [super viewDidLoad];
    self.view.backgroundColor = MoosColor(kMoosOat);

    [self buildUI];
    [self observeStore];
    [self ensureLoaded];
}

- (void)viewWillAppear:(BOOL)animated {
    [super viewWillAppear:animated];
    [self registerKeyboard];
    [MoosStore sharedStore].viewingConversationId = self.conversationId;
}

- (void)viewWillDisappear:(BOOL)animated {
    [super viewWillDisappear:animated];
    [self unregisterKeyboard];
    if ([MoosStore sharedStore].viewingConversationId == self.conversationId) {
        [MoosStore sharedStore].viewingConversationId = nil;
    }
}

- (UIStatusBarStyle)preferredStatusBarStyle {
    return UIStatusBarStyleDarkContent;
}

#pragma mark - UI construction

- (void)buildUI {
    MoosTopBar *topBar = [[MoosTopBar alloc] initWithTitle:@"会话" subtitle:nil large:NO];
    topBar.showBack = YES;
    __weak typeof(self) weakSelf = self;
    topBar.onBack = ^{
        [weakSelf.navigationController popViewControllerAnimated:YES];
    };
    UIButton *star = [topBar addActionButtonWithSymbol:@"star" accessibilityLabel:@"星标"];
    [star addTarget:self action:@selector(toggleStarTapped) forControlEvents:UIControlEventTouchUpInside];
    UIButton *more = [topBar addActionButtonWithSymbol:@"ellipsis.circle" accessibilityLabel:@"更多"];
    [more addTarget:self action:@selector(openActionsSheet) forControlEvents:UIControlEventTouchUpInside];
    self.topBar = topBar;
    self.starButton = star;

    // Conversation header strip
    UIView *header = [[UIView alloc] init];
    header.backgroundColor = MoosColor(kMoosPaper);
    header.layer.borderColor = MoosColor(kMoosLineSoft).CGColor;
    header.layer.borderWidth = 1.0 / UIScreen.mainScreen.scale;
    MoosAvatarView *avatar = [[MoosAvatarView alloc] initWithName:@"" colorHex:nil diameter:40];
    avatar.tag = 7;
    UILabel *title = [MoosUI labelWithText:@"…" font:[MoosTheme listPrimaryFont] color:MoosColor(kMoosInk)];
    title.translatesAutoresizingMaskIntoConstraints = NO;
    UILabel *subtitle = [MoosUI labelWithText:@"" font:[MoosTheme smallFont] color:MoosColor(kMoosInk3)];
    subtitle.translatesAutoresizingMaskIntoConstraints = NO;
    MoosPillLabel *status = [[MoosPillLabel alloc] initWithText:@"进行中" color:MoosColor(kMoosForest) background:MoosColor(kMoosForestSoft)];
    UIStackView *textStack = [MoosUI stackWithViews:@[title, subtitle] axis:UILayoutConstraintAxisVertical spacing:2];
    UIStackView *row = [[UIStackView alloc] initWithArrangedSubviews:@[avatar, textStack, status]];
    row.axis = UILayoutConstraintAxisHorizontal;
    row.alignment = UIStackViewAlignmentCenter;
    row.spacing = 10;
    row.translatesAutoresizingMaskIntoConstraints = NO;
    [header addSubview:row];
    [NSLayoutConstraint activateConstraints:@[
        [row.leadingAnchor constraintEqualToAnchor:header.leadingAnchor constant:16],
        [row.trailingAnchor constraintEqualToAnchor:header.trailingAnchor constant:-16],
        [row.topAnchor constraintEqualToAnchor:header.topAnchor constant:8],
        [row.bottomAnchor constraintEqualToAnchor:header.bottomAnchor constant:-8],
    ]];
    self.headerView = header;
    self.headerTitle = title;
    self.headerSubtitle = subtitle;
    self.statusPill = status;

    UITableView *tableView = [[UITableView alloc] initWithFrame:CGRectZero style:UITableViewStylePlain];
    tableView.backgroundColor = MoosColor(kMoosOat);
    tableView.separatorStyle = UITableViewCellSeparatorStyleNone;
    tableView.dataSource = self;
    tableView.delegate = self;
    tableView.estimatedRowHeight = 88;
    tableView.rowHeight = UITableViewAutomaticDimension;
    tableView.keyboardDismissMode = UIScrollViewKeyboardDismissModeOnDrag;
    tableView.translatesAutoresizingMaskIntoConstraints = NO;
    [tableView registerClass:[MoosMessageCell class] forCellReuseIdentifier:@"MoosMessageCell"];
    self.tableView = tableView;

    [self buildComposer];

    UIStackView *root = [[UIStackView alloc] initWithArrangedSubviews:@[topBar, header, tableView]];
    root.axis = UILayoutConstraintAxisVertical;
    root.spacing = 0;
    root.translatesAutoresizingMaskIntoConstraints = NO;
    [self.view addSubview:root];
    self.rootStack = root;
    [NSLayoutConstraint activateConstraints:@[
        [root.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor],
        [root.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor],
        [root.topAnchor constraintEqualToAnchor:self.view.safeAreaLayoutGuide.topAnchor],
        [root.bottomAnchor constraintEqualToAnchor:self.view.bottomAnchor],
    ]];

    // Loading / error overlay
    UIView *overlay = [[UIView alloc] init];
    overlay.backgroundColor = MoosColor(kMoosOat);
    overlay.translatesAutoresizingMaskIntoConstraints = NO;
    UIActivityIndicatorView *spinner = [[UIActivityIndicatorView alloc] initWithActivityIndicatorStyle:UIActivityIndicatorViewStyleMedium];
    spinner.color = MoosColor(kMoosForest);
    spinner.translatesAutoresizingMaskIntoConstraints = NO;
    UILabel *label = [MoosUI labelWithText:@"加载会话…" font:[MoosTheme auxFont] color:MoosColor(kMoosInk3)];
    label.textAlignment = NSTextAlignmentCenter;
    label.translatesAutoresizingMaskIntoConstraints = NO;
    MoosButton *retry = [MoosButton buttonWithTitle:@"重试" symbol:@"arrow.clockwise" style:MoosButtonStylePrimary size:MoosButtonSizeMedium target:self action:@selector(retryTapped)];
    retry.hidden = YES;
    retry.translatesAutoresizingMaskIntoConstraints = NO;
    [overlay addSubview:spinner];
    [overlay addSubview:label];
    [overlay addSubview:retry];
    [NSLayoutConstraint activateConstraints:@[
        [spinner.centerXAnchor constraintEqualToAnchor:overlay.centerXAnchor],
        [spinner.centerYAnchor constraintEqualToAnchor:overlay.centerYAnchor constant:-28],
        [label.topAnchor constraintEqualToAnchor:spinner.bottomAnchor constant:12],
        [label.leadingAnchor constraintEqualToAnchor:overlay.leadingAnchor constant:32],
        [label.trailingAnchor constraintEqualToAnchor:overlay.trailingAnchor constant:-32],
        [retry.topAnchor constraintEqualToAnchor:label.bottomAnchor constant:16],
        [retry.centerXAnchor constraintEqualToAnchor:overlay.centerXAnchor],
        [overlay.leadingAnchor constraintEqualToAnchor:tableView.leadingAnchor],
        [overlay.trailingAnchor constraintEqualToAnchor:tableView.trailingAnchor],
        [overlay.topAnchor constraintEqualToAnchor:tableView.topAnchor],
        [overlay.bottomAnchor constraintEqualToAnchor:tableView.bottomAnchor],
    ]];
    [self.view insertSubview:overlay aboveSubview:tableView];
    self.stateOverlay = overlay;
    self.stateSpinner = spinner;
    self.stateLabel = label;
    self.stateRetryButton = retry;
}

- (void)buildComposer {
    UIView *composer = [[UIView alloc] init];
    composer.backgroundColor = MoosColor(kMoosCard);
    composer.layer.borderColor = MoosColor(kMoosLineSoft).CGColor;
    composer.layer.borderWidth = 1.0 / UIScreen.mainScreen.scale;

    UISegmentedControl *mode = [[UISegmentedControl alloc] initWithItems:@[@"回复", @"内部备注"]];
    mode.selectedSegmentIndex = 0;
    mode.translatesAutoresizingMaskIntoConstraints = NO;
    [mode addTarget:self action:@selector(modeChanged:) forControlEvents:UIControlEventValueChanged];
    [composer addSubview:mode];
    self.modeControl = mode;

    UIButton *email = [UIButton buttonWithType:UIButtonTypeSystem];
    email.translatesAutoresizingMaskIntoConstraints = NO;
    email.titleLabel.font = [MoosTheme smallFont];
    [email setTitle:@"同时发送邮件" forState:UIControlStateNormal];
    [email setTitleColor:MoosColor(kMoosInk3) forState:UIControlStateNormal];
    [email addTarget:self action:@selector(emailToggleTapped) forControlEvents:UIControlEventTouchUpInside];
    email.hidden = YES;
    [composer addSubview:email];
    self.sendEmailButton = email;

    UIStackView *pending = [[UIStackView alloc] init];
    pending.axis = UILayoutConstraintAxisHorizontal;
    pending.spacing = 6;
    pending.translatesAutoresizingMaskIntoConstraints = NO;
    pending.hidden = YES;
    [composer addSubview:pending];
    self.pendingStack = pending;

    UITextView *textView = [[UITextView alloc] init];
    textView.backgroundColor = MoosColor(kMoosOat);
    textView.layer.cornerRadius = 12;
    textView.layer.borderColor = MoosColor(kMoosLine).CGColor;
    textView.layer.borderWidth = 1;
    textView.font = [MoosTheme bodyFont];
    textView.textColor = MoosColor(kMoosInk);
    textView.textContainerInset = UIEdgeInsetsMake(10, 10, 10, 10);
    textView.translatesAutoresizingMaskIntoConstraints = NO;
    textView.delegate = self;
    [composer addSubview:textView];
    self.textView = textView;
    self.textViewHeight = [textView.heightAnchor constraintEqualToConstant:44];

    UIButton *attach = [MoosUI iconButtonWithSymbol:@"paperclip" color:MoosColor(kMoosInk2)];
    [attach addTarget:self action:@selector(openAttachSheet) forControlEvents:UIControlEventTouchUpInside];
    UIButton *canned = [MoosUI iconButtonWithSymbol:@"bolt" color:MoosColor(kMoosInk2)];
    [canned addTarget:self action:@selector(openCannedSheet) forControlEvents:UIControlEventTouchUpInside];
    UIButton *ai = [MoosUI iconButtonWithSymbol:@"sparkles" color:MoosColor(kMoosForest)];
    [ai addTarget:self action:@selector(openAISheet) forControlEvents:UIControlEventTouchUpInside];
    MoosButton *send = [MoosButton buttonWithTitle:@"发送" symbol:@"arrow.up" style:MoosButtonStylePrimary size:MoosButtonSizeSmall target:self action:@selector(sendTapped)];
    UIStackView *actions = [[UIStackView alloc] initWithArrangedSubviews:@[attach, canned, ai, [MoosUI spacer], send]];
    actions.axis = UILayoutConstraintAxisHorizontal;
    actions.alignment = UIStackViewAlignmentCenter;
    actions.spacing = 2;
    actions.translatesAutoresizingMaskIntoConstraints = NO;
    [composer addSubview:actions];
    self.attachButton = attach;
    self.cannedButton = canned;
    self.aiButton = ai;
    self.sendButton = send;

    [NSLayoutConstraint activateConstraints:@[
        [mode.topAnchor constraintEqualToAnchor:composer.topAnchor constant:8],
        [mode.leadingAnchor constraintEqualToAnchor:composer.leadingAnchor constant:16],
        [email.centerYAnchor constraintEqualToAnchor:mode.centerYAnchor],
        [email.trailingAnchor constraintEqualToAnchor:composer.trailingAnchor constant:-16],
        [pending.topAnchor constraintEqualToAnchor:mode.bottomAnchor constant:6],
        [pending.leadingAnchor constraintEqualToAnchor:composer.leadingAnchor constant:16],
        [pending.trailingAnchor constraintEqualToAnchor:composer.trailingAnchor constant:-16],
        [textView.topAnchor constraintEqualToAnchor:pending.bottomAnchor constant:6],
        [textView.leadingAnchor constraintEqualToAnchor:composer.leadingAnchor constant:12],
        [textView.trailingAnchor constraintEqualToAnchor:composer.trailingAnchor constant:-12],
        self.textViewHeight,
        [actions.topAnchor constraintEqualToAnchor:textView.bottomAnchor constant:4],
        [actions.leadingAnchor constraintEqualToAnchor:composer.leadingAnchor constant:10],
        [actions.trailingAnchor constraintEqualToAnchor:composer.trailingAnchor constant:-10],
        [actions.bottomAnchor constraintEqualToAnchor:composer.bottomAnchor constant:-6],
    ]];
    self.composer = composer;
    self.composerBottom = [composer.bottomAnchor constraintEqualToAnchor:self.view.bottomAnchor];
    [self.view addSubview:composer];
    [NSLayoutConstraint activateConstraints:@[
        [composer.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor],
        [composer.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor],
        self.composerBottom,
    ]];
    self.tableView.contentInset = UIEdgeInsetsMake(0, 0, 190, 0);
}

#pragma mark - Keyboard

- (void)registerKeyboard {
    [[NSNotificationCenter defaultCenter] addObserver:self
                                             selector:@selector(keyboardWillChange:)
                                                 name:UIKeyboardWillChangeFrameNotification
                                               object:nil];
}

- (void)unregisterKeyboard {
    [[NSNotificationCenter defaultCenter] removeObserver:self name:UIKeyboardWillChangeFrameNotification object:nil];
}

- (void)keyboardWillChange:(NSNotification *)notification {
    CGRect frame = [notification.userInfo[UIKeyboardFrameEndUserInfoKey] CGRectValue];
    CGFloat overlap = MAX(0, CGRectGetHeight(self.view.bounds) - CGRectGetMinY(frame));
    self.composerBottom.constant = -overlap;
    NSTimeInterval duration = [notification.userInfo[UIKeyboardAnimationDurationUserInfoKey] doubleValue];
    [UIView animateWithDuration:duration animations:^{ [self.view layoutIfNeeded]; }];
}

#pragma mark - Store events

- (void)observeStore {
    NSNotificationCenter *nc = [NSNotificationCenter defaultCenter];
    [nc addObserver:self selector:@selector(storeChanged:) name:MOOS_STORE_CHANGED_NOTIFICATION object:nil];
    [nc addObserver:self selector:@selector(storeChanged:) name:MoosStoreConversationChangedNotification object:nil];
}

- (void)storeChanged:(NSNotification *)notification {
    NSDictionary *fresh = [[MoosStore sharedStore] conversationWithId:self.conversationId];
    if (fresh != nil) {
        NSDictionary *old = self.conversation;
        self.conversation = fresh;
        NSArray *incoming = MoosArray(fresh[@"messages"]);
        if (incoming.count > 0) self.messages = incoming;
        [self renderHeader];
        [self buildRows];
        [self.tableView reloadData];
        if (old == nil || [self isNearBottom]) [self scrollToBottomAnimated:old != nil];
    }
    [self updateSendState];
}

- (BOOL)isNearBottom {
    UIScrollView *tv = self.tableView;
    return tv.contentSize.height <= tv.bounds.size.height ||
           tv.contentOffset.y + tv.bounds.size.height >= tv.contentSize.height - 120;
}

- (void)scrollToBottomAnimated:(BOOL)animated {
    dispatch_async(dispatch_get_main_queue(), ^{
        CGFloat y = MAX(0, self.tableView.contentSize.height - self.tableView.bounds.size.height);
        [self.tableView setContentOffset:CGPointMake(0, y) animated:animated];
    });
}

#pragma mark - Loading

- (void)ensureLoaded {
    if (self.loaded || self.loading) return;
    self.loading = YES;
    self.stateOverlay.hidden = NO;
    self.stateSpinner.hidden = NO;
    [self.stateSpinner startAnimating];
    self.stateLabel.text = @"加载会话…";
    self.stateRetryButton.hidden = YES;

    MoosStore *store = [MoosStore sharedStore];
    NSDictionary *cached = [store conversationWithId:self.conversationId];
    if (cached != nil) {
        self.conversation = cached;
        self.messages = MoosArray(cached[@"messages"]);
    }
    [store refreshConversationsWithCompletion:^(NSError *error) {
        [self finishLoadingWithError:error];
    }];
}

- (void)finishLoadingWithError:(NSError *)error {
    self.loading = NO;
    MoosStore *store = [MoosStore sharedStore];
    NSDictionary *fresh = [store conversationWithId:self.conversationId];
    if (fresh != nil || error == nil) {
        self.loaded = YES;
        self.loadError = nil;
        self.conversation = fresh ?: self.conversation;
        self.messages = MoosArray(self.conversation[@"messages"]);
        self.stateOverlay.hidden = YES;
        [self.stateSpinner stopAnimating];
        [self renderHeader];
        [self buildRows];
        [self.tableView reloadData];
        [self scrollToBottomAnimated:NO];
        [self markRead];
    } else {
        self.loadError = error;
        self.stateSpinner.hidden = YES;
        [self.stateSpinner stopAnimating];
        self.stateLabel.text = [MoosApi messageForError:error] ?: @"加载失败";
        self.stateRetryButton.hidden = NO;
    }
    [self updateSendState];
}

- (void)retryTapped {
    self.loaded = NO;
    [self ensureLoaded];
}

- (void)markRead {
    NSString *cid = self.conversationId;
    [[MoosStore sharedStore] markConversationRead:cid completion:nil];
}

#pragma mark - Header & rows

- (void)renderHeader {
    NSDictionary *conversation = self.conversation ?: @{};
    NSDictionary *contact = MoosDict(conversation[@"contact"]);
    NSString *name = MoosString(contact[@"name"]);
    if (name.length == 0) name = MoosStringOr(conversation[@"subject"], @"会话");
    self.headerTitle.text = name;
    NSString *channel = [MoosTheme channelLabel:MoosString(conversation[@"channel"])];
    NSString *site = MoosString(MoosDict(conversation[@"site"])[@"name"]);
    NSString *sub = channel.length > 0 ? channel : @"客服会话";
    if (site.length > 0) sub = [sub stringByAppendingFormat:@" · %@", site];
    self.headerSubtitle.text = sub;
    [self.topBar setTitle:name subtitle:nil];

    NSString *status = MoosString(conversation[@"status"]);
    [self.statusPill setText:[MoosTheme conversationStatusLabel:status]
                       color:[MoosTheme conversationStatusColor:status]
                  background:[MoosTheme conversationStatusBackground:status]];

    BOOL starred = MoosBool(conversation[@"starred"]);
    UIImageSymbolWeight weight = starred ? UIImageSymbolWeightSemibold : UIImageSymbolWeightRegular;
    [self.starButton setImage:MoosSymbol(starred ? @"star.fill" : @"star", 17, weight) forState:UIControlStateNormal];
    self.starButton.tintColor = starred ? MoosColor(kMoosGold) : MoosColor(kMoosInk2);

    MoosAvatarView *avatar = (MoosAvatarView *)[self.headerView viewWithTag:7];
    [avatar configureWithName:name colorHex:MoosString(contact[@"avatar_color"])];
    [self updateEmailRow];
}

- (void)buildRows {
    NSMutableArray<NSDictionary *> *rows = [NSMutableArray array];
    NSString *lastDay = nil;
    NSArray<NSDictionary *> *messages = self.messages;
    for (NSUInteger i = 0; i < messages.count; i++) {
        NSDictionary *msg = messages[i];
        NSDate *date = MoosDateFromISO(msg[@"created_at"]);
        NSString *day = date ? MoosFormatDayTitle(date) : @"";
        if (![day isEqualToString:lastDay]) {
            [rows addObject:@{ MoosMessageRowKindKey: @"day", MoosMessageRowTitleKey: day }];
            lastDay = day;
        }
        NSString *author = MoosString(msg[@"author_id"]);
        BOOL showAvatar = YES;
        BOOL isLast = YES;
        if (i + 1 < messages.count) {
            NSDictionary *next = messages[i + 1];
            NSDate *nextDate = MoosDateFromISO(next[@"created_at"]);
            NSString *nextDay = nextDate ? MoosFormatDayTitle(nextDate) : @"";
            if ([nextDay isEqualToString:day] &&
                [MoosString(next[@"author_id"]) isEqualToString:author] &&
                [MoosString(next[@"author_type"]) isEqualToString:MoosString(msg[@"author_type"])]) {
                isLast = NO;
                if (i > 0) {
                    NSDictionary *prev = messages[i - 1];
                    NSDate *prevDate = MoosDateFromISO(prev[@"created_at"]);
                    NSString *prevDay = prevDate ? MoosFormatDayTitle(prevDate) : @"";
                    showAvatar = !([prevDay isEqualToString:day] &&
                                   [MoosString(prev[@"author_id"]) isEqualToString:author] &&
                                   [MoosString(prev[@"author_type"]) isEqualToString:MoosString(msg[@"author_type"])]);
                }
            }
        }
        [rows addObject:@{
            MoosMessageRowKindKey: @"message",
            MoosMessageRowMessageKey: msg,
            MoosMessageRowShowAvatarKey: @(showAvatar),
            MoosMessageRowIsLastKey: @(isLast),
            MoosMessageRowContactKey: MoosDict(self.conversation[@"contact"]),
        }];
    }
    self.rows = rows;
}

#pragma mark - Message table

- (NSInteger)tableView:(UITableView *)tableView numberOfRowsInSection:(NSInteger)section {
    return (NSInteger)self.rows.count;
}

- (UITableViewCell *)tableView:(UITableView *)tableView cellForRowAtIndexPath:(NSIndexPath *)indexPath {
    MoosMessageCell *cell = (MoosMessageCell *)[tableView dequeueReusableCellWithIdentifier:@"MoosMessageCell" forIndexPath:indexPath];
    if (indexPath.row >= (NSInteger)self.rows.count) return cell;
    NSDictionary *row = self.rows[(NSUInteger)indexPath.row];
    __weak typeof(self) weakSelf = self;
    cell.onImageTap = ^(NSArray<NSDictionary *> *images, NSUInteger index) {
        [weakSelf openImageGallery:images index:index];
    };
    cell.onFileTap = ^(NSDictionary *attachment) {
        [weakSelf openFileAttachment:attachment];
    };
    [cell configureWithRow:row currentMemberId:[[MoosStore sharedStore] currentMemberId]];
    return cell;
}

- (void)openImageGallery:(NSArray<NSDictionary *> *)images index:(NSUInteger)index {
    if (images.count == 0) return;
    NSMutableArray<NSString *> *urls = [NSMutableArray array];
    for (NSDictionary *item in images) {
        NSString *url = MoosString(item[@"url"]);
        if (url.length > 0) [urls addObject:url];
    }
    if (urls.count == 0) return;
    NSUInteger safeIndex = MIN(index, urls.count - 1);
    NSURL *url = [[MoosApi sharedApi] absoluteURLForPath:urls[safeIndex]];
    [ImageViewerViewController presentFrom:self imageURL:url title:MoosString(images[safeIndex][@"name"]) subtitle:nil];
}

- (void)openFileAttachment:(NSDictionary *)attachment {
    if (![attachment isKindOfClass:[NSDictionary class]]) return;
    self.previewAttachment = attachment;
    NSString *name = MoosString(attachment[@"name"]);
    NSString *path = MoosString(attachment[@"url"]);
    NSURL *url = [[MoosApi sharedApi] absoluteURLForPath:path];
    if (url == nil) return;

    __weak typeof(self) weakSelf = self;
    [[MoosApi sharedApi] downloadURL:url completion:^(NSData *data, NSError *error) {
        if (error != nil || data.length == 0) {
            [MoosToast showMessage:[MoosApi messageForError:error] ?: @"下载失败" style:MoosToastStyleError];
            return;
        }
        NSString *filename = name.length > 0 ? name : (url.lastPathComponent ?: @"attachment");
        NSString *tmp = [NSTemporaryDirectory() stringByAppendingPathComponent:filename];
        if (![data writeToFile:tmp atomically:YES]) {
            [MoosToast showMessage:@"无法保存文件" style:MoosToastStyleError];
            return;
        }
        dispatch_async(dispatch_get_main_queue(), ^{
            [weakSelf showFileSheetForURL:[NSURL fileURLWithPath:tmp] filename:filename];
        });
    }];
}

- (void)showFileSheetForURL:(NSURL *)fileURL filename:(NSString *)filename {
    UIView *content = [[UIView alloc] init];
    MoosButton *preview = [MoosButton buttonWithTitle:@"预览" symbol:@"eye" style:MoosButtonStyleSoft size:MoosButtonSizeLarge target:nil action:nil];
    MoosButton *share = [MoosButton buttonWithTitle:@"分享 / 保存" symbol:@"square.and.arrow.up" style:MoosButtonStylePrimary size:MoosButtonSizeLarge target:nil action:nil];
    [preview addTarget:self action:@selector(previewDownloadedFile) forControlEvents:UIControlEventTouchUpInside];
    [share addTarget:self action:@selector(shareDownloadedFile) forControlEvents:UIControlEventTouchUpInside];
    UIStackView *stack = [MoosUI stackWithViews:@[preview, share] axis:UILayoutConstraintAxisVertical spacing:10];
    stack.translatesAutoresizingMaskIntoConstraints = NO;
    [content addSubview:stack];
    [NSLayoutConstraint activateConstraints:@[
        [stack.topAnchor constraintEqualToAnchor:content.topAnchor constant:8],
        [stack.leadingAnchor constraintEqualToAnchor:content.leadingAnchor constant:20],
        [stack.trailingAnchor constraintEqualToAnchor:content.trailingAnchor constant:-20],
        [stack.bottomAnchor constraintEqualToAnchor:content.bottomAnchor constant:-24],
    ]];
    [MoosSheetViewController presentFrom:self title:filename contentView:content large:NO];
}

- (void)previewDownloadedFile {
    NSString *name = MoosString(self.previewAttachment[@"name"]);
    NSString *tmp = [NSTemporaryDirectory() stringByAppendingPathComponent:name.length > 0 ? name : @"attachment"];
    NSURL *url = [NSURL fileURLWithPath:tmp];
    if (![QLPreviewController canPreviewItem:url]) {
        [MoosToast showMessage:@"此文件不支持预览，请使用分享保存" style:MoosToastStyleInfo];
        return;
    }
    [self dismissViewControllerAnimated:YES completion:^{
        QLPreviewController *ql = [[QLPreviewController alloc] init];
        ql.dataSource = self;
        [self presentViewController:ql animated:YES completion:nil];
    }];
}

- (void)shareDownloadedFile {
    NSString *name = MoosString(self.previewAttachment[@"name"]);
    NSString *tmp = [NSTemporaryDirectory() stringByAppendingPathComponent:name.length > 0 ? name : @"attachment"];
    NSURL *url = [NSURL fileURLWithPath:tmp];
    [self dismissViewControllerAnimated:YES completion:^{
        UIActivityViewController *activity = [[UIActivityViewController alloc] initWithActivityItems:@[url] applicationActivities:nil];
        activity.popoverPresentationController.sourceView = self.view;
        activity.popoverPresentationController.sourceRect = CGRectMake(self.view.bounds.size.width / 2, self.view.bounds.size.height - 120, 1, 1);
        [self presentViewController:activity animated:YES completion:nil];
    }];
}

- (NSInteger)numberOfPreviewItemsInPreviewController:(QLPreviewController *)controller {
    return 1;
}

- (id<QLPreviewItem>)previewController:(QLPreviewController *)controller previewItemAtIndex:(NSInteger)index {
    NSString *name = MoosString(self.previewAttachment[@"name"]);
    NSString *tmp = [NSTemporaryDirectory() stringByAppendingPathComponent:name.length > 0 ? name : @"attachment"];
    return [NSURL fileURLWithPath:tmp];
}

#pragma mark - Composer

- (void)modeChanged:(UISegmentedControl *)sender {
    self.internalMode = (sender.selectedSegmentIndex == 1);
    self.textView.backgroundColor = self.internalMode ? MoosColor(kMoosGoldSoft) : MoosColor(kMoosOat);
    [self updateEmailRow];
    [self updateSendState];
}

- (void)emailToggleTapped {
    self.sendEmail = !self.sendEmail;
    [self updateEmailRow];
}

- (void)updateEmailRow {
    BOOL emailAvailable = [MoosStore sharedStore].emailConfigured &&
                          MoosString(MoosDict(self.conversation[@"contact"])[@"email"]).length > 0;
    self.sendEmailButton.hidden = !(emailAvailable && !self.internalMode);
    NSString *symbol = self.sendEmail ? @"checkmark.square.fill" : @"square";
    [self.sendEmailButton setTitle:[NSString stringWithFormat:@"%@ 同时发送邮件", symbol] forState:UIControlStateNormal];
    [self.sendEmailButton setTitleColor:self.sendEmail ? MoosColor(kMoosForest) : MoosColor(kMoosInk3) forState:UIControlStateNormal];
}

- (void)updateSendState {
    BOOL hasContent = self.textView.text.length > 0 || self.pending.count > 0;
    for (NSDictionary *item in self.pending) {
        if (MoosBool(item[@"uploading"])) hasContent = NO;
    }
    self.sendButton.enabled = hasContent && !self.sending;
    self.sendButton.loading = self.sending;
}

- (void)textViewDidChange:(UITextView *)textView {
    CGSize size = [textView sizeThatFits:CGSizeMake(textView.bounds.size.width, CGFLOAT_MAX)];
    self.textViewHeight.constant = MIN(kComposerMaxHeight, MAX(44, ceil(size.height)));
    [self updateSendState];
}

- (void)renderPending {
    [self.pendingStack.arrangedSubviews makeObjectsPerformSelector:@selector(removeFromSuperview)];
    self.pendingStack.hidden = self.pending.count == 0;
    __weak typeof(self) weakSelf = self;
    for (NSDictionary *item in self.pending) {
        MoosPendingAttachmentView *chip = [[MoosPendingAttachmentView alloc] initWithName:MoosString(item[@"name"]) uploading:MoosBool(item[@"uploading"])];
        chip.attachmentId = MoosString(item[@"attachmentId"]);
        chip.onRemove = ^{ [weakSelf removePendingItem:item]; };
        [self.pendingStack addArrangedSubview:chip];
    }
}

- (void)removePendingItem:(NSDictionary *)item {
    [self.pending removeObjectIdenticalTo:item];
    [self renderPending];
    [self updateSendState];
}

#pragma mark - Attachments & upload

- (void)openAttachSheet {
    UIView *content = [[UIView alloc] init];
    MoosButton *camera = [MoosButton buttonWithTitle:@"拍照" symbol:@"camera" style:MoosButtonStyleSoft size:MoosButtonSizeLarge target:nil action:nil];
    MoosButton *library = [MoosButton buttonWithTitle:@"相册" symbol:@"photo" style:MoosButtonStyleSoft size:MoosButtonSizeLarge target:nil action:nil];
    MoosButton *files = [MoosButton buttonWithTitle:@"文件" symbol:@"folder" style:MoosButtonStyleSoft size:MoosButtonSizeLarge target:nil action:nil];
    [camera addTarget:self action:@selector(pickCamera) forControlEvents:UIControlEventTouchUpInside];
    [library addTarget:self action:@selector(pickPhotoLibrary) forControlEvents:UIControlEventTouchUpInside];
    [files addTarget:self action:@selector(pickFiles) forControlEvents:UIControlEventTouchUpInside];
    UIStackView *stack = [MoosUI stackWithViews:@[camera, library, files] axis:UILayoutConstraintAxisVertical spacing:10];
    stack.translatesAutoresizingMaskIntoConstraints = NO;
    [content addSubview:stack];
    [NSLayoutConstraint activateConstraints:@[
        [stack.topAnchor constraintEqualToAnchor:content.topAnchor constant:8],
        [stack.leadingAnchor constraintEqualToAnchor:content.leadingAnchor constant:20],
        [stack.trailingAnchor constraintEqualToAnchor:content.trailingAnchor constant:-20],
        [stack.bottomAnchor constraintEqualToAnchor:content.bottomAnchor constant:-24],
    ]];
    [MoosSheetViewController presentFrom:self title:@"添加附件" contentView:content large:NO];
}

- (void)addPickedData:(NSData *)data name:(NSString *)name mime:(NSString *)mime {
    if (data.length == 0) return;
    if (data.length > [MoosApi sharedApi].maxUploadBytes) {
        [MoosToast showMessage:@"附件不能超过 8MB" style:MoosToastStyleError];
        return;
    }
    if (self.pending.count >= kMaxPendingAttachments) {
        [MoosToast showMessage:@"最多添加 6 个附件" style:MoosToastStyleError];
        return;
    }
    NSMutableDictionary *item = [@{ @"name": name.length > 0 ? name : @"attachment",
                                    @"data": data,
                                    @"mime": mime.length > 0 ? mime : @"application/octet-stream",
                                    @"uploading": @YES } mutableCopy];
    [self.pending addObject:item];
    [self renderPending];
    [self updateSendState];

    __weak typeof(self) weakSelf = self;
    [[MoosApi sharedApi] uploadData:data filename:item[@"name"] mimeType:item[@"mime"] completion:^(NSDictionary *attachment, NSError *error) {
        dispatch_async(dispatch_get_main_queue(), ^{
            ConversationViewController *strong = weakSelf;
            if (strong == nil) return;
            NSMutableDictionary *mutable = [item mutableCopy];
            if (error != nil || attachment == nil) {
                [strong.pending removeObjectIdenticalTo:item];
                [strong renderPending];
                [strong updateSendState];
                [MoosToast showMessage:[MoosApi messageForError:error] ?: @"附件上传失败" style:MoosToastStyleError];
                return;
            }
            mutable[@"attachmentId"] = MoosString(attachment[@"id"]);
            mutable[@"uploading"] = @NO;
            NSUInteger idx = [strong.pending indexOfObjectIdenticalTo:item];
            if (idx != NSNotFound) strong.pending[idx] = mutable;
            [strong renderPending];
            [strong updateSendState];
        });
    }];
}

- (void)pickCamera {
    [self dismissViewControllerAnimated:YES completion:^{
        if (![UIImagePickerController isSourceTypeAvailable:UIImagePickerControllerSourceTypeCamera]) {
            [MoosToast showMessage:@"当前设备不支持相机" style:MoosToastStyleInfo];
            return;
        }
        UIImagePickerController *picker = [[UIImagePickerController alloc] init];
        picker.sourceType = UIImagePickerControllerSourceTypeCamera;
        picker.mediaTypes = @[@"public.image"];
        picker.delegate = self;
        [self presentViewController:picker animated:YES completion:nil];
    }];
}

- (void)pickPhotoLibrary {
    [self dismissViewControllerAnimated:YES completion:^{
        PHPickerConfiguration *config = [[PHPickerConfiguration alloc] init];
        config.filter = [PHPickerFilter imagesFilter];
        config.selectionLimit = MAX(1, kMaxPendingAttachments - self.pending.count);
        PHPickerViewController *picker = [[PHPickerViewController alloc] initWithConfiguration:config];
        picker.delegate = self;
        [self presentViewController:picker animated:YES completion:nil];
    }];
}

- (void)pickFiles {
    [self dismissViewControllerAnimated:YES completion:^{
        NSMutableArray<UTType *> *types = [NSMutableArray arrayWithObject:UTTypeImage];
        UTType *pdf = UTTypePDF;
        if (pdf) [types addObject:pdf];
        UTType *plain = UTTypePlainText;
        if (plain) [types addObject:plain];
        UIDocumentPickerViewController *picker = [[UIDocumentPickerViewController alloc] initForOpeningContentTypes:types];
        picker.allowsMultipleSelection = YES;
        picker.delegate = self;
        [self presentViewController:picker animated:YES completion:nil];
    }];
}

- (void)imagePickerController:(UIImagePickerController *)picker didFinishPickingMediaWithInfo:(NSDictionary<UIImagePickerControllerInfoKey, id> *)info {
    UIImage *image = info[UIImagePickerControllerOriginalImage];
    NSData *data = image ? UIImageJPEGRepresentation(image, 0.82) : nil;
    [picker dismissViewControllerAnimated:YES completion:^{
        if (data) [self addPickedData:data name:@"photo.jpg" mime:@"image/jpeg"];
    }];
}

- (void)imagePickerControllerDidCancel:(UIImagePickerController *)picker {
    [picker dismissViewControllerAnimated:YES completion:nil];
}

- (void)picker:(PHPickerViewController *)picker didFinishPicking:(NSArray<PHPickerResult *> *)results {
    [picker dismissViewControllerAnimated:YES completion:nil];
    for (PHPickerResult *result in results) {
        [result.itemProvider loadDataRepresentationForContentType:UTTypeImage completionHandler:^(NSData *data, NSError *error) {
            dispatch_async(dispatch_get_main_queue(), ^{
                if (data) [self addPickedData:data name:@"photo.jpg" mime:@"image/jpeg"];
            });
        }];
    }
}

- (void)documentPicker:(UIDocumentPickerViewController *)controller didPickDocumentsAtURLs:(NSArray<NSURL *> *)urls {
    [controller dismissViewControllerAnimated:YES completion:nil];
    for (NSURL *url in urls) {
        BOOL secured = [url startAccessingSecurityScopedResource];
        NSData *data = [NSData dataWithContentsOfURL:url];
        if (secured) [url stopAccessingSecurityScopedResource];
        NSString *name = url.lastPathComponent ?: @"file";
        NSString *ext = name.pathExtension.lowercaseString;
        NSString *mime = @"application/octet-stream";
        if ([ext isEqualToString:@"jpg"] || [ext isEqualToString:@"jpeg"]) mime = @"image/jpeg";
        else if ([ext isEqualToString:@"png"]) mime = @"image/png";
        else if ([ext isEqualToString:@"pdf"]) mime = @"application/pdf";
        else if ([ext isEqualToString:@"txt"]) mime = @"text/plain";
        [self addPickedData:data name:name mime:mime];
    }
}

- (void)documentPickerWasCancelled:(UIDocumentPickerViewController *)controller {
    [controller dismissViewControllerAnimated:YES completion:nil];
}

- (void)sendTapped {
    if (self.sending) return;
    for (NSDictionary *item in self.pending) {
        if (MoosBool(item[@"uploading"])) {
            [MoosToast showMessage:@"附件仍在上传，请稍候" style:MoosToastStyleInfo];
            return;
        }
    }
    NSString *body = [self.textView.text stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
    NSMutableArray<NSString *> *attachments = [NSMutableArray array];
    for (NSDictionary *item in self.pending) {
        NSString *aid = MoosString(item[@"attachmentId"]);
        if (aid.length > 0) [attachments addObject:aid];
    }
    if (body.length == 0 && attachments.count == 0) return;

    BOOL internal = self.internalMode;
    BOOL sendEmail = (!internal && self.sendEmail && [MoosStore sharedStore].emailConfigured);
    NSString *cid = self.conversationId;
    self.sending = YES;
    [self updateSendState];

    __weak typeof(self) weakSelf = self;
    [[MoosStore sharedStore] sendMessageInConversation:cid
                                                  body:body
                                         attachmentIds:attachments
                                              internal:internal
                                             sendEmail:sendEmail
                                            completion:^(NSDictionary *message, NSDictionary *conversation, NSDictionary *emailMeta, NSError *error) {
        dispatch_async(dispatch_get_main_queue(), ^{
            ConversationViewController *strong = weakSelf;
            if (strong == nil) return;
            strong.sending = NO;
            if (error != nil) {
                [strong updateSendState];
                [MoosToast showMessage:[MoosApi messageForError:error] ?: @"发送失败，草稿已保留" style:MoosToastStyleError];
                return;
            }
            strong.textView.text = @"";
            [strong textViewDidChange:strong.textView];
            [strong.pending removeAllObjects];
            [strong renderPending];
            if (conversation != nil) {
                strong.conversation = conversation;
                strong.messages = MoosArray(conversation[@"messages"]);
                [strong renderHeader];
            }
            [strong buildRows];
            [strong.tableView reloadData];
            [strong scrollToBottomAnimated:YES];
            [strong updateSendState];
        });
    }];
}

#pragma mark - Canned replies

- (void)openCannedSheet {
    NSArray<NSDictionary *> *canned = [[MoosStore sharedStore] filteredCannedWithSearch:@""];
    UIView *content = [[UIView alloc] init];
    MoosSearchField *search = [[MoosSearchField alloc] initWithPlaceholder:@"搜索快捷回复"];
    search.translatesAutoresizingMaskIntoConstraints = NO;
    UITableView *table = [[UITableView alloc] initWithFrame:CGRectZero style:UITableViewStylePlain];
    table.translatesAutoresizingMaskIntoConstraints = NO;
    table.backgroundColor = MoosColor(kMoosPaper);
    table.separatorStyle = UITableViewCellSeparatorStyleSingleLine;
    [content addSubview:search];
    [content addSubview:table];
    [NSLayoutConstraint activateConstraints:@[
        [search.topAnchor constraintEqualToAnchor:content.topAnchor constant:8],
        [search.leadingAnchor constraintEqualToAnchor:content.leadingAnchor constant:16],
        [search.trailingAnchor constraintEqualToAnchor:content.trailingAnchor constant:-16],
        [table.topAnchor constraintEqualToAnchor:search.bottomAnchor constant:8],
        [table.leadingAnchor constraintEqualToAnchor:content.leadingAnchor],
        [table.trailingAnchor constraintEqualToAnchor:content.trailingAnchor],
        [table.bottomAnchor constraintEqualToAnchor:content.bottomAnchor],
    ]];
    __weak typeof(table) weakTable = table;
    __weak typeof(self) weakSelf = self;
    MoosSimpleTableDataSource *ds = [[MoosSimpleTableDataSource alloc] initWithItems:canned
                                                                        titleKey:@"title"
                                                                     subtitleKey:@"body"
                                                                     onSelect:^(NSDictionary *item) {
        [weakSelf insertText:MoosString(item[@"body"])];
        [weakSelf dismissViewControllerAnimated:YES completion:nil];
    }];
    table.dataSource = ds;
    table.delegate = ds;
    ds.table = table;
    search.onChange = ^(NSString *text) {
        NSArray<NSDictionary *> *items = [[MoosStore sharedStore] filteredCannedWithSearch:text];
        ds.items = items;
        (void)weakTable;
    };
    [MoosSheetViewController presentFrom:self title:@"快捷回复" contentView:content large:YES];
}

#pragma mark - AI assistant

- (void)openAISheet {
    UIView *content = [[UIView alloc] init];
    UIActivityIndicatorView *spinner = [[UIActivityIndicatorView alloc] initWithActivityIndicatorStyle:UIActivityIndicatorViewStyleMedium];
    spinner.color = MoosColor(kMoosForest);
    spinner.translatesAutoresizingMaskIntoConstraints = NO;
    UILabel *summary = [MoosUI wrappingLabelWithText:@"正在生成 AI 摘要…" font:[MoosTheme bodyFont] color:MoosColor(kMoosInk2)];
    summary.translatesAutoresizingMaskIntoConstraints = NO;
    UIStackView *stack = [MoosUI stackWithViews:@[spinner, summary] axis:UILayoutConstraintAxisVertical spacing:10];
    stack.translatesAutoresizingMaskIntoConstraints = NO;
    [content addSubview:stack];
    [NSLayoutConstraint activateConstraints:@[
        [stack.topAnchor constraintEqualToAnchor:content.topAnchor constant:12],
        [stack.leadingAnchor constraintEqualToAnchor:content.leadingAnchor constant:20],
        [stack.trailingAnchor constraintEqualToAnchor:content.trailingAnchor constant:-20],
        [stack.bottomAnchor constraintEqualToAnchor:content.bottomAnchor constant:-20],
    ]];
    [spinner startAnimating];
    [MoosSheetViewController presentFrom:self title:@"AI 助手" contentView:content large:YES];

    __weak typeof(self) weakSelf = self;
    [[MoosStore sharedStore] loadAIPayloadForConversation:self.conversationId completion:^(NSDictionary *data, NSError *error) {
        dispatch_async(dispatch_get_main_queue(), ^{
            [spinner stopAnimating];
            spinner.hidden = YES;
            if (error != nil || data == nil) {
                summary.text = [MoosApi messageForError:error] ?: @"AI 服务暂不可用";
                return;
            }
            NSMutableArray<UIView *> *blocks = [NSMutableArray array];
            NSString *sum = MoosString(data[@"summary"]);
            NSString *intent = MoosString(data[@"intent"]);
            NSString *sentiment = MoosString(data[@"sentiment"]);
            if (sum.length > 0) {
                [blocks addObject:[MoosUI labelWithText:@"摘要" font:[MoosTheme kickerFont] color:MoosColor(kMoosInk3)]];
                [blocks addObject:[MoosUI wrappingLabelWithText:sum font:[MoosTheme bodyFont] color:MoosColor(kMoosInk)]];
            }
            if (intent.length > 0 || sentiment.length > 0) {
                MoosPillLabel *pill = [[MoosPillLabel alloc] initWithText:
                    [NSString stringWithFormat:@"%@%@%@", intent, (intent.length && sentiment.length) ? @" · " : @"", sentiment]
                                                                   color:MoosColor(kMoosForest)
                                                              background:MoosColor(kMoosForestSoft)];
                [blocks addObject:pill];
            }
            NSArray *suggestions = MoosArray(data[@"suggestions"]);
            if (suggestions.count > 0) {
                [blocks addObject:[MoosUI labelWithText:@"建议回复" font:[MoosTheme kickerFont] color:MoosColor(kMoosInk3)]];
                for (id s in suggestions) {
                    NSString *text = MoosString(s);
                    if (text.length == 0) continue;
                    MoosButton *button = [MoosButton buttonWithTitle:text symbol:nil style:MoosButtonStyleSoft size:MoosButtonSizeMedium target:nil action:nil];
                    [button addTarget:weakSelf action:@selector(aiSuggestionTapped:) forControlEvents:UIControlEventTouchUpInside];
                    button.accessibilityValue = text;
                    button.accessibilityHint = @"AI建议";
                    [blocks addObject:button];
                }
            }
            if (blocks.count == 0) {
                summary.text = @"暂无 AI 建议";
                return;
            }
            UIStackView *newStack = [MoosUI stackWithViews:blocks axis:UILayoutConstraintAxisVertical spacing:8];
            newStack.translatesAutoresizingMaskIntoConstraints = NO;
            [stack removeFromSuperview];
            [content addSubview:newStack];
            UIScrollView *scroll = [[UIScrollView alloc] init];
            scroll.translatesAutoresizingMaskIntoConstraints = NO;
            [newStack removeFromSuperview];
            [scroll addSubview:newStack];
            [content addSubview:scroll];
            [NSLayoutConstraint activateConstraints:@[
                [scroll.topAnchor constraintEqualToAnchor:content.topAnchor constant:8],
                [scroll.leadingAnchor constraintEqualToAnchor:content.leadingAnchor],
                [scroll.trailingAnchor constraintEqualToAnchor:content.trailingAnchor],
                [scroll.bottomAnchor constraintEqualToAnchor:content.bottomAnchor],
                [newStack.topAnchor constraintEqualToAnchor:scroll.topAnchor constant:12],
                [newStack.leadingAnchor constraintEqualToAnchor:scroll.leadingAnchor constant:20],
                [newStack.trailingAnchor constraintEqualToAnchor:scroll.trailingAnchor constant:-20],
                [newStack.bottomAnchor constraintEqualToAnchor:scroll.bottomAnchor constant:-20],
            ]];
        });
    }];
}

- (void)aiSuggestionTapped:(MoosButton *)button {
    NSString *text = button.accessibilityValue;
    if (text.length > 0) [self insertText:text];
    [self dismissViewControllerAnimated:YES completion:nil];
}

- (void)insertText:(NSString *)text {
    self.textView.text = text.length > 0 ? [self.textView.text stringByAppendingFormat:@"%@%@", self.textView.text.length > 0 ? @"\n" : @"", text] : self.textView.text;
    [self textViewDidChange:self.textView];
}

#pragma mark - Conversation actions

- (void)toggleStarTapped {
    BOOL starred = MoosBool(self.conversation[@"starred"]);
    __weak typeof(self) weakSelf = self;
    [[MoosStore sharedStore] updateConversation:self.conversationId
                                          patch:@{ @"starred": @(!starred) }
                                     completion:^(NSDictionary *updated, NSError *error) {
        if (error != nil) {
            [MoosToast showMessage:[MoosApi messageForError:error] ?: @"操作失败" style:MoosToastStyleError];
            return;
        }
        [weakSelf renderHeader];
    }];
}

- (void)openActionsSheet {
    UIView *content = [[UIView alloc] init];
    UIStackView *stack = [[UIStackView alloc] init];
    stack.axis = UILayoutConstraintAxisVertical;
    stack.spacing = 8;
    stack.translatesAutoresizingMaskIntoConstraints = NO;
    [content addSubview:stack];
    [NSLayoutConstraint activateConstraints:@[
        [stack.topAnchor constraintEqualToAnchor:content.topAnchor constant:8],
        [stack.leadingAnchor constraintEqualToAnchor:content.leadingAnchor constant:20],
        [stack.trailingAnchor constraintEqualToAnchor:content.trailingAnchor constant:-20],
        [stack.bottomAnchor constraintEqualToAnchor:content.bottomAnchor constant:-24],
    ]];

    [stack addArrangedSubview:[MoosButton buttonWithTitle:@"指派给…" symbol:@"person.crop.circle" style:MoosButtonStyleSoft size:MoosButtonSizeMedium target:self action:@selector(openAssigneeSheet)]];
    [stack addArrangedSubview:[MoosButton buttonWithTitle:@"优先级" symbol:@"flag" style:MoosButtonStyleSoft size:MoosButtonSizeMedium target:self action:@selector(openPrioritySheet)]];
    [stack addArrangedSubview:[MoosButton buttonWithTitle:@"标签" symbol:@"tag" style:MoosButtonStyleSoft size:MoosButtonSizeMedium target:self action:@selector(openTagsSheet)]];
    NSString *status = MoosString(self.conversation[@"status"]);
    BOOL resolved = [status isEqualToString:@"resolved"];
    [stack addArrangedSubview:[MoosButton buttonWithTitle:resolved ? @"重新打开" : @"标记为已解决"
                                                  symbol:resolved ? @"arrow.counterclockwise" : @"checkmark.circle"
                                                   style:MoosButtonStylePrimary size:MoosButtonSizeMedium target:self action:@selector(toggleResolved)]];
    [stack addArrangedSubview:[MoosButton buttonWithTitle:@"查看联系人" symbol:@"person" style:MoosButtonStyleOutline size:MoosButtonSizeMedium target:self action:@selector(openContactDetail)]];
    [MoosSheetViewController presentFrom:self title:@"会话操作" contentView:content large:NO];
}

- (void)toggleResolved {
    BOOL resolved = [MoosString(self.conversation[@"status"]) isEqualToString:@"resolved"];
    [self patchConversation:@{ @"status": resolved ? @"open" : @"resolved" }
                    okMsg:resolved ? @"已重新打开" : @"已标记为解决"];
}

- (void)openAssigneeSheet {
    NSArray<NSDictionary *> *team = [MoosStore sharedStore].team;
    NSString *currentId = [MoosStore sharedStore].currentMemberId;
    NSMutableArray<UIView *> *blocks = [NSMutableArray array];
    for (NSDictionary *member in team) {
        NSString *mid = MoosString(member[@"id"]);
        NSString *name = MoosString(member[@"name"]);
        if (mid.length == 0) continue;
        NSString *title = [name stringByAppendingFormat:@"%@", [mid isEqualToString:currentId] ? @"（我）" : @""];
        MoosButton *b = [MoosButton buttonWithTitle:title symbol:nil style:MoosButtonStyleSoft size:MoosButtonSizeMedium target:nil action:nil];
        b.accessibilityValue = mid;
        b.accessibilityHint = @"指派成员";
        [b addTarget:self action:@selector(assigneeTapped:) forControlEvents:UIControlEventTouchUpInside];
        [blocks addObject:b];
    }
    MoosButton *unassigned = [MoosButton buttonWithTitle:@"未指派" symbol:nil style:MoosButtonStyleOutline size:MoosButtonSizeMedium target:nil action:nil];
    unassigned.accessibilityValue = @"";
    unassigned.accessibilityHint = @"指派成员";
    [unassigned addTarget:self action:@selector(assigneeTapped:) forControlEvents:UIControlEventTouchUpInside];
    [blocks addObject:unassigned];
    [self presentBlocksSheetWithTitle:@"指派给…" blocks:blocks];
}

- (void)assigneeTapped:(MoosButton *)button {
    NSString *mid = button.accessibilityValue;
    [self patchConversation:@{ @"assignee": mid ?: @"" } okMsg:@"已更新指派"];
}

- (void)openPrioritySheet {
    NSMutableArray<UIView *> *blocks = [NSMutableArray array];
    for (NSDictionary *option in [MoosTheme priorityOptions]) {
        MoosButton *b = [MoosButton buttonWithTitle:MoosString(option[@"label"]) symbol:nil style:MoosButtonStyleSoft size:MoosButtonSizeMedium target:nil action:nil];
        b.accessibilityValue = MoosString(option[@"value"]);
        b.accessibilityHint = @"设置优先级";
        [b addTarget:self action:@selector(priorityTapped:) forControlEvents:UIControlEventTouchUpInside];
        [blocks addObject:b];
    }
    [self presentBlocksSheetWithTitle:@"设置优先级" blocks:blocks];
}

- (void)priorityTapped:(MoosButton *)button {
    NSString *value = button.accessibilityValue;
    [self patchConversation:@{ @"priority": value ?: @"normal" } okMsg:@"已更新优先级"];
}

- (void)openTagsSheet {
    UIView *content = [[UIView alloc] init];
    MoosTextField *field = [[MoosTextField alloc] initWithPlaceholder:@"逗号分隔，如 VIP, 售后"];
    field.text = [MoosTheme joinTags:MoosArray(self.conversation[@"tags"])];
    field.translatesAutoresizingMaskIntoConstraints = NO;
    self.tagField = field;
    MoosButton *save = [MoosButton buttonWithTitle:@"保存标签" symbol:@"checkmark" style:MoosButtonStylePrimary size:MoosButtonSizeLarge target:self action:@selector(saveTagsTapped)];
    NSMutableArray<UIView *> *blocks = [NSMutableArray arrayWithObject:field];
    for (NSString *tag in [MoosTheme commonTags]) {
        MoosButton *chip = [MoosButton buttonWithTitle:tag symbol:nil style:MoosButtonStyleOutline size:MoosButtonSizeSmall target:self action:@selector(appendCommonTag:)];
        chip.accessibilityValue = tag;
        [blocks addObject:chip];
    }
    [blocks addObject:save];
    UIStackView *stack = [MoosUI stackWithViews:blocks axis:UILayoutConstraintAxisVertical spacing:8];
    stack.translatesAutoresizingMaskIntoConstraints = NO;
    [content addSubview:stack];
    [NSLayoutConstraint activateConstraints:@[
        [stack.topAnchor constraintEqualToAnchor:content.topAnchor constant:10],
        [stack.leadingAnchor constraintEqualToAnchor:content.leadingAnchor constant:20],
        [stack.trailingAnchor constraintEqualToAnchor:content.trailingAnchor constant:-20],
        [stack.bottomAnchor constraintEqualToAnchor:content.bottomAnchor],
    ]];
    [MoosSheetViewController presentFrom:self title:@"标签" contentView:content large:YES];
}

- (void)appendCommonTag:(MoosButton *)button {
    NSString *tag = button.accessibilityValue;
    MoosTextField *field = self.tagField;
    if (field && tag.length > 0) {
        field.text = [field.text.length > 0 ? [field.text stringByAppendingString:@"，"] : @"" stringByAppendingString:tag];
    }
}

- (void)saveTagsTapped {
    NSArray<NSString *> *tags = [MoosTheme parseTags:self.tagField.text ?: @""];
    self.tagField = nil;
    [self patchConversation:@{ @"tags": tags } okMsg:@"已更新标签"];
}

- (void)openContactDetail {
    NSString *contactId = MoosString(self.conversation[@"contact_id"]);
    if (contactId.length == 0) return;
    ContactDetailViewController *detail = [[ContactDetailViewController alloc] initWithContactId:contactId];
    [self.navigationController pushViewController:detail animated:YES];
}

- (void)presentBlocksSheetWithTitle:(NSString *)title blocks:(NSArray<UIView *> *)blocks {
    UIView *content = [[UIView alloc] init];
    UIStackView *stack = [MoosUI stackWithViews:blocks axis:UILayoutConstraintAxisVertical spacing:8];
    stack.translatesAutoresizingMaskIntoConstraints = NO;
    [content addSubview:stack];
    [NSLayoutConstraint activateConstraints:@[
        [stack.topAnchor constraintEqualToAnchor:content.topAnchor constant:10],
        [stack.leadingAnchor constraintEqualToAnchor:content.leadingAnchor constant:20],
        [stack.trailingAnchor constraintEqualToAnchor:content.trailingAnchor constant:-20],
        [stack.bottomAnchor constraintEqualToAnchor:content.bottomAnchor],
    ]];
    [MoosSheetViewController presentFrom:self title:title contentView:content large:YES];
}

- (void)patchConversation:(NSDictionary *)patch okMsg:(NSString *)okMsg {
    __weak typeof(self) weakSelf = self;
    [[MoosStore sharedStore] updateConversation:self.conversationId
                                          patch:patch
                                     completion:^(NSDictionary *updated, NSError *error) {
        if (error != nil) {
            [MoosToast showMessage:[MoosApi messageForError:error] ?: @"操作失败" style:MoosToastStyleError];
            return;
        }
        [weakSelf renderHeader];
        [MoosToast showMessage:okMsg style:MoosToastStyleSuccess];
    }];
}

@end
