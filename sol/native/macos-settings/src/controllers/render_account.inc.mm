#pragma mark - Rendering: Account

- (void)renderAccountPane:(NSDictionary*)pane {
  NSArray<NSDictionary*>* fields = NativeArray(DictionaryValue(pane, @"fields")) ?: @[];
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
  NSDictionary* signOutActionPayload = nil;
  BOOL hasAuthenticatedAccount = NO;

  NSView* card = [[NSView alloc] initWithFrame:NSMakeRect(cardX, cardY, cardWidth, cardHeight)];
  card.wantsLayer = YES;
  card.layer.backgroundColor = SettingsCardBackgroundColorForView(self.paneContainer).CGColor;
  card.layer.cornerRadius = 6.0;
  card.layer.borderColor = SettingsCardBorderColorForView(self.paneContainer).CGColor;
  card.layer.borderWidth = 1.0;
  [self.paneContainer addSubview:card];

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

  [self.paneContainer setFrameSize:NSMakeSize(paneWidth, paneHeight)];
}
