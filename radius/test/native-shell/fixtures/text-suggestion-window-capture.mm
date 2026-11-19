#import <AppKit/AppKit.h>
#import <ScreenCaptureKit/ScreenCaptureKit.h>

// Window-only test evidence. Unlike the screencapture CLI, this never selects
// or activates a window. Capture only the exact owned PID/window on the lease.
static void Fail(NSString* message) {
  fprintf(stderr, "%s\n", message.UTF8String);
  exit(1);
}

int main(int argc, const char* argv[]) {
  @autoreleasepool {
    if (argc != 6 || !CGPreflightScreenCaptureAccess()) {
      Fail(@"Expected owned PID, window number, display ID, scale, output PNG; Screen Recording permission is required");
    }
    const pid_t pid = (pid_t)strtol(argv[1], nullptr, 10);
    const CGWindowID windowID = (CGWindowID)strtoul(argv[2], nullptr, 10);
    const CGDirectDisplayID displayID = (CGDirectDisplayID)strtoul(argv[3], nullptr, 10);
    const double scale = strtod(argv[4], nullptr);
    NSURL* output = [NSURL fileURLWithPath:[NSString stringWithUTF8String:argv[5]]];
    if (pid <= 0 || !windowID || !CGDisplayIsOnline(displayID) || scale <= 0 || scale > 4) {
      Fail(@"Invalid owned capture target");
    }
    [SCShareableContent getShareableContentExcludingDesktopWindows:YES
        onScreenWindowsOnly:YES completionHandler:^(SCShareableContent* content, NSError* error) {
      if (error) Fail(error.localizedDescription);
      SCWindow* target = nil;
      for (SCWindow* candidate in content.windows) {
        if (candidate.windowID == windowID && candidate.owningApplication.processID == pid) {
          target = candidate;
          break;
        }
      }
      if (!target || !CGRectContainsRect(CGDisplayBounds(displayID), target.frame)) {
        Fail(@"Owned window must be wholly inside the leased display");
      }
      SCContentFilter* filter = [[SCContentFilter alloc] initWithDesktopIndependentWindow:target];
      SCStreamConfiguration* configuration = [[SCStreamConfiguration alloc] init];
      configuration.width = (size_t)llround(target.frame.size.width * scale);
      configuration.height = (size_t)llround(target.frame.size.height * scale);
      configuration.showsCursor = NO;
      configuration.capturesAudio = NO;
      configuration.ignoreShadowsSingleWindow = YES;
      [SCScreenshotManager captureImageWithFilter:filter configuration:configuration
          completionHandler:^(CGImageRef image, NSError* captureError) {
        if (captureError || !image) Fail(captureError.localizedDescription ?: @"No window image delivered");
        NSData* png = [[[NSBitmapImageRep alloc] initWithCGImage:image]
            representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
        NSError* writeError = nil;
        if (![png writeToURL:output options:NSDataWritingAtomic error:&writeError]) {
          Fail(writeError.localizedDescription ?: @"Unable to write screenshot");
        }
        printf("Captured owned window %u on display %u without activation\n", windowID, displayID);
        exit(0);
      }];
    }];
    dispatch_main();
  }
}
