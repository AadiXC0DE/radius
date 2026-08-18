- (BOOL)showDeviceCodeDialog:(NSString*)code url:(NSString*)url {
  if (!self.window || !self.window.isVisible) return NO;

  CGFloat sheetWidth = 340.0;
  CGFloat sheetHeight = 320.0;
  CGFloat padding = 32.0;
  CGFloat contentWidth = sheetWidth - padding * 2;

  NSPanel* sheet = [[NSPanel alloc] initWithContentRect:NSMakeRect(0, 0, sheetWidth, sheetHeight)
                                              styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskFullSizeContentView
                                                backing:NSBackingStoreBuffered
                                                  defer:NO];
  sheet.titleVisibility = NSWindowTitleHidden;
  sheet.titlebarAppearsTransparent = YES;
  sheet.movable = NO;

  NSView* content = sheet.contentView;
  CGFloat y = sheetHeight;

  // GitHub mark logo via CGPath (Octicon mark-github, viewBox 0 0 16 16)
  y -= 56.0;
  CGFloat logoSize = 40.0;
  CGFloat s = logoSize / 16.0; // scale from 16x16 viewBox

  NSImage* ghLogo = [[NSImage alloc] initWithSize:NSMakeSize(logoSize, logoSize)];
  [ghLogo lockFocus];
  CGContextRef ctx = [[NSGraphicsContext currentContext] CGContext];
  // Flip vertically: SVG y=0 is top, CG y=0 is bottom
  CGContextTranslateCTM(ctx, 0, logoSize);
  CGContextScaleCTM(ctx, s, -s);

  CGMutablePathRef p = CGPathCreateMutable();
  // Official GitHub Octicon mark-github-16 path
  CGPathMoveToPoint(p, NULL, 8, 0);
  CGPathAddCurveToPoint(p, NULL, 3.58, 0, 0, 3.58, 0, 8);
  CGPathAddCurveToPoint(p, NULL, 0, 11.54, 2.29, 14.53, 5.47, 15.59);
  CGPathAddCurveToPoint(p, NULL, 5.87, 15.66, 6.02, 15.42, 6.02, 15.21);
  CGPathAddCurveToPoint(p, NULL, 6.02, 15.02, 6.01, 14.39, 6.01, 13.72);
  CGPathAddCurveToPoint(p, NULL, 3.78, 14.22, 3.31, 12.81, 3.31, 12.81);
  CGPathAddCurveToPoint(p, NULL, 2.93, 11.88, 2.38, 11.72, 2.38, 11.72);
  CGPathAddCurveToPoint(p, NULL, 1.61, 11.19, 2.45, 11.20, 2.45, 11.20);
  CGPathAddCurveToPoint(p, NULL, 3.32, 11.26, 3.78, 12.10, 3.78, 12.10);
  CGPathAddCurveToPoint(p, NULL, 4.51, 13.38, 5.71, 13.04, 6.03, 12.85);
  CGPathAddCurveToPoint(p, NULL, 6.10, 12.35, 6.31, 12.01, 6.55, 11.82);
  CGPathAddCurveToPoint(p, NULL, 4.78, 11.63, 2.92, 10.94, 2.92, 7.78);
  CGPathAddCurveToPoint(p, NULL, 2.92, 6.89, 3.23, 6.17, 3.79, 5.61);
  CGPathAddCurveToPoint(p, NULL, 3.72, 5.39, 3.26, 4.56, 3.86, 3.42);
  CGPathAddCurveToPoint(p, NULL, 3.86, 3.42, 4.34, 3.28, 5.98, 4.36);
  CGPathAddCurveToPoint(p, NULL, 6.63, 4.18, 7.33, 4.09, 8, 4.09);
  CGPathAddCurveToPoint(p, NULL, 8.67, 4.09, 9.37, 4.18, 10.02, 4.36);
  CGPathAddCurveToPoint(p, NULL, 11.66, 3.28, 12.14, 3.42, 12.14, 3.42);
  CGPathAddCurveToPoint(p, NULL, 12.74, 4.56, 12.28, 5.39, 12.21, 5.61);
  CGPathAddCurveToPoint(p, NULL, 12.77, 6.17, 13.08, 6.89, 13.08, 7.78);
  CGPathAddCurveToPoint(p, NULL, 13.08, 10.95, 11.22, 11.63, 9.44, 11.82);
  CGPathAddCurveToPoint(p, NULL, 9.74, 12.07, 9.99, 12.54, 9.99, 13.28);
  CGPathAddCurveToPoint(p, NULL, 9.99, 14.26, 9.98, 15.04, 9.98, 15.21);
  CGPathAddCurveToPoint(p, NULL, 9.98, 15.42, 10.13, 15.67, 10.55, 15.59);
  CGPathAddCurveToPoint(p, NULL, 13.71, 14.53, 16, 11.53, 16, 8);
  CGPathAddCurveToPoint(p, NULL, 16, 3.58, 12.42, 0, 8, 0);
  CGPathCloseSubpath(p);

  CGContextAddPath(ctx, p);
  CGContextSetFillColorWithColor(ctx, [NSColor labelColor].CGColor);
  CGContextFillPath(ctx);
  CGPathRelease(p);
  [ghLogo unlockFocus];
  [ghLogo setTemplate:YES];

  NSImageView* iconView = [[NSImageView alloc] initWithFrame:NSMakeRect((sheetWidth - logoSize) / 2.0, y, logoSize, logoSize)];
  iconView.image = ghLogo;
  if (@available(macOS 11.0, *)) {
    iconView.contentTintColor = [NSColor labelColor];
  }
  [content addSubview:iconView];

  // Title
  y -= 28.0;
  NSTextField* title = [NSTextField labelWithString:@"Connect to GitHub"];
  title.font = [NSFont systemFontOfSize:16 weight:NSFontWeightBold];
  title.alignment = NSTextAlignmentCenter;
  title.frame = NSMakeRect(padding, y, contentWidth, 22);
  [content addSubview:title];

  // Subtitle
  y -= 22.0;
  NSTextField* subtitle = [NSTextField labelWithString:@"Copy the code below and enter it on GitHub"];
  subtitle.font = [NSFont systemFontOfSize:12 weight:NSFontWeightRegular];
  subtitle.textColor = [NSColor secondaryLabelColor];
  subtitle.alignment = NSTextAlignmentCenter;
  subtitle.frame = NSMakeRect(padding, y, contentWidth, 16);
  [content addSubview:subtitle];

  // Code card (clickable to copy)
  y -= 68.0;
  CGFloat codeCardHeight = 56.0;
  NSButton* codeBtn = [[NSButton alloc] initWithFrame:NSMakeRect(padding, y, contentWidth, codeCardHeight)];
  codeBtn.title = code;
  codeBtn.font = [NSFont monospacedSystemFontOfSize:24 weight:NSFontWeightBold];
  codeBtn.alignment = NSTextAlignmentCenter;
  codeBtn.bordered = NO;
  codeBtn.wantsLayer = YES;
  codeBtn.layer.cornerRadius = 10.0;
  codeBtn.layer.backgroundColor = [NSColor controlBackgroundColor].CGColor;
  codeBtn.layer.borderColor = [[NSColor separatorColor] colorWithAlphaComponent:0.3].CGColor;
  codeBtn.layer.borderWidth = 1.0;
  codeBtn.contentTintColor = [NSColor labelColor];
  codeBtn.toolTip = @"Click to copy code";
  codeBtn.target = self;
  codeBtn.action = @selector(deviceCodeCopyOnly:);
  objc_setAssociatedObject(codeBtn, "deviceCode", code, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  [content addSubview:codeBtn];

  // Copy & Open button (dark/prominent, extra tall)
  y -= 62.0;
  CGFloat btnHeight = 52.0;
  NSButton* copyBtn = [[NSButton alloc] initWithFrame:NSMakeRect(padding, y, contentWidth, btnHeight)];
  copyBtn.title = @"Copy Code & Open GitHub";
  copyBtn.bordered = NO;
  copyBtn.font = [NSFont systemFontOfSize:15 weight:NSFontWeightSemibold];
  copyBtn.wantsLayer = YES;
  copyBtn.layer.cornerRadius = 12.0;
  copyBtn.layer.backgroundColor = [NSColor blackColor].CGColor;
  copyBtn.contentTintColor = [NSColor whiteColor];
  copyBtn.keyEquivalent = @"\r";
  copyBtn.target = self;
  copyBtn.action = @selector(deviceCodeCopyAndOpen:);
  objc_setAssociatedObject(copyBtn, "deviceCode", code, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  objc_setAssociatedObject(copyBtn, "deviceUrl", url, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  [content addSubview:copyBtn];

  // Close X button (top-right)
  NSButton* closeBtn = [NSButton buttonWithTitle:@"" target:self action:@selector(deviceCodeClose:)];
  closeBtn.bordered = NO;
  closeBtn.bezelStyle = NSBezelStyleRounded;
  if (@available(macOS 11.0, *)) {
    closeBtn.image = [NSImage imageWithSystemSymbolName:@"xmark" accessibilityDescription:@"Close"];
    closeBtn.symbolConfiguration = [NSImageSymbolConfiguration configurationWithPointSize:11 weight:NSFontWeightMedium];
    closeBtn.contentTintColor = [NSColor tertiaryLabelColor];
  }
  closeBtn.frame = NSMakeRect(sheetWidth - 36, sheetHeight - 34, 24, 24);
  [content addSubview:closeBtn];

  [self.window beginSheet:sheet completionHandler:nil];

  return YES;
}
