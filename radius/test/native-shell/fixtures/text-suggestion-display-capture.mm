#import <AppKit/AppKit.h>
#import <ScreenCaptureKit/ScreenCaptureKit.h>

// Explicitly opt-in live-test capture: includes system windows outside Radius.
// Never activate an application or synthesize input. Full-display captures may
// contain unrelated content; keep them local and crop any shared evidence.
static void Fail(NSString* message) {
  fprintf(stderr, "%s\n", message.UTF8String);
  exit(1);
}

int main(int argc, const char* argv[]) {
  @autoreleasepool {
    if (argc != 3 || !CGPreflightScreenCaptureAccess())
      Fail(@"Expected display ID (0 for all), existing output directory; Screen Recording permission required");
    const CGDirectDisplayID requested = (CGDirectDisplayID)strtoul(argv[1], nullptr, 10);
    NSString* directory = [NSString stringWithUTF8String:argv[2]];
    [SCShareableContent getShareableContentExcludingDesktopWindows:NO
        onScreenWindowsOnly:YES completionHandler:^(SCShareableContent* content, NSError* error) {
      if (error) Fail(error.localizedDescription);
      NSMutableArray* windows = [NSMutableArray array];
      for (NSDictionary* window in CFBridgingRelease(CGWindowListCopyWindowInfo(kCGWindowListOptionOnScreenOnly, kCGNullWindowID))) {
        [windows addObject:@{ @"id": window[(id)kCGWindowNumber] ?: @0,
          @"pid": window[(id)kCGWindowOwnerPID] ?: @0,
          @"owner": window[(id)kCGWindowOwnerName] ?: @"",
          @"bounds": window[(id)kCGWindowBounds] ?: @{},
          @"layer": window[(id)kCGWindowLayer] ?: @0 }];
      }
      NSMutableArray* displays = [NSMutableArray array];
      dispatch_group_t group = dispatch_group_create();
      for (SCDisplay* display in content.displays) {
        if (requested && display.displayID != requested) continue;
        CGRect bounds = CGDisplayBounds(display.displayID);
        [displays addObject:@{ @"id": @(display.displayID),
          @"x": @(bounds.origin.x), @"y": @(bounds.origin.y),
          @"width": @(bounds.size.width), @"height": @(bounds.size.height),
          @"pixelWidth": @(CGDisplayPixelsWide(display.displayID)),
          @"pixelHeight": @(CGDisplayPixelsHigh(display.displayID)) }];
        SCContentFilter* filter = [[SCContentFilter alloc] initWithDisplay:display excludingWindows:@[]];
        SCStreamConfiguration* configuration = [[SCStreamConfiguration alloc] init];
        configuration.width = CGDisplayPixelsWide(display.displayID);
        configuration.height = CGDisplayPixelsHigh(display.displayID);
        configuration.showsCursor = NO;
        configuration.capturesAudio = NO;
        dispatch_group_enter(group);
        [SCScreenshotManager captureImageWithFilter:filter configuration:configuration
            completionHandler:^(CGImageRef image, NSError* captureError) {
          if (captureError || !image) Fail(captureError.localizedDescription ?: @"No display image delivered");
          NSData* png = [[[NSBitmapImageRep alloc] initWithCGImage:image]
              representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
          NSString* path = [directory stringByAppendingPathComponent:[NSString stringWithFormat:@"display-%u.png", display.displayID]];
          if (![png writeToFile:path atomically:YES]) Fail(@"Unable to save display capture");
          printf("%s\n", path.UTF8String);
          dispatch_group_leave(group);
        }];
      }
      if (!displays.count) Fail(@"Requested display is not online");
      NSDictionary* manifest = @{ @"capturedAt": @([[NSDate date] timeIntervalSince1970]),
        @"displays": displays, @"windows": windows };
      NSData* json = [NSJSONSerialization dataWithJSONObject:manifest options:NSJSONWritingPrettyPrinted error:nil];
      [json writeToFile:[directory stringByAppendingPathComponent:@"manifest.json"] atomically:YES];
      dispatch_group_notify(group, dispatch_get_main_queue(), ^{ exit(0); });
    }];
    dispatch_main();
  }
}
