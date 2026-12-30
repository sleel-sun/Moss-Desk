//
//  KnowledgeViewController.h
//  MossDesk
//
//  Tab 3 root: 知识库. Native article list with search, category/status
//  filters, loading / empty / error states and pull-to-refresh. Hosted inside
//  the tab's own hidden-bar UINavigationController (created by
//  MainTabBarController); this controller draws its own MoosTopBar and pushes
//  ArticleViewController / ArticleEditViewController on self.navigationController.
//

#import <UIKit/UIKit.h>

NS_ASSUME_NONNULL_BEGIN

@interface KnowledgeViewController : UIViewController

/// Default tab-root initializer (no arguments). Never nests another
/// UINavigationController and never touches the system navigation bar.
- (instancetype)init;

@end

NS_ASSUME_NONNULL_END
