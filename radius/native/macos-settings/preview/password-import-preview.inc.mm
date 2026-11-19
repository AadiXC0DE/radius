// Native UI for the fixture import metadata contract. No importer, file picker,
// provider connection, credentials, or agent authorization lives in this view.
@implementation RadiusPasswordPreviewController (PasswordImportPreview)
- (NSPopUpButton*)passwordImportPicker:(NSArray<NSArray<NSString*>*>*)options selected:(NSString*)selected identifier:(NSString*)identifier inView:(NSView*)body y:(CGFloat*)y width:(CGFloat)width {
  NSPopUpButton* popup = [[NSPopUpButton alloc] initWithFrame:NSMakeRect(12,*y,MIN(width,320),28) pullsDown:NO];
  for (NSArray* option in options) {
    [popup addItemWithTitle:option[0]]; popup.lastItem.representedObject = option[1];
    if ([option[1] isEqual:selected]) [popup selectItem:popup.lastItem];
  }
  popup.identifier = identifier; popup.target = self;
  popup.action = @selector(passwordImportSourceChanged:);
  popup.accessibilityLabel = [identifier isEqual:@"import-source"] ? @"Synthetic import source" : @"Synthetic import outcome";
  [body addSubview:popup]; *y += 38; return popup;
}
- (void)renderPasswordImportBody:(NSView*)body y:(CGFloat*)y width:(CGFloat)width {
  NSDictionary* view = self.passwordModel.passwordImportPresentation;
  NSString* phase = view[@"phase"];
  [self passwordLabel:[phase isEqual:@"source"] ? @"Bring in synthetic logins" : [phase isEqual:@"results"] ? @"Synthetic import results" : @"Review synthetic import" inView:body y:y width:width heading:YES];
  [self passwordLabel:[NSString stringWithFormat:@"Destination: %@\nAdapter: fixture only — production service not connected.",view[@"destination"]] inView:body y:y width:width heading:NO];
  if ([phase isEqual:@"source"]) {
    [self passwordLabel:@"Import source · one-time snapshot" inView:body y:y width:width heading:YES];
    [self passwordLabel:@"Choose generated demo data, not an actual browser or file. A successful import creates independent Radius library entries; it does not copy Profile cookies or follow later source changes." inView:body y:y width:width heading:NO];
    [self passwordImportPicker:@[@[@"Demo browser export",@"demo-browser"],@[@"Demo CSV file",@"demo-csv"]] selected:view[@"sourceID"] identifier:@"import-source" inView:body y:y width:width];
    [self passwordLabel:@"Simulated outcome" inView:body y:y width:width heading:NO];
    [self passwordImportPicker:@[@[@"Complete with unsupported rows",@"complete"],@[@"Partial write failure",@"partial"],@[@"Fail before any writes",@"failure"],@[@"Source access unavailable",@"source-unavailable"]] selected:view[@"scenario"] identifier:@"import-scenario" inView:body y:y width:width];
    [self passwordLabel:@"Provider connection · unsupported" inView:body y:y width:width heading:YES];
    [self passwordLabel:@"A connection would keep an external provider available for supported operations. No external-manager connection or synchronization is implemented here. An import-source label is provenance, not a connected status." inView:body y:y width:width heading:NO];
    [self passwordLabel:@"Agent grant · disabled" inView:body y:y width:width heading:YES];
    [self passwordLabel:@"An agent grant would authorize a separate, scoped actor/task/site operation. Importing or connecting a provider would not grant that permission. This prototype has no agent grants." inView:body y:y width:width heading:NO];
    [self passwordButtons:@[@[@"Review demo rows",@"import-review"],@[@"Cancel import",@"import-cancel"]] inView:body y:y width:width];
    return;
  }
  if ([phase isEqual:@"unavailable"] || [phase isEqual:@"stale"]) {
    [self passwordLabel:[phase isEqual:@"unavailable"] ? @"Source unavailable · nothing imported" : @"Review expired · nothing from this attempt imported" inView:body y:y width:width heading:YES];
    [self passwordLabel:[phase isEqual:@"unavailable"] ? @"No filesystem/browser permission was requested. Retry loads the same generated fixture with access restored." : @"The library changed after review. Refresh to compare against current entries; your earlier choices must be reviewed again." inView:body y:y width:width heading:NO];
    [self passwordButtons:@[@[[phase isEqual:@"unavailable"] ? @"Retry synthetic access" : @"Refresh review",@"import-review"],@[@"Cancel import",@"import-cancel"]] inView:body y:y width:width]; return;
  }
  if ([phase isEqual:@"results"]) {
    NSMutableDictionary* counts = [NSMutableDictionary dictionary];
    for (NSDictionary* result in view[@"results"]) counts[result[@"status"]] = @([counts[result[@"status"]] unsignedIntegerValue]+1);
    [self passwordLabel:[NSString stringWithFormat:@"Added: %lu · Different-value variants preserved: %lu\nAlready present: %lu · Explicitly skipped: %lu\nUnsupported: %lu · Failed: %lu",(unsigned long)[counts[@"imported"] unsignedIntegerValue],(unsigned long)[counts[@"conflict-preserved"] unsignedIntegerValue],(unsigned long)[counts[@"duplicate"] unsignedIntegerValue],(unsigned long)[counts[@"skipped"] unsignedIntegerValue],(unsigned long)[counts[@"unsupported"] unsignedIntegerValue],(unsigned long)[counts[@"failed"] unsignedIntegerValue]] inView:body y:y width:width heading:NO];
    [self passwordLabel:@"Only successful rows were added to memory. Existing accounts are unchanged. No source file was modified or deleted. Nothing is connected or synchronized, and no agent is authorized." inView:body y:y width:width heading:NO];
    NSMutableArray* actions = [NSMutableArray arrayWithObject:@[@"Done",@"import-done"]];
    if ([counts[@"failed"] unsignedIntegerValue]) [actions addObject:@[@"Review retry",@"import-review"]];
    if (self.passwordModel.unresolvedPasswordConflictIDs.count) [actions addObject:@[@"Review saved conflicts",@"import-conflicts"]];
    [self passwordButtons:actions inView:body y:y width:width];
    for (NSDictionary* result in view[@"results"]) {
      NSDictionary* item = result[@"candidate"];
      [self passwordLabel:[NSString stringWithFormat:@"%@ · %@",item[@"name"],result[@"status"]] inView:body y:y width:width heading:YES];
      [self passwordLabel:[NSString stringWithFormat:@"%@\n%@\n%@\n%@",item[@"origin"],item[@"username"],item[@"source"],result[@"message"]] inView:body y:y width:width heading:NO];
    }
    return;
  }
  NSDictionary* counts = view[@"counts"];
  [self passwordLabel:[NSString stringWithFormat:@"New: %@ · Already present: %@\nSame-account different values: %@ · Unsupported: %@",counts[@"new"],counts[@"duplicate"],counts[@"conflict"],counts[@"unsupported"]] inView:body y:y width:width heading:NO];
  [self passwordLabel:@"Review below, then confirm. Keep Both is the default for differing values. Skip Incoming rejects that incoming variant explicitly; it never deletes the saved account. No newest-wins or silent replacement is supported." inView:body y:y width:width heading:NO];
  [self passwordButtons:@[@[@"Confirm demo import…",@"import-confirm"],@[@"Cancel import",@"import-cancel"]] inView:body y:y width:width];
  [self passwordButtons:@[@[@"Simulate stale review",@"import-stale"]] inView:body y:y width:width];
  for (NSDictionary* row in view[@"rows"]) {
    NSDictionary* candidate = row[@"candidate"];
    [self passwordLabel:[NSString stringWithFormat:@"%@ · %@",candidate[@"name"],row[@"classification"]] inView:body y:y width:width heading:YES];
    [self passwordLabel:[NSString stringWithFormat:@"%@\n%@\nSource: %@\nModified: %@\nPassword: masked\n%@",candidate[@"origin"],candidate[@"username"],candidate[@"source"],candidate[@"modified"],row[@"reason"]] inView:body y:y width:width heading:NO];
    if ([row[@"classification"] isEqual:@"conflict"]) {
      for (NSDictionary* existing in row[@"existingCandidates"]) [self passwordLabel:[NSString stringWithFormat:@"Preserved candidate: %@\n%@\n%@\nSource: %@\nModified: %@\nPassword: masked",existing[@"name"],existing[@"origin"],existing[@"username"],existing[@"source"],existing[@"modified"]] inView:body y:y width:width heading:NO];
      NSPopUpButton* choice = [self passwordImportPicker:@[@[@"Keep Both (default)",@"keep-both"],@[@"Skip Incoming; keep saved",@"skip-incoming"]] selected:row[@"decision"] identifier:[@"import-decision-" stringByAppendingString:row[@"id"]] inView:body y:y width:width];
      choice.action = @selector(passwordImportDecisionChanged:); choice.accessibilityLabel = [NSString stringWithFormat:@"Conflict decision for %@",candidate[@"username"]];
    }
  }
}
- (void)passwordImportSourceChanged:(NSPopUpButton*)sender {
  NSDictionary* state = self.passwordModel.passwordImportPresentation;
  NSString* source = [sender.identifier isEqual:@"import-source"] ? sender.selectedItem.representedObject : state[@"sourceID"];
  NSString* scenario = [sender.identifier isEqual:@"import-scenario"] ? sender.selectedItem.representedObject : state[@"scenario"];
  [self.passwordModel configurePasswordImportSource:source scenario:scenario];
}
- (void)passwordImportDecisionChanged:(NSPopUpButton*)sender {
  NSString* rowID = [sender.identifier substringFromIndex:@"import-decision-".length];
  [self.passwordModel setPasswordImportDecision:sender.selectedItem.representedObject forRow:rowID];
}
- (BOOL)handlePasswordImportAction:(NSString*)action {
  if (![action hasPrefix:@"import-"]) return NO;
  if ([action isEqual:@"import-start"]) {
    // Use the existing manager destination; transient import stages stay out of
    // persisted Settings history and are discarded by Back/owner departure.
    if (![self.selectedPaneId isEqual:@"password-manager"]) [self openPasswordManager:nil];
    [self.passwordModel beginPasswordImport]; self.passwordFocusIdentifier = @"import-start";
  } else if ([action isEqual:@"import-review"]) [self.passwordModel preparePasswordImportReview];
  else if ([action isEqual:@"import-confirm"]) [self.passwordModel beginAuthorization:@"import"];
  else if ([action isEqual:@"import-stale"]) [self.passwordModel simulatePasswordImportStaleReview];
  else if ([action isEqual:@"import-done"] || [action isEqual:@"import-cancel"]) [self.passwordModel dismissPasswordImport];
  else if ([action isEqual:@"import-conflicts"]) {
    [self.passwordModel dismissPasswordImport]; self.passwordModel.category = @"conflicts"; self.passwordModel.query = @"";
    self.passwordModel.selectedID = nil;
  } else if ([action isEqual:@"import-keep-both"]) [self.passwordModel acknowledgeSelectedPasswordConflict];
  [self rebuildPaneContent]; [self restorePasswordFocus]; return YES;
}
@end
