// Preview-only, deterministic, memory-only model. Never bridge these values to
// Settings actions, a provider, a browser, OS authentication, or persistence.
#import <Foundation/Foundation.h>

// Fixture comparison only. This identifier is never part of the import UI's
// metadata projection and must not become a production password/hash transport.
static NSString* RadiusPasswordFixtureValueKey(NSDictionary* record) {
  return [NSString stringWithFormat:@"%@-%@", record[@"fixtureValueID"] ?: record[@"id"] ?: @"demo", record[@"generation"] ?: @1];
}

@interface RadiusPasswordPreviewModel : NSObject
@property(nonatomic, readonly) NSArray<NSDictionary*>* records;
@property(nonatomic) BOOL locked;
@property(nonatomic) BOOL providerAvailable;
@property(nonatomic) BOOL refuseAuthentication;
@property(nonatomic, copy) NSString* query;
@property(nonatomic, copy) NSString* category;
@property(nonatomic, copy) NSString* selectedID;
@property(nonatomic, copy) NSString* notice;
@property(nonatomic, copy) NSString* revealedID;
@property(nonatomic, strong) NSMutableDictionary* draft;
@property(nonatomic, readonly) NSDictionary* authorization;
- (instancetype)initWithScenario:(NSString*)scenario;
- (NSArray<NSDictionary*>*)visibleRecords;
- (NSDictionary*)selectedRecord;
- (BOOL)selectRecord:(NSString*)identifier;
- (NSUInteger)beginAuthorization:(NSString*)operation;
- (BOOL)completeAuthorization:(NSUInteger)ticket outcome:(NSString*)outcome;
- (void)lock;
- (void)setProviderUnavailable:(BOOL)unavailable;
- (void)cancelTransient;
- (BOOL)saveDraft;
- (void)generateSyntheticPassword;
- (BOOL)toggleFavorite;
- (BOOL)deleteSelected;
- (BOOL)restoreSelected;
- (void)simulateConcurrentChange;
- (NSDictionary*)redactedState;
- (NSDictionary*)passwordImportPresentation;
- (BOOL)beginPasswordImport;
- (BOOL)configurePasswordImportSource:(NSString*)source scenario:(NSString*)scenario;
- (BOOL)preparePasswordImportReview;
- (BOOL)setPasswordImportDecision:(NSString*)decision forRow:(NSString*)rowID;
- (BOOL)commitPasswordImport;
- (void)dismissPasswordImport;
- (void)simulatePasswordImportStaleReview;
- (NSArray<NSDictionary*>*)passwordConflictPresentation;
- (NSSet<NSString*>*)unresolvedPasswordConflictIDs;
- (BOOL)acknowledgeSelectedPasswordConflict;
@end

@implementation RadiusPasswordPreviewModel {
  NSMutableArray<NSDictionary*>* _items;
  NSDictionary* _authorization;
  NSUInteger _epoch;
  NSUInteger _nextID;
  NSUInteger _libraryRevision;
  NSUInteger _importSequence;
  NSMutableDictionary* _passwordImport;
  NSString* _approvedImportReviewID;
  NSMutableSet<NSString*>* _acknowledgedPasswordConflicts;
}
- (instancetype)initWithScenario:(NSString*)scenario {
  if (!(self = [super init])) return nil;
  _items = [NSMutableArray array];
  _acknowledgedPasswordConflicts = [NSMutableSet set];
  _locked = ![scenario isEqual:@"unlocked"];
  _providerAvailable = ![scenario isEqual:@"unavailable"];
  _refuseAuthentication = [scenario isEqual:@"auth-refused"];
  _query = @""; _category = [scenario isEqual:@"deleted"] ? @"deleted" : @"all";
  _notice = @"Synthetic prototype • Changes last only until reset or exit.";
  NSUInteger count = [scenario isEqual:@"empty"] ? 0 : [scenario isEqual:@"one"] ? 1 : [scenario isEqual:@"10k"] ? 10000 : 20;
  for (NSUInteger i = 0; i < count; i++) {
    NSString* host = i < 2 ? @"studio.example.test" : [NSString stringWithFormat:@"site-%lu.example.test", (unsigned long)i + 1];
    NSString* title = i < 2 ? @"Example Studio" : [NSString stringWithFormat:@"Example account %lu", (unsigned long)i + 1];
    if (i == 2) title = @"Synthetic 世界 — Équipe créative · long account label for layout review";
    [_items addObject:@{@"id":[NSString stringWithFormat:@"synthetic-%lu", (unsigned long)i + 1],
      @"name":title, @"username":[NSString stringWithFormat:@"demo%lu@example.test", (unsigned long)i + 1],
      @"origin":[@"https://" stringByAppendingString:host], @"source":i % 2 ? @"Synthetic browser import" : @"Created in preview",
      @"favorite":@(i < 2), @"deleted":@(i == 4), @"version":@1, @"generation":@1,
      @"conflict":@NO, @"modified":@"November 13, 2026 (fixture)"}];
  }
  _nextID = count + 1;
  return self;
}
- (NSArray<NSDictionary*>*)records { return _items.copy; }
- (NSDictionary*)authorization { return _authorization; }
- (BOOL)canBrowse { return !self.locked && self.providerAvailable; }
- (NSDictionary*)recordWithID:(NSString*)identifier {
  for (NSDictionary* item in _items) if ([item[@"id"] isEqual:identifier]) return item;
  return nil;
}
- (NSArray<NSDictionary*>*)visibleRecords {
  if (![self canBrowse]) return @[];
  NSMutableArray* visible = [NSMutableArray array];
  NSSet* conflicts = [self.category isEqual:@"conflicts"] ? [self unresolvedPasswordConflictIDs] : nil;
  NSString* query = [self.query stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
  for (NSDictionary* item in _items) {
    if ([item[@"deleted"] boolValue] != [self.category isEqual:@"deleted"]) continue;
    if ([self.category isEqual:@"favorites"] && ![item[@"favorite"] boolValue]) continue;
    if (conflicts && ![conflicts containsObject:item[@"id"]]) continue;
    NSString* haystack = [@[item[@"name"], item[@"username"], item[@"origin"], item[@"source"]] componentsJoinedByString:@" "];
    if (query.length && [haystack rangeOfString:query options:NSCaseInsensitiveSearch | NSDiacriticInsensitiveSearch].location == NSNotFound) continue;
    [visible addObject:item];
  }
  return visible;
}
- (NSDictionary*)selectedRecord {
  return [self canBrowse] ? [self recordWithID:self.selectedID] : nil;
}
- (BOOL)selectRecord:(NSString*)identifier {
  for (NSDictionary* item in self.visibleRecords) if ([item[@"id"] isEqual:identifier]) {
    [self cancelTransient]; self.selectedID = identifier; return YES;
  }
  return NO;
}
- (void)cancelTransient {
  _epoch++; _authorization = nil; self.draft = nil; self.revealedID = nil;
  _passwordImport = nil;
  _approvedImportReviewID = nil;
}
- (void)lock {
  [self cancelTransient]; self.locked = YES; self.selectedID = nil;
  self.notice = @"Locked. Records and drafts are hidden. Unlock is simulated, not OS authentication.";
}
- (void)setProviderUnavailable:(BOOL)unavailable {
  [self lock]; self.providerAvailable = !unavailable;
  self.notice = unavailable ? @"Provider unavailable. No store was contacted; synthetic records are unchanged." : @"Synthetic provider restored. Unlock again to continue.";
}
- (NSUInteger)beginAuthorization:(NSString*)operation {
  if (!self.providerAvailable) return 0;
  if (![@[@"unlock", @"edit", @"reveal", @"new", @"import"] containsObject:operation]) return 0;
  if (![operation isEqual:@"unlock"] && ![self canBrowse]) return 0;
  if ([operation isEqual:@"import"] && ![_passwordImport[@"phase"] isEqual:@"review"]) return 0;
  NSDictionary* record = self.selectedRecord;
  if ([@[@"edit", @"reveal"] containsObject:operation] && (!record || [record[@"deleted"] boolValue])) return 0;
  NSMutableDictionary* importReview = [operation isEqual:@"import"] ? _passwordImport : nil;
  [self cancelTransient];
  _passwordImport = importReview;
  _authorization = @{@"ticket":@(_epoch), @"operation":operation, @"id":record[@"id"] ?: @"", @"version":record[@"version"] ?: @0};
  self.notice = @"Simulation only: choose Approve, Cancel, or Refuse. No Touch ID or OS password is requested.";
  return _epoch;
}
- (BOOL)completeAuthorization:(NSUInteger)ticket outcome:(NSString*)outcome {
  if (!_authorization || ticket != _epoch || ticket != [_authorization[@"ticket"] unsignedIntegerValue] || !self.providerAvailable) return NO;
  NSDictionary* request = _authorization; _authorization = nil; _epoch++;
  if (![outcome isEqual:@"approve"] || self.refuseAuthentication) {
    self.notice = [outcome isEqual:@"cancel"] ? @"Authentication cancelled. Nothing changed." : @"Authentication refused (simulation). Try again or choose the Standard fixture.";
    return NO;
  }
  NSString* operation = request[@"operation"];
  if ([operation isEqual:@"unlock"]) {
    self.locked = NO; self.notice = @"Unlocked for this preview only. Select a synthetic account to inspect it."; return YES;
  }
  if (![self canBrowse]) return NO;
  if ([operation isEqual:@"import"]) {
    _approvedImportReviewID = _passwordImport[@"reviewID"];
    BOOL committed = [self commitPasswordImport];
    _approvedImportReviewID = nil;
    return committed;
  }
  NSDictionary* record = [self recordWithID:request[@"id"]];
  if (![operation isEqual:@"new"] && (!record || ![record[@"version"] isEqual:request[@"version"]] || [record[@"deleted"] boolValue])) {
    self.notice = @"This record changed during authorization. Select it again and retry."; return NO;
  }
  if ([operation isEqual:@"reveal"]) {
    self.revealedID = record[@"id"]; self.notice = @"Showing a generated synthetic value. Clipboard access is disabled.";
  } else if ([operation isEqual:@"edit"]) {
    self.draft = [record mutableCopy]; self.notice = @"Edit synthetic metadata only. Cancel, Lock, or leaving Passwords discards the draft.";
  } else if ([operation isEqual:@"new"]) {
    self.draft = [@{@"id":[NSString stringWithFormat:@"synthetic-%lu", (unsigned long)_nextID++],
      @"name":@"New synthetic login", @"username":@"demo@example.test", @"origin":@"https://new.example.test",
      @"source":@"Created in preview", @"favorite":@NO, @"deleted":@NO, @"version":@0, @"generation":@1,
      @"conflict":@NO, @"modified":@"November 13, 2026 (fixture)"} mutableCopy];
    self.notice = @"New synthetic login. Use an example.test website and username; never enter a real credential.";
  }
  return YES;
}
- (BOOL)saveDraft {
  if (![self canBrowse] || !self.draft) return NO;
  NSString* name = [self.draft[@"name"] stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
  NSString* username = self.draft[@"username"];
  NSString* origin = self.draft[@"origin"];
  NSURLComponents* url = [NSURLComponents componentsWithString:origin];
  NSRegularExpression* hostPattern = [NSRegularExpression regularExpressionWithPattern:@"^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\\.)*example\\.test$" options:0 error:nil];
  BOOL safeOrigin = [url.scheme isEqual:@"https"] && url.host.length &&
    [hostPattern numberOfMatchesInString:url.host options:0 range:NSMakeRange(0,url.host.length)] == 1 &&
    !url.user && !url.password && !url.port && !url.query && !url.fragment && (!url.path.length || [url.path isEqual:@"/"]);
  NSRegularExpression* userPattern = [NSRegularExpression regularExpressionWithPattern:@"^[A-Za-z0-9._+-]+@example\\.test$" options:0 error:nil];
  if (!name.length || name.length > 120) self.notice = @"Name must contain 1–120 characters.";
  else if (!username.length || username.length > 120 || ![userPattern numberOfMatchesInString:username options:0 range:NSMakeRange(0,username.length)]) self.notice = @"Use a synthetic username such as demo@example.test.";
  else if (!safeOrigin || origin.length > 200) self.notice = @"Use https://example.test or a subdomain, without a port, path, query, or embedded credentials.";
  else {
    NSDictionary* current = [self recordWithID:self.draft[@"id"]];
    if ((current && ![current[@"version"] isEqual:self.draft[@"version"]]) || (!current && [self.draft[@"version"] integerValue] != 0)) {
      self.notice = @"This record changed. Cancel and reopen Edit to load the latest fixture; your draft was not saved."; return NO;
    }
    self.draft[@"name"] = name; self.draft[@"origin"] = [@"https://" stringByAppendingString:url.host];
    self.draft[@"version"] = @([self.draft[@"version"] integerValue] + 1);
    if (current) [_items replaceObjectAtIndex:[_items indexOfObjectIdenticalTo:current] withObject:self.draft.copy];
    else [_items addObject:self.draft.copy];
    _libraryRevision++;
    self.selectedID = self.draft[@"id"]; [self cancelTransient]; self.category = @"all"; self.query = @"";
    self.notice = @"Saved in memory only. No vault or browser was changed."; return YES;
  }
  return NO;
}
- (void)generateSyntheticPassword {
  if ([self canBrowse] && self.draft) self.draft[@"generation"] = @([self.draft[@"generation"] integerValue] + 1);
}
- (BOOL)replaceSelected:(NSString*)key value:(id)value {
  NSDictionary* record = self.selectedRecord;
  if (!record) return NO;
  NSMutableDictionary* next = [record mutableCopy]; next[key] = value; next[@"version"] = @([record[@"version"] integerValue] + 1);
  [_items replaceObjectAtIndex:[_items indexOfObjectIdenticalTo:record] withObject:next.copy]; _libraryRevision++; return YES;
}
- (BOOL)toggleFavorite {
  if (!self.selectedRecord || [self.selectedRecord[@"deleted"] boolValue]) return NO;
  return [self replaceSelected:@"favorite" value:@(![self.selectedRecord[@"favorite"] boolValue])];
}
- (BOOL)deleteSelected {
  if (!self.selectedRecord || [self.selectedRecord[@"deleted"] boolValue]) return NO;
  [self cancelTransient]; [self replaceSelected:@"deleted" value:@YES]; self.selectedID = nil;
  self.notice = @"Moved to Recently Deleted. Restore is available; this prototype never expires or permanently removes items."; return YES;
}
- (BOOL)restoreSelected {
  if (![self.selectedRecord[@"deleted"] boolValue]) return NO;
  [self cancelTransient]; [self replaceSelected:@"deleted" value:@NO]; self.category = @"all"; self.query = @"";
  self.notice = @"Restored with its original identity. Other accounts are preserved, including same-site accounts."; return YES;
}
- (void)simulateConcurrentChange {
  // Deterministic fault injection; intentionally retains the stale draft/ticket.
  [self replaceSelected:@"modified" value:@"Concurrent synthetic update"];
}
- (NSDictionary*)redactedState {
  return @{@"synthetic":@YES, @"locked":@(self.locked), @"providerAvailable":@(self.providerAvailable),
    @"count":@(_items.count), @"editing":@(self.draft != nil), @"authorizing":@(_authorization != nil)};
}
#import "password-import-model.inc.mm"
@end

static NSString* RadiusSyntheticPassword(NSDictionary* record) {
  return [@"SYNTHETIC-ONLY-" stringByAppendingString:RadiusPasswordFixtureValueKey(record)];
}
