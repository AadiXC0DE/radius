#pragma mark - Rendering: Account

- (void)renderAccountPane:(NSDictionary*)pane {
  NSArray* fields = [pane[@"fields"] isKindOfClass:[NSArray class]] ? pane[@"fields"] : @[];
  CGFloat width = self.paneContainer.bounds.size.width;
  CGFloat maxContentWidth = 480.0;
  CGFloat originX = MAX(40.0, floor((width - maxContentWidth) / 2.0));
  CGFloat y = 28.0;

  for (NSDictionary* field in fields) {
    NSTextField* label = [self makeSecondaryLabel:[NSString stringWithFormat:@"%@", NativeString(field[@"label"], @"")]];
    label.alignment = NSTextAlignmentRight;
    label.frame = NSMakeRect(originX, y, 100.0, 18.0);

    NSTextField* value = [self makePrimaryLabel:NativeString(field[@"value"], @"")];
    value.frame = NSMakeRect(originX + 116.0, y, 200.0, 18.0);

    NSString* fieldId = NativeString(field[@"id"], @"");
    NSString* buttonTitle = [fieldId isEqualToString:@"password"] ? @"Change\u2026" : @"Edit\u2026";
    NSButton* btn = [self makeButton:buttonTitle action:@selector(openAccountPortalFromButton:)];
    btn.frame = NSMakeRect(originX + 340.0, y - 3.0, 100.0, 24.0);

    [self.paneContainer addSubview:label];
    [self.paneContainer addSubview:value];
    [self.paneContainer addSubview:btn];
    y += 30.0;
  }

  y += 8.0;
  NSButton* manage = [self makeButton:@"Manage Account" action:@selector(openAccountPortalFromButton:)];
  manage.frame = NSMakeRect(originX + 116.0, y, 140.0, 28.0);
  [self.paneContainer addSubview:manage];
  y += 40.0;

  NSArray* rows = [pane[@"rows"] isKindOfClass:[NSArray class]] ? pane[@"rows"] : @[];
  if (rows.count > 0) {
    CGFloat labelWidth = 140.0;
    CGFloat controlX = originX + labelWidth + 16.0;
    CGFloat maxContentWidth = 480.0;

    for (NSDictionary* row in rows) {
      NSString* kind = NativeString(row[@"kind"], @"info");
      NSString* rowLabel = NativeString(row[@"label"], @"");
      NSString* value = NativeString(row[@"value"], @"");
      NSString* buttonLabel = NativeString(row[@"buttonLabel"], @"");
      NSDictionary* actionPayload = ActionPayloadForRow(row);

      if ([kind isEqualToString:@"section-header"]) {
        if (y > 48.0) y += 12.0;
        NSTextField* header = [self makePrimaryLabel:rowLabel];
        header.font = [NSFont systemFontOfSize:13 weight:NSFontWeightSemibold];
        header.textColor = [NSColor secondaryLabelColor];
        header.frame = NSMakeRect(originX, y, maxContentWidth, 18.0);
        [self.paneContainer addSubview:header];
        y += 26.0;
        continue;
      }

      NSTextField* label = [self makeSecondaryLabel:rowLabel];
      label.alignment = NSTextAlignmentRight;
      label.frame = NSMakeRect(originX, y + 2.0, labelWidth, 18.0);
      [self.paneContainer addSubview:label];

      if (value.length > 0) {
        NSTextField* valueField = [self makePrimaryLabel:value];
        valueField.lineBreakMode = NSLineBreakByTruncatingTail;
        valueField.frame = NSMakeRect(controlX, y + 2.0, 200.0, 18.0);
        [self.paneContainer addSubview:valueField];
      }

      if (buttonLabel.length > 0) {
        NSButton* btn = [self makeButton:buttonLabel action:@selector(performNativeRowAction:)];
        objc_setAssociatedObject(btn, kActionPayloadKey, actionPayload, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
        btn.frame = NSMakeRect(originX + maxContentWidth - 100.0, y - 3.0, 100.0, 24.0);
        [self.paneContainer addSubview:btn];
      }

      y += 28.0;
    }
  }

  [self.paneContainer setFrameSize:NSMakeSize(self.paneContainer.frame.size.width, y + 24.0)];
}

#pragma mark - Rendering: Plan

- (void)renderPlanPane:(NSDictionary*)pane {
  CGFloat paneWidth = self.paneContainer.bounds.size.width;
  CGFloat paneHeight = self.scrollView.contentSize.height;

  // HIG: 16pt outer margins, 8pt grid for all internal spacing
  CGFloat margin = 16.0;
  CGFloat rowHeight = 28.0;
  CGFloat sectionGap = 24.0;

  // --- Image hero card on the left (half of the usable content width) ---
  CGFloat gap = 24.0;
  CGFloat availableWidth = paneWidth - margin * 2 - gap;
  CGFloat cardWidth = floor(availableWidth * 0.5);
  CGFloat cardHeight = paneHeight - margin * 2;
  CGFloat detailX = margin + cardWidth + gap;
  CGFloat detailWidth = paneWidth - detailX - margin;

  TiltAccountHeroImageView* heroCard = [[TiltAccountHeroImageView alloc] initWithFrame:NSMakeRect(margin, margin, cardWidth, cardHeight)];
  heroCard.image = AccountHeroImage(NSMakeSize(cardWidth, cardHeight));
  heroCard.imageScaling = NSImageScaleAxesIndependently;

  [self.paneContainer addSubview:heroCard];

  // --- Right side: user info + plan details ---
  NSArray* fields = [pane[@"fields"] isKindOfClass:[NSArray class]] ? pane[@"fields"] : @[];
  CGFloat labelWidth = 104.0;
  CGFloat labelGap = 16.0;
  CGFloat valueX = detailX + labelWidth + labelGap;
  CGFloat valueWidth = detailWidth - labelWidth - labelGap;
  CGFloat detailY = margin + 8.0;

  for (NSDictionary* field in fields) {
    NSString* fieldLabel = NativeString(field[@"label"], @"");
    NSString* fieldValue = NativeString(field[@"value"], @"");
    if (fieldValue.length == 0) continue;

    NSTextField* label = [self makeSecondaryLabel:fieldLabel];
    label.alignment = NSTextAlignmentLeft;
    label.frame = NSMakeRect(detailX, detailY, labelWidth, 18.0);
    [self.paneContainer addSubview:label];

    NSTextField* value = [self makePrimaryLabel:fieldValue];
    value.alignment = NSTextAlignmentRight;
    value.frame = NSMakeRect(valueX, detailY, valueWidth, 18.0);
    [self.paneContainer addSubview:value];

    detailY += rowHeight;
  }

  detailY += sectionGap;
  NSView* separator = [[NSView alloc] initWithFrame:NSMakeRect(detailX, detailY, detailWidth, 1.0)];
  separator.wantsLayer = YES;
  separator.layer.backgroundColor = [[NSColor separatorColor] CGColor];
  [self.paneContainer addSubview:separator];
  detailY += sectionGap;

  // Split rows into inline rows (before any section header) and card sections
  NSArray* rows = [pane[@"rows"] isKindOfClass:[NSArray class]] ? pane[@"rows"] : @[];
  NSMutableArray* inlineRows = [NSMutableArray array];
  NSMutableArray<NSDictionary*>* cardSections = [NSMutableArray array];
  NSDictionary* managePlanRow = nil;
  NSDictionary* logoutRow = nil;
  NSMutableDictionary* currentCardSection = nil;

  for (NSDictionary* row in rows) {
    NSString* rowId = NativeString(row[@"id"], @"");
    NSString* kind = NativeString(row[@"kind"], @"info");

    if ([rowId isEqualToString:@"manage-plan"] || [rowId isEqualToString:@"upgrade-plan"]) {
      managePlanRow = row;
      continue;
    }
    if ([rowId isEqualToString:@"logout"]) {
      logoutRow = row;
      continue;
    }

    if ([kind isEqualToString:@"section-header"]) {
      currentCardSection = [@{
        @"title" : NativeString(row[@"label"], @""),
        @"rows" : [NSMutableArray array],
      } mutableCopy];
      [cardSections addObject:currentCardSection];
    } else if (currentCardSection) {
      [currentCardSection[@"rows"] addObject:row];
    } else {
      [inlineRows addObject:row];
    }
  }

  // Render inline rows (plan name, etc.)
  for (NSDictionary* row in inlineRows) {
    NSString* rowLabel = NativeString(row[@"label"], @"");
    NSString* rowValue = NativeString(row[@"value"], @"");

    NSTextField* label = [self makeSecondaryLabel:rowLabel];
    label.alignment = NSTextAlignmentLeft;
    label.frame = NSMakeRect(detailX, detailY, labelWidth, 18.0);
    [self.paneContainer addSubview:label];

    if (rowValue.length > 0) {
      NSTextField* value = [self makePrimaryLabel:rowValue];
      value.alignment = NSTextAlignmentRight;
      value.frame = NSMakeRect(valueX, detailY, valueWidth, 18.0);
      [self.paneContainer addSubview:value];
    }

    detailY += rowHeight;
  }

  // Render account action buttons.
  if (managePlanRow || logoutRow) {
    CGFloat btnY = margin + cardHeight - 32.0;
    CGFloat rightEdge = detailX + detailWidth;

    if (managePlanRow) {
      NSString* buttonLabel = NativeString(managePlanRow[@"buttonLabel"], @"Manage Plan");
      NSDictionary* actionPayload = ActionPayloadForRow(managePlanRow);
      NSButton* btn = [self makeButton:buttonLabel action:@selector(performNativeRowAction:)];
      objc_setAssociatedObject(btn, kActionPayloadKey, actionPayload, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
      [btn sizeToFit];
      CGFloat btnWidth = MAX(btn.frame.size.width + 24.0, 120.0);
      btn.frame = NSMakeRect(rightEdge - btnWidth, btnY, btnWidth, 28.0);
      [self.paneContainer addSubview:btn];
      rightEdge -= btnWidth + 8.0;
    }

    if (logoutRow) {
      NSString* buttonLabel = NativeString(logoutRow[@"buttonLabel"], @"Logout");
      NSDictionary* actionPayload = ActionPayloadForRow(logoutRow);
      NSButton* btn = [self makeButton:buttonLabel action:@selector(performNativeRowAction:)];
      objc_setAssociatedObject(btn, kActionPayloadKey, actionPayload, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
      [btn sizeToFit];
      CGFloat btnWidth = MAX(btn.frame.size.width + 24.0, 82.0);
      btn.frame = NSMakeRect(rightEdge - btnWidth, btnY, btnWidth, 28.0);
      [self.paneContainer addSubview:btn];
    }
  }

  // Render card-style sections (Connections, etc.) on the right side below inline rows
  if (cardSections.count > 0) {
    CGFloat cardRowHeight = 36.0;
    CGFloat cardPaddingH = 16.0;
    CGFloat cardCornerRadius = 10.0;
    detailY += sectionGap;

    for (NSDictionary* section in cardSections) {
      NSString* title = NativeString(section[@"title"], @"");
      NSArray* sectionRows = section[@"rows"];
      if (sectionRows.count == 0) continue;

      // Section header
      if (title.length > 0) {
        NSTextField* header = [NSTextField labelWithString:title];
        header.font = [NSFont systemFontOfSize:13 weight:NSFontWeightSemibold];
        header.textColor = [NSColor secondaryLabelColor];
        header.frame = NSMakeRect(detailX, detailY, detailWidth, 16.0);
        [self.paneContainer addSubview:header];
        detailY += 24.0;
      }

      // Card background
      CGFloat sectionCardHeight = sectionRows.count * cardRowHeight;
      NSView* card = [[NSView alloc] initWithFrame:NSMakeRect(detailX, detailY, detailWidth, sectionCardHeight)];
      card.wantsLayer = YES;
      card.layer.backgroundColor = HexColor(0xE9E8EF).CGColor;
      card.layer.cornerRadius = cardCornerRadius;
      card.layer.borderColor = HexColor(0xDCDBE2).CGColor;
      card.layer.borderWidth = 1.0;
      [self.paneContainer addSubview:card];

      // Render rows inside card
      CGFloat cardRowY = 0.0;
      CGFloat innerWidth = detailWidth - (cardPaddingH * 2.0);

      for (NSUInteger i = 0; i < sectionRows.count; i++) {
        NSDictionary* sRow = sectionRows[i];
        NSString* sLabel = NativeString(sRow[@"label"], @"");
        NSString* sValue = NativeString(sRow[@"value"], @"");
        NSString* sBtnLabel = NativeString(sRow[@"buttonLabel"], @"");
        NSString* sBtnStyle = NativeString(sRow[@"buttonStyle"], @"");
        NSDictionary* sActionPayload = ActionPayloadForRow(sRow);

        if (i > 0) {
          NSView* sep = [[NSView alloc] initWithFrame:NSMakeRect(cardPaddingH, cardRowY, innerWidth, 1.0)];
          sep.wantsLayer = YES;
          sep.layer.backgroundColor = [[NSColor separatorColor] colorWithAlphaComponent:0.15].CGColor;
          [card addSubview:sep];
        }

        CGFloat centerY = cardRowY + floor((cardRowHeight - 18.0) / 2.0);

        NSTextField* labelField = [self makePrimaryLabel:sLabel];
        labelField.frame = NSMakeRect(cardPaddingH - 10.0, centerY, innerWidth * 0.65 + 10.0, 18.0);
        [card addSubview:labelField];

        CGFloat rightEdge = detailWidth - cardPaddingH;

        if ([sBtnStyle isEqualToString:@"menu"]) {
          // Three-dot menu button
          CGFloat menuBtnSize = 28.0;
          NSButton* menuBtn = [NSButton buttonWithTitle:@"\u22EF" target:self action:@selector(showPlanCardMenu:)];
          menuBtn.bordered = NO;
          menuBtn.bezelStyle = NSBezelStyleRounded;
          menuBtn.font = [NSFont systemFontOfSize:18 weight:NSFontWeightMedium];
          if (@available(macOS 11.0, *)) {
            menuBtn.contentTintColor = HexColor(0x7B7575);
          }
          objc_setAssociatedObject(menuBtn, kActionPayloadKey, sActionPayload, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
          menuBtn.frame = NSMakeRect(rightEdge - menuBtnSize, cardRowY + floor((cardRowHeight - menuBtnSize) / 2.0), menuBtnSize, menuBtnSize);
          [card addSubview:menuBtn];
        } else if (sBtnLabel.length > 0) {
          NSButton* btn = [self makeButton:sBtnLabel action:@selector(performNativeRowAction:)];
          objc_setAssociatedObject(btn, kActionPayloadKey, sActionPayload, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
          CGFloat btnWidth = MAX(80.0, btn.frame.size.width + 12.0);
          CGFloat btnRightInset = 12.0;
          btn.frame = NSMakeRect(rightEdge - btnWidth + btnRightInset, centerY - 3.0, btnWidth, 24.0);
          [card addSubview:btn];
          rightEdge = rightEdge - btnWidth - 8.0 + btnRightInset;
        }

        if (sValue.length > 0) {
          NSTextField* valueField = [self makeSecondaryLabel:sValue];
          valueField.alignment = NSTextAlignmentRight;
          valueField.lineBreakMode = NSLineBreakByTruncatingTail;
          CGFloat sValueX = cardPaddingH + innerWidth * 0.5 + 8.0;
          valueField.frame = NSMakeRect(sValueX, centerY, rightEdge - sValueX, 18.0);
          [card addSubview:valueField];
        }

        cardRowY += cardRowHeight;
      }

      detailY += sectionCardHeight + 12.0;
    }
  }

  [self.paneContainer setFrameSize:NSMakeSize(paneWidth, paneHeight)];
}

#pragma mark - Rendering: Tabs

- (void)renderTabsPane:(NSDictionary*)pane {
  NSDictionary* tabs = NativeDictionary(pane[@"tabs"]) ?: @{};
  NSArray<NSDictionary*>* layoutOptions = NativeArray(tabs[@"layoutOptions"]) ?: @[];
  CGFloat paneWidth = self.paneContainer.bounds.size.width;
  CGFloat sectionLabelWidth = 84.0;
  CGFloat labelGap = 12.0;
  CGFloat previewGap = 18.0;
  CGFloat previewWidth = 136.0;
  CGFloat fallbackAspectRatio = 418.0 / 539.0;
  CGFloat previewHeight = floor(previewWidth * fallbackAspectRatio);
  CGFloat selectionInset = 3.0;
  CGFloat maxOptionHeight = previewHeight + 34.0;
  CGFloat totalWidth =
    sectionLabelWidth + labelGap + (previewWidth * layoutOptions.count) + (previewGap * MAX((NSInteger)layoutOptions.count - 1, 0));
  CGFloat originX = floor((paneWidth - totalWidth) / 2.0);
  CGFloat y = 34.0;
  CGFloat previewStartX = originX + sectionLabelWidth + labelGap;

  NSTextField* sectionLabel = [NSTextField labelWithString:@"Tab Layout:"];
  sectionLabel.font = [NSFont systemFontOfSize:13 weight:NSFontWeightSemibold];
  sectionLabel.textColor = [NSColor secondaryLabelColor];
  sectionLabel.frame = NSMakeRect(originX, y + 6.0, sectionLabelWidth, 18.0);
  [self.paneContainer addSubview:sectionLabel];

  for (NSUInteger index = 0; index < layoutOptions.count; index++) {
    NSDictionary* option = layoutOptions[index];
    BOOL isSelected = [option[@"selected"] respondsToSelector:@selector(boolValue)] ? [option[@"selected"] boolValue] : NO;
    NSString* label = NativeString(option[@"label"], @"");
    NSString* imagePath = NativeString(option[@"imagePath"], @"");
    NSDictionary* actionPayload = NativeDictionary(option[@"actionPayload"]);
    CGFloat previewX = previewStartX + (index * (previewWidth + previewGap));
    NSImage* previewImage = nil;
    CGFloat optionHeight = previewHeight + 34.0;

    if (imagePath.length > 0) {
      previewImage = [[NSImage alloc] initWithContentsOfFile:imagePath];
      if (previewImage && previewImage.size.width > 0.0 && previewImage.size.height > 0.0) {
        previewHeight = floor(previewWidth * (previewImage.size.height / previewImage.size.width));
        optionHeight = previewHeight + 34.0;
      }
    }
    maxOptionHeight = MAX(maxOptionHeight, optionHeight);

    if (isSelected) {
      NSView* selectionRing = [[NSView alloc] initWithFrame:NSMakeRect(
                                                              previewX - selectionInset,
                                                              y - selectionInset,
                                                              previewWidth + (selectionInset * 2.0),
                                                              previewHeight + (selectionInset * 2.0))];
      selectionRing.wantsLayer = YES;
      selectionRing.layer.cornerRadius = 9.0;
      selectionRing.layer.borderWidth = 1.5;
      selectionRing.layer.borderColor = [NSColor blackColor].CGColor;
      selectionRing.layer.backgroundColor = [NSColor clearColor].CGColor;
      [self.paneContainer addSubview:selectionRing];
    }

    NSImageView* imageView = [[NSImageView alloc] initWithFrame:NSMakeRect(previewX, y, previewWidth, previewHeight)];
    imageView.imageScaling = NSImageScaleProportionallyUpOrDown;
    imageView.imageAlignment = NSImageAlignCenter;
    imageView.image = previewImage;
    [self.paneContainer addSubview:imageView];

    if (actionPayload) {
      NSButton* toggleButton = [NSButton buttonWithTitle:@"" target:self action:@selector(performNativeRowAction:)];
      toggleButton.bordered = NO;
      toggleButton.frame = NSMakeRect(previewX - selectionInset, y - selectionInset, previewWidth + (selectionInset * 2.0), previewHeight + (selectionInset * 2.0));
      objc_setAssociatedObject(toggleButton, kActionPayloadKey, actionPayload, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
      [self.paneContainer addSubview:toggleButton];
    }

    if (!imageView.image) {
      NSTextField* placeholder = [NSTextField labelWithString:@"Preview unavailable"];
      placeholder.font = [NSFont systemFontOfSize:11];
      placeholder.textColor = [NSColor tertiaryLabelColor];
      placeholder.alignment = NSTextAlignmentCenter;
      placeholder.frame = imageView.frame;
      [self.paneContainer addSubview:placeholder];
    }

    NSTextField* caption = [NSTextField labelWithString:label];
    caption.font = [NSFont systemFontOfSize:13 weight:isSelected ? NSFontWeightSemibold : NSFontWeightRegular];
    caption.textColor = [NSColor labelColor];
    caption.alignment = NSTextAlignmentCenter;
    caption.frame = NSMakeRect(previewX - 8.0, y + previewHeight + 10.0, previewWidth + 16.0, 18.0);
    [self.paneContainer addSubview:caption];

    previewHeight = floor(previewWidth * fallbackAspectRatio);
  }

  [self.paneContainer setFrameSize:NSMakeSize(paneWidth, y + maxOptionHeight + 28.0)];
}
