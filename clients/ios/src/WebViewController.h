//
//  WebViewController.h
//  MossDesk
//
//  The whole app: a thin native shell around the Moss Desk web workbench.
//  Handles upload (camera / photo library / files), downloads (WKDownload +
//  native session + blob bridge), external links, pull-to-go-back, loading
//  progress, an offline error page and the server address settings sheet.
//

#import <UIKit/UIKit.h>

NS_ASSUME_NONNULL_BEGIN

@interface WebViewController : UIViewController

/// Opens the server settings sheet (also shown automatically on first launch).
- (void)presentSettingsAnimated:(BOOL)animated;

@end

NS_ASSUME_NONNULL_END
