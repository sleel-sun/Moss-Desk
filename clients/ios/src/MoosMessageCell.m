//
//  MoosMessageCell.m
//  MossDesk
//
//  100% native message stream cell implementing the warm-paper design system:
//  date separators, visitor / agent / internal-note / AI / system bubbles,
//  image thumbnails, file cards and the email delivery badge.
//

#import "MoosMessageCell.h"
#import "MoosCommon.h"
#import "MoosTheme.h"
#import "MoosUI.h"
#import "MoosImageLoader.h"
#import "MoosApi.h"

NSString *const MoosMessageRowKindKey = @"kind";
NSString *const MoosMessageRowTitleKey = @"title";
NSString *const MoosMessageRowMessageKey = @"message";
NSString *const MoosMessageRowShowAvatarKey = @"showAvatar";
NSString *const MoosMessageRowIsLastKey = @"isLastInGroup";
NSString *const MoosMessageRowContactKey = @"contact";

@interface MoosMessageCell ()
@property (nonatomic, strong) UILabel *dayLabel;
@property (nonatomic, strong) UIView *dayLineLeft;
@property (nonatomic, strong) UIView *dayLineRight;
@property (nonatomic, strong) UIView *bubble;
@property (nonatomic, strong) MoosAvatarView *avatar;
@property (nonatomic, strong) UILabel *roleLabel;
@property (nonatomic, strong) UILabel *timeLabel;
@property (nonatomic, strong) UILabel *bodyLabel;
@property (nonatomic, strong) NSMutableArray<UIView *> *mediaViews;
@property (nonatomic, strong) NSMutableArray<UIImageView *> *thumbViews;
@property (nonatomic, strong) UIStackView *mediaStack;
@property (nonatomic, copy) NSArray<NSDictionary *> *currentImages;
@property (nonatomic, copy) NSArray<NSDictionary *> *currentAttachments;
@property (nonatomic, strong) NSDictionary *currentRow;
@end

@implementation MoosMessageCell

- (instancetype)initWithStyle:(UITableViewCellStyle)style reuseIdentifier:(NSString *)reuseIdentifier {
    self = [super initWithStyle:style reuseIdentifier:reuseIdentifier];
    if (self) {
        self.selectionStyle = UITableViewCellSelectionStyleNone;
        self.backgroundColor = UIColor.clearColor;
        self.contentView.backgroundColor = UIColor.clearColor;
        _mediaViews = [NSMutableArray array];
        _thumbViews = [NSMutableArray array];
        [self buildUI];
    }
    return self;
}

- (void)prepareForReuse {
    [super prepareForReuse];
    for (UIView *v in _mediaViews) [v removeFromSuperview];
    [_mediaViews removeAllObjects];
    [_thumbViews removeAllObjects];
    _currentImages = @[];
    _currentAttachments = @[];
    _currentRow = nil;
    self.onImageTap = nil;
    self.onFileTap = nil;
    self.avatar.hidden = YES;
    self.roleLabel.hidden = YES;
    self.timeLabel.hidden = YES;
    self.bodyLabel.hidden = YES;
    self.bubble.hidden = YES;
    self.mediaStack.hidden = YES;
    [self.mediaStack.arrangedSubviews makeObjectsPerformSelector:@selector(removeFromSuperview)];
}

- (void)buildUI {
    UIView *content = self.contentView;
    _dayLabel = [MoosUI labelWithText:@"" font:[MoosTheme kickerFont] color:MoosColor(kMoosInk3)];
    _dayLabel.textAlignment = NSTextAlignmentCenter;
    _dayLabel.translatesAutoresizingMaskIntoConstraints = NO;
    _dayLineLeft = [[UIView alloc] init];
    _dayLineRight = [[UIView alloc] init];
    _dayLineLeft.backgroundColor = MoosColor(kMoosLineSoft);
    _dayLineRight.backgroundColor = MoosColor(kMoosLineSoft);
    for (UIView *line in @[_dayLineLeft, _dayLineRight]) {
        line.translatesAutoresizingMaskIntoConstraints = NO;
        line.hidden = YES;
        [content addSubview:line];
    }
    [content addSubview:_dayLabel];
    [NSLayoutConstraint activateConstraints:@[
        [_dayLabel.topAnchor constraintEqualToAnchor:content.topAnchor constant:12],
        [_dayLabel.centerXAnchor constraintEqualToAnchor:content.centerXAnchor],
        [_dayLineLeft.centerYAnchor constraintEqualToAnchor:_dayLabel.centerYAnchor],
        [_dayLineLeft.leadingAnchor constraintEqualToAnchor:content.leadingAnchor constant:16],
        [_dayLineLeft.trailingAnchor constraintEqualToAnchor:_dayLabel.leadingAnchor constant:-10],
        [_dayLineLeft.heightAnchor constraintEqualToConstant:1],
        [_dayLineRight.centerYAnchor constraintEqualToAnchor:_dayLabel.centerYAnchor],
        [_dayLineRight.leadingAnchor constraintEqualToAnchor:_dayLabel.trailingAnchor constant:10],
        [_dayLineRight.trailingAnchor constraintEqualToAnchor:content.trailingAnchor constant:-16],
        [_dayLineRight.heightAnchor constraintEqualToConstant:1],
    ]];

    _avatar = [[MoosAvatarView alloc] initWithName:nil colorHex:nil diameter:30];
    _avatar.translatesAutoresizingMaskIntoConstraints = NO;
    _avatar.hidden = YES;
    [content addSubview:_avatar];

    _bubble = [[UIView alloc] init];
    _bubble.translatesAutoresizingMaskIntoConstraints = NO;
    _bubble.layer.cornerRadius = 14;
    [content addSubview:_bubble];

    UIStackView *meta = [MoosUI stackWithViews:@[] axis:UILayoutConstraintAxisHorizontal spacing:8];
    meta.translatesAutoresizingMaskIntoConstraints = NO;
    _roleLabel = [MoosUI labelWithText:@"" font:[MoosTheme kickerFont] color:MoosColor(kMoosInk3)];
    _timeLabel = [MoosUI labelWithText:@"" font:[MoosTheme monoSmallFont] color:MoosColor(kMoosInk3)];
    [meta addArrangedSubview:_roleLabel];
    [meta addArrangedSubview:[MoosUI spacer]];
    [meta addArrangedSubview:_timeLabel];
    [content addSubview:meta];
    _roleLabel.hidden = YES;
    _timeLabel.hidden = YES;

    _bodyLabel = [MoosUI wrappingLabelWithText:@"" font:[MoosTheme bodyFont] color:MoosColor(kMoosInk)];
    _bodyLabel.translatesAutoresizingMaskIntoConstraints = NO;
    [content addSubview:_bodyLabel];

    _mediaStack = [MoosUI stackWithViews:@[] axis:UILayoutConstraintAxisVertical spacing:8];
    _mediaStack.translatesAutoresizingMaskIntoConstraints = NO;
    _mediaStack.hidden = YES;
    [content addSubview:_mediaStack];

    [NSLayoutConstraint activateConstraints:@[
        [_avatar.topAnchor constraintEqualToAnchor:content.topAnchor constant:10],
        [_avatar.leadingAnchor constraintEqualToAnchor:content.leadingAnchor constant:14],
        [_avatar.widthAnchor constraintEqualToConstant:30],
        [_avatar.heightAnchor constraintEqualToConstant:30],
        [meta.topAnchor constraintEqualToAnchor:content.topAnchor constant:12],
        [meta.leadingAnchor constraintEqualToAnchor:content.leadingAnchor constant:52],
        [meta.trailingAnchor constraintEqualToAnchor:content.trailingAnchor constant:-16],
        [meta.heightAnchor constraintEqualToConstant:16],
        [_bubble.topAnchor constraintEqualToAnchor:meta.bottomAnchor constant:6],
        [_bubble.leadingAnchor constraintEqualToAnchor:content.leadingAnchor constant:52],
        [_bubble.trailingAnchor constraintEqualToAnchor:content.trailingAnchor constant:-16],
        [_bubble.bottomAnchor constraintEqualToAnchor:content.bottomAnchor constant:-8],
        [_bodyLabel.topAnchor constraintEqualToAnchor:_bubble.topAnchor constant:10],
        [_bodyLabel.leadingAnchor constraintEqualToAnchor:_bubble.leadingAnchor constant:12],
        [_bodyLabel.trailingAnchor constraintEqualToAnchor:_bubble.trailingAnchor constant:-12],
        [_mediaStack.topAnchor constraintEqualToAnchor:_bodyLabel.bottomAnchor constant:10],
        [_mediaStack.leadingAnchor constraintEqualToAnchor:_bubble.leadingAnchor constant:12],
        [_mediaStack.trailingAnchor constraintEqualToAnchor:_bubble.trailingAnchor constant:-12],
        [_mediaStack.bottomAnchor constraintEqualToAnchor:_bubble.bottomAnchor constant:-10],
    ]];
}

- (void)configureWithRow:(NSDictionary *)row currentMemberId:(NSString *)memberId {
    self.currentRow = row;
    NSString *kind = MoosString(row[MoosMessageRowKindKey]);
    if ([kind isEqualToString:@"day"]) {
        self.dayLabel.hidden = NO;
        self.dayLineLeft.hidden = NO;
        self.dayLineRight.hidden = NO;
        self.dayLabel.text = MoosString(row[MoosMessageRowTitleKey]);
        self.bubble.hidden = YES;
        self.avatar.hidden = YES;
        self.roleLabel.hidden = YES;
        self.timeLabel.hidden = YES;
        self.bodyLabel.hidden = YES;
        self.mediaStack.hidden = YES;
        return;
    }
    self.dayLabel.hidden = YES;
    self.dayLineLeft.hidden = YES;
    self.dayLineRight.hidden = YES;
    self.bubble.hidden = NO;
    self.roleLabel.hidden = NO;
    self.timeLabel.hidden = NO;
    self.bodyLabel.hidden = NO;

    NSDictionary *msg = MoosDict(row[MoosMessageRowMessageKey]);
    NSDictionary *meta = MoosDict(msg[@"meta"]);
    NSArray *attachments = MoosArray(meta[@"attachments"]);
    NSString *authorId = MoosString(msg[@"author_id"]);
    NSString *role = MoosString(msg[@"role"]);
    BOOL internal = MoosBool(msg[@"internal"]);
    BOOL isSystem = [role isEqualToString:@"system"];
    BOOL isVisitor = [role isEqualToString:@"visitor"] || [role isEqualToString:@"client"] || [role isEqualToString:@"customer"];
    BOOL isAgent = [authorId length] > 0 && [authorId isEqualToString:memberId];
    BOOL isAI = [role isEqualToString:@"ai"] || [role isEqualToString:@"assistant"] || MoosBool(meta[@"ai"]);

    UIColor *bg = MoosColor(kMoosCard);
    UIColor *fg = MoosColor(kMoosInk);
    UIColor *border = MoosColor(kMoosLineSoft);
    if (internal) {
        bg = MoosColor(kMoosGoldSoft);
        border = MoosColor(kMoosGold);
    } else if (isSystem) {
        bg = MoosColor(kMoosOat);
        fg = MoosColor(kMoosInk3);
    } else if (isAI) {
        bg = MoosColor(kMoosForestSoft);
    } else if (isAgent) {
        bg = MoosColor(kMoosForest);
        fg = MoosColor(kMoosCard);
    }
    self.bubble.backgroundColor = bg;
    self.bubble.layer.borderWidth = 1;
    self.bubble.layer.borderColor = border.CGColor;

    NSString *roleText = MoosStringOr(row[@"title"], [MoosTheme roleLabel:role]);
    if (internal) roleText = @"内部备注";
    if (isAI && roleText.length == 0) roleText = @"AI 助手";
    self.roleLabel.text = roleText;
    self.roleLabel.textColor = isAgent && !internal ? MoosColor(kMoosForest) : MoosColor(kMoosInk3);
    self.timeLabel.text = MoosFormatTimeHM(MoosDateFromISO(msg[@"created_at"]));

    NSString *body = MoosString(msg[@"body"]);
    self.bodyLabel.text = body.length > 0 ? body : (attachments.count > 0 ? @"" : @"（无内容）");
    self.bodyLabel.textColor = fg;
    self.bodyLabel.hidden = body.length == 0;

    BOOL showAvatar = MoosBool(row[MoosMessageRowShowAvatarKey]);
    self.avatar.hidden = !(showAvatar && !isSystem);
    if (showAvatar && !isSystem) {
        NSDictionary *contact = MoosDict(row[MoosMessageRowContactKey]);
        NSString *name = isAgent ? MoosString(meta[@"author_name"]) : MoosStringOr(contact[@"name"], @"访客");
        if (name.length == 0) name = isVisitor ? @"访客" : @"客服";
        NSString *hex = isAgent ? nil : MoosStringOr(contact[@"avatar_color"], [MoosTheme channelColorHex:MoosString(contact[@"channel"])]);
        [self.avatar configureWithName:name colorHex:hex];
    }

    // Email delivery badge
    NSDictionary *emailMeta = MoosDict(msg[@"meta"][@"email"]);
    if (MoosBool(emailMeta[@"sent"]) || MoosBool(meta[@"email_sent"])) {
        self.roleLabel.text = [self.roleLabel.text stringByAppendingString:@" · 邮件已发送"];
    }

    for (UIView *v in _mediaViews) [v removeFromSuperview];
    [_mediaViews removeAllObjects];
    [_thumbViews removeAllObjects];
    [self.mediaStack.arrangedSubviews makeObjectsPerformSelector:@selector(removeFromSuperview)];
    NSMutableArray<NSDictionary *> *images = [NSMutableArray array];
    NSMutableArray<NSDictionary *> *files = [NSMutableArray array];
    for (id raw in attachments) {
        NSDictionary *att = MoosDict(raw);
        NSString *mime = MoosString(att[@"mime"]);
        NSString *kind = MoosString(att[@"kind"]);
        if ([kind isEqualToString:@"image"] || [mime hasPrefix:@"image/"]) {
            [images addObject:att];
        } else {
            [files addObject:att];
        }
    }
    self.currentImages = images;
    self.currentAttachments = attachments;
    if (images.count > 0) {
        NSUInteger columns = images.count > 1 ? 2 : 1;
        UIStackView *grid = [[UIStackView alloc] init];
        grid.axis = UILayoutConstraintAxisVertical;
        grid.spacing = 6;
        NSMutableArray<UIStackView *> *rows = [NSMutableArray array];
        for (NSUInteger i = 0; i < images.count; i += columns) {
            UIStackView *row = [[UIStackView alloc] init];
            row.axis = UILayoutConstraintAxisHorizontal;
            row.spacing = 6;
            row.distribution = UIStackViewDistributionFillEqually;
            for (NSUInteger j = i; j < MIN(i + columns, images.count); j++) {
                MoosRemoteImageView *thumb = [[MoosRemoteImageView alloc] init];
                thumb.contentMode = UIViewContentModeScaleAspectFill;
                thumb.clipsToBounds = YES;
                thumb.layer.cornerRadius = 10;
                thumb.cornerRadius = 10;
                thumb.backgroundColor = MoosColor(kMoosOat);
                thumb.userInteractionEnabled = YES;
                thumb.accessibilityHint = @"查看图片";
                thumb.tag = (NSInteger)j;
                UITapGestureRecognizer *tap = [[UITapGestureRecognizer alloc] initWithTarget:self action:@selector(imageTapped:)];
                [thumb addGestureRecognizer:tap];
                NSString *url = MoosString(images[j][@"url"]);
                if (url.length > 0) {
                    NSURL *absolute = [[MoosApi sharedApi] absoluteURLForPath:url];
                    thumb.imageURLString = absolute.absoluteString ?: url;
                }
                [row addArrangedSubview:thumb];
                [self.thumbViews addObject:thumb];
                [NSLayoutConstraint activateConstraints:@[[thumb.heightAnchor constraintEqualToConstant:100]]];
            }
            [rows addObject:row];
        }
        for (UIStackView *row in rows) [grid addArrangedSubview:row];
        [self.mediaStack addArrangedSubview:grid];
        [_mediaViews addObject:grid];
    }
    for (NSDictionary *att in files) {
        MoosButton *card = [MoosButton buttonWithTitle:MoosStringOr(att[@"name"], @"附件")
                                               symbol:@"paperclip"
                                                style:MoosButtonStyleOutline
                                                 size:MoosButtonSizeMedium
                                               target:nil action:nil];
        card.accessibilityValue = MoosString(att[@"url"]);
        card.accessibilityHint = @"下载附件";
        [card addTarget:self action:@selector(fileTapped:) forControlEvents:UIControlEventTouchUpInside];
        [self.mediaStack addArrangedSubview:card];
        [_mediaViews addObject:card];
    }
    self.mediaStack.hidden = (images.count == 0 && files.count == 0);
    self.bodyLabel.hidden = (body.length == 0);
}

- (void)imageTapped:(UITapGestureRecognizer *)gesture {
    NSUInteger index = (NSUInteger)gesture.view.tag;
    if (self.onImageTap && index < self.currentImages.count) {
        self.onImageTap(self.currentImages, index);
    }
}

- (void)fileTapped:(MoosButton *)button {
    if (!self.onFileTap) return;
    for (NSDictionary *att in self.currentAttachments) {
        if ([MoosString(att[@"url"]) isEqualToString:button.accessibilityValue ?: @""]) {
            self.onFileTap(att);
            return;
        }
    }
}

@end
