- (NSDictionary*)showBrowserImportDialogWithData:(NSDictionary*)data {
  NSArray* browserCards = NativeArray(DictionaryValue(data, @"browserCards"));
  NSInteger profileCount = [DictionaryValue(data, @"profileCount") respondsToSelector:@selector(integerValue)] ? [DictionaryValue(data, @"profileCount") integerValue] : 0;
  if (profileCount <= 0) {
    profileCount = [DictionaryValue(data, @"chromeProfileCount") respondsToSelector:@selector(integerValue)] ? [DictionaryValue(data, @"chromeProfileCount") integerValue] : 0;
  }
  if (profileCount <= 0 && browserCards.count > 0) {
    for (NSDictionary* card in browserCards) {
      id countValue = DictionaryValue(card, @"profileCount");
      if ([countValue respondsToSelector:@selector(integerValue)]) {
        profileCount += [countValue integerValue];
      }
    }
  }
  NSString* passwordPromptImagePath = NativeString(DictionaryValue(data, @"passwordPromptImagePath"), @"");
  NSString* safariExportImagePath = NativeString(DictionaryValue(data, @"safariExportImagePath"), @"");
  NSString* targetAppName = NativeString(DictionaryValue(data, @"targetAppName"), @"Radius");
  NSString* presentationMode = NativeString(DictionaryValue(data, @"presentationMode"), @"standalone");
  NSArray<NSString*>* discoveryWarnings = NativeArray(DictionaryValue(data, @"warnings"));
  BOOL chromeAccessRequired = [DictionaryValue(data, @"chromeAccessRequired") boolValue];
  BOOL resumeChromeImport = [DictionaryValue(data, @"resumeChromeImport") boolValue];
  BOOL isNuxPresentation = [presentationMode isEqualToString:@"nux"];
  BrowserImportRegisterDisplayFont();

  const CGFloat importPanelWidth = 940.0;
  const CGFloat importPanelHeight = 545.0;
  const CGFloat panelWidth = importPanelWidth;
  const CGFloat panelHeight = importPanelHeight;
  BrowserImportDialogHelper* dialogHelper = [[BrowserImportDialogHelper alloc] init];
  dialogHelper.importOwnerId = NativeString(DictionaryValue(data, @"importOwnerId"), @"");
  NSPanel* panel = nil;
  FlippedView* panelContent = nil;
  BOOL isEmbeddedNuxPresentation = NO;
  BOOL reusingImportPanel = resumeChromeImport && self.browserImportPanel != nil &&
    self.browserImportDialogHelper.chromeAccessContent.superview != nil &&
    self.browserImportDialogHelper.embeddedInNux == isNuxPresentation;
  dialogHelper.chromeAccessRequired = chromeAccessRequired;
  dialogHelper.reviewPreparedImport = isNuxPresentation && [DictionaryValue(data, @"reviewPreparedImport") boolValue];
  if (reusingImportPanel) {
    panel = self.browserImportPanel;
    [self.browserImportDialogHelper.importFlowView stopAnimation];
    panelContent = (FlippedView*)self.browserImportDialogHelper.chromeAccessContent.superview;
    isEmbeddedNuxPresentation = self.browserImportDialogHelper.embeddedInNux;
    dialogHelper.embeddedInNux = isEmbeddedNuxPresentation;
    // Keep the original standalone window or NUX host through grant and rescan.
    for (NSView* view in [panelContent.subviews copy]) [view removeFromSuperview];
    panel.delegate = dialogHelper;
  }

  if (!reusingImportPanel && isNuxPresentation && [[RadiusNuxWindowController sharedController] isVisible]) {
    // Onboarding owns the whole scene; 940×545 remains only the standalone size.
    NSSize sceneSize = [RadiusNuxWindowController sharedController].sceneView.bounds.size;
    panelContent = [[RadiusNuxWindowController sharedController] installImportContentViewWithSize:sceneSize
                                                                                      delegate:dialogHelper];
    panel = [RadiusNuxWindowController sharedController].panel;
    isEmbeddedNuxPresentation = panelContent != nil && panel != nil;
    dialogHelper.embeddedInNux = isEmbeddedNuxPresentation;
  }

  if (isNuxPresentation && !isEmbeddedNuxPresentation) {
    return @{
      @"confirmed" : @NO,
      @"importPasswords" : @NO,
      @"selectedBrowsers" : @[],
      @"selectedProfileIds" : @[],
      @"safariArchivePath" : @""
    };
  }
  if (!panel || !panelContent) {
    panel = [[NSPanel alloc] initWithContentRect:NSMakeRect(0, 0, panelWidth, panelHeight)
                                       styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable | NSWindowStyleMaskFullSizeContentView
                                         backing:NSBackingStoreBuffered
                                           defer:NO];
    panel.titleVisibility = NSWindowTitleHidden;
    panel.titlebarAppearsTransparent = YES;
    panel.movableByWindowBackground = YES;
    panel.delegate = dialogHelper;
    panel.releasedWhenClosed = NO;
    panel.opaque = YES;
    panel.backgroundColor = NSColor.whiteColor;
    panel.hasShadow = YES;

    panelContent = [[FlippedView alloc] initWithFrame:panel.contentView.bounds];
    panelContent.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    panel.contentView = panelContent;
    panelContent.wantsLayer = YES;
    panelContent.layer.backgroundColor = NSColor.whiteColor.CGColor;
  }

  FlippedView* sourceContent = [[FlippedView alloc] initWithFrame:panelContent.bounds];
  sourceContent.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
  sourceContent.wantsLayer = YES;
  sourceContent.layer.backgroundColor = (isEmbeddedNuxPresentation ? NSColor.clearColor : NSColor.whiteColor).CGColor;
  [panelContent addSubview:sourceContent];

  FlippedView* passwordContent = [[FlippedView alloc] initWithFrame:panelContent.bounds];
  passwordContent.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
  passwordContent.wantsLayer = YES;
  passwordContent.layer.backgroundColor = (isEmbeddedNuxPresentation ? NSColor.clearColor : NSColor.whiteColor).CGColor;
  passwordContent.hidden = YES;
  [panelContent addSubview:passwordContent];

  FlippedView* arcSpacesContent = [[FlippedView alloc] initWithFrame:panelContent.bounds];
  arcSpacesContent.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
  arcSpacesContent.wantsLayer = YES;
  arcSpacesContent.layer.backgroundColor = (isEmbeddedNuxPresentation ? NSColor.clearColor : NSColor.whiteColor).CGColor;
  arcSpacesContent.hidden = YES;
  [panelContent addSubview:arcSpacesContent];

  FlippedView* safariContent = [[FlippedView alloc] initWithFrame:panelContent.bounds];
  safariContent.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
  safariContent.wantsLayer = YES;
  safariContent.layer.backgroundColor = (isEmbeddedNuxPresentation ? NSColor.clearColor : NSColor.whiteColor).CGColor;
  safariContent.hidden = YES;
  [panelContent addSubview:safariContent];

  FlippedView* chromeAccessContent = [[FlippedView alloc] initWithFrame:panelContent.bounds];
  chromeAccessContent.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
  chromeAccessContent.wantsLayer = YES;
  chromeAccessContent.layer.backgroundColor = (isEmbeddedNuxPresentation ? NSColor.clearColor : NSColor.whiteColor).CGColor;
  chromeAccessContent.hidden = YES;
  [panelContent addSubview:chromeAccessContent];

  FlippedView* importContent = [[FlippedView alloc] initWithFrame:panelContent.bounds];
  importContent.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
  importContent.wantsLayer = YES;
  importContent.layer.backgroundColor = (isEmbeddedNuxPresentation ? NSColor.clearColor : NSColor.whiteColor).CGColor;
  importContent.hidden = YES;
  [panelContent addSubview:importContent];

  dialogHelper.sourceContent = sourceContent;
  dialogHelper.arcSpacesContent = arcSpacesContent;
  dialogHelper.safariContent = safariContent;
  dialogHelper.chromeAccessContent = chromeAccessContent;
  dialogHelper.passwordContent = passwordContent;
  dialogHelper.nuxPasswordPromptImagePath = passwordPromptImagePath;
  dialogHelper.importContent = importContent;

  NSMutableArray<NSView*>* sourceKeyViews = [NSMutableArray array];
  if (isEmbeddedNuxPresentation) {
    [sourceKeyViews addObjectsFromArray:[dialogHelper installNuxSourceInView:sourceContent
                                                               browserCards:browserCards
                                                                   warnings:discoveryWarnings
                                                              targetAppName:targetAppName]];
  } else {
  CGFloat leftWidth = 560.0;
  CGFloat heroX = leftWidth;
  CGFloat heroWidth = NSWidth(sourceContent.bounds) - heroX;
  CGFloat heroHeight = NSHeight(sourceContent.bounds);
  NSImage* brandHeroImage = SettingsAssetImage(@"settings/browser-import/browser-import-source-hero.png");
  if (!brandHeroImage) {
    brandHeroImage = AccountHeroAssetImage(@"brand-imagery.png");
  }
  if (brandHeroImage) {
    BrandImportHeroView* heroView = [[BrandImportHeroView alloc] initWithFrame:NSMakeRect(heroX, 0, heroWidth, heroHeight)
                                                                         image:brandHeroImage];
    heroView.autoresizingMask = NSViewHeightSizable | NSViewMinXMargin;
    [sourceContent addSubview:heroView];
  } else {
    MetalHeroView* heroView = [[MetalHeroView alloc] initWithFrame:NSMakeRect(heroX, 0, heroWidth, heroHeight)];
    heroView.autoresizingMask = NSViewHeightSizable | NSViewMinXMargin;
    // The hero view fills the right side of the panel edge-to-edge; let the window's
    // own corner mask round the outer corners so we don't leave white triangles where
    // a larger inner radius would cut inward from the window's smaller radius.
    heroView.layer.cornerRadius = 0.0;
    heroView.metalLayer.cornerRadius = 0.0;
    if (@available(macOS 10.13, *)) {
      heroView.layer.maskedCorners = 0;
      heroView.metalLayer.maskedCorners = 0;
    }
    heroView.metalLayer.drawableSize = NSMakeSize(
      heroWidth * (panel.backingScaleFactor ?: 2.0),
      heroHeight * (panel.backingScaleFactor ?: 2.0));
    [sourceContent addSubview:heroView];
  }

  NSTextField* sourceTitle = [NSTextField labelWithString:BrowserImportDisplayTitleText(@"Bring your workspace with you")];
  sourceTitle.font = BrowserImportDisplayTitleFont(26.0, NSFontWeightSemibold);
  sourceTitle.textColor = BrowserImportLightPrimaryTextColor();
  sourceTitle.frame = NSMakeRect(34, 40, leftWidth - 68, 34);
  [sourceContent addSubview:sourceTitle];

  NSString* sourceBodyText = [NSString stringWithFormat:@"Import tabs, profiles, bookmarks, passwords, and history from your current browser so %@ feels familiar right away.", targetAppName];
  NSTextField* sourceBody = [NSTextField wrappingLabelWithString:sourceBodyText];
  sourceBody.font = RadiusNuxSansFont(15, NSFontWeightRegular);
  sourceBody.textColor = BrowserImportLightSecondaryTextColor();
  sourceBody.preferredMaxLayoutWidth = leftWidth - 84;
  sourceBody.frame = NSMakeRect(34, 89, leftWidth - 84, 46);
  [sourceContent addSubview:sourceBody];

  BOOL hasDiscoveryWarnings = discoveryWarnings.count > 0;
  CGFloat browserScrollY = hasDiscoveryWarnings ? 214.0 : 154.0;
  CGFloat browserScrollHeight = hasDiscoveryWarnings ? 240.0 : 300.0;
  NSScrollView* browserScroll = [[NSScrollView alloc] initWithFrame:NSMakeRect(34, browserScrollY, 492, browserScrollHeight)];
  browserScroll.drawsBackground = NO;
  browserScroll.hasVerticalScroller = NO;
  browserScroll.autohidesScrollers = YES;
  browserScroll.borderType = NSNoBorder;
  [sourceContent addSubview:browserScroll];

  NSMutableArray* renderedCards = [NSMutableArray array];
  if (browserCards.count > 0) {
    [renderedCards addObjectsFromArray:browserCards];
  } else if (!hasDiscoveryWarnings) {
    [renderedCards addObject:@{
      @"browserName" : @"Chrome",
      @"profileCount" : @(profileCount),
      @"profileNames" : @[],
      @"colorHex" : @(0x4285F4),
    }];
  }
  const CGFloat browserCardWidth = 240.0;
  const CGFloat browserCardHeight = 92.0;
  const CGFloat browserCardGap = 12.0;
  const NSUInteger browserColumnCount = 2;
  const NSUInteger manualPasswordCardIndex = renderedCards.count;
  const NSUInteger browserRowCount = (renderedCards.count + 1 + browserColumnCount - 1) / browserColumnCount;
  const CGFloat browserDocWidth = browserColumnCount * browserCardWidth + (browserColumnCount - 1) * browserCardGap;
  const CGFloat manualPasswordCardX = (manualPasswordCardIndex % browserColumnCount) * (browserCardWidth + browserCardGap);
  const CGFloat manualPasswordCardY = (manualPasswordCardIndex / browserColumnCount) * (browserCardHeight + browserCardGap);
  const CGFloat browserDocHeight = MAX(browserScroll.frame.size.height, browserRowCount * browserCardHeight + (browserRowCount - 1) * browserCardGap);
  browserScroll.hasVerticalScroller = browserDocHeight > browserScroll.frame.size.height;
  FlippedView* browserList = [[FlippedView alloc] initWithFrame:NSMakeRect(0, 0, browserDocWidth, browserDocHeight)];
  browserList.wantsLayer = YES;
  browserList.layer.backgroundColor = NSColor.clearColor.CGColor;
  browserScroll.documentView = browserList;

  if (hasDiscoveryWarnings) {
    NSView* warningBanner = [[NSView alloc] initWithFrame:NSMakeRect(34, 148, 492, 50)];
    warningBanner.wantsLayer = YES;
    warningBanner.layer.backgroundColor = HexColor(0xFFF4E5).CGColor;
    warningBanner.layer.cornerRadius = 10.0;
    [sourceContent addSubview:warningBanner];

    NSString* warningText = NativeString(discoveryWarnings.firstObject, @"Some browser profiles could not be read.");
    NSTextField* warningLabel = [NSTextField wrappingLabelWithString:warningText];
    warningLabel.font = RadiusNuxSansFont(12.5, NSFontWeightMedium);
    warningLabel.textColor = HexColor(0x6F4A12);
    warningLabel.lineBreakMode = NSLineBreakByTruncatingTail;
    warningLabel.maximumNumberOfLines = 2;
    warningLabel.frame = NSMakeRect(12, 8, 375, 34);
    [warningBanner addSubview:warningLabel];

    NSString* retryTitle = @"Try Again";
    SEL retryAction = @selector(rediscover:);
    NSButton* retryButton = [NSButton buttonWithTitle:retryTitle target:dialogHelper action:retryAction];
    retryButton.bordered = NO;
    retryButton.font = RadiusNuxSansFont(13, NSFontWeightSemibold);
    retryButton.wantsLayer = YES;
    retryButton.layer.cornerRadius = 7.0;
    retryButton.layer.backgroundColor = HexColor(0xF2D19C).CGColor;
    retryButton.contentTintColor = HexColor(0x5A3A0B);
    retryButton.frame = NSMakeRect(398, 9, 82, 32);
    [warningBanner addSubview:retryButton];
    [sourceKeyViews addObject:retryButton];
  }

  for (NSUInteger index = 0; index < renderedCards.count; index++) {
    NSDictionary* cardData = renderedCards[index];
    NSUInteger column = index % browserColumnCount;
    NSUInteger row = index / browserColumnCount;
    CGFloat cardX = column * (browserCardWidth + browserCardGap);
    CGFloat cardY = row * (browserCardHeight + browserCardGap);
    BrowserImportCardButton* browserCard = [[BrowserImportCardButton alloc] initWithFrame:NSMakeRect(cardX, cardY, browserCardWidth, browserCardHeight)];
    browserCard.title = @"";
    browserCard.bordered = NO;
    browserCard.focusRingType = NSFocusRingTypeNone;
    [browserCard setButtonType:NSButtonTypeMomentaryChange];
    browserCard.target = dialogHelper;
    browserCard.action = @selector(toggleBrowserSelection:);
    browserCard.wantsLayer = YES;
    browserCard.layer.backgroundColor = HexColor(0xF5F5F6).CGColor;
    browserCard.layer.cornerRadius = 12.0;
    browserCard.layer.borderColor = [NSColor clearColor].CGColor;
    browserCard.layer.borderWidth = 0.0;
    [browserList addSubview:browserCard];
    [sourceKeyViews addObject:browserCard];

    NSNumber* colorValue = DictionaryValue(cardData, @"colorHex");
    NSColor* accent = [colorValue respondsToSelector:@selector(unsignedIntValue)]
                        ? HexColor([colorValue unsignedIntValue])
                        : HexColor(0x4285F4);

    NSString* iconPath = NativeString(DictionaryValue(cardData, @"iconImagePath"), @"");
    NSImage* iconImage = iconPath.length > 0 ? [[NSImage alloc] initWithContentsOfFile:iconPath] : nil;
    if (iconImage) {
      NSNumber* iconSizeValue = DictionaryValue(cardData, @"iconSize");
      CGFloat iconSize = [iconSizeValue respondsToSelector:@selector(doubleValue)]
                           ? MAX(36.0, MIN(58.0, [iconSizeValue doubleValue] * 1.3))
                           : 54.0;
      const CGFloat iconSlotSize = 60.0;
      const CGFloat iconSlotX = 12.0;
      CGFloat iconX = iconSlotX + ((iconSlotSize - iconSize) / 2.0);
      CGFloat iconY = (browserCardHeight - iconSize) / 2.0;
      NSImageView* iconView = [[NSImageView alloc] initWithFrame:NSMakeRect(iconX, iconY, iconSize, iconSize)];
      iconView.image = iconImage;
      iconView.imageScaling = NSImageScaleProportionallyUpOrDown;
      iconView.wantsLayer = YES;
      iconView.layer.minificationFilter = kCAFilterTrilinear;
      iconView.layer.magnificationFilter = kCAFilterLinear;
      [browserCard addSubview:iconView];
    } else {
      NSView* iconPlate = [[NSView alloc] initWithFrame:NSMakeRect(13, 13, 48, 48)];
      iconPlate.wantsLayer = YES;
      iconPlate.layer.backgroundColor = accent.CGColor;
      iconPlate.layer.cornerRadius = 14.0;
      [browserCard addSubview:iconPlate];

      NSString* browserName = NativeString(DictionaryValue(cardData, @"browserName"), @"Browser");
      NSString* initial = browserName.length > 0 ? [[browserName substringToIndex:1] uppercaseString] : @"B";
      NSTextField* initialLabel = [NSTextField labelWithString:initial];
      initialLabel.font = RadiusNuxSansFont(25, NSFontWeightSemibold);
      initialLabel.textColor = NSColor.whiteColor;
      initialLabel.alignment = NSTextAlignmentCenter;
      initialLabel.frame = NSMakeRect(0, 7, 48, 30);
      [iconPlate addSubview:initialLabel];
    }

    NSString* browserName = NativeString(DictionaryValue(cardData, @"browserName"), @"Browser");
    NSString* browserId = NativeString(DictionaryValue(cardData, @"browser"), @"");
    if (browserId.length == 0) {
      browserId = [[browserName lowercaseString] stringByReplacingOccurrencesOfString:@" " withString:@"-"];
    }
    browserCard.browserId = browserId;
    BOOL hideProfileCount = [browserId isEqualToString:@"safari"] ||
                            (chromeAccessRequired && [browserId isEqualToString:@"chrome"]);
    NSTextField* browserLabel = [NSTextField labelWithString:browserName];
    browserLabel.font = RadiusNuxSansFont(17, NSFontWeightSemibold);
    browserLabel.textColor = BrowserImportLightPrimaryTextColor();
    browserLabel.lineBreakMode = NSLineBreakByTruncatingTail;
    browserLabel.frame = NSMakeRect(82, hideProfileCount ? 34.0 : 26.0, 112, 22);
    [browserCard addSubview:browserLabel];

    NSInteger cardProfileCount = [DictionaryValue(cardData, @"profileCount") respondsToSelector:@selector(integerValue)] ? [DictionaryValue(cardData, @"profileCount") integerValue] : 0;
    NSString* countUnit = [browserId isEqualToString:@"arc"] ? @"space" : @"profile";
    NSArray<NSDictionary*>* profiles = NativeArray(DictionaryValue(cardData, @"profiles"));
    if (!profiles) profiles = @[];
    NSArray<NSDictionary*>* importItems = NativeArray(DictionaryValue(cardData, @"importItems"));
    if (!importItems) importItems = @[];
    NSButton* profileButton = nil;
    if ([browserId isEqualToString:@"arc"]) {
      NSString* pluralUnit = cardProfileCount == 1 ? countUnit : [NSString stringWithFormat:@"%@s", countUnit];
      NSTextField* profileLabel = [NSTextField labelWithString:[NSString stringWithFormat:@"%ld %@", (long)cardProfileCount, pluralUnit]];
      profileLabel.font = RadiusNuxSansFont(14, NSFontWeightMedium);
      profileLabel.textColor = BrowserImportLightSecondaryTextColor();
      profileLabel.lineBreakMode = NSLineBreakByTruncatingTail;
      profileLabel.frame = NSMakeRect(82, 50, 112, 20);
      [browserCard addSubview:profileLabel];
    } else if (!hideProfileCount) {
      NSView* profileHoverBackground = [[NSView alloc] initWithFrame:NSMakeRect(78, 48, 102, 22)];
      profileHoverBackground.wantsLayer = YES;
      profileHoverBackground.layer.backgroundColor = HexColor(0xE8E8EA).CGColor;
      profileHoverBackground.layer.cornerRadius = 4.0;
      profileHoverBackground.hidden = YES;
      [browserCard addSubview:profileHoverBackground];
      browserCard.profileHoverBackground = profileHoverBackground;

      profileButton = [[HoverPillButton alloc] initWithFrame:NSMakeRect(82, 48, 102, 24)];
      profileButton.bordered = NO;
      profileButton.focusRingType = NSFocusRingTypeNone;
      profileButton.font = RadiusNuxSansFont(14, NSFontWeightMedium);
      profileButton.alignment = NSTextAlignmentLeft;
      profileButton.contentTintColor = BrowserImportLightSecondaryTextColor();
      if (@available(macOS 11.0, *)) {
        NSImage* pencilImage = [NSImage imageWithSystemSymbolName:@"pencil" accessibilityDescription:@"Edit profiles"];
        NSImageSymbolConfiguration* pencilConfig = [NSImageSymbolConfiguration configurationWithPointSize:12.5 weight:NSFontWeightSemibold];
        pencilImage = [pencilImage imageWithSymbolConfiguration:pencilConfig] ?: pencilImage;
        [pencilImage setTemplate:YES];
        ((HoverPillButton*)profileButton).hoverImage = pencilImage;
        profileButton.imagePosition = NSImageRight;
        profileButton.imageScaling = NSImageScaleProportionallyDown;
        if ([profileButton respondsToSelector:@selector(setImageHugsTitle:)]) {
          profileButton.imageHugsTitle = YES;
        }
      }
      [browserCard addSubview:profileButton];
      browserCard.profileButton = (HoverPillButton*)profileButton;
    }

    NSButton* selectorRing = [[NSButton alloc] initWithFrame:NSMakeRect(browserCardWidth - 52, 34, 24, 24)];
    selectorRing.title = @"";
    selectorRing.bordered = NO;
    selectorRing.focusRingType = NSFocusRingTypeNone;
    [selectorRing setButtonType:NSButtonTypeMomentaryChange];
    selectorRing.wantsLayer = YES;
    selectorRing.layer.cornerRadius = 12.0;
    selectorRing.layer.borderWidth = 1.5;
    selectorRing.layer.borderColor = HexColor(0xB9BDC3).CGColor;
    selectorRing.layer.backgroundColor = NSColor.whiteColor.CGColor;
    [browserCard addSubview:selectorRing];

    NSView* selectorDot = [[NSView alloc] initWithFrame:NSMakeRect(7, 7, 10, 10)];
    selectorDot.wantsLayer = YES;
    selectorDot.layer.cornerRadius = 5.0;
    selectorDot.layer.backgroundColor = HexColor(0x1D1D1F).CGColor;
    selectorDot.hidden = YES;
    [selectorRing addSubview:selectorDot];

    [dialogHelper registerBrowserCard:browserCard
                         selectorRing:selectorRing
                          selectorDot:selectorDot
                        profileButton:profileButton
                            browserId:browserId
                          browserName:browserName
                          profileUnit:countUnit
                             profiles:profiles
                          importItems:importItems
                             iconPath:iconPath
                         profileCount:cardProfileCount];
  }

  BrowserImportCardButton* manualPasswordCard = [[BrowserImportCardButton alloc] initWithFrame:NSMakeRect(manualPasswordCardX, manualPasswordCardY, browserCardWidth, browserCardHeight)];
  manualPasswordCard.title = @"";
  manualPasswordCard.bordered = NO;
  manualPasswordCard.focusRingType = NSFocusRingTypeNone;
  [manualPasswordCard setButtonType:NSButtonTypeMomentaryChange];
  manualPasswordCard.target = dialogHelper;
  manualPasswordCard.action = @selector(toggleBrowserSelection:);
  manualPasswordCard.wantsLayer = YES;
  manualPasswordCard.layer.backgroundColor = HexColor(0xF5F5F6).CGColor;
  manualPasswordCard.layer.cornerRadius = 12.0;
  manualPasswordCard.layer.borderColor = [NSColor clearColor].CGColor;
  manualPasswordCard.layer.borderWidth = 0.0;
  [browserList addSubview:manualPasswordCard];
  [sourceKeyViews addObject:manualPasswordCard];

  NSButton* manualSelectorRing = [[NSButton alloc] initWithFrame:NSMakeRect(browserCardWidth - 46, 34, 24, 24)];
  manualSelectorRing.title = @"";
  manualSelectorRing.bordered = NO;
  manualSelectorRing.focusRingType = NSFocusRingTypeNone;
  [manualSelectorRing setButtonType:NSButtonTypeMomentaryChange];
  manualSelectorRing.wantsLayer = YES;
  manualSelectorRing.layer.cornerRadius = 12.0;
  manualSelectorRing.layer.borderWidth = 1.5;
  manualSelectorRing.layer.borderColor = HexColor(0xB9BDC3).CGColor;
  manualSelectorRing.layer.backgroundColor = NSColor.whiteColor.CGColor;
  [manualPasswordCard addSubview:manualSelectorRing];

  NSView* manualSelectorDot = [[NSView alloc] initWithFrame:NSMakeRect(7, 7, 10, 10)];
  manualSelectorDot.wantsLayer = YES;
  manualSelectorDot.layer.cornerRadius = 5.0;
  manualSelectorDot.layer.backgroundColor = HexColor(0x1D1D1F).CGColor;
  manualSelectorDot.hidden = YES;
  [manualSelectorRing addSubview:manualSelectorDot];

  PassthroughLabel* manualPasswordLabel = [[PassthroughLabel alloc] initWithFrame:NSMakeRect(18, 18, 170, 58)];
  manualPasswordLabel.stringValue = @"No, I want to type in all my passwords!";
  manualPasswordLabel.bezeled = NO;
  manualPasswordLabel.drawsBackground = NO;
  manualPasswordLabel.editable = NO;
  manualPasswordLabel.selectable = NO;
  manualPasswordLabel.font = RadiusNuxSansFont(16, NSFontWeightSemibold);
  manualPasswordLabel.textColor = HexColor(0x5C5C61);
  manualPasswordLabel.lineBreakMode = NSLineBreakByWordWrapping;
  manualPasswordLabel.maximumNumberOfLines = 2;
  [manualPasswordCard addSubview:manualPasswordLabel];

  [dialogHelper registerBrowserCard:manualPasswordCard
                       selectorRing:manualSelectorRing
                        selectorDot:manualSelectorDot
                      profileButton:nil
                          browserId:kBrowserImportManualPasswordsChoiceId
                        browserName:@"Type passwords again"
                        profileUnit:@"profile"
                           profiles:@[]
                        importItems:@[]
                           iconPath:@""
                       profileCount:0];

  NSButton* nextButton = [self makePrimaryActionButton:@"Next ↩" action:@selector(next:)];
  nextButton.target = dialogHelper;
  nextButton.keyEquivalent = @"\r";
  nextButton.font = RadiusNuxSansFont(16.5, NSFontWeightSemibold);
  nextButton.frame = NSMakeRect(leftWidth - 134, 482, 100, 38);
  nextButton.layer.cornerRadius = 8.0;
  [self adjustTrailingReturnGlyphForButton:nextButton baselineOffset:-1.0];
  [sourceContent addSubview:nextButton];
  [sourceKeyViews addObject:nextButton];
  for (NSUInteger index = 0; index < sourceKeyViews.count; index += 1) {
    NSView* keyView = sourceKeyViews[index];
    keyView.nextKeyView = sourceKeyViews[(index + 1) % sourceKeyViews.count];
  }
  if (sourceKeyViews.count > 0) {
    panelContent.nextKeyView = sourceKeyViews.firstObject;
    sourceContent.nextKeyView = sourceKeyViews.firstObject;
    browserList.nextKeyView = sourceKeyViews.firstObject;
  }
  dialogHelper.nextButton = nextButton;
  }
  [dialogHelper installChromeAccessViewInView:chromeAccessContent retry:resumeChromeImport && chromeAccessRequired];
  [dialogHelper installProfileSelectionOverlayInView:sourceContent targetAppName:targetAppName];
  [dialogHelper installArcSpacesViewInView:arcSpacesContent targetAppName:targetAppName];
  [dialogHelper installSafariImportViewInView:safariContent
                                    imagePath:safariExportImagePath
                                targetAppName:targetAppName];

  if (isEmbeddedNuxPresentation) {
    [dialogHelper installNuxPasswordConsentInView:passwordContent];
  } else {
  NSString* fallbackAppName = [NSRunningApplication currentApplication].localizedName ?: @"Radius";
  if ([fallbackAppName isEqualToString:@"Electron"]) fallbackAppName = @"Radius";
  NSString* importAppName = targetAppName.length > 0 ? targetAppName : fallbackAppName;
  NSTextField* passwordTitle = [NSTextField labelWithString:BrowserImportDisplayTitleText(@"Import your passwords")];
  passwordTitle.font = BrowserImportDisplayTitleFont(26.0, NSFontWeightRegular);
  passwordTitle.textColor = BrowserImportLightPrimaryTextColor();
  passwordTitle.lineBreakMode = NSLineBreakByClipping;
  passwordTitle.frame = NSMakeRect(43, 56, 540, 36);
  [passwordContent addSubview:passwordTitle];

  NSTextField* passwordIntro = [NSTextField wrappingLabelWithString:[NSString stringWithFormat:@"Bring over the passwords saved in your browser. They stay secure on this device; %@ won't upload or view them.", importAppName]];
  passwordIntro.font = RadiusNuxSansFont(15, NSFontWeightRegular);
  passwordIntro.textColor = BrowserImportLightSecondaryTextColor();
  passwordIntro.preferredMaxLayoutWidth = 420.0;
  passwordIntro.frame = NSMakeRect(43, 111, 430, 76);
  [passwordContent addSubview:passwordIntro];

  NSString* passwordBodyText = @"To finish the import, macOS will ask for your computer password. Enter your password, then click \"Allow\" to continue.";
  NSTextField* passwordBody = [NSTextField wrappingLabelWithString:passwordBodyText];
  passwordBody.font = RadiusNuxSansFont(15, NSFontWeightRegular);
  passwordBody.textColor = BrowserImportLightSecondaryTextColor();
  passwordBody.preferredMaxLayoutWidth = 420.0;
  passwordBody.frame = NSMakeRect(43, 220, 430, 66);
  [passwordContent addSubview:passwordBody];

  NSTextField* passwordFootnote = [NSTextField labelWithString:@"You may be asked for your password more than once."];
  passwordFootnote.font = RadiusNuxSansFont(15, NSFontWeightSemibold);
  passwordFootnote.textColor = BrowserImportLightSecondaryTextColor();
  passwordFootnote.frame = NSMakeRect(43, 303, 430, 22);
  [passwordContent addSubview:passwordFootnote];

  NSImage* promptImage = passwordPromptImagePath.length > 0 ? [[NSImage alloc] initWithContentsOfFile:passwordPromptImagePath] : nil;
  if (promptImage) {
    const CGFloat promptImageWidth = 360.0;
    NSImageView* promptImageView = [[NSImageView alloc] initWithFrame:NSMakeRect(NSWidth(passwordContent.bounds) - promptImageWidth, 70, promptImageWidth, 330)];
    promptImageView.imageScaling = NSImageScaleProportionallyUpOrDown;
    promptImageView.image = promptImage;
    promptImageView.wantsLayer = YES;
    promptImageView.layer.cornerRadius = 24.0;
    promptImageView.layer.masksToBounds = YES;
    [passwordContent addSubview:promptImageView];
  }

  NSButton* skipButton = [self makeButton:@"Skip Password Import" action:@selector(skipPasswordImport:)];
  skipButton.target = dialogHelper;
  skipButton.bordered = NO;
  skipButton.font = RadiusNuxSansFont(14.5, NSFontWeightMedium);
  skipButton.wantsLayer = YES;
  skipButton.layer.cornerRadius = 8.0;
  skipButton.layer.backgroundColor = HexColor(0xE8E8ED).CGColor;
  skipButton.contentTintColor = BrowserImportLightSecondaryTextColor();
  skipButton.frame = NSMakeRect(43, 473, 164, 38);
  [passwordContent addSubview:skipButton];

  NSButton* importButton = [self makePrimaryActionButton:@"Import Passwords ↩" action:@selector(confirmPasswordImport:)];
  importButton.target = dialogHelper;
  importButton.keyEquivalent = @"\r";
  importButton.font = RadiusNuxSansFont(15.5, NSFontWeightSemibold);
  importButton.frame = NSMakeRect(353, 473, 176, 38);
  importButton.layer.cornerRadius = 8.0;
  [self adjustTrailingReturnGlyphForButton:importButton baselineOffset:-1.0];
  [passwordContent addSubview:importButton];
  }

  RadiusAgentActivateApp();
  if (!isEmbeddedNuxPresentation && !reusingImportPanel) {
    [panel center];
    RadiusAgentApplyWindowPlacement(panel);
  }
  [panel makeKeyAndOrderFront:nil];
  self.browserImportPanel = panel;
  self.browserImportDialogHelper = dialogHelper;
  if (reusingImportPanel) {
    [dialogHelper showImportStepView:chromeAccessContent direction:1.0 animated:NO];
  }

  void (^clearImportDialogState)(BOOL) = ^(BOOL notifyNuxClose) {
    if (self.browserImportDialogHelper != dialogHelper) return;
    if (!isEmbeddedNuxPresentation) {
      // The returning chooser owns the last reference used by the later drain.
      // Close it through the ownership-aware path before releasing that state.
      [self closeBrowserImportDialog];
      return;
    }
    self.browserImportPanel = nil;
    self.browserImportDialogHelper = nil;
    if (isEmbeddedNuxPresentation) {
      [[RadiusNuxWindowController sharedController] dismissImportContentAnimated:YES
        closeWindow:notifyNuxClose && !dialogHelper.cancellationRequested];
    }
  };

  if (resumeChromeImport && dialogHelper.browserCardButtons[@"chrome"]) {
    [dialogHelper setBrowserId:@"chrome" selected:YES];
    // A readable but empty Chrome directory returns to source selection with a warning.
    resumeChromeImport = chromeAccessRequired || [dialogHelper.browserProfiles[@"chrome"] count] > 0;
  } else {
    resumeChromeImport = NO;
  }
  if (isEmbeddedNuxPresentation) {
    if(dialogHelper.reviewPreparedImport){
      NSString* browserId=NativeString(DictionaryValue(browserCards.firstObject,@"browser"),@"");
      [dialogHelper setBrowserId:browserId selected:YES];
      dialogHelper.safariArchivePath=NativeString(DictionaryValue(data,@"safariArchivePath"),@"");
      [dialogHelper showImportStepView:sourceContent direction:1 animated:NO];
      [dialogHelper renderNuxProfileSelection:browserId];
      NSModalResponse response=[dialogHelper runModalForImportWindow:panel];
      BOOL confirmed=response==NSModalResponseOK&&dialogHelper.nuxImportRequested;
      if(!confirmed)clearImportDialogState(NO);
      return @{@"confirmed":@(confirmed),@"importPasswords":@(confirmed),
        @"selectedBrowsers":dialogHelper.selectedBrowserIds.copy?:@[],
        @"selectedProfileIds":[dialogHelper selectedProfileIdsForSelectedBrowsers]?:@[]};
    }
    NSDictionary* result = [dialogHelper runNuxSelectionInPanel:panel resumeChromeImport:resumeChromeImport];
    if (![result[@"confirmed"] boolValue]) clearImportDialogState(![result[@"rediscover"] boolValue]);
    return result;
  }
  BOOL shouldShowPasswordPrompt = NO;
  BOOL chromeAccessGranted = NO;
  while (!shouldShowPasswordPrompt) {
    dialogHelper.modalResponse = NSModalResponseCancel;
    NSModalResponse sourceResponse = kBrowserImportNextResponse;
    if (!resumeChromeImport) {
      BOOL hasActiveImportStep = dialogHelper.currentImportStepContent != nil;
      [dialogHelper showImportStepView:sourceContent
                             direction:-1.0
                              animated:hasActiveImportStep];
      [panel makeKeyAndOrderFront:nil];
      if (sourceKeyViews.count > 0) {
        [panel makeFirstResponder:sourceKeyViews.firstObject];
      }
      sourceResponse = [dialogHelper runModalForImportWindow:panel];
    }
    resumeChromeImport = NO;
    if (sourceResponse == kBrowserImportRediscoverResponse) {
      clearImportDialogState(NO);
      return @{
        @"confirmed" : @NO,
        @"rediscover" : @YES,
        @"importPasswords" : @NO,
        @"selectedBrowsers" : @[],
        @"selectedProfileIds" : @[],
        @"safariArchivePath" : @"",
      };
    }
    if (sourceResponse != kBrowserImportNextResponse) {
      clearImportDialogState(YES);
      return @{@"confirmed" : @NO,
        @"importPasswords" : @NO,
        @"selectedBrowsers" : @[]};
    }

    NSString* selectedBrowserId = dialogHelper.selectedBrowserIds.firstObject ?: @"";
    if ([selectedBrowserId isEqualToString:kBrowserImportManualPasswordsChoiceId]) {
      return @{
        @"confirmed" : @YES,
        @"importPasswords" : @NO,
        @"selectedBrowsers" : @[],
        @"selectedProfileIds" : @[],
        @"safariArchivePath" : @"",
      };
    }

    if ([selectedBrowserId isEqualToString:@"chrome"] && chromeAccessRequired) {
      EmitChromeImportAccessEvent(@"shown", 0);
      dialogHelper.modalResponse = NSModalResponseCancel;
      [dialogHelper showImportStepView:chromeAccessContent direction:1.0 animated:YES];
      [panel makeFirstResponder:dialogHelper.chromeAccessContinueButton];
      NSModalResponse accessResponse = [dialogHelper runModalForImportWindow:panel];
      if (accessResponse == kBrowserImportChromeAccessGrantedResponse) {
        // The folder grant is enough to advance to consent. Profile discovery
        // runs later, under the existing import progress screen.
        chromeAccessGranted = YES;
        shouldShowPasswordPrompt = YES;
        continue;
      }
      if (accessResponse == kBrowserImportSkipResponse) {
        return @{
          @"confirmed" : @YES,
          @"importPasswords" : @NO,
          @"selectedBrowsers" : @[],
          @"selectedProfileIds" : @[],
        };
      }
      clearImportDialogState(YES);
      return @{@"confirmed" : @NO, @"importPasswords" : @NO, @"selectedBrowsers" : @[]};
    }

    if ([selectedBrowserId isEqualToString:@"arc"] && [dialogHelper arcProfiles].count > 0) {
      dialogHelper.modalResponse = NSModalResponseCancel;
      [dialogHelper showArcSpacesSelectionScreen];
      [panel makeKeyAndOrderFront:nil];
      NSModalResponse arcResponse = [dialogHelper runModalForImportWindow:panel];
      if (arcResponse == kBrowserImportBackResponse) {
        continue;
      }
      if (arcResponse != kBrowserImportArcSpacesResponse) {
        clearImportDialogState(YES);
        return @{@"confirmed" : @NO,
          @"importPasswords" : @NO,
          @"selectedBrowsers" : @[]};
      }
    } else if ([selectedBrowserId isEqualToString:@"safari"]) {
      dialogHelper.modalResponse = NSModalResponseCancel;
      [dialogHelper showSafariImportScreen];
      [panel makeKeyAndOrderFront:nil];
      NSModalResponse safariResponse = [dialogHelper runModalForImportWindow:panel];
      if (safariResponse != kBrowserImportSafariArchiveResponse) {
        clearImportDialogState(YES);
        return @{@"confirmed" : @NO,
          @"importPasswords" : @NO,
          @"selectedBrowsers" : @[]};
      }
      return @{
        @"confirmed" : @YES,
        @"importPasswords" : @NO,
        @"selectedBrowsers" : dialogHelper.selectedBrowserIds ?: @[],
        @"selectedProfileIds" : [dialogHelper selectedProfileIdsForSelectedBrowsers] ?: @[],
        @"safariArchivePath" : dialogHelper.safariArchivePath ?: @"",
      };
    }

    shouldShowPasswordPrompt = YES;
  }

  dialogHelper.modalResponse = NSModalResponseCancel;
  [dialogHelper showImportStepView:passwordContent
                         direction:1.0
                          animated:YES];
  [panel makeKeyAndOrderFront:nil];
  NSModalResponse passwordResponse = [dialogHelper runModalForImportWindow:panel];
  if (passwordResponse != NSModalResponseOK) {
    clearImportDialogState(YES);
    return @{@"confirmed" : @NO,
      @"importPasswords" : @NO,
      @"selectedBrowsers" : @[]};
  }

  return @{
    @"confirmed" : @YES,
    @"chromeAccessGranted" : @(chromeAccessGranted),
    @"importPasswords" : @(dialogHelper.importPasswords),
    @"selectedBrowsers" : dialogHelper.selectedBrowserIds ?: @[],
    @"selectedProfileIds" : [dialogHelper selectedProfileIdsForSelectedBrowsers] ?: @[],
    @"safariArchivePath" : dialogHelper.safariArchivePath ?: @"",
  };
}
