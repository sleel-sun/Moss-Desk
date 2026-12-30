//
//  ContactEditViewController.h
//  MossDesk
//
//  Pushed create / edit form for a contact: required name, email, phone,
//  company, region, comma separated tags and a multi-line note. Saving calls
//  MoosStore createContactWithFields:completion: or updateContact:fields:completion:.
//  After a successful create the form replaces itself with a fresh
//  ContactDetailViewController; after an edit it pops back to the detail.
//

#import <UIKit/UIKit.h>

NS_ASSUME_NONNULL_BEGIN

@interface ContactEditViewController : UIViewController

/// Pass nil to create a new contact, or the existing contact dictionary to
/// edit it. The initializer snapshots the contact fields into the form.
- (instancetype)initWithContact:(nullable NSDictionary *)contact;

@end

NS_ASSUME_NONNULL_END
