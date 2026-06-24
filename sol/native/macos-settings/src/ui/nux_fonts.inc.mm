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

static NSFont* SolNuxAteliaFont(CGFloat size, NSFontWeight weight) {
  NSArray<NSString*>* preferredNames = @[ @"Atelia", @"Atelia Display", @"Atelia Text" ];
  for (NSString* name in preferredNames) {
    NSFont* font = [NSFont fontWithName:name size:size];
    if (font) {
      SolNuxLogFontResolutionOnce(@"display", @"display title font", preferredNames, name, font);
      return font;
    }
  }
  NSFont* fallback = [NSFont systemFontOfSize:size weight:weight];
  SolNuxLogFontResolutionOnce(@"display", @"display title font", preferredNames, nil, fallback);
  return fallback;
}

static NSFont* SolNuxDisplayFont(CGFloat size, NSFontWeight weight) {
  return SolNuxAteliaFont(size, weight);
}

static NSString* SolNuxDisplayText(NSString* string) {
  return [(string ?: @"") uppercaseString];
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
  NSString* packagedPath = SettingsAssetPath(@"brand/fonts/atelia/atelia-regular.woff2");
  if (packagedPath.length > 0) {
    SolNuxRegisterDisplayFontAtPath(packagedPath);
    return;
  }

  NSString* currentDirectory = [NSFileManager.defaultManager currentDirectoryPath];
  NSArray<NSString*>* developmentPaths = @[
    [currentDirectory stringByAppendingPathComponent:@"../packages/brand/src/fonts/atelia/atelia-regular.woff2"],
    [currentDirectory stringByAppendingPathComponent:@"packages/brand/src/fonts/atelia/atelia-regular.woff2"],
  ];
  for (NSString* developmentPath in developmentPaths) {
    if ([NSFileManager.defaultManager fileExistsAtPath:developmentPath]) {
      SolNuxRegisterDisplayFontAtPath(developmentPath);
      return;
    }
  }
}

static NSFont* BrowserImportDisplayTitleFont(CGFloat size, NSFontWeight weight) {
  return SolNuxScreenTitleFont(YES, size, weight);
}

static NSString* BrowserImportDisplayTitleText(NSString* string) {
  return SolNuxScreenTitleText(YES, string);
}
