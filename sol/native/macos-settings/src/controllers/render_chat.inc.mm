#pragma mark - Rendering: Chat

- (void)ensureChatPaneView {
  if (!self.chatPaneView) {
    self.chatPaneView = [[FlippedView alloc] initWithFrame:NSMakeRect(0, 0, self.paneContainer.bounds.size.width, 240.0)];
    self.chatPaneView.autoresizingMask = NSViewWidthSizable;

    self.chatDefaultHeader = [NSTextField labelWithString:@"Inference Provider"];
    self.chatDefaultHeader.font = [NSFont systemFontOfSize:13 weight:NSFontWeightSemibold];
    self.chatDefaultHeader.textColor = HexColor(0x312D2D);
    [self.chatPaneView addSubview:self.chatDefaultHeader];

    self.chatDefaultPopup = [[NSPopUpButton alloc] initWithFrame:NSZeroRect pullsDown:NO];
    self.chatDefaultPopup.target = self;
    self.chatDefaultPopup.action = @selector(defaultChatAgentSelectionChanged:);
    self.chatDefaultPopup.bezelStyle = NSBezelStyleRounded;
    self.chatDefaultPopup.font = [NSFont systemFontOfSize:13 weight:NSFontWeightMedium];
    self.chatDefaultPopup.autoenablesItems = NO;
    self.chatDefaultPopup.imagePosition = NSImageLeft;
    self.chatDefaultPopup.imageScaling = NSImageScaleProportionallyDown;
    if ([self.chatDefaultPopup.menu respondsToSelector:@selector(setShowsStateColumn:)]) {
      [self.chatDefaultPopup.menu setShowsStateColumn:NO];
    }
    [self.chatPaneView addSubview:self.chatDefaultPopup];

    self.chatConnectHeader = [NSTextField labelWithString:@"Inference Providers"];
    self.chatConnectHeader.font = [NSFont systemFontOfSize:13 weight:NSFontWeightSemibold];
    self.chatConnectHeader.textColor = HexColor(0x312D2D);
    [self.chatPaneView addSubview:self.chatConnectHeader];

    self.chatAgentsGroup = [[FlippedView alloc] initWithFrame:NSZeroRect];
    self.chatAgentsGroup.wantsLayer = YES;
    self.chatAgentsGroup.layer.backgroundColor = HexColor(0xE9E8EF).CGColor;
    self.chatAgentsGroup.layer.cornerRadius = 10.0;
    self.chatAgentsGroup.layer.borderColor = HexColor(0xDCDBE2).CGColor;
    self.chatAgentsGroup.layer.borderWidth = 1.0;
    [self.chatPaneView addSubview:self.chatAgentsGroup];

    for (NSString* agentId in self.chatAgentOrder) {
      ChatAgentRowView* rowView = [[ChatAgentRowView alloc] initWithFrame:NSZeroRect];
      rowView.autoresizingMask = NSViewWidthSizable;
      rowView.actionButton.target = self;
      rowView.actionButton.action = @selector(performNativeRowAction:);
      [self.chatAgentsGroup addSubview:rowView];
      self.chatAgentRowViews[agentId] = rowView;
    }
  }

  if (self.chatPaneView.superview != self.paneContainer) {
    [self.paneContainer addSubview:self.chatPaneView];
  }
}

- (void)applyChatButtonStyle:(NSString*)style title:(NSString*)title enabled:(BOOL)enabled toButton:(NSButton*)button {
  if ([style isEqualToString:@"menu"]) {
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
    return;
  }

  button.title = title ?: @"";
  button.enabled = enabled;
  button.bordered = YES;
  button.bezelStyle = NSBezelStyleRounded;
  button.action = @selector(performNativeRowAction:);
  button.font =
    [style isEqualToString:@"secondary"]
      ? [NSFont systemFontOfSize:13]
      : [NSFont systemFontOfSize:13 weight:NSFontWeightSemibold];
  button.controlSize = NSControlSizeRegular;

  if (@available(macOS 11.0, *)) {
    if ([style isEqualToString:@"secondary"]) {
      button.bezelColor = nil;
      button.contentTintColor = enabled ? nil : HexColor(0x7B7474);
    } else {
      button.bezelColor = [NSColor systemBlueColor];
      button.contentTintColor = [NSColor whiteColor];
    }
  }
}

- (void)layoutChatPaneForRowCount:(NSUInteger)rowCount {
  CGFloat width = self.paneContainer.bounds.size.width;
  CGFloat originX = 16.0;
  CGFloat contentWidth = MAX(width - (originX * 2.0), 320.0);
  CGFloat y = 18.0;
  CGFloat rowHeight = 52.0;
  CGFloat buttonWidth = 104.0;
  CGFloat buttonHeight = 30.0;
  CGFloat menuButtonWidth = 28.0;
  CGFloat groupHeight = MAX(rowHeight, rowHeight * rowCount);

  self.chatDefaultHeader.frame = NSMakeRect(originX, y, contentWidth, 18.0);
  y += 24.0;
  self.chatDefaultPopup.frame = NSMakeRect(originX, y, contentWidth, 30.0);
  y += 48.0;
  self.chatConnectHeader.frame = NSMakeRect(originX, y, contentWidth, 18.0);
  y += 24.0;
  self.chatAgentsGroup.frame = NSMakeRect(originX, y, contentWidth, groupHeight);
  y += groupHeight + 8.0;
  self.chatPaneView.frame = NSMakeRect(0, 0, width, y);

  NSUInteger visibleIndex = 0;
  for (NSString* agentId in self.chatAgentOrder) {
    ChatAgentRowView* rowView = self.chatAgentRowViews[agentId];
    if (!rowView || rowView.hidden) continue;

    BOOL isMenuButton = !rowView.actionButton.bordered;
    CGFloat btnW = isMenuButton ? menuButtonWidth : buttonWidth;
    CGFloat btnH = isMenuButton ? menuButtonWidth : buttonHeight;
    CGFloat btnY = (rowHeight - btnH) / 2.0;

    CGFloat rowY = rowHeight * visibleIndex;
    rowView.frame = NSMakeRect(0, rowY, contentWidth, rowHeight);
    rowView.separator.frame = NSMakeRect(16.0, 0, contentWidth - 32.0, 1.0);
    rowView.iconPlate.frame = NSMakeRect(14.0, 12.0, 28.0, 28.0);
    rowView.labelField.frame = NSMakeRect(54.0, 17.0, MAX(120.0, contentWidth - buttonWidth - 80.0), 18.0);
    rowView.actionButton.frame = NSMakeRect(contentWidth - (btnW + 16.0), btnY, btnW, btnH);
    visibleIndex += 1;
  }
}

- (void)updateChatPaneState:(NSDictionary*)pane {
  NSDictionary* chat = NativeDictionary(DictionaryValue(pane, @"chat")) ?: @{};
  NSArray* defaultAgentOptionsRaw = NativeArray(DictionaryValue(chat, @"defaultAgentOptions")) ?: @[];
  NSArray* agentRowsRaw = NativeArray(DictionaryValue(chat, @"agentRows")) ?: @[];
  NSString* placeholder = NativeString(DictionaryValue(chat, @"placeholder"), @"No connected agents");
  self.chatDefaultHeader.stringValue = NativeString(DictionaryValue(chat, @"defaultHeaderLabel"), @"Inference Provider");
  self.chatConnectHeader.stringValue = NativeString(DictionaryValue(chat, @"connectHeaderLabel"), @"Inference Providers");
  id popupEnabledValue = DictionaryValue(chat, @"popupEnabled");
  BOOL popupEnabled = [popupEnabledValue respondsToSelector:@selector(boolValue)] ? [popupEnabledValue boolValue] : NO;

  NSMutableArray<NSDictionary*>* defaultAgentOptions = [NSMutableArray array];
  for (id optionValue in defaultAgentOptionsRaw) {
    NSDictionary* option = NativeDictionary(optionValue);
    if (option) [defaultAgentOptions addObject:option];
  }

  NSMutableDictionary<NSString*, NSDictionary*>* agentRowsById = [NSMutableDictionary dictionary];
  for (id agentValue in agentRowsRaw) {
    NSDictionary* agent = NativeDictionary(agentValue);
    NSString* agentId = NativeString(DictionaryValue(agent, @"id"), @"");
    if (agent && agentId.length > 0) {
      agentRowsById[agentId] = agent;
    }
  }

  [self.chatDefaultPopup removeAllItems];
  self.chatDefaultPopup.enabled = popupEnabled;

  if (!popupEnabled || defaultAgentOptions.count == 0) {
    [self.chatDefaultPopup addItemWithTitle:placeholder];
    NSMenuItem* placeholderItem = self.chatDefaultPopup.itemArray.firstObject;
    placeholderItem.enabled = NO;
  } else {
    BOOL selectedAny = NO;
    for (NSDictionary* option in defaultAgentOptions) {
      NSString* label = NativeString(DictionaryValue(option, @"label"), @"Agent");
      NSString* logoId = NativeString(DictionaryValue(option, @"logo"), NativeString(DictionaryValue(option, @"id"), @""));
      NSDictionary* actionPayload = ActionPayloadForRow(option);
      [self.chatDefaultPopup addItemWithTitle:label];
      NSMenuItem* item = self.chatDefaultPopup.lastItem;
      NSImage* itemImage = [self settingsMenuIconImageForAgentLogo:logoId label:label];
      if (itemImage) {
        item.image = itemImage;
      }
      objc_setAssociatedObject(item, kActionPayloadKey, actionPayload, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
      id selectedValue = DictionaryValue(option, @"selected");
      if ([selectedValue respondsToSelector:@selector(boolValue)] && [selectedValue boolValue]) {
        [self.chatDefaultPopup selectItem:item];
        selectedAny = YES;
      }
    }

    if (!selectedAny && self.chatDefaultPopup.numberOfItems > 0) {
      [self.chatDefaultPopup selectItemAtIndex:0];
    }
  }

  NSUInteger visibleRowCount = 0;
  for (NSString* agentId in self.chatAgentOrder) {
    ChatAgentRowView* rowView = self.chatAgentRowViews[agentId];
    NSDictionary* agent = agentRowsById[agentId];
    if (!rowView) continue;

    if (!agent) {
      rowView.hidden = YES;
      continue;
    }

    rowView.hidden = NO;
    NSString* label = NativeString(DictionaryValue(agent, @"label"), @"Agent");
    NSString* logoId = NativeString(DictionaryValue(agent, @"logo"), @"pi");
    id buttonLabelValue = DictionaryValue(agent, @"buttonLabel");
    NSString* buttonLabel = [buttonLabelValue isKindOfClass:[NSString class]] ? (NSString*)buttonLabelValue : @"Connect";
    NSString* buttonStyle = NativeString(DictionaryValue(agent, @"buttonStyle"), @"primary");
    id buttonEnabledValue = DictionaryValue(agent, @"buttonEnabled");
    BOOL buttonEnabled = [buttonEnabledValue respondsToSelector:@selector(boolValue)] ? [buttonEnabledValue boolValue] : YES;

    rowView.separator.hidden = visibleRowCount == 0;
    rowView.labelField.stringValue = label;
    rowView.iconPlate.layer.backgroundColor = AgentLogoPlateColor(logoId).CGColor;
    NSImage* agentImage = AgentLogoImage(logoId);
    rowView.iconView.image = agentImage;
    rowView.iconView.frame = AgentLogoFrame(logoId);
    if (buttonLabel.length == 0) {
      rowView.actionButton.hidden = YES;
    } else {
      rowView.actionButton.hidden = NO;
      [self applyChatButtonStyle:buttonStyle title:buttonLabel enabled:buttonEnabled toButton:rowView.actionButton];
      objc_setAssociatedObject(rowView.actionButton, kActionPayloadKey, ActionPayloadForRow(agent), OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    }

    visibleRowCount += 1;
  }

  [self layoutChatPaneForRowCount:MAX((NSUInteger)1, visibleRowCount)];

  // Render additional rows (Preferences section) below the agents group
  NSArray* extraRows = NativeArray(DictionaryValue(pane, @"rows")) ?: @[];
  CGFloat extraY = self.chatPaneView.frame.size.height;
  CGFloat extraPadding = 16.0;
  CGFloat extraRowHeight = 36.0;
  CGFloat extraCardPadH = 16.0;
  CGFloat extraWidth = self.paneContainer.bounds.size.width;
  CGFloat extraContentWidth = extraWidth - (extraPadding * 2.0);

  // Remove previously added extra views (identified by accessibilityIdentifier)
  for (NSView* sub in self.paneContainer.subviews.copy) {
    if ([sub.accessibilityIdentifier isEqualToString:@"chatExtraRow"]) [sub removeFromSuperview];
  }

  // Group extra rows by section headers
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
      header.accessibilityIdentifier = @"chatExtraRow";
      [self.paneContainer addSubview:header];
      extraY += 22.0;
    }

    CGFloat cardHeight = extraRowHeight * sectionRows.count;
    NSView* card = [[NSView alloc] initWithFrame:NSMakeRect(extraPadding, extraY, extraContentWidth, cardHeight)];
    card.wantsLayer = YES;
    card.layer.backgroundColor = HexColor(0xE9E8EF).CGColor;
    card.layer.cornerRadius = 10.0;
    card.layer.borderColor = HexColor(0xDCDBE2).CGColor;
    card.layer.borderWidth = 1.0;
    card.accessibilityIdentifier = @"chatExtraRow";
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
        sep.layer.backgroundColor = [[NSColor separatorColor] colorWithAlphaComponent:0.15].CGColor;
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

  [self.paneContainer setFrameSize:NSMakeSize(self.paneContainer.frame.size.width, MAX(self.chatPaneView.frame.size.height, extraY + 16.0))];
}

- (void)renderChatPane:(NSDictionary*)pane {
  @try {
    [self ensureChatPaneView];
    [self updateChatPaneState:pane];
  } @catch (NSException* exception) {
    NSLog(@"[macos-settings] renderChatPane exception: %@ %@", exception.name, exception.reason);
  }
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
