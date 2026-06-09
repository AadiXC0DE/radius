#pragma mark - NSToolbar

- (void)rebuildToolbar {
  [self.toolbarItemIdentifiers removeAllObjects];

  NSArray<NSDictionary*>* items = SnapshotToolbarItems(self.snapshot);
  for (NSDictionary* item in items) {
    NSString* itemId = NativeString(DictionaryValue(item, @"id"), @"unknown");
    [self.toolbarItemIdentifiers addObject:itemId];
  }

  NSToolbar* toolbar = [[NSToolbar alloc] initWithIdentifier:@"SettingsToolbar"];
  toolbar.delegate = self;
  toolbar.displayMode = NSToolbarDisplayModeIconAndLabel;
  toolbar.allowsUserCustomization = NO;
  toolbar.selectedItemIdentifier = self.selectedPaneId ?: @"account";
  self.window.toolbar = toolbar;
}

- (NSArray<NSToolbarItemIdentifier>*)toolbarAllowedItemIdentifiers:(NSToolbar*)toolbar {
  return self.toolbarItemIdentifiers;
}

- (NSArray<NSToolbarItemIdentifier>*)toolbarDefaultItemIdentifiers:(NSToolbar*)toolbar {
  return self.toolbarItemIdentifiers;
}

- (NSArray<NSToolbarItemIdentifier>*)toolbarSelectableItemIdentifiers:(NSToolbar*)toolbar {
  return self.toolbarItemIdentifiers;
}

- (NSToolbarItem*)toolbar:(NSToolbar*)toolbar itemForItemIdentifier:(NSToolbarItemIdentifier)itemIdentifier willBeInsertedIntoToolbar:(BOOL)flag {
  NSToolbarItem* item = [[NSToolbarItem alloc] initWithItemIdentifier:itemIdentifier];
  item.target = self;
  item.action = @selector(toolbarItemClicked:);

  NSString* paneId = PaneIdForToolbarItem(self.snapshot, itemIdentifier);
  NSDictionary* pane = SnapshotPane(self.snapshot, paneId);
  item.label = NativeString(DictionaryValue(pane, @"toolbarLabel"), NativeString(DictionaryValue(pane, @"label"), itemIdentifier));

  NSString* sfSymbol = NativeString(DictionaryValue(pane, @"toolbarIcon"), @"gearshape");
  if (@available(macOS 11.0, *)) {
    NSImage* image = [NSImage imageWithSystemSymbolName:sfSymbol accessibilityDescription:item.label];
    if (@available(macOS 12.0, *)) {
      NSImageSymbolConfiguration* config = [NSImageSymbolConfiguration configurationWithPointSize:18.0 weight:NSFontWeightRegular];
      image = [image imageWithSymbolConfiguration:config] ?: image;
    }
    if (image) item.image = image;
  }

  return item;
}

- (void)toolbarItemClicked:(NSToolbarItem*)sender {
  NSString* paneId = PaneIdForToolbarItem(self.snapshot, sender.itemIdentifier);
  [self selectPane:paneId emitAction:YES];
}

#pragma mark - Pane Selection

- (void)selectPane:(NSString*)paneId emitAction:(BOOL)emitAction {
  NSString* newPaneId = paneId ?: @"account";
  BOOL changed = ![newPaneId isEqualToString:(self.selectedPaneId ?: @"")];
  self.selectedPaneId = newPaneId;

  if (changed) {
    self.window.toolbar.selectedItemIdentifier = newPaneId;

    // Disable resizing on the plan pane; re-enable for all others
    BOOL isPlan = [newPaneId isEqualToString:@"plan"];
    NSWindowStyleMask mask = self.window.styleMask;
    if (isPlan) {
      mask &= ~NSWindowStyleMaskResizable;
    } else {
      mask |= NSWindowStyleMaskResizable;
    }
    self.window.styleMask = mask;

    [self rebuildPaneContent];
  }

  if (!emitAction) return;
  InvokeActionCallback(JsonString(@{
    @"type" : @"select-section",
    @"section" : self.selectedPaneId,
  }));
}

#pragma mark - Pane Content

- (void)rebuildPaneContent {
  self.chatProviderListContainer = nil;
  self.chatProviderTableView = nil;
  self.chatProviderTableAgents = nil;
  self.chatProviderBottomBar = nil;
  self.chatDetailContainer = nil;

  for (NSView* sub in self.paneContainer.subviews.copy) {
    if ([sub isKindOfClass:[MetalHeroView class]]) {
      [(MetalHeroView*)sub stopAnimation];
    }
    [sub removeFromSuperview];
  }

  NSDictionary* pane = SnapshotPane(self.snapshot, self.selectedPaneId ?: @"account");
  if (!pane) return;

  NSString* kind = NativeString(pane[@"kind"], @"electron-fallback");
  NSString* paneId = NativeString(pane[@"id"], self.selectedPaneId ?: @"account");
  BOOL isPlanPane = [kind isEqualToString:@"plan"];
  BOOL isChatPane = [kind isEqualToString:@"chat"];
  self.scrollView.hasVerticalScroller = !isPlanPane && !isChatPane;
  self.scrollView.verticalScrollElasticity = isChatPane ? NSScrollElasticityNone : NSScrollElasticityAutomatic;

  if ([kind isEqualToString:@"account"]) {
    [self renderAccountPane:pane];
  } else if (isPlanPane) {
    [self renderPlanPane:pane];
  } else if ([kind isEqualToString:@"tabs"]) {
    [self renderTabsPane:pane];
  } else if ([kind isEqualToString:@"shortcuts"]) {
    [self renderShortcutsPane:pane];
  } else if ([kind isEqualToString:@"profiles"]) {
    [self renderProfilesPane:pane];
  } else if ([kind isEqualToString:@"chat"]) {
    [self renderChatPane:pane];
  } else if ([kind isEqualToString:@"about"]) {
    [self renderAboutPane:pane];
  } else if ([paneId isEqualToString:@"privacy"]) {
    [self renderDiaPrivacyPane:pane];
  } else if ([kind isEqualToString:@"general"] || [kind isEqualToString:@"rows"]) {
    [self renderRowsPane:pane];
  } else {
    [self renderFallbackPane:pane];
  }

  [self.paneContainer setFrameSize:NSMakeSize(
                                     self.scrollView.contentSize.width,
                                     MAX(self.scrollView.contentSize.height, self.paneContainer.frame.size.height))];

  self.scrollView.hasVerticalScroller = !isChatPane && self.paneContainer.frame.size.height > self.scrollView.contentSize.height + 1.0;

  // The profile pane rebuild may have replaced the dot view that the colour
  // popover is anchored to; re-anchor it to the new dot so picking colours in
  // succession doesn't auto-dismiss the popover.
  [self rebindOpenProfileColorPopoverIfNeeded];
}
