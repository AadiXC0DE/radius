// Exercise the actual Settings NSWindow and RadiusNuxBrowserHost. Do not replace
// modal APIs, delegates, cancellation callbacks, or native close notifications.
static void TestSettingsHostImportCancellation(void (^check)(BOOL, NSString*)) {
  NSDictionary* environment = NSProcessInfo.processInfo.environment;
  CGDirectDisplayID displayID = [environment[@"CODEX_VIRTUAL_DISPLAY_ID"] unsignedIntValue];
  NSRect originalBounds = StandaloneImportTestLeaseBounds(displayID);
  CGRect quartzBounds = CGDisplayBounds(displayID);
  NSString* placement = environment[@"BROWSER_SHELL_INITIAL_WINDOW_BOUNDS"];
  double x = 0, y = 0, width = 0, height = 0;
  char trailing = 0;
  BOOL validPlacement = placement && sscanf(placement.UTF8String, "%lf,%lf,%lf,%lf%c", &x, &y, &width, &height, &trailing) == 4 &&
                        CGRectEqualToRect(CGRectMake(x, y, width, height), quartzBounds);
  if (![environment[@"BROWSER_SHELL_SUPPRESS_WINDOW_ACTIVATION"] isEqual:@"1"] ||
      !validPlacement) {
    [NSException raise:@"ImportTestIsolation" format:@"Settings tests require activation suppression and current leased display placement"];
  }
  void (^verify)(NSWindow*) = ^(NSWindow* window) {
    NSRect bounds = StandaloneImportTestLeaseBounds(displayID);
    if (!NSEqualRects(bounds, originalBounds) || !NSContainsRect(bounds, window.frame) || NSApp.active || window.keyWindow) {
      [NSException raise:@"ImportTestIsolation"
                  format:@"Settings host isolation failed: original=%@ current=%@ window=%@ active=%d key=%d visible=%d",
        NSStringFromRect(originalBounds), NSStringFromRect(bounds), NSStringFromRect(window.frame), NSApp.active, window.keyWindow, window.visible];
    }
  };
  PreferencesWindowController* settings = [PreferencesWindowController new];
  NSWindow* window = settings.window;
  check(!window.visible, @"The real Settings window starts hidden");
  RadiusAgentApplyWindowPlacement(window);
  verify(window); // Prove the production placement before showWithSnapshotJson orders it.
  check([settings showWithSnapshotJson:@"{\"selectedPaneId\":\"general\",\"panes\":{\"general\":{\"rows\":[]}}}"],
    @"The production Settings snapshot entry opens the host");
  verify(window);
  check(window.visible, @"The real Settings host is shown");
  id<NSWindowDelegate> originalDelegate = window.delegate;
  NSView* originalContent = window.contentView;
  RadiusNuxWindowController* nux = RadiusNuxWindowController.sharedController;
  check([nux showInBrowserView:window.contentView data:@{@"phase" : @"import"}],
    @"The Settings bridge's actual NUX host entry succeeds");
  RadiusNuxBrowserHost* host = nux.browserHost;
  check(host.window == window && nux.panel == window && host.overlay.superview != nil,
    @"Import leases the Settings host instead of replacing its window");
  BrowserImportDialogHelper* helper = [BrowserImportDialogHelper new];
  helper.importOwnerId = @"real-settings-nested-import";
  helper.embeddedInNux = YES;
  check([nux installImportContentViewWithSize:NSMakeSize(720, 500) delegate:helper] != nil,
    @"Production import content is installed in the real host");
  verify(window);
  check(window.delegate == originalDelegate && host.nuxDelegate == helper,
    @"Installing import content preserves Settings' owning delegate synchronously");
  settings.browserImportDialogHelper = helper;
  settings.browserImportPanel = (NSPanel*)window;

  NSPanel* child = [[NSPanel alloc] initWithContentRect:NSMakeRect(NSMinX(originalBounds) + 80,
                                                          NSMinY(originalBounds) + 80, 420, 240)
                                              styleMask:NSWindowStyleMaskTitled
                                                backing:NSBackingStoreBuffered
                                                  defer:NO];
  child.releasedWhenClosed = NO;
  // AppKit may replace the constructor's origin before this never-shown panel
  // has joined a screen. Match the existing modal fixture's explicit placement.
  [child setFrameOrigin:NSMakePoint(NSMinX(originalBounds) + 80, NSMinY(originalBounds) + 80)];
  verify(child);
  [child orderFront:nil];
  verify(child);
  helper.importPromptPanel = child;
  __block NSUInteger completions = 0;
  __block BOOL timedOut = NO;
  __block BOOL childEntered = NO;
  __block BOOL childCancellationReturned = NO;
  __block NSUInteger hostCloses = 0;
  id observer = [NSNotificationCenter.defaultCenter addObserverForName:NSWindowWillCloseNotification
                                                                object:window
                                                                 queue:nil
                                                            usingBlock:^(NSNotification*) { hostCloses++; }];
  // Cleanup only the exact owned modal, including a stuck outer loop after the
  // child unwinds. A timeout is always a test failure, never a successful cancel.
  NSTimer* watchdog = [NSTimer timerWithTimeInterval:2
                                             repeats:YES
                                               block:^(NSTimer*) {
                                                 timedOut = YES;
                                                 if (NSApp.modalWindow == window || NSApp.modalWindow == child) [NSApp stopModalWithCode:NSModalResponseAbort];
                                               }];
  [NSRunLoop.mainRunLoop addTimer:watchdog forMode:NSModalPanelRunLoopMode];
  NSTimer* enterChild = [NSTimer timerWithTimeInterval:RadiusInteractionDuration
                                               repeats:NO
                                                 block:^(NSTimer*) {
                                                   verify(window);
                                                   verify(child);
                                                   check(NSApp.modalWindow == window && helper.importModalWindows.count == 1,
                                                     @"The outer wait owns the actual Settings import host");
                                                   NSTimer* cancel = [NSTimer timerWithTimeInterval:RadiusInteractionDuration
                                                                                            repeats:NO
                                                                                              block:^(NSTimer*) {
                                                                                                verify(window);
                                                                                                verify(child);
                                                                                                childEntered = NSApp.modalWindow == child && helper.importModalWindows.count == 2;
                                                                                                check(childEntered, @"A real owned prompt is nested inside the Settings host wait");
                                                                                                [settings cancelBrowserImportDialogForOwner:helper.importOwnerId
                                                                                                                                 completion:^(BOOL cancelled) {
                                                                                                                                   check(cancelled, @"Settings-host cancellation completes after drain");
                                                                                                                                   completions++;
                                                                                                                                 }];
                                                                                                check(completions == 0 && settings.browserImportDialogHelper == helper,
                                                                                                  @"Cancellation retains the helper until both nested waits unwind");
                                                                                              }];
                                                   [NSRunLoop.mainRunLoop addTimer:cancel forMode:NSModalPanelRunLoopMode];
                                                   NSModalResponse response = [helper runModalForImportWindow:child];
                                                   [cancel invalidate];
                                                   childCancellationReturned = response == NSModalResponseCancel;
                                                   helper.importPromptPanel = nil;
                                                   [child close];
                                                 }];
  [NSRunLoop.mainRunLoop addTimer:enterChild forMode:NSModalPanelRunLoopMode];
  NSModalResponse response = [helper runModalForImportWindow:window];
  [enterChild invalidate];
  [watchdog invalidate];
  check(!timedOut && childEntered && childCancellationReturned && response == NSModalResponseCancel,
    @"Both actual nested waits cancel without watchdog assistance");
  NSDate* deadline = [NSDate dateWithTimeIntervalSinceNow:2];
  while (completions == 0 && deadline.timeIntervalSinceNow > 0) {
    [NSRunLoop.mainRunLoop runMode:NSDefaultRunLoopMode beforeDate:[NSDate dateWithTimeIntervalSinceNow:0.01]];
  }
  check(completions == 1 && helper.importCancellationDrained && helper.importModalWindows.count == 0,
    @"The real Settings import drains exactly once with no retained waits");
  check(settings.browserImportDialogHelper == nil && settings.browserImportPanel == nil,
    @"Cancellation releases import state without releasing the Settings host");
  check(window.visible && hostCloses == 0 && window.delegate == originalDelegate && window.contentView == originalContent,
    @"Settings visibility, native delegate, and content survive nested import cancellation");
  check(nux.browserHost == host && host.overlay.superview != nil && host.nuxDelegate == nux,
    @"The NUX host remains valid and reclaims its local import delegate");
  [nux close];
  check(host.detached && host.overlay.superview == nil && window.visible && hostCloses == 0,
    @"Returning from import detaches only the overlay and keeps Settings open");
  check(window.delegate == originalDelegate && window.contentView == originalContent && NSApp.modalWindow == nil,
    @"Returning to Settings preserves native ownership and leaves no modal session");
  verify(window);
  [NSNotificationCenter.defaultCenter removeObserver:observer];
  [child close];
  [window close];
}
