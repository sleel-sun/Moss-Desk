//
//  ContactDetailViewController.h
//  MossDesk
//
//  Pushed contact profile: hero card with avatar / contact actions, customer
//  value metrics, notes, channels & source site and the recent conversations
//  list. Primary action 「发消息」 opens the ongoing conversation or creates
//  one; 「编辑」 pushes ContactEditViewController.
//

#import <UIKit/UIKit.h>

NS_ASSUME_NONNULL_BEGIN

@interface ContactDetailViewController : UIViewController

/// contactId is required; the screen resolves the live contact from MoosStore
/// and refreshes on MOOS_STORE_CHANGED_NOTIFICATION.
- (instancetype)initWithContactId:(NSString *)contactId;

@end

NS_ASSUME_NONNULL_END
