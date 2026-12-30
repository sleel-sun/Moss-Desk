//
//  MoosImageLoader.m
//  MossDesk
//

#import "MoosImageLoader.h"
#import "MoosCommon.h"

NS_ASSUME_NONNULL_BEGIN

@interface MoosImageLoader ()
@property (nonatomic, strong) NSCache<NSString *, UIImage *> *cache;
@property (nonatomic, strong) NSMutableDictionary<NSString *, NSMutableArray *> *pending;
@property (nonatomic, strong) NSURLSession *session;
@end

@implementation MoosImageLoader

+ (instancetype)sharedLoader {
    static MoosImageLoader *loader = nil;
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{
        loader = [[MoosImageLoader alloc] init];
    });
    return loader;
}

- (instancetype)init {
    self = [super init];
    if (self) {
        _cache = [[NSCache alloc] init];
        _cache.countLimit = 80;
        _pending = [NSMutableDictionary dictionary];
        NSURLSessionConfiguration *config = [NSURLSessionConfiguration ephemeralSessionConfiguration];
        config.timeoutIntervalForRequest = 20;
        config.timeoutIntervalForResource = 60;
        _session = [NSURLSession sessionWithConfiguration:config];
    }
    return self;
}

- (nullable UIImage *)cachedImageForURL:(NSURL *)url {
    if (!url) return nil;
    return [self.cache objectForKey:url.absoluteString];
}

- (void)loadImageForURL:(NSURL *)url completion:(void (^)(UIImage * _Nullable image))completion {
    if (!url || !completion) return;
    NSString *key = url.absoluteString;
    UIImage *cached = [self.cache objectForKey:key];
    if (cached) {
        dispatch_async(dispatch_get_main_queue(), ^{ completion(cached); });
        return;
    }
    NSMutableArray *waiters = self.pending[key];
    if (waiters) {
        [waiters addObject:[completion copy]];
        return;
    }
    waiters = [NSMutableArray array];
    [waiters addObject:[completion copy]];
    self.pending[key] = waiters;
    __weak typeof(self) weakSelf = self;
    NSURLSessionDataTask *task = [self.session dataTaskWithURL:url completionHandler:^(NSData *data, NSURLResponse *response, NSError *error) {
        UIImage *image = nil;
        if (!error && data.length > 0) {
            image = [UIImage imageWithData:data];
        }
        dispatch_async(dispatch_get_main_queue(), ^{
            MoosImageLoader *strongSelf = weakSelf;
            if (!strongSelf) return;
            if (image) {
                [strongSelf.cache setObject:image forKey:key];
            }
            NSArray *blocks = [strongSelf.pending[key] copy];
            [strongSelf.pending removeObjectForKey:key];
            for (void (^block)(UIImage * _Nullable) in blocks) {
                block(image);
            }
        });
    }];
    [task resume];
}

- (void)clearCache {
    [self.cache removeAllObjects];
}

@end

#pragma mark - MoosRemoteImageView

@interface MoosRemoteImageView ()
@property (nonatomic, strong) UIImageView *placeholderView;
@property (nonatomic, assign) BOOL loading;
@end

@implementation MoosRemoteImageView

- (instancetype)initWithFrame:(CGRect)frame {
    self = [super initWithFrame:frame];
    if (self) {
        [self commonInit];
    }
    return self;
}

- (nullable instancetype)initWithCoder:(NSCoder *)coder {
    self = [super initWithCoder:coder];
    if (self) {
        [self commonInit];
    }
    return self;
}

- (void)commonInit {
    _cornerRadius = 12;
    self.contentMode = UIViewContentModeScaleAspectFill;
    self.clipsToBounds = YES;
    self.backgroundColor = MoosColor(kMoosOat);
    self.layer.cornerRadius = _cornerRadius;
    self.placeholderView = [[UIImageView alloc] init];
    self.placeholderView.translatesAutoresizingMaskIntoConstraints = NO;
    self.placeholderView.contentMode = UIViewContentModeScaleAspectFit;
    self.placeholderView.tintColor = MoosColor(kMoosInk4);
    self.placeholderView.image = [UIImage systemImageNamed:@"photo" withConfiguration:[UIImageSymbolConfiguration configurationWithPointSize:22 weight:UIImageSymbolWeightMedium]];
    [self addSubview:self.placeholderView];
    [NSLayoutConstraint activateConstraints:@[
        [self.placeholderView.centerXAnchor constraintEqualToAnchor:self.centerXAnchor],
        [self.placeholderView.centerYAnchor constraintEqualToAnchor:self.centerYAnchor],
        [self.placeholderView.widthAnchor constraintEqualToConstant:28],
        [self.placeholderView.heightAnchor constraintEqualToConstant:28],
    ]];
}

- (void)setCornerRadius:(CGFloat)cornerRadius {
    _cornerRadius = cornerRadius;
    self.layer.cornerRadius = cornerRadius;
}

- (void)setImageURLString:(NSString * _Nullable)imageURLString {
    _imageURLString = [imageURLString copy];
    self.image = nil;
    self.placeholderView.hidden = NO;
    self.placeholderView.tintColor = MoosColor(kMoosInk4);
    NSURL *url = nil;
    if (_imageURLString.length > 0) {
        url = [NSURL URLWithString:_imageURLString];
        if (!url && MoosCurrentServerURL().length > 0) {
            url = [NSURL URLWithString:[MoosCurrentServerURL() stringByAppendingString:_imageURLString]];
        }
    }
    if (!url) {
        if (self.onLoadFinished) self.onLoadFinished(NO);
        return;
    }
    UIImage *cached = [[MoosImageLoader sharedLoader] cachedImageForURL:url];
    if (cached) {
        self.image = cached;
        self.placeholderView.hidden = YES;
        if (self.onLoadFinished) self.onLoadFinished(YES);
        return;
    }
    __weak typeof(self) weakSelf = self;
    NSString *expected = [_imageURLString copy];
    [[MoosImageLoader sharedLoader] loadImageForURL:url completion:^(UIImage * _Nullable image) {
        MoosRemoteImageView *strongSelf = weakSelf;
        if (!strongSelf) return;
        if (![strongSelf.imageURLString isEqualToString:expected]) return;
        if (image) {
            strongSelf.image = image;
            strongSelf.placeholderView.hidden = YES;
            if (strongSelf.onLoadFinished) strongSelf.onLoadFinished(YES);
        } else {
            strongSelf.placeholderView.hidden = NO;
            strongSelf.placeholderView.tintColor = MoosColor(kMoosInk3);
            if (strongSelf.onLoadFinished) strongSelf.onLoadFinished(NO);
        }
    }];
}

@end

NS_ASSUME_NONNULL_END
