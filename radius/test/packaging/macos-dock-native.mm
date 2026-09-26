#import "../../native/macos-dock/src/dock_repair.inc.mm"
#include <stdio.h>
#include <stdlib.h>

static int checks = 0;

static void Check(BOOL condition, const char* message) {
  if (!condition) {
    fprintf(stderr, "FAIL: %s\n", message);
    exit(1);
  }
  checks++;
}

static NSURL* MakeApp(NSString* root, NSString* name, NSString* identifier) {
  NSURL* url = RadiusDockBundleURL([root stringByAppendingPathComponent:name]);
  NSString* contents = [url.path stringByAppendingPathComponent:@"Contents"];
  NSString* executable = [contents stringByAppendingPathComponent:@"MacOS/Radius"];
  [[NSFileManager defaultManager] createDirectoryAtPath:executable.stringByDeletingLastPathComponent withIntermediateDirectories:YES attributes:nil error:nil];
  [@{@"CFBundleIdentifier" : identifier, @"CFBundlePackageType" : @"APPL", @"CFBundleExecutable" : @"Radius"} writeToFile:[contents stringByAppendingPathComponent:@"Info.plist"] atomically:YES];
  [@"#!/bin/sh\nexit 0\n" writeToFile:executable atomically:YES encoding:NSUTF8StringEncoding error:nil];
  chmod(executable.fileSystemRepresentation, 0755);
  return url.URLByResolvingSymlinksInPath;
}

static NSDictionary* Entry(NSString* path, NSString* identifier) {
  return @{@"GUID" : @123,
    @"tile-type" : @"file-tile",
    @"tile-data" : @{
      @"bundle-identifier" : identifier,
      @"file-label" : @"Sol",
      @"file-data" : @{@"_CFURLString" : [NSURL fileURLWithPath:path isDirectory:YES].absoluteString, @"_CFURLStringType" : @15},
      @"file-mod-date" : @99,
      @"parent-mod-date" : @88,
      @"custom-field" : @"preserve me"
    }};
}

static void WriteEntries(NSString* domain, id entries) {
  CFPreferencesSetValue(CFSTR("persistent-apps"), (__bridge CFPropertyListRef)entries, (__bridge CFStringRef)domain, kCFPreferencesCurrentUser, kCFPreferencesAnyHost);
  Check(RadiusDockSynchronize(domain), "synchronize fixture domain");
}

int main(int argc, char** argv) {
  @autoreleasepool {
    if (argc != 2) return 2;
    NSString* root = [NSString stringWithUTF8String:argv[1]];
    NSString* domain = [@"com.inspector.radius.dock-test." stringByAppendingString:NSUUID.UUID.UUIDString];
    NSString* temporaryRoot = [NSTemporaryDirectory() stringByAppendingPathComponent:NSUUID.UUID.UUIDString];
    @try {
      NSURL* target = MakeApp(root, @"Radius.app", RadiusDockBundleID);
      NSURL* sol = MakeApp(root, @"Working Sol.app", RadiusDockLegacyBundleID);
      NSURL* second = MakeApp(root, @"Radius Preview.app", RadiusDockBundleID);
      NSURL* unrelated = MakeApp(root, @"Unrelated.app", @"com.example.unrelated");
      NSData* bookmark = [target bookmarkDataWithOptions:0 includingResourceValuesForKeys:nil relativeToURL:nil error:nil];
      Check(bookmark.length > 0, "creates a real Foundation bookmark");
      NSDictionary* missing = Entry([root stringByAppendingPathComponent:@"Missing Sol.app"], RadiusDockLegacyBundleID);
      NSDictionary* oldInstaller = Entry(@"/Volumes/Radius 0.1.84-arm64/Radius.app", RadiusDockBundleID);
      NSDictionary* current = Entry(target.path, RadiusDockBundleID);
      NSDictionary* other = @{@"GUID" : @456,
        @"tile-type" : @"file-tile",
        @"tile-data" : @{
          @"bundle-identifier" : @"com.example.unrelated",
          @"book" : [@"binary data" dataUsingEncoding:NSUTF8StringEncoding],
          @"date" : [NSDate dateWithTimeIntervalSince1970:1234],
          @"unknown" : @[ @1, @2 ]
        }};
      NSArray* input = @[ other, missing, @{@"tile-type" : @"spacer-tile"}, oldInstaller ];
      NSArray* planned = RadiusDockPlan(input, target, bookmark, NO);
      Check(planned.count == 3, "deduplicates only stale owned entries");
      Check([planned[0] isEqual:other] && [planned[2] isEqual:input[2]], "preserves unrelated entries and order");
      NSDictionary* repaired = planned[1];
      Check([repaired[@"GUID"] isEqual:missing[@"GUID"]], "preserves repaired entry identity and position");
      Check([repaired[@"tile-data"][@"custom-field"] isEqual:@"preserve me"], "preserves unknown owned metadata");
      Check([repaired[@"tile-data"][@"bundle-identifier"] isEqual:RadiusDockBundleID], "migrates legacy bundle identifier");
      Check([RadiusDockEntryURL(repaired[@"tile-data"]).path isEqual:target.path], "replaces target URL");
      Check([RadiusDockBookmarkURL(repaired[@"tile-data"]).path isEqual:target.path], "replaces bookmark with resolvable target");
      Check(!repaired[@"tile-data"][@"file-mod-date"] && !repaired[@"tile-data"][@"parent-mod-date"], "invalidates stale modification metadata");
      Check([RadiusDockPlan(planned, target, bookmark, NO) isEqual:planned], "second reconciliation is a no-op");
      Check([RadiusDockPlan(@[ missing, other, current, oldInstaller ], target, bookmark, NO) isEqual:@[ other, current ]], "keeps healthy current pin at its relative position");
      Check([RadiusDockPlan(@[ other ], target, bookmark, NO) isEqual:@[ other ]], "respects intentionally absent pin");
      Check([RadiusDockPlan(@[], target, bookmark, NO) isEqual:@[]], "empty Dock stays empty");
      Check(RadiusDockPlan(@[ other ], target, bookmark, YES).count == 2, "explicit pin appends once");
      Check([RadiusDockPlan(@[ current ], target, bookmark, YES) isEqual:@[ current ]], "explicit repeated pin is a no-op");
      NSArray* working = @[ Entry(sol.path, RadiusDockLegacyBundleID), Entry(second.path, RadiusDockBundleID), Entry(unrelated.path, RadiusDockBundleID) ];
      Check([RadiusDockPlan(working, target, bookmark, NO) isEqual:working], "preserves working Sol, other Radius copies, and conflicting actual identity");
      NSDictionary* lookalike = Entry([root stringByAppendingPathComponent:@"Sol.app"], @"com.example.sol");
      Check([RadiusDockPlan(@[ lookalike ], target, bookmark, NO) isEqual:@[ lookalike ]], "does not use labels or filenames as ownership evidence");
      NSArray* ambiguous = @[ @"bad entry", @{@"tile-type" : @"file-tile",
                               @"tile-data" : @42},
        @{@"tile-type" : @"file-tile",
          @"tile-data" : @{@"bundle-identifier" : RadiusDockBundleID}} ];
      Check([RadiusDockPlan(ambiguous, target, bookmark, NO) isEqual:ambiguous], "skips malformed and ambiguous entries");
      NSArray* offline = @[ Entry(@"/Volumes/External Backup/Radius.app", RadiusDockBundleID), Entry(@"/Network/Apps/Sol.app", RadiusDockLegacyBundleID) ];
      Check([RadiusDockPlan(offline, target, bookmark, NO) isEqual:offline], "does not hijack offline external or network installations");
      NSMutableDictionary* moved = [missing mutableCopy];
      NSMutableDictionary* movedData = [missing[@"tile-data"] mutableCopy];
      movedData[@"book"] = [second bookmarkDataWithOptions:0 includingResourceValuesForKeys:nil relativeToURL:nil error:nil];
      moved[@"tile-data"] = movedData;
      Check([RadiusDockPlan(@[ moved ], target, bookmark, NO) isEqual:@[ moved ]], "preserves moved app when bookmark still resolves");
      NSMutableDictionary* remote = [missing mutableCopy];
      remote[@"tile-data"] = @{@"bundle-identifier" : RadiusDockBundleID,
        @"file-data" : @{@"_CFURLString" : @"file://server/Applications/Radius.app/", @"_CFURLStringType" : @15}};
      Check([RadiusDockPlan(@[ remote ], target, bookmark, NO) isEqual:@[ remote ]], "ignores nonlocal URLs");
      Check(RadiusDockTemporaryPath(@"/Volumes/Radius/Radius.app") && RadiusDockTemporaryPath(@"/Volumes/Sol 0.1.2/Sol.app") && RadiusDockTemporaryPath(@"/private/var/folders/xx/AppTranslocation/Radius.app"), "recognizes installer and translocation paths");
      Check(!RadiusDockTemporaryPath(@"/Volumes/Radius Projects/Radius.app"), "does not confuse similarly named volumes with installers");

      NSString* executable = [target.path stringByAppendingPathComponent:@"Contents/MacOS/Radius"];
      CFPreferencesSetValue(CFSTR("unrelated-setting"), CFSTR("preserved"), (__bridge CFStringRef)domain, kCFPreferencesCurrentUser, kCFPreferencesAnyHost);
      WriteEntries(domain, input);
      Check([RadiusDockReconcile(executable, NO, domain) isEqual:@"repaired"], "repairs through real CFPreferences");
      Check([RadiusDockRead(domain) isEqual:planned], "verified write preserves binary and date plist values");
      Check([CFBridgingRelease(CFPreferencesCopyValue(CFSTR("unrelated-setting"), (__bridge CFStringRef)domain, kCFPreferencesCurrentUser, kCFPreferencesAnyHost)) isEqual:@"preserved"], "preserves unrelated preference keys");
      Check([RadiusDockReconcile(executable, NO, domain) isEqual:@"unchanged"], "repeat native repair does not write");
      WriteEntries(domain, nil);
      Check([RadiusDockReconcile(executable, NO, domain) isEqual:@"unchanged"] && RadiusDockRead(domain) == nil, "missing preference stays missing on automatic repair");
      Check([RadiusDockReconcile(executable, YES, domain) isEqual:@"pinned"], "explicit native pin creates missing preference");
      WriteEntries(domain, @"malformed");
      Check([RadiusDockReconcile(executable, NO, domain) isEqual:@"preferences-unavailable"] && [RadiusDockRead(domain) isEqual:@"malformed"], "fails closed on invalid preference shape");
      WriteEntries(domain, input);
      NSString* result = RadiusDockCommit(domain, input, planned, ^{ WriteEntries(domain, @[ other ]); });
      Check([result isEqual:@"preferences-changed"] && [RadiusDockRead(domain) isEqual:@[ other ]], "aborts instead of overwriting concurrent Dock edits");
      NSURL* temporaryApp = MakeApp(temporaryRoot, @"Radius.app", RadiusDockBundleID);
      Check([RadiusDockReconcile([temporaryApp.path stringByAppendingPathComponent:@"Contents/MacOS/Radius"], YES, domain) isEqual:@"temporary-installation"], "never pins a temporary running bundle");
      Check([RadiusDockReconcile([sol.path stringByAppendingPathComponent:@"Contents/MacOS/Radius"], YES, domain) isEqual:@"invalid-app-bundle"], "rejects a non-Radius current bundle");
      Check([RadiusDockReconcile(@"/usr/bin/true", YES, domain) isEqual:@"invalid-app-bundle"], "rejects non-bundle executables");
      printf("%d native Dock checks passed\n", checks);
    } @finally {
      WriteEntries(domain, nil);
      CFPreferencesSetValue(CFSTR("unrelated-setting"), nil, (__bridge CFStringRef)domain, kCFPreferencesCurrentUser, kCFPreferencesAnyHost);
      RadiusDockSynchronize(domain);
      [[NSFileManager defaultManager] removeItemAtPath:temporaryRoot error:nil];
    }
  }
  return 0;
}
