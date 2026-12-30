//
//  ImageViewerViewController.h
//  MossDesk
//
//  Full-screen native image viewer for chat attachments (pinch/double-tap zoom,
//  swipe-down to dismiss, save to 相册, share). Loads the image through
//  MoosImageLoader (memory cache) or accepts an in-memory UIImage.
//

#import <UIKit/UIKit.h>

NS_ASSUME_NONNULL_BEGIN

@interface ImageViewerViewController : UIViewController

/// `url` is the remote attachment URL (resolved against the server when it is
/// a path such as "/api/files/…"). `title` is shown in the top bar (optional).
- (instancetype)initWithImageURL:(nullable NSURL *)url
                           title:(nullable NSString *)title
                        subtitle:(nullable NSString *)subtitle;

/// For locally picked images (e.g. a just-uploaded attachment preview).
- (instancetype)initWithImage:(nullable UIImage *)image
                        title:(nullable NSString *)title
                     subtitle:(nullable NSString *)subtitle;

/// Convenience: pushes onto `navigationController` or presents modally.
+ (void)presentFrom:(UIViewController *)presenter
           imageURL:(nullable NSURL *)url
              title:(nullable NSString *)title
           subtitle:(nullable NSString *)subtitle;

@end

NS_ASSUME_NONNULL_END
