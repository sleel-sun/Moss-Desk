//
//  MoosStore.m
//  MossDesk
//

#import "MoosStore.h"
#import "MoosApi.h"
#import "MoosSSE.h"

NSString *const MoosStoreConversationChangedNotification = @"MoosStoreConversationChangedNotification";
NSString *const MoosStoreRealtimeStateNotification = @"MoosStoreRealtimeStateNotification";
NSString *const MoosStorePushTestEventNotification = @"MoosStorePushTestEventNotification";

#pragma mark - Pure helpers

/// Percent-encodes a single path component (ids are typically `cv_xxx`).
static NSString *MoosPathComponent(NSString *value) {
    NSCharacterSet *allowed = [NSCharacterSet characterSetWithCharactersInString:
                               @"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~"];
    return [value stringByAddingPercentEncodingWithAllowedCharacters:allowed] ?: @"";
}

static BOOL MoosContainsCaseInsensitive(id value, NSString *query) {
    NSString *text = MoosString(value);
    if (text.length == 0 || query.length == 0) return NO;
    return [text.lowercaseString rangeOfString:query].location != NSNotFound;
}

static BOOL MoosAnyFieldContains(NSArray *fields, NSString *query) {
    for (id field in fields) {
        if (MoosContainsCaseInsensitive(field, query)) return YES;
        if ([field isKindOfClass:[NSArray class]]) {
            for (id item in (NSArray *)field) {
                if (MoosContainsCaseInsensitive(item, query)) return YES;
            }
        }
    }
    return NO;
}

static NSDate *MoosConversationSortDate(NSDictionary *conversation) {
    NSDate *date = MoosDateFromISO(conversation[@"last_message_at"]);
    if (date == nil) date = MoosDateFromISO(conversation[@"updated_at"]);
    if (date == nil) date = MoosDateFromISO(conversation[@"created_at"]);
    return date;
}

static void MoosSortConversations(NSMutableArray *list) {
    // Same ordering as the server (last_message_at DESC, rowid DESC): the rowid
    // tiebreak is approximated with the id so re-sorting never shuffles equal
    // timestamps between refreshes.
    [list sortUsingComparator:^NSComparisonResult(NSDictionary *a, NSDictionary *b) {
        NSDate *da = MoosConversationSortDate(a);
        NSDate *db = MoosConversationSortDate(b);
        if (da != nil && db != nil) {
            NSComparisonResult result = [db compare:da];
            if (result != NSOrderedSame) return result;
        } else if (da != nil) {
            return NSOrderedAscending;
        } else if (db != nil) {
            return NSOrderedDescending;
        }
        return [MoosString(a[@"id"]) compare:MoosString(b[@"id"])];
    }];
}

static NSArray<NSDictionary *> *MoosFilteredDictionaries(NSArray *items) {
    NSMutableArray<NSDictionary *> *out = [NSMutableArray array];
    for (id item in items) {
        if ([item isKindOfClass:[NSDictionary class]]) [out addObject:item];
    }
    return out;
}

static NSString *MoosConversationSiteId(NSDictionary *conversation) {
    NSString *siteId = MoosString(conversation[@"site_id"]);
    if (siteId.length == 0) siteId = MoosString(MoosDict(conversation[@"site"])[@"id"]);
    return siteId;
}

#pragma mark - Store

@interface MoosStore ()

// Snapshot (redeclared readwrite; all values are normalized to non-nil containers).
@property (nonatomic, copy, readwrite) NSDictionary *auth;
@property (nonatomic, copy, readwrite) NSDictionary *user;
@property (nonatomic, copy, readwrite) NSDictionary *tenant;
@property (nonatomic, copy, readwrite) NSDictionary *currentUser;
@property (nonatomic, copy, readwrite) NSArray<NSDictionary *> *tenants;
@property (nonatomic, copy, readwrite) NSDictionary *workspace;
@property (nonatomic, copy, readwrite) NSDictionary *settings;
@property (nonatomic, copy, readwrite) NSArray<NSDictionary *> *team;
@property (nonatomic, copy, readwrite) NSArray<NSDictionary *> *websites;
@property (nonatomic, copy, readwrite) NSArray<NSDictionary *> *conversations;
@property (nonatomic, copy, readwrite) NSArray<NSDictionary *> *contacts;
@property (nonatomic, copy, readwrite) NSArray<NSDictionary *> *articles;
@property (nonatomic, copy, readwrite) NSArray<NSDictionary *> *automations;
@property (nonatomic, copy, readwrite) NSArray<NSDictionary *> *automationTemplates;
@property (nonatomic, copy, readwrite) NSArray<NSDictionary *> *canned;
@property (nonatomic, assign, readwrite) BOOL isDemoTenant;
@property (nonatomic, assign, readwrite) BOOL loaded;
@property (nonatomic, assign, readwrite) BOOL realtimeConnected;
@property (nonatomic, assign, readwrite) BOOL loadingBootstrap;

@property (nonatomic, strong) MoosSSE *realtime;
@property (nonatomic, strong) NSMutableArray *bootstrapWaiters;
@property (nonatomic, assign) BOOL hasConnectedOnce;

@end

@implementation MoosStore

+ (instancetype)sharedStore {
    static MoosStore *instance = nil;
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{
        instance = [[MoosStore alloc] init];
    });
    return instance;
}

- (instancetype)init {
    self = [super init];
    if (self) {
        _auth = @{};
        _user = @{};
        _tenant = @{};
        _currentUser = @{};
        _tenants = @[];
        _workspace = @{};
        _settings = @{};
        _team = @[];
        _websites = @[];
        _conversations = @[];
        _contacts = @[];
        _articles = @[];
        _automations = @[];
        _automationTemplates = @[];
        _canned = @[];
        _bootstrapWaiters = [NSMutableArray array];
    }
    return self;
}

#pragma mark - Lifecycle & loading

- (void)loadBootstrapWithCompletion:(MoosStoreErrorBlock)completion {
    MoosStoreErrorBlock waiter = [completion copy];
    if (waiter != nil) [self.bootstrapWaiters addObject:waiter];
    if (self.loadingBootstrap) return;
    self.loadingBootstrap = YES;
    __weak typeof(self) weakSelf = self;
    [[MoosApi sharedApi] get:@"/api/bootstrap" completion:^(id json, NSError *error) {
        MoosStore *strong = weakSelf;
        if (strong == nil) return;
        strong.loadingBootstrap = NO;
        NSError *outError = error;
        if (outError == nil && ![json isKindOfClass:[NSDictionary class]]) {
            outError = [NSError errorWithDomain:MoosApiErrorDomain code:-1 userInfo:@{
                NSLocalizedDescriptionKey: @"服务器返回的数据格式不正确，请检查服务器地址",
            }];
        }
        if (outError == nil) {
            [strong applyBootstrapPayload:(NSDictionary *)json];
        }
        NSArray *waiters = [strong.bootstrapWaiters copy];
        [strong.bootstrapWaiters removeAllObjects];
        for (MoosStoreErrorBlock block in waiters) block(outError);
    }];
}

- (void)applyBootstrapPayload:(NSDictionary *)payload {
    NSDictionary *auth = MoosDict(payload[@"auth"]);
    if (auth.count > 0) [self applyAuthPayload:auth];
    NSDictionary *current = MoosDict(payload[@"currentUser"]);
    if (current.count > 0) self.currentUser = current;
    self.isDemoTenant = MoosBool(payload[@"isDemoTenant"]);
    self.workspace = MoosDict(payload[@"workspace"]);
    self.settings = MoosDict(payload[@"settings"]);
    self.team = MoosFilteredDictionaries(MoosArray(payload[@"team"]));
    self.websites = MoosFilteredDictionaries(MoosArray(payload[@"websites"]));
    self.articles = MoosFilteredDictionaries(MoosArray(payload[@"articles"]));
    self.automations = MoosFilteredDictionaries(MoosArray(payload[@"automations"]));
    self.automationTemplates = MoosFilteredDictionaries(MoosArray(payload[@"automationTemplates"]));
    self.canned = MoosFilteredDictionaries(MoosArray(payload[@"canned"]));
    self.contacts = MoosFilteredDictionaries(MoosArray(payload[@"contacts"]));
    NSMutableArray *conversations = [NSMutableArray arrayWithArray:MoosFilteredDictionaries(MoosArray(payload[@"conversations"]))];
    MoosSortConversations(conversations);
    self.conversations = conversations;
    self.loaded = YES;
    [self postChanged];
}

- (void)applyAuthPayload:(NSDictionary *)payload {
    if (![payload isKindOfClass:[NSDictionary class]] || payload.count == 0) return;
    self.auth = payload;
    if ([payload[@"user"] isKindOfClass:[NSDictionary class]]) self.user = payload[@"user"];
    if ([payload[@"tenant"] isKindOfClass:[NSDictionary class]]) self.tenant = payload[@"tenant"];
    if ([payload[@"member"] isKindOfClass:[NSDictionary class]]) self.currentUser = payload[@"member"];
    if ([payload[@"tenants"] isKindOfClass:[NSArray class]]) {
        self.tenants = MoosFilteredDictionaries(payload[@"tenants"]);
    }
    [self postChanged];
}

- (void)reset {
    [self stopRealtime];
    self.auth = @{};
    self.user = @{};
    self.tenant = @{};
    self.currentUser = @{};
    self.tenants = @[];
    self.workspace = @{};
    self.settings = @{};
    self.team = @[];
    self.websites = @[];
    self.conversations = @[];
    self.contacts = @[];
    self.articles = @[];
    self.automations = @[];
    self.automationTemplates = @[];
    self.canned = @[];
    self.isDemoTenant = NO;
    self.loaded = NO;
    self.loadingBootstrap = NO;
    self.viewingConversationId = nil;
    self.hasConnectedOnce = NO;
    [self.bootstrapWaiters removeAllObjects];
    [self postChanged];
}

#pragma mark - Realtime (/api/events)

- (void)startRealtime {
    if (self.realtime.running) return;
    NSString *token = [MoosApi sharedApi].sessionToken;
    if (token.length == 0) return;
    if (self.realtime == nil) {
        __weak typeof(self) weakSelf = self;
        self.realtime = [[MoosSSE alloc] initWithPath:@"/api/events"
                                      headersProvider:^NSDictionary<NSString *, NSString *> *{
            NSString *current = [MoosApi sharedApi].sessionToken ?: @"";
            if (current.length == 0) return @{};
            return @{
                @"Cookie": [MoosApi cookieHeaderValueForToken:current],
                @"Accept": @"text/event-stream",
            };
        } queryProvider:nil];
        self.realtime.onEvent = ^(NSString *event, NSString *data, NSString *lastEventId) {
            [weakSelf handleRealtimeEvent:event data:data];
        };
        self.realtime.onOpen = ^{
            [weakSelf realtimeDidOpen];
        };
        self.realtime.onError = ^(NSError *error, BOOL willRetry) {
            [weakSelf realtimeDidFailWithError:error willRetry:willRetry];
        };
    }
    [self.realtime start];
}

- (void)stopRealtime {
    if (self.realtime != nil) {
        self.realtime.onEvent = nil;
        self.realtime.onOpen = nil;
        self.realtime.onError = nil;
        [self.realtime stop];
        self.realtime = nil;
    }
    if (self.realtimeConnected) {
        self.realtimeConnected = NO;
        [self postRealtimeState];
    }
}

- (void)pauseRealtime {
    [self stopRealtime];
}

- (void)resumeRealtime {
    if (self.loaded) [self startRealtime];
}

- (void)realtimeDidOpen {
    BOOL wasConnected = self.realtimeConnected;
    self.realtimeConnected = YES;
    if (self.hasConnectedOnce) {
        // The stream may have missed events while it was down: pull the light
        // conversation list (bootstrap already happened on launch).
        [self refreshConversationsWithCompletion:nil];
    }
    self.hasConnectedOnce = YES;
    if (!wasConnected) [self postRealtimeState];
}

- (void)realtimeDidFailWithError:(NSError *)error willRetry:(BOOL)willRetry {
    BOOL wasConnected = self.realtimeConnected;
    self.realtimeConnected = NO;
    if (wasConnected) [self postRealtimeState];
    if (willRetry) return;
    NSInteger status = [error.userInfo[MoosSSEErrorStatusKey] integerValue];
    if (status == 401 || status == 403) {
        // Session cookie rejected by the event stream: same outcome as a 401 on
        // any plain API request.
        [[MoosApi sharedApi] clearSession];
        [[NSNotificationCenter defaultCenter] postNotificationName:MOOS_AUTH_EXPIRED_NOTIFICATION object:nil];
    }
}

- (void)postRealtimeState {
    [[NSNotificationCenter defaultCenter] postNotificationName:MoosStoreRealtimeStateNotification
                                                        object:self
                                                      userInfo:@{ @"connected": @(self.realtimeConnected) }];
}

- (void)handleRealtimeEvent:(NSString *)event data:(NSString *)data {
    NSDictionary *payload = nil;
    if (data.length > 0) {
        id parsed = [NSJSONSerialization JSONObjectWithData:[data dataUsingEncoding:NSUTF8StringEncoding]
                                                    options:NSJSONReadingFragmentsAllowed
                                                      error:NULL];
        if ([parsed isKindOfClass:[NSDictionary class]]) payload = parsed;
    }
    if (payload == nil) payload = @{};
    NSString *name = event.length > 0 ? event : @"message";

    if ([name isEqualToString:@"message"]) {
        NSDictionary *conversation = MoosDict(payload[@"conversation"]);
        NSDictionary *message = MoosDict(payload[@"message"]);
        NSString *conversationId = MoosStringOr(payload[@"conversationId"], MoosString(conversation[@"id"]));
        if (conversation.count > 0) {
            [self upsertConversation:[self conversation:conversation ensuringMessage:message]];
        } else if (conversationId.length > 0) {
            NSDictionary *existing = [self conversationWithId:conversationId];
            if (existing.count > 0) {
                if (message.count > 0) {
                    [self upsertConversation:[self conversation:existing ensuringMessage:message]];
                }
            } else {
                // Event for a conversation we have not seen yet (e.g. a brand new
                // visitor thread): pull the authoritative list.
                [self refreshConversationsWithCompletion:nil];
            }
        }
        return;
    }
    if ([name isEqualToString:@"conversation.updated"]) {
        NSDictionary *conversation = MoosDict(payload[@"conversation"]);
        if (conversation.count > 0) {
            [self upsertConversation:conversation];
        } else {
            NSString *conversationId = MoosString(payload[@"conversationId"]);
            if (conversationId.length > 0) [self refreshConversationsWithCompletion:nil];
        }
        return;
    }
    if ([name isEqualToString:@"reset"] || [name isEqualToString:@"settings.updated"] || [name isEqualToString:@"websites.updated"]) {
        if (self.loaded && !self.loadingBootstrap) {
            [self loadBootstrapWithCompletion:nil];
        }
        return;
    }
    if ([name isEqualToString:@"push.test"]) {
        // Foreground fallback for the push test notification (the push manager
        // decides whether a local notification is needed).
        [[NSNotificationCenter defaultCenter] postNotificationName:MoosStorePushTestEventNotification
                                                            object:self
                                                          userInfo:@{ @"event": MoosDict(payload[@"event"]) }];
        return;
    }
    // `typing`, `order.paid` and unknown event names are irrelevant to the
    // native workbench screens.
}

#pragma mark - Lookups & derived data

- (NSDictionary *)conversationWithId:(NSString *)conversationId {
    if (conversationId.length == 0) return nil;
    for (NSDictionary *conversation in self.conversations) {
        if ([MoosString(conversation[@"id"]) isEqualToString:conversationId]) return conversation;
    }
    return nil;
}

- (NSDictionary *)contactWithId:(NSString *)contactId {
    if (contactId.length == 0) return nil;
    for (NSDictionary *contact in self.contacts) {
        if ([MoosString(contact[@"id"]) isEqualToString:contactId]) return contact;
    }
    return nil;
}

- (NSDictionary *)articleWithId:(NSString *)articleId {
    if (articleId.length == 0) return nil;
    for (NSDictionary *article in self.articles) {
        if ([MoosString(article[@"id"]) isEqualToString:articleId]) return article;
    }
    return nil;
}

- (NSDictionary *)memberWithId:(NSString *)memberId {
    if (memberId.length == 0) return nil;
    for (NSDictionary *member in self.team) {
        if ([MoosString(member[@"id"]) isEqualToString:memberId]) return member;
    }
    return nil;
}

- (NSDictionary *)websiteWithId:(NSString *)siteId {
    if (siteId.length == 0) return nil;
    for (NSDictionary *website in self.websites) {
        if ([MoosString(website[@"id"]) isEqualToString:siteId]) return website;
    }
    return nil;
}

- (NSString *)currentMemberId {
    NSString *memberId = MoosString(MoosDict(self.auth[@"member"])[@"id"]);
    if (memberId.length == 0) memberId = MoosString(self.currentUser[@"id"]);
    return memberId;
}

- (NSInteger)totalUnreadMessages {
    NSInteger total = 0;
    for (NSDictionary *conversation in self.conversations) {
        total += MAX(0, MoosInteger(conversation[@"unread"]));
    }
    return total;
}

- (BOOL)emailConfigured {
    return MoosBool(MoosDict(self.settings[@"email"])[@"configured"]);
}

- (NSDictionary *)countsForSiteId:(NSString *)siteId {
    NSString *site = siteId.length > 0 ? siteId : @"all";
    NSString *me = [self currentMemberId];
    NSInteger all = 0, mine = 0, unread = 0, resolved = 0;
    for (NSDictionary *conversation in self.conversations) {
        if (![site isEqualToString:@"all"] && ![MoosConversationSiteId(conversation) isEqualToString:site]) continue;
        BOOL isResolved = [MoosString(conversation[@"status"]) isEqualToString:@"resolved"];
        if (isResolved) {
            resolved += 1;
            continue;
        }
        all += 1;
        if (me.length > 0 && [MoosString(conversation[@"assignee"]) isEqualToString:me]) mine += 1;
        if (MoosInteger(conversation[@"unread"]) > 0) unread += 1;
    }
    return @{ @"all": @(all), @"mine": @(mine), @"unread": @(unread), @"resolved": @(resolved) };
}

- (NSDictionary<NSString *, NSNumber *> *)conversationCountsForSiteId:(NSString *)siteId {
    return [self countsForSiteId:siteId];
}

- (BOOL)conversation:(NSDictionary *)conversation matchesSearch:(NSString *)query {
    NSDictionary *contact = MoosDict(conversation[@"contact"]);
    NSDictionary *lastMessage = MoosDict(conversation[@"lastMessage"]);
    NSMutableArray *attachmentNames = [NSMutableArray array];
    for (id attachment in MoosArray(MoosDict(lastMessage[@"meta"])[@"attachments"])) {
        NSString *name = MoosString(MoosDict(attachment)[@"name"]);
        if (name.length > 0) [attachmentNames addObject:name];
    }
    NSDictionary *site = MoosDict(conversation[@"site"]);
    if (site.count == 0) site = MoosDict([self websiteWithId:MoosString(conversation[@"site_id"])]);
    NSDictionary *assigneeInfo = MoosDict(conversation[@"assigneeInfo"]);
    NSArray *fields = @[
        contact[@"name"] ?: @"", contact[@"email"] ?: @"", contact[@"company"] ?: @"",
        conversation[@"subject"] ?: @"", conversation[@"ai_intent"] ?: @"",
        MoosArray(conversation[@"tags"]),
        lastMessage[@"body"] ?: @"",
        attachmentNames,
        assigneeInfo[@"name"] ?: @"",
        site[@"name"] ?: @"", site[@"key"] ?: @"",
    ];
    return MoosAnyFieldContains(fields, query);
}

- (NSArray<NSDictionary *> *)filteredConversationsWithFilter:(NSString *)filter
                                                      siteId:(NSString *)siteId
                                                      search:(NSString *)search {
    NSString *normalizedFilter = MoosTrimmed(filter);
    if (normalizedFilter.length == 0) normalizedFilter = @"all";
    NSString *site = MoosTrimmed(siteId);
    if (site.length == 0) site = @"all";
    NSString *query = MoosTrimmed(search).lowercaseString;
    NSString *me = [self currentMemberId];
    NSMutableArray<NSDictionary *> *out = [NSMutableArray array];
    for (NSDictionary *conversation in self.conversations) {
        BOOL isResolved = [MoosString(conversation[@"status"]) isEqualToString:@"resolved"];
        if ([normalizedFilter isEqualToString:@"resolved"]) {
            if (!isResolved) continue;
        } else if (isResolved) {
            continue;
        }
        if ([normalizedFilter isEqualToString:@"mine"] && (me.length == 0 || ![MoosString(conversation[@"assignee"]) isEqualToString:me])) {
            continue;
        }
        if ([normalizedFilter isEqualToString:@"unread"] && MoosInteger(conversation[@"unread"]) <= 0) continue;
        if (![site isEqualToString:@"all"] && ![MoosConversationSiteId(conversation) isEqualToString:site]) continue;
        if (query.length > 0 && ![self conversation:conversation matchesSearch:query]) continue;
        [out addObject:conversation];
    }
    return out;
}

- (NSArray<NSDictionary *> *)sortedContacts {
    return [self.contacts sortedArrayUsingComparator:^NSComparisonResult(NSDictionary *a, NSDictionary *b) {
        NSDate *da = MoosDateFromISO(a[@"last_seen_at"]);
        NSDate *db = MoosDateFromISO(b[@"last_seen_at"]);
        if (da != nil && db != nil) {
            NSComparisonResult result = [db compare:da];
            if (result != NSOrderedSame) return result;
        } else if (da != nil) {
            return NSOrderedAscending;
        } else if (db != nil) {
            return NSOrderedDescending;
        }
        return [MoosString(a[@"id"]) compare:MoosString(b[@"id"])];
    }];
}

- (NSArray<NSDictionary *> *)filteredContactsWithSearch:(NSString *)search tag:(NSString *)tag {
    NSString *query = MoosTrimmed(search).lowercaseString;
    NSString *tagFilter = MoosTrimmed(tag);
    NSMutableArray<NSDictionary *> *out = [NSMutableArray array];
    for (NSDictionary *contact in [self sortedContacts]) {
        if (tagFilter.length > 0 && ![tagFilter isEqualToString:@"全部"]) {
            BOOL hasTag = NO;
            for (id item in MoosArray(contact[@"tags"])) {
                if ([MoosString(item) isEqualToString:tagFilter]) { hasTag = YES; break; }
            }
            if (!hasTag) continue;
        }
        if (query.length > 0) {
            NSArray *fields = @[
                contact[@"name"] ?: @"", contact[@"email"] ?: @"", contact[@"phone"] ?: @"",
                contact[@"company"] ?: @"", contact[@"location"] ?: @"",
                MoosArray(contact[@"tags"]),
            ];
            if (!MoosAnyFieldContains(fields, query)) continue;
        }
        [out addObject:contact];
    }
    return out;
}

- (NSArray<NSDictionary *> *)filteredArticlesWithSearch:(NSString *)search
                                               category:(NSString *)category
                                                 status:(NSString *)status {
    NSString *query = MoosTrimmed(search).lowercaseString;
    NSString *categoryFilter = MoosTrimmed(category);
    if (categoryFilter.length == 0) categoryFilter = @"全部";
    NSString *statusFilter = MoosTrimmed(status).lowercaseString;
    if (statusFilter.length == 0) statusFilter = @"all";
    NSArray<NSDictionary *> *sorted = [self.articles sortedArrayUsingComparator:^NSComparisonResult(NSDictionary *a, NSDictionary *b) {
        NSDate *da = MoosDateFromISO(a[@"updated_at"]);
        NSDate *db = MoosDateFromISO(b[@"updated_at"]);
        if (da != nil && db != nil) {
            NSComparisonResult result = [db compare:da];
            if (result != NSOrderedSame) return result;
        } else if (da != nil) {
            return NSOrderedAscending;
        } else if (db != nil) {
            return NSOrderedDescending;
        }
        return [MoosString(b[@"id"]) compare:MoosString(a[@"id"])];
    }];
    NSMutableArray<NSDictionary *> *out = [NSMutableArray array];
    for (NSDictionary *article in sorted) {
        NSString *articleStatus = MoosString(article[@"status"]);
        if ([statusFilter isEqualToString:@"published"] && ![articleStatus isEqualToString:@"published"]) continue;
        if ([statusFilter isEqualToString:@"draft"] && ![articleStatus isEqualToString:@"draft"]) continue;
        if (query.length > 0) {
            NSArray *fields = @[
                article[@"title"] ?: @"", article[@"excerpt"] ?: @"", article[@"body"] ?: @"",
                article[@"category"] ?: @"", article[@"author"] ?: @"",
            ];
            if (!MoosAnyFieldContains(fields, query)) continue;
        } else if (![categoryFilter isEqualToString:@"全部"] && ![MoosString(article[@"category"]) isEqualToString:categoryFilter]) {
            continue;
        }
        [out addObject:article];
    }
    return out;
}

- (NSArray<NSString *> *)articleCategories {
    NSMutableDictionary<NSString *, NSNumber *> *counts = [NSMutableDictionary dictionary];
    for (NSDictionary *article in self.articles) {
        NSString *category = MoosTrimmed(article[@"category"]);
        if (category.length == 0) continue;
        counts[category] = @([counts[category] integerValue] + 1);
    }
    return [counts.allKeys sortedArrayUsingComparator:^NSComparisonResult(NSString *a, NSString *b) {
        NSInteger ca = [counts[a] integerValue];
        NSInteger cb = [counts[b] integerValue];
        if (ca != cb) return ca > cb ? NSOrderedAscending : NSOrderedDescending;
        return [a compare:b];
    }];
}

- (NSArray<NSDictionary *> *)filteredAutomationsWithFilter:(NSString *)filter {
    NSString *value = MoosTrimmed(filter).lowercaseString;
    if (value.length == 0 || [value isEqualToString:@"all"]) return self.automations;
    BOOL wantActive = [value isEqualToString:@"active"];
    NSMutableArray<NSDictionary *> *out = [NSMutableArray array];
    for (NSDictionary *automation in self.automations) {
        if (MoosBool(automation[@"active"]) == wantActive) [out addObject:automation];
    }
    return out;
}

- (NSArray<NSDictionary *> *)filteredCannedWithSearch:(NSString *)search {
    NSString *query = MoosTrimmed(search).lowercaseString;
    if (query.length == 0) return self.canned;
    NSMutableArray<NSDictionary *> *out = [NSMutableArray array];
    for (NSDictionary *item in self.canned) {
        NSArray *fields = @[item[@"title"] ?: @"", item[@"body"] ?: @"", item[@"shortcut"] ?: @"", item[@"category"] ?: @""];
        if (MoosAnyFieldContains(fields, query)) [out addObject:item];
    }
    return out;
}

- (NSArray<NSDictionary *> *)conversationsForContactId:(NSString *)contactId {
    if (contactId.length == 0) return @[];
    NSMutableArray<NSDictionary *> *out = [NSMutableArray array];
    for (NSDictionary *conversation in self.conversations) {
        NSString *cid = MoosString(conversation[@"contact_id"]);
        if (cid.length == 0) cid = MoosString(MoosDict(conversation[@"contact"])[@"id"]);
        if ([cid isEqualToString:contactId]) [out addObject:conversation];
    }
    return out;
}

- (NSDictionary *)ongoingConversationForContactId:(NSString *)contactId {
    for (NSDictionary *conversation in [self conversationsForContactId:contactId]) {
        if (![MoosString(conversation[@"status"]) isEqualToString:@"resolved"]) return conversation;
    }
    return nil;
}

#pragma mark - Mutation helpers

- (void)postChanged {
    [[NSNotificationCenter defaultCenter] postNotificationName:MOOS_STORE_CHANGED_NOTIFICATION object:self];
}

- (void)postConversationChanged:(NSString *)conversationId {
    [[NSNotificationCenter defaultCenter] postNotificationName:MoosStoreConversationChangedNotification
                                                        object:self
                                                      userInfo:@{ @"conversationId": conversationId ?: @"" }];
}

- (NSDictionary *)conversation:(NSDictionary *)conversation ensuringMessage:(NSDictionary *)message {
    if (message.count == 0) return conversation;
    NSMutableDictionary *merged = [conversation mutableCopy];
    NSString *messageId = MoosString(message[@"id"]);
    NSArray *existing = MoosArray(conversation[@"messages"]);
    BOOL found = NO;
    if (messageId.length > 0) {
        for (id item in existing) {
            if ([item isKindOfClass:[NSDictionary class]] && [MoosString(((NSDictionary *)item)[@"id"]) isEqualToString:messageId]) {
                found = YES;
                break;
            }
        }
    }
    if (found) return merged;
    NSMutableArray *messages = [existing mutableCopy] ?: [NSMutableArray array];
    [messages addObject:message];
    merged[@"messages"] = messages;
    if (![merged[@"lastMessage"] isKindOfClass:[NSDictionary class]]) merged[@"lastMessage"] = message;
    NSDate *createdAt = MoosDateFromISO(message[@"created_at"]);
    NSDate *lastAt = MoosDateFromISO(merged[@"last_message_at"]);
    if (createdAt != nil && (lastAt == nil || [createdAt compare:lastAt] == NSOrderedDescending)) {
        merged[@"last_message_at"] = message[@"created_at"];
    }
    return merged;
}

- (void)upsertConversation:(NSDictionary *)conversation {
    if (![conversation isKindOfClass:[NSDictionary class]]) return;
    NSString *conversationId = MoosString(conversation[@"id"]);
    if (conversationId.length == 0) return;
    NSMutableDictionary *merged = [conversation mutableCopy];
    NSMutableArray *list = [self.conversations mutableCopy];
    NSUInteger index = NSNotFound;
    NSDictionary *existing = nil;
    for (NSUInteger i = 0; i < list.count; i++) {
        if ([MoosString(list[i][@"id"]) isEqualToString:conversationId]) {
            index = i;
            existing = list[i];
            break;
        }
    }
    if (existing != nil) {
        // Partial updates (e.g. PATCH responses) must not wipe list-relevant
        // fields that the caller did not send back.
        for (NSString *key in @[@"messages", @"contact", @"lastMessage", @"messageCount", @"last_message_at", @"unread", @"subject", @"channel", @"priority", @"assignee", @"assigneeInfo", @"starred", @"tags", @"status", @"site_id", @"site", @"contact_id", @"source_page", @"created_at", @"updated_at"]) {
            if (merged[key] == nil && existing[key] != nil) merged[key] = existing[key];
        }
        if (![merged[@"messages"] isKindOfClass:[NSArray class]]) merged[@"messages"] = MoosArray(existing[@"messages"]);
        list[index] = merged;
    } else {
        if (![merged[@"messages"] isKindOfClass:[NSArray class]]) merged[@"messages"] = @[];
        [list addObject:merged];
    }
    MoosSortConversations(list);
    self.conversations = list;
    [self postChanged];
    [self postConversationChanged:conversationId];
}

- (void)removeConversationWithId:(NSString *)conversationId {
    if (conversationId.length == 0) return;
    NSMutableArray *list = [self.conversations mutableCopy];
    NSMutableIndexSet *remove = [NSMutableIndexSet indexSet];
    for (NSUInteger i = 0; i < list.count; i++) {
        if ([MoosString(list[i][@"id"]) isEqualToString:conversationId]) [remove addIndex:i];
    }
    if (remove.count == 0) return;
    [list removeObjectsAtIndexes:remove];
    self.conversations = list;
    [self postChanged];
    [self postConversationChanged:conversationId];
}

- (void)upsertContact:(NSDictionary *)contact {
    if (![contact isKindOfClass:[NSDictionary class]]) return;
    NSString *contactId = MoosString(contact[@"id"]);
    if (contactId.length == 0) return;
    NSMutableArray *list = [self.contacts mutableCopy];
    NSUInteger index = NSNotFound;
    for (NSUInteger i = 0; i < list.count; i++) {
        if ([MoosString(list[i][@"id"]) isEqualToString:contactId]) {
            index = i;
            break;
        }
    }
    if (index != NSNotFound) list[index] = contact;
    else [list addObject:contact];
    self.contacts = list;
    [self postChanged];
}

- (void)upsertArticle:(NSDictionary *)article {
    if (![article isKindOfClass:[NSDictionary class]]) return;
    NSString *articleId = MoosString(article[@"id"]);
    if (articleId.length == 0) return;
    NSMutableArray *list = [self.articles mutableCopy];
    NSUInteger index = NSNotFound;
    for (NSUInteger i = 0; i < list.count; i++) {
        if ([MoosString(list[i][@"id"]) isEqualToString:articleId]) {
            index = i;
            break;
        }
    }
    if (index != NSNotFound) list[index] = article;
    else [list insertObject:article atIndex:0];
    self.articles = list;
    [self postChanged];
}

- (void)removeArticleWithId:(NSString *)articleId {
    if (articleId.length == 0) return;
    NSMutableArray *list = [self.articles mutableCopy];
    NSMutableIndexSet *remove = [NSMutableIndexSet indexSet];
    for (NSUInteger i = 0; i < list.count; i++) {
        if ([MoosString(list[i][@"id"]) isEqualToString:articleId]) [remove addIndex:i];
    }
    if (remove.count == 0) return;
    [list removeObjectsAtIndexes:remove];
    self.articles = list;
    [self postChanged];
}

- (void)upsertAutomation:(NSDictionary *)automation {
    if (![automation isKindOfClass:[NSDictionary class]]) return;
    NSString *automationId = MoosString(automation[@"id"]);
    if (automationId.length == 0) return;
    NSMutableArray *list = [self.automations mutableCopy];
    NSUInteger index = NSNotFound;
    for (NSUInteger i = 0; i < list.count; i++) {
        if ([MoosString(list[i][@"id"]) isEqualToString:automationId]) {
            index = i;
            break;
        }
    }
    if (index != NSNotFound) list[index] = automation;
    else [list addObject:automation];
    self.automations = list;
    [self postChanged];
}

- (void)setCanned:(NSArray<NSDictionary *> *)canned {
    self.canned = MoosFilteredDictionaries(canned ?: @[]);
    [self postChanged];
}

#pragma mark - Conversations

- (void)refreshConversationsWithCompletion:(MoosStoreErrorBlock)completion {
    __weak typeof(self) weakSelf = self;
    [[MoosApi sharedApi] get:@"/api/conversations" completion:^(id json, NSError *error) {
        MoosStore *strong = weakSelf;
        if (strong == nil) return;
        if (error == nil) {
            NSDictionary *dict = MoosDict(json);
            if ([dict[@"conversations"] isKindOfClass:[NSArray class]]) {
                // The list endpoint is authoritative: replace the snapshot so
                // conversations removed elsewhere disappear locally too.
                NSMutableArray *list = [NSMutableArray arrayWithArray:MoosFilteredDictionaries(dict[@"conversations"])];
                MoosSortConversations(list);
                strong.conversations = list;
                [strong postChanged];
            }
        }
        if (completion) completion(error);
    }];
}

- (void)markConversationRead:(NSString *)conversationId completion:(MoosStoreErrorBlock)completion {
    if (conversationId.length == 0) {
        if (completion) completion(nil);
        return;
    }
    NSString *path = [NSString stringWithFormat:@"/api/conversations/%@/read", MoosPathComponent(conversationId)];
    __weak typeof(self) weakSelf = self;
    [[MoosApi sharedApi] post:path body:@{} completion:^(id json, NSError *error) {
        MoosStore *strong = weakSelf;
        if (strong == nil) return;
        if (error == nil) {
            NSDictionary *conversation = MoosDict(MoosDict(json)[@"conversation"]);
            if (conversation.count > 0) {
                [strong upsertConversation:conversation];
            } else {
                NSDictionary *existing = [strong conversationWithId:conversationId];
                if (existing != nil) {
                    NSMutableDictionary *updated = [existing mutableCopy];
                    updated[@"unread"] = @0;
                    NSMutableArray *messages = [NSMutableArray array];
                    for (id item in MoosArray(existing[@"messages"])) {
                        if ([item isKindOfClass:[NSDictionary class]]) {
                            NSMutableDictionary *message = [item mutableCopy];
                            message[@"read"] = @YES;
                            [messages addObject:message];
                        }
                    }
                    updated[@"messages"] = messages;
                    [strong upsertConversation:updated];
                }
            }
        }
        if (completion) completion(error);
    }];
}

- (void)updateConversation:(NSString *)conversationId
                     patch:(NSDictionary *)patch
                completion:(MoosStoreDictionaryBlock)completion {
    NSString *path = [NSString stringWithFormat:@"/api/conversations/%@", MoosPathComponent(conversationId)];
    __weak typeof(self) weakSelf = self;
    [[MoosApi sharedApi] patch:path body:patch ?: @{} completion:^(id json, NSError *error) {
        MoosStore *strong = weakSelf;
        if (strong == nil) return;
        NSDictionary *conversation = MoosDict(MoosDict(json)[@"conversation"]);
        if (error == nil && conversation.count > 0) [strong upsertConversation:conversation];
        NSDictionary *result = conversation.count > 0 ? conversation : [strong conversationWithId:conversationId];
        if (completion) completion(result, error);
    }];
}

- (void)sendMessageInConversation:(NSString *)conversationId
                             body:(NSString *)body
                    attachmentIds:(NSArray<NSString *> *)attachmentIds
                         internal:(BOOL)internal
                        sendEmail:(BOOL)sendEmail
                       completion:(MoosStoreMessageSendBlock)completion {
    NSString *path = [NSString stringWithFormat:@"/api/conversations/%@/messages", MoosPathComponent(conversationId)];
    NSMutableDictionary *payload = [NSMutableDictionary dictionary];
    payload[@"body"] = body ?: @"";
    payload[@"attachments"] = attachmentIds ?: @[];
    payload[@"internal"] = @(internal);
    if (!internal && sendEmail) payload[@"sendEmail"] = @YES;
    __weak typeof(self) weakSelf = self;
    [[MoosApi sharedApi] post:path body:payload completion:^(id json, NSError *error) {
        MoosStore *strong = weakSelf;
        if (strong == nil) return;
        if (error != nil) {
            if (completion) completion(nil, nil, nil, error);
            return;
        }
        NSDictionary *dict = MoosDict(json);
        NSDictionary *message = MoosDict(dict[@"message"]);
        NSDictionary *conversation = MoosDict(dict[@"conversation"]);
        if (conversation.count > 0) {
            [strong upsertConversation:[strong conversation:conversation ensuringMessage:message]];
        } else if (message.count > 0) {
            NSDictionary *existing = [strong conversationWithId:conversationId];
            if (existing != nil) [strong upsertConversation:[strong conversation:existing ensuringMessage:message]];
        }
        NSDictionary *emailMeta = [dict[@"email"] isKindOfClass:[NSDictionary class]] ? dict[@"email"] : nil;
        if (completion) {
            completion(message.count > 0 ? message : nil, conversation.count > 0 ? conversation : nil, emailMeta, nil);
        }
    }];
}

- (void)loadAIPayloadForConversation:(NSString *)conversationId completion:(MoosStoreDictionaryBlock)completion {
    NSString *path = [NSString stringWithFormat:@"/api/conversations/%@/ai", MoosPathComponent(conversationId)];
    [[MoosApi sharedApi] get:path completion:^(id json, NSError *error) {
        NSDictionary *payload = [json isKindOfClass:[NSDictionary class]] ? json : nil;
        if (completion) completion(payload, error);
    }];
}

- (void)createConversationWithContactId:(NSString *)contactId
                                 siteId:(NSString *)siteId
                              subject:(NSString *)subject
                             completion:(MoosStoreDictionaryBlock)completion {
    NSMutableDictionary *payload = [NSMutableDictionary dictionary];
    payload[@"contactId"] = contactId ?: @"";
    if (subject.length > 0) payload[@"subject"] = subject;
    if (siteId.length > 0) payload[@"siteId"] = siteId;
    __weak typeof(self) weakSelf = self;
    [[MoosApi sharedApi] post:@"/api/conversations" body:payload completion:^(id json, NSError *error) {
        MoosStore *strong = weakSelf;
        if (strong == nil) return;
        NSDictionary *conversation = MoosDict(MoosDict(json)[@"conversation"]);
        if (error == nil && conversation.count > 0) [strong upsertConversation:conversation];
        if (completion) completion(conversation.count > 0 ? conversation : nil, error);
    }];
}

#pragma mark - Contacts

- (void)createContactWithFields:(NSDictionary *)fields completion:(MoosStoreDictionaryBlock)completion {
    __weak typeof(self) weakSelf = self;
    [[MoosApi sharedApi] post:@"/api/contacts" body:fields ?: @{} completion:^(id json, NSError *error) {
        MoosStore *strong = weakSelf;
        if (strong == nil) return;
        NSDictionary *contact = MoosDict(MoosDict(json)[@"contact"]);
        if (error == nil && contact.count > 0) [strong upsertContact:contact];
        if (completion) completion(contact.count > 0 ? contact : nil, error);
    }];
}

- (void)updateContact:(NSString *)contactId
               fields:(NSDictionary *)fields
           completion:(MoosStoreDictionaryBlock)completion {
    NSString *path = [NSString stringWithFormat:@"/api/contacts/%@", MoosPathComponent(contactId ?: @"")];
    __weak typeof(self) weakSelf = self;
    [[MoosApi sharedApi] patch:path body:fields ?: @{} completion:^(id json, NSError *error) {
        MoosStore *strong = weakSelf;
        if (strong == nil) return;
        NSDictionary *contact = MoosDict(MoosDict(json)[@"contact"]);
        if (error == nil && contact.count > 0) [strong upsertContact:contact];
        if (completion) completion(contact.count > 0 ? contact : nil, error);
    }];
}

#pragma mark - Knowledge base

- (void)createArticleWithFields:(NSDictionary *)fields completion:(MoosStoreDictionaryBlock)completion {
    __weak typeof(self) weakSelf = self;
    [[MoosApi sharedApi] post:@"/api/articles" body:fields ?: @{} completion:^(id json, NSError *error) {
        MoosStore *strong = weakSelf;
        if (strong == nil) return;
        NSDictionary *article = MoosDict(MoosDict(json)[@"article"]);
        if (error == nil && article.count > 0) [strong upsertArticle:article];
        if (completion) completion(article.count > 0 ? article : nil, error);
    }];
}

- (void)updateArticle:(NSString *)articleId
               fields:(NSDictionary *)fields
           completion:(MoosStoreDictionaryBlock)completion {
    NSString *path = [NSString stringWithFormat:@"/api/articles/%@", MoosPathComponent(articleId ?: @"")];
    __weak typeof(self) weakSelf = self;
    [[MoosApi sharedApi] patch:path body:fields ?: @{} completion:^(id json, NSError *error) {
        MoosStore *strong = weakSelf;
        if (strong == nil) return;
        NSDictionary *article = MoosDict(MoosDict(json)[@"article"]);
        if (error == nil && article.count > 0) [strong upsertArticle:article];
        if (completion) completion(article.count > 0 ? article : nil, error);
    }];
}

- (void)deleteArticle:(NSString *)articleId completion:(MoosStoreErrorBlock)completion {
    NSString *path = [NSString stringWithFormat:@"/api/articles/%@", MoosPathComponent(articleId ?: @"")];
    __weak typeof(self) weakSelf = self;
    [[MoosApi sharedApi] delete:path completion:^(id json, NSError *error) {
        MoosStore *strong = weakSelf;
        if (strong == nil) return;
        if (error == nil) [strong removeArticleWithId:articleId];
        if (completion) completion(error);
    }];
}

#pragma mark - Automations & canned replies

- (void)setAutomation:(NSString *)automationId
               active:(BOOL)active
           completion:(MoosStoreDictionaryBlock)completion {
    if (automationId.length == 0) {
        if (completion) completion(nil, nil);
        return;
    }
    NSString *path = [NSString stringWithFormat:@"/api/automations/%@", MoosPathComponent(automationId)];
    __weak typeof(self) weakSelf = self;
    [[MoosApi sharedApi] patch:path body:@{ @"active": @(active) } completion:^(id json, NSError *error) {
        MoosStore *strong = weakSelf;
        if (strong == nil) return;
        NSDictionary *automation = MoosDict(MoosDict(json)[@"automation"]);
        if (error == nil && automation.count > 0) [strong upsertAutomation:automation];
        if (completion) completion(automation.count > 0 ? automation : nil, error);
    }];
}

- (void)createAutomationFromTemplate:(NSString *)templateId
                                name:(NSString *)name
                          completion:(MoosStoreDictionaryBlock)completion {
    NSMutableDictionary *payload = [NSMutableDictionary dictionary];
    payload[@"templateId"] = templateId ?: @"";
    if (name.length > 0) payload[@"name"] = name;
    __weak typeof(self) weakSelf = self;
    [[MoosApi sharedApi] post:@"/api/automations" body:payload completion:^(id json, NSError *error) {
        MoosStore *strong = weakSelf;
        if (strong == nil) return;
        NSDictionary *automation = MoosDict(MoosDict(json)[@"automation"]);
        if (error == nil && automation.count > 0) [strong upsertAutomation:automation];
        if (completion) completion(automation.count > 0 ? automation : nil, error);
    }];
}

- (void)createCannedWithFields:(NSDictionary *)fields completion:(MoosStoreErrorBlock)completion {
    __weak typeof(self) weakSelf = self;
    [[MoosApi sharedApi] post:@"/api/canned" body:fields ?: @{} completion:^(id json, NSError *error) {
        MoosStore *strong = weakSelf;
        if (strong == nil) return;
        if (error == nil) {
            NSArray *canned = MoosDict(json)[@"canned"];
            if ([canned isKindOfClass:[NSArray class]]) [strong setCanned:canned];
        }
        if (completion) completion(error);
    }];
}

- (void)deleteCanned:(NSString *)cannedId completion:(MoosStoreErrorBlock)completion {
    NSString *path = [NSString stringWithFormat:@"/api/canned/%@", MoosPathComponent(cannedId ?: @"")];
    __weak typeof(self) weakSelf = self;
    [[MoosApi sharedApi] delete:path completion:^(id json, NSError *error) {
        MoosStore *strong = weakSelf;
        if (strong == nil) return;
        if (error == nil) {
            NSArray *canned = MoosDict(json)[@"canned"];
            if ([canned isKindOfClass:[NSArray class]]) [strong setCanned:canned];
        }
        if (completion) completion(error);
    }];
}

#pragma mark - Account

- (void)updateProfileWithName:(NSString *)name email:(NSString *)email completion:(MoosStoreErrorBlock)completion {
    NSDictionary *payload = @{ @"name": name ?: @"", @"email": email ?: @"" };
    __weak typeof(self) weakSelf = self;
    [[MoosApi sharedApi] post:@"/api/auth/profile" body:payload completion:^(id json, NSError *error) {
        MoosStore *strong = weakSelf;
        if (strong == nil) return;
        if (error == nil && [json isKindOfClass:[NSDictionary class]]) {
            NSDictionary *dict = (NSDictionary *)json;
            if ([dict[@"user"] isKindOfClass:[NSDictionary class]] || [dict[@"tenant"] isKindOfClass:[NSDictionary class]] || [dict[@"member"] isKindOfClass:[NSDictionary class]]) {
                [strong applyAuthPayload:dict];
            }
        }
        if (completion) completion(error);
    }];
}

- (void)changePasswordFrom:(NSString *)currentPassword to:(NSString *)newPassword completion:(MoosStoreErrorBlock)completion {
    NSDictionary *payload = @{ @"currentPassword": currentPassword ?: @"", @"newPassword": newPassword ?: @"" };
    [[MoosApi sharedApi] post:@"/api/auth/change-password" body:payload completion:^(id json, NSError *error) {
        if (completion) completion(error);
    }];
}

- (void)switchTenant:(NSString *)tenantId completion:(MoosStoreErrorBlock)completion {
    if (tenantId.length == 0) {
        if (completion) completion(nil);
        return;
    }
    __weak typeof(self) weakSelf = self;
    [[MoosApi sharedApi] post:@"/api/auth/switch-tenant" body:@{ @"tenantId": tenantId } completion:^(id json, NSError *error) {
        MoosStore *strong = weakSelf;
        if (strong == nil) return;
        if (error != nil) {
            if (completion) completion(error);
            return;
        }
        if ([json isKindOfClass:[NSDictionary class]]) [strong applyAuthPayload:(NSDictionary *)json];
        [strong loadBootstrapWithCompletion:^(NSError *bootstrapError) {
            if (completion) completion(bootstrapError);
        }];
    }];
}

- (void)logoutOnServerWithCompletion:(dispatch_block_t)completion {
    __weak typeof(self) weakSelf = self;
    [[MoosApi sharedApi] post:@"/api/auth/logout" body:@{} completion:^(id json, NSError *error) {
        MoosStore *strong = weakSelf;
        if (strong != nil) [strong reset];
        [[MoosApi sharedApi] clearSession];
        if (completion) completion();
    }];
}

@end
