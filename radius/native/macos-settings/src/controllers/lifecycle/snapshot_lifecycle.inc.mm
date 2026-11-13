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
    for (NSString* paneId in panes.allKeys) {
      NSMutableDictionary* settingsPane = [NativeDictionary(DictionaryValue(panes, paneId)) mutableCopy];
      NSArray* rows = NativeArray(DictionaryValue(settingsPane, @"rows"));
      if (panes && settingsPane && rows) {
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
          NSString* optionsKey = row[@"segmentOptions"] ? @"segmentOptions" : @"menuOptions";
          NSArray* menuOptions = NativeArray(DictionaryValue(row, optionsKey));
          if (menuOptions) {
            NSMutableArray* nextOptions = [NSMutableArray arrayWithCapacity:menuOptions.count];
            for (NSDictionary* option in menuOptions) {
              NSMutableDictionary* nextOption = [option mutableCopy];
              NSString* optionId = NativeString(DictionaryValue(option, @"id"), @"");
              nextOption[@"selected"] = @([optionId isEqualToString:preference]);
              [nextOptions addObject:nextOption];
            }
            nextRow[optionsKey] = nextOptions;
          }
          [nextRows addObject:nextRow];
        }
        settingsPane[@"rows"] = nextRows;
        panes[paneId] = settingsPane;
        nextSnapshot[@"panes"] = panes;
      }
    }

    self.snapshot = nextSnapshot;
    [self applyAppearanceFromSnapshot];
    [self selectAppearancePreference:preference];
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
  NSDictionary* metadata = NativeDictionary(snapshot[@"metadata"]);
  NSString* spaceId = NativeString(metadata[@"spaceId"], @"");
  if (spaceId.length) {
    [self visitSettingsRoute:@{@"paneId":@"spaces", @"spaceId":spaceId}];
    NSString* editor = NativeString(metadata[@"spaceEditor"], @"");
    if ([editor isEqual:@"rename"]) { [self.window makeFirstResponder:self.spaceNameField]; [self.spaceNameField selectText:nil]; }
    else if ([editor isEqual:@"theme"] && self.spaceLookAnchor) [self showSpaceColorMenu:self.spaceLookAnchor];
    else if ([editor isEqual:@"icon"]) {
      for (NSView* view in self.paneContainer.subviews) {
        if ([view isKindOfClass:RadiusSettingsSpaceIconButton.class]) { [self showSpaceIconPicker:view]; break; }
      }
    }
  }
  return YES;
}

// Compare the pane contract while ignoring only segmented-control selections.
// Structural changes still rebuild; preference acknowledgements keep live glass.
- (NSDictionary*)segmentedStructureForPane:(NSDictionary*)pane {
  if (!pane) return nil;
  NSMutableDictionary* result=[pane mutableCopy];NSMutableArray* rows=[NSMutableArray array];
  for (NSDictionary* row in NativeArray(pane[@"rows"]) ?: @[]) {
    if (!NativeArray(row[@"segmentOptions"]).count) { [rows addObject:row]; continue; }
    NSMutableDictionary* theme=[row mutableCopy];[theme removeObjectForKey:@"value"];
    NSMutableArray* options=[NSMutableArray array];
    for (NSDictionary* option in NativeArray(row[@"segmentOptions"]) ?: @[]) {
      NSMutableDictionary* copy=[option mutableCopy];[copy removeObjectForKey:@"selected"];[options addObject:copy];
    }
    theme[@"segmentOptions"]=options;[rows addObject:theme];
  }
  result[@"rows"]=rows;return result;
}

- (BOOL)updateSegmentedRowsInPlace:(NSDictionary*)pane {
  NSMutableDictionary* selections = [NSMutableDictionary dictionary];
  for (NSDictionary* row in NativeArray(pane[@"rows"]) ?: @[]) {
    NSArray* options = NativeArray(row[@"segmentOptions"]);
    if (!options.count) continue;
    NSInteger selected = -1, index = 0;
    for (NSDictionary* option in options) {
      if (!NativeString(option[@"label"],@"").length) continue;
      if (selected < 0 && [option[@"selected"] boolValue]) selected = index;
      index++;
    }
    NSString* identifier = [NSString stringWithFormat:@"%@:%@",self.selectedPaneId ?: @"rows",row[@"id"] ?: row[@"label"]];
    selections[identifier] = @(selected);
  }
  if (!selections.count) return NO;
  NSMutableDictionary* controls = [NSMutableDictionary dictionary];
  RadiusSettingsCollectSegmentControls(self.paneContainer,controls);
  // Only consume an acknowledgement if every affected control is on this page.
  // Detail pages and unsupported row layouts follow the normal rebuild path.
  for (NSString* identifier in selections) if (!controls[identifier]) return NO;
  for (NSString* identifier in selections) {
    RadiusSettingsSegmentedControl* control = controls[identifier];
    NSInteger selected = [selections[identifier] integerValue];
    if (control.selectedSegment != selected) control.selectedSegment = selected;
  }
  return YES;
}

- (BOOL)updateWithSnapshotJson:(NSString*)snapshotJson {
  @try {
    NSDictionary* snapshot = ParseSnapshotJson(snapshotJson);
    if (!snapshot) return NO;

    NSArray* nextIcons=NativeArray(SnapshotPane(snapshot,@"appearance")[@"tabs"][@"appIconOptions"]);
    BOOL retainAppIcons=self.showingAppIcons && self.appIconPicker && nextIcons.count && [self.selectedPaneId isEqual:@"appearance"];
    BOOL retainAppearance=[self.selectedPaneId isEqual:@"appearance"] && self.appearancePicker &&
      [[self segmentedStructureForPane:SnapshotPane(self.snapshot,@"appearance")]
        isEqual:[self segmentedStructureForPane:SnapshotPane(snapshot,@"appearance")]];
    BOOL retainSegments = [[self segmentedStructureForPane:SnapshotPane(self.snapshot,self.selectedPaneId)]
      isEqual:[self segmentedStructureForPane:SnapshotPane(snapshot,self.selectedPaneId)]];
    self.snapshot = snapshot;
    NSString* nextPaneId = NativeString(DictionaryValue(snapshot, @"selectedPaneId"), @"account");
    self.selectedPaneId = SnapshotPane(snapshot, self.selectedPaneId ?: @"") ? (self.selectedPaneId ?: nextPaneId) : nextPaneId;
    // The current route owns profile selection. Metadata identifies the opener
    // and must not navigate away from a detail page during background refresh.
    [self applyAppearanceFromSnapshot];
    [self rebuildToolbar];
    NSDictionary* pane = SnapshotPane(self.snapshot, self.selectedPaneId ?: @"account");
    if (retainAppIcons) {
      self.appIconPicker.options=nextIcons;
    } else if (retainAppearance) {
      [self selectAppearancePreference:NativeString(snapshot[@"appearance"],@"system")];
    } else if (retainSegments && [self updateSegmentedRowsInPlace:pane]) {
      // Keep the control, material surfaces, and running Core Animation timeline.
    } else if (![self applyChatPaneSnapshotIfPossible:pane]) {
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
  // Action acknowledgements also call focus during continuous color previews.
  // Preserve the key popup (and its field editor/tracking responder) instead of
  // focusing its parent and triggering windowDidResignKey dismissal.
  NSWindow* key = NSApp.keyWindow;
  for (NSWindow* owner = key; owner; owner = owner.parentWindow) {
    if (owner == self.window) return YES;
  }
  RadiusAgentActivateApp();
  [self.window makeKeyAndOrderFront:nil];
  return YES;
}

- (BOOL)closeWindowController {
  if (!self.window) return NO;
  [self.window close];
  return YES;
}
