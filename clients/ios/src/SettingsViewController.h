//
//  SettingsViewController.h
//  MossDesk
//
//  Modal sheet used for (a) the first-run welcome / server address prompt and
//  (b) the "服务器设置" entry opened from the gear button in the top bar.
//

#import <UIKit/UIKit.h>

NS_ASSUME_NONNULL_BEGIN

@interface SettingsViewController : UIViewController

/// Prefill for the address field (defaults to the persisted URL).
@property (nonatomic, copy, nullable) NSString *initialURL;
/// YES for the first launch: welcome copy, no close button, no data section.
@property (nonatomic, assign) BOOL firstRun;

@property (nonatomic, copy) void (^onSave)(NSString *serverURL);
/// Called when the user taps the close button (not called on swipe-dismiss).
@property (nonatomic, copy, nullable) void (^onCancel)(void);
/// Called when the user confirms "清除网站数据与缓存".
@property (nonatomic, copy, nullable) void (^onClearData)(void);

@end

NS_ASSUME_NONNULL_END
