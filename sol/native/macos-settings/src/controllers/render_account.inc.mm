#pragma mark - Rendering: Account

- (void)renderAccountPane:(NSDictionary*)pane {
  NSArray<NSDictionary*>* fields = NativeArray(DictionaryValue(pane, @"fields")) ?: @[];
  CGFloat paneWidth = self.paneContainer.bounds.size.width;
  CGFloat cardWidth = 462.0;
  CGFloat cardX = floor((paneWidth - cardWidth) / 2.0);
  CGFloat cardY = 20.0;
  CGFloat rowHeight = 45.0;
  CGFloat cardHeight = rowHeight * 3.0;
  CGFloat sidePadding = 12.0;
  CGFloat buttonWidth = 84.0;
  CGFloat buttonHeight = 24.0;

  NSView* card = [[NSView alloc] initWithFrame:NSMakeRect(cardX, cardY, cardWidth, cardHeight)];
  card.wantsLayer = YES;
  card.layer.backgroundColor = HexColor(0xE9E8EF).CGColor;
  card.layer.cornerRadius = 6.0;
  card.layer.borderColor = HexColor(0xDAD9E0).CGColor;
  card.layer.borderWidth = 1.0;
  [self.paneContainer addSubview:card];

  NSArray<NSString*>* fallbackLabels = @[ @"Name", @"Email", @"Password" ];
  NSArray<NSString*>* fallbackValues = @[ @"", @"", @"••••••••••••" ];
  NSArray<NSString*>* fallbackButtons = @[ @"Edit", @"Edit", @"Change..." ];
  for (NSUInteger index = 0; index < 3; index++) {
    NSDictionary* field = index < fields.count ? fields[index] : @{};
    NSString* label = NativeString(DictionaryValue(field, @"label"), fallbackLabels[index]);
    NSString* value = NativeString(DictionaryValue(field, @"value"), fallbackValues[index]);
    NSString* buttonLabel = NativeString(DictionaryValue(field, @"buttonLabel"), fallbackButtons[index]);
    NSDictionary* actionPayload = ActionPayloadForRow(field);
    CGFloat rowY = cardHeight - ((index + 1) * rowHeight);
    CGFloat centerY = rowY + floor((rowHeight - 18.0) / 2.0);

    if (index > 0) {
      NSView* separator = [[NSView alloc] initWithFrame:NSMakeRect(sidePadding, rowY + rowHeight, cardWidth - (sidePadding * 2.0), 1.0)];
      separator.wantsLayer = YES;
      separator.layer.backgroundColor = [[NSColor separatorColor] colorWithAlphaComponent:0.22].CGColor;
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

  [self.paneContainer setFrameSize:NSMakeSize(paneWidth, 330.0)];
}
