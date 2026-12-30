//
//  MoosMessageCell.h
//  MossDesk
//
//  Conversation message stream row: date separators, visitor / agent /
//  internal-note / AI / system bubbles, image thumbnails, file cards and the
//  email delivery badge (meta.email). Programmatic UIKit only.
//

#import <UIKit/UIKit.h>

NS_ASSUME_NONNULL_BEGIN

/// Row dictionary keys (built by ConversationViewController):
///   @"kind"        : @"day" | @"message"
///   @"title"       : day separator text (day rows)
///   @"message"     : message dictionary (message rows)
///   @"showAvatar"  : NSNumber BOOL, first message of an author group
///   @"isLastInGroup": NSNumber BOOL, last message of an author group
///   @"contact"     : contact dictionary (avatar name / color for visitor rows)
extern NSString *const MoosMessageRowKindKey;
extern NSString *const MoosMessageRowTitleKey;
extern NSString *const MoosMessageRowMessageKey;
extern NSString *const MoosMessageRowShowAvatarKey;
extern NSString *const MoosMessageRowIsLastKey;
extern NSString *const MoosMessageRowContactKey;

@interface MoosMessageCell : UITableViewCell

/// Tapping an image thumbnail: receives the message's image attachment array
/// (dictionaries with `url`/`name`) and the tapped index.
@property (nonatomic, copy, nullable) void (^onImageTap)(NSArray<NSDictionary *> *images, NSUInteger index);
/// Tapping a file card: receives the attachment dictionary.
@property (nonatomic, copy, nullable) void (^onFileTap)(NSDictionary *attachment);

- (void)configureWithRow:(NSDictionary *)row currentMemberId:(NSString *)memberId;

@end

NS_ASSUME_NONNULL_END
