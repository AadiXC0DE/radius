static NSString* SolNuxFontLogValue(NSString* value) {
  return value.length > 0 ? value : @"<unknown>";
}

static NSString* SolNuxFontLogSummary(NSFont* font) {
  if (!font) return @"<nil>";
  return [NSString stringWithFormat:@"family=%@ displayName=%@ fontName=%@ pointSize=%.1f",
    SolNuxFontLogValue(font.familyName),
    SolNuxFontLogValue(font.displayName),
    SolNuxFontLogValue(font.fontName),
    font.pointSize];
}

static BOOL SolNuxFontNameMatchesPreferredNames(NSString* availableName, NSArray<NSString*>* preferredNames) {
  if (availableName.length == 0) return NO;
  for (NSString* preferredName in preferredNames) {
    if ([availableName rangeOfString:preferredName options:NSCaseInsensitiveSearch].location != NSNotFound) return YES;
  }
  return NO;
}

static NSString* SolNuxAvailableFontMatchesSummary(NSArray<NSString*>* preferredNames) {
  NSMutableArray<NSString*>* matches = [NSMutableArray array];
  NSFontManager* fontManager = NSFontManager.sharedFontManager;

  for (NSString* familyName in fontManager.availableFontFamilies) {
    if (SolNuxFontNameMatchesPreferredNames(familyName, preferredNames)) {
      [matches addObject:[NSString stringWithFormat:@"family:%@", familyName]];
    }
    if (matches.count >= 24) break;
  }

  if (matches.count < 24) {
    for (NSString* fontName in fontManager.availableFonts) {
      if (SolNuxFontNameMatchesPreferredNames(fontName, preferredNames)) {
        [matches addObject:[NSString stringWithFormat:@"font:%@", fontName]];
      }
      if (matches.count >= 24) break;
    }
  }

  return matches.count > 0 ? [matches componentsJoinedByString:@"; "] : @"<none>";
}

static void SolNuxRegisterDisplayFontAtPath(NSString* fontPath) {
  NSString* normalizedPath = [fontPath.stringByStandardizingPath copy];
  if (normalizedPath.length == 0) return;

  static NSMutableSet<NSString*>* attemptedFontPaths = nil;
  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{
    attemptedFontPaths = [NSMutableSet set];
  });

  if (![NSFileManager.defaultManager fileExistsAtPath:normalizedPath]) {
    NSLog(@"[browser-shell:nux:fonts] display font asset missing path=%@", normalizedPath);
    return;
  }

  @synchronized(attemptedFontPaths) {
    if ([attemptedFontPaths containsObject:normalizedPath]) return;
    [attemptedFontPaths addObject:normalizedPath];
  }

  NSURL* fontURL = [NSURL fileURLWithPath:normalizedPath];
  CFErrorRef registrationError = NULL;
  BOOL registered = CTFontManagerRegisterFontsForURL((__bridge CFURLRef)fontURL, kCTFontManagerScopeProcess, &registrationError);
  NSError* error = registrationError ? CFBridgingRelease(registrationError) : nil;
  BOOL alreadyRegistered = error && [error.domain isEqualToString:(__bridge NSString*)kCTFontManagerErrorDomain] && error.code == kCTFontManagerErrorAlreadyRegistered;
  if (registered || alreadyRegistered) {
    NSLog(@"[browser-shell:nux:fonts] registered display font asset path=%@ alreadyRegistered=%@", normalizedPath, alreadyRegistered ? @"yes" : @"no");
  } else {
    NSLog(@"[browser-shell:nux:fonts] display font asset registration failed path=%@ error=%@", normalizedPath, error);
  }
}

static void SolNuxLogFontResolutionOnce(NSString* diagnosticKey,
  NSString* purpose,
  NSArray<NSString*>* preferredNames,
  NSString* matchedName,
  NSFont* resolvedFont) {
  if (diagnosticKey.length == 0) return;

  static NSMutableSet<NSString*>* loggedDiagnostics = nil;
  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{
    loggedDiagnostics = [NSMutableSet set];
  });

  @synchronized(loggedDiagnostics) {
    if ([loggedDiagnostics containsObject:diagnosticKey]) return;
    [loggedDiagnostics addObject:diagnosticKey];
  }

  NSMutableArray<NSString*>* candidateSummaries = [NSMutableArray array];
  for (NSString* candidateName in preferredNames) {
    NSFont* candidateFont = [NSFont fontWithName:candidateName size:12.0];
    NSString* candidateStatus = candidateFont ? SolNuxFontLogSummary(candidateFont) : @"missing";
    [candidateSummaries addObject:[NSString stringWithFormat:@"%@ -> %@", candidateName, candidateStatus]];
  }

  NSString* status = matchedName.length > 0 ? @"loaded-custom-font" : @"using-system-fallback";
  NSLog(@"[browser-shell:nux:fonts] %@ status=%@ matchedName=%@ resolvedFont=(%@) candidates=[%@] availableMatches=[%@]",
    purpose ?: @"font",
    status,
    matchedName.length > 0 ? matchedName : @"<none>",
    SolNuxFontLogSummary(resolvedFont),
    [candidateSummaries componentsJoinedByString:@"; "],
    SolNuxAvailableFontMatchesSummary(preferredNames));
}

static NSFont* SolNuxFontWithPreferredNames(NSArray<NSString*>* preferredNames,
  NSString* diagnosticKey,
  NSString* purpose,
  CGFloat size,
  NSFontWeight fallbackWeight,
  BOOL monospacedFallback) {
  for (NSString* name in preferredNames) {
    NSFont* font = [NSFont fontWithName:name size:size];
    if (font) {
      SolNuxLogFontResolutionOnce(diagnosticKey, purpose, preferredNames, name, font);
      return font;
    }
  }

  NSFont* fallback = monospacedFallback
    ? [NSFont monospacedSystemFontOfSize:size weight:fallbackWeight]
    : [NSFont systemFontOfSize:size weight:fallbackWeight];
  SolNuxLogFontResolutionOnce(diagnosticKey, purpose, preferredNames, nil, fallback);
  return fallback;
}

static NSFont* SolNuxSansFont(CGFloat size, NSFontWeight weight) {
  BOOL medium = weight >= NSFontWeightMedium;
  NSArray<NSString*>* preferredNames = medium
    ? @[ @"FKGrotesk-Medium", @"FK Grotesk Medium", @"FKGroteskTrial-Medium", @"FK Grotesk Trial Medium" ]
    : @[ @"FKGrotesk-Regular", @"FK Grotesk Regular", @"FKGroteskTrial-Regular", @"FK Grotesk Trial Regular" ];
  return SolNuxFontWithPreferredNames(preferredNames,
    medium ? @"sans-medium" : @"sans-regular",
    medium ? @"landing sans medium font" : @"landing sans regular font",
    size,
    weight,
    NO);
}

static NSFont* SolNuxDisplayFont(CGFloat size, NSFontWeight weight) {
  return SolNuxSansFont(size, weight);
}

static NSFont* SolNuxAccentFont(CGFloat size) {
  NSArray<NSString*>* preferredNames = @[
    @"FKRasterRomanCompact-Blended",
    @"FK Raster Roman Compact Blended",
    @"FKRasterRomanCompactTrial-Blended",
    @"FK Raster Roman Compact Trial Blended",
  ];
  return SolNuxFontWithPreferredNames(preferredNames,
    @"accent",
    @"landing raster accent font",
    size,
    NSFontWeightRegular,
    NO);
}

static NSFont* SolNuxMonoFont(CGFloat size, NSFontWeight weight) {
  BOOL medium = weight >= NSFontWeightMedium;
  NSArray<NSString*>* preferredNames = medium
    ? @[ @"DMMono-Medium", @"DM Mono Medium" ]
    : @[ @"DMMono-Regular", @"DM Mono Regular" ];
  return SolNuxFontWithPreferredNames(preferredNames,
    medium ? @"mono-medium" : @"mono-regular",
    medium ? @"brand mono medium font" : @"brand mono regular font",
    size,
    weight,
    YES);
}

static NSAttributedString* SolNuxLandingHeadline(NSString* leadingText,
  NSString* accentText,
  CGFloat size,
  NSColor* color) {
  NSString* leading = leadingText ?: @"";
  NSString* accent = accentText ?: @"";
  NSMutableParagraphStyle* paragraphStyle = [[NSMutableParagraphStyle alloc] init];
  paragraphStyle.alignment = NSTextAlignmentCenter;
  NSMutableAttributedString* result = [[NSMutableAttributedString alloc] initWithString:leading attributes:@{
    NSFontAttributeName : SolNuxSansFont(size, NSFontWeightRegular),
    NSForegroundColorAttributeName : color ?: NSColor.labelColor,
    NSParagraphStyleAttributeName : paragraphStyle,
  }];
  NSUInteger leadingKernLength = accent.length > 0 ? leading.length : (leading.length > 0 ? leading.length - 1 : 0);
  if (leadingKernLength > 0) {
    [result addAttribute:NSKernAttributeName
                   value:@(-0.02 * size)
                   range:NSMakeRange(0, leadingKernLength)];
  }
  if (accent.length > 0) {
    NSAttributedString* accentRun = [[NSAttributedString alloc] initWithString:accent attributes:@{
      NSFontAttributeName : SolNuxAccentFont(size * 0.94),
      NSForegroundColorAttributeName : color ?: NSColor.labelColor,
      NSParagraphStyleAttributeName : paragraphStyle,
    }];
    [result appendAttributedString:accentRun];
    if (accent.length > 1) {
      [result addAttribute:NSKernAttributeName
                     value:@(0.03 * size)
                     range:NSMakeRange(leading.length, accent.length - 1)];
    }
  }
  return result;
}

static NSString* SolNuxDisplayText(NSString* string) {
  return string ?: @"";
}

static NSFont* SolNuxScreenTitleFont(BOOL useNuxTitleFont, CGFloat size, NSFontWeight weight) {
  if (useNuxTitleFont) return SolNuxDisplayFont(size, weight);
  return [NSFont systemFontOfSize:size weight:weight];
}

static NSString* SolNuxScreenTitleText(BOOL useNuxTitleFont, NSString* string) {
  if (useNuxTitleFont) return SolNuxDisplayText(string);
  return string ?: @"";
}

static void BrowserImportRegisterDisplayFont(void) {
  NSArray<NSString*>* relativePaths = @[
    @"fk/FKGroteskTrial-Regular.otf",
    @"fk/FKGroteskTrial-Medium.otf",
    @"fk/FKRasterRomanCompactTrial-Blended.otf",
    @"dm-mono/dm-mono-400.ttf",
    @"dm-mono/dm-mono-500.ttf",
  ];
  BOOL registeredPackagedFont = NO;
  for (NSString* relativePath in relativePaths) {
    NSString* packagedPath = SettingsAssetPath([@"brand/fonts" stringByAppendingPathComponent:relativePath]);
    if (packagedPath.length == 0) continue;
    SolNuxRegisterDisplayFontAtPath(packagedPath);
    registeredPackagedFont = YES;
  }
  if (registeredPackagedFont) return;

  NSString* currentDirectory = [NSFileManager.defaultManager currentDirectoryPath];
  for (NSString* relativePath in relativePaths) {
    NSArray<NSString*>* developmentPaths = @[
      [[currentDirectory stringByAppendingPathComponent:@"../packages/brand/src/fonts"] stringByAppendingPathComponent:relativePath],
      [[currentDirectory stringByAppendingPathComponent:@"packages/brand/src/fonts"] stringByAppendingPathComponent:relativePath],
    ];
    for (NSString* developmentPath in developmentPaths) {
      if ([NSFileManager.defaultManager fileExistsAtPath:developmentPath]) {
        SolNuxRegisterDisplayFontAtPath(developmentPath);
        break;
      }
    }
  }
}

static NSFont* BrowserImportDisplayTitleFont(CGFloat size, NSFontWeight weight) {
  return SolNuxScreenTitleFont(YES, size, weight);
}

static NSString* BrowserImportDisplayTitleText(NSString* string) {
  return SolNuxScreenTitleText(YES, string);
}
