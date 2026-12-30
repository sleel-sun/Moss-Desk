//
//  ImageViewerViewController.m
//  MossDesk
//
//  Full-screen native image viewer for chat attachments.
//

#import "ImageViewerViewController.h"
#import "MoosCommon.h"
#import "MoosTheme.h"
#import "MoosUI.h"
#import "MoosImageLoader.h"

#pragma mark - Zoomable image scroll view

@interface MoosZoomScrollView : UIScrollView <UIScrollViewDelegate>
@property (nonatomic, strong) UIImageView *imageView;
@property (nonatomic, copy, nullable) void (^onSingleTap)(void);
@property (nonatomic, copy, nullable) void (^onDismissSwipe)(void);
- (void)setImage:(UIImage *)image;
@end

@implementation MoosZoomScrollView

- (instancetype)initWithFrame:(CGRect)frame {
    self = [super initWithFrame:frame];
    if (self) {
        self.delegate = self;
        self.minimumZoomScale = 1.0;
        self.maximumZoomScale = 4.0;
        self.showsVerticalScrollIndicator = NO;
        self.showsHorizontalScrollIndicator = NO;
        self.bouncesZoom = YES;
        self.contentInsetAdjustmentBehavior = UIScrollViewContentInsetAdjustmentNever;
        self.backgroundColor = [UIColor blackColor];

        UIImageView *imageView = [[UIImageView alloc] init];
        imageView.contentMode = UIViewContentModeScaleAspectFit;
        imageView.userInteractionEnabled = YES;
        imageView.backgroundColor = [UIColor clearColor];
        [self addSubview:imageView];
        self.imageView = imageView;

        UITapGestureRecognizer *doubleTap = [[UITapGestureRecognizer alloc] initWithTarget:self action:@selector(handleDoubleTap:)];
        doubleTap.numberOfTapsRequired = 2;
        [self addGestureRecognizer:doubleTap];

        UITapGestureRecognizer *singleTap = [[UITapGestureRecognizer alloc] initWithTarget:self action:@selector(handleSingleTap)];
        [singleTap requireGestureRecognizerToFail:doubleTap];
        [self addGestureRecognizer:singleTap];

        UISwipeGestureRecognizer *down = [[UISwipeGestureRecognizer alloc] initWithTarget:self action:@selector(handleDownSwipe)];
        down.direction = UISwipeGestureRecognizerDirectionDown;
        [self addGestureRecognizer:down];
    }
    return self;
}

- (void)layoutSubviews {
    [super layoutSubviews];
    if (self.zoomScale <= 1.0001 && self.imageView.image != nil) {
        self.imageView.frame = self.bounds;
    }
}

- (void)setImage:(UIImage *)image {
    self.imageView.image = image;
    self.zoomScale = 1.0;
    self.imageView.frame = self.bounds;
}

- (UIView *)viewForZoomingInScrollView:(__unused UIScrollView *)scrollView {
    return self.imageView;
}

- (void)scrollViewDidZoom:(__unused UIScrollView *)scrollView {
    if (self.zoomScale <= 1.0001) {
        self.imageView.frame = self.bounds;
    }
}

- (void)handleDoubleTap:(UITapGestureRecognizer *)gesture {
    if (self.zoomScale > 1.01) {
        [self setZoomScale:1.0 animated:YES];
        return;
    }
    CGPoint point = [gesture locationInView:self.imageView];
    CGFloat targetScale = MIN(self.maximumZoomScale, 2.5);
    CGFloat width = self.bounds.size.width / targetScale;
    CGFloat height = self.bounds.size.height / targetScale;
    CGRect rect = CGRectMake(point.x - width / 2.0, point.y - height / 2.0, width, height);
    [self zoomToRect:rect animated:YES];
}

- (void)handleSingleTap {
    if (self.onSingleTap) self.onSingleTap();
}

- (void)handleDownSwipe {
    if (self.zoomScale > 1.01) return;
    if (self.onDismissSwipe) self.onDismissSwipe();
}

@end

#pragma mark - Viewer

@interface ImageViewerViewController ()
@property (nonatomic, strong, nullable) NSURL *imageURL;
@property (nonatomic, strong, nullable) UIImage *initialImage;
@property (nonatomic, copy) NSString *viewerTitle;
@property (nonatomic, copy) NSString *viewerSubtitle;
@property (nonatomic, strong) MoosZoomScrollView *scrollView;
@property (nonatomic, strong) UIActivityIndicatorView *spinner;
@property (nonatomic, strong) UILabel *loadingLabel;
@property (nonatomic, strong) UIView *topBar;
@property (nonatomic, strong) UILabel *titleLabel;
@property (nonatomic, strong) UILabel *subtitleLabel;
@property (nonatomic, strong) UIButton *saveButton;
@property (nonatomic, strong) UIButton *shareButton;
@property (nonatomic, assign) BOOL chromeVisible;
@property (nonatomic, assign) BOOL didLoad;
@property (nonatomic, assign) BOOL chromeAnimating;
@end

@implementation ImageViewerViewController

- (instancetype)initWithImageURL:(nullable NSURL *)url title:(nullable NSString *)title subtitle:(nullable NSString *)subtitle {
    self = [super init];
    if (self) {
        _imageURL = url;
        _viewerTitle = title ?: @"图片";
        _viewerSubtitle = subtitle ?: @"";
        _chromeVisible = YES;
    }
    return self;
}

- (instancetype)initWithImage:(nullable UIImage *)image title:(nullable NSString *)title subtitle:(nullable NSString *)subtitle {
    self = [super init];
    if (self) {
        _initialImage = image;
        _viewerTitle = title ?: @"图片";
        _viewerSubtitle = subtitle ?: @"";
        _chromeVisible = YES;
    }
    return self;
}

+ (void)presentFrom:(UIViewController *)presenter imageURL:(nullable NSURL *)url title:(nullable NSString *)title subtitle:(nullable NSString *)subtitle {
    ImageViewerViewController *viewer = [[ImageViewerViewController alloc] initWithImageURL:url title:title subtitle:subtitle];
    UINavigationController *nav = presenter.navigationController;
    if (nav != nil && nav.navigationBarHidden) {
        [nav pushViewController:viewer animated:YES];
        return;
    }
    viewer.modalPresentationStyle = UIModalPresentationFullScreen;
    [presenter presentViewController:viewer animated:YES completion:nil];
}

- (BOOL)prefersStatusBarHidden {
    return !self.chromeVisible;
}

- (UIStatusBarStyle)preferredStatusBarStyle {
    return UIStatusBarStyleLightContent;
}

- (void)viewDidLoad {
    [super viewDidLoad];
    self.view.backgroundColor = [UIColor blackColor];
    self.extendedLayoutIncludesOpaqueBars = YES;

    MoosZoomScrollView *scrollView = [[MoosZoomScrollView alloc] initWithFrame:self.view.bounds];
    scrollView.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
    __weak typeof(self) weakSelf = self;
    scrollView.onSingleTap = ^{
        [weakSelf toggleChrome];
    };
    scrollView.onDismissSwipe = ^{
        [weakSelf closeViewer];
    };
    [self.view addSubview:scrollView];
    self.scrollView = scrollView;

    UIActivityIndicatorView *spinner = [[UIActivityIndicatorView alloc] initWithActivityIndicatorStyle:UIActivityIndicatorViewStyleLarge];
    spinner.color = [UIColor colorWithWhite:1.0 alpha:0.9];
    spinner.hidesWhenStopped = YES;
    [self.view addSubview:spinner];
    self.spinner = spinner;

    UILabel *loadingLabel = [MoosUI labelWithText:@"正在加载图片…" font:[UIFont systemFontOfSize:13 weight:UIFontWeightMedium] color:[UIColor colorWithWhite:1.0 alpha:0.75]];
    loadingLabel.textAlignment = NSTextAlignmentCenter;
    [self.view addSubview:loadingLabel];
    self.loadingLabel = loadingLabel;

    [self buildChrome];
}

- (void)buildChrome {
    UIView *topBar = [[UIView alloc] init];
    topBar.translatesAutoresizingMaskIntoConstraints = NO;
    topBar.backgroundColor = [UIColor colorWithWhite:0.0 alpha:0.5];
    [self.view addSubview:topBar];
    self.topBar = topBar;

    UIButton *back = [self chromeButtonWithSymbol:@"chevron.left" label:@"关闭图片"];
    [back addTarget:self action:@selector(closeViewer) forControlEvents:UIControlEventTouchUpInside];
    [topBar addSubview:back];

    UIButton *save = [self chromeButtonWithSymbol:@"square.and.arrow.down" label:@"保存到相册"];
    [save addTarget:self action:@selector(saveToPhotos) forControlEvents:UIControlEventTouchUpInside];
    [topBar addSubview:save];
    self.saveButton = save;

    UIButton *share = [self chromeButtonWithSymbol:@"square.and.arrow.up" label:@"分享图片"];
    [share addTarget:self action:@selector(shareImage) forControlEvents:UIControlEventTouchUpInside];
    [topBar addSubview:share];
    self.shareButton = share;

    UILabel *titleLabel = [MoosUI labelWithText:self.viewerTitle font:[UIFont systemFontOfSize:15 weight:UIFontWeightSemibold] color:[UIColor whiteColor]];
    titleLabel.textAlignment = NSTextAlignmentCenter;
    titleLabel.lineBreakMode = NSLineBreakByTruncatingMiddle;
    [topBar addSubview:titleLabel];
    self.titleLabel = titleLabel;

    UILabel *subtitleLabel = [MoosUI labelWithText:self.viewerSubtitle font:[UIFont systemFontOfSize:11 weight:UIFontWeightMedium] color:[UIColor colorWithWhite:1.0 alpha:0.7]];
    subtitleLabel.textAlignment = NSTextAlignmentCenter;
    subtitleLabel.lineBreakMode = NSLineBreakByTruncatingMiddle;
    subtitleLabel.hidden = self.viewerSubtitle.length == 0;
    [topBar addSubview:subtitleLabel];
    self.subtitleLabel = subtitleLabel;

    UILayoutGuide *safe = self.view.safeAreaLayoutGuide;
    [NSLayoutConstraint activateConstraints:@[
        [topBar.topAnchor constraintEqualToAnchor:self.view.topAnchor],
        [topBar.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor],
        [topBar.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor],
        [topBar.bottomAnchor constraintEqualToAnchor:safe.topAnchor constant:94],

        [back.leadingAnchor constraintEqualToAnchor:topBar.leadingAnchor constant:8],
        [back.centerYAnchor constraintEqualToAnchor:safe.topAnchor constant:30],
        [back.widthAnchor constraintEqualToConstant:44],
        [back.heightAnchor constraintEqualToConstant:44],

        [share.trailingAnchor constraintEqualToAnchor:topBar.trailingAnchor constant:-8],
        [share.centerYAnchor constraintEqualToAnchor:safe.topAnchor constant:30],
        [share.widthAnchor constraintEqualToConstant:44],
        [share.heightAnchor constraintEqualToConstant:44],

        [save.trailingAnchor constraintEqualToAnchor:share.leadingAnchor constant:-2],
        [save.centerYAnchor constraintEqualToAnchor:safe.topAnchor constant:30],
        [save.widthAnchor constraintEqualToConstant:44],
        [save.heightAnchor constraintEqualToConstant:44],

        [titleLabel.leadingAnchor constraintEqualToAnchor:back.trailingAnchor constant:4],
        [titleLabel.trailingAnchor constraintEqualToAnchor:save.leadingAnchor constant:-4],
        [titleLabel.centerYAnchor constraintEqualToAnchor:safe.topAnchor constant:self.viewerSubtitle.length > 0 ? 22 : 30],

        [subtitleLabel.leadingAnchor constraintEqualToAnchor:titleLabel.leadingAnchor],
        [subtitleLabel.trailingAnchor constraintEqualToAnchor:titleLabel.trailingAnchor],
        [subtitleLabel.topAnchor constraintEqualToAnchor:titleLabel.bottomAnchor constant:2],
    ]];

    self.spinner.center = CGPointMake(self.view.bounds.size.width / 2.0, self.view.bounds.size.height / 2.0);
    self.spinner.autoresizingMask = UIViewAutoresizingFlexibleLeftMargin | UIViewAutoresizingFlexibleRightMargin | UIViewAutoresizingFlexibleTopMargin | UIViewAutoresizingFlexibleBottomMargin;
    self.loadingLabel.frame = CGRectMake(16, CGRectGetMaxY(self.spinner.frame) + 10, self.view.bounds.size.width - 32, 20);
    self.loadingLabel.autoresizingMask = UIViewAutoresizingFlexibleWidth;
}

- (UIButton *)chromeButtonWithSymbol:(NSString *)symbol label:(NSString *)label {
    UIButton *button = [UIButton buttonWithType:UIButtonTypeSystem];
    button.translatesAutoresizingMaskIntoConstraints = NO;
    UIImage *image = MoosSymbol(symbol, 18, UIImageSymbolWeightSemibold);
    [button setImage:image forState:UIControlStateNormal];
    button.tintColor = [UIColor whiteColor];
    button.backgroundColor = [UIColor colorWithWhite:1.0 alpha:0.12];
    button.layer.cornerRadius = 22;
    button.accessibilityLabel = label;
    return button;
}

- (void)toggleChrome {
    if (self.chromeAnimating) return;
    self.chromeAnimating = YES;
    self.chromeVisible = !self.chromeVisible;
    [UIView animateWithDuration:0.2 animations:^{
        self.topBar.alpha = self.chromeVisible ? 1.0 : 0.0;
    } completion:^(__unused BOOL finished) {
        self.chromeAnimating = NO;
    }];
    [self setNeedsStatusBarAppearanceUpdate];
}

- (void)closeViewer {
    if (self.navigationController != nil && self.navigationController.viewControllers.firstObject != self) {
        [self.navigationController popViewControllerAnimated:YES];
        return;
    }
    [self dismissViewControllerAnimated:YES completion:nil];
}

- (void)viewDidAppear:(BOOL)animated {
    [super viewDidAppear:animated];
    if (self.didLoad) return;
    self.didLoad = YES;
    [self loadImage];
}

- (void)loadImage {
    if (self.initialImage != nil) {
        [self showImage:self.initialImage];
        return;
    }
    NSURL *url = self.imageURL;
    if (url == nil) {
        [self showFailure];
        return;
    }
    UIImage *cached = [[MoosImageLoader sharedLoader] cachedImageForURL:url];
    if (cached != nil) {
        [self showImage:cached];
        return;
    }
    [self.spinner startAnimating];
    self.loadingLabel.hidden = NO;
    __weak typeof(self) weakSelf = self;
    [[MoosImageLoader sharedLoader] loadImageForURL:url completion:^(UIImage * _Nullable image) {
        ImageViewerViewController *strong = weakSelf;
        if (strong == nil) return;
        [strong.spinner stopAnimating];
        strong.loadingLabel.hidden = YES;
        if (image == nil) {
            [strong showFailure];
            return;
        }
        [strong showImage:image];
    }];
}

- (void)showImage:(UIImage *)image {
    [self.spinner stopAnimating];
    self.loadingLabel.hidden = YES;
    [self.scrollView setImage:image];
    self.saveButton.enabled = YES;
    self.shareButton.enabled = YES;
}

- (void)showFailure {
    [self.spinner stopAnimating];
    self.loadingLabel.hidden = YES;
    self.saveButton.enabled = NO;
    self.shareButton.enabled = NO;

    MoosEmptyStateView *state = [[MoosEmptyStateView alloc] initWithSymbol:@"exclamationmark.triangle" title:@"图片加载失败" message:@"网络异常或文件已失效，请重试。" actionTitle:@"重新加载"];
    __weak typeof(self) weakSelf = self;
    state.onAction = ^{
        [weakSelf retryLoad];
    };
    state.translatesAutoresizingMaskIntoConstraints = NO;
    state.tag = 9101;
    [self.view addSubview:state];
    [NSLayoutConstraint activateConstraints:@[
        [state.centerYAnchor constraintEqualToAnchor:self.view.centerYAnchor],
        [state.leadingAnchor constraintEqualToAnchor:self.view.leadingAnchor constant:24],
        [state.trailingAnchor constraintEqualToAnchor:self.view.trailingAnchor constant:-24],
    ]];
}

- (void)retryLoad {
    UIView *old = [self.view viewWithTag:9101];
    [old removeFromSuperview];
    self.saveButton.enabled = YES;
    self.shareButton.enabled = YES;
    [self loadImage];
}

- (nullable UIImage *)currentImage {
    return self.scrollView.imageView.image;
}

#pragma mark - Actions

- (void)saveToPhotos {
    UIImage *image = [self currentImage];
    if (image == nil) {
        [MoosToast showMessage:@"图片尚未加载完成" style:MoosToastStyleInfo];
        return;
    }
    // UIImageWriteToSavedPhotosAlbum prompts for add-only photo access itself
    // (NSPhotoLibraryAddUsageDescription is declared in Info.plist).
    UIImageWriteToSavedPhotosAlbum(image, self, @selector(imageSavedToAlbum:didFinishSavingWithError:contextInfo:), NULL);
}

- (void)imageSavedToAlbum:(__unused UIImage *)image didFinishSavingWithError:(nullable NSError *)error contextInfo:(__unused void *)contextInfo {
    if (error != nil) {
        [MoosToast showMessage:@"保存失败，请检查相册权限" style:MoosToastStyleError];
    } else {
        [MoosToast showMessage:@"已保存到相册" style:MoosToastStyleSuccess];
    }
}

- (void)showPhotoPermissionAlert {
    UIAlertController *alert = [UIAlertController alertControllerWithTitle:@"无法访问相册"
                                                                   message:@"请在系统设置中允许「客服工作台」添加照片。"
                                                            preferredStyle:UIAlertControllerStyleAlert];
    [alert addAction:[UIAlertAction actionWithTitle:@"取消" style:UIAlertActionStyleCancel handler:nil]];
    [alert addAction:[UIAlertAction actionWithTitle:@"去设置" style:UIAlertActionStyleDefault handler:^(__unused UIAlertAction *action) {
        NSURL *url = [NSURL URLWithString:UIApplicationOpenSettingsURLString];
        if (url != nil) [[UIApplication sharedApplication] openURL:url options:@{} completionHandler:nil];
    }]];
    [self presentViewController:alert animated:YES completion:nil];
}

- (void)shareImage {
    UIImage *image = [self currentImage];
    if (image == nil) {
        [MoosToast showMessage:@"图片尚未加载完成" style:MoosToastStyleInfo];
        return;
    }
    UIActivityViewController *activity = [[UIActivityViewController alloc] initWithActivityItems:@[image] applicationActivities:nil];
    activity.popoverPresentationController.sourceView = self.shareButton;
    activity.popoverPresentationController.sourceRect = self.shareButton.bounds;
    [self presentViewController:activity animated:YES completion:nil];
}

@end
