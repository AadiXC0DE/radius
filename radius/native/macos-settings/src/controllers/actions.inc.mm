#pragma mark - Actions

- (void)cancelProfileSheet:(id)sender {
  [self closeProfileSheet];
  (void)sender;
}

- (void)confirmCreateProfileSheet:(id)sender {
  NSString* name = [self.profileSheetInput.stringValue stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
  if (name.length == 0) return;
  [self closeProfileSheet];
  EmitActionPayload(@{
    @"type" : @"create-profile",
    @"name" : name,
  });
  (void)sender;
}

- (void)confirmRenameProfileSheet:(id)sender {
  NSString* profileId = NativeString(DictionaryValue(self.profileSheetProfileItem, @"id"), @"");
  NSString* name = [self.profileSheetInput.stringValue stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
  if (profileId.length == 0 || name.length == 0) return;
  [self closeProfileSheet];
  EmitActionPayload(@{
    @"type" : @"rename-profile",
    @"profileId" : profileId,
    @"name" : name,
  });
  (void)sender;
}

- (void)confirmDeleteProfileSheet:(id)sender {
  NSString* profileId = NativeString(DictionaryValue(self.profileSheetProfileItem, @"id"), @"");
  NSString* profileName = NativeString(DictionaryValue(self.profileSheetProfileItem, @"name"), @"");
  NSString* value = [self.profileSheetInput.stringValue stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
  if (profileId.length == 0 || ![value isEqualToString:profileName]) return;
  [self closeProfileSheet];
  EmitActionPayload(@{
    @"type" : @"delete-profile",
    @"profileId" : profileId,
  });
  (void)sender;
}

- (void)makeDefaultProfile:(id)sender {
  NSDictionary* profileItem = [self currentSelectedProfileItem];
  NSString* profileId = NativeString(DictionaryValue(profileItem, @"id"), @"");
  if (profileId.length == 0) return;
  EmitActionPayload(@{
    @"type" : @"set-default-profile",
    @"profileId" : profileId,
  });
  (void)sender;
}

- (void)openElectronSectionFromButton:(NSButton*)sender {
  EmitActionPayload(@{
    @"type" : @"open-electron-section",
    @"section" : NativeString(sender.identifier, self.selectedPaneId ?: @"account"),
  });
}

- (void)showChatAgentMenu:(NSButton*)sender {
  id associated = objc_getAssociatedObject(sender, kActionPayloadKey);
  NSDictionary* actionPayload = [associated isKindOfClass:[NSDictionary class]] ? (NSDictionary*)associated : nil;
  id defaultAssociated = objc_getAssociatedObject(sender, kChatDefaultPayloadKey);
  NSDictionary* defaultPayload = [defaultAssociated isKindOfClass:[NSDictionary class]] ? (NSDictionary*)defaultAssociated : nil;
  id defaultValue = objc_getAssociatedObject(sender, kChatIsDefaultProviderKey);
  BOOL isDefaultProvider = [defaultValue respondsToSelector:@selector(boolValue)] && [defaultValue boolValue];
  id configuredValue = objc_getAssociatedObject(sender, kChatIsConfiguredHarnessKey);
  BOOL isConfiguredHarness = [configuredValue respondsToSelector:@selector(boolValue)] && [configuredValue boolValue];
  id disconnectAssociated = objc_getAssociatedObject(sender, kChatDisconnectPayloadKey);
  NSDictionary* disconnectPayload = [disconnectAssociated isKindOfClass:[NSDictionary class]] ? (NSDictionary*)disconnectAssociated : nil;
  id menuLabelAssociated = objc_getAssociatedObject(sender, kChatMenuActionLabelKey);
  NSString* menuActionLabel = [menuLabelAssociated isKindOfClass:[NSString class]] ? (NSString*)menuLabelAssociated : @"";
  id secondaryAssociated = objc_getAssociatedObject(sender, kChatSecondaryPayloadKey);
  NSDictionary* secondaryPayload = [secondaryAssociated isKindOfClass:[NSDictionary class]] ? (NSDictionary*)secondaryAssociated : nil;
  id secondaryLabelAssociated = objc_getAssociatedObject(sender, kChatSecondaryActionLabelKey);
  NSString* secondaryActionLabel = [secondaryLabelAssociated isKindOfClass:[NSString class]] ? (NSString*)secondaryLabelAssociated : @"";

  NSMenu* agentMenu = [[NSMenu alloc] init];
  agentMenu.autoenablesItems = NO;
  if (@available(macOS 14.0, *)) {
    agentMenu.presentationStyle = NSMenuPresentationStyleRegular;
  }

  NSMenuItem* defaultItem = [[NSMenuItem alloc] initWithTitle:@"Make Default Harness" action:@selector(performNativeRowAction:) keyEquivalent:@""];
  defaultItem.target = self;
  defaultItem.enabled = defaultPayload != nil && !isDefaultProvider;
  if (defaultPayload) {
    objc_setAssociatedObject(defaultItem, kActionPayloadKey, defaultPayload, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  }
  [agentMenu addItem:defaultItem];

  BOOL hasActionSection = NO;
  if (actionPayload) {
    [agentMenu addItem:[NSMenuItem separatorItem]];
    hasActionSection = YES;

    NSString* actionTitle = menuActionLabel.length > 0 ? menuActionLabel : (isConfiguredHarness ? @"Open Setup" : @"Configure");
    NSMenuItem* connectionItem = [[NSMenuItem alloc] initWithTitle:actionTitle action:@selector(performNativeRowAction:) keyEquivalent:@""];
    connectionItem.target = self;
    objc_setAssociatedObject(connectionItem, kActionPayloadKey, actionPayload, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    [agentMenu addItem:connectionItem];
  }

  if (secondaryPayload) {
    if (!hasActionSection) {
      [agentMenu addItem:[NSMenuItem separatorItem]];
    }
    NSString* secondaryTitle = secondaryActionLabel.length > 0 ? secondaryActionLabel : @"More Options";
    NSMenuItem* secondaryItem = [[NSMenuItem alloc] initWithTitle:secondaryTitle action:@selector(performNativeRowAction:) keyEquivalent:@""];
    secondaryItem.target = self;
    objc_setAssociatedObject(secondaryItem, kActionPayloadKey, secondaryPayload, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    [agentMenu addItem:secondaryItem];
  }

  if (disconnectPayload && (!actionPayload || ![disconnectPayload isEqualToDictionary:actionPayload])) {
    NSMenuItem* disconnectItem = [[NSMenuItem alloc] initWithTitle:@"Disconnect" action:@selector(performNativeRowAction:) keyEquivalent:@""];
    disconnectItem.target = self;
    objc_setAssociatedObject(disconnectItem, kActionPayloadKey, disconnectPayload, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    [agentMenu addItem:disconnectItem];
  }

  NSPoint point = NSMakePoint(NSMaxX(sender.bounds), NSMaxY(sender.bounds));
  [agentMenu popUpMenuPositioningItem:nil atLocation:point inView:sender];
}

- (void)performNativeRowAction:(id)sender {
  id associated = objc_getAssociatedObject(sender, kActionPayloadKey);
  if ([associated isKindOfClass:[NSDictionary class]]) {
    EmitActionPayload((NSDictionary*)associated);
    return;
  }
  NSString* ident = [sender respondsToSelector:@selector(identifier)] ? [sender identifier] : nil;
  EmitActionPayload(@{@"type" : NativeString(ident, @"noop")});
}

- (void)saveChatApiKeyFromField:(NSTextField*)field payload:(NSDictionary*)payload {
  if (!field || !payload) {
    NSLog(@"[browser-shell:settings:api-key] save field aborted field=%@ payload=%@",
      field ? @"yes" : @"no",
      payload ? @"yes" : @"no");
    return;
  }
  NSMutableDictionary* nextPayload = [payload mutableCopy];
  NSString* actionType = NativeString(DictionaryValue(nextPayload, @"type"), @"");
  NSString* rawValue = field.stringValue ?: @"";
  NSString* trimmedValue = [rawValue stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
  if ([actionType isEqualToString:@"submit-harness-settings"]) {
    NSDictionary* existingValues = NativeDictionary(DictionaryValue(nextPayload, @"values"));
    NSMutableDictionary* values = existingValues ? [existingValues mutableCopy] : [NSMutableDictionary dictionary];
    values[@"apiKey"] = field.stringValue;
    nextPayload[@"values"] = values;
    [nextPayload removeObjectForKey:@"apiKey"];
  } else {
    nextPayload[@"apiKey"] = rawValue;
  }
  NSLog(@"[browser-shell:settings:api-key] save field emitting actionType=%@ provider=%@ harnessId=%@ setupLaneId=%@ agent=%@ hasApiKey=%@ apiKeyLength=%lu rawLength=%lu",
    actionType,
    NativeString(DictionaryValue(nextPayload, @"provider"), @""),
    NativeString(DictionaryValue(nextPayload, @"harnessId"), @""),
    NativeString(DictionaryValue(nextPayload, @"setupLaneId"), @""),
    NativeString(DictionaryValue(nextPayload, @"agent"), @""),
    trimmedValue.length > 0 ? @"yes" : @"no",
    (unsigned long)trimmedValue.length,
    (unsigned long)rawValue.length);
  EmitActionPayload(nextPayload);
}

- (void)saveChatApiKeyFromButton:(NSButton*)sender {
  id payload = objc_getAssociatedObject(sender, kActionPayloadKey);
  id field = objc_getAssociatedObject(sender, kChatApiKeyFieldKey);
  NSLog(@"[browser-shell:settings:api-key] save button clicked payload=%@ field=%@",
    [payload isKindOfClass:[NSDictionary class]] ? @"yes" : @"no",
    [field isKindOfClass:[NSTextField class]] ? @"yes" : @"no");
  if (![payload isKindOfClass:[NSDictionary class]] || ![field isKindOfClass:[NSTextField class]]) {
    NSLog(@"[browser-shell:settings:api-key] save button missing associated payload or field");
    EmitActionPayload(@{@"type" : @"noop", @"reason" : @"missing-api-key-field"});
    return;
  }
  [self saveChatApiKeyFromField:(NSTextField*)field payload:(NSDictionary*)payload];
}

- (void)saveChatApiKeyFromTextField:(NSTextField*)sender {
  id payload = objc_getAssociatedObject(sender, kActionPayloadKey);
  NSLog(@"[browser-shell:settings:api-key] save text field submitted payload=%@",
    [payload isKindOfClass:[NSDictionary class]] ? @"yes" : @"no");
  if (![payload isKindOfClass:[NSDictionary class]]) {
    NSLog(@"[browser-shell:settings:api-key] save text field missing associated payload");
    EmitActionPayload(@{@"type" : @"noop", @"reason" : @"missing-api-key-payload"});
    return;
  }
  [self saveChatApiKeyFromField:sender payload:(NSDictionary*)payload];
}

- (void)defaultChatAgentSelectionChanged:(NSPopUpButton*)sender {
  NSMenuItem* item = sender.selectedItem;
  id payload = objc_getAssociatedObject(item, kActionPayloadKey);
  if ([payload isKindOfClass:[NSDictionary class]]) {
    EmitActionPayload((NSDictionary*)payload);
  }
}

- (NSDictionary*)currentShortcutsPane {
  return SnapshotPane(self.snapshot, @"shortcuts");
}

- (NSArray<NSDictionary*>*)visibleShortcutCommandsForPane:(NSDictionary*)pane {
  NSArray<NSDictionary*>* commands = [self shortcutCommandsForPane:pane];
  NSString* selectedCategory = self.selectedShortcutCategory.length > 0 ? self.selectedShortcutCategory : @"all";
  NSString* query = [self.shortcutSearchQuery ?: @"" stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]].lowercaseString;
  NSArray<NSString*>* orderedCategories = @[ @"radius", @"file", @"edit", @"view", @"tabs", @"bookmarks", @"history", @"extensions", @"profiles", @"window", @"developer", @"help" ];
  NSMutableArray<NSDictionary*>* visibleCommands = [NSMutableArray array];

  for (NSString* categoryId in orderedCategories) {
    if (![selectedCategory isEqualToString:@"all"] && ![selectedCategory isEqualToString:categoryId]) continue;
    for (NSDictionary* command in commands) {
      NSString* commandCategory = NativeString(DictionaryValue(command, @"category"), @"");
      if (![commandCategory isEqualToString:categoryId]) continue;
      if (query.length > 0) {
        NSString* haystack = [NSString stringWithFormat:@"%@ %@",
          NativeString(DictionaryValue(command, @"label"), @""),
          NativeString(DictionaryValue(command, @"description"), @"")]
                               .lowercaseString;
        if ([haystack rangeOfString:query].location == NSNotFound) continue;
      }
      [visibleCommands addObject:command];
    }
  }

  return visibleCommands;
}

- (void)focusShortcutListAfterRebuild {
  dispatch_async(dispatch_get_main_queue(), ^{
    if (self.shortcutListView && self.shortcutListView.window == self.window) {
      [self.window makeFirstResponder:self.shortcutListView];
    }
  });
}

- (void)selectShortcutCommandFromButton:(id)sender {
  id associated = objc_getAssociatedObject(sender, kActionPayloadKey);
  if ([associated isKindOfClass:[NSString class]] && [(NSString*)associated length] > 0) {
    self.selectedShortcutCommandId = (NSString*)associated;
    [self rebuildPaneContent];
    [self focusShortcutListAfterRebuild];
  }
}

- (void)moveShortcutSelectionBy:(NSInteger)delta {
  NSArray<NSDictionary*>* commands = [self visibleShortcutCommandsForPane:[self currentShortcutsPane]];
  if (commands.count == 0) return;

  NSInteger selectedIndex = -1;
  for (NSUInteger index = 0; index < commands.count; index += 1) {
    NSString* commandId = NativeString(DictionaryValue(commands[index], @"id"), @"");
    if ([commandId isEqualToString:self.selectedShortcutCommandId ?: @""]) {
      selectedIndex = (NSInteger)index;
      break;
    }
  }

  NSInteger nextIndex = selectedIndex < 0 ? 0 : selectedIndex + delta;
  nextIndex = MAX(0, MIN((NSInteger)commands.count - 1, nextIndex));
  NSString* nextCommandId = NativeString(DictionaryValue(commands[(NSUInteger)nextIndex], @"id"), @"");
  if (nextCommandId.length == 0 || [nextCommandId isEqualToString:self.selectedShortcutCommandId ?: @""]) return;

  self.selectedShortcutCommandId = nextCommandId;
  [self rebuildPaneContent];
  [self focusShortcutListAfterRebuild];
}

- (void)moveShortcutSelectionToBeginning {
  NSArray<NSDictionary*>* commands = [self visibleShortcutCommandsForPane:[self currentShortcutsPane]];
  NSString* commandId = NativeString(DictionaryValue(commands.firstObject, @"id"), @"");
  if (commandId.length == 0 || [commandId isEqualToString:self.selectedShortcutCommandId ?: @""]) return;
  self.selectedShortcutCommandId = commandId;
  [self rebuildPaneContent];
  [self focusShortcutListAfterRebuild];
}

- (void)moveShortcutSelectionToEnd {
  NSArray<NSDictionary*>* commands = [self visibleShortcutCommandsForPane:[self currentShortcutsPane]];
  NSString* commandId = NativeString(DictionaryValue(commands.lastObject, @"id"), @"");
  if (commandId.length == 0 || [commandId isEqualToString:self.selectedShortcutCommandId ?: @""]) return;
  self.selectedShortcutCommandId = commandId;
  [self rebuildPaneContent];
  [self focusShortcutListAfterRebuild];
}

- (void)selectShortcutCategoryFromPopup:(NSPopUpButton*)sender {
  id represented = sender.selectedItem.representedObject;
  self.selectedShortcutCategory = [represented isKindOfClass:[NSString class]]
                                    ? (NSString*)represented
                                    : @"all";
  [self rebuildPaneContent];
}

- (void)selectShortcutCategoryFromMenuItem:(NSMenuItem*)sender {
  id represented = sender.representedObject;
  self.selectedShortcutCategory = [represented isKindOfClass:[NSString class]]
                                    ? (NSString*)represented
                                    : @"all";
  [self rebuildPaneContent];
}

- (void)showShortcutCategoryMenu:(NSButton*)sender {
  NSDictionary* data = [self shortcutsDataForPane:[self currentShortcutsPane]];
  NSArray<NSDictionary*>* categories = NativeArray(DictionaryValue(data, @"categories")) ?: @[];
  NSString* selectedCategory = self.selectedShortcutCategory.length > 0 ? self.selectedShortcutCategory : @"all";

  NSMenu* menu = [[NSMenu alloc] init];
  menu.autoenablesItems = NO;
  if (@available(macOS 14.0, *)) {
    menu.presentationStyle = NSMenuPresentationStyleRegular;
  }

  NSMenuItem* allItem = [[NSMenuItem alloc] initWithTitle:@"All Shortcuts" action:@selector(selectShortcutCategoryFromMenuItem:) keyEquivalent:@""];
  allItem.target = self;
  allItem.representedObject = @"all";
  allItem.state = [selectedCategory isEqualToString:@"all"] ? NSControlStateValueOn : NSControlStateValueOff;
  [menu addItem:allItem];
  [menu addItem:[NSMenuItem separatorItem]];

  for (NSDictionary* category in categories) {
    NSString* categoryId = NativeString(DictionaryValue(category, @"id"), @"");
    if (categoryId.length == 0) continue;
    NSString* label = NativeString(DictionaryValue(category, @"label"), categoryId);
    NSMenuItem* item = [[NSMenuItem alloc] initWithTitle:label action:@selector(selectShortcutCategoryFromMenuItem:) keyEquivalent:@""];
    item.target = self;
    item.representedObject = categoryId;
    item.state = [selectedCategory isEqualToString:categoryId] ? NSControlStateValueOn : NSControlStateValueOff;
    [menu addItem:item];
  }

  NSPoint point = NSMakePoint(NSMaxX(sender.bounds), NSMaxY(sender.bounds));
  [menu popUpMenuPositioningItem:nil atLocation:point inView:sender];
}

- (void)showShortcutOverflowMenu:(NSButton*)sender {
  NSMenu* menu = [[NSMenu alloc] init];
  menu.autoenablesItems = NO;
  if (@available(macOS 14.0, *)) {
    menu.presentationStyle = NSMenuPresentationStyleRegular;
  }

  NSMenuItem* resetAllItem = [[NSMenuItem alloc] initWithTitle:@"Reset All Shortcuts" action:@selector(performNativeRowAction:) keyEquivalent:@""];
  resetAllItem.target = self;
  objc_setAssociatedObject(resetAllItem, kActionPayloadKey, @{@"type" : @"reset-all-keybindings"}, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  [menu addItem:resetAllItem];

  NSPoint point = NSMakePoint(NSMaxX(sender.bounds), NSMaxY(sender.bounds));
  [menu popUpMenuPositioningItem:nil atLocation:point inView:sender];
}

- (NSString*)shortcutPolicyTitle:(NSString*)policy {
  if ([policy isEqualToString:@"website-first"]) return @"Use Website First";
  if ([policy isEqualToString:@"prompt-after-website"]) return @"Prompt after using on Website";
  return @"Use Radius First";
}

- (void)showShortcutConflictPolicyMenu:(NSButton*)sender {
  NSString* commandId = self.selectedShortcutCommandId ?: @"";
  if (commandId.length == 0) return;

  NSDictionary* pane = [self currentShortcutsPane];
  NSDictionary* command = [self shortcutCommandById:commandId pane:pane];
  BOOL remappable = [DictionaryValue(command, @"remappable") respondsToSelector:@selector(boolValue)]
                      ? [DictionaryValue(command, @"remappable") boolValue]
                      : YES;
  if (!remappable) return;

  NSString* currentPolicy = NativeString(DictionaryValue(command, @"conflictPolicy"), @"radius-first");
  NSMenu* menu = [[NSMenu alloc] init];
  menu.autoenablesItems = NO;
  if (@available(macOS 14.0, *)) {
    menu.presentationStyle = NSMenuPresentationStyleRegular;
  }

  NSMenuItem* heading = [[NSMenuItem alloc] initWithTitle:@"When shortcut conflicts" action:nil keyEquivalent:@""];
  heading.enabled = NO;
  [menu addItem:heading];

  NSArray<NSString*>* policies = @[ @"website-first", @"prompt-after-website", @"radius-first" ];
  for (NSString* policy in policies) {
    NSMenuItem* item = [[NSMenuItem alloc] initWithTitle:[self shortcutPolicyTitle:policy] action:@selector(performNativeRowAction:) keyEquivalent:@""];
    item.target = self;
    item.state = [policy isEqualToString:currentPolicy] ? NSControlStateValueOn : NSControlStateValueOff;
    objc_setAssociatedObject(item, kActionPayloadKey, @{
      @"type" : @"set-keybinding-conflict-policy",
      @"commandId" : commandId,
      @"policy" : policy,
    },
      OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    [menu addItem:item];
  }

  [menu addItem:[NSMenuItem separatorItem]];

  NSMenuItem* clearItem = [[NSMenuItem alloc] initWithTitle:@"Clear Shortcut" action:@selector(performNativeRowAction:) keyEquivalent:@""];
  clearItem.target = self;
  objc_setAssociatedObject(clearItem, kActionPayloadKey, @{
    @"type" : @"set-keybinding",
    @"commandId" : commandId,
    @"accelerator" : [NSNull null],
  },
    OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  [menu addItem:clearItem];

  NSMenuItem* resetItem = [[NSMenuItem alloc] initWithTitle:@"Reset Shortcut" action:@selector(performNativeRowAction:) keyEquivalent:@""];
  resetItem.target = self;
  objc_setAssociatedObject(resetItem, kActionPayloadKey, @{
    @"type" : @"reset-keybinding",
    @"commandId" : commandId,
  },
    OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  [menu addItem:resetItem];

  NSPoint point = NSMakePoint(NSMaxX(sender.bounds), NSMaxY(sender.bounds));
  [menu popUpMenuPositioningItem:nil atLocation:point inView:sender];
}

- (void)clearSelectedShortcut:(id)sender {
  (void)sender;
  if (self.selectedShortcutCommandId.length == 0) return;
  EmitActionPayload(@{
    @"type" : @"set-keybinding",
    @"commandId" : self.selectedShortcutCommandId,
    @"accelerator" : [NSNull null],
  });
}

- (void)resetSelectedShortcut:(id)sender {
  (void)sender;
  if (self.selectedShortcutCommandId.length == 0) return;
  EmitActionPayload(@{
    @"type" : @"reset-keybinding",
    @"commandId" : self.selectedShortcutCommandId,
  });
}

- (void)applyThemePreferenceImmediatelyFromPayload:(NSDictionary*)payload {
  NSString* actionType = NativeString(DictionaryValue(payload, @"type"), @"");
  NSString* key = NativeString(DictionaryValue(payload, @"key"), @"");
  NSString* preference = NativeString(DictionaryValue(payload, @"value"), @"");
  if (![actionType isEqualToString:@"update-preference"] ||
      ![key isEqualToString:@"themePreference"] ||
      (![preference isEqualToString:@"system"] &&
       ![preference isEqualToString:@"light"] &&
       ![preference isEqualToString:@"dark"])) {
    return;
  }

  NSMutableDictionary* nextSnapshot = [self.snapshot mutableCopy];
  if (!nextSnapshot) return;
  nextSnapshot[@"appearance"] = preference;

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
        NSMutableArray* nextMenuOptions = [NSMutableArray arrayWithCapacity:menuOptions.count];
        for (NSDictionary* option in menuOptions) {
          NSMutableDictionary* nextOption = [option mutableCopy];
          NSString* optionId = NativeString(DictionaryValue(option, @"id"), @"");
          nextOption[@"selected"] = @([optionId isEqualToString:preference]);
          [nextMenuOptions addObject:nextOption];
        }
        nextRow[@"menuOptions"] = nextMenuOptions;
      }
      [nextRows addObject:nextRow];
    }
    accountPane[@"rows"] = nextRows;
    panes[@"account"] = accountPane;
    nextSnapshot[@"panes"] = panes;
  }

  self.snapshot = nextSnapshot;
  [self applyAppearanceFromSnapshot];
  [self rebuildPaneContent];
}

- (void)settingsPopupSelectionChanged:(NSPopUpButton*)sender {
  NSMenuItem* item = sender.selectedItem;
  id payload = objc_getAssociatedObject(item, kActionPayloadKey);
  if ([payload isKindOfClass:[NSDictionary class]]) {
    [self applyThemePreferenceImmediatelyFromPayload:(NSDictionary*)payload];
    EmitActionPayload((NSDictionary*)payload);
  }
}

- (void)performNativeCheckboxAction:(NSButton*)sender {
  id associated = objc_getAssociatedObject(sender, kActionPayloadKey);
  if ([associated isKindOfClass:[NSDictionary class]]) {
    EmitActionPayload((NSDictionary*)associated);
    return;
  }
  EmitActionPayload(@{@"type" : @"noop", @"reason" : @"missing-checkbox-payload"});
}

- (void)controlTextDidChange:(NSNotification*)notification {
  if (notification.object == self.profileSheetInput) {
    [self updateProfileSheetConfirmButtonState];
    return;
  }
  if (notification.object == self.shortcutSearchField) {
    self.shortcutSearchQuery = self.shortcutSearchField.stringValue ?: @"";
    [self rebuildPaneContent];
    dispatch_async(dispatch_get_main_queue(), ^{
      [self.window makeFirstResponder:self.shortcutSearchField];
    });
  }
}
