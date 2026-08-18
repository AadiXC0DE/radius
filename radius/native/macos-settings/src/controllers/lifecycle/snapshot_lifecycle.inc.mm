#pragma mark - Snapshot Lifecycle

- (void)applyAppearanceFromSnapshot {
  NSString* appearance = NativeString(DictionaryValue(self.snapshot, @"appearance"), @"system");
  if ([appearance isEqualToString:@"dark"]) {
    self.window.appearance = [NSAppearance appearanceNamed:NSAppearanceNameDarkAqua];
  } else if ([appearance isEqualToString:@"light"]) {
    self.window.appearance = [NSAppearance appearanceNamed:NSAppearanceNameAqua];
  } else {
    self.window.appearance = nil;
  }
}

- (BOOL)showWithSnapshotJson:(NSString*)snapshotJson {
  NSDictionary* snapshot = ParseSnapshotJson(snapshotJson);
  if (!snapshot) return NO;

  self.snapshot = snapshot;
  self.selectedPaneId = NativeString(DictionaryValue(snapshot, @"selectedPaneId"), @"account");
  self.selectedProfileId = NativeString(DictionaryValue(DictionaryValue(snapshot, @"metadata"), @"profileId"), @"");
  self.profileSelectionCleared = NO;
  [self applyAppearanceFromSnapshot];
  [self rebuildToolbar];
  [self rebuildPaneContent];
  [self.window center];
  RadiusAgentApplyWindowPlacement(self.window);
  RadiusAgentActivateApp();
  [self showWindow:nil];
  [self.window makeKeyAndOrderFront:nil];
  return YES;
}

- (BOOL)updateWithSnapshotJson:(NSString*)snapshotJson {
  @try {
    NSDictionary* snapshot = ParseSnapshotJson(snapshotJson);
    if (!snapshot) return NO;

    self.snapshot = snapshot;
    NSString* nextPaneId = NativeString(DictionaryValue(snapshot, @"selectedPaneId"), @"account");
    self.selectedPaneId = SnapshotPane(snapshot, self.selectedPaneId ?: @"") ? (self.selectedPaneId ?: nextPaneId) : nextPaneId;
    if (!self.profileSelectionCleared) {
      self.selectedProfileId = NativeString(DictionaryValue(DictionaryValue(snapshot, @"metadata"), @"profileId"), self.selectedProfileId ?: @"");
    }
    [self applyAppearanceFromSnapshot];
    [self rebuildToolbar];
    NSDictionary* pane = SnapshotPane(self.snapshot, self.selectedPaneId ?: @"account");
    if (![self applyChatPaneSnapshotIfPossible:pane]) {
      [self rebuildPaneContent];
    }
    return YES;
  } @catch (NSException* exception) {
    NSLog(@"[macos-settings] updateWithSnapshotJson exception: %@ %@", exception.name, exception.reason);
    return NO;
  }
}

- (BOOL)focus {
  if (!self.window) return NO;
  RadiusAgentActivateApp();
  [self.window makeKeyAndOrderFront:nil];
  return YES;
}

- (BOOL)closeWindowController {
  if (!self.window) return NO;
  [self.window close];
  return YES;
}
