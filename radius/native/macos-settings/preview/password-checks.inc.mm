// Deterministic checks. Harness mode constructs the existing Settings window
// but NEVER orders it onscreen, activates the application, or creates a display.
static NSUInteger passwordCheckCount;
static void PasswordCheck(BOOL pass, NSString* explanation) {
  passwordCheckCount++;
  if (!pass) { fprintf(stderr,"FAIL password preview: %s\n",explanation.UTF8String); exit(1); }
}
static BOOL PasswordApprove(RadiusPasswordPreviewModel* model, NSString* operation) {
  return [model completeAuthorization:[model beginAuthorization:operation] outcome:@"approve"];
}
static int RunPasswordPreviewModelChecks(void) {
  passwordCheckCount = 0;
  RadiusPasswordPreviewModel* m = [[RadiusPasswordPreviewModel alloc] initWithScenario:@"standard"];
  PasswordCheck(m.locked && m.visibleRecords.count == 0 && !m.selectedRecord,@"locked metadata is hidden");
  PasswordCheck(![m beginAuthorization:@"edit"] && ![m saveDraft] && ![m deleteSelected],@"locked writes fail closed");
  NSUInteger ticket = [m beginAuthorization:@"unlock"];
  PasswordCheck(![m completeAuthorization:ticket outcome:@"cancel"] && m.locked,@"cancelled unlock stays locked");
  ticket = [m beginAuthorization:@"unlock"];
  PasswordCheck(![m completeAuthorization:ticket outcome:@"refuse"] && m.locked,@"refused unlock stays locked");
  PasswordCheck(PasswordApprove(m,@"unlock") && !m.selectedRecord && m.visibleRecords.count == 19,@"unlock never auto-selects private metadata");
  PasswordCheck(![m completeAuthorization:ticket outcome:@"approve"],@"old ticket cannot be replayed");
  m.query = @"studio.example.test";
  PasswordCheck(m.visibleRecords.count == 2,@"same-site accounts remain separate");
  m.query = @"EQUIPE"; PasswordCheck(m.visibleRecords.count == 1,@"Unicode/diacritic-insensitive search");
  m.query = @"not-a-match"; PasswordCheck(!m.visibleRecords.count,@"no search results");
  m.query = @""; m.category = @"favorites"; PasswordCheck(m.visibleRecords.count == 2,@"favorites filter");
  m.category = @"all"; PasswordCheck([m selectRecord:@"synthetic-1"],@"select fixture by stable identity");
  PasswordCheck(PasswordApprove(m,@"edit") && m.draft != nil,@"edit requires simulated authorization");
  m.draft[@"name"] = @"   "; PasswordCheck(![m saveDraft] && m.draft != nil,@"empty name rejected without losing draft");
  m.draft[@"name"] = @"Synthetic renamed account";
  m.draft[@"username"] = @"real@somewhere.com"; PasswordCheck(![m saveDraft],@"non-synthetic username rejected");
  m.draft[@"username"] = @"demo@example.test";
  for (NSString* origin in @[@"https://example.com",@"http://example.test",@"https://example.test.evil.com",@"https://user:pass@example.test",@"https://example.test/path",@"https://example.test?token=demo",@"https://example.test#demo",@"https://example.test:443",@"https://-bad.example.test",@"file:///tmp/example.test"]) {
    m.draft[@"origin"] = origin; PasswordCheck(![m saveDraft],@"only strict synthetic HTTPS origins accepted");
  }
  m.draft[@"origin"] = @"https://updated.example.test/";
  [m generateSyntheticPassword]; PasswordCheck([m.draft[@"generation"] integerValue] == 2,@"generator emits deterministic fixture revisions");
  PasswordCheck([m saveDraft] && !m.draft && [m.selectedRecord[@"origin"] isEqual:@"https://updated.example.test"],@"valid draft saved and origin canonicalized");
  PasswordCheck([m.records[1][@"version"] integerValue] == 1,@"same-site sibling not overwritten");
  PasswordCheck(PasswordApprove(m,@"edit"),@"reenter editor");
  [m simulateConcurrentChange]; PasswordCheck(![m saveDraft] && m.draft != nil,@"stale draft rejected");
  [m cancelTransient]; PasswordCheck(!m.draft,@"cancel destroys draft");
  ticket = [m beginAuthorization:@"reveal"]; [m simulateConcurrentChange];
  PasswordCheck(![m completeAuthorization:ticket outcome:@"approve"] && !m.revealedID,@"concurrent authorization fails closed");
  PasswordCheck(PasswordApprove(m,@"reveal") && m.revealedID.length,@"reveal simulation");
  [m lock]; PasswordCheck(!m.selectedRecord && !m.revealedID && !m.draft && !m.visibleRecords.count,@"lock removes metadata, reveal, and draft");
  ticket = [m beginAuthorization:@"unlock"]; [m lock];
  PasswordCheck(![m completeAuthorization:ticket outcome:@"approve"] && m.locked,@"late unlock cannot undo lock");
  PasswordApprove(m,@"unlock"); [m selectRecord:@"synthetic-1"];
  NSUInteger count = m.records.count;
  PasswordCheck([m deleteSelected] && !m.selectedRecord && m.records.count == count,@"soft delete preserves record");
  m.category = @"deleted"; PasswordCheck(m.visibleRecords.count == 2,@"deleted records discoverable");
  [m selectRecord:@"synthetic-1"];
  PasswordCheck(![m beginAuthorization:@"edit"] && ![m beginAuthorization:@"reveal"],@"deleted secrets cannot be edited or revealed");
  PasswordCheck([m restoreSelected] && [m.selectedRecord[@"id"] isEqual:@"synthetic-1"] && m.records.count == count,@"restore preserves identity and siblings");
  PasswordCheck(PasswordApprove(m,@"new") && [m.draft[@"version"] integerValue] == 0,@"new synthetic draft");
  PasswordCheck([m saveDraft] && m.records.count == count+1,@"new record added once");
  PasswordCheck(![m saveDraft] && m.records.count == count+1,@"save cannot replay");
  ticket = [m beginAuthorization:@"edit"]; [m setProviderUnavailable:YES];
  PasswordCheck(![m completeAuthorization:ticket outcome:@"approve"] && !m.visibleRecords.count,@"provider loss invalidates inflight work");
  [m setProviderUnavailable:NO]; PasswordCheck(m.locked,@"provider retry still requires unlock");
  NSString* state = [[NSString alloc] initWithData:[NSJSONSerialization dataWithJSONObject:m.redactedState options:0 error:nil] encoding:NSUTF8StringEncoding];
  PasswordCheck(![state containsString:@"example.test"] && ![state containsString:@"SYNTHETIC-ONLY"],@"diagnostics contain no values");
  for (NSString* scenario in @[@"empty",@"one",@"10k",@"auth-refused",@"unavailable"]) {
    RadiusPasswordPreviewModel* fixture = [[RadiusPasswordPreviewModel alloc] initWithScenario:scenario];
    BOOL approved = PasswordApprove(fixture,@"unlock");
    if ([scenario isEqual:@"auth-refused"] || [scenario isEqual:@"unavailable"]) PasswordCheck(!approved && !fixture.visibleRecords.count,@"unavailable/refused fixtures stay closed");
    else {
      NSUInteger expected = [scenario isEqual:@"empty"] ? 0 : [scenario isEqual:@"one"] ? 1 : 9999;
      PasswordCheck(approved && fixture.visibleRecords.count == expected,@"fixture cardinality");
      if ([scenario isEqual:@"10k"]) { fixture.query = @"demo10000@example.test"; PasswordCheck(fixture.visibleRecords.count == 1,@"large-list exact account search"); }
    }
  }
  fprintf(stdout,"PASS password model: %lu deterministic checks (no UI)\n",(unsigned long)passwordCheckCount);
  return 0;
}
static NSView* PasswordViewWithID(NSView* root, NSString* identifier) {
  if ([root.identifier isEqual:identifier]) return root;
  for (NSView* child in root.subviews) { NSView* found = PasswordViewWithID(child,identifier); if (found) return found; }
  return nil;
}
static void PasswordCheckBounds(NSView* root) {
  for (NSView* child in root.subviews) {
    if ([child isKindOfClass:NSControl.class] && ![child isKindOfClass:NSTableView.class])
      PasswordCheck(NSMinX(child.frame) >= -1 && NSMaxX(child.frame) <= root.bounds.size.width+1,@"native control fits horizontal bounds");
    if (![child isKindOfClass:NSScrollView.class]) PasswordCheckBounds(child);
  }
}
static void PasswordSendArrow(NSTableView* table, BOOL down) {
  unichar arrow = down ? NSDownArrowFunctionKey : NSUpArrowFunctionKey;
  NSString* characters = [NSString stringWithCharacters:&arrow length:1];
  NSEvent* event = [NSEvent keyEventWithType:NSEventTypeKeyDown location:NSZeroPoint
    modifierFlags:NSEventModifierFlagFunction timestamp:0 windowNumber:table.window.windowNumber
    context:nil characters:characters charactersIgnoringModifiers:characters isARepeat:NO
    keyCode:down ? 125 : 126];
  // Deliver only to this unshown table; never post an OS/global keyboard event.
  [table keyDown:event];
}
static void PasswordDrainMainQueue(void) {
  // Drain through a queued sentinel, not a timing assumption about a 10 ms
  // run-loop turn. This keeps async tests deterministic under full-suite load.
  __block BOOL drained = NO;
  dispatch_async(dispatch_get_main_queue(), ^{ drained = YES; });
  CFAbsoluteTime deadline = CFAbsoluteTimeGetCurrent() + 1.0;
  while (!drained && CFAbsoluteTimeGetCurrent() < deadline)
    CFRunLoopRunInMode(kCFRunLoopDefaultMode,0.01,false);
  if (!drained) { fprintf(stderr,"FAIL password preview: main queue did not drain\n"); exit(1); }
}
static int RunPasswordPreviewHarnessChecks(RadiusPasswordPreviewController* c) {
  passwordCheckCount = 0;
  NSString* previousPane = c.selectedPaneId;
  NSSize previousSize = c.window.contentView.bounds.size;
  [c resetPasswordScenario:@"standard"];
  [c selectPane:@"passwords" emitAction:NO];
  PasswordCheck(PasswordViewWithID(c.paneContainer,@"open") != nil,@"manager entry lives in existing Settings");
  [c openPasswordManager:nil];
  PasswordCheck([c.settingsSidebar.selectedPaneId isEqual:@"passwords"] && !c.passwordTable,@"locked manager keeps Passwords sidebar ownership");
  PasswordCheck(PasswordViewWithID(c.paneContainer,@"unlock") != nil,@"explicit simulated unlock action");
  PasswordCheck(!c.window.visible,@"harness never presents a window");
  for (NSNumber* width in @[@760,@1120]) {
    [c.window setContentSize:NSMakeSize(width.doubleValue,620)];
    [c resetPasswordScenario:@"unlocked"]; [c selectPane:@"password-manager" emitAction:NO]; [c rebuildPaneContent];
    PasswordCheck(c.passwordTable.numberOfRows == 19 && c.passwordTable.selectedRow == -1,@"table populated but never auto-selected");
    PasswordCheck([c tableView:c.passwordTable shouldSelectRow:0],@"native selection delegate permits password rows, not just chat-provider rows");
    PasswordCheck(![c tableView:c.passwordTable shouldSelectRow:-1] && ![c tableView:c.passwordTable shouldSelectRow:19],@"selection delegate rejects invalid rows");
    PasswordCheck([c tableView:c.passwordTable heightOfRow:0] == c.passwordTable.rowHeight,@"password row height is not inherited from chat");
    PasswordCheck([c.window makeFirstResponder:c.passwordTable],@"password table accepts keyboard focus without activating window");
    PasswordSendArrow(c.passwordTable,YES);
    PasswordCheck(PasswordViewWithID(c.paneContainer,@"edit") != nil,@"row selection reaches detail");
    PasswordCheck([c.passwordModel.selectedID isEqual:@"synthetic-1"],@"native Down selects first synthetic account");
    if (width.integerValue == 760) {
      PasswordCheck([c.selectedPaneId isEqual:@"password-detail"],@"compact detail uses Settings history");
      [c settingsGoBack:nil];
      PasswordCheck(c.passwordTable.selectedRow == 0,@"Back restores row selection");
      [c passwordOpenSelected:nil];
    } else {
      PasswordCheck(c.passwordTable && c.passwordDetailScroll,@"wide list and detail coexist");
      PasswordSendArrow(c.passwordTable,YES);
      PasswordCheck(c.passwordTable.selectedRow == 1 && [c.passwordModel.selectedID isEqual:@"synthetic-2"],@"native Down advances wide list and detail");
      PasswordSendArrow(c.passwordTable,NO);
      PasswordCheck(c.passwordTable.selectedRow == 0 && [c.passwordModel.selectedID isEqual:@"synthetic-1"],@"native Up restores prior account");
    }
    PasswordCheckBounds(c.paneContainer); PasswordCheckBounds(c.passwordDetailScroll.documentView);
    PasswordApprove(c.passwordModel,@"edit"); [c rebuildPaneContent];
    NSTextField* input = (NSTextField*)PasswordViewWithID(c.paneContainer,@"name");
    PasswordCheck(input.editable && [c windowWillReturnFieldEditor:c.window toObject:input] == c.passwordFieldEditor,@"native editable input uses restricted field editor");
    NSPasteboard* inertSentinel = (NSPasteboard*)[[NSObject alloc] init];
    PasswordCheck(![c.passwordFieldEditor readSelectionFromPasteboard:inertSentinel] && ![c.passwordFieldEditor writeSelectionToPasteboard:inertSentinel types:@[]],@"clipboard transport disabled without accessing pasteboard");
    PasswordCheckBounds(c.passwordDetailScroll.documentView);
    [c selectPane:@"general" emitAction:NO];
    PasswordCheck(c.passwordModel.locked && !c.passwordModel.draft,@"leaving manager discards draft and locks");
  }
  [c selectPane:@"password-manager" emitAction:NO];
  [c.passwordModel beginAuthorization:@"unlock"]; [c rebuildPaneContent];
  NSControl* approve = (NSControl*)PasswordViewWithID(c.paneContainer,@"approve");
  [c passwordAction:approve]; [c.passwordModel lock];
  PasswordDrainMainQueue();
  PasswordCheck(c.passwordModel.locked && !c.passwordModel.authorization,@"queued UI auth cannot reopen a locked library");
  [c resetPasswordScenario:@"standard"];
  [c.window setContentSize:previousSize]; [c selectPane:previousPane emitAction:NO];
  PasswordCheck(!c.window.visible,@"all checks remain non-presenting");
  fprintf(stdout,"PASS password harness: %lu checks, compact/wide bounds and native route lifecycle\n",(unsigned long)passwordCheckCount);
  return 0;
}
