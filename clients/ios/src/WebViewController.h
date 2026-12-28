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

/// Opens a conversation from a push notification tap (MOSS PUSH v1).
/// Delivers immediately when the page is ready; otherwise stores the id under
/// `moosPushPendingConversation` in NSUserDefaults and delivers it after the
/// next `didFinishNavigation`. Safe to call from any thread.
- (void)openConversation:(NSString *)conversationId;

@end

NS_ASSUME_NONNULL_END
