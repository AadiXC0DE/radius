#import <Foundation/Foundation.h>
#include <sys/stat.h>
#include <errno.h>

static NSString* const RadiusDockBundleID = @"com.inspector.radiusbrowser";
static NSString* const RadiusDockLegacyBundleID = @"com.inspector.solbrowser";

static BOOL RadiusDockKnownIdentifier(id identifier) {
  return [identifier isEqual:RadiusDockBundleID] || [identifier isEqual:RadiusDockLegacyBundleID];
}

static BOOL RadiusDockPathWithin(NSString* path, NSString* root) {
  return [path isEqual:root] || [path hasPrefix:[root stringByAppendingString:@"/"]];
}

static BOOL RadiusDockTemporaryPath(NSString* path) {
  for (NSString* root in @[ @"/private/var/folders", @"/var/folders", @"/private/tmp", @"/tmp", NSTemporaryDirectory() ]) {
    if (RadiusDockPathWithin(path, root.stringByStandardizingPath)) return YES;
  }
  if ([path.pathComponents containsObject:@"AppTranslocation"]) return YES;
  for (NSString* root in NSSearchPathForDirectoriesInDomains(NSCachesDirectory, NSUserDomainMask, YES)) {
    if (RadiusDockPathWithin(path, root)) return YES;
  }
  NSArray<NSString*>* components = path.pathComponents;
  if (components.count > 2 && [components[1] isEqual:@"Volumes"]) {
    NSRegularExpression* installerName = [NSRegularExpression regularExpressionWithPattern:@"^(Radius|Sol)([ -][0-9][A-Za-z0-9. -]*)?$" options:0 error:nil];
    if ([installerName numberOfMatchesInString:components[2] options:0 range:NSMakeRange(0, components[2].length)] > 0) return YES;
  }
  return NO;
}

static NSURL* RadiusDockBundleURL(NSString* path) {
  if (![path isKindOfClass:NSString.class] || !path.isAbsolutePath || [path.pathExtension caseInsensitiveCompare:@"app"] != NSOrderedSame) return nil;
  return [NSURL fileURLWithPath:path isDirectory:YES];
}

static NSString* RadiusDockInstalledIdentifier(NSURL* url) {
  if (!RadiusDockBundleURL(url.path)) return nil;
  NSBundle* bundle = [NSBundle bundleWithURL:url];
  if (![[bundle objectForInfoDictionaryKey:@"CFBundlePackageType"] isEqual:@"APPL"]) return nil;
  if (![[NSFileManager defaultManager] isExecutableFileAtPath:bundle.executablePath]) return nil;
  return bundle.bundleIdentifier;
}

static NSURL* RadiusDockEntryURL(NSDictionary* data) {
  id fileData = data[@"file-data"];
  if (![fileData isKindOfClass:NSDictionary.class]) return nil;
  if (![fileData[@"_CFURLStringType"] isEqual:@15]) return nil;
  id value = fileData[@"_CFURLString"];
  if (![value isKindOfClass:NSString.class]) return nil;
  NSURL* url = [NSURL URLWithString:value];
  if (!url.isFileURL || (url.host.length > 0 && ![url.host isEqual:@"localhost"]) || url.query || url.fragment) return nil;
  return RadiusDockBundleURL(url.path);
}

static NSURL* RadiusDockBookmarkURL(NSDictionary* data) {
  id bookmark = data[@"book"];
  if (![bookmark isKindOfClass:NSData.class]) return nil;
  return [NSURL URLByResolvingBookmarkData:bookmark
                                   options:NSURLBookmarkResolutionWithoutUI | NSURLBookmarkResolutionWithoutMounting
                             relativeToURL:nil
                       bookmarkDataIsStale:nil
                                     error:nil];
}

static BOOL RadiusDockMissingPath(NSString* path) {
  struct stat info;
  if (lstat(path.fileSystemRepresentation, &info) == 0) return NO;
  return errno == ENOENT || errno == ENOTDIR;
}

static BOOL RadiusDockTemporaryBundle(NSURL* url) {
  if (!RadiusDockTemporaryPath(url.path)) return NO;
  if (!RadiusDockPathWithin(url.path, @"/Volumes")) return YES;
  NSNumber* readOnly = nil;
  return [url getResourceValue:&readOnly forKey:NSURLVolumeIsReadOnlyKey error:nil] && readOnly.boolValue;
}

static BOOL RadiusDockAmbiguousVolume(NSURL* url) {
  return RadiusDockPathWithin(url.path, @"/Network") || RadiusDockPathWithin(url.path, @"/net") ||
         (RadiusDockPathWithin(url.path, @"/Volumes") && !RadiusDockTemporaryPath(url.path));
}

static BOOL RadiusDockStaleEntry(NSDictionary* data) {
  NSURL* url = RadiusDockEntryURL(data);
  if (!url || RadiusDockAmbiguousVolume(url)) return NO;
  NSURL* bookmarkURL = RadiusDockBookmarkURL(data);
  if (bookmarkURL && RadiusDockAmbiguousVolume(bookmarkURL)) return NO;
  if (bookmarkURL && RadiusDockInstalledIdentifier(bookmarkURL) && !RadiusDockTemporaryBundle(bookmarkURL)) return NO;
  NSString* identifier = RadiusDockInstalledIdentifier(url);
  if (identifier) return RadiusDockKnownIdentifier(identifier) && RadiusDockTemporaryBundle(url);
  if (!RadiusDockMissingPath(url.path)) return NO;
  if (RadiusDockTemporaryPath(url.path)) return YES;
  return YES;
}

static NSDictionary* RadiusDockReplacement(NSDictionary* entry, NSURL* targetURL, NSData* bookmark) {
  NSMutableDictionary* replacement = [entry mutableCopy];
  NSMutableDictionary* data = [entry[@"tile-data"] mutableCopy];
  data[@"bundle-identifier"] = RadiusDockBundleID;
  data[@"file-label"] = @"Radius";
  data[@"file-data"] = @{@"_CFURLString" : targetURL.absoluteString,
    @"_CFURLStringType" : @15};
  data[@"book"] = bookmark;
  [data removeObjectForKey:@"file-mod-date"];
  [data removeObjectForKey:@"parent-mod-date"];
  replacement[@"tile-data"] = data;
  return replacement;
}

static NSArray* RadiusDockPlan(NSArray* entries, NSURL* targetURL, NSData* bookmark, BOOL allowCreate) {
  NSMutableIndexSet* stale = [NSMutableIndexSet indexSet];
  BOOL hasCurrentPin = NO;
  for (NSUInteger index = 0; index < entries.count; index++) {
    id entry = entries[index];
    if (![entry isKindOfClass:NSDictionary.class] || ![entry[@"tile-type"] isEqual:@"file-tile"]) continue;
    id data = entry[@"tile-data"];
    if (![data isKindOfClass:NSDictionary.class] || !RadiusDockKnownIdentifier(data[@"bundle-identifier"])) continue;
    NSURL* url = RadiusDockEntryURL(data);
    NSURL* bookmarkURL = RadiusDockBookmarkURL(data);
    if ((url && !RadiusDockAmbiguousVolume(url) && [url.URLByResolvingSymlinksInPath.path isEqual:targetURL.path]) ||
        (bookmarkURL && !RadiusDockAmbiguousVolume(bookmarkURL) && [bookmarkURL.URLByResolvingSymlinksInPath.path isEqual:targetURL.path])) {
      hasCurrentPin = YES;
    } else if (RadiusDockStaleEntry(data)) {
      [stale addIndex:index];
    }
  }
  if (stale.count == 0 && (!allowCreate || hasCurrentPin)) return entries;
  NSMutableArray* result = [NSMutableArray array];
  for (NSUInteger index = 0; index < entries.count; index++) {
    if (![stale containsIndex:index]) {
      [result addObject:entries[index]];
    } else if (!hasCurrentPin) {
      [result addObject:RadiusDockReplacement(entries[index], targetURL, bookmark)];
      hasCurrentPin = YES;
    }
  }
  if (!hasCurrentPin && allowCreate) {
    [result addObject:RadiusDockReplacement(@{@"tile-type" : @"file-tile",
      @"tile-data" : @{}},
                        targetURL, bookmark)];
  }
  return result;
}

static id RadiusDockRead(NSString* domain) {
  return CFBridgingRelease(CFPreferencesCopyValue(CFSTR("persistent-apps"), (__bridge CFStringRef)domain, kCFPreferencesCurrentUser, kCFPreferencesAnyHost));
}

static BOOL RadiusDockSynchronize(NSString* domain) {
  return CFPreferencesSynchronize((__bridge CFStringRef)domain, kCFPreferencesCurrentUser, kCFPreferencesAnyHost);
}

static NSString* RadiusDockCommit(NSString* domain, id original, NSArray* planned, void (^beforeWrite)(void)) {
  if (beforeWrite) beforeWrite();
  if (!RadiusDockSynchronize(domain)) return @"preferences-unavailable";
  id fresh = RadiusDockRead(domain);
  if (!((!original && !fresh) || [original isEqual:fresh])) return @"preferences-changed";
  if (CFPreferencesAppValueIsForced(CFSTR("persistent-apps"), (__bridge CFStringRef)domain)) return @"managed-preferences";
  CFPreferencesSetValue(CFSTR("persistent-apps"), (__bridge CFArrayRef)planned, (__bridge CFStringRef)domain, kCFPreferencesCurrentUser, kCFPreferencesAnyHost);
  if (!RadiusDockSynchronize(domain)) return @"preferences-unavailable";
  if (![RadiusDockRead(domain) isEqual:planned]) return @"verification-failed";
  return planned.count > [original count] ? @"pinned" : @"repaired";
}

static NSString* RadiusDockReconcile(NSString* executablePath, BOOL allowCreate, NSString* domain) {
  NSURL* executableURL = [NSURL fileURLWithPath:executablePath];
  NSURL* macOSURL = executableURL.URLByDeletingLastPathComponent;
  NSURL* contentsURL = macOSURL.URLByDeletingLastPathComponent;
  NSURL* targetURL = contentsURL.URLByDeletingLastPathComponent.URLByResolvingSymlinksInPath;
  if (![macOSURL.lastPathComponent isEqual:@"MacOS"] || ![contentsURL.lastPathComponent isEqual:@"Contents"] ||
      ![RadiusDockInstalledIdentifier(targetURL) isEqual:RadiusDockBundleID]) return @"invalid-app-bundle";
  if (RadiusDockTemporaryPath(targetURL.path) || RadiusDockPathWithin(targetURL.path, @"/Volumes") ||
      RadiusDockPathWithin(targetURL.path, @"/Network") ||
      RadiusDockPathWithin(targetURL.path, [NSHomeDirectory() stringByAppendingPathComponent:@"Downloads"])) return @"temporary-installation";
  NSNumber* readOnly = nil;
  NSNumber* local = nil;
  if (![targetURL getResourceValue:&readOnly forKey:NSURLVolumeIsReadOnlyKey error:nil] ||
      ![targetURL getResourceValue:&local forKey:NSURLVolumeIsLocalKey error:nil]) return @"invalid-app-bundle";
  if (readOnly.boolValue || !local.boolValue) return @"temporary-installation";
  if (CFPreferencesAppValueIsForced(CFSTR("persistent-apps"), (__bridge CFStringRef)domain)) return @"managed-preferences";
  if (!RadiusDockSynchronize(domain)) return @"preferences-unavailable";
  id original = RadiusDockRead(domain);
  if (original && ![original isKindOfClass:NSArray.class]) return @"preferences-unavailable";
  NSArray* entries = original ?: @[];
  if (entries.count > 1024) return @"preferences-unavailable";
  NSData* bookmark = [targetURL bookmarkDataWithOptions:0 includingResourceValuesForKeys:nil relativeToURL:nil error:nil];
  if (!bookmark) return @"invalid-app-bundle";
  NSArray* planned = RadiusDockPlan(entries, targetURL, bookmark, allowCreate);
  if ([entries isEqual:planned]) return @"unchanged";
  return RadiusDockCommit(domain, original, planned, nil);
}
