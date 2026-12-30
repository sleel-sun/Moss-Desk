//
//  LoginViewController.h
//  MossDesk
//
//  Native login screen: brand wordmark, editable server address (collapsible),
//  email + password with secure toggle, primary「登录工作台」button, inline
//  error banner and loading state. When the account belongs to more than one
//  workspace it pushes TenantPickerViewController; otherwise it loads
//  `/api/bootstrap` and hands control back through `onAuthenticated`.
//

#import <UIKit/UIKit.h>

NS_ASSUME_NONNULL_BEGIN

@interface LoginViewController : UIViewController

/// Called on the main thread once a session is active and the bootstrap
/// snapshot has been loaded (the window should switch to the workbench).
@property (nonatomic, copy, nullable) void (^onAuthenticated)(void);

@end

NS_ASSUME_NONNULL_END
