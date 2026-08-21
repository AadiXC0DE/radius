#pragma mark - Rendering: Account

- (void)renderAccountPane:(NSDictionary*)pane {
  self.accountIdentityCard = nil;
  self.accountAppearanceCard = nil;
  self.accountIdentitySeparators = @[];
  self.appearancePopup = nil;
  NSArray<NSDictionary*>* fields = NativeArray(DictionaryValue(pane, @"fields")) ?: @[];
  NSArray<NSDictionary*>* rows = NativeArray(DictionaryValue(pane, @"rows")) ?: @[];
  NSDictionary* appearanceHeaderRow = RowWithId(rows, @"appearance-header");
  NSDictionary* appearanceRow = RowWithId(rows, @"theme-preference");
  CGFloat paneWidth = self.paneContainer.bounds.size.width;
  CGFloat cardWidth = 462.0;
  CGFloat cardX = floor((paneWidth - cardWidth) / 2.0);
  CGFloat cardY = 20.0;
  CGFloat rowHeight = 45.0;
  NSArray<NSString*>* fallbackLabels = @[ @"Name", @"Email", @"Password" ];
  NSArray<NSString*>* fallbackValues = @[ @"", @"", @"••••••••••••" ];
  NSArray<NSString*>* fallbackButtons = @[ @"", @"", @"Change..." ];
  NSUInteger rowCount = fields.count > 0 ? fields.count : fallbackLabels.count;
  CGFloat cardHeight = rowHeight * rowCount;
  CGFloat sidePadding = 12.0;
  CGFloat footerPadding = 20.0;
  CGFloat buttonWidth = 84.0;
  CGFloat buttonHeight = 24.0;
  CGFloat paneHeight = MAX(self.scrollView.contentSize.height, 330.0);
  CGFloat contentBottom = cardY + cardHeight;
  NSDictionary* signOutActionPayload = nil;
  BOOL hasAuthenticatedAccount = NO;
  NSMutableArray<NSView*>* identitySeparators = [NSMutableArray array];

  NSView* card = [[NSView alloc] initWithFrame:NSMakeRect(cardX, cardY, cardWidth, cardHeight)];
  card.wantsLayer = YES;
  card.layer.backgroundColor = SettingsCardBackgroundColorForView(self.paneContainer).CGColor;
  card.layer.cornerRadius = 6.0;
  card.layer.borderColor = SettingsCardBorderColorForView(self.paneContainer).CGColor;
  card.layer.borderWidth = 1.0;
  [self.paneContainer addSubview:card];
  self.accountIdentityCard = card;

  for (NSUInteger index = 0; index < rowCount; index++) {
    NSDictionary* field = index < fields.count ? fields[index] : @{};
    NSString* fallbackLabel = index < fallbackLabels.count ? fallbackLabels[index] : @"";
    NSString* fallbackValue = index < fallbackValues.count ? fallbackValues[index] : @"";
    NSString* fallbackButton = index < fallbackButtons.count ? fallbackButtons[index] : @"";
    NSString* label = NativeString(DictionaryValue(field, @"label"), fallbackLabel);
    NSString* value = NativeString(DictionaryValue(field, @"value"), fallbackValue);
    NSString* buttonLabel = NativeString(DictionaryValue(field, @"buttonLabel"), fallbackButton);
    NSDictionary* actionPayload = ActionPayloadForRow(field);
    if ([NativeString(DictionaryValue(field, @"id"), @"") isEqualToString:@"name"] && value.length > 0) {
      hasAuthenticatedAccount = YES;
    }
    if (actionPayload && [NativeString(actionPayload[@"type"], @"") isEqualToString:@"disconnect-workos-auth"]) {
      signOutActionPayload = actionPayload;
      buttonLabel = @"";
    }
    CGFloat rowY = cardHeight - ((index + 1) * rowHeight);
    CGFloat centerY = rowY + floor((rowHeight - 18.0) / 2.0);

    if (index > 0) {
      NSView* separator = [[NSView alloc] initWithFrame:NSMakeRect(sidePadding, rowY + rowHeight, cardWidth - (sidePadding * 2.0), 1.0)];
      separator.wantsLayer = YES;
      separator.layer.backgroundColor = SettingsSeparatorColorForView(self.paneContainer, 0.18).CGColor;
      [card addSubview:separator];
      [identitySeparators addObject:separator];
    }

    NSTextField* labelField = [self makePrimaryLabel:label];
    labelField.frame = NSMakeRect(sidePadding, centerY, 110.0, 18.0);
    [card addSubview:labelField];

    CGFloat valueRight = cardWidth - sidePadding;
    if (buttonLabel.length > 0) {
      NSButton* button = [self makeButton:buttonLabel action:@selector(performNativeRowAction:)];
      button.frame = NSMakeRect(cardWidth - sidePadding - buttonWidth, rowY + floor((rowHeight - buttonHeight) / 2.0), buttonWidth, buttonHeight);
      objc_setAssociatedObject(button, kActionPayloadKey, actionPayload ?: @{
        @"type" : @"noop",
        @"reason" : [NSString stringWithFormat:@"account-%@", NativeString(DictionaryValue(field, @"id"), label.lowercaseString)],
      },
        OBJC_ASSOCIATION_RETAIN_NONATOMIC);
      [card addSubview:button];
      valueRight = button.frame.origin.x - 10.0;
    }

    CGFloat valueX = sidePadding + 120.0;
    NSTextField* valueField = [self makeSecondaryLabel:value];
    valueField.alignment = NSTextAlignmentRight;
    valueField.lineBreakMode = NSLineBreakByTruncatingTail;
    valueField.frame = NSMakeRect(valueX, centerY, valueRight - valueX, 18.0);
    [card addSubview:valueField];
  }

  if (appearanceRow) {
    NSString* sectionTitle = NativeString(DictionaryValue(appearanceHeaderRow, @"label"), @"Appearance");
    NSString* label = NativeString(DictionaryValue(appearanceRow, @"label"), @"Appearance");
    NSString* value = NativeString(DictionaryValue(appearanceRow, @"value"), @"");
    NSArray<NSDictionary*>* menuOptions = MenuOptionsForRow(appearanceRow);
    CGFloat sectionY = cardY + cardHeight + 24.0;
    CGFloat settingsRowHeight = 36.0;
    CGFloat settingsCardY = sectionY + 24.0;
    CGFloat innerWidth = cardWidth - (sidePadding * 2.0);

    NSTextField* header = [NSTextField labelWithString:sectionTitle];
    header.font = [NSFont systemFontOfSize:13 weight:NSFontWeightSemibold];
    header.textColor = [NSColor secondaryLabelColor];
    header.frame = NSMakeRect(cardX, sectionY, cardWidth, 16.0);
    [self.paneContainer addSubview:header];

    NSView* settingsCard = [[NSView alloc] initWithFrame:NSMakeRect(cardX, settingsCardY, cardWidth, settingsRowHeight)];
    settingsCard.wantsLayer = YES;
    settingsCard.layer.backgroundColor = SettingsCardBackgroundColorForView(self.paneContainer).CGColor;
    settingsCard.layer.cornerRadius = 6.0;
    settingsCard.layer.borderColor = SettingsCardBorderColorForView(self.paneContainer).CGColor;
    settingsCard.layer.borderWidth = 1.0;
    [self.paneContainer addSubview:settingsCard];
    self.accountAppearanceCard = settingsCard;

    CGFloat centerY = floor((settingsRowHeight - 18.0) / 2.0);
    NSTextField* labelField = [self makePrimaryLabel:label];
    labelField.frame = NSMakeRect(sidePadding, centerY, innerWidth * 0.5, 18.0);
    [settingsCard addSubview:labelField];

    if (menuOptions.count > 0) {
      CGFloat popupWidth = MIN(210.0, MAX(132.0, innerWidth * 0.48));
      NSPopUpButton* popup = [[NSPopUpButton alloc] initWithFrame:NSMakeRect(cardWidth - sidePadding - popupWidth, centerY - 5.0, popupWidth, 26.0) pullsDown:NO];
      popup.target = self;
      popup.action = @selector(settingsPopupSelectionChanged:);
      popup.controlSize = NSControlSizeRegular;
      popup.font = [NSFont systemFontOfSize:13];
      popup.imagePosition = NSImageLeft;
      popup.imageScaling = NSImageScaleProportionallyDown;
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
        NSImage* itemImage = [self settingsMenuIconImageForOption:option label:optionLabel];
        if (itemImage) {
          item.image = itemImage;
        }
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
      for (NSMenuItem* item in popup.itemArray) {
        item.state = NSControlStateValueOff;
      }

      [settingsCard addSubview:popup];
      self.appearancePopup = popup;
    } else if (value.length > 0) {
      NSTextField* valueField = [self makeSecondaryLabel:value];
      valueField.alignment = NSTextAlignmentRight;
      valueField.lineBreakMode = NSLineBreakByTruncatingTail;
      CGFloat valueX = sidePadding + innerWidth * 0.5 + 8.0;
      valueField.frame = NSMakeRect(valueX, centerY, cardWidth - sidePadding - valueX, 18.0);
      [settingsCard addSubview:valueField];
    }

    contentBottom = settingsCardY + settingsRowHeight;
  }

  paneHeight = MAX(paneHeight, contentBottom + 36.0);

  if (hasAuthenticatedAccount) {
    NSButton* signOutButton = [self makeButton:@"Sign Out" action:@selector(performNativeRowAction:)];
    signOutButton.frame = NSMakeRect(
      cardX + cardWidth - buttonWidth,
      paneHeight - footerPadding - buttonHeight,
      buttonWidth,
      buttonHeight);
    objc_setAssociatedObject(signOutButton, kActionPayloadKey, signOutActionPayload ?: @{
      @"type" : @"disconnect-workos-auth",
    },
      OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    [self.paneContainer addSubview:signOutButton];
  }

  self.accountIdentitySeparators = identitySeparators;
  [self.paneContainer setFrameSize:NSMakeSize(paneWidth, paneHeight)];
}

- (void)refreshAccountAppearanceSurfaces {
  if (self.accountIdentityCard) {
    self.accountIdentityCard.layer.backgroundColor = SettingsCardBackgroundColorForView(self.paneContainer).CGColor;
    self.accountIdentityCard.layer.borderColor = SettingsCardBorderColorForView(self.paneContainer).CGColor;
    self.accountIdentityCard.needsDisplay = YES;
  }
  if (self.accountAppearanceCard) {
    self.accountAppearanceCard.layer.backgroundColor = SettingsCardBackgroundColorForView(self.paneContainer).CGColor;
    self.accountAppearanceCard.layer.borderColor = SettingsCardBorderColorForView(self.paneContainer).CGColor;
    self.accountAppearanceCard.needsDisplay = YES;
  }
  for (NSView* separator in self.accountIdentitySeparators) {
    separator.layer.backgroundColor = SettingsSeparatorColorForView(self.paneContainer, 0.18).CGColor;
    separator.needsDisplay = YES;
  }
  self.appearancePopup.needsDisplay = YES;
  self.paneContainer.needsDisplay = YES;
  self.window.contentView.needsDisplay = YES;
}

- (void)selectAppearancePopupPreference:(NSString*)preference {
  if (!self.appearancePopup) return;
  NSString* title = [preference isEqualToString:@"dark"]
    ? @"Dark"
    : [preference isEqualToString:@"light"] ? @"Light" : @"System";
  [self.appearancePopup selectItemWithTitle:title];
  for (NSMenuItem* item in self.appearancePopup.itemArray) {
    item.state = NSControlStateValueOff;
  }
  self.appearancePopup.needsDisplay = YES;
}
