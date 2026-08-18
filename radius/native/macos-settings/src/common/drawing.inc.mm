static void AdjustTrailingReturnGlyphForButton(NSButton* button, CGFloat baselineOffset) {
  NSString* title = button.title ?: @"";
  NSRange glyphRange = [title rangeOfString:@"↩" options:NSBackwardsSearch];
  if (glyphRange.location == NSNotFound) {
    return;
  }

  NSString* buttonTitle = [title stringByReplacingCharactersInRange:glyphRange withString:@""];
  NSMutableAttributedString* attributedTitle = [[NSMutableAttributedString alloc] initWithString:buttonTitle
                                                                                      attributes:@{
                                                                                        NSFontAttributeName : button.font ?: [NSFont systemFontOfSize:15 weight:NSFontWeightSemibold],
                                                                                        NSForegroundColorAttributeName : button.contentTintColor ?: NSColor.whiteColor,
                                                                                      }];
  button.attributedTitle = attributedTitle;

  NSImage* arrowImage = SettingsAssetImage(@"settings/buttons/return-arrow.svg");
  if (!arrowImage) return;

  [arrowImage setTemplate:YES];
  arrowImage.size = NSMakeSize(15.0, 15.0);
  button.image = arrowImage;
  button.imagePosition = NSImageRight;
  button.imageScaling = NSImageScaleProportionallyDown;
  if ([button respondsToSelector:@selector(setImageHugsTitle:)]) {
    button.imageHugsTitle = YES;
  }
  if (button.contentTintColor) {
    [button.image setTemplate:YES];
  }
  (void)baselineOffset;
}

static void SettingsApplyButtonTitleColor(NSButton* button, NSColor* color) {
  if (!button || !color) return;

  NSString* title = button.title ?: @"";
  NSFont* font = button.font ?: [NSFont systemFontOfSize:[NSFont systemFontSize]];
  NSDictionary* attributes = @{
    NSFontAttributeName : font,
    NSForegroundColorAttributeName : color,
  };
  NSAttributedString* attributedTitle = [[NSAttributedString alloc] initWithString:title attributes:attributes];
  button.attributedTitle = attributedTitle;
  button.attributedAlternateTitle = attributedTitle;
}

static BOOL SettingsAppearanceIsDark(NSAppearance* appearance) {
  NSAppearance* resolvedAppearance = appearance ?: NSApp.effectiveAppearance;
  NSArray<NSAppearanceName>* matches = @[ NSAppearanceNameDarkAqua, NSAppearanceNameAqua ];
  NSAppearanceName bestMatch = [resolvedAppearance bestMatchFromAppearancesWithNames:matches];
  return [bestMatch isEqualToString:NSAppearanceNameDarkAqua];
}

static BOOL SettingsViewUsesDarkAppearance(NSView* view) {
  return SettingsAppearanceIsDark(view.effectiveAppearance ?: view.window.effectiveAppearance);
}

static NSColor* SettingsCardBackgroundColorForView(NSView* view) {
  return SettingsViewUsesDarkAppearance(view)
           ? [NSColor colorWithSRGBRed:0.180 green:0.158 blue:0.176 alpha:1.0]
           : HexColor(0xE9E8EF);
}

static NSColor* SettingsCardBorderColorForView(NSView* view) {
  return SettingsViewUsesDarkAppearance(view)
           ? [[NSColor whiteColor] colorWithAlphaComponent:0.10]
           : HexColor(0xDCDBE2);
}

static NSColor* SettingsListBackgroundColorForView(NSView* view) {
  return SettingsViewUsesDarkAppearance(view)
           ? [NSColor colorWithSRGBRed:0.160 green:0.142 blue:0.157 alpha:1.0]
           : [NSColor controlBackgroundColor];
}

static NSColor* SettingsListFooterBackgroundColorForView(NSView* view) {
  return SettingsViewUsesDarkAppearance(view)
           ? [NSColor colorWithSRGBRed:0.190 green:0.170 blue:0.187 alpha:1.0]
           : [NSColor windowBackgroundColor];
}

static NSColor* SettingsSeparatorColorForView(NSView* view, CGFloat alpha) {
  CGFloat clampedAlpha = MAX(0.0, MIN(1.0, alpha));
  return SettingsViewUsesDarkAppearance(view)
           ? [[NSColor whiteColor] colorWithAlphaComponent:clampedAlpha]
           : [[NSColor separatorColor] colorWithAlphaComponent:clampedAlpha];
}

static NSColor* SettingsListBorderColorForView(NSView* view) {
  return SettingsSeparatorColorForView(view, SettingsViewUsesDarkAppearance(view) ? 0.12 : 0.18);
}

static NSColor* BrowserImportLightPrimaryTextColor(void) {
  return HexColor(0x1D1D1F);
}

static NSColor* BrowserImportLightSecondaryTextColor(void) {
  return HexColor(0x6C6C70);
}

static NSView* SettingsListFooterSeparator(CGFloat width, NSView* appearanceSourceView) {
  // Lift the separator one pixel into the list viewport so it visually covers
  // the inset row divider that can sit directly above the footer controls.
  NSView* separator = [[NSView alloc] initWithFrame:NSMakeRect(-1.0, -1.0, width + 2.0, 1.0)];
  separator.wantsLayer = YES;
  separator.layer.backgroundColor = SettingsListBorderColorForView(appearanceSourceView).CGColor;
  return separator;
}

static void DrawAspectFillImage(NSImage* image, NSRect destination, CGFloat fraction, NSCompositingOperation operation) {
  if (!image || image.size.width <= 0 || image.size.height <= 0) return;

  CGFloat sourceAspect = image.size.width / image.size.height;
  CGFloat destinationAspect = NSWidth(destination) / NSHeight(destination);
  NSRect source = NSMakeRect(0, 0, image.size.width, image.size.height);

  if (sourceAspect > destinationAspect) {
    CGFloat width = image.size.height * destinationAspect;
    source.origin.x = floor((image.size.width - width) / 2.0);
    source.size.width = width;
  } else {
    CGFloat height = image.size.width / destinationAspect;
    source.origin.y = floor((image.size.height - height) / 2.0);
    source.size.height = height;
  }

  [image drawInRect:destination fromRect:source operation:operation fraction:fraction respectFlipped:NO hints:nil];
}

static NSRect AspectFillRect(NSSize sourceSize, NSRect destination) {
  if (sourceSize.width <= 0 || sourceSize.height <= 0 || NSWidth(destination) <= 0 || NSHeight(destination) <= 0) {
    return NSZeroRect;
  }

  CGFloat sourceAspect = sourceSize.width / sourceSize.height;
  CGFloat destinationAspect = NSWidth(destination) / NSHeight(destination);
  NSSize filledSize = destination.size;

  if (sourceAspect > destinationAspect) {
    filledSize.width = filledSize.height * sourceAspect;
  } else {
    filledSize.height = filledSize.width / sourceAspect;
  }

  return NSMakeRect(
    floor(NSMinX(destination) + (NSWidth(destination) - filledSize.width) / 2.0),
    floor(NSMinY(destination) + (NSHeight(destination) - filledSize.height) / 2.0),
    ceil(filledSize.width),
    ceil(filledSize.height));
}

static CGFloat ImportFlowDotOffset(NSUInteger index) {
  static const CGFloat offsets[] = {
    -18.0, 7.0, -4.0, 22.0, -12.0, 15.0, -24.0, 3.0,
    19.0, -7.0, 11.0, -16.0, 25.0, -2.0, -21.0, 13.0,
    5.0, -27.0, 17.0, -10.0, 24.0, -5.0, 9.0, -19.0,
    2.0, 21.0, -14.0, 12.0,
  };
  static const NSUInteger offsetCount = sizeof(offsets) / sizeof(offsets[0]);
  return offsets[index % offsetCount];
}

static const NSUInteger kImportFlowDotCount = 38;
static const NSUInteger kImportFlowKeyframeCount = 481;
static const CGFloat kImportFlowAnimationCycleSpan = 4.0;
static const CGFloat kImportFlowPhaseStep = 0.034;
static const CGFloat kImportFlowFrameRate = 30.0;
static const CGFloat kImportFlowMaximumDotRadius = 4.8;
static const CGFloat kImportFlowBadgeForegroundOpacity = 0.30;
static const CGFloat kImportFlowDesignWidth = 380.0;
static const CGFloat kImportFlowDesignHeight = 544.0;

static CGFloat ImportFlowCycleDuration(void) {
  return 1.0 / (kImportFlowFrameRate * kImportFlowPhaseStep);
}

static CGFloat ImportFlowNormalizedPhase(CGFloat phase) {
  CGFloat normalizedPhase = fmod(phase, 1.0);
  return normalizedPhase < 0.0 ? normalizedPhase + 1.0 : normalizedPhase;
}

static CGFloat ImportFlowDotPhaseOffset(NSUInteger index) {
  CGFloat base = ((CGFloat)index + 0.5) / (CGFloat)kImportFlowDotCount;
  CGFloat jitter = sin((CGFloat)index * 2.3999632297) * (0.38 / (CGFloat)kImportFlowDotCount);
  return ImportFlowNormalizedPhase(base + jitter);
}

static CGFloat ImportFlowDotCycleRate(NSUInteger index) {
  static const CGFloat rates[] = {0.75, 1.0, 1.25, 1.0};
  static const NSUInteger rateCount = sizeof(rates) / sizeof(rates[0]);
  return rates[(index * 7) % rateCount];
}

static CGFloat ImportFlowDotPhaseWarp(CGFloat keyTime, NSUInteger index) {
  CGFloat seed = (CGFloat)index * 1.61803398875;
  CGFloat primaryWave = sin(keyTime * 6.28318530717958647692 + seed) * 0.018;
  CGFloat secondaryWave = sin(keyTime * 18.84955592153875943076 + seed * 0.37) * 0.007;
  CGFloat tertiaryWave = sin(keyTime * 43.98229715025710447644 + seed * 0.19) * 0.003;
  return primaryWave + secondaryWave + tertiaryWave;
}

static CGFloat ImportFlowDotPulse(CGFloat progress) {
  CGFloat pulse = 1.0 - fabs(progress - 0.5) * 1.15;
  return MAX(0.0, MIN(1.0, pulse));
}

static BOOL BrowserImportFlowDebugEnabled(void) {
  static BOOL checked = NO;
  static BOOL enabled = NO;
  if (!checked) {
    const char* envValue = getenv("RADIUS_BROWSER_IMPORT_DEBUG");
    enabled = envValue && envValue[0] != '\0' && !(envValue[0] == '0' && envValue[1] == '\0');
    checked = YES;
  }
  return enabled;
}

static void BrowserImportFlowDebugLog(NSString* format, ...) {
  if (!BrowserImportFlowDebugEnabled()) return;
  va_list args;
  va_start(args, format);
  NSString* message = [[NSString alloc] initWithFormat:format arguments:args];
  va_end(args);
  NSLog(@"[browser-import-flow] %@", message);
}

static NSRect ImportFlowBrowserIconSourceRect(void) {
  return NSMakeRect(150.0, 36.0, 92.0, 86.0);
}

static NSRect ImportFlowBrowserIconSlotSourceRect(void) {
  NSRect tileRect = ImportFlowBrowserIconSourceRect();
  CGFloat iconSize = 60.0;
  return NSMakeRect(NSMidX(tileRect) - iconSize / 2.0,
                    NSMidY(tileRect) - iconSize / 2.0,
                    iconSize,
                    iconSize);
}

static CGFloat ImportFlowBrowserIconCornerRadius(void) {
  return 19.0;
}

static NSRect ImportFlowFolderBadgeSourceRect(void) {
  return NSMakeRect(209.0, 285.0, 33.0, 33.0);
}

static NSRect ImportFlowClockBadgeSourceRect(void) {
  return NSMakeRect(144.0, 358.0, 35.0, 35.0);
}

static NSRect ImportFlowRadiusIconSourceRect(void) {
  return NSMakeRect(150.0, 423.0, 92.0, 92.0);
}

static CGFloat ImportFlowRadiusIconCornerRadius(void) {
  return 19.0;
}

static CGFloat ImportFlowRadiusIconBubbleStrokeInset(void) {
  return 12.0;
}

static CGFloat ImportFlowStreamDestinationY(void) {
  return NSMaxY(ImportFlowRadiusIconSourceRect()) - ImportFlowRadiusIconBubbleStrokeInset();
}

static NSPoint ImportFlowLayerSourcePoint(CGFloat progress, NSUInteger index) {
  CGFloat clampedProgress = MAX(0.0, MIN(1.0, progress));
  CGFloat verticalJitter = sin((CGFloat)index * 1.71) * 5.0;
  CGFloat sourceStartY = NSMaxY(ImportFlowBrowserIconSourceRect());
  CGFloat sourceEndY = ImportFlowStreamDestinationY();
  return NSMakePoint(NSMidX(ImportFlowBrowserIconSourceRect()) + ImportFlowDotOffset(index),
                     sourceStartY + clampedProgress * (sourceEndY - sourceStartY) + verticalJitter);
}
