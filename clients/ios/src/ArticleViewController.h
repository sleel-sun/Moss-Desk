//
//  ArticleViewController.h
//  MossDesk
//
//  Native knowledge article detail: header (category / status / author / stats),
//  MoosMarkdown-rendered body and 编辑 / 删除 bottom actions.
//

#import <UIKit/UIKit.h>

NS_ASSUME_NONNULL_BEGIN

@interface ArticleViewController : UIViewController

/// articleId is required. When the store is not loaded yet (deep link), the
/// controller loads the bootstrap payload and resolves the article afterwards.
- (instancetype)initWithArticleId:(NSString *)articleId;

@end

NS_ASSUME_NONNULL_END
