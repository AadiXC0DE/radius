#pragma mark - Rendering: Tabs

- (void)renderTabsPane:(NSDictionary*)pane {
  NSDictionary* tabs = NativeDictionary(pane[@"tabs"]) ?: @{};
  NSArray<NSDictionary*>* layoutOptions = NativeArray(tabs[@"layoutOptions"]) ?: @[];
  NSArray* rows = NativeArray(DictionaryValue(pane, @"rows")) ?: @[];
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
    BOOL isDisabled = [option[@"disabled"] respondsToSelector:@selector(boolValue)] ? [option[@"disabled"] boolValue] : NO;
    NSString* label = NativeString(option[@"label"], @"");
    NSString* badgeLabel = NativeString(option[@"badgeLabel"], @"");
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
    imageView.alphaValue = isDisabled ? 0.46 : 1.0;
    [self.paneContainer addSubview:imageView];

    if (actionPayload && !isDisabled) {
      NSButton* toggleButton = [NSButton buttonWithTitle:@"" target:self action:@selector(performNativeRowAction:)];
      toggleButton.bordered = NO;
      toggleButton.frame = NSMakeRect(previewX - selectionInset, y - selectionInset, previewWidth + (selectionInset * 2.0), previewHeight + (selectionInset * 2.0));
      objc_setAssociatedObject(toggleButton, kActionPayloadKey, actionPayload, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
      [self.paneContainer addSubview:toggleButton];
    }

    if (badgeLabel.length > 0) {
      CGFloat badgeWidth = 86.0;
      CGFloat badgeHeight = 20.0;
      NSTextField* badge = [NSTextField labelWithString:badgeLabel];
      badge.font = [NSFont systemFontOfSize:11 weight:NSFontWeightSemibold];
      badge.textColor = [NSColor whiteColor];
      badge.alignment = NSTextAlignmentCenter;
      badge.wantsLayer = YES;
      badge.layer.cornerRadius = badgeHeight / 2.0;
      badge.layer.backgroundColor = HexColor(0x111111).CGColor;
      badge.frame = NSMakeRect(previewX + previewWidth - badgeWidth - 8.0, y + 8.0, badgeWidth, badgeHeight);
      [self.paneContainer addSubview:badge];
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
    caption.textColor = isDisabled ? [NSColor secondaryLabelColor] : [NSColor labelColor];
    caption.alignment = NSTextAlignmentCenter;
    caption.frame = NSMakeRect(previewX - 8.0, y + previewHeight + 10.0, previewWidth + 16.0, 18.0);
    [self.paneContainer addSubview:caption];

    previewHeight = floor(previewWidth * fallbackAspectRatio);
  }

  CGFloat contentHeight = y + maxOptionHeight + 28.0;

  if (rows.count > 0) {
    NSMutableArray<NSDictionary*>* sections = [NSMutableArray array];
    NSMutableDictionary* currentSection = nil;
    for (NSDictionary* row in rows) {
      NSString* kind = NativeString(row[@"kind"], @"info");
      if ([kind isEqualToString:@"section-header"]) {
        currentSection = [@{
          @"title" : NativeString(row[@"label"], @""),
          @"rows" : [NSMutableArray array],
        } mutableCopy];
        [sections addObject:currentSection];
      } else if (currentSection) {
        [currentSection[@"rows"] addObject:row];
      } else {
        currentSection = [@{
          @"title" : @"",
          @"rows" : [NSMutableArray arrayWithObject:row],
        } mutableCopy];
        [sections addObject:currentSection];
      }
    }

    CGFloat rowsY = y + maxOptionHeight + 8.0;
    CGFloat cardWidth = MIN(totalWidth, MAX(280.0, paneWidth - 40.0));
    CGFloat cardX = floor((paneWidth - cardWidth) / 2.0);
    CGFloat rowHeight = 34.0;
    CGFloat cardPaddingH = 14.0;
    CGFloat innerWidth = cardWidth - (cardPaddingH * 2.0);

    for (NSDictionary* section in sections) {
      NSString* title = NativeString(section[@"title"], @"");
      NSArray* sectionRows = section[@"rows"];
      if (sectionRows.count == 0) continue;
      BOOL hasSectionTitle = title.length > 0;
      CGFloat rowPaddingH = hasSectionTitle ? cardPaddingH : 0.0;
      CGFloat rowInnerWidth = cardWidth - (rowPaddingH * 2.0);

      if (hasSectionTitle) {
        NSTextField* header = [NSTextField labelWithString:title];
        header.font = [NSFont systemFontOfSize:13 weight:NSFontWeightSemibold];
        header.textColor = [NSColor secondaryLabelColor];
        header.frame = NSMakeRect(cardX, rowsY, cardWidth, 16.0);
        [self.paneContainer addSubview:header];
        rowsY += 20.0;
      }

      NSMutableArray<NSNumber*>* rowHeights = [NSMutableArray arrayWithCapacity:sectionRows.count];
      CGFloat cardHeight = 0.0;
      for (NSUInteger rowIndex = 0; rowIndex < sectionRows.count; rowIndex++) {
        NSDictionary* row = sectionRows[rowIndex];
        NSArray<NSDictionary*>* menuOptions = MenuOptionsForRow(row);
        CGFloat currentRowHeight = rowHeight;
        if (!hasSectionTitle && menuOptions.count > 0) {
          currentRowHeight = MAX(rowHeight, 2.0 + (22.0 * menuOptions.count));
        }
        [rowHeights addObject:@(currentRowHeight)];
        cardHeight += currentRowHeight;
      }

      NSView* card = [[NSView alloc] initWithFrame:NSMakeRect(cardX, rowsY, cardWidth, cardHeight)];
      if (hasSectionTitle) {
        card.wantsLayer = YES;
        card.layer.backgroundColor = SettingsCardBackgroundColorForView(self.paneContainer).CGColor;
        card.layer.cornerRadius = 10.0;
        card.layer.borderColor = SettingsCardBorderColorForView(self.paneContainer).CGColor;
        card.layer.borderWidth = 1.0;
      }
      [self.paneContainer addSubview:card];

      CGFloat rowY = 0.0;
      for (NSUInteger rowIndex = 0; rowIndex < sectionRows.count; rowIndex++) {
        NSDictionary* row = sectionRows[rowIndex];
        CGFloat currentRowHeight = [rowHeights[rowIndex] doubleValue];
        NSString* kind = NativeString(row[@"kind"], @"info");
        NSString* label = NativeString(row[@"label"], @"");
        NSString* value = NativeString(row[@"value"], @"");
        NSString* buttonLabel = NativeString(row[@"buttonLabel"], @"");
        id checkboxValue = row[@"checkboxValue"];
        id toggleValue = row[@"toggleValue"];
        NSDictionary* actionPayload = ActionPayloadForRow(row);
        NSArray<NSDictionary*>* menuOptions = MenuOptionsForRow(row);

        if (hasSectionTitle && rowIndex > 0) {
          NSView* separator = [[NSView alloc] initWithFrame:NSMakeRect(cardPaddingH, rowY, innerWidth, 1.0)];
          separator.wantsLayer = YES;
          separator.layer.backgroundColor = SettingsSeparatorColorForView(self.paneContainer, 0.15).CGColor;
          [card addSubview:separator];
        }

        CGFloat centerY = rowY + floor((currentRowHeight - 18.0) / 2.0);

        if (!hasSectionTitle && menuOptions.count > 0) {
          CGFloat previewColumnX = previewStartX - cardX;
          CGFloat firstPreviewRight = previewColumnX + previewWidth;
          CGFloat secondPreviewX = firstPreviewRight + previewGap;
          CGFloat radioLineHeight = 22.0;
          CGFloat topRadioY = rowY + ((menuOptions.count - 1) * radioLineHeight);

          NSString* labelWithColon = [label hasSuffix:@":"] ? label : [label stringByAppendingString:@":"];
          NSTextField* labelField = [NSTextField labelWithString:labelWithColon];
          labelField.font = [NSFont systemFontOfSize:13 weight:NSFontWeightSemibold];
          labelField.textColor = [NSColor secondaryLabelColor];
          labelField.alignment = NSTextAlignmentLeft;
          labelField.lineBreakMode = NSLineBreakByTruncatingTail;
          labelField.frame =
            NSMakeRect(rowPaddingH, topRadioY + 2.0, firstPreviewRight - rowPaddingH, 18.0);
          [card addSubview:labelField];

          CGFloat radioX = secondPreviewX;
          CGFloat radioWidth = cardWidth - radioX;
          for (NSUInteger optionIndex = 0; optionIndex < menuOptions.count; optionIndex++) {
            NSDictionary* option = menuOptions[optionIndex];
            NSString* optionLabel = NativeString(DictionaryValue(option, @"label"), @"");
            if (optionLabel.length == 0) continue;
            NSButton* radio = [NSButton radioButtonWithTitle:optionLabel
                                                      target:self
                                                      action:@selector(performNativeRowAction:)];
            radio.controlSize = NSControlSizeRegular;
            radio.font = [NSFont systemFontOfSize:13];
            CGFloat radioY = rowY + ((menuOptions.count - 1 - optionIndex) * radioLineHeight);
            radio.frame =
              NSMakeRect(radioX, radioY, radioWidth, radioLineHeight);
            id selectedValue = DictionaryValue(option, @"selected");
            radio.state =
              [selectedValue respondsToSelector:@selector(boolValue)] && [selectedValue boolValue]
                ? NSControlStateValueOn
                : NSControlStateValueOff;
            NSDictionary* optionActionPayload = ActionPayloadForRow(option);
            radio.enabled = optionActionPayload != nil;
            if (optionActionPayload) {
              objc_setAssociatedObject(
                radio,
                kActionPayloadKey,
                optionActionPayload,
                OBJC_ASSOCIATION_RETAIN_NONATOMIC);
            }
            [card addSubview:radio];
          }
        } else if (([kind isEqualToString:@"checkbox"] &&
                    [checkboxValue isKindOfClass:[NSNumber class]]) ||
                   [toggleValue isKindOfClass:[NSNumber class]]) {
          BOOL isChecked = [checkboxValue isKindOfClass:[NSNumber class]]
                             ? [checkboxValue boolValue]
                             : [toggleValue boolValue];
          NSTextField* labelField = [self makePrimaryLabel:label];
          labelField.frame = NSMakeRect(rowPaddingH, centerY, rowInnerWidth - 30.0, 18.0);
          [card addSubview:labelField];

          NSButton* checkbox = [NSButton checkboxWithTitle:@""
                                                    target:self
                                                    action:@selector(performNativeCheckboxAction:)];
          checkbox.state = isChecked ? NSControlStateValueOn : NSControlStateValueOff;
          objc_setAssociatedObject(checkbox, kActionPayloadKey, actionPayload, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
          checkbox.frame = NSMakeRect(cardWidth - rowPaddingH - 20.0, centerY, 20.0, 18.0);
          [card addSubview:checkbox];
        } else {
          NSTextField* labelField = [self makePrimaryLabel:label];
          labelField.frame = NSMakeRect(rowPaddingH, centerY, rowInnerWidth * 0.5, 18.0);
          [card addSubview:labelField];

          CGFloat rightEdge = cardWidth - rowPaddingH;

          if (menuOptions.count > 0) {
            CGFloat popupWidth = MIN(210.0, MAX(132.0, rowInnerWidth * 0.48));
            NSPopUpButton* popup =
              [[NSPopUpButton alloc] initWithFrame:NSMakeRect(rightEdge - popupWidth, centerY - 4.0, popupWidth, 24.0)
                                         pullsDown:NO];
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
                objc_setAssociatedObject(
                  item,
                  kActionPayloadKey,
                  optionActionPayload,
                  OBJC_ASSOCIATION_RETAIN_NONATOMIC);
              }
              id selectedValue = DictionaryValue(option, @"selected");
              if (selectedIndex < 0 &&
                  [selectedValue respondsToSelector:@selector(boolValue)] &&
                  [selectedValue boolValue]) {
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

            [card addSubview:popup];
            rightEdge = rightEdge - popupWidth - 8.0;
          }

          if (buttonLabel.length > 0) {
            NSButton* btn = [self makeButton:buttonLabel action:@selector(performNativeRowAction:)];
            objc_setAssociatedObject(btn, kActionPayloadKey, actionPayload, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
            CGFloat btnWidth = MAX(80.0, btn.frame.size.width + 12.0);
            btn.frame = NSMakeRect(rightEdge - btnWidth, centerY - 3.0, btnWidth, 24.0);
            [card addSubview:btn];
            rightEdge = rightEdge - btnWidth - 8.0;
          }

          if (value.length > 0 && menuOptions.count == 0) {
            NSTextField* valueField = [self makeSecondaryLabel:value];
            valueField.alignment = NSTextAlignmentRight;
            valueField.lineBreakMode = NSLineBreakByTruncatingTail;
            CGFloat valueX = rowPaddingH + rowInnerWidth * 0.5 + 8.0;
            valueField.frame = NSMakeRect(valueX, centerY, rightEdge - valueX, 18.0);
            [card addSubview:valueField];
          }
        }

        rowY += currentRowHeight;
      }

      rowsY += cardHeight + 12.0;
    }

    contentHeight = MAX(contentHeight, rowsY + 16.0);
  }

  [self.paneContainer setFrameSize:NSMakeSize(paneWidth, contentHeight)];
}
