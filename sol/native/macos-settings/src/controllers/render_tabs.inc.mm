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

  [self.paneContainer setFrameSize:NSMakeSize(paneWidth, y + maxOptionHeight + 28.0)];
}
