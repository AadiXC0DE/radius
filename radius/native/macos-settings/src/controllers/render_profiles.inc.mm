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

- (void)showProfilesList:(id)sender {
  [self visitSettingsRoute:@{@"paneId":@"profiles"}];
}

- (CGFloat)renderProfileRows:(NSArray*)rows atY:(CGFloat)y {
  FlippedView* parent = self.paneContainer;
  FlippedView* content = [[FlippedView alloc] initWithFrame:NSMakeRect(0,y-20,parent.bounds.size.width,0)];
  self.paneContainer = content; [self renderRowsPane:@{@"id":@"profiles",@"rows":rows}]; self.paneContainer = parent;
  [parent addSubview:content];
  CGFloat bottom = y;
  for (NSView* view in content.subviews) bottom = MAX(bottom,NSMaxY(view.frame)+content.frame.origin.y);
  return bottom;
}
- (void)showCreateProfilePage:(id)sender {
  [self visitSettingsRoute:@{@"paneId":@"profiles",@"profileDraft":@YES,@"draftName":@""}];
  [self.window makeFirstResponder:self.profileNameField];
}
- (void)cancelProfileDraft:(id)sender {
  [self.window makeFirstResponder:nil];
  if (self.navigationIndex > 0) [self settingsGoBack:nil]; else [self selectPane:@"profiles" emitAction:YES];
  // A cancelled draft is not a forward destination.
  while (self.navigationHistory.count > self.navigationIndex+1) [self.navigationHistory removeLastObject];
  [self rebuildPaneContent];
}
- (void)createProfileFromPage:(id)sender {
  NSString* name = [self.profileNameField.stringValue stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
  if (!self.creatingProfile || !name.length) return;
  NSMutableDictionary* payload = [@{@"type":@"create-profile",@"name":name} mutableCopy];
  NSNumber* source = NativeDictionary(self.snapshot[@"metadata"])[@"sourceWindowId"];
  if ([source isKindOfClass:NSNumber.class]) payload[@"sourceWindowId"] = source;
  [self cancelProfileDraft:nil]; EmitActionPayload(payload);
}
- (void)commitInlineProfileName:(NSTextField*)sender {
  if (self.creatingProfile) { self.profileDraftName = sender.stringValue; return; }
  NSString* profileId = objc_getAssociatedObject(sender,kActionPayloadKey);
  NSString* value = [sender.stringValue stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
  NSDictionary* item = nil;
  for (NSDictionary* candidate in [self profileItemsForPane:SnapshotPane(self.snapshot,@"profiles")]) if ([candidate[@"id"] isEqual:profileId]) item = candidate;
  if (!item) return;
  if (!value.length) { sender.stringValue = NativeString(item[@"name"],@""); return; }
  if ([value isEqual:sender.identifier]) return;
  sender.identifier = value;
  if (![value isEqual:item[@"name"]]) EmitActionPayload(@{@"type":@"rename-profile",@"profileId":profileId,@"name":value});
}
- (void)renderProfilesPane:(NSDictionary*)pane {
  CGFloat width = self.paneContainer.bounds.size.width;
  CGFloat cardWidth = width-40;
  NSArray* items = [self profileItemsForPane:pane];
  if (self.showingProfileDetail && !self.creatingProfile) {
    BOOL exists = NO;
    for (NSDictionary* item in items) if ([item[@"id"] isEqual:self.selectedProfileId]) exists = YES;
    if (!exists) self.showingProfileDetail = NO;
  }
  NSDictionary* selected = self.creatingProfile ? nil : [self selectedProfileItemForPane:pane];
  if (!self.creatingProfile) self.selectedProfileId = NativeString(selected[@"id"],@"");
  if (!selected && !self.creatingProfile) self.showingProfileDetail = NO;
  NSString* title = self.creatingProfile ? @"New Profile" : self.showingProfileDetail ? NativeString(selected[@"name"],@"Profile") : @"Profiles";
  NSString* subtitle = self.creatingProfile ? @"Separate browsing data, sign-ins and preferences." : self.showingProfileDetail ? ([selected[@"isDefault"] boolValue] ? @"Default profile" : @"Separate browsing data and preferences") : @"Separate browsing data, sign-ins and preferences.";
  CGFloat y = RadiusSettingsIntro(self.paneContainer,title,subtitle,@"profiles",@"person.crop.rectangle");
  if (!self.showingProfileDetail) {
    RadiusSettingsGroupView* list = RadiusSettingsGroup(NSMakeRect(20,y,cardWidth,44*(items.count+1)),YES); [self.paneContainer addSubview:list];
    CGFloat rowY = 0;
    for (NSDictionary* item in items) {
      NSString* profileId = NativeString(item[@"id"],@"");
      ProfileListRowView* row = [[ProfileListRowView alloc] initWithFrame:NSMakeRect(0,rowY,cardWidth,44)];
      row.target = self; row.action = @selector(profileRowMouseDown:); row.menuAction = @selector(menuForProfileRow:);
      objc_setAssociatedObject(row,kActionPayloadKey,profileId,OBJC_ASSOCIATION_COPY_NONATOMIC); [list addSubview:row];
      RadiusSettingsDisclosureButton* button = [RadiusSettingsDisclosureButton buttonWithTitle:NativeString(item[@"name"],@"Profile") target:self action:@selector(profileRowMouseDown:)];
      button.frame = row.bounds; button.symbol = @"person.crop.rectangle"; button.accessibilityLabel = button.title;
      objc_setAssociatedObject(button,kActionPayloadKey,profileId,OBJC_ASSOCIATION_COPY_NONATOMIC); [row addSubview:button];
      rowY += 44; [list addSubview:[[RadiusSettingsDividerView alloc] initWithFrame:NSMakeRect(10,rowY,cardWidth-20,0.5)]];
    }
    RadiusSettingsActionButton* add = [RadiusSettingsActionButton buttonWithTitle:@"＋  Add Profile" target:self action:@selector(showCreateProfilePage:)];
    add.accessibilityLabel = @"Add Profile"; add.plain = YES; add.frame = NSMakeRect(cardWidth-130,rowY+8,120,28); add.autoresizingMask = NSViewMinXMargin; [list addSubview:add];
    RadiusSettingsActionButton* import = [RadiusSettingsActionButton buttonWithTitle:@"Import Profile…" target:self action:@selector(performNativeRowAction:)];
    import.accessibilityLabel = @"Import Profile"; import.toolTip = @"Import a profile from another browser";
    import.plain = YES; import.frame = NSMakeRect(cardWidth-260,rowY+8,120,28); import.autoresizingMask = NSViewMinXMargin;
    objc_setAssociatedObject(import,kActionPayloadKey,@{@"type":@"import-chrome-profile"},OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    [list addSubview:import];
    y += list.frame.size.height+10;
    NSMutableArray* defaults = [NSMutableArray array];
    for (NSDictionary* item in items) [defaults addObject:@{@"id":item[@"id"],@"label":item[@"name"],@"selected":item[@"isDefault"] ?: @NO,@"actionPayload":@{@"type":@"set-default-profile",@"profileId":item[@"id"]}}];
    if (defaults.count) y = [self renderProfileRows:@[@{@"label":@"Default profile when creating a new space",@"menuOptions":defaults}] atY:y];
  } else {
    RadiusSettingsGroupView* identity = RadiusSettingsGroup(NSMakeRect(20,y,cardWidth,44),YES); [self.paneContainer addSubview:identity];
    NSTextField* label = [self makePrimaryLabel:@"Name"]; label.frame = NSMakeRect(10,13,180,18); [identity addSubview:label];
    RadiusSettingsInlineTextField* name = [[RadiusSettingsInlineTextField alloc] initWithFrame:NSMakeRect(cardWidth-190,9,180,26)];
    name.stringValue = self.creatingProfile ? self.profileDraftName ?: @"" : NativeString(selected[@"name"],@""); name.placeholderString = @"Profile name";
    name.identifier = name.stringValue; name.accessibilityLabel = @"Profile name"; name.target = self; name.action = @selector(commitInlineProfileName:); name.delegate = self;
    objc_setAssociatedObject(name,kActionPayloadKey,self.selectedProfileId ?: @"",OBJC_ASSOCIATION_COPY_NONATOMIC); [identity addSubview:name]; self.profileNameField = name;
    y += 54;
    y = [self renderProfileRows:@[@{@"label":@"Sign-ins",@"description":@"Browsing data and sign-ins are separate for each profile.",@"value":@"Separate"}] atY:y]+10;
    if (self.creatingProfile) {
      RadiusSettingsActionButton* cancel = [RadiusSettingsActionButton buttonWithTitle:@"Cancel" target:self action:@selector(cancelProfileDraft:)];
      cancel.frame = NSMakeRect(width-240,y+10,80,28); cancel.keyEquivalent = @"\e"; [self.paneContainer addSubview:cancel];
      RadiusSettingsActionButton* create = [RadiusSettingsActionButton buttonWithTitle:@"Create Profile" target:self action:@selector(createProfileFromPage:)];
      create.prominent = YES; create.frame = NSMakeRect(width-150,y+10,130,28); create.keyEquivalent = @"\r";
      create.enabled = [[name.stringValue stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet] length]>0;
      [self.paneContainer addSubview:create]; self.profileCreateButton = create; y += 48;
    } else {
      NSMutableArray* rows = [NSMutableArray array];
      for (NSDictionary* source in NativeArray(pane[@"rows"]) ?: @[]) {
        NSMutableDictionary* row = [source mutableCopy]; row[@"kind"] = @"disclosure"; row[@"leadingIcon"] = NativeString(row[@"value"],@"gearshape"); row[@"value"] = @"";
        NSMutableDictionary* payload = [ActionPayloadForRow(row) mutableCopy]; if (payload) { payload[@"profileId"] = self.selectedProfileId; row[@"actionPayload"] = payload; }
        [rows addObject:row];
      }
      y = [self renderProfileRows:rows atY:y]+10;
      RadiusSettingsGroupView* browsing = RadiusSettingsGroup(NSMakeRect(20,y,cardWidth,44),YES); [self.paneContainer addSubview:browsing];
      NSTextField* browsingLabel = [self makePrimaryLabel:@"Browsing data"]; browsingLabel.frame = NSMakeRect(10,13,200,18); [browsing addSubview:browsingLabel];
      NSButton* clear = [self makeButton:@"Clear…" action:@selector(openElectronSectionFromButton:)]; clear.identifier = @"profiles"; clear.frame = NSMakeRect(cardWidth-100,8,90,28); [browsing addSubview:clear]; y += 54;
      RadiusSettingsGroupView* deletion = RadiusSettingsGroup(NSMakeRect(20,y,cardWidth,54),YES); [self.paneContainer addSubview:deletion];
      NSTextField* deleteLabel = [self makePrimaryLabel:@"Delete Profile"]; deleteLabel.frame = NSMakeRect(10,9,cardWidth-120,18); [deletion addSubview:deleteLabel];
      [deletion addSubview:RadiusSettingsNote(@"Remove this profile and its browsing data.",NSMakeRect(10,27,cardWidth-120,17))];
      NSButton* remove = [self makeButton:@"Delete…" action:@selector(showDeleteProfileSheet:)]; remove.frame = NSMakeRect(cardWidth-100,13,90,28); remove.enabled = items.count>1; [deletion addSubview:remove]; y += 54;
      RadiusSettingsActionButton* more = [RadiusSettingsActionButton buttonWithTitle:@"•••" target:self action:@selector(showProfilesMenu:)]; more.plain = YES; more.accessibilityLabel = @"Profile options"; more.frame = NSMakeRect(width-48,12,28,28); [self.pageChrome addSubview:more];
    }
  }
  [self.paneContainer setFrameSize:NSMakeSize(width,MAX(self.settingsViewportSize.height,y+20))];
}

- (void)profileRowMouseDown:(NSView*)sender {
  // Whole-row disclosure and context menu share the same profile identity.
  id associatedProfileId = objc_getAssociatedObject(sender, kActionPayloadKey);
  NSString* profileId = [associatedProfileId isKindOfClass:[NSString class]] ? (NSString*)associatedProfileId : @"";
  if (profileId.length == 0) return;
  [self visitSettingsRoute:@{@"paneId":@"profiles",@"profileId":profileId}];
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
  NSPopover* popover = [[RadiusSettingsPopover alloc] init];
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
