//
//  TenantPickerViewController.h
//  MossDesk
//
//  「选择工作区」screen shown after login when the account belongs to more than
//  one workspace. Lists workspace name, role and plan; selecting a workspace
//  calls `POST /api/auth/switch-tenant` (or loads the bootstrap when the
//  already-active workspace is picked) and then invokes `onFinished`.
//

#import <UIKit/UIKit.h>

NS_ASSUME_NONNULL_BEGIN

@interface TenantPickerViewController : UIViewController

/// Called on the main thread once the bootstrap for the picked workspace is
/// loaded. The login flow then hands control to the workbench.
@property (nonatomic, copy, nullable) void (^onFinished)(void);

@end

NS_ASSUME_NONNULL_END
