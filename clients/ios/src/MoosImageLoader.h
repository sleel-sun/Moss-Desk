//
//  MoosImageLoader.h
//  MossDesk
//
//  Tiny async image loader for chat attachments (and any remote thumbnail).
//  Results are cached in memory (NSCache) and de-duplicated per URL. All
//  completions run on the main queue. Reuse-safe: `MoosRemoteImageView` drops
//  results that arrive after the view was rebound to another URL.
//

#import <UIKit/UIKit.h>

NS_ASSUME_NONNULL_BEGIN

@interface MoosImageLoader : NSObject

+ (instancetype)sharedLoader;

/// Returns a cached image synchronously when available.
- (nullable UIImage *)cachedImageForURL:(NSURL *)url;

/// Loads `url` (or returns the cached copy). `completion` always runs on the
/// main queue; `image` is nil on failure.
- (void)loadImageForURL:(NSURL *)url completion:(void (^)(UIImage * _Nullable image))completion;

/// Drops every cached image (called on logout).
- (void)clearCache;

@end

/// UIImageView that renders a remote image with an oat placeholder and a
/// small photo glyph when loading fails. Set `imageURLString` to bind.
@interface MoosRemoteImageView : UIImageView

@property (nonatomic, copy, nullable) NSString *imageURLString;
/// Corner radius applied to the image and placeholder (default 12).
@property (nonatomic, assign) CGFloat cornerRadius;
/// Called on the main queue after the load finishes; `success` is NO on error.
@property (nonatomic, copy, nullable) void (^onLoadFinished)(BOOL success);

@end

NS_ASSUME_NONNULL_END
