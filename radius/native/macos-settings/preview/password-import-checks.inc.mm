// Uses the same assertion helpers as password-checks.inc.mm. Foundation model
// tests do not create NSApplication; UI checks never present their window.
static NSDictionary* PasswordImportResult(RadiusPasswordPreviewModel* model, NSString* rowID) {
  for (NSDictionary* row in model.passwordImportPresentation[@"results"]) if ([row[@"rowID"] isEqual:rowID]) return row;
  return nil;
}
static RadiusPasswordPreviewModel* PasswordImportTestModel(NSString* outcome) {
  RadiusPasswordPreviewModel* model = [[RadiusPasswordPreviewModel alloc] initWithScenario:@"unlocked"];
  PasswordCheck([model beginPasswordImport],@"begin import while authorized");
  PasswordCheck([model configurePasswordImportSource:@"demo-browser" scenario:outcome],@"choose supported synthetic source/outcome");
  return model;
}
static void PasswordCheckImportMetadata(id object) {
  if ([object isKindOfClass:NSDictionary.class]) {
    for (NSString* key in object) {
      PasswordCheck(![@[@"generation",@"fixtureValueID",@"password",@"secret",@"hash",@"fingerprint"] containsObject:key],@"import projection excludes fixture secret-comparison material");
      PasswordCheckImportMetadata(object[key]);
    }
  } else if ([object isKindOfClass:NSArray.class]) for (id value in object) PasswordCheckImportMetadata(value);
  else if ([object isKindOfClass:NSString.class]) PasswordCheck(![object containsString:@"SYNTHETIC-ONLY-"],@"import projection has no revealed synthetic password");
}
static int RunPasswordImportModelChecks(void) {
  passwordCheckCount = 0;
  RadiusPasswordPreviewModel* locked = [[RadiusPasswordPreviewModel alloc] initWithScenario:@"standard"];
  PasswordCheck(![locked beginPasswordImport] && !locked.passwordImportPresentation && ![locked preparePasswordImportReview] && ![locked commitPasswordImport],@"locked import fails closed");
  RadiusPasswordPreviewModel* m = PasswordImportTestModel(@"complete");
  NSArray* originals = m.records;
  PasswordCheck(!m.unresolvedPasswordConflictIDs.count,@"different usernames on same site are not conflicts");
  PasswordCheck(![m configurePasswordImportSource:@"real-browser" scenario:@"complete"],@"arbitrary real source cannot be requested");
  PasswordCheck(![m configurePasswordImportSource:@"demo-browser" scenario:@"unknown"],@"unknown scenario rejected");
  PasswordCheck([m preparePasswordImportReview] && [m.passwordImportPresentation[@"phase"] isEqual:@"review"],@"review staged");
  PasswordCheck([m.records isEqual:originals],@"review does not write");
  NSDictionary* presentation = m.passwordImportPresentation;
  PasswordCheck([presentation[@"counts"] isEqual:@{@"new":@1,@"duplicate":@1,@"conflict":@1,@"unsupported":@2}],@"new duplicate conflict unsupported distinguished");
  PasswordCheck([presentation[@"rows"][2][@"decision"] isEqual:@"keep-both"],@"keep both is default");
  PasswordCheck([presentation[@"capabilities"] isEqual:@{@"realImport":@NO,@"providerConnection":@NO,@"agentGrant":@NO,@"replaceExisting":@NO}],@"no import implies connection or agent grant");
  PasswordCheckImportMetadata(presentation);
  PasswordCheck(![m commitPasswordImport] && [m.records isEqual:originals],@"direct commit cannot bypass authorization");
  PasswordCheck(![m setPasswordImportDecision:@"newest-wins" forRow:@"incoming-different"],@"newest-wins unsupported");
  PasswordCheck(![m setPasswordImportDecision:@"skip-incoming" forRow:@"incoming-new"],@"only known conflict rows accept conflict choices");
  NSUInteger ticket = [m beginAuthorization:@"import"];
  PasswordCheck(ticket && ![m setPasswordImportDecision:@"skip-incoming" forRow:@"incoming-different"],@"decisions frozen during authorization");
  PasswordCheck(![m completeAuthorization:ticket outcome:@"refuse"] && [m.records isEqual:originals],@"refusal writes nothing");
  PasswordCheck(PasswordApprove(m,@"import"),@"approved fixture import completes");
  PasswordCheck(m.records.count == originals.count+2,@"only new and differing variant added");
  PasswordCheck([[m.records subarrayWithRange:NSMakeRange(0,originals.count)] isEqual:originals],@"all existing records and values preserved exactly");
  PasswordCheck([PasswordImportResult(m,@"incoming-new")[@"status"] isEqual:@"imported"] && [PasswordImportResult(m,@"incoming-same")[@"status"] isEqual:@"duplicate"] && [PasswordImportResult(m,@"incoming-different")[@"status"] isEqual:@"conflict-preserved"],@"per-row outcomes truthful");
  PasswordCheck(m.unresolvedPasswordConflictIDs.count == 2,@"same-account value variants require conflict review");
  PasswordCheck(![m completeAuthorization:ticket outcome:@"approve"] && ![m commitPasswordImport],@"authorization and commit cannot replay");
  PasswordCheckImportMetadata(m.passwordImportPresentation);
  [m dismissPasswordImport];
  m.category = @"conflicts";
  PasswordCheck(m.visibleRecords.count == 2 && [m selectRecord:@"synthetic-1"],@"conflict filter selects both account variants");
  NSArray* variants = m.passwordConflictPresentation;
  PasswordCheck(variants.count == 2 && [variants[0][@"username"] isEqual:variants[1][@"username"]],@"metadata-only conflict comparison has same account");
  PasswordCheck([m acknowledgeSelectedPasswordConflict] && !m.unresolvedPasswordConflictIDs.count && m.records.count == 22,@"keep both review preserves records and resolves attention state");
  [m simulateConcurrentChange]; PasswordCheck(m.unresolvedPasswordConflictIDs.count == 2,@"later change invalidates acknowledgement");
  PasswordCheck([m beginPasswordImport] && [m preparePasswordImportReview],@"reimport stages new review");
  PasswordCheck([m.passwordImportPresentation[@"counts"] isEqual:@{@"new":@0,@"duplicate":@3,@"conflict":@0,@"unsupported":@2}],@"reimport compares actual values and is duplicate-safe");
  PasswordCheck(PasswordApprove(m,@"import") && m.records.count == 22,@"repeat import idempotent");

  m = PasswordImportTestModel(@"complete"); [m preparePasswordImportReview];
  PasswordCheck([m setPasswordImportDecision:@"skip-incoming" forRow:@"incoming-different"],@"explicit skip choice accepted");
  PasswordCheck(PasswordApprove(m,@"import") && m.records.count == 21 && !m.unresolvedPasswordConflictIDs.count,@"skip incoming leaves saved account alone");
  PasswordCheck([PasswordImportResult(m,@"incoming-different")[@"status"] isEqual:@"skipped"],@"explicit skip not reported as success");

  m = PasswordImportTestModel(@"partial"); [m preparePasswordImportReview];
  PasswordCheck(PasswordApprove(m,@"import") && m.records.count == 21,@"partial import adds only committed rows");
  PasswordCheck([PasswordImportResult(m,@"incoming-different")[@"status"] isEqual:@"failed"],@"partial failure exposed per row");
  PasswordCheck([m preparePasswordImportReview] && [m.passwordImportPresentation[@"counts"][@"duplicate"] integerValue] == 2,@"retry re-reviews against partial success");
  PasswordCheck(PasswordApprove(m,@"import") && m.records.count == 22,@"retry imports missing variant without duplicate");
  [m dismissPasswordImport]; PasswordCheck([m.notice containsString:@"remain in memory"] && m.records.count == 22,@"closing results does not falsely imply rollback");

  m = PasswordImportTestModel(@"failure"); originals = m.records; [m preparePasswordImportReview];
  PasswordCheck(PasswordApprove(m,@"import") && [m.records isEqual:originals],@"full synthetic failure leaves library unchanged");
  PasswordCheck([PasswordImportResult(m,@"incoming-new")[@"status"] isEqual:@"failed"] && [PasswordImportResult(m,@"incoming-different")[@"status"] isEqual:@"failed"],@"full failure is not fake success");
  [m preparePasswordImportReview]; PasswordCheck(PasswordApprove(m,@"import") && m.records.count == 22,@"full failure recoverable with fresh review");

  m = PasswordImportTestModel(@"source-unavailable");
  PasswordCheck(![m preparePasswordImportReview] && [m.passwordImportPresentation[@"phase"] isEqual:@"unavailable"] && m.records.count == 20,@"unavailable source has no effects");
  PasswordCheck([m preparePasswordImportReview],@"retry source access recovers to review");
  [m dismissPasswordImport]; PasswordCheck(!m.passwordImportPresentation && m.records.count == 20,@"cancel review discards all pending rows");

  m = PasswordImportTestModel(@"complete"); [m preparePasswordImportReview];
  ticket = [m beginAuthorization:@"import"]; [m simulatePasswordImportStaleReview];
  PasswordCheck(![m completeAuthorization:ticket outcome:@"approve"] && [m.passwordImportPresentation[@"phase"] isEqual:@"stale"] && m.records.count == 20,@"stale review cannot commit");
  PasswordCheck([m preparePasswordImportReview] && PasswordApprove(m,@"import") && m.records.count == 22,@"stale review refreshed and approved");
  for (NSString* interruption in @[@"lock",@"provider",@"cancel"]) {
    m = PasswordImportTestModel(@"complete"); [m preparePasswordImportReview]; ticket = [m beginAuthorization:@"import"];
    if ([interruption isEqual:@"lock"]) [m lock]; else if ([interruption isEqual:@"provider"]) [m setProviderUnavailable:YES]; else [m dismissPasswordImport];
    PasswordCheck(![m completeAuthorization:ticket outcome:@"approve"] && !m.passwordImportPresentation && m.records.count == 20,@"late import completion invalidated by lifecycle interruption");
  }
  m = [[RadiusPasswordPreviewModel alloc] initWithScenario:@"empty"]; PasswordApprove(m,@"unlock");
  [m beginPasswordImport]; [m preparePasswordImportReview];
  PasswordCheck([m.passwordImportPresentation[@"counts"][@"conflict"] integerValue] == 1,@"within-batch conflict detected in empty library");
  PasswordCheck(PasswordApprove(m,@"import") && m.records.count == 3 && m.unresolvedPasswordConflictIDs.count == 2,@"empty library preserves within-batch variants");
  fprintf(stdout,"PASS password import model: %lu assertions, metadata-only review/results and lossless conflict flows\n",(unsigned long)passwordCheckCount);
  return 0;
}

static void PasswordImportClick(RadiusPasswordPreviewController* controller, NSString* identifier) {
  NSControl* control = (NSControl*)PasswordViewWithID(controller.paneContainer,identifier);
  PasswordCheck(control != nil,@"import flow exposes its native action");
  [controller passwordAction:control];
}
static int RunPasswordImportHarnessChecks(RadiusPasswordPreviewController* c) {
  passwordCheckCount = 0;
  NSSize previousSize = c.window.contentView.bounds.size; NSString* previousPane = c.selectedPaneId;
  for (NSNumber* width in @[@760,@1120]) {
    [c.window setContentSize:NSMakeSize(width.doubleValue,620)];
    [c resetPasswordScenario:@"unlocked"]; [c selectPane:@"password-manager" emitAction:NO]; [c rebuildPaneContent];
    PasswordImportClick(c,@"import-start");
    PasswordCheck([c.passwordModel.passwordImportPresentation[@"phase"] isEqual:@"source"] && !c.passwordTable,@"import stays inside manager with bounded native detail");
    PasswordCheckBounds(c.paneContainer); PasswordCheckBounds(c.passwordDetailScroll.documentView);
    NSPopUpButton* source = (NSPopUpButton*)PasswordViewWithID(c.paneContainer,@"import-source");
    [source selectItemAtIndex:1]; [NSApp sendAction:source.action to:source.target from:source];
    PasswordCheck([c.passwordModel.passwordImportPresentation[@"sourceID"] isEqual:@"demo-csv"],@"source picker routes only synthetic source id");
    PasswordImportClick(c,@"import-review");
    PasswordCheckBounds(c.passwordDetailScroll.documentView);
    NSPopUpButton* decision = (NSPopUpButton*)PasswordViewWithID(c.paneContainer,@"import-decision-incoming-different");
    PasswordCheck(decision && decision.numberOfItems == 2,@"conflict choice is explicit native popup");
    [decision selectItemAtIndex:1]; [NSApp sendAction:decision.action to:decision.target from:decision];
    PasswordCheck([c.passwordModel.passwordImportPresentation[@"rows"][2][@"decision"] isEqual:@"skip-incoming"],@"native conflict decision reaches model");
    [decision selectItemAtIndex:0]; [NSApp sendAction:decision.action to:decision.target from:decision];
    PasswordImportClick(c,@"import-confirm");
    PasswordCheck([c.passwordModel.authorization[@"operation"] isEqual:@"import"] && c.passwordModel.records.count == 20,@"confirmation first requests operation-specific simulation");
    PasswordImportClick(c,@"approve");
    PasswordDrainMainQueue();
    PasswordCheck([c.passwordModel.passwordImportPresentation[@"phase"] isEqual:@"results"] && c.passwordModel.records.count == 22,@"async approval publishes truthful fixture results");
    PasswordCheckBounds(c.passwordDetailScroll.documentView);
    PasswordImportClick(c,@"import-conflicts");
    PasswordCheck([c.passwordModel.category isEqual:@"conflicts"] && c.passwordTable.numberOfRows == 2,@"results link reaches conditional Conflicts filter");
    PasswordSendArrow(c.passwordTable,YES);
    PasswordImportClick(c,@"import-keep-both");
    PasswordCheck(!c.passwordModel.unresolvedPasswordConflictIDs.count && c.passwordModel.records.count == 22,@"native Keep Both preserves both and clears conflict attention");
    PasswordImportClick(c,@"import-start"); PasswordImportClick(c,@"import-review"); PasswordImportClick(c,@"import-confirm");
    PasswordImportClick(c,@"approve");
    [c selectPane:@"general" emitAction:NO];
    PasswordDrainMainQueue();
    PasswordCheck(c.passwordModel.locked && !c.passwordModel.passwordImportPresentation && c.passwordModel.records.count == 22,@"owner departure invalidates queued import and hides metadata");
    PasswordCheck(!c.window.visible,@"import harness never presents a window");
  }
  [c resetPasswordScenario:@"standard"]; [c.window setContentSize:previousSize]; [c selectPane:previousPane emitAction:NO];
  fprintf(stdout,"PASS password import harness: %lu checks, source/review/conflict/results and lifecycle in compact/wide\n",(unsigned long)passwordCheckCount);
  return 0;
}
