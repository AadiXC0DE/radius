#pragma mark - Rendering: Rows (section-specific panes)

- (void)renderDiaPrivacyPane:(NSDictionary*)pane {
  NSArray* rows = [pane[@"rows"] isKindOfClass:[NSArray class]] ? pane[@"rows"] : @[];
  CGFloat width = self.paneContainer.bounds.size.width;
  CGFloat labelX = floor((width - 292.0) / 2.0);
  CGFloat labelWidth = 92.0;
  CGFloat controlX = labelX + labelWidth + 16.0;
  CGFloat controlWidth = 300.0;
  CGFloat y = 32.0;
  CGFloat rowGap = 24.0;

  NSTextField* blockingLabel = [NSTextField labelWithString:@"Blocking:"];
  blockingLabel.font = [NSFont systemFontOfSize:13];
  blockingLabel.textColor = NSColor.labelColor;
  blockingLabel.alignment = NSTextAlignmentRight;
  blockingLabel.frame = NSMakeRect(labelX, y + 2.0, labelWidth, 18.0);
  [self.paneContainer addSubview:blockingLabel];

  NSButton* (^addBlockingCheckbox)(NSDictionary*, NSString*, CGFloat, BOOL, CGFloat) =
    ^NSButton*(NSDictionary* row, NSString* fallbackTitle, CGFloat rowY, BOOL enabled, CGFloat indent) {
      NSButton* checkbox = [NSButton checkboxWithTitle:NativeString(DictionaryValue(row, @"label"), fallbackTitle)
                                                target:self
                                                action:@selector(performNativeCheckboxAction:)];
      checkbox.font = [NSFont systemFontOfSize:13];
      checkbox.state = [DictionaryValue(row, @"checkboxValue") boolValue] ? NSControlStateValueOn : NSControlStateValueOff;
      checkbox.enabled = enabled && ActionPayloadForRow(row) != nil;
      objc_setAssociatedObject(checkbox, kActionPayloadKey, ActionPayloadForRow(row), OBJC_ASSOCIATION_RETAIN_NONATOMIC);
      checkbox.frame = NSMakeRect(controlX + indent, rowY, controlWidth - indent, 20.0);
      [self.paneContainer addSubview:checkbox];
      return checkbox;
    };

  NSDictionary* contentBlockingRow = RowWithId(rows, @"enable-content-blocking");
  BOOL contentBlockingEnabled = [DictionaryValue(contentBlockingRow, @"checkboxValue") boolValue];
  addBlockingCheckbox(contentBlockingRow, @"Content blocking", y, YES, 0.0);

  NSDictionary* blockAdsRow = RowWithId(rows, @"block-ads");
  addBlockingCheckbox(blockAdsRow, @"Block ads", y + rowGap, contentBlockingEnabled, 20.0);

  NSDictionary* blockTrackersRow = RowWithId(rows, @"block-trackers");
  addBlockingCheckbox(blockTrackersRow, @"Block trackers", y + rowGap * 2.0, contentBlockingEnabled, 20.0);

  NSDictionary* cookieRow = RowWithId(rows, @"block-cookie-banners");
  addBlockingCheckbox(cookieRow, @"Block cookie banners", y + rowGap * 3.0, contentBlockingEnabled, 20.0);

  NSDictionary* advancedRow = RowWithId(rows, @"advanced-privacy-settings");
  NSButton* advanced = [self makeButton:NativeString(DictionaryValue(advancedRow, @"buttonLabel"), @"Advanced Settings")
                                 action:@selector(performNativeRowAction:)];
  objc_setAssociatedObject(advanced, kActionPayloadKey, ActionPayloadForRow(advancedRow), OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  advanced.frame = NSMakeRect(controlX, y + rowGap * 4.0 - 3.0, 136.0, 24.0);
  [self.paneContainer addSubview:advanced];

  CGFloat dataY = y + rowGap * 6.0;
  NSTextField* dataLabel = [NSTextField labelWithString:@"Data:"];
  dataLabel.font = [NSFont systemFontOfSize:13];
  dataLabel.textColor = NSColor.labelColor;
  dataLabel.alignment = NSTextAlignmentRight;
  dataLabel.frame = NSMakeRect(labelX, dataY + 2.0, labelWidth, 18.0);
  [self.paneContainer addSubview:dataLabel];

  NSDictionary* shareRow = RowWithId(rows, @"share-content-data");
  NSButton* share = [NSButton checkboxWithTitle:NativeString(DictionaryValue(shareRow, @"label"), @"Share content data to help improve Radius")
                                         target:self
                                         action:@selector(performNativeCheckboxAction:)];
  share.font = [NSFont systemFontOfSize:13];
  share.state = [DictionaryValue(shareRow, @"checkboxValue") boolValue] ? NSControlStateValueOn : NSControlStateValueOff;
  objc_setAssociatedObject(share, kActionPayloadKey, ActionPayloadForRow(shareRow), OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  share.frame = NSMakeRect(controlX, dataY, controlWidth, 20.0);
  [self.paneContainer addSubview:share];

  NSTextField* shareDescription = [NSTextField wrappingLabelWithString:NativeString(DictionaryValue(shareRow, @"description"), @"")];
  shareDescription.font = [NSFont systemFontOfSize:13];
  shareDescription.textColor = NSColor.labelColor;
  shareDescription.frame = NSMakeRect(controlX + 20.0, dataY + 18.0, controlWidth - 20.0, 36.0);
  [self.paneContainer addSubview:shareDescription];

  [self.paneContainer setFrameSize:NSMakeSize(width, 330.0)];
}

- (void)renderRowsPane:(NSDictionary*)pane {
  NSArray* rows = [pane[@"rows"] isKindOfClass:[NSArray class]] ? pane[@"rows"] : @[];
  CGFloat width = self.paneContainer.bounds.size.width;
  CGFloat sidePadding = 20.0;
  CGFloat contentWidth = width - (sidePadding * 2.0);
  CGFloat rowHeight = 36.0;
  // Captioned rows have a label and at least one line of description.
  CGFloat captionedRowHeight = 54.0;
  CGFloat cardPaddingH = 16.0;
  CGFloat cardCornerRadius = 10.0;
  CGFloat innerWidth = contentWidth - (cardPaddingH * 2.0);
  CGFloat (^segmentWidthForRow)(NSDictionary*) = ^CGFloat(NSDictionary* row) {
    CGFloat segmentWidth = 64.0;
    for (NSDictionary* option in SegmentOptionsForRow(row)) {
      NSString* segmentLabel = NativeString(DictionaryValue(option, @"label"), @"");
      CGSize size = [segmentLabel sizeWithAttributes:@{NSFontAttributeName : [NSFont systemFontOfSize:13]}];
      segmentWidth = MAX(segmentWidth, ceil(size.width) + 24.0);
    }
    return segmentWidth;
  };
  CGFloat (^captionHeightForRow)(NSDictionary*) = ^CGFloat(NSDictionary* row) {
    NSUInteger segmentCount = SegmentOptionsForRow(row).count;
    if (segmentCount == 0) return 15.0;
    CGFloat controlWidth = segmentWidthForRow(row) * (CGFloat)segmentCount + 6.0;
    CGFloat captionWidth = MAX(1.0, innerWidth - controlWidth - 20.0);
    NSTextField* measurement = [NSTextField wrappingLabelWithString:RowCaptionText(row)];
    measurement.font = [NSFont systemFontOfSize:11];
    return MAX(15.0, ceil([measurement.cell cellSizeForBounds:NSMakeRect(0, 0, captionWidth, CGFLOAT_MAX)].height));
  };
  CGFloat (^heightForRow)(NSDictionary*) = ^CGFloat(NSDictionary* row) {
    return RowCaptionText(row).length > 0 ? captionedRowHeight + captionHeightForRow(row) - 15.0 : rowHeight;
  };

  // Group rows by section headers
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
      // Rows before any section header go into an untitled section
      currentSection = [@{
        @"title" : @"",
        @"rows" : [NSMutableArray arrayWithObject:row],
      } mutableCopy];
      [sections addObject:currentSection];
    }
  }

  CGFloat y = 12.0;

  for (NSDictionary* section in sections) {
    NSString* title = NativeString(section[@"title"], @"");
    NSArray* sectionRows = section[@"rows"];
    if (sectionRows.count == 0) continue;

    // Section header label (left-aligned, above the card)
    if (title.length > 0) {
      if (y > 16.0) y += 8.0;
      NSTextField* header = [NSTextField labelWithString:title];
      header.font = [NSFont systemFontOfSize:13 weight:NSFontWeightSemibold];
      header.textColor = [NSColor secondaryLabelColor];
      header.frame = NSMakeRect(sidePadding, y, contentWidth, 16.0);
      [self.paneContainer addSubview:header];
      y += 24.0;
    }

    // Calculate card height
    CGFloat cardHeight = 0.0;
    for (NSUInteger i = 0; i < sectionRows.count; i++) {
      cardHeight += heightForRow(sectionRows[i]);
    }

    // Card background (rounded rect, Apple Settings style)
    NSView* card = [[NSView alloc] initWithFrame:NSMakeRect(sidePadding, y, contentWidth, cardHeight)];
    card.wantsLayer = YES;
    card.layer.backgroundColor = SettingsCardBackgroundColorForView(self.paneContainer).CGColor;
    card.layer.cornerRadius = cardCornerRadius;
    card.layer.borderColor = SettingsCardBorderColorForView(self.paneContainer).CGColor;
    card.layer.borderWidth = 1.0;
    [self.paneContainer addSubview:card];

    // Render rows inside card
    // Sync is a sequential setup/status flow. Its snapshot is ordered from top
    // to bottom; retain the legacy coordinate convention for other panes.
    BOOL syncTopToBottom = [NativeString(pane[@"id"], @"") isEqualToString:@"sync"];
    CGFloat rowY = syncTopToBottom ? cardHeight : 0.0;

    for (NSUInteger i = 0; i < sectionRows.count; i++) {
      NSDictionary* row = sectionRows[i];
      NSString* kind = NativeString(row[@"kind"], @"info");
      NSString* label = NativeString(row[@"label"], @"");
      NSString* value = NativeString(row[@"value"], @"");
      NSString* buttonLabel = NativeString(row[@"buttonLabel"], @"");
      id checkboxValue = row[@"checkboxValue"];
      id toggleValue = row[@"toggleValue"];
      NSDictionary* actionPayload = ActionPayloadForRow(row);
      NSArray<NSDictionary*>* menuOptions = MenuOptionsForRow(row);
      NSArray<NSDictionary*>* segmentOptions = SegmentOptionsForRow(row);
      NSString* caption = RowCaptionText(row);
      CGFloat thisRowHeight = heightForRow(row);
      if (syncTopToBottom) rowY -= thisRowHeight;

      // Separator between rows
      if (i > 0) {
        NSView* separator = [[NSView alloc] initWithFrame:NSMakeRect(cardPaddingH, syncTopToBottom ? rowY + thisRowHeight : rowY, innerWidth, 1.0)];
        separator.wantsLayer = YES;
        separator.layer.backgroundColor = SettingsSeparatorColorForView(self.paneContainer, 0.15).CGColor;
        [card addSubview:separator];
      }

      // Controls stay vertically centred in the row. On a captioned row the
      // label moves up to make room for the caption beneath it (the card is
      // not flipped, so "beneath" is the smaller y).
      CGFloat centerY = rowY + floor((thisRowHeight - 18.0) / 2.0);
      CGFloat labelY = caption.length > 0 ? rowY + thisRowHeight - 9.0 - 18.0 : centerY;
      NSTextField* captionField = nil;
      if (caption.length > 0) {
        captionField = segmentOptions.count > 0 ? [NSTextField wrappingLabelWithString:caption]
                                                : [NSTextField labelWithString:caption];
        captionField.font = [NSFont systemFontOfSize:11];
        captionField.textColor = [NSColor secondaryLabelColor];
        captionField.lineBreakMode = segmentOptions.count > 0 ? NSLineBreakByWordWrapping : NSLineBreakByTruncatingTail;
        CGFloat captionHeight = captionHeightForRow(row);
        // Width is set below once the row's trailing controls are placed.
        captionField.frame = NSMakeRect(cardPaddingH, labelY - captionHeight - 1.0, innerWidth - 30.0, captionHeight);
        [card addSubview:captionField];
      }

      if (([kind isEqualToString:@"checkbox"] && [checkboxValue isKindOfClass:[NSNumber class]]) || [toggleValue isKindOfClass:[NSNumber class]]) {
        // Checkbox/toggle row: label on left, checkbox on right
        BOOL isChecked = [checkboxValue isKindOfClass:[NSNumber class]]
                           ? [checkboxValue boolValue]
                           : [toggleValue boolValue];

        NSTextField* labelField = [self makePrimaryLabel:label];
        labelField.frame = NSMakeRect(cardPaddingH, labelY, innerWidth - 30.0, 18.0);
        [card addSubview:labelField];

        NSButton* checkbox = [NSButton checkboxWithTitle:@"" target:self action:@selector(performNativeCheckboxAction:)];
        checkbox.state = isChecked ? NSControlStateValueOn : NSControlStateValueOff;
        objc_setAssociatedObject(checkbox, kActionPayloadKey, actionPayload, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
        checkbox.frame = NSMakeRect(contentWidth - cardPaddingH - 20.0, centerY, 20.0, 18.0);
        [card addSubview:checkbox];
      } else {
        // Info row: label on left, value + control on right
        NSTextField* labelField = [self makePrimaryLabel:label];
        labelField.frame = NSMakeRect(cardPaddingH, labelY, innerWidth * 0.5, 18.0);
        [card addSubview:labelField];

        CGFloat rightEdge = contentWidth - cardPaddingH;

        if (segmentOptions.count > 0) {
          // Segmented control: a short, mutually exclusive choice (e.g.
          // Queue | Steer) reads faster than a popup and shows every option.
          NSMutableArray<NSString*>* segmentLabels = [NSMutableArray array];
          NSMutableArray* segmentPayloads = [NSMutableArray array];
          NSInteger selectedSegment = -1;
          for (NSDictionary* option in segmentOptions) {
            NSString* optionLabel = NativeString(DictionaryValue(option, @"label"), @"");
            if (optionLabel.length == 0) continue;
            [segmentLabels addObject:optionLabel];
            [segmentPayloads addObject:ActionPayloadForRow(option) ?: @{@"type" : @"noop"}];
            id selectedValue = DictionaryValue(option, @"selected");
            if (selectedSegment < 0 && [selectedValue respondsToSelector:@selector(boolValue)] && [selectedValue boolValue]) {
              selectedSegment = (NSInteger)segmentLabels.count - 1;
            }
          }
          if (segmentLabels.count > 0) {
            NSSegmentedControl* segmented =
              [NSSegmentedControl segmentedControlWithLabels:segmentLabels
                                                trackingMode:NSSegmentSwitchTrackingSelectOne
                                                      target:self
                                                      action:@selector(settingsSegmentSelectionChanged:)];
            segmented.segmentStyle = NSSegmentStyleRounded;
            segmented.controlSize = NSControlSizeRegular;
            segmented.font = [NSFont systemFontOfSize:13];
            segmented.accessibilityLabel = label;
            segmented.accessibilityHelp = caption;
            segmented.toolTip = caption;
            CGFloat segmentWidth = segmentWidthForRow(row);
            for (NSUInteger segmentIndex = 0; segmentIndex < segmentLabels.count; segmentIndex++) {
              [segmented setWidth:segmentWidth forSegment:(NSInteger)segmentIndex];
            }
            CGFloat controlWidth = segmentWidth * (CGFloat)segmentLabels.count + 6.0;
            segmented.frame = NSMakeRect(rightEdge - controlWidth, centerY - 4.0, controlWidth, 24.0);
            segmented.selectedSegment = selectedSegment;
            objc_setAssociatedObject(segmented, kSegmentPayloadsKey, segmentPayloads, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
            [card addSubview:segmented];
            rightEdge = rightEdge - controlWidth - 8.0;
          }
        }

        if (menuOptions.count > 0) {
          CGFloat popupWidth = MIN(210.0, MAX(132.0, innerWidth * 0.48));
          NSPopUpButton* popup = [[NSPopUpButton alloc] initWithFrame:NSMakeRect(rightEdge - popupWidth, centerY - 5.0, popupWidth, 26.0) pullsDown:NO];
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
            id separatorBefore = DictionaryValue(option, @"separatorBefore");
            if (popup.numberOfItems > 0 && [separatorBefore respondsToSelector:@selector(boolValue)] &&
                [separatorBefore boolValue]) {
              [popup.menu addItem:[NSMenuItem separatorItem]];
            }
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

        if (value.length > 0 && menuOptions.count == 0 && segmentOptions.count == 0) {
          NSTextField* valueField = [self makeSecondaryLabel:value];
          valueField.alignment = NSTextAlignmentRight;
          valueField.lineBreakMode = NSLineBreakByTruncatingTail;
          CGFloat valueX = cardPaddingH + innerWidth * 0.5 + 8.0;
          valueField.frame = NSMakeRect(valueX, centerY, rightEdge - valueX, 18.0);
          [card addSubview:valueField];
        }

        if (captionField) {
          // Let the caption run up to the trailing controls instead of a fixed share.
          NSRect captionFrame = captionField.frame;
          captionFrame.size.width = MAX(0.0, rightEdge - 12.0 - cardPaddingH);
          captionField.frame = captionFrame;
        }
      }

      if (!syncTopToBottom) rowY += thisRowHeight;
    }

    y += cardHeight + 12.0;
  }

  [self.paneContainer setFrameSize:NSMakeSize(self.paneContainer.frame.size.width, y + 16.0)];
}

static NSColor* HexColor(unsigned int hex) {
  return [NSColor colorWithRed:((hex >> 16) & 0xFF) / 255.0
                         green:((hex >> 8) & 0xFF) / 255.0
                          blue:(hex & 0xFF) / 255.0
                         alpha:1.0];
}

// Parses a CSS-style "#RRGGBB" hex string into an NSColor. Returns the fallback
// when the input is missing, malformed, or carries an unsupported alpha component.
static NSColor* HexStringColor(NSString* hexString, NSColor* fallback) {
  if (![hexString isKindOfClass:[NSString class]] || hexString.length == 0) {
    return fallback;
  }
  NSString* trimmed = [hexString stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
  if ([trimmed hasPrefix:@"#"]) {
    trimmed = [trimmed substringFromIndex:1];
  }
  if (trimmed.length != 6) {
    return fallback;
  }
  unsigned int hex = 0;
  NSScanner* scanner = [NSScanner scannerWithString:trimmed];
  if (![scanner scanHexInt:&hex]) {
    return fallback;
  }
  return HexColor(hex);
}

- (NSImage*)settingsMenuIconImageForOption:(NSDictionary*)option label:(NSString*)label {
  NSString* iconPath = NativeString(DictionaryValue(option, @"iconPath"), @"");
  NSString* systemSymbol = NativeString(DictionaryValue(option, @"systemSymbol"), @"");
  NSString* plateColorHex = NativeString(DictionaryValue(option, @"iconPlateColor"), @"");

  NSImage* sourceImage = nil;
  if (iconPath.length > 0) {
    NSData* iconData = [NSData dataWithContentsOfFile:iconPath];
    sourceImage = iconData ? [[NSImage alloc] initWithData:iconData] : [[NSImage alloc] initWithContentsOfFile:iconPath];
  }

  if (!sourceImage && systemSymbol.length > 0) {
    sourceImage = [NSImage imageWithSystemSymbolName:systemSymbol accessibilityDescription:label];
    [sourceImage setTemplate:YES];
  }

  if (!sourceImage) return nil;

  return [self settingsMenuIconImageFromSourceImage:sourceImage
                                              label:label
                                      plateColorHex:plateColorHex];
}

- (NSImage*)settingsMenuIconImageForAgentLogo:(NSString*)agentId label:(NSString*)label {
  NSImage* sourceImage = AgentLogoImage(agentId);
  if (!sourceImage) return nil;

  return [self settingsMenuIconImageFromSourceImage:sourceImage
                                              label:label
                                      plateColorHex:@""];
}

- (NSImage*)settingsMenuIconImageFromSourceImage:(NSImage*)sourceImage
                                           label:(NSString*)label
                                   plateColorHex:(NSString*)plateColorHex {
  if (!sourceImage) return nil;

  // The trim is expressed as a fromRect crop on the ORIGINAL image, and the
  // canvas is a drawing-handler image, so vector (SVG / SF Symbol) sources
  // re-rasterize at the menu's backing scale on every draw. A lockFocus canvas
  // over a CGImage-trimmed source bakes a ~24px 1x bitmap that upscales blurry
  // on Retina.
  NSRect contentRect = [self contentRectByTrimmingTransparentPadding:sourceImage];
  const CGFloat iconBoxSize = 16.0;
  const CGFloat canvasWidth = 20.0;
  NSColor* plateColor = plateColorHex.length > 0 ? HexStringColor(plateColorHex, nil) : nil;

  CGFloat sourceWidth = contentRect.size.width > 0 ? contentRect.size.width : iconBoxSize;
  CGFloat sourceHeight = contentRect.size.height > 0 ? contentRect.size.height : iconBoxSize;
  CGFloat maxIconSize = plateColor ? 10.0 : 13.0;
  CGFloat scale = MIN(maxIconSize / sourceWidth, maxIconSize / sourceHeight);
  CGFloat drawWidth = floor(sourceWidth * scale);
  CGFloat drawHeight = floor(sourceHeight * scale);
  NSRect drawRect = NSMakeRect(
    floor((iconBoxSize - drawWidth) / 2.0),
    floor((iconBoxSize - drawHeight) / 2.0),
    drawWidth,
    drawHeight);

  return [NSImage imageWithSize:NSMakeSize(canvasWidth, iconBoxSize)
                        flipped:NO
                 drawingHandler:^BOOL(NSRect dstRect) {
    (void)dstRect;
    if (plateColor) {
      NSBezierPath* plate = [NSBezierPath bezierPathWithRoundedRect:NSMakeRect(1.0, 1.0, 14.0, 14.0)
                                                            xRadius:3.5
                                                            yRadius:3.5];
      [plateColor setFill];
      [plate fill];
    }
    [sourceImage drawInRect:drawRect
                   fromRect:contentRect
                  operation:NSCompositingOperationSourceOver
                   fraction:1.0
             respectFlipped:YES
                      hints:@{NSImageHintInterpolation : @(NSImageInterpolationHigh)}];
    return YES;
  }];
}

// Content bounds of the image with transparent padding trimmed, in the
// image's own point coordinate space (bottom-left origin, matching
// -drawInRect:fromRect:). The raster probe is only used to MEASURE alpha
// bounds — the caller keeps drawing the original (possibly vector) image, so
// no resolution is baked in here.
- (NSRect)contentRectByTrimmingTransparentPadding:(NSImage*)image {
  NSSize pointSize = image.size;
  NSRect fullRect = NSMakeRect(0, 0, pointSize.width, pointSize.height);
  if (pointSize.width <= 0.0 || pointSize.height <= 0.0) return NSZeroRect;

  CGImageRef cgImage = [image CGImageForProposedRect:NULL context:nil hints:nil];
  if (!cgImage) return fullRect;

  size_t width = CGImageGetWidth(cgImage);
  size_t height = CGImageGetHeight(cgImage);
  if (width == 0 || height == 0) return fullRect;

  size_t bytesPerPixel = 4;
  size_t bytesPerRow = width * bytesPerPixel;
  NSMutableData* pixelData = [NSMutableData dataWithLength:height * bytesPerRow];
  CGColorSpaceRef colorSpace = CGColorSpaceCreateDeviceRGB();
  CGBitmapInfo bitmapInfo = kCGBitmapByteOrder32Big | (CGBitmapInfo)kCGImageAlphaPremultipliedLast;
  CGContextRef context = CGBitmapContextCreate(pixelData.mutableBytes,
    width,
    height,
    8,
    bytesPerRow,
    colorSpace,
    bitmapInfo);
  CGColorSpaceRelease(colorSpace);
  if (!context) return fullRect;

  CGContextClearRect(context, CGRectMake(0, 0, width, height));
  CGContextDrawImage(context, CGRectMake(0, 0, width, height), cgImage);

  // Buffer row 0 is the TOP scanline of the rendered image.
  UInt8* pixels = (UInt8*)pixelData.mutableBytes;
  NSInteger minX = (NSInteger)width;
  NSInteger minY = (NSInteger)height;
  NSInteger maxX = -1;
  NSInteger maxY = -1;
  for (NSInteger y = 0; y < (NSInteger)height; y++) {
    for (NSInteger x = 0; x < (NSInteger)width; x++) {
      UInt8 alpha = pixels[y * (NSInteger)bytesPerRow + x * (NSInteger)bytesPerPixel + 3];
      if (alpha <= 10) continue;
      minX = MIN(minX, x);
      minY = MIN(minY, y);
      maxX = MAX(maxX, x);
      maxY = MAX(maxY, y);
    }
  }
  CGContextRelease(context);

  if (maxX < minX || maxY < minY) return fullRect;
  NSInteger padding = MAX(1, (NSInteger)round(MIN(width, height) * 0.03));
  minX = MAX(0, minX - padding);
  minY = MAX(0, minY - padding);
  maxX = MIN((NSInteger)width - 1, maxX + padding);
  maxY = MIN((NSInteger)height - 1, maxY + padding);
  if ((maxX - minX + 1) >= (NSInteger)width - 1 && (maxY - minY + 1) >= (NSInteger)height - 1) {
    return fullRect;
  }

  // Convert scan-space pixels (top-left origin) to image points (bottom-left
  // origin) so the rect can be used directly as a fromRect.
  CGFloat scaleX = pointSize.width / (CGFloat)width;
  CGFloat scaleY = pointSize.height / (CGFloat)height;
  return NSMakeRect(
    (CGFloat)minX * scaleX,
    ((CGFloat)height - (CGFloat)(maxY + 1)) * scaleY,
    (CGFloat)(maxX - minX + 1) * scaleX,
    (CGFloat)(maxY - minY + 1) * scaleY);
}
