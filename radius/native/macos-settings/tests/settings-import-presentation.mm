// Hidden AppKit checks of real Settings-mode hosting and shared import pages.
#define main ExistingNuxComponentMain
#import "nux-settings-components.mm"
#undef main

static void CheckCrampedFrameContract() {
  NSRect small = NSMakeRect(-640, 220, 640, 480);
  NSRect large = NSMakeRect(0, 40, 1600, 1000);
  NSSize preferred = NSMakeSize(1180, 720);
  for (NSNumber* width in @[ @760, @940, @1200 ]) {
    NSRect original = NSMakeRect(80, 320, width.doubleValue, 540);
    NSRect imported = RadiusNuxSettingsImportFrame(original, preferred, large);
    Check(NSContainsRect(large, imported), @"Pure contract keeps expanded import inside a large screen");
    NSRect cramped = RadiusNuxSettingsImportFrame(original, preferred, small);
    Check(NSEqualRects(cramped, small), @"640x480 bounds cap both axes below the original Settings minimum");
    NSRect moved = imported;
    moved.origin = NSMakePoint(NSMidX(small) - NSWidth(moved) / 2, NSMaxY(small) - NSHeight(moved));
    NSRect returned = RadiusNuxSettingsRestoredFrame(original, imported, moved, small);
    Check(NSEqualRects(returned, small), @"Large-to-cramped return clamps both size and position on the destination");
    Check(NSEqualRects(RadiusNuxSettingsRestoredFrame(original, cramped, cramped, small), small),
      @"Unmoved cramped-screen return remains contained instead of restoring offscreen size");
    NSRect movedLarge = cramped;
    movedLarge.origin = NSMakePoint(500, 500);
    returned = RadiusNuxSettingsRestoredFrame(original, cramped, movedLarge, large);
    Check(NSEqualSizes(returned.size, original.size) && NSContainsRect(large, returned),
      @"Cramped-to-large return recovers original Settings size");
    Check(fabs(NSMidX(returned) - NSMidX(movedLarge)) < 0.01 && NSMaxY(returned) == NSMaxY(movedLarge),
      @"Cramped-to-large return retains moved center/top when neither edge needs clamping");
    Check(NSEqualRects(RadiusNuxSettingsRestoredFrame(original, imported, imported, large), original),
      @"Unmoved large-screen return restores the exact original frame");
    Check(NSEqualRects(RadiusNuxSettingsImportFrame(original, preferred, NSZeroRect), original) &&
            NSEqualRects(RadiusNuxSettingsRestoredFrame(original, imported, imported, NSZeroRect), original),
      @"Missing-screen fallback preserves the saved frame without inventing display bounds");
  }
}

static void CheckAppKitBelowMinimum(CGFloat width) {
  // This is a real AppKit setter boundary check, not a pretend small NSScreen.
  // The helper supplies a clamped frame; the original fixed Settings min/max
  // must remain intact even when that programmatic frame is smaller.
  NuxUnshownPanel* window = [[NuxUnshownPanel alloc] initWithContentRect:NSMakeRect(80, 320, width, 540)
                                                               styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskFullSizeContentView
                                                                 backing:NSBackingStoreBuffered
                                                                   defer:NO];
  window.releasedWhenClosed = NO;
  window.minSize = window.frame.size;
  window.maxSize = window.frame.size;
  NSRect original = window.frame;
  NSSize originalMin = window.minSize, originalMax = window.maxSize;
  NSRect available = window.screen.visibleFrame;
  NSRect cramped = NSMakeRect(NSMinX(available) + 40, NSMinY(available) + 40, 640, 480);
  NSRect imported = RadiusNuxSettingsImportFrame(original, NSMakeSize(1180, 720), available);
  window.minSize = imported.size;
  window.maxSize = imported.size;
  [window setFrame:imported display:NO];
  NSRect returned = RadiusNuxSettingsRestoredFrame(original, imported, cramped, cramped);
  window.minSize = originalMin;
  window.maxSize = originalMax;
  [window setFrame:returned display:NO];
  Check(NSEqualRects(window.frame, cramped), @"AppKit accepts the clamped 640x480 return frame below saved minimum");
  Check(NSEqualSizes(window.minSize, originalMin) && NSEqualSizes(window.maxSize, originalMax),
    @"AppKit preserves original Settings min/max after below-minimum frame assignment");
  RadiusNuxWindowController* nux = RadiusNuxWindowController.sharedController;
  Require([nux showInBrowserView:window.contentView data:@{@"phase" : @"import"}],
    @"True onboarding attaches to a host returned below its original minimum");
  Check(!nux.browserHost.settingsImport && NSEqualRects(window.frame, cramped) &&
          NSEqualSizes(window.minSize, originalMin) && NSEqualSizes(window.maxSize, originalMax),
    @"True onboarding leaves the cramped return frame and original constraints unchanged");
  for (RadiusSettingsOnboardingPage* page in ViewsOfClass(nux.sceneView, RadiusSettingsOnboardingPage.class))
    Check(!page.progress.hidden, @"True onboarding keeps global progress on the cramped host");
  [nux close];
  Check(NSEqualRects(window.frame, cramped) && !window.visible, @"Onboarding detach leaves the cramped host unchanged and unshown");
  [window close];
}

int main() {
  @autoreleasepool {
    [NSApplication sharedApplication];
    [NSApp setActivationPolicy:NSApplicationActivationPolicyProhibited];
    RadiusNuxWindowController* nux = RadiusNuxWindowController.sharedController;
    CheckCrampedFrameContract();
    for (NSNumber* width in @[ @760, @940, @1200 ]) CheckAppKitBelowMinimum(width.doubleValue);
    for (NSNumber* width in @[ @760, @940, @1200 ]) {
      NuxUnshownPanel* window = [[NuxUnshownPanel alloc] initWithContentRect:NSMakeRect(20, 40, width.doubleValue, 540)
                                                                   styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskFullSizeContentView
                                                                     backing:NSBackingStoreBuffered
                                                                       defer:NO];
      window.releasedWhenClosed = NO;
      window.minSize = window.frame.size;
      window.maxSize = window.frame.size;
      NSRect originalFrame = window.frame;
      NSSize originalMin = window.minSize, originalMax = window.maxSize;
      NSView* originalContent = window.contentView;
      id originalDelegate = window.delegate;
      Require([nux showInSettingsView:window.contentView data:@{@"phase" : @"import"}], @"Settings mode attaches without showing a window");
      RadiusNuxBrowserHost* host = nux.browserHost;
      Check(host.settingsImport && host.window == window && nux.panel == window, @"Settings context has one native host owner");
      NSRect available = window.screen.visibleFrame;
      Check(NSWidth(window.frame) >= MIN(1180, NSWidth(available)) && NSHeight(window.frame) >= MIN(720, NSHeight(available)), @"Settings mode gives import its preferred space bounded by the screen");
      Check(NSContainsRect(available, window.frame), @"Expanded Settings host stays on its original screen");
      for (RadiusSettingsOnboardingPage* page in ViewsOfClass(nux.sceneView, RadiusSettingsOnboardingPage.class))
        Check(page.progress.hidden, @"Settings loading page hides setup progress");
      BrowserImportDialogHelper* helper = [BrowserImportDialogHelper new];
      helper.embeddedInNux = YES;
      FlippedView* root = [[FlippedView alloc] initWithFrame:nux.sceneView.bounds];
      [nux.sceneView addSubview:root];
      helper.sourceContent = root;
      [helper installNuxSourceInView:root browserCards:@[] warnings:@[] targetAppName:@"Radius"];
      [helper installNuxProfileSelectionInView:root];
      FlippedView* safari = [[FlippedView alloc] initWithFrame:root.bounds];
      [root addSubview:safari];
      [helper installNuxSafariInView:safari];
      FlippedView* access = [[FlippedView alloc] initWithFrame:root.bounds];
      [root addSubview:access];
      [helper installNuxChromeAccessInView:access retry:NO];
      helper.passwordContent = [[FlippedView alloc] initWithFrame:root.bounds];
      [root addSubview:helper.passwordContent];
      [helper installNuxPasswordConsentInView:helper.passwordContent];
      helper.importContent = [[FlippedView alloc] initWithFrame:root.bounds];
      [root addSubview:helper.importContent];
      [helper renderNuxProgress:@[] browserId:@"dia"];
      NSArray* pages = ViewsOfClass(root, RadiusSettingsOnboardingPage.class);
      Check(pages.count == 6, @"Source, spaces, Safari, access, password, and transfer pages are all covered");
      for (RadiusSettingsOnboardingPage* page in pages) Check(page.progress.hidden, @"Every Settings import subpage hides only global setup dots");
      Check(helper.importFlowView != nil && helper.importFlowView.superview != nil && !helper.importFlowView.hidden,
        @"Actual transfer activity remains installed and visible");
      [helper.importFlowView stopAnimation];
      [nux close];
      Check(NSEqualRects(window.frame, originalFrame) && NSEqualSizes(window.minSize, originalMin) && NSEqualSizes(window.maxSize, originalMax),
        @"Returning restores the original Settings frame and size constraints");
      Check(window.contentView == originalContent && window.delegate == originalDelegate && !window.visible && host.detached,
        @"Returning preserves Settings ownership and never shows a hidden host");
      Require([nux showInBrowserView:window.contentView data:@{@"phase" : @"import"}], @"True onboarding can follow Settings import");
      Check(!nux.browserHost.settingsImport && NSEqualRects(window.frame, originalFrame), @"Onboarding neither inherits Settings context nor resizes the browser");
      for (RadiusSettingsOnboardingPage* page in ViewsOfClass(nux.sceneView, RadiusSettingsOnboardingPage.class))
        Check(!page.progress.hidden, @"True onboarding still displays setup progress");
      BrowserImportDialogHelper* onboardingHelper = [BrowserImportDialogHelper new];
      onboardingHelper.embeddedInNux = YES;
      FlippedView* onboardingSource = [[FlippedView alloc] initWithFrame:nux.sceneView.bounds];
      [nux.sceneView addSubview:onboardingSource];
      [onboardingHelper installNuxSourceInView:onboardingSource browserCards:@[] warnings:@[] targetAppName:@"Radius"];
      Check(!onboardingHelper.nuxSourcePage.progress.hidden, @"True onboarding import subpages do not inherit Settings mode");
      [nux close];
      Require([nux showInSettingsView:window.contentView data:@{@"phase" : @"import"}], @"Settings import can reopen after onboarding");
      NSRect moved = window.frame;
      moved.origin.x += 24;
      [window setFrame:moved display:NO];
      NSRect actualMovedFrame = window.frame;
      NSRect movedScreen = window.screen.visibleFrame;
      [nux close];
      Check(NSEqualSizes(window.frame.size, originalFrame.size) && NSEqualSizes(window.minSize, originalMin) && NSEqualSizes(window.maxSize, originalMax),
        @"Moving an import still releases its temporary size and restores constraints");
      CGFloat expectedCenter = MIN(MAX(NSMidX(actualMovedFrame), NSMinX(movedScreen) + NSWidth(window.frame) / 2),
        NSMaxX(movedScreen) - NSWidth(window.frame) / 2);
      CGFloat expectedTop = MIN(MAX(NSMaxY(actualMovedFrame), NSMinY(movedScreen) + NSHeight(window.frame)), NSMaxY(movedScreen));
      Check(fabs(NSMidX(window.frame) - expectedCenter) < 0.01 && fabs(NSMaxY(window.frame) - expectedTop) < 0.01,
        @"Returning retains the actual moved horizontal center and top edge, clamped to its screen");
      Require([nux showInSettingsView:window.contentView data:@{@"phase" : @"import"}], @"Settings import reopens after move/return");
      RadiusNuxBrowserHost* closingHost = nux.browserHost;
      [window close];
      Check(closingHost.detached && nux.browserHost == nil && nux.panel == nil,
        @"Closing Settings detaches the import owner instead of retaining an overlay");
    }
    Check(!NSApp.active, @"Geometry and presentation checks never activate the test application");
    printf("Settings import presentation: %lu checks, %lu failures\n", (unsigned long)checks, (unsigned long)failures);
    return failures ? 1 : 0;
  }
}
