#pragma mark - Rendering: Chat

static const void* kChatDefaultPayloadKey = &kChatDefaultPayloadKey;
static const void* kChatIsDefaultProviderKey = &kChatIsDefaultProviderKey;
static const void* kChatIsConnectedProviderKey = &kChatIsConnectedProviderKey;
static const void* kChatDisconnectPayloadKey = &kChatDisconnectPayloadKey;
static const void* kChatMenuActionLabelKey = &kChatMenuActionLabelKey;
static const void* kChatSecondaryPayloadKey = &kChatSecondaryPayloadKey;
static const void* kChatSecondaryActionLabelKey = &kChatSecondaryActionLabelKey;
static const void* kChatApiKeyFieldKey = &kChatApiKeyFieldKey;
static NSString* const kChatProviderTableColumnIdentifier = @"provider";
static NSString* const kChatProviderCellIdentifier = @"ChatProviderCell";

static NSString* ChatProviderStatus(NSDictionary* agent) {
  return NativeString(DictionaryValue(agent, @"connectionStatus"), @"disconnected");
}

static BOOL ChatProviderIsConnected(NSDictionary* agent) {
  return [ChatProviderStatus(agent) isEqualToString:@"connected"];
}

static BOOL ChatProviderIsConnecting(NSDictionary* agent) {
  return [ChatProviderStatus(agent) isEqualToString:@"connecting"];
}

static NSString* ChatProviderStatusLabel(NSDictionary* agent) {
  if (ChatProviderIsConnected(agent)) return @"Connected";
  if (ChatProviderIsConnecting(agent)) return @"Connecting";
  return @"Not Connected";
}

static NSColor* ChatProviderStatusColor(NSDictionary* agent) {
  if (ChatProviderIsConnected(agent)) return [NSColor systemGreenColor];
  if (ChatProviderIsConnecting(agent)) return [NSColor systemYellowColor];
  return [NSColor systemGrayColor];
}

static NSString* ChatProviderPreferenceValue(NSDictionary* agent) {
  NSString* fallback = NativeString(DictionaryValue(agent, @"id"), @"");
  return NativeString(DictionaryValue(agent, @"preferenceValue"), fallback);
}

static BOOL ChatProviderIsDefaultRow(NSDictionary* agent, NSString* defaultId) {
  id explicitDefault = DictionaryValue(agent, @"defaultProvider");
  if ([explicitDefault respondsToSelector:@selector(boolValue)]) {
    return [explicitDefault boolValue];
  }
  NSString* preferenceValue = ChatProviderPreferenceValue(agent) ?: @"";
  return [preferenceValue isEqualToString:defaultId ?: @""];
}

static BOOL ChatProviderButtonTitlePrefersSecondaryStyle(NSString* title) {
  NSString* normalizedTitle = [title stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]] ?: @"";
  return [normalizedTitle isEqualToString:@"Configure"] ||
         [normalizedTitle hasPrefix:@"Configure "] ||
         [normalizedTitle hasPrefix:@"Open "] ||
         [normalizedTitle hasPrefix:@"Setup "] ||
         [normalizedTitle isEqualToString:@"Disconnect"];
}

static BOOL ChatProviderButtonDebugLoggingEnabled(void) {
  NSString* value = NSProcessInfo.processInfo.environment[@"SOL_DEBUG_SETTINGS_PROVIDER_BUTTONS"];
  return [value isEqualToString:@"1"] ||
         [value caseInsensitiveCompare:@"true"] == NSOrderedSame ||
         [value caseInsensitiveCompare:@"yes"] == NSOrderedSame;
}

- (NSArray<NSDictionary*>*)chatAgentRowsForPane:(NSDictionary*)pane {
  NSDictionary* chat = NativeDictionary(DictionaryValue(pane, @"chat")) ?: @{};
  return NativeArray(DictionaryValue(chat, @"agentRows")) ?: @[];
}

- (NSArray<NSDictionary*>*)chatDefaultOptionsForPane:(NSDictionary*)pane {
  NSDictionary* chat = NativeDictionary(DictionaryValue(pane, @"chat")) ?: @{};
  return NativeArray(DictionaryValue(chat, @"defaultAgentOptions")) ?: @[];
}

- (NSString*)defaultChatAgentIdForPane:(NSDictionary*)pane {
  for (NSDictionary* option in [self chatDefaultOptionsForPane:pane]) {
    id selected = DictionaryValue(option, @"selected");
    if ([selected respondsToSelector:@selector(boolValue)] && [selected boolValue]) {
      return NativeString(DictionaryValue(option, @"id"), @"");
    }
  }
  return @"";
}

- (NSDictionary*)selectedChatAgentForPane:(NSDictionary*)pane {
  NSArray<NSDictionary*>* agents = [self chatAgentRowsForPane:pane];
  NSString* defaultId = [self defaultChatAgentIdForPane:pane];
  NSString* selectedId = self.selectedChatAgentId.length > 0 ? self.selectedChatAgentId : defaultId;

  if (selectedId.length > 0) {
    for (NSDictionary* agent in agents) {
      if ([NativeString(DictionaryValue(agent, @"id"), @"") isEqualToString:selectedId]) {
        return agent;
      }
    }
  }

  return agents.firstObject;
}

- (NSDictionary*)chatAgentWithId:(NSString*)agentId inPane:(NSDictionary*)pane {
  if (agentId.length == 0) return nil;
  for (NSDictionary* agent in [self chatAgentRowsForPane:pane]) {
    if ([NativeString(DictionaryValue(agent, @"id"), @"") isEqualToString:agentId]) {
      return agent;
    }
  }
  return nil;
}

- (NSDictionary*)defaultSelectionPayloadForAgentId:(NSString*)agentId inPane:(NSDictionary*)pane {
  for (NSDictionary* option in [self chatDefaultOptionsForPane:pane]) {
    if ([NativeString(DictionaryValue(option, @"id"), @"") isEqualToString:agentId]) {
      return ActionPayloadForRow(option);
    }
  }
  return nil;
}

- (NSDictionary*)disconnectPayloadForAgent:(NSDictionary*)agent {
  id payload = DictionaryValue(agent, @"disconnectActionPayload");
  return [payload isKindOfClass:[NSDictionary class]] ? (NSDictionary*)payload : nil;
}

- (void)applyChatButtonStyle:(NSString*)style title:(NSString*)title enabled:(BOOL)enabled toButton:(NSButton*)button {
  NSString* requestedStyle = style ?: @"";
  BOOL forcedSecondary = ChatProviderButtonTitlePrefersSecondaryStyle(title);
  NSString* buttonStyle = forcedSecondary ? @"secondary" : requestedStyle;

  if ([buttonStyle isEqualToString:@"menu"]) {
    button.title = @"\u22EF";
    button.enabled = YES;
    button.bordered = NO;
    button.bezelStyle = NSBezelStyleRounded;
    button.font = [NSFont systemFontOfSize:18 weight:NSFontWeightMedium];
    button.action = @selector(showChatAgentMenu:);
    if (@available(macOS 11.0, *)) {
      button.bezelColor = nil;
      button.contentTintColor = HexColor(0x7B7575);
    }
    if (ChatProviderButtonDebugLoggingEnabled()) {
      NSLog(@"[macos-settings:provider-buttons] apply title=%@ requestedStyle=%@ resolvedStyle=%@ forcedSecondary=%@ enabled=yes menu=yes",
            title ?: @"",
            requestedStyle,
            buttonStyle,
            forcedSecondary ? @"yes" : @"no");
    }
    return;
  }

  button.title = title ?: @"";
  button.enabled = enabled;
  button.bordered = YES;
  button.bezelStyle = NSBezelStyleRounded;
  button.action = @selector(performNativeRowAction:);
  button.font =
    [buttonStyle isEqualToString:@"secondary"]
      ? [NSFont systemFontOfSize:13]
      : [NSFont systemFontOfSize:13 weight:NSFontWeightSemibold];
  button.controlSize = NSControlSizeRegular;

  if (@available(macOS 11.0, *)) {
    if ([buttonStyle isEqualToString:@"secondary"]) {
      button.bezelColor = nil;
      button.contentTintColor = enabled ? nil : HexColor(0x7B7474);
      if (!enabled) {
        SettingsApplyButtonTitleColor(button, HexColor(0x7B7474));
      }
    } else if (enabled) {
      button.bezelColor = [NSColor systemBlueColor];
      button.contentTintColor = [NSColor whiteColor];
      SettingsApplyButtonTitleColor(button, [NSColor whiteColor]);
    } else {
      button.bezelColor = nil;
      button.contentTintColor = HexColor(0x7B7474);
      SettingsApplyButtonTitleColor(button, HexColor(0x7B7474));
    }
  } else if (![buttonStyle isEqualToString:@"secondary"] && enabled) {
    SettingsApplyButtonTitleColor(button, [NSColor whiteColor]);
  }

  if (ChatProviderButtonDebugLoggingEnabled()) {
    id bezelColor = @"unavailable";
    id contentTintColor = @"unavailable";
    if (@available(macOS 11.0, *)) {
      bezelColor = button.bezelColor ?: @"nil";
      contentTintColor = button.contentTintColor ?: @"nil";
    }
    id attributedTitleColor = @"nil";
    if (button.attributedTitle.length > 0) {
      attributedTitleColor = [button.attributedTitle attribute:NSForegroundColorAttributeName
                                                        atIndex:0
                                                 effectiveRange:nil] ?: @"nil";
    }
    NSLog(@"[macos-settings:provider-buttons] apply title=%@ requestedStyle=%@ resolvedStyle=%@ forcedSecondary=%@ enabled=%@ bezelColor=%@ contentTintColor=%@ attributedTitleColor=%@",
          title ?: @"",
          requestedStyle,
          buttonStyle,
          forcedSecondary ? @"yes" : @"no",
          enabled ? @"yes" : @"no",
          bezelColor,
          contentTintColor,
          attributedTitleColor);
  }
}

- (NSTextField*)makeChatLabel:(NSString*)text
                         font:(NSFont*)font
                        color:(NSColor*)color
                        frame:(NSRect)frame {
  NSTextField* label = [NSTextField labelWithString:text ?: @""];
  label.font = font;
  label.textColor = color;
  label.lineBreakMode = NSLineBreakByTruncatingTail;
  label.frame = frame;
  return label;
}

- (NSDictionary*)chatProviderTableAgentAtRow:(NSInteger)row {
  if (row < 0 || row >= (NSInteger)self.chatProviderTableAgents.count) return nil;
  id agent = self.chatProviderTableAgents[(NSUInteger)row];
  return [agent isKindOfClass:[NSDictionary class]] ? (NSDictionary*)agent : nil;
}

- (NSInteger)chatProviderTableRowForAgentId:(NSString*)agentId {
  if (agentId.length == 0) return -1;
  for (NSUInteger i = 0; i < self.chatProviderTableAgents.count; i++) {
    NSDictionary* agent = self.chatProviderTableAgents[i];
    if ([NativeString(DictionaryValue(agent, @"id"), @"") isEqualToString:agentId]) {
      return (NSInteger)i;
    }
  }
  return -1;
}

- (CGFloat)chatProviderTableMaxScrollY {
  NSScrollView* scrollView = self.chatProviderTableView.enclosingScrollView;
  if (!scrollView || !scrollView.documentView) return 0.0;
  return MAX(0.0, scrollView.documentView.frame.size.height - scrollView.contentView.bounds.size.height);
}

- (void)restoreChatProviderTableScrollY:(CGFloat)scrollY {
  NSScrollView* scrollView = self.chatProviderTableView.enclosingScrollView;
  if (!scrollView) return;
  CGFloat clampedY = MIN(MAX(0.0, scrollY), [self chatProviderTableMaxScrollY]);
  [scrollView.contentView scrollToPoint:NSMakePoint(0.0, clampedY)];
  [scrollView reflectScrolledClipView:scrollView.contentView];
}

- (void)selectChatProviderTableAgent:(NSDictionary*)selectedAgent {
  NSTableView* tableView = self.chatProviderTableView;
  if (!tableView) return;

  NSString* selectedId = NativeString(DictionaryValue(selectedAgent, @"id"), @"");
  self.selectedChatAgentId = selectedId;
  NSInteger selectedRow = [self chatProviderTableRowForAgentId:selectedId];
  self.updatingChatProviderTableSelection = YES;
  if (selectedRow >= 0) {
    [tableView selectRowIndexes:[NSIndexSet indexSetWithIndex:(NSUInteger)selectedRow] byExtendingSelection:NO];
  } else {
    [tableView deselectAll:nil];
  }
  self.updatingChatProviderTableSelection = NO;
}

- (void)reloadChatProviderTableForPane:(NSDictionary*)pane
                         selectedAgent:(NSDictionary*)selectedAgent {
  NSTableView* tableView = self.chatProviderTableView;
  if (!tableView) return;

  NSScrollView* scrollView = tableView.enclosingScrollView;
  CGFloat previousScrollY = scrollView ? scrollView.contentView.bounds.origin.y : 0.0;

  self.chatProviderTableAgents = [self chatAgentRowsForPane:pane];
  if (self.selectedChatAgentId.length > 0 && ![self chatAgentWithId:self.selectedChatAgentId inPane:pane]) {
    self.selectedChatAgentId = nil;
  }

  NSDictionary* effectiveSelection = selectedAgent ?: [self selectedChatAgentForPane:pane];

  [tableView reloadData];
  [self selectChatProviderTableAgent:effectiveSelection];
  if (scrollView) {
    [self restoreChatProviderTableScrollY:previousScrollY];
  }
}

- (NSInteger)numberOfRowsInTableView:(NSTableView*)tableView {
  if (tableView != self.chatProviderTableView) return 0;
  return (NSInteger)self.chatProviderTableAgents.count;
}

- (NSView*)tableView:(NSTableView*)tableView
  viewForTableColumn:(NSTableColumn*)tableColumn
                 row:(NSInteger)row {
  if (tableView != self.chatProviderTableView) return nil;
  NSDictionary* agent = [self chatProviderTableAgentAtRow:row];
  if (!agent) return nil;

  ChatProviderTableCellView* cell =
    (ChatProviderTableCellView*)[tableView makeViewWithIdentifier:kChatProviderCellIdentifier owner:self];
  if (!cell) {
    CGFloat width = tableColumn ? tableColumn.width : tableView.bounds.size.width;
    cell = [[ChatProviderTableCellView alloc] initWithFrame:NSMakeRect(0, 0, width, 49.0)];
  }

  NSDictionary* pane = SnapshotPane(self.snapshot, self.selectedPaneId ?: @"chat");
  NSDictionary* selectedAgent = [self selectedChatAgentForPane:pane];
  NSString* selectedId = NativeString(DictionaryValue(selectedAgent, @"id"), @"");
  NSString* defaultId = [self defaultChatAgentIdForPane:pane];
  NSString* agentId = NativeString(DictionaryValue(agent, @"id"), @"");
  BOOL isSelected = [agentId isEqualToString:selectedId];
  BOOL isDefault = ChatProviderIsDefaultRow(agent, defaultId);
  BOOL drawsSeparator = row < (NSInteger)self.chatProviderTableAgents.count - 1;

  [cell configureWithAgent:agent
                  selected:isSelected
                 isDefault:isDefault
            drawsSeparator:drawsSeparator
               statusColor:ChatProviderStatusColor(agent)
               statusLabel:ChatProviderStatusLabel(agent)];
  return cell;
}

- (CGFloat)tableView:(NSTableView*)tableView heightOfRow:(NSInteger)row {
  if (tableView != self.chatProviderTableView) return 48.0;
  return row < (NSInteger)self.chatProviderTableAgents.count - 1 ? 49.0 : 48.0;
}

- (BOOL)tableView:(NSTableView*)tableView shouldSelectRow:(NSInteger)row {
  return tableView == self.chatProviderTableView && [self chatProviderTableAgentAtRow:row] != nil;
}

- (void)tableViewSelectionDidChange:(NSNotification*)notification {
  NSTableView* tableView = self.chatProviderTableView;
  if (notification.object != tableView || self.updatingChatProviderTableSelection) return;

  NSDictionary* agent = [self chatProviderTableAgentAtRow:tableView.selectedRow];
  NSString* agentId = NativeString(DictionaryValue(agent, @"id"), @"");
  if (agentId.length == 0 || [agentId isEqualToString:self.selectedChatAgentId ?: @""]) return;

  NSString* previousId = self.selectedChatAgentId ?: @"";
  NSInteger previousRow = [self chatProviderTableRowForAgentId:previousId];
  NSInteger selectedRow = tableView.selectedRow;
  self.selectedChatAgentId = agentId;

  NSMutableIndexSet* rowsToReload = [NSMutableIndexSet indexSet];
  if (previousRow >= 0) [rowsToReload addIndex:(NSUInteger)previousRow];
  if (selectedRow >= 0) [rowsToReload addIndex:(NSUInteger)selectedRow];
  if (rowsToReload.count > 0) {
    [tableView reloadDataForRowIndexes:rowsToReload columnIndexes:[NSIndexSet indexSetWithIndex:0]];
  }

  NSDictionary* pane = SnapshotPane(self.snapshot, self.selectedPaneId ?: @"chat");
  NSDictionary* selectedAgent = [self selectedChatAgentForPane:pane];
  [self refreshChatProviderBottomBarForPane:pane selectedAgent:selectedAgent];
  [self refreshChatDetailForAgent:selectedAgent];
}

- (void)refreshChatProviderBottomBarForPane:(NSDictionary*)pane
                              selectedAgent:(NSDictionary*)selectedAgent {
  FlippedView* listContainer = self.chatProviderListContainer;
  if (!listContainer) return;

  if (self.chatProviderBottomBar) {
    [self.chatProviderBottomBar removeFromSuperview];
    self.chatProviderBottomBar = nil;
  }

  NSArray<NSDictionary*>* agents = [self chatAgentRowsForPane:pane];
  CGFloat innerWidth = listContainer.frame.size.width;
  CGFloat bottomBarHeight = 34.0;
  CGFloat containerHeight = listContainer.frame.size.height;
  NSString* selectedPreferenceId = ChatProviderPreferenceValue(selectedAgent);
  NSString* defaultId = [self defaultChatAgentIdForPane:pane];

  FlippedView* bottomBar = [[FlippedView alloc] initWithFrame:NSMakeRect(0, containerHeight - bottomBarHeight, innerWidth, bottomBarHeight)];
  bottomBar.wantsLayer = YES;
  bottomBar.layer.backgroundColor = SettingsListFooterBackgroundColorForView(listContainer).CGColor;

  [bottomBar addSubview:SettingsListFooterSeparator(innerWidth, listContainer)];

  // Prefer the highlighted provider when it is unconnected, mirroring the
  // selection-aware remove button; otherwise fall back to the first
  // unconnected provider so "+" still works when nothing actionable is selected.
  NSDictionary* connectTarget = nil;
  if (selectedAgent && !ChatProviderIsConnected(selectedAgent) && ActionPayloadForRow(selectedAgent)) {
    connectTarget = selectedAgent;
  } else {
    for (NSDictionary* agent in agents) {
      if (!ChatProviderIsConnected(agent) && ActionPayloadForRow(agent)) {
        connectTarget = agent;
        break;
      }
    }
  }

  CGFloat btnW = 30.0;
  CGFloat btnH = 26.0;
  CGFloat btnY = floor((bottomBarHeight - btnH) / 2.0) + 1.0;

  HoverableRowView* addWrap = [[HoverableRowView alloc] initWithFrame:NSMakeRect(2, btnY, btnW, btnH)];
  addWrap.wantsLayer = YES;
  addWrap.layer.cornerRadius = 4.0;
  NSButton* addProviderButton = [NSButton buttonWithTitle:@"+" target:self action:@selector(performNativeRowAction:)];
  addProviderButton.bordered = NO;
  addProviderButton.font = [NSFont systemFontOfSize:17 weight:NSFontWeightRegular];
  addProviderButton.contentTintColor = [NSColor secondaryLabelColor];
  addProviderButton.enabled = connectTarget != nil;
  addProviderButton.frame = NSMakeRect(0, 0, btnW, btnH);
  if (connectTarget) {
    objc_setAssociatedObject(addProviderButton, kActionPayloadKey, ActionPayloadForRow(connectTarget), OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  }
  [addWrap addSubview:addProviderButton];
  [bottomBar addSubview:addWrap];

  HoverableRowView* removeWrap = [[HoverableRowView alloc] initWithFrame:NSMakeRect(2 + btnW, btnY, btnW, btnH)];
  removeWrap.wantsLayer = YES;
  removeWrap.layer.cornerRadius = 4.0;
  NSButton* removeButton = [NSButton buttonWithTitle:@"\u2013" target:self action:@selector(performNativeRowAction:)];
  removeButton.bordered = NO;
  removeButton.font = [NSFont systemFontOfSize:17 weight:NSFontWeightRegular];
  removeButton.contentTintColor = [NSColor secondaryLabelColor];
  NSDictionary* selectedDisconnectPayload = [self disconnectPayloadForAgent:selectedAgent];
  NSDictionary* selectedSecondaryPayload = NativeDictionary(DictionaryValue(selectedAgent, @"secondaryActionPayload"));
  removeButton.enabled = selectedDisconnectPayload != nil;
  removeButton.frame = NSMakeRect(0, 0, btnW, btnH);
  if (selectedDisconnectPayload) {
    objc_setAssociatedObject(removeButton, kActionPayloadKey, selectedDisconnectPayload, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  }
  [removeWrap addSubview:removeButton];
  [bottomBar addSubview:removeWrap];

  HoverableRowView* moreWrap = [[HoverableRowView alloc] initWithFrame:NSMakeRect(innerWidth - btnW - 4, btnY, btnW, btnH)];
  moreWrap.wantsLayer = YES;
  moreWrap.layer.cornerRadius = 4.0;
  NSButton* moreButton = [NSButton buttonWithTitle:@"\u2026" target:self action:@selector(showChatAgentMenu:)];
  moreButton.bordered = NO;
  moreButton.font = [NSFont systemFontOfSize:17 weight:NSFontWeightRegular];
  moreButton.contentTintColor = [NSColor secondaryLabelColor];
  moreButton.frame = NSMakeRect(0, 0, btnW, btnH);
  moreButton.enabled = selectedAgent != nil;
  objc_setAssociatedObject(moreButton, kActionPayloadKey, ActionPayloadForRow(selectedAgent), OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  objc_setAssociatedObject(moreButton, kChatDisconnectPayloadKey, selectedDisconnectPayload, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  objc_setAssociatedObject(moreButton, kChatMenuActionLabelKey, NativeString(DictionaryValue(selectedAgent, @"menuActionLabel"), @""), OBJC_ASSOCIATION_COPY_NONATOMIC);
  objc_setAssociatedObject(moreButton, kChatSecondaryPayloadKey, selectedSecondaryPayload, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  objc_setAssociatedObject(moreButton, kChatSecondaryActionLabelKey, NativeString(DictionaryValue(selectedAgent, @"secondaryActionLabel"), @""), OBJC_ASSOCIATION_COPY_NONATOMIC);
  objc_setAssociatedObject(moreButton, kChatDefaultPayloadKey, [self defaultSelectionPayloadForAgentId:selectedPreferenceId inPane:pane], OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  objc_setAssociatedObject(moreButton, kChatIsDefaultProviderKey, @(ChatProviderIsDefaultRow(selectedAgent, defaultId)), OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  objc_setAssociatedObject(moreButton, kChatIsConnectedProviderKey, @(ChatProviderIsConnected(selectedAgent)), OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  [moreWrap addSubview:moreButton];
  [bottomBar addSubview:moreWrap];

  [listContainer addSubview:bottomBar];
  self.chatProviderBottomBar = bottomBar;
}

- (void)addChatProviderListToContainer:(FlippedView*)listContainer
                                  pane:(NSDictionary*)pane
                         selectedAgent:(NSDictionary*)selectedAgent {
  CGFloat innerWidth = listContainer.frame.size.width;
  CGFloat bottomBarHeight = 34.0;
  CGFloat containerHeight = listContainer.frame.size.height;
  CGFloat listViewportHeight = containerHeight - bottomBarHeight;

  NSScrollView* scrollView = [[NSScrollView alloc] initWithFrame:NSMakeRect(0, 0, innerWidth, listViewportHeight)];
  scrollView.borderType = NSNoBorder;
  scrollView.hasVerticalScroller = NO;
  scrollView.hasHorizontalScroller = NO;
  scrollView.autohidesScrollers = YES;
  scrollView.drawsBackground = NO;
  scrollView.verticalScrollElasticity = NSScrollElasticityAutomatic;
  self.chatProviderListContainer = listContainer;
  [listContainer addSubview:scrollView];

  ChatProviderTableView* tableView = [[ChatProviderTableView alloc] initWithFrame:NSMakeRect(0, 0, innerWidth, listViewportHeight)];
  tableView.headerView = nil;
  tableView.delegate = self;
  tableView.dataSource = self;
  tableView.rowHeight = 49.0;
  tableView.intercellSpacing = NSMakeSize(0, 0);
  tableView.allowsMultipleSelection = NO;
  tableView.allowsEmptySelection = NO;
  tableView.selectionHighlightStyle = NSTableViewSelectionHighlightStyleNone;
  tableView.focusRingType = NSFocusRingTypeNone;
  tableView.usesAlternatingRowBackgroundColors = NO;
  tableView.backgroundColor = NSColor.clearColor;
  tableView.gridStyleMask = NSTableViewGridNone;
  if (@available(macOS 11.0, *)) {
    tableView.style = NSTableViewStylePlain;
  }

  NSTableColumn* column = [[NSTableColumn alloc] initWithIdentifier:kChatProviderTableColumnIdentifier];
  column.width = innerWidth;
  column.minWidth = innerWidth;
  column.maxWidth = innerWidth;
  column.resizingMask = NSTableColumnAutoresizingMask;
  [tableView addTableColumn:column];
  tableView.autoresizingMask = NSViewWidthSizable;
  scrollView.documentView = tableView;
  self.chatProviderTableView = tableView;

  [self reloadChatProviderTableForPane:pane selectedAgent:selectedAgent];
  [self refreshChatProviderBottomBarForPane:pane selectedAgent:selectedAgent];
}

- (CGFloat)addChatAuthLanesSection:(NSArray*)authLanes
                            startY:(CGFloat)y
                             width:(CGFloat)width
                          document:(NSView*)document {
  if (authLanes.count == 0) return y;

  CGFloat rowWidth = width - 16.0;
  for (NSUInteger index = 0; index < authLanes.count; index++) {
    NSDictionary* lane = NativeDictionary(authLanes[index]);
    if (!lane) continue;

    if (index > 0) {
      NSView* separator = [[NSView alloc] initWithFrame:NSMakeRect(8, y, rowWidth, 1.0)];
      separator.wantsLayer = YES;
      separator.layer.backgroundColor = SettingsSeparatorColorForView(document, 0.18).CGColor;
      [document addSubview:separator];
    }

    NSString* label = NativeString(DictionaryValue(lane, @"label"), @"");
    NSString* description = NativeString(DictionaryValue(lane, @"description"), ChatProviderStatusLabel(lane));
    NSString* status = ChatProviderStatusLabel(lane);
    NSString* detailText = description.length > 0 && ![description isEqualToString:status]
      ? [NSString stringWithFormat:@"%@ · %@", description, status]
      : status;
    NSString* buttonLabel = NativeString(DictionaryValue(lane, @"buttonLabel"), @"");
    NSString* buttonAccessoryLabel = NativeString(DictionaryValue(lane, @"buttonAccessoryLabel"), @"");
    NSString* apiKeyPlaceholder = NativeString(DictionaryValue(lane, @"apiKeyPlaceholder"), @"API key");
    NSString* apiKeySaveButtonLabel = NativeString(DictionaryValue(lane, @"apiKeySaveButtonLabel"), @"Save");
    NSDictionary* actionPayload = ActionPayloadForRow(lane);
    NSDictionary* buttonAccessoryPayload = NativeDictionary(DictionaryValue(lane, @"buttonAccessoryActionPayload"));
    NSDictionary* apiKeySavePayload = NativeDictionary(DictionaryValue(lane, @"apiKeySaveActionPayload"));
    id apiKeyEditableValue = DictionaryValue(lane, @"apiKeyEditable");
    BOOL apiKeyEditable = [apiKeyEditableValue respondsToSelector:@selector(boolValue)] && [apiKeyEditableValue boolValue] && apiKeySavePayload != nil;
    id buttonEnabledValue = DictionaryValue(lane, @"buttonEnabled");
    BOOL buttonEnabled = [buttonEnabledValue respondsToSelector:@selector(boolValue)] ? [buttonEnabledValue boolValue] : YES;
    NSString* buttonStyle = NativeString(DictionaryValue(lane, @"buttonStyle"), @"secondary");
    CGFloat buttonWidth = buttonLabel.length > 12 ? 132.0 : 96.0;
    BOOL hasAccessoryButton = buttonAccessoryLabel.length > 0 && buttonAccessoryPayload;
    CGFloat accessoryWidth = buttonAccessoryLabel.length > 10 ? 112.0 : 82.0;
    CGFloat totalButtonWidth = !apiKeyEditable && buttonLabel.length > 0
      ? buttonWidth + (hasAccessoryButton ? accessoryWidth + 8.0 : 0.0)
      : 0.0;
    CGFloat labelWidth = rowWidth - (totalButtonWidth > 0.0 ? totalButtonWidth + 14.0 : 0.0);
    CGFloat rowHeight = apiKeyEditable ? 126.0 : 56.0;

    NSTextField* labelField = [self makeChatLabel:label
                                             font:[NSFont systemFontOfSize:12 weight:NSFontWeightSemibold]
                                            color:[NSColor labelColor]
                                            frame:NSMakeRect(8, y + 5.0, labelWidth, 16.0)];
    [document addSubview:labelField];

    NSTextField* detailField = [self makeChatLabel:detailText
                                              font:[NSFont systemFontOfSize:11]
                                             color:[NSColor secondaryLabelColor]
                                             frame:NSMakeRect(8, y + 23.0, labelWidth, apiKeyEditable ? 15.0 : 28.0)];
    detailField.lineBreakMode = NSLineBreakByWordWrapping;
    detailField.maximumNumberOfLines = apiKeyEditable ? 1 : 2;
    detailField.usesSingleLineMode = apiKeyEditable;
    detailField.cell.wraps = !apiKeyEditable;
    [document addSubview:detailField];

    if (apiKeyEditable) {
      CGFloat saveButtonWidth = apiKeySaveButtonLabel.length > 8 ? 88.0 : 70.0;
      CGFloat nativeButtonVisualRightInset = 5.0;
      CGFloat textFieldFocusOutset = 4.0;
      CGFloat fieldX = 8.0 + textFieldFocusOutset;
      CGFloat fieldWidth = MAX(80.0, rowWidth - nativeButtonVisualRightInset - (textFieldFocusOutset * 2.0));
      NSSecureTextField* apiKeyField = [[NSSecureTextField alloc] initWithFrame:NSMakeRect(fieldX, y + 52.0, fieldWidth, 28.0)];
      apiKeyField.placeholderString = apiKeyPlaceholder;
      apiKeyField.font = [NSFont systemFontOfSize:13];
      apiKeyField.controlSize = NSControlSizeRegular;
      apiKeyField.bezelStyle = NSTextFieldRoundedBezel;
      apiKeyField.drawsBackground = YES;
      apiKeyField.target = self;
      apiKeyField.action = @selector(saveChatApiKeyFromTextField:);
      objc_setAssociatedObject(apiKeyField, kActionPayloadKey, apiKeySavePayload, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
      [document addSubview:apiKeyField];

      NSButton* saveButton = [NSButton buttonWithTitle:@"" target:self action:nil];
      saveButton.frame = NSMakeRect(width - saveButtonWidth - 8.0, y + 88.0, saveButtonWidth, 30.0);
      [self applyChatButtonStyle:@"secondary" title:apiKeySaveButtonLabel enabled:YES toButton:saveButton];
      saveButton.action = @selector(saveChatApiKeyFromButton:);
      objc_setAssociatedObject(saveButton, kActionPayloadKey, apiKeySavePayload, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
      objc_setAssociatedObject(saveButton, kChatApiKeyFieldKey, apiKeyField, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
      [document addSubview:saveButton];
    } else if (buttonLabel.length > 0 && actionPayload) {
      NSButton* button = [NSButton buttonWithTitle:@"" target:self action:nil];
      CGFloat buttonX = width - buttonWidth - 8.0;
      button.frame = NSMakeRect(buttonX, y + 14.0, buttonWidth, 28.0);
      [self applyChatButtonStyle:buttonStyle title:buttonLabel enabled:buttonEnabled toButton:button];
      objc_setAssociatedObject(button, kActionPayloadKey, actionPayload, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
      [document addSubview:button];

      if (hasAccessoryButton) {
        NSButton* accessoryButton = [NSButton buttonWithTitle:@"" target:self action:nil];
        accessoryButton.frame = NSMakeRect(buttonX - accessoryWidth - 8.0, y + 14.0, accessoryWidth, 28.0);
        [self applyChatButtonStyle:@"secondary" title:buttonAccessoryLabel enabled:YES toButton:accessoryButton];
        objc_setAssociatedObject(accessoryButton, kActionPayloadKey, buttonAccessoryPayload, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
        [document addSubview:accessoryButton];
      }
    }

    y += rowHeight;
  }

  return y + 8.0;
}

- (BOOL)chatAdvancedSetupHasAction:(NSDictionary*)advancedSetup {
  if (!advancedSetup) return NO;
  NSString* buttonLabel = NativeString(DictionaryValue(advancedSetup, @"buttonLabel"), @"");
  NSDictionary* actionPayload = ActionPayloadForRow(advancedSetup);
  return buttonLabel.length > 0 && actionPayload != nil;
}

- (void)addChatAdvancedSetupFooter:(NSDictionary*)advancedSetup
                              frame:(NSRect)frame
                          container:(NSView*)container {
  if (![self chatAdvancedSetupHasAction:advancedSetup]) return;

  NSString* label = NativeString(DictionaryValue(advancedSetup, @"label"), @"Advanced setup");
  NSString* buttonLabel = NativeString(DictionaryValue(advancedSetup, @"buttonLabel"), @"");
  NSDictionary* actionPayload = ActionPayloadForRow(advancedSetup);
  CGFloat buttonWidth = buttonLabel.length > 12 ? 132.0 : 104.0;
  CGFloat nativeButtonVisualRightInset = 5.0;
  CGFloat controlVisualRightX = frame.size.width - 8.0 - nativeButtonVisualRightInset;
  CGFloat labelWidth = MIN(MAX(buttonWidth, 140.0), MAX(0.0, frame.size.width - 16.0));
  CGFloat buttonX = frame.size.width - buttonWidth - 8.0;
  CGFloat buttonY = MAX(8.0, frame.size.height - 38.0);
  CGFloat labelX = controlVisualRightX - labelWidth;
  CGFloat labelY = MAX(8.0, buttonY - 30.0);

  NSTextField* labelField = [self makeChatLabel:label
                                           font:[NSFont systemFontOfSize:13 weight:NSFontWeightSemibold]
                                          color:[NSColor labelColor]
                                          frame:NSMakeRect(labelX, labelY, labelWidth, 18.0)];
  labelField.alignment = NSTextAlignmentRight;
  [container addSubview:labelField];

  NSButton* button = [NSButton buttonWithTitle:@"" target:self action:nil];
  button.frame = NSMakeRect(buttonX, buttonY, buttonWidth, 28.0);
  [self applyChatButtonStyle:@"secondary" title:buttonLabel enabled:YES toButton:button];
  objc_setAssociatedObject(button, kActionPayloadKey, actionPayload, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  [container addSubview:button];
}

- (void)addChatDetailForAgent:(NSDictionary*)agent
                      atFrame:(NSRect)frame
                    container:(NSView*)container {
  if (!agent) return;

  NSArray* authLanes = NativeArray(DictionaryValue(agent, @"authLanes")) ?: @[];
  NSDictionary* advancedSetup = NativeDictionary(DictionaryValue(agent, @"advancedSetup"));

  FlippedView* detail = [[FlippedView alloc] initWithFrame:frame];
  detail.wantsLayer = YES;
  detail.layer.backgroundColor = NSColor.clearColor.CGColor;
  [container addSubview:detail];

  BOOL hasAdvancedSetupFooter = [self chatAdvancedSetupHasAction:advancedSetup];
  CGFloat detailFooterHeight = hasAdvancedSetupFooter ? 84.0 : 0.0;
  CGFloat detailScrollHeight = MAX(0.0, frame.size.height - detailFooterHeight);
  NSScrollView* detailScrollView = [[NSScrollView alloc] initWithFrame:NSMakeRect(0, 0, frame.size.width, detailScrollHeight)];
  detailScrollView.borderType = NSNoBorder;
  detailScrollView.hasVerticalScroller = NO;
  detailScrollView.hasHorizontalScroller = NO;
  detailScrollView.autohidesScrollers = YES;
  detailScrollView.drawsBackground = NO;
  detailScrollView.verticalScrollElasticity = NSScrollElasticityAutomatic;

  FlippedView* detailDocument = [[FlippedView alloc] initWithFrame:NSMakeRect(0, 0, frame.size.width, detailScrollHeight)];
  detailDocument.wantsLayer = YES;
  detailDocument.layer.backgroundColor = NSColor.clearColor.CGColor;
  detailScrollView.documentView = detailDocument;
  [detail addSubview:detailScrollView];

  CGFloat y = 8.0;
  y = [self addChatAuthLanesSection:authLanes
                             startY:y
                              width:frame.size.width
                           document:detailDocument];

  [self addChatAdvancedSetupFooter:advancedSetup
                              frame:frame
                          container:detail];

  [detailDocument setFrameSize:NSMakeSize(frame.size.width, MAX(detailScrollHeight, y + 8.0))];
}

- (void)refreshChatDetailForAgent:(NSDictionary*)agent {
  FlippedView* detailContainer = self.chatDetailContainer;
  if (!detailContainer) return;

  for (NSView* subview in detailContainer.subviews.copy) {
    [subview removeFromSuperview];
  }

  [self addChatDetailForAgent:agent
                      atFrame:detailContainer.bounds
                    container:detailContainer];
}

- (CGFloat)addChatExtraRows:(NSArray*)extraRows
                    startY:(CGFloat)startY
                      width:(CGFloat)paneWidth {
  CGFloat extraY = startY;
  CGFloat extraPadding = 28.0;
  CGFloat extraRowHeight = 36.0;
  CGFloat extraCardPadH = 16.0;
  CGFloat extraContentWidth = paneWidth - (extraPadding * 2.0);

  NSMutableArray<NSDictionary*>* extraSections = [NSMutableArray array];
  NSMutableDictionary* currentExtraSection = nil;
  for (NSDictionary* row in extraRows) {
    NSString* kind = NativeString(row[@"kind"], @"info");
    if ([kind isEqualToString:@"section-header"]) {
      currentExtraSection = [@{
        @"title" : NativeString(row[@"label"], @""),
        @"rows" : [NSMutableArray array],
      } mutableCopy];
      [extraSections addObject:currentExtraSection];
    } else if (currentExtraSection) {
      [currentExtraSection[@"rows"] addObject:row];
    }
  }

  for (NSDictionary* section in extraSections) {
    NSString* title = NativeString(section[@"title"], @"");
    NSArray* sectionRows = section[@"rows"];
    if (sectionRows.count == 0) continue;

    if (title.length > 0) {
      NSTextField* header = [NSTextField labelWithString:title];
      header.font = [NSFont systemFontOfSize:13 weight:NSFontWeightSemibold];
      header.textColor = [NSColor secondaryLabelColor];
      header.frame = NSMakeRect(extraPadding, extraY, extraContentWidth, 16.0);
      [self.paneContainer addSubview:header];
      extraY += 22.0;
    }

    CGFloat cardHeight = extraRowHeight * sectionRows.count;
    NSView* card = [[NSView alloc] initWithFrame:NSMakeRect(extraPadding, extraY, extraContentWidth, cardHeight)];
    card.wantsLayer = YES;
    card.layer.backgroundColor = SettingsCardBackgroundColorForView(self.paneContainer).CGColor;
    card.layer.cornerRadius = 8.0;
    card.layer.borderColor = SettingsCardBorderColorForView(self.paneContainer).CGColor;
    card.layer.borderWidth = 1.0;
    [self.paneContainer addSubview:card];

    CGFloat rowY = 0.0;
    CGFloat innerWidth = extraContentWidth - (extraCardPadH * 2.0);
    for (NSUInteger i = 0; i < sectionRows.count; i++) {
      NSDictionary* row = sectionRows[i];
      NSString* label = NativeString(row[@"label"], @"");
      id checkboxValue = row[@"checkboxValue"];
      NSDictionary* actionPayload = ActionPayloadForRow(row);

      if (i > 0) {
        NSView* sep = [[NSView alloc] initWithFrame:NSMakeRect(extraCardPadH, rowY, innerWidth, 1.0)];
        sep.wantsLayer = YES;
        sep.layer.backgroundColor = SettingsSeparatorColorForView(self.paneContainer, 0.15).CGColor;
        [card addSubview:sep];
      }

      CGFloat centerY = rowY + floor((extraRowHeight - 18.0) / 2.0);
      NSTextField* labelField = [self makePrimaryLabel:label];
      labelField.frame = NSMakeRect(extraCardPadH, centerY, innerWidth - 30.0, 18.0);
      [card addSubview:labelField];

      if ([checkboxValue isKindOfClass:[NSNumber class]]) {
        NSButton* checkbox = [NSButton checkboxWithTitle:@"" target:self action:@selector(performNativeCheckboxAction:)];
        checkbox.state = [checkboxValue boolValue] ? NSControlStateValueOn : NSControlStateValueOff;
        objc_setAssociatedObject(checkbox, kActionPayloadKey, actionPayload, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
        checkbox.frame = NSMakeRect(extraContentWidth - extraCardPadH - 20.0, centerY, 20.0, 18.0);
        [card addSubview:checkbox];
      }

      rowY += extraRowHeight;
    }

    extraY += cardHeight + 12.0;
  }

  return extraY;
}

- (void)renderChatPane:(NSDictionary*)pane {
  @try {
    CGFloat paneWidth = self.paneContainer.bounds.size.width;
    CGFloat sidePadding = 28.0;
    CGFloat listWidth = 256.0;
    CGFloat detailX = sidePadding + listWidth + 16.0;
    CGFloat detailWidth = paneWidth - detailX - sidePadding;
    CGFloat paneHeight = MAX(self.scrollView.contentSize.height, 340.0);

    NSDictionary* selectedAgent = [self selectedChatAgentForPane:pane];

    FlippedView* listContainer = [[FlippedView alloc] initWithFrame:NSMakeRect(sidePadding, 20, listWidth, paneHeight - 28)];
    listContainer.wantsLayer = YES;
    listContainer.layer.backgroundColor = SettingsListBackgroundColorForView(self.paneContainer).CGColor;
    listContainer.layer.cornerRadius = 8.0;
    listContainer.layer.borderColor = SettingsListBorderColorForView(self.paneContainer).CGColor;
    listContainer.layer.borderWidth = 0.5;
    listContainer.layer.masksToBounds = YES;
    [self.paneContainer addSubview:listContainer];

    [self addChatProviderListToContainer:listContainer pane:pane selectedAgent:selectedAgent];

    FlippedView* detailContainer = [[FlippedView alloc] initWithFrame:NSMakeRect(detailX, 20, detailWidth, paneHeight - 28)];
    detailContainer.wantsLayer = YES;
    detailContainer.layer.backgroundColor = NSColor.clearColor.CGColor;
    self.chatDetailContainer = detailContainer;
    [self.paneContainer addSubview:detailContainer];
    [self refreshChatDetailForAgent:selectedAgent];

    NSArray* extraRows = NativeArray(DictionaryValue(pane, @"rows")) ?: @[];
    CGFloat contentHeight = paneHeight;
    if (extraRows.count > 0) {
      CGFloat extraY = [self addChatExtraRows:extraRows startY:paneHeight + 8.0 width:paneWidth];
      contentHeight = MAX(paneHeight, extraY + 16.0);
    }

    [self.paneContainer setFrameSize:NSMakeSize(paneWidth, contentHeight)];
  } @catch (NSException* exception) {
    NSLog(@"[macos-settings] renderChatPane exception: %@ %@", exception.name, exception.reason);
  }
}

- (BOOL)applyChatPaneSnapshotIfPossible:(NSDictionary*)pane {
  if (![NativeString(DictionaryValue(pane, @"kind"), @"") isEqualToString:@"chat"]) return NO;
  if (!self.chatProviderListContainer ||
      !self.chatProviderTableView ||
      !self.chatDetailContainer) {
    return NO;
  }

  if (self.selectedChatAgentId.length > 0 && ![self chatAgentWithId:self.selectedChatAgentId inPane:pane]) {
    self.selectedChatAgentId = nil;
  }

  NSDictionary* selectedAgent = [self selectedChatAgentForPane:pane];
  [self reloadChatProviderTableForPane:pane selectedAgent:selectedAgent];
  [self refreshChatProviderBottomBarForPane:pane selectedAgent:selectedAgent];
  [self refreshChatDetailForAgent:selectedAgent];
  return YES;
}

- (void)renderResilientChatPaneWithPlaceholder:(NSString*)placeholder
                                  popupEnabled:(BOOL)popupEnabled
                           defaultAgentOptions:(NSArray<NSDictionary*>*)defaultAgentOptions
                                     agentRows:(NSArray<NSDictionary*>*)agentRows {
  (void)placeholder;
  (void)popupEnabled;
  (void)defaultAgentOptions;
  (void)agentRows;
}
