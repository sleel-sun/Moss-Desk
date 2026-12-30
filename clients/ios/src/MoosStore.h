//
//  MoosStore.h
//  MossDesk
//
//  Single source of truth for the signed-in workbench. Holds the bootstrap
//  snapshot (workspace, team, conversations, contacts, knowledge, automations,
//  canned replies, websites), keeps it fresh through the live `/api/events`
//  SSE stream and exposes the mutations the native screens need.
//
//  Threading: every property and method is main-thread only. All completion
//  blocks are invoked on the main queue. View controllers observe
//  MOOS_STORE_CHANGED_NOTIFICATION (any snapshot change),
//  MoosStoreConversationChangedNotification (one conversation changed, for the
//  open detail screen) and MoosStoreRealtimeStateNotification (SSE up/down).
//

#import <Foundation/Foundation.h>
#import "MoosCommon.h"

NS_ASSUME_NONNULL_BEGIN

/// Posted when one conversation was inserted or updated. userInfo:
/// `conversationId` (NSString). The authoritative object lives in the store.
extern NSString *const MoosStoreConversationChangedNotification;
/// Posted when the live `/api/events` stream connects or drops. userInfo:
/// `connected` (NSNumber BOOL).
extern NSString *const MoosStoreRealtimeStateNotification;
/// Posted when the admin SSE delivers `push.test` (foreground fallback for
/// local notifications when the push stream is not connected). userInfo:
/// `event` (NSDictionary).
extern NSString *const MoosStorePushTestEventNotification;

typedef void (^MoosStoreErrorBlock)(NSError * _Nullable error);
typedef void (^MoosStoreDictionariesBlock)(NSArray<NSDictionary *> *items, NSError * _Nullable error);
typedef void (^MoosStoreDictionaryBlock)(NSDictionary * _Nullable object, NSError * _Nullable error);
typedef void (^MoosStoreMessageSendBlock)(NSDictionary * _Nullable message, NSDictionary * _Nullable conversation, NSDictionary * _Nullable emailMeta, NSError * _Nullable error);

@interface MoosStore : NSObject

+ (instancetype)sharedStore;

#pragma mark Snapshot

@property (nonatomic, copy, readonly) NSDictionary *auth;          // {user, tenant, member, tenants}
@property (nonatomic, copy, readonly) NSDictionary *user;          // signed-in user account
@property (nonatomic, copy, readonly) NSDictionary *tenant;        // active workspace
@property (nonatomic, copy, readonly) NSDictionary *currentUser;   // team member of the active workspace
@property (nonatomic, copy, readonly) NSArray<NSDictionary *> *tenants; // workspaces this user belongs to
@property (nonatomic, copy, readonly) NSDictionary *workspace;
@property (nonatomic, copy, readonly) NSDictionary *settings;      // {workspace, widget, notifications, email, ai, billing}
@property (nonatomic, copy, readonly) NSArray<NSDictionary *> *team;
@property (nonatomic, copy, readonly) NSArray<NSDictionary *> *websites;
@property (nonatomic, copy, readonly) NSArray<NSDictionary *> *conversations;
@property (nonatomic, copy, readonly) NSArray<NSDictionary *> *contacts;
@property (nonatomic, copy, readonly) NSArray<NSDictionary *> *articles;
@property (nonatomic, copy, readonly) NSArray<NSDictionary *> *automations;
@property (nonatomic, copy, readonly) NSArray<NSDictionary *> *automationTemplates;
@property (nonatomic, copy, readonly) NSArray<NSDictionary *> *canned;
@property (nonatomic, assign, readonly) BOOL isDemoTenant;
@property (nonatomic, assign, readonly) BOOL loaded;               // bootstrap snapshot present
@property (nonatomic, assign, readonly) BOOL realtimeConnected;
@property (nonatomic, assign, readonly) BOOL loadingBootstrap;

/// YES when the workspace has outbound email configured (contact email +
/// settings.email.configured) — controls the「同时发送邮件」toggle.
@property (nonatomic, assign, readonly) BOOL emailConfigured;
/// Whether a conversation is currently visible on screen (suppresses the
/// foreground notification fallback). Set by the detail controller.
@property (nonatomic, copy, nullable) NSString *viewingConversationId;

#pragma mark Lifecycle & loading

/// Fetches `GET /api/bootstrap` and replaces the snapshot. Safe to call
/// repeatedly: concurrent callers share the in-flight request.
- (void)loadBootstrapWithCompletion:(nullable MoosStoreErrorBlock)completion;
/// Applies an auth payload ({user, tenant, member, tenants}) from login,
/// profile update or workspace switch without touching the rest of the data.
- (void)applyAuthPayload:(NSDictionary *)payload;
/// Clears every in-memory snapshot and stops the live stream (logout / switch).
- (void)reset;
/// Starts the `/api/events` SSE stream (Cookie auth). No-op when already running
/// or when no session token is stored.
- (void)startRealtime;
- (void)stopRealtime;
/// Called by AppDelegate when the app leaves / returns to the foreground.
- (void)pauseRealtime;
- (void)resumeRealtime;

#pragma mark Lookups & derived data

- (nullable NSDictionary *)conversationWithId:(nullable NSString *)conversationId;
- (nullable NSDictionary *)contactWithId:(nullable NSString *)contactId;
- (nullable NSDictionary *)articleWithId:(nullable NSString *)articleId;
- (nullable NSDictionary *)memberWithId:(nullable NSString *)memberId;
- (nullable NSDictionary *)websiteWithId:(nullable NSString *)siteId;
- (NSString *)currentMemberId;
/// Sum of `unread` message counters across every conversation (tab badge).
- (NSInteger)totalUnreadMessages;

/// Inbox filtering, mirroring src/pages/Inbox.jsx:
/// filter ∈ all|mine|unread|resolved, siteId nil/@"all"/website id, search.
/// Empty search matches everything; counts ignore the search term.
- (NSArray<NSDictionary *> *)filteredConversationsWithFilter:(nullable NSString *)filter
                                                      siteId:(nullable NSString *)siteId
                                                      search:(nullable NSString *)search;
- (NSDictionary<NSString *, NSNumber *> *)conversationCountsForSiteId:(nullable NSString *)siteId;
/// Contacts sorted by last_seen_at desc, optional search on
/// name/email/phone/company/location/tags and optional tag filter.
- (NSArray<NSDictionary *> *)filteredContactsWithSearch:(nullable NSString *)search tag:(nullable NSString *)tag;
/// Knowledge base: search (title/excerpt/body/category/author) and status
/// filter (all|published|draft). Category is applied only while search is empty
/// (same as the web reader); pass nil/@"全部" to disable.
- (NSArray<NSDictionary *> *)filteredArticlesWithSearch:(nullable NSString *)search
                                               category:(nullable NSString *)category
                                                 status:(nullable NSString *)status;
- (NSArray<NSString *> *)articleCategories;
- (NSArray<NSDictionary *> *)filteredAutomationsWithFilter:(nullable NSString *)filter;
- (NSArray<NSDictionary *> *)filteredCannedWithSearch:(nullable NSString *)search;
- (NSArray<NSDictionary *> *)conversationsForContactId:(NSString *)contactId;
/// Returns an ongoing conversation (status != resolved) for a contact, if any.
- (nullable NSDictionary *)ongoingConversationForContactId:(NSString *)contactId;

#pragma mark Conversations

- (void)refreshConversationsWithCompletion:(nullable MoosStoreErrorBlock)completion;
- (void)markConversationRead:(NSString *)conversationId completion:(nullable MoosStoreErrorBlock)completion;
- (void)updateConversation:(NSString *)conversationId
                     patch:(NSDictionary *)patch
                completion:(nullable MoosStoreDictionaryBlock)completion;
- (void)sendMessageInConversation:(NSString *)conversationId
                             body:(NSString *)body
                    attachmentIds:(NSArray<NSString *> *)attachmentIds
                         internal:(BOOL)internal
                        sendEmail:(BOOL)sendEmail
                       completion:(MoosStoreMessageSendBlock)completion;
- (void)loadAIPayloadForConversation:(NSString *)conversationId
                          completion:(nullable MoosStoreDictionaryBlock)completion;
- (void)createConversationWithContactId:(NSString *)contactId
                                 siteId:(nullable NSString *)siteId
                              subject:(nullable NSString *)subject
                             completion:(nullable MoosStoreDictionaryBlock)completion;

#pragma mark Contacts

- (void)createContactWithFields:(NSDictionary *)fields completion:(nullable MoosStoreDictionaryBlock)completion;
- (void)updateContact:(NSString *)contactId
               fields:(NSDictionary *)fields
           completion:(nullable MoosStoreDictionaryBlock)completion;

#pragma mark Knowledge base

- (void)createArticleWithFields:(NSDictionary *)fields completion:(nullable MoosStoreDictionaryBlock)completion;
- (void)updateArticle:(NSString *)articleId
               fields:(NSDictionary *)fields
           completion:(nullable MoosStoreDictionaryBlock)completion;
- (void)deleteArticle:(NSString *)articleId completion:(nullable MoosStoreErrorBlock)completion;

#pragma mark Automations & canned replies

- (void)setAutomation:(NSString *)automationId
               active:(BOOL)active
           completion:(nullable MoosStoreDictionaryBlock)completion;
- (void)createAutomationFromTemplate:(NSString *)templateId
                                name:(NSString *)name
                          completion:(nullable MoosStoreDictionaryBlock)completion;
- (void)createCannedWithFields:(NSDictionary *)fields completion:(nullable MoosStoreErrorBlock)completion;
- (void)deleteCanned:(NSString *)cannedId completion:(nullable MoosStoreErrorBlock)completion;

#pragma mark Account

- (void)updateProfileWithName:(NSString *)name
                        email:(NSString *)email
                   completion:(nullable MoosStoreErrorBlock)completion;
- (void)changePasswordFrom:(NSString *)currentPassword
                       to:(NSString *)newPassword
               completion:(nullable MoosStoreErrorBlock)completion;
- (void)switchTenant:(NSString *)tenantId completion:(nullable MoosStoreErrorBlock)completion;
- (void)logoutOnServerWithCompletion:(nullable dispatch_block_t)completion;

#pragma mark Mutation helpers (also used by push manager / tests)

- (void)upsertConversation:(NSDictionary *)conversation;
- (void)removeConversationWithId:(NSString *)conversationId;
- (void)upsertContact:(NSDictionary *)contact;
- (void)upsertArticle:(NSDictionary *)article;
- (void)removeArticleWithId:(NSString *)articleId;
- (void)upsertAutomation:(NSDictionary *)automation;
- (void)setCanned:(NSArray<NSDictionary *> *)canned;

@end

NS_ASSUME_NONNULL_END
