static NSString* const kChromeImportBookmarkDefaultsKey = @"RadiusChromeImportSecurityScopedBookmark";
static NSURL* gChromeImportAccessURL = nil;
static BOOL gChromeImportSecurityScopeStarted = NO;

static BOOL StartChromeImportAccessWithBookmark(NSData* bookmarkData) {
  if (!bookmarkData) return NO;
  BOOL stale = NO;
  NSError* error = nil;
  NSURL* url = [NSURL URLByResolvingBookmarkData:bookmarkData
                                         options:NSURLBookmarkResolutionWithSecurityScope | NSURLBookmarkResolutionWithoutUI
                                   relativeToURL:nil
                             bookmarkDataIsStale:&stale
                                           error:&error];
  if (!url || error) return NO;
  BOOL started = [url startAccessingSecurityScopedResource];
  NSError* readError = nil;
  NSArray* entries = [[NSFileManager defaultManager] contentsOfDirectoryAtURL:url
                                                   includingPropertiesForKeys:nil
                                                                      options:0
                                                                        error:&readError];
  if (!entries || readError) {
    if (started) [url stopAccessingSecurityScopedResource];
    return NO;
  }
  if (gChromeImportAccessURL) {
    if (gChromeImportSecurityScopeStarted) {
      [gChromeImportAccessURL stopAccessingSecurityScopedResource];
    }
  }
  gChromeImportAccessURL = url;
  gChromeImportSecurityScopeStarted = started;
  if (stale) {
    NSData* refreshed = [url bookmarkDataWithOptions:NSURLBookmarkCreationWithSecurityScope
                      includingResourceValuesForKeys:nil
                                       relativeToURL:nil
                                               error:nil];
    if (refreshed) {
      [[NSUserDefaults standardUserDefaults] setObject:refreshed forKey:kChromeImportBookmarkDefaultsKey];
    }
  }
  return YES;
}

// The picker and discovery run in the same process so the user-selected grant
// remains active while Chrome's profile files are read.
static NSURL* ChromeImportDirectoryURL() {
  return [NSURL fileURLWithPath:[@"~/Library/Application Support/Google/Chrome" stringByExpandingTildeInPath]
                    isDirectory:YES];
}

static NSOpenPanel* ChromeImportAccessPanel(NSURL* directoryURL) {
  NSOpenPanel* panel = [NSOpenPanel openPanel];
  panel.title = @"Allow Radius to access Google Chrome";
  panel.message = @"Select ‘Allow Access’ to let Radius securely access your Google Chrome data.";
  panel.prompt = @"Allow Access";
  panel.canChooseFiles = NO;
  panel.canChooseDirectories = YES;
  panel.allowsMultipleSelection = NO;
  panel.canCreateDirectories = NO;
  panel.directoryURL = directoryURL;
  return panel;
}

// Return a user-facing error rather than treating an invalid selection as cancel.
static NSString* SaveChromeImportAccess(NSURL* selectedURL, NSURL* expectedURL, NSString** failureReason = nullptr) {
  if (!selectedURL || ![selectedURL.URLByStandardizingPath.path isEqualToString:expectedURL.URLByStandardizingPath.path]) {
    if (failureReason) *failureReason = @"invalid-folder";
    return @"Choose the Google Chrome folder shown when the picker opens, then click Allow Access.";
  }
  NSError* error = nil;
  NSData* bookmarkData = [selectedURL bookmarkDataWithOptions:NSURLBookmarkCreationWithSecurityScope
                               includingResourceValuesForKeys:nil
                                                relativeToURL:nil
                                                        error:&error];
  if (!bookmarkData || error) {
    if (failureReason) *failureReason = @"bookmark-failed";
    return @"Radius couldn't read Google Chrome data. Click Continue to allow access again.";
  }
  if (!StartChromeImportAccessWithBookmark(bookmarkData)) {
    if (failureReason) *failureReason = @"unreadable";
    return @"Radius couldn't read Google Chrome data. Click Continue to allow access again.";
  }
  [[NSUserDefaults standardUserDefaults] setObject:bookmarkData forKey:kChromeImportBookmarkDefaultsKey];
  return nil;
}
