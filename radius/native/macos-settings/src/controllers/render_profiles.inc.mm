#pragma mark - Rendering: Profiles

- (NSArray<NSDictionary*>*)profileItemsForPane:(NSDictionary*)pane {
  NSDictionary* profiles = NativeDictionary(DictionaryValue(pane, @"profiles")) ?: @{};
  return NativeArray(DictionaryValue(profiles, @"items")) ?: @[];
}

- (NSDictionary*)selectedProfileItemForPane:(NSDictionary*)pane {
  NSArray<NSDictionary*>* items = [self profileItemsForPane:pane];
  if (items.count == 0) {
    return nil;
  }

  if (self.profileSelectionCleared) {
    return nil;
  }

  NSString* snapshotSelectedProfileId = NativeString(
    DictionaryValue(DictionaryValue(self.snapshot, @"metadata"), @"profileId"),
    @"");
  NSString* preferredProfileId = self.selectedProfileId.length > 0 ? self.selectedProfileId : snapshotSelectedProfileId;

  for (NSDictionary* item in items) {
    if ([NativeString(DictionaryValue(item, @"id"), @"") isEqualToString:preferredProfileId]) {
      return item;
    }
  }

  for (NSDictionary* item in items) {
    if ([DictionaryValue(item, @"isSelected") respondsToSelector:@selector(boolValue)] && [DictionaryValue(item, @"isSelected") boolValue]) {
      return item;
    }
  }

  return items.firstObject;
}

- (void)renderProfilesPane:(NSDictionary*)pane {
  CGFloat paneWidth = self.paneContainer.bounds.size.width;
  CGFloat sidePadding = 28.0;
  CGFloat listWidth = 240.0;
  CGFloat detailX = sidePadding + listWidth + 16.0;
  CGFloat detailWidth = paneWidth - detailX - sidePadding;
  CGFloat paneHeight = MAX(self.scrollView.contentSize.height, 340.0);

  FlippedView* listContainer = [[FlippedView alloc] initWithFrame:NSMakeRect(sidePadding, 20, listWidth, paneHeight - 28)];
  listContainer.wantsLayer = YES;
  listContainer.layer.backgroundColor = SettingsListBackgroundColorForView(self.paneContainer).CGColor;
  listContainer.layer.cornerRadius = 8.0;
  listContainer.layer.borderColor = SettingsListBorderColorForView(self.paneContainer).CGColor;
  listContainer.layer.borderWidth = 0.5;
  listContainer.layer.masksToBounds = YES;
  [self.paneContainer addSubview:listContainer];

  NSArray<NSDictionary*>* profileItems = [self profileItemsForPane:pane];
  NSDictionary* selectedProfile = [self selectedProfileItemForPane:pane];
  self.selectedProfileId = NativeString(DictionaryValue(selectedProfile, @"id"), @"");

  // Fallback palette for legacy snapshots that don't carry `colorHex` per item.
  // Real palette comes from the snapshot's `panes.profiles.profiles.colorOptions`.
  NSArray* fallbackDotColors = @[
    [NSColor systemTealColor],
    [NSColor systemGreenColor],
    [NSColor darkGrayColor],
    [NSColor systemPinkColor],
  ];

  CGFloat innerWidth = listContainer.frame.size.width;
  CGFloat bottomBarHeight = 34.0;
  CGFloat containerHeight = listContainer.frame.size.height;
  CGFloat listViewportHeight = containerHeight - bottomBarHeight;

  NSColor* selectionBlue = HexColor(0x0076F9);
  NSColor* separatorGray = SettingsSeparatorColorForView(self.paneContainer, 0.18);
  BOOL hasSelectedProfile = selectedProfile != nil;

  NSScrollView* profilesListScrollView = [[NSScrollView alloc] initWithFrame:NSMakeRect(0, 0, innerWidth, listViewportHeight)];
  profilesListScrollView.borderType = NSNoBorder;
  profilesListScrollView.hasVerticalScroller = YES;
  profilesListScrollView.hasHorizontalScroller = NO;
  profilesListScrollView.autohidesScrollers = YES;
  profilesListScrollView.drawsBackground = NO;
  profilesListScrollView.scrollerStyle = NSScrollerStyleOverlay;
  [listContainer addSubview:profilesListScrollView];

  FlippedView* profilesListContent = [[FlippedView alloc] initWithFrame:NSMakeRect(0, 0, innerWidth, listViewportHeight)];
  profilesListContent.wantsLayer = YES;
  profilesListContent.layer.backgroundColor = SettingsListBackgroundColorForView(self.paneContainer).CGColor;
  profilesListScrollView.documentView = profilesListContent;

  CGFloat listY = 0.0;
  for (NSUInteger i = 0; i < profileItems.count; i++) {
    NSDictionary* item = profileItems[i];
    NSString* profileId = NativeString(DictionaryValue(item, @"id"), @"");
    NSString* name = NativeString(DictionaryValue(item, @"name"), @"Profile");
    BOOL isDefault = [DictionaryValue(item, @"isDefault") respondsToSelector:@selector(boolValue)] && [DictionaryValue(item, @"isDefault") boolValue];
    BOOL isSelected = [profileId isEqualToString:self.selectedProfileId ?: @""];
    CGFloat rowHeight = isDefault ? 44.0 : 32.0;

    ProfileListRowView* rowView = [[ProfileListRowView alloc] initWithFrame:NSMakeRect(0, listY, innerWidth, rowHeight)];
    rowView.wantsLayer = YES;
    rowView.target = self;
    rowView.action = @selector(profileRowMouseDown:);
    rowView.menuAction = @selector(menuForProfileRow:);
    objc_setAssociatedObject(rowView, kActionPayloadKey, profileId, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    if (isSelected) {
      rowView.layer.backgroundColor = selectionBlue.CGColor;
    }

    NSColor* textColor = isSelected ? [NSColor whiteColor] : [NSColor labelColor];

    PassthroughLabel* nameLabel = [[PassthroughLabel alloc] initWithFrame:NSMakeRect(12, isDefault ? 20 : 7, innerWidth - 48, 18)];
    nameLabel.editable = NO;
    nameLabel.selectable = NO;
    nameLabel.bordered = NO;
    nameLabel.bezeled = NO;
    nameLabel.drawsBackground = NO;
    nameLabel.stringValue = name;
    nameLabel.font = [NSFont systemFontOfSize:13 weight:(isSelected ? NSFontWeightSemibold : NSFontWeightRegular)];
    nameLabel.textColor = textColor;
    nameLabel.lineBreakMode = NSLineBreakByTruncatingTail;
    [rowView addSubview:nameLabel];

    if (isDefault) {
      PassthroughLabel* subtitleLabel = [[PassthroughLabel alloc] initWithFrame:NSMakeRect(12, 4, innerWidth - 48, 14)];
      subtitleLabel.editable = NO;
      subtitleLabel.selectable = NO;
      subtitleLabel.bordered = NO;
      subtitleLabel.bezeled = NO;
      subtitleLabel.drawsBackground = NO;
      subtitleLabel.stringValue = @"Default Profile";
      subtitleLabel.font = [NSFont systemFontOfSize:11];
      subtitleLabel.textColor = isSelected ? [[NSColor whiteColor] colorWithAlphaComponent:0.75] : [[NSColor labelColor] colorWithAlphaComponent:0.55];
      [rowView addSubview:subtitleLabel];
    }

    NSString* colorHex = NativeString(DictionaryValue(item, @"colorHex"), @"");
    NSColor* dotColor = colorHex.length > 0
                          ? HexStringColor(colorHex, fallbackDotColors[i % fallbackDotColors.count])
                          : fallbackDotColors[i % fallbackDotColors.count];
    // Same visual structure as the picker swatches: a transparent outer view
    // (only its border ring is visible when selected) with the actual colour
    // drawn as a smaller inset sublayer, leaving empty space between the
    // colour fill and any outer ring.
    const CGFloat dotOuterSize = 18.0;
    const CGFloat dotColorInset = 2.0;
    const CGFloat dotInnerSize = dotOuterSize - dotColorInset * 2;
    ProfileColorDotView* dot = [[ProfileColorDotView alloc] initWithFrame:NSMakeRect(innerWidth - 26 - 2, isDefault ? 13 : 7, dotOuterSize, dotOuterSize)];
    dot.wantsLayer = YES;
    dot.layer.cornerRadius = dotOuterSize / 2.0;
    dot.layer.backgroundColor = NSColor.clearColor.CGColor;
    dot.toolTip = @"Change profile color";
    dot.target = self;
    dot.action = @selector(showProfileColorPopover:);
    objc_setAssociatedObject(dot, kActionPayloadKey, profileId, OBJC_ASSOCIATION_RETAIN_NONATOMIC);

    CALayer* innerColor = [CALayer layer];
    innerColor.frame = NSMakeRect(dotColorInset, dotColorInset, dotInnerSize, dotInnerSize);
    innerColor.cornerRadius = dotInnerSize / 2.0;
    innerColor.backgroundColor = dotColor.CGColor;
    [dot.layer addSublayer:innerColor];

    // Selected row gets a white outline at the outer edge so the colour reads
    // as floating inside a halo against the blue selection background.
    if (isSelected) {
      dot.layer.borderColor = [NSColor whiteColor].CGColor;
      dot.layer.borderWidth = 1.5;
    }

    [rowView addSubview:dot];

    [profilesListContent addSubview:rowView];
    listY += rowHeight;

    if (i < profileItems.count - 1) {
      NSView* rowSeparator = [[NSView alloc] initWithFrame:NSMakeRect(12, listY, innerWidth - 24, 1)];
      rowSeparator.wantsLayer = YES;
      rowSeparator.layer.backgroundColor = separatorGray.CGColor;
      [profilesListContent addSubview:rowSeparator];
      listY += 1.0;
    }
  }

  if (listY < listViewportHeight) {
    ProfileListWhitespaceView* blankSpaceView = [[ProfileListWhitespaceView alloc] initWithFrame:NSMakeRect(0, listY, innerWidth, listViewportHeight - listY)];
    blankSpaceView.wantsLayer = YES;
    blankSpaceView.layer.backgroundColor = NSColor.clearColor.CGColor;
    blankSpaceView.target = self;
    blankSpaceView.action = @selector(profileListWhitespaceMouseDown:);
    [profilesListContent addSubview:blankSpaceView];
  }

  [profilesListContent setFrameSize:NSMakeSize(innerWidth, MAX(listY, listViewportHeight))];

  CGFloat bottomBarY = containerHeight - bottomBarHeight;
  FlippedView* bottomBar = [[FlippedView alloc] initWithFrame:NSMakeRect(0, bottomBarY, innerWidth, bottomBarHeight)];
  bottomBar.wantsLayer = YES;
  bottomBar.layer.backgroundColor = SettingsListFooterBackgroundColorForView(listContainer).CGColor;

  [bottomBar addSubview:SettingsListFooterSeparator(innerWidth, listContainer)];

  CGFloat btnW = 30.0;
  CGFloat btnH = 26.0;
  CGFloat btnY = floor((bottomBarHeight - btnH) / 2.0) + 1.0;

  HoverableRowView* addWrap = [[HoverableRowView alloc] initWithFrame:NSMakeRect(2, btnY, btnW, btnH)];
  addWrap.wantsLayer = YES;
  addWrap.layer.cornerRadius = 4.0;
  NSButton* addBtn = [NSButton buttonWithTitle:@"+" target:self action:@selector(showCreateProfileSheet:)];
  addBtn.bordered = NO;
  addBtn.font = [NSFont systemFontOfSize:17 weight:NSFontWeightRegular];
  addBtn.contentTintColor = [NSColor secondaryLabelColor];
  addBtn.frame = NSMakeRect(0, 0, btnW, btnH);
  [addWrap addSubview:addBtn];
  [bottomBar addSubview:addWrap];

  HoverableRowView* removeWrap = [[HoverableRowView alloc] initWithFrame:NSMakeRect(2 + btnW, btnY, btnW, btnH)];
  removeWrap.wantsLayer = YES;
  removeWrap.layer.cornerRadius = 4.0;
  NSButton* removeBtn = [NSButton buttonWithTitle:@"\u2013" target:self action:@selector(showDeleteProfileSheet:)];
  removeBtn.bordered = NO;
  removeBtn.font = [NSFont systemFontOfSize:17 weight:NSFontWeightRegular];
  removeBtn.contentTintColor = [NSColor secondaryLabelColor];
  removeBtn.enabled = profileItems.count > 1 && hasSelectedProfile;
  removeBtn.frame = NSMakeRect(0, 0, btnW, btnH);
  [removeWrap addSubview:removeBtn];
  [bottomBar addSubview:removeWrap];

  HoverableRowView* moreWrap = [[HoverableRowView alloc] initWithFrame:NSMakeRect(innerWidth - btnW - 4, btnY, btnW, btnH)];
  moreWrap.wantsLayer = YES;
  moreWrap.layer.cornerRadius = 4.0;
  NSButton* moreBtn = [NSButton buttonWithTitle:@"\u2026" target:self action:@selector(showProfilesMenu:)];
  moreBtn.bordered = NO;
  moreBtn.font = [NSFont systemFontOfSize:17 weight:NSFontWeightRegular];
  moreBtn.contentTintColor = [NSColor secondaryLabelColor];
  moreBtn.enabled = hasSelectedProfile;
  moreBtn.frame = NSMakeRect(0, 0, btnW, btnH);
  [moreWrap addSubview:moreBtn];
  [bottomBar addSubview:moreWrap];

  [listContainer addSubview:bottomBar];

  ProfileListWhitespaceView* detailBackground = [[ProfileListWhitespaceView alloc] initWithFrame:NSMakeRect(detailX, 20, detailWidth, paneHeight - 28)];
  detailBackground.wantsLayer = YES;
  detailBackground.layer.backgroundColor = NSColor.clearColor.CGColor;
  detailBackground.target = self;
  detailBackground.action = @selector(profileListWhitespaceMouseDown:);
  [self.paneContainer addSubview:detailBackground];

  NSArray* iconBgColors = @[
    [NSColor systemBlueColor],
    [NSColor systemYellowColor],
    [NSColor systemGreenColor],
    [NSColor systemOrangeColor],
  ];

  NSArray* rows = [pane[@"rows"] isKindOfClass:[NSArray class]] ? pane[@"rows"] : @[];
  CGFloat detailY = 20.0;

  for (NSUInteger ri = 0; ri < rows.count; ri++) {
    NSDictionary* row = rows[ri];
    NSString* label = NativeString(row[@"label"], @"");
    NSString* sfSymbolName = NativeString(row[@"value"], @"gearshape");
    NSDictionary* actionPayload = ActionPayloadForRow(row);

    HoverableRowView* detailRow = [[HoverableRowView alloc] initWithFrame:NSMakeRect(detailX + 4, detailY, detailWidth - 4, 36)];
    detailRow.wantsLayer = YES;
    detailRow.layer.cornerRadius = 6.0;
    detailRow.alphaValue = hasSelectedProfile ? 1.0 : 0.58;
    if (actionPayload && hasSelectedProfile) {
      objc_setAssociatedObject(detailRow, kActionPayloadKey, actionPayload, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
      NSClickGestureRecognizer* detailRowClickRecognizer = [[NSClickGestureRecognizer alloc] initWithTarget:self action:@selector(profileDetailRowClicked:)];
      [detailRow addGestureRecognizer:detailRowClickRecognizer];
    }

    if (@available(macOS 11.0, *)) {
      NSColor* bgColor = hasSelectedProfile
                           ? iconBgColors[ri % iconBgColors.count]
                           : [iconBgColors[ri % iconBgColors.count] colorWithAlphaComponent:0.5];
      NSView* iconBg = [[NSView alloc] initWithFrame:NSMakeRect(8, 4, 28, 28)];
      iconBg.wantsLayer = YES;
      iconBg.layer.cornerRadius = 6.0;
      iconBg.layer.backgroundColor = bgColor.CGColor;
      [detailRow addSubview:iconBg];

      NSImage* icon = [NSImage imageWithSystemSymbolName:sfSymbolName accessibilityDescription:label];
      if (icon) {
        NSImageView* iconView = [[NSImageView alloc] initWithFrame:NSMakeRect(4, 4, 20, 20)];
        iconView.image = icon;
        iconView.contentTintColor = [NSColor whiteColor];
        [iconBg addSubview:iconView];
      }
    }

    NSTextField* labelField = [NSTextField labelWithString:label];
    labelField.font = [NSFont systemFontOfSize:13];
    labelField.textColor = hasSelectedProfile ? [NSColor labelColor] : [NSColor secondaryLabelColor];
    labelField.frame = NSMakeRect(44, 10, detailWidth - 100, 18);
    [detailRow addSubview:labelField];

    if (@available(macOS 11.0, *)) {
      NSImage* arrow = [NSImage imageWithSystemSymbolName:@"arrow.up.forward" accessibilityDescription:@""];
      if (arrow) {
        NSImageView* arrowView = [[NSImageView alloc] initWithFrame:NSMakeRect(detailRow.frame.size.width - 24, 12, 12, 12)];
        arrowView.image = arrow;
        arrowView.contentTintColor = [NSColor tertiaryLabelColor];
        [detailRow addSubview:arrowView];
      }
    }

    [self.paneContainer addSubview:detailRow];
    detailY += 40.0;
  }

  NSButton* clearBtn = [self makeButton:@"Clear Browsing Data\u2026" action:@selector(openElectronSectionFromButton:)];
  clearBtn.identifier = @"profiles";
  [clearBtn sizeToFit];
  clearBtn.frame = NSMakeRect(
    detailX + detailWidth - clearBtn.frame.size.width - 32,
    paneHeight - 44,
    clearBtn.frame.size.width + 16,
    28);
  clearBtn.enabled = hasSelectedProfile;
  clearBtn.alphaValue = hasSelectedProfile ? 1.0 : 0.58;
  [self.paneContainer addSubview:clearBtn];

  [self.paneContainer setFrameSize:NSMakeSize(paneWidth, paneHeight)];
}

- (void)profileRowMouseDown:(NSView*)sender {
  // The row view's mouseDown fires this. If the user clicked the colour dot,
  // the dot's own mouseDown ran first and consumed the event — we never
  // reach this method in that case, so no extra guard is needed. Clicks on
  // labels (NSTextField) or empty padding inside the row do bubble up here
  // because labels don't override mouseDown to consume it.
  id associatedProfileId = objc_getAssociatedObject(sender, kActionPayloadKey);
  NSString* profileId = [associatedProfileId isKindOfClass:[NSString class]] ? (NSString*)associatedProfileId : @"";
  if (profileId.length == 0 || [profileId isEqualToString:self.selectedProfileId ?: @""]) return;
  self.profileSelectionCleared = NO;
  self.selectedProfileId = profileId;
  [self rebuildPaneContent];
}

- (void)profileListWhitespaceMouseDown:(NSView*)sender {
  (void)sender;
  if (self.profileSelectionCleared && (self.selectedProfileId ?: @"").length == 0) return;
  self.profileSelectionCleared = YES;
  self.selectedProfileId = @"";
  [self rebuildPaneContent];
}

- (void)profileDetailRowClicked:(NSGestureRecognizer*)sender {
  NSView* view = sender.view;
  if (!view) return;
  id associated = objc_getAssociatedObject(view, kActionPayloadKey);
  if (![associated isKindOfClass:[NSDictionary class]]) return;
  NSDictionary* payload = (NSDictionary*)associated;
  // Override the snapshot-baked profileId with the profile the user has
  // currently selected in the sidebar list. The snapshot's payload is
  // built once when the pane renders and uses the originally-passed
  // profileId, so without this rebind a click would always target the
  // wrong profile after the user clicks a different row in the sidebar.
  NSString* selectedProfileId = self.selectedProfileId ?: @"";
  if (selectedProfileId.length > 0) {
    NSMutableDictionary* updated = [payload mutableCopy];
    updated[@"profileId"] = selectedProfileId;
    payload = updated;
  }
  EmitActionPayload(payload);
}

#pragma mark - Profile colour picker

- (NSArray<NSDictionary*>*)profileColorOptions {
  NSDictionary* panes = NativeDictionary(DictionaryValue(self.snapshot, @"panes"));
  NSDictionary* profilesPane = NativeDictionary(DictionaryValue(panes, @"profiles"));
  NSDictionary* profilesData = NativeDictionary(DictionaryValue(profilesPane, @"profiles"));
  return NativeArray(DictionaryValue(profilesData, @"colorOptions")) ?: @[];
}

- (NSString*)currentColorIdForProfileId:(NSString*)profileId {
  NSDictionary* panes = NativeDictionary(DictionaryValue(self.snapshot, @"panes"));
  NSDictionary* profilesPane = NativeDictionary(DictionaryValue(panes, @"profiles"));
  NSDictionary* profilesData = NativeDictionary(DictionaryValue(profilesPane, @"profiles"));
  NSArray<NSDictionary*>* items = NativeArray(DictionaryValue(profilesData, @"items")) ?: @[];
  for (NSDictionary* item in items) {
    if ([NativeString(DictionaryValue(item, @"id"), @"") isEqualToString:profileId]) {
      return NativeString(DictionaryValue(item, @"colorId"), @"");
    }
  }
  return @"";
}

- (void)showProfileColorPopover:(NSView*)sender {
  if (![sender isKindOfClass:[NSView class]]) return;
  id payload = objc_getAssociatedObject(sender, kActionPayloadKey);
  NSString* profileId = [payload isKindOfClass:[NSString class]] ? (NSString*)payload : @"";
  if (profileId.length == 0) return;

  NSArray<NSDictionary*>* options = [self profileColorOptions];
  if (options.count == 0) return;

  NSString* currentColorId = [self currentColorIdForProfileId:profileId];

  // Lay out the swatches as a compact 4-column grid.
  const NSInteger columns = 4;
  const CGFloat swatchSize = 30.0;
  const CGFloat swatchGap = 8.0;
  const CGFloat horizontalPadding = 12.0;
  const CGFloat verticalPadding = 10.0;

  NSInteger rows = (NSInteger)((options.count + columns - 1) / columns);
  CGFloat contentWidth = horizontalPadding * 2 + columns * swatchSize + (columns - 1) * swatchGap;
  CGFloat contentHeight = verticalPadding * 2 + rows * swatchSize + (rows - 1) * swatchGap;

  FlippedView* contentView = [[FlippedView alloc] initWithFrame:NSMakeRect(0, 0, contentWidth, contentHeight)];

  for (NSUInteger i = 0; i < options.count; i++) {
    NSDictionary* option = options[i];
    NSString* colorId = NativeString(DictionaryValue(option, @"id"), @"");
    NSString* colorHex = NativeString(DictionaryValue(option, @"hex"), @"");
    NSString* label = NativeString(DictionaryValue(option, @"label"), colorId);
    if (colorId.length == 0 || colorHex.length == 0) continue;

    NSColor* swatchColor = HexStringColor(colorHex, [NSColor labelColor]);

    NSInteger col = (NSInteger)(i % columns);
    NSInteger row = (NSInteger)(i / columns);
    CGFloat x = horizontalPadding + col * (swatchSize + swatchGap);
    CGFloat y = verticalPadding + row * (swatchSize + swatchGap);

    NSButton* swatchButton = [NSButton buttonWithTitle:@"" target:self action:@selector(selectProfileColor:)];
    swatchButton.bordered = NO;
    swatchButton.bezelStyle = NSBezelStyleRegularSquare;
    swatchButton.frame = NSMakeRect(x, y, swatchSize, swatchSize);
    swatchButton.toolTip = label;
    swatchButton.wantsLayer = YES;
    swatchButton.layer.cornerRadius = swatchSize / 2.0;
    // Outer view is transparent — only the border ring is visible at the edge.
    // The actual colour lives in an inner sublayer that's inset so there's
    // empty space between the colour fill and the outer black border.
    swatchButton.layer.backgroundColor = NSColor.clearColor.CGColor;

    const CGFloat colorInset = 3.0;
    CGFloat innerSize = swatchSize - colorInset * 2;
    CALayer* innerColorLayer = [CALayer layer];
    innerColorLayer.frame = NSMakeRect(colorInset, colorInset, innerSize, innerSize);
    innerColorLayer.cornerRadius = innerSize / 2.0;
    innerColorLayer.backgroundColor = swatchColor.CGColor;
    [swatchButton.layer addSublayer:innerColorLayer];

    // Only the currently selected colour gets a border ring — unselected
    // swatches are just the bare colour circle floating in the popover.
    if ([colorId isEqualToString:currentColorId]) {
      swatchButton.layer.borderColor = [NSColor blackColor].CGColor;
      swatchButton.layer.borderWidth = 1.0;
    } else {
      swatchButton.layer.borderWidth = 0.0;
    }

    NSDictionary* actionPayload = @{
      @"type" : @"set-profile-color",
      @"profileId" : profileId,
      @"color" : colorId,
    };
    objc_setAssociatedObject(swatchButton, kActionPayloadKey, actionPayload, OBJC_ASSOCIATION_RETAIN_NONATOMIC);

    [contentView addSubview:swatchButton];
  }

  NSViewController* viewController = [[NSViewController alloc] init];
  viewController.view = contentView;

  [self.profileColorPopover performClose:nil];
  NSPopover* popover = [[NSPopover alloc] init];
  popover.behavior = NSPopoverBehaviorTransient;
  popover.animates = YES;
  popover.contentViewController = viewController;
  popover.contentSize = NSMakeSize(contentWidth, contentHeight);
  popover.delegate = self;
  self.profileColorPopover = popover;
  self.profileColorPopoverProfileId = profileId;

  // Anchor the popover to the window's contentView (a view that never gets
  // rebuilt) instead of the dot itself. The dot is destroyed on every snapshot
  // refresh, which would auto-close a transient popover anchored to it. With
  // contentView as the positioningView we can update positioningRect after
  // each rebuild to track wherever the new dot is — NSPopover repositions
  // in place, so there's no close/reopen flicker.
  NSView* anchorView = self.window.contentView;
  NSRect anchorRect;
  NSRectEdge edge;
  if (anchorView) {
    anchorRect = [sender convertRect:sender.bounds toView:anchorView];
    // contentView coords are non-flipped, so the *bottom* of the dot rect is
    // NSRectEdgeMinY — anchoring to that edge places the popover below the dot.
    edge = NSRectEdgeMinY;
  } else {
    anchorView = sender;
    anchorRect = sender.bounds;
    edge = NSRectEdgeMaxY;
  }
  self.profileColorPopoverAnchorView = anchorView;
  [popover showRelativeToRect:anchorRect ofView:anchorView preferredEdge:edge];
}

- (void)selectProfileColor:(NSButton*)sender {
  id payload = objc_getAssociatedObject(sender, kActionPayloadKey);
  if (![payload isKindOfClass:[NSDictionary class]]) return;
  // Emit the action — the snapshot refresh will rebuild the row and we'll
  // re-anchor the still-open popover to the new dot view in
  // -rebindOpenProfileColorPopoverIfNeeded. Until then, update the swatch
  // borders in place so the user immediately sees their selection move.
  NSString* selectedColorId = NativeString(DictionaryValue((NSDictionary*)payload, @"color"), @"");
  [self updateProfileColorSwatchBordersForSelectedColorId:selectedColorId];
  EmitActionPayload((NSDictionary*)payload);
}

- (void)updateProfileColorSwatchBordersForSelectedColorId:(NSString*)selectedColorId {
  NSView* contentView = self.profileColorPopover.contentViewController.view;
  if (!contentView) return;
  for (NSView* sub in contentView.subviews) {
    if (![sub isKindOfClass:[NSButton class]]) continue;
    id payload = objc_getAssociatedObject(sub, kActionPayloadKey);
    if (![payload isKindOfClass:[NSDictionary class]]) continue;
    NSString* colorId = NativeString(DictionaryValue((NSDictionary*)payload, @"color"), @"");
    BOOL isCurrent = [colorId isEqualToString:selectedColorId];
    sub.layer.borderColor = isCurrent ? [NSColor blackColor].CGColor : NULL;
    sub.layer.borderWidth = isCurrent ? 1.0 : 0.0;
  }
}

- (ProfileColorDotView*)findProfileColorDotForProfileId:(NSString*)profileId inView:(NSView*)parent {
  for (NSView* sub in parent.subviews) {
    if ([sub isKindOfClass:[ProfileColorDotView class]]) {
      id pid = objc_getAssociatedObject(sub, kActionPayloadKey);
      if ([pid isKindOfClass:[NSString class]] && [(NSString*)pid isEqualToString:profileId]) {
        return (ProfileColorDotView*)sub;
      }
    }
    ProfileColorDotView* found = [self findProfileColorDotForProfileId:profileId inView:sub];
    if (found) return found;
  }
  return nil;
}

- (void)rebindOpenProfileColorPopoverIfNeeded {
  if (self.profileColorPopoverProfileId.length == 0) return;
  if (!self.profileColorPopover || !self.profileColorPopover.shown) {
    self.profileColorPopover = nil;
    self.profileColorPopoverProfileId = nil;
    return;
  }

  ProfileColorDotView* dot = [self findProfileColorDotForProfileId:self.profileColorPopoverProfileId
                                                            inView:self.paneContainer];
  if (!dot) {
    // The selected profile is no longer visible (deleted, pane changed, etc.).
    [self.profileColorPopover performClose:nil];
    self.profileColorPopover = nil;
    self.profileColorPopoverProfileId = nil;
    return;
  }

  NSString* newColorId = [self currentColorIdForProfileId:self.profileColorPopoverProfileId];
  [self updateProfileColorSwatchBordersForSelectedColorId:newColorId];

  // Move the popover to track the freshly-rebuilt dot. Updating
  // positioningRect on a still-open popover repositions it in place — no
  // close/reopen, no flicker. The popover is anchored to contentView (set
  // up in -showProfileColorPopover:), so its positioningRect is in
  // contentView coordinates.
  NSView* anchorView = self.profileColorPopoverAnchorView ?: self.window.contentView;
  if (anchorView) {
    self.profileColorPopover.positioningRect = [dot convertRect:dot.bounds toView:anchorView];
  }
}

#pragma mark - NSPopoverDelegate

- (void)popoverDidClose:(NSNotification*)notification {
  if (notification.object == self.profileColorPopover) {
    self.profileColorPopover = nil;
    self.profileColorPopoverProfileId = nil;
    self.profileColorPopoverAnchorView = nil;
  }
  if (notification.object == self.chatAdvancedSetupHelpPopover) {
    self.chatAdvancedSetupHelpPopover = nil;
  }
}
