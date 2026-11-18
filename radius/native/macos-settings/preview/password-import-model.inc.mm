// Methods on the preview model only. The renderer consumes the allowlisted
// presentation projection below, never these fixture comparison identifiers.
- (NSDictionary*)passwordImportMetadata:(NSDictionary*)record {
  return @{@"id":record[@"id"] ?: @"", @"name":record[@"name"] ?: @"",
    @"username":record[@"username"] ?: @"", @"origin":record[@"origin"] ?: @"",
    @"source":record[@"source"] ?: @"", @"modified":record[@"modified"] ?: @"Unknown (fixture)",
    @"passwordState":@"masked"};
}
- (NSArray<NSDictionary*>*)passwordImportSourceFixtures {
  NSString* source = [_passwordImport[@"sourceID"] isEqual:@"demo-csv"] ? @"Synthetic CSV snapshot" : @"Synthetic browser snapshot";
  NSMutableArray* result = [NSMutableArray array];
  NSArray* fixtures = @[
    @{@"id":@"incoming-new", @"name":@"Synthetic imported notebook", @"username":@"import-demo@example.test", @"origin":@"https://notebook.example.test", @"fixtureValueID":@"notebook-demo", @"generation":@1},
    @{@"id":@"incoming-same", @"name":@"Example Studio", @"username":@"demo1@example.test", @"origin":@"https://studio.example.test", @"fixtureValueID":@"synthetic-1", @"generation":@1},
    @{@"id":@"incoming-different", @"name":@"Example Studio — imported variant", @"username":@"demo1@example.test", @"origin":@"https://studio.example.test", @"fixtureValueID":@"synthetic-1", @"generation":@2},
    @{@"id":@"incoming-passkey", @"name":@"Synthetic passkey", @"username":@"demo@example.test", @"origin":@"https://passkey.example.test", @"unsupported":@"Passkeys are not supported by this login prototype."},
    @{@"id":@"incoming-invalid", @"name":@"Synthetic invalid website", @"username":@"demo@example.test", @"origin":@"http://invalid.example.test/path", @"unsupported":@"Invalid login origin: this fixture does not contain an approved HTTPS origin."},
  ];
  for (NSDictionary* fixture in fixtures) {
    NSMutableDictionary* item = [fixture mutableCopy]; item[@"source"] = source;
    item[@"modified"] = [fixture[@"id"] isEqual:@"incoming-different"] ? @"November 12, 2026 (unverified source fixture)" : @"Unknown (source fixture)";
    item[@"favorite"] = @NO; item[@"deleted"] = @NO; item[@"version"] = @1; item[@"conflict"] = @NO;
    [result addObject:item.copy];
  }
  return result;
}
- (NSArray<NSDictionary*>*)passwordImportMatches:(NSDictionary*)candidate inRecords:(NSArray<NSDictionary*>*)records {
  NSMutableArray* matches = [NSMutableArray array];
  for (NSDictionary* record in records) if (![record[@"deleted"] boolValue] &&
    [record[@"origin"] isEqual:candidate[@"origin"]] && [record[@"username"] isEqual:candidate[@"username"]]) [matches addObject:record];
  return matches;
}
- (NSString*)passwordImportClassification:(NSDictionary*)candidate matches:(NSArray<NSDictionary*>*)matches {
  if (candidate[@"unsupported"]) return @"unsupported";
  for (NSDictionary* match in matches) if ([RadiusPasswordFixtureValueKey(match) isEqual:RadiusPasswordFixtureValueKey(candidate)]) return @"duplicate";
  return matches.count ? @"conflict" : @"new";
}
- (BOOL)beginPasswordImport {
  if (![self canBrowse]) { self.notice = @"Unlock the synthetic library before reviewing an import."; return NO; }
  [self cancelTransient]; self.selectedID = nil;
  _passwordImport = [@{@"phase":@"source", @"sourceID":@"demo-browser", @"scenario":@"complete",
    @"reviewID":@"", @"rows":@[], @"decisions":[NSMutableDictionary dictionary]} mutableCopy];
  self.notice = @"Choose a synthetic snapshot. This imports fixtures once; it does not connect a provider or authorize an agent.";
  return YES;
}
- (BOOL)configurePasswordImportSource:(NSString*)source scenario:(NSString*)scenario {
  if (![self canBrowse] || ![_passwordImport[@"phase"] isEqual:@"source"] ||
    ![@[@"demo-browser",@"demo-csv"] containsObject:source] ||
    ![@[@"complete",@"partial",@"failure",@"source-unavailable"] containsObject:scenario]) return NO;
  _passwordImport[@"sourceID"] = source; _passwordImport[@"scenario"] = scenario; return YES;
}
- (BOOL)preparePasswordImportReview {
  if (![self canBrowse] || !_passwordImport || self.authorization) return NO;
  NSString* phase = _passwordImport[@"phase"];
  if (![@[@"source",@"stale",@"results",@"unavailable"] containsObject:phase]) return NO;
  if ([@[@"results",@"unavailable"] containsObject:phase]) _passwordImport[@"scenario"] = @"complete";
  if ([_passwordImport[@"scenario"] isEqual:@"source-unavailable"]) {
    _passwordImport[@"phase"] = @"unavailable";
    self.notice = @"Synthetic source access refused. No files or browser data were requested; nothing was imported."; return NO;
  }
  NSMutableArray* rows = [NSMutableArray array];
  NSMutableArray* prospective = [_items mutableCopy];
  for (NSDictionary* candidate in [self passwordImportSourceFixtures]) {
    NSArray* matches = [self passwordImportMatches:candidate inRecords:prospective];
    NSString* classification = [self passwordImportClassification:candidate matches:matches];
    [rows addObject:@{@"candidate":candidate, @"classification":classification, @"matches":matches}];
    // Compare within the batch too, including an initially empty library.
    if ([@[@"new",@"conflict"] containsObject:classification]) [prospective addObject:candidate];
  }
  _passwordImport[@"rows"] = rows.copy; _passwordImport[@"decisions"] = [NSMutableDictionary dictionary];
  _passwordImport[@"phase"] = @"review"; _passwordImport[@"libraryRevision"] = @(_libraryRevision);
  _passwordImport[@"reviewID"] = [NSString stringWithFormat:@"synthetic-review-%lu",(unsigned long)++_importSequence];
  [_passwordImport removeObjectForKey:@"results"];
  self.notice = @"Review every outcome. Different values for the same account are kept separately by default; dates never choose a winner.";
  return YES;
}
- (BOOL)setPasswordImportDecision:(NSString*)decision forRow:(NSString*)rowID {
  if (![self canBrowse] || ![_passwordImport[@"phase"] isEqual:@"review"] || self.authorization ||
    ![@[@"keep-both",@"skip-incoming"] containsObject:decision]) return NO;
  for (NSDictionary* row in _passwordImport[@"rows"]) if ([row[@"candidate"][@"id"] isEqual:rowID] && [row[@"classification"] isEqual:@"conflict"]) {
    _passwordImport[@"decisions"][rowID] = decision; return YES;
  }
  return NO;
}
- (NSDictionary*)passwordImportPresentation {
  if (![self canBrowse] || !_passwordImport) return nil;
  NSMutableArray* projected = [NSMutableArray array];
  NSMutableDictionary* counts = [@{@"new":@0,@"duplicate":@0,@"conflict":@0,@"unsupported":@0} mutableCopy];
  for (NSDictionary* row in _passwordImport[@"rows"]) {
    NSString* classification = row[@"classification"];
    counts[classification] = @([counts[classification] unsignedIntegerValue]+1);
    NSMutableArray* matches = [NSMutableArray array];
    for (NSDictionary* match in row[@"matches"]) [matches addObject:[self passwordImportMetadata:match]];
    NSDictionary* candidate = row[@"candidate"];
    [projected addObject:@{@"id":candidate[@"id"], @"candidate":[self passwordImportMetadata:candidate],
      @"classification":classification, @"existingCandidates":matches,
      @"decision":_passwordImport[@"decisions"][candidate[@"id"]] ?: @"keep-both",
      @"reason":candidate[@"unsupported"] ?: ([classification isEqual:@"duplicate"] ? @"Same account and value already present; saved metadata is unchanged." : [classification isEqual:@"conflict"] ? @"Same origin and username, different value. Neither date proves which password works." : @"New account; no existing value will be replaced.")}];
  }
  return @{@"schemaVersion":@1, @"adapter":@"fixture-only", @"phase":_passwordImport[@"phase"],
    @"sourceID":_passwordImport[@"sourceID"], @"scenario":_passwordImport[@"scenario"],
    @"reviewID":_passwordImport[@"reviewID"], @"destination":@"Radius personal library (memory-only demo)",
    @"capabilities":@{@"realImport":@NO,@"providerConnection":@NO,@"agentGrant":@NO,@"replaceExisting":@NO},
    @"counts":counts, @"rows":projected, @"results":_passwordImport[@"results"] ?: @[]};
}
- (BOOL)commitPasswordImport {
  // Called only by completeAuthorization: after its single-use ticket check.
  if (![self canBrowse] || ![_passwordImport[@"phase"] isEqual:@"review"] ||
    !_approvedImportReviewID.length || ![_approvedImportReviewID isEqual:_passwordImport[@"reviewID"]]) return NO;
  if ([_passwordImport[@"libraryRevision"] unsignedIntegerValue] != _libraryRevision) {
    _passwordImport[@"phase"] = @"stale";
    self.notice = @"The library changed after review. Nothing from this attempt was imported. Refresh the review before confirming again."; return NO;
  }
  NSMutableArray* results = [NSMutableArray array]; NSUInteger imported = 0;
  NSMutableArray* staged = [_items mutableCopy];
  NSString* scenario = _passwordImport[@"scenario"];
  for (NSDictionary* row in _passwordImport[@"rows"]) {
    NSDictionary* candidate = row[@"candidate"];
    NSArray* matches = [self passwordImportMatches:candidate inRecords:staged];
    NSString* classification = [self passwordImportClassification:candidate matches:matches];
    NSString* status; NSString* message; NSString* itemID = @"";
    if ([classification isEqual:@"unsupported"]) { status = @"unsupported"; message = candidate[@"unsupported"]; }
    else if ([classification isEqual:@"duplicate"]) { status = @"duplicate"; message = @"Already present; no duplicate added and no metadata overwritten."; }
    else if ([_passwordImport[@"decisions"][candidate[@"id"]] isEqual:@"skip-incoming"]) { status = @"skipped"; message = @"Incoming variant skipped by your explicit choice. Existing accounts unchanged."; }
    else if ([scenario isEqual:@"failure"] || ([scenario isEqual:@"partial"] && imported >= 1)) {
      status = @"failed"; message = @"Synthetic write failure. This row was not imported; retry starts a new review.";
    } else {
      NSMutableDictionary* saved = [candidate mutableCopy];
      saved[@"id"] = [NSString stringWithFormat:@"synthetic-%lu",(unsigned long)_nextID++];
      [staged addObject:saved.copy]; imported++; itemID = saved[@"id"];
      status = [classification isEqual:@"conflict"] ? @"conflict-preserved" : @"imported";
      message = [classification isEqual:@"conflict"] ? @"Imported as a separate variant. Every existing value was preserved." : @"Added to the in-memory demo library.";
    }
    [results addObject:@{@"rowID":candidate[@"id"],@"candidate":[self passwordImportMetadata:candidate],@"status":status,@"message":message,@"itemID":itemID}];
  }
  // Deterministic in-memory publish, never a claim of a production transaction.
  if (imported) { _items = staged; _libraryRevision++; }
  _passwordImport[@"phase"] = @"results"; _passwordImport[@"results"] = results.copy;
  self.notice = [NSString stringWithFormat:@"Import attempt finished: %lu synthetic rows added. Inspect per-row results; unsupported and failed rows were not imported.",(unsigned long)imported];
  return YES;
}
- (void)dismissPasswordImport {
  BOOL hadResults = [_passwordImport[@"phase"] isEqual:@"results"];
  [self cancelTransient];
  self.notice = hadResults ? @"Results closed. Successful synthetic imports remain in memory; no provider was connected and no agent grant was created." : @"Import cancelled. No pending rows were imported; previous successful imports remain unchanged.";
}
- (void)simulatePasswordImportStaleReview {
  if ([_passwordImport[@"phase"] isEqual:@"review"] && [self canBrowse]) {
    _libraryRevision++;
    self.notice = @"Simulated library revision change. Confirmation will require a fresh review; no values were changed.";
  }
}
- (NSDictionary<NSString*,NSArray*>*)passwordConflictGroups {
  NSMutableDictionary* groups = [NSMutableDictionary dictionary];
  for (NSDictionary* item in _items) {
    if ([item[@"deleted"] boolValue]) continue;
    // JSON tuple avoids ambiguous string-concatenation identity boundaries.
    NSString* key = [[NSString alloc] initWithData:[NSJSONSerialization dataWithJSONObject:@[item[@"origin"],item[@"username"]] options:0 error:nil] encoding:NSUTF8StringEncoding];
    if (!groups[key]) groups[key] = [NSMutableArray array];
    [groups[key] addObject:item];
  }
  return groups;
}
- (NSString*)passwordConflictSignature:(NSArray<NSDictionary*>*)variants {
  NSMutableArray* parts = [NSMutableArray array];
  for (NSDictionary* variant in variants) [parts addObject:[NSString stringWithFormat:@"%@:%@",variant[@"id"],variant[@"version"]]];
  return [[parts sortedArrayUsingSelector:@selector(compare:)] componentsJoinedByString:@"|"];
}
- (BOOL)passwordVariantsConflict:(NSArray<NSDictionary*>*)variants {
  NSMutableSet* values = [NSMutableSet set];
  for (NSDictionary* variant in variants) [values addObject:RadiusPasswordFixtureValueKey(variant)];
  return values.count > 1;
}
- (NSSet<NSString*>*)unresolvedPasswordConflictIDs {
  if (![self canBrowse]) return NSSet.set;
  NSMutableSet* identifiers = [NSMutableSet set];
  for (NSArray* variants in [self passwordConflictGroups].allValues) {
    if (![self passwordVariantsConflict:variants] || [_acknowledgedPasswordConflicts containsObject:[self passwordConflictSignature:variants]]) continue;
    for (NSDictionary* variant in variants) [identifiers addObject:variant[@"id"]];
  }
  return identifiers;
}
- (NSArray<NSDictionary*>*)passwordConflictPresentation {
  NSDictionary* selected = self.selectedRecord;
  if (!selected || [selected[@"deleted"] boolValue]) return @[];
  NSArray* variants = [self passwordImportMatches:selected inRecords:_items];
  if (![self passwordVariantsConflict:variants]) return @[];
  NSMutableArray* metadata = [NSMutableArray array];
  for (NSDictionary* variant in variants) [metadata addObject:[self passwordImportMetadata:variant]];
  return metadata;
}
- (BOOL)acknowledgeSelectedPasswordConflict {
  NSDictionary* selected = self.selectedRecord;
  if (!selected || [selected[@"deleted"] boolValue]) return NO;
  NSArray* variants = [self passwordImportMatches:selected inRecords:_items];
  if (![self passwordVariantsConflict:variants]) return NO;
  [_acknowledgedPasswordConflicts addObject:[self passwordConflictSignature:variants]];
  self.category = @"all";
  self.notice = @"Both variants kept. No password was replaced or preferred. Future changes require a new conflict review."; return YES;
}
