//
//  ArticleEditViewController.h
//  MossDesk
//
//  Native create / edit form for a knowledge-base article. Pushed from the
//  knowledge list (新建) or the article detail page (编辑).
//

#import <UIKit/UIKit.h>

NS_ASSUME_NONNULL_BEGIN

@interface ArticleEditViewController : UIViewController

/// `article` nil (or without an id) → create a new article.
/// Non-nil article with an id → edit that article.
- (instancetype)initWithArticle:(nullable NSDictionary *)article;

/// Convenience initializer: nil / empty articleId → create; otherwise the
/// article is looked up in the store (loading bootstrap data when needed).
- (instancetype)initWithArticleId:(nullable NSString *)articleId;

@end

NS_ASSUME_NONNULL_END
