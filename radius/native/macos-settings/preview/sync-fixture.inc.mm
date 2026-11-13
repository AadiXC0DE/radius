// Preview-only state transitions. No accounts, keys, files, or network access.
static void ApplySyncFixtureAction(NSMutableDictionary* snapshot, NSDictionary* action) {
  NSMutableDictionary* pane = snapshot[@"panes"][@"sync"];
  NSMutableDictionary* state = pane[@"sync"];
  if (!pane) return;
  NSString* operation = action[@"operation"];
  if ([action[@"type"] isEqual:@"connect-workos-auth"]) state[@"signedIn"] = @YES;
  if ([operation isEqual:@"create"] || [operation isEqual:@"join"] || [operation isEqual:@"resume"]) {
    state[@"configured"] = @YES; state[@"enabled"] = @YES; state[@"revoked"] = @NO; state[@"error"] = nil;
  }
  if ([operation isEqual:@"pause"]) state[@"enabled"] = @NO;
  for (NSMutableDictionary* row in [pane[@"rows"] copy]) {
    NSMutableDictionary* payload = row[@"actionPayload"];
    if ([operation isEqual:@"category"] && [payload[@"category"] isEqual:action[@"category"]]) {
      row[@"checkboxValue"] = action[@"enabled"]; payload[@"enabled"] = @(![action[@"enabled"] boolValue]);
    }
    if (([operation isEqual:@"publish"] || [operation isEqual:@"unlink"]) && [payload[@"profileId"] isEqual:action[@"profileId"]]) {
      BOOL connected = [operation isEqual:@"publish"];
      row[@"value"] = connected ? @"Connected" : @"Local only";
      row[@"buttonLabel"] = connected ? @"Disconnect" : @"Sync This Profile…";
      payload[@"operation"] = connected ? @"unlink" : @"publish";
    }
    if ([operation isEqual:@"revoke"] && [payload[@"deviceId"] isEqual:action[@"deviceId"]]) {
      if ([action[@"deviceId"] isEqual:@"preview-mac"]) { state[@"enabled"] = @NO; state[@"revoked"] = @YES; }
      [pane[@"rows"] removeObject:row];
    }
    if ([row[@"id"] isEqual:@"sync-enabled"]) {
      row[@"buttonLabel"] = [state[@"enabled"] boolValue] ? @"Turn Off on This Device" : @"Turn On Sync";
      payload[@"operation"] = [state[@"revoked"] boolValue] ? @"join" : [state[@"enabled"] boolValue] ? @"pause" : @"resume";
    }
    if ([row[@"id"] isEqual:@"sync-now"]) row[@"buttonEnabled"] = state[@"enabled"];
  }
}
