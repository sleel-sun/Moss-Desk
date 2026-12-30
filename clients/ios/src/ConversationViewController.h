//
//  ConversationViewController.h
//  MoosDesk
//
//  Native conversation detail: message stream, attachments, composer,
//  internal note / sendEmail toggles, canned replies and the AI assistant.
//

#import <UIKit/UIKit.h>

NS_ASSUME_NONNULL_BEGIN

@interface ConversationViewController : UIViewController

/// The conversation being displayed (readonly, used for deep-link dedupe).
@property (nonatomic, copy, readonly) NSString *conversationId;

/// conversationId is required. `fallbackConversation` is optional cached data
/// (from the inbox list / contact detail) used to render the header instantly.
- (instancetype)initWithConversationId:(NSString *)conversationId;

@end

NS_ASSUME_NONNULL_END
