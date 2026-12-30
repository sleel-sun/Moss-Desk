//
//  ContactsViewController.h
//  MossDesk
//
//  Tab root (inside a hidden-navigation-bar UINavigationController owned by
//  MainTabBarController): the contacts directory with search, tag filter
//  chips and a pull-to-refresh card list. Tapping a row pushes the contact
//  detail; the top-bar 「新建」 action pushes the create form.
//

#import <UIKit/UIKit.h>

NS_ASSUME_NONNULL_BEGIN

@interface ContactsViewController : UIViewController

/// Tab-root initializer (no arguments). Draws its own MoosTopBar, so the
/// owning navigation controller must keep its system navigation bar hidden.
- (instancetype)init;

@end

NS_ASSUME_NONNULL_END
