#pragma mark - Rendering: Fallback

- (void)renderFallbackPane:(NSDictionary*)pane {
  CGFloat width = self.paneContainer.bounds.size.width;
  CGFloat maxContentWidth = 400.0;
  CGFloat originX = MAX(40.0, floor((width - maxContentWidth) / 2.0));

  NSTextField* title = [self makePrimaryLabel:NativeString(pane[@"title"], @"Settings")];
  title.font = [NSFont systemFontOfSize:20 weight:NSFontWeightSemibold];
  title.frame = NSMakeRect(originX, 32.0, maxContentWidth, 26.0);

  NSTextField* desc = [self makeSecondaryLabel:NativeString(pane[@"description"], @"Open this pane in Radius to continue.")];
  desc.maximumNumberOfLines = 0;
  desc.preferredMaxLayoutWidth = maxContentWidth;
  desc.lineBreakMode = NSLineBreakByWordWrapping;
  desc.frame = NSMakeRect(originX, 66.0, maxContentWidth, 40.0);

  NSButton* fallback = [self makeButton:[NSString stringWithFormat:@"Open in Radius"] action:@selector(openElectronSectionFromButton:)];
  fallback.identifier = NativeString(pane[@"fallbackSection"], self.selectedPaneId ?: @"account");
  [fallback sizeToFit];
  fallback.frame = NSMakeRect(originX, 118.0, MAX(160.0, fallback.frame.size.width + 24.0), 28.0);

  [self.paneContainer addSubview:title];
  [self.paneContainer addSubview:desc];
  [self.paneContainer addSubview:fallback];

  [self.paneContainer setFrameSize:NSMakeSize(self.paneContainer.frame.size.width, 180.0)];
}

#pragma mark - Rendering: About

- (void)renderAboutPane:(NSDictionary*)pane {
  NSArray* rows = [pane[@"rows"] isKindOfClass:[NSArray class]] ? pane[@"rows"] : @[];
  CGFloat paneWidth = self.paneContainer.bounds.size.width;
  RadiusSettingsGroupView* hero = RadiusSettingsGroup(NSMakeRect(20,20,paneWidth-40,208),YES);
  [self.paneContainer addSubview:hero];
  NSString* version = NativeString(RowWithId(rows,@"app-version")[@"value"],@"");
  RadiusSettingsIntro(hero,NativeString(pane[@"heroTitle"],@"Radius"),version,@"about",@"globe");
  NSString* year = [NSString stringWithFormat:@"%ld",(long)[NSCalendar.currentCalendar component:NSCalendarUnitYear fromDate:NSDate.date]];
  NSTextField* copyright = RadiusSettingsNote([NSString stringWithFormat:@"© %@ Sandbox Technologies, Inc.",year],NSMakeRect(20,174,paneWidth-80,18));
  copyright.alignment = NSTextAlignmentCenter; [hero addSubview:copyright];
  CGFloat y = 258;
  RadiusSettingsGroupView* details = RadiusSettingsGroup(NSMakeRect(20,238,paneWidth-40,100),YES);
  [self.paneContainer addSubview:details];
  CGFloat labelWidth = 160;
  CGFloat gap = 8;
  CGFloat valueWidth = paneWidth-60-labelWidth-gap;
  CGFloat tableOriginX = 30;

  for (NSDictionary* row in rows) {
    NSString* kind = NativeString(row[@"kind"], @"info");
    NSString* label = NativeString(row[@"label"], @"");
    NSString* value = NativeString(row[@"value"], @"");
    NSString* buttonLabel = NativeString(row[@"buttonLabel"], @"");
    id buttonEnabledValue = DictionaryValue(row, @"buttonEnabled");
    BOOL buttonEnabled = [buttonEnabledValue respondsToSelector:@selector(boolValue)] ? [buttonEnabledValue boolValue] : YES;
    NSString* statusAccessory = NativeString(DictionaryValue(row, @"statusAccessory"), @"none");
    id reserveStatusAccessoryValue = DictionaryValue(row, @"reserveStatusAccessory");
    BOOL reserveStatusAccessory = [reserveStatusAccessoryValue respondsToSelector:@selector(boolValue)] ? [reserveStatusAccessoryValue boolValue] : NO;
    NSDictionary* actionPayload = ActionPayloadForRow(row);
    NSArray<NSDictionary*>* menuOptions = MenuOptionsForRow(row);

    if ([kind isEqualToString:@"section-header"]) {
      if (y > 80.0) y += 16.0;
      NSTextField* header = [NSTextField labelWithString:label];
      header.font = [NSFont systemFontOfSize:11 weight:NSFontWeightSemibold];
      header.textColor = [NSColor tertiaryLabelColor];
      header.alignment = NSTextAlignmentCenter;
      header.frame = NSMakeRect(0, y, paneWidth, 14.0);
      [self.paneContainer addSubview:header];
      y += 22.0;
      continue;
    }

    if (menuOptions.count > 0) {
      NSTextField* labelField = [NSTextField labelWithString:label];
      labelField.font = [NSFont systemFontOfSize:12];
      labelField.textColor = [NSColor secondaryLabelColor];
      labelField.alignment = NSTextAlignmentRight;
      labelField.frame = NSMakeRect(tableOriginX, y + 5.0, labelWidth, 16.0);
      [self.paneContainer addSubview:labelField];

      NSPopUpButton* popup = [[RadiusSettingsPopUpButton alloc] initWithFrame:NSMakeRect(tableOriginX + labelWidth + gap, y, valueWidth, 26.0) pullsDown:NO];
      popup.enabled = buttonEnabled;
      popup.identifier = [@"radius.settings." stringByAppendingString:NativeString(row[@"id"], @"")];
      popup.target = self;
      popup.action = @selector(settingsPopupSelectionChanged:);
      popup.controlSize = NSControlSizeRegular;
      popup.font = [NSFont systemFontOfSize:12];
      [popup removeAllItems];
      popup.menu.autoenablesItems = NO;
      if ([popup.menu respondsToSelector:@selector(setShowsStateColumn:)]) {
        [popup.menu setShowsStateColumn:NO];
      }

      NSInteger selectedIndex = -1;
      for (NSUInteger optionIndex = 0; optionIndex < menuOptions.count; optionIndex++) {
        NSDictionary* option = menuOptions[optionIndex];
        NSString* optionLabel = NativeString(DictionaryValue(option, @"label"), @"");
        if (optionLabel.length == 0) continue;
        [popup addItemWithTitle:optionLabel];
        NSMenuItem* item = popup.lastItem;
        item.toolTip = NativeString(option[@"description"], @"");
        NSDictionary* optionActionPayload = ActionPayloadForRow(option);
        if (optionActionPayload) {
          objc_setAssociatedObject(item, kActionPayloadKey, optionActionPayload, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
        }
        id selectedValue = DictionaryValue(option, @"selected");
        if (selectedIndex < 0 && [selectedValue respondsToSelector:@selector(boolValue)] && [selectedValue boolValue]) {
          selectedIndex = popup.numberOfItems - 1;
        }
      }

      if (selectedIndex >= 0) {
        [popup selectItemAtIndex:selectedIndex];
      } else if (value.length > 0) {
        [popup selectItemWithTitle:value];
      }

      [self.paneContainer addSubview:popup];
      y += 32.0;
      continue;
    }

    // Button row: render a centered button instead of label-value pair
    if (buttonLabel.length > 0) {
      NSButton* btn = [self makeButton:buttonLabel action:@selector(performNativeRowAction:)];
      btn.identifier = [@"radius.settings." stringByAppendingString:NativeString(row[@"id"], @"")];
      objc_setAssociatedObject(btn, kActionPayloadKey, actionPayload, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
      btn.enabled = buttonEnabled;
      [btn sizeToFit];
      CGFloat btnWidth = MAX(btn.frame.size.width + 24.0, 160.0);
      CGFloat accessorySize = 16.0;
      CGFloat accessoryGap = 8.0;
      BOOL hasStatusAccessory = ![statusAccessory isEqualToString:@"none"];
      BOOL shouldReserveStatusAccessory = reserveStatusAccessory || hasStatusAccessory;
      CGFloat groupWidth = btnWidth + (shouldReserveStatusAccessory ? accessoryGap + accessorySize : 0.0);
      CGFloat groupX = floor((paneWidth - groupWidth) / 2.0);
      btn.frame = NSMakeRect(groupX, y, btnWidth, 28.0);
      [self.paneContainer addSubview:btn];

      if ([statusAccessory isEqualToString:@"loading"]) {
        NSProgressIndicator* spinner = [[NSProgressIndicator alloc] initWithFrame:NSMakeRect(groupX + btnWidth + accessoryGap, y + 6.0, accessorySize, accessorySize)];
        spinner.style = NSProgressIndicatorStyleSpinning;
        spinner.controlSize = NSControlSizeSmall;
        spinner.indeterminate = YES;
        [spinner startAnimation:nil];
        [self.paneContainer addSubview:spinner];
      } else if ([statusAccessory isEqualToString:@"success"]) {
        NSRect accessoryFrame = NSMakeRect(groupX + btnWidth + accessoryGap, y + 6.0, accessorySize, accessorySize);
        NSImage* checkImage = [NSImage imageWithSystemSymbolName:@"checkmark.circle.fill" accessibilityDescription:@"Checked"];
        if (checkImage) {
          NSImageView* checkView = [[NSImageView alloc] initWithFrame:accessoryFrame];
          checkView.image = checkImage;
          checkView.imageScaling = NSImageScaleProportionallyDown;
          checkView.contentTintColor = [NSColor systemGreenColor];
          [self.paneContainer addSubview:checkView];
        } else {
          NSTextField* checkLabel = [NSTextField labelWithString:@"\u2713"];
          checkLabel.font = [NSFont systemFontOfSize:14 weight:NSFontWeightSemibold];
          checkLabel.textColor = [NSColor systemGreenColor];
          checkLabel.alignment = NSTextAlignmentCenter;
          checkLabel.frame = accessoryFrame;
          [self.paneContainer addSubview:checkLabel];
        }
      }

      y += 34.0;
      NSString* detail = NativeString(DictionaryValue(row, @"description"), @"");
      if (detail.length > 0) {
        CGFloat detailWidth = MIN(420.0, paneWidth - 80.0);
        NSTextField* detailField = [NSTextField wrappingLabelWithString:detail];
        detailField.identifier = [btn.identifier stringByAppendingString:@".detail"];
        detailField.font = [NSFont systemFontOfSize:12];
        detailField.textColor = [NSColor secondaryLabelColor];
        detailField.alignment = NSTextAlignmentCenter;
        detailField.preferredMaxLayoutWidth = detailWidth;
        detailField.selectable = YES;
        detailField.toolTip = detail;
        CGFloat detailHeight = ceil([detail boundingRectWithSize:NSMakeSize(detailWidth, CGFLOAT_MAX)
          options:NSStringDrawingUsesLineFragmentOrigin | NSStringDrawingUsesFontLeading
          attributes:@{NSFontAttributeName: detailField.font}
          context:nil].size.height) + 4.0;
        detailField.frame = NSMakeRect(floor((paneWidth - detailWidth) / 2.0), y, detailWidth, detailHeight);
        [self.paneContainer addSubview:detailField];
        y += detailHeight + 8.0;
      }
      continue;
    }

    NSTextField* labelField = [NSTextField labelWithString:label];
    labelField.font = [NSFont systemFontOfSize:12];
    labelField.textColor = [NSColor secondaryLabelColor];
    labelField.alignment = NSTextAlignmentRight;
    labelField.frame = NSMakeRect(tableOriginX, y, labelWidth, 16.0);
    [self.paneContainer addSubview:labelField];

    if (value.length > 0) {
      NSTextField* valueField = [NSTextField labelWithString:value];
      valueField.font = [NSFont systemFontOfSize:12];
      valueField.textColor = [NSColor labelColor];
      valueField.lineBreakMode = NSLineBreakByTruncatingTail;
      valueField.selectable = YES;
      valueField.frame = NSMakeRect(tableOriginX + labelWidth + gap, y, valueWidth, 16.0);
      [self.paneContainer addSubview:valueField];
    }

    y += 22.0;
  }

  y += 16.0;

  details.frame = NSMakeRect(20,238,paneWidth-40,MAX(44,y-238));

  [self.paneContainer setFrameSize:NSMakeSize(paneWidth, y)];
}

#pragma mark - View Factories (HIG-compliant)

- (NSTextField*)makePrimaryLabel:(NSString*)text {
  NSTextField* label = [NSTextField labelWithString:text ?: @""];
  label.font = [NSFont systemFontOfSize:13];
  label.textColor = [NSColor labelColor];
  label.lineBreakMode = NSLineBreakByTruncatingTail;
  return label;
}

- (NSTextField*)makeSecondaryLabel:(NSString*)text {
  NSTextField* label = [NSTextField labelWithString:text ?: @""];
  label.font = [NSFont systemFontOfSize:13];
  label.textColor = [NSColor secondaryLabelColor];
  return label;
}

- (NSButton*)makeButton:(NSString*)title action:(SEL)action {
  RadiusSettingsActionButton* button = [RadiusSettingsActionButton buttonWithTitle:title target:self action:action];
  button.bezelStyle = NSBezelStyleRounded;
  button.controlSize = NSControlSizeRegular;
  button.font = [NSFont systemFontOfSize:13];
  [button sizeToFit];
  return button;
}

- (NSButton*)makePrimaryActionButton:(NSString*)title action:(SEL)action {
  RadiusSettingsActionButton* button = [RadiusSettingsActionButton buttonWithTitle:title target:self action:action];
  button.prominent = YES;
  button.font = [NSFont systemFontOfSize:13 weight:NSFontWeightSemibold];
  [button sizeToFit];
  return button;
}

- (NSView*)profileSheetAppearanceSourceView {
  return self.window.contentView ?: self.paneContainer;
}

- (BOOL)profileSheetUsesDarkAppearance {
  return SettingsViewUsesDarkAppearance([self profileSheetAppearanceSourceView]);
}

- (NSColor*)profileSheetBackgroundColor {
  return [self profileSheetUsesDarkAppearance]
           ? [NSColor colorWithSRGBRed:0.168 green:0.143 blue:0.139 alpha:1.0]
           : [NSColor whiteColor];
}

- (NSColor*)profileSheetInputBackgroundColor {
  return [self profileSheetUsesDarkAppearance]
           ? [NSColor colorWithSRGBRed:0.244 green:0.218 blue:0.214 alpha:1.0]
           : HexColor(0xE9EEEE);
}

- (NSColor*)profileSheetInputBorderColor {
  return [self profileSheetUsesDarkAppearance]
           ? [[NSColor whiteColor] colorWithAlphaComponent:0.08]
           : [NSColor clearColor];
}

- (NSColor*)profileSheetPlaceholderColor {
  return [self profileSheetUsesDarkAppearance]
           ? [[NSColor whiteColor] colorWithAlphaComponent:0.42]
           : [NSColor placeholderTextColor];
}

- (NSColor*)profileSheetCancelRestingColor {
  return [self profileSheetUsesDarkAppearance]
           ? [[NSColor whiteColor] colorWithAlphaComponent:0.10]
           : HexColor(0xF4F4F5);
}

- (NSColor*)profileSheetCancelHoverColor {
  return [self profileSheetUsesDarkAppearance]
           ? [[NSColor whiteColor] colorWithAlphaComponent:0.15]
           : HexColor(0xE9E9EC);
}

- (NSColor*)profileSheetKeycapBackgroundColor {
  return [self profileSheetUsesDarkAppearance]
           ? [[NSColor whiteColor] colorWithAlphaComponent:0.12]
           : [NSColor whiteColor];
}

- (NSColor*)profileSheetKeycapTextColor {
  return [self profileSheetUsesDarkAppearance]
           ? [[NSColor whiteColor] colorWithAlphaComponent:0.54]
           : [NSColor tertiaryLabelColor];
}

- (NSView*)makeProfileSheetInputBackgroundWithFrame:(NSRect)frame {
  NSView* inputBackground = [[NSView alloc] initWithFrame:frame];
  inputBackground.wantsLayer = YES;
  inputBackground.layer.cornerRadius = 10.0;
  inputBackground.layer.backgroundColor = [self profileSheetInputBackgroundColor].CGColor;
  inputBackground.layer.borderColor = [self profileSheetInputBorderColor].CGColor;
  inputBackground.layer.borderWidth = [self profileSheetUsesDarkAppearance] ? 0.5 : 0.0;
  return inputBackground;
}

- (void)configureProfileSheetInput:(NSTextField*)input placeholder:(NSString*)placeholder {
  input.font = [NSFont systemFontOfSize:14];
  input.delegate = self;
  input.bordered = NO;
  input.bezeled = NO;
  input.focusRingType = NSFocusRingTypeNone;
  input.drawsBackground = NO;
  input.textColor = [NSColor labelColor];
  if (placeholder.length > 0) {
    input.placeholderAttributedString = [[NSAttributedString alloc]
      initWithString:placeholder
          attributes:@{
            NSFontAttributeName : input.font,
            NSForegroundColorAttributeName : [self profileSheetPlaceholderColor],
          }];
  }
}

- (NSView*)makeProfileSheetCancelControlWithFrame:(NSRect)frame {
  RadiusSettingsActionButton* button = [RadiusSettingsActionButton buttonWithTitle:@"Cancel" target:self action:@selector(cancelProfileSheet:)];
  button.frame = NSMakeRect(frame.origin.x,frame.origin.y,frame.size.width,RadiusSettingsControlHeight);
  button.keyEquivalent = @"\e"; return button;
}

- (void)adjustTrailingReturnGlyphForButton:(NSButton*)button baselineOffset:(CGFloat)baselineOffset {
  AdjustTrailingReturnGlyphForButton(button, baselineOffset);
}

- (NSDictionary*)currentProfilesPane {
  return SnapshotPane(self.snapshot, @"profiles");
}

- (NSDictionary*)currentSelectedProfileItem {
  return [self selectedProfileItemForPane:[self currentProfilesPane]];
}

- (void)closeProfileSheet {
  self.profileSheetSourceWindowId = nil;
  if (!self.profileSheet || !self.window) {
    self.profileSheet = nil;
    self.profileSheetInput = nil;
    self.profileSheetConfirmButton = nil;
    self.profileSheetMode = nil;
    self.profileSheetProfileItem = nil;
    return;
  }

  NSPanel* sheet = self.profileSheet;
  self.profileSheet = nil;
  self.profileSheetInput = nil;
  self.profileSheetConfirmButton = nil;
  self.profileSheetMode = nil;
  self.profileSheetProfileItem = nil;
  if ([sheet isKindOfClass:RadiusSettingsCardPanel.class]) [(RadiusSettingsCardPanel*)sheet dismissCard];
  else [self.window endSheet:sheet];
}

- (void)updateProfileSheetConfirmButtonState {
  if (!self.profileSheetConfirmButton) return;

  NSString* value = [self.profileSheetInput.stringValue stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
  NSString* selectedName = NativeString(DictionaryValue(self.profileSheetProfileItem, @"name"), @"");
  BOOL enabled = NO;

  if ([self.profileSheetMode isEqualToString:@"delete"]) {
    enabled = value.length > 0 && [value isEqualToString:selectedName];
  } else if ([self.profileSheetMode isEqualToString:@"rename"]) {
    enabled = value.length > 0 && ![value isEqualToString:selectedName];
  } else {
    enabled = value.length > 0;
  }

  self.profileSheetConfirmButton.enabled = enabled;
  self.profileSheetConfirmButton.alphaValue = 1.0;
}

- (NSPanel*)makeProfileSheetWithSize:(NSSize)size {
  NSPanel* sheet = [[RadiusSettingsCardPanel alloc] initWithContentRect:NSMakeRect(0, 0, size.width, size.height)
                                              styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskFullSizeContentView
                                                backing:NSBackingStoreBuffered
                                                  defer:NO];
  sheet.titleVisibility = NSWindowTitleHidden;
  sheet.titlebarAppearsTransparent = YES;
  sheet.movable = NO;
  sheet.releasedWhenClosed = NO;
  sheet.opaque = YES;
  sheet.appearance = self.window.appearance ?: self.window.effectiveAppearance;
  sheet.backgroundColor = [self profileSheetBackgroundColor];
  NSView* content = sheet.contentView;
  content.wantsLayer = YES;
  content.layer.backgroundColor = [self profileSheetBackgroundColor].CGColor;
  return sheet;
}

- (void)showCreateProfileSheet:(id)sender { [self showCreateProfilePage:sender]; }

- (void)showRenameProfileSheet:(id)sender {
  NSDictionary* profile = [self currentSelectedProfileItem];
  if (![profile[@"id"] length]) return;
  [self visitSettingsRoute:@{@"paneId":@"profiles",@"profileId":profile[@"id"]}];
  [self.window makeFirstResponder:self.profileNameField];
  [self.profileNameField selectText:nil];
}

- (void)showDeleteProfileSheet:(id)sender {
  NSDictionary* profileItem = [self currentSelectedProfileItem];
  NSString* profileId = NativeString(DictionaryValue(profileItem, @"id"), @"");
  NSString* profileName = NativeString(DictionaryValue(profileItem, @"name"), @"");
  NSArray<NSDictionary*>* items = [self profileItemsForPane:[self currentProfilesPane]];
  if (!self.window || profileId.length == 0 || items.count <= 1) return;
  [self closeProfileSheet];

  NSPanel* sheet = [self makeProfileSheetWithSize:NSMakeSize(455, 305)];
  NSView* content = sheet.contentView;

  NSTextField* title = [NSTextField wrappingLabelWithString:[NSString stringWithFormat:@"Are you sure you want to delete \"%@\"?", profileName]];
  title.font = [NSFont systemFontOfSize:16 weight:NSFontWeightBold];
  title.preferredMaxLayoutWidth = 407.0;
  title.frame = NSMakeRect(24, 222, 407, 42);
  [content addSubview:title];

  NSArray* spaces = NativeArray(profileItem[@"spaceNames"]);
  NSString* detail = spaces.count
    ? [NSString stringWithFormat:@"This Profile and its %lu %@ will be removed. Their tabs will close. Radius will stay open in a remaining Profile and Space. This cannot be undone.",
        (unsigned long)spaces.count, spaces.count == 1 ? @"Space" : @"Spaces"]
    : @"This Profile will be removed. Radius will stay open in a remaining Profile and Space. This action cannot be undone.";
  NSTextField* body = [NSTextField wrappingLabelWithString:detail];
  body.font = [NSFont systemFontOfSize:13.5];
  body.textColor = [NSColor secondaryLabelColor];
  body.preferredMaxLayoutWidth = 407.0;
  body.frame = NSMakeRect(24, 164, 407, 54);
  [content addSubview:body];

  NSTextField* prompt = [NSTextField wrappingLabelWithString:@"To continue deletion, type the name of the Profile here:"];
  prompt.font = [NSFont systemFontOfSize:13.5];
  prompt.frame = NSMakeRect(24, 136, 407, 20);
  [content addSubview:prompt];

  NSView* inputBackground = [self makeProfileSheetInputBackgroundWithFrame:NSMakeRect(24, 90, 407, 36)];
  [content addSubview:inputBackground];

  NSTextField* input = [[NSTextField alloc] initWithFrame:NSMakeRect(12, 8, 383, 20)];
  [self configureProfileSheetInput:input placeholder:profileName];
  input.accessibilityLabel = @"Profile name to confirm deletion";
  [inputBackground addSubview:input];

  [content addSubview:[self makeProfileSheetCancelControlWithFrame:NSMakeRect(175, 24, 112, 34)]];

  NSButton* confirmButton = [self makePrimaryActionButton:@"Delete Profile" action:@selector(confirmDeleteProfileSheet:)];
  confirmButton.frame = NSMakeRect(299, 24, 132, RadiusSettingsControlHeight);
  confirmButton.keyEquivalent = @"\r";
  [content addSubview:confirmButton];

  self.profileSheet = sheet;
  self.profileSheetInput = input;
  self.profileSheetConfirmButton = confirmButton;
  self.profileSheetMode = @"delete";
  self.profileSheetProfileItem = profileItem;
  [self updateProfileSheetConfirmButtonState];

  [(RadiusSettingsCardPanel*)sheet presentInWindow:self.window];
  [sheet makeFirstResponder:input];
  (void)sender;
}

- (NSMenu*)buildProfileContextMenuForItem:(NSDictionary*)profileItem {
  if (!profileItem) return nil;
  NSString* profileId = NativeString(DictionaryValue(profileItem, @"id"), @"");
  if (profileId.length == 0) return nil;

  BOOL isDefault = [DictionaryValue(profileItem, @"isDefault") respondsToSelector:@selector(boolValue)] && [DictionaryValue(profileItem, @"isDefault") boolValue];
  // Disable Delete when this is the only profile in the list — there must
  // always be at least one profile, matching the "−" button's enabled state.
  NSArray<NSDictionary*>* allProfiles = [self profileItemsForPane:[self currentProfilesPane]];
  BOOL deleteEnabled = allProfiles.count > 1;

  NSMenu* menu = [[NSMenu alloc] init];
  menu.autoenablesItems = NO;
  if (@available(macOS 14.0, *)) {
    menu.presentationStyle = NSMenuPresentationStyleRegular;
  }

  NSMenuItem* renameItem = [[NSMenuItem alloc] initWithTitle:@"Rename Profile" action:@selector(showRenameProfileSheet:) keyEquivalent:@""];
  renameItem.target = self;
  [menu addItem:renameItem];

  NSMenuItem* deleteItem = [[NSMenuItem alloc] initWithTitle:@"Delete Profile" action:@selector(showDeleteProfileSheet:) keyEquivalent:@""];
  deleteItem.target = self;
  deleteItem.enabled = deleteEnabled;
  [menu addItem:deleteItem];

  NSMenuItem* defaultItem = [[NSMenuItem alloc] initWithTitle:@"Make Default Profile" action:@selector(makeDefaultProfile:) keyEquivalent:@""];
  defaultItem.target = self;
  defaultItem.enabled = !isDefault;
  [menu addItem:defaultItem];

  return menu;
}

- (void)showProfilesMenu:(NSButton*)sender {
  NSMenu* menu = [self buildProfileContextMenuForItem:[self currentSelectedProfileItem]];
  if (!menu) return;
  RadiusSettingsPresentMenu(menu, sender);
}

// Right-click handler invoked by ProfileListRowView.menuForEvent:. We move
// the selected profile to the right-clicked row first so the menu actions
// (which read currentSelectedProfileItem) operate on the right one. The row
// rebuild that visually reflects the new selection happens implicitly when
// any of the menu actions later refresh the snapshot — we deliberately don't
// rebuild here so the row view that triggered the menu stays intact while
// AppKit displays the popup.
- (NSMenu*)menuForProfileRow:(ProfileListRowView*)row {
  id pid = objc_getAssociatedObject(row, kActionPayloadKey);
  NSString* profileId = [pid isKindOfClass:[NSString class]] ? (NSString*)pid : @"";
  if (profileId.length == 0) return nil;

  if (![profileId isEqualToString:self.selectedProfileId ?: @""]) {
    self.profileSelectionCleared = NO;
    self.selectedProfileId = profileId;
  }

  return [self buildProfileContextMenuForItem:[self currentSelectedProfileItem]];
}
