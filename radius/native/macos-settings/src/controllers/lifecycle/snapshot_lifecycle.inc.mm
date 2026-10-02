#pragma mark - Snapshot Lifecycle

- (void)applyAppearanceFromSnapshot {
  NSString* appearance = NativeString(
    DictionaryValue(self.snapshot, @"resolvedAppearance"),
    NativeString(DictionaryValue(self.snapshot, @"appearance"), @"light"));
  if ([appearance isEqualToString:@"dark"]) {
    self.window.appearance = [NSAppearance appearanceNamed:NSAppearanceNameDarkAqua];
  } else {
    self.window.appearance = [NSAppearance appearanceNamed:NSAppearanceNameAqua];
  }
}

- (BOOL)updateAppearanceWithJson:(NSString*)appearanceJson {
  @try {
    NSDictionary* appearance = ParseSnapshotJson(appearanceJson);
    if (!appearance) return NO;
    NSString* preference = NativeString(DictionaryValue(appearance, @"preference"), @"system");
    NSString* resolvedTheme = NativeString(DictionaryValue(appearance, @"resolvedTheme"), @"light");

    NSMutableDictionary* nextSnapshot = [self.snapshot mutableCopy];
    if (!nextSnapshot) return NO;
    nextSnapshot[@"appearance"] = preference;
    nextSnapshot[@"resolvedAppearance"] = resolvedTheme;

    NSMutableDictionary* panes = [NativeDictionary(DictionaryValue(nextSnapshot, @"panes")) mutableCopy];
    NSMutableDictionary* accountPane = [NativeDictionary(DictionaryValue(panes, @"account")) mutableCopy];
    NSArray* rows = NativeArray(DictionaryValue(accountPane, @"rows"));
    if (panes && accountPane && rows) {
      NSMutableArray* nextRows = [NSMutableArray arrayWithCapacity:rows.count];
      for (NSDictionary* row in rows) {
        if (![NativeString(DictionaryValue(row, @"id"), @"") isEqualToString:@"theme-preference"]) {
          [nextRows addObject:row];
          continue;
        }
        NSMutableDictionary* nextRow = [row mutableCopy];
        nextRow[@"value"] = [preference isEqualToString:@"dark"]
          ? @"Dark"
          : [preference isEqualToString:@"light"] ? @"Light" : @"System";
        NSArray* menuOptions = NativeArray(DictionaryValue(row, @"menuOptions"));
        if (menuOptions) {
          NSMutableArray* nextOptions = [NSMutableArray arrayWithCapacity:menuOptions.count];
          for (NSDictionary* option in menuOptions) {
            NSMutableDictionary* nextOption = [option mutableCopy];
            NSString* optionId = NativeString(DictionaryValue(option, @"id"), @"");
            nextOption[@"selected"] = @([optionId isEqualToString:preference]);
            [nextOptions addObject:nextOption];
          }
          nextRow[@"menuOptions"] = nextOptions;
        }
        [nextRows addObject:nextRow];
      }
      accountPane[@"rows"] = nextRows;
      panes[@"account"] = accountPane;
      nextSnapshot[@"panes"] = panes;
    }

    self.snapshot = nextSnapshot;
    [self applyAppearanceFromSnapshot];
    [self selectAppearancePopupPreference:preference];
    [self refreshAccountAppearanceSurfaces];
    return YES;
  } @catch (NSException* exception) {
    NSLog(@"[macos-settings] updateAppearanceWithJson exception: %@ %@", exception.name, exception.reason);
    return NO;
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
  if ([DictionaryValue(DictionaryValue(snapshot, @"metadata"), @"createProfile") boolValue]) {
    [self showCreateProfileSheet:nil];
  }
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
