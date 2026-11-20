// Real Settings-controller regression. Never orders a window onscreen, sends
// input, loads auth, or substitutes production layout/resize/snapshot methods.
#define main ExistingNuxComponentMain
#import "nux-settings-components.mm"
#undef main

static IMP originalOrderWindow;
static void RefuseShowing(id window, SEL selector, NSWindowOrderingMode mode, NSInteger relative) {
  Require(mode == NSWindowOut, @"Return-layout regression must never show any window");
  ((void (*)(id, SEL, NSWindowOrderingMode, NSInteger))originalOrderWindow)(window, selector, mode, relative);
}

static NSDictionary* RectRecord(NSRect rect) {
  return @{@"x" : @(NSMinX(rect)),
    @"y" : @(NSMinY(rect)),
    @"width" : @(NSWidth(rect)),
    @"height" : @(NSHeight(rect))};
}

static NSDictionary* Snapshot(NSString* paneId) {
  NSDictionary* profiles = @{@"id" : @"profiles",
    @"kind" : @"profiles",
    @"label" : @"Profiles",
    @"profiles" : @{@"items" : @[ @{@"id" : @"one",
                                   @"name" : @"One",
                                   @"isDefault" : @YES},
      @{@"id" : @"two", @"name" : @"Two"} ]},
    @"listRows" : @[ @{@"id" : @"import-browser",
      @"label" : @"Bring in profiles",
      @"buttonLabel" : @"Bring In…",
      @"actionPayload" : @{@"type" : @"import-chrome-profile"}} ]};
  NSDictionary* rows = @{@"id" : @"advanced",
    @"kind" : @"rows",
    @"label" : @"Advanced",
    @"introTitle" : @"Advanced",
    @"introDescription" : @"All-pane layout control",
    @"rows" : @[ @{@"id" : @"open",
      @"label" : @"Open tools",
      @"buttonLabel" : @"Open",
      @"actionPayload" : @{@"type" : @"open-developer-tools"}} ]};
  return @{@"selectedPaneId" : paneId,
    @"appearance" : @"light",
    @"toolbarItems" : @[],
    @"metadata" : @{@"profileId" : @"one"},
    @"panes" : @{@"profiles" : profiles, @"advanced" : rows}};
}

static NSButton* ActionButton(PreferencesWindowController* controller, NSString* title) {
  for (NSView* view in Descendants(controller.paneContainer))
    if ([view isKindOfClass:NSButton.class] && [[(NSButton*)view title] isEqual:title]) return (NSButton*)view;
  return nil;
}

static NSDictionary* Geometry(PreferencesWindowController* controller) {
  NSMutableArray* frames = [NSMutableArray new];
  for (NSView* view in Descendants(controller.paneContainer)) {
    NSString* label = [view isKindOfClass:NSTextField.class] ? [(NSTextField*)view stringValue] : [view isKindOfClass:NSButton.class] ? [(NSButton*)view title]
                                                                                                                                      : @"";
    if (label.length) [frames addObject:@{@"class" : NSStringFromClass(view.class), @"label" : label, @"frameInDocument" : RectRecord([view convertRect:view.bounds toView:controller.paneContainer])}];
  }
  return @{@"window" : RectRecord(controller.window.frame), @"content" : RectRecord(controller.window.contentView.bounds), @"scroll" : RectRecord(controller.scrollView.frame), @"clip" : RectRecord(controller.scrollView.contentView.bounds), @"document" : RectRecord(controller.paneContainer.bounds), @"children" : frames};
}

static NSUInteger excludedBelowMinimumChildFits;
static void CheckViewportFrameFit(NSRect frame, CGFloat width, NSString* message, CGFloat originalDiagnosticWidth) {
  // Only the explicitly requested supported-viewport mode scopes out geometry
  // that still fits the ORIGINAL pane but is clipped by the below-minimum
  // diagnostic. Never hide a negative origin, overflow of the original pane,
  // missing control, wrong viewport/net delta, or any normal-return failure.
  if (originalDiagnosticWidth > width && NSMinX(frame) >= -0.5 &&
      NSMaxX(frame) > width + 0.5 && NSMaxX(frame) <= originalDiagnosticWidth + 0.5) {
    excludedBelowMinimumChildFits++;
    printf("EXCLUDED_BELOW_MINIMUM_CHILD_FIT %s\n", message.UTF8String);
    return;
  }
  Check(NSMinX(frame) >= -0.5 && NSMaxX(frame) <= width + 0.5, message);
}

static void CheckBodyFits(PreferencesWindowController* controller, NSString* actionTitle, CGFloat originalDiagnosticWidth = 0) {
  CGFloat width = controller.settingsViewportSize.width;
  Check(fabs(NSWidth(controller.paneContainer.bounds) - width) < 0.5, @"Document matches actual returned viewport width");
  for (NSView* view in Descendants(controller.paneContainer)) {
    if (![view isKindOfClass:NSTextField.class] && ![view isKindOfClass:NSButton.class]) continue;
    if (view.hidden || NSIsEmptyRect(view.bounds)) continue;
    NSRect frame = [view convertRect:view.bounds toView:controller.paneContainer];
    CheckViewportFrameFit(frame, width,
      [NSString stringWithFormat:@"Returned %@ fits viewport %.1f: %@", NSStringFromClass(view.class), width, NSStringFromRect(frame)], originalDiagnosticWidth);
  }
  if (!actionTitle) return;
  NSButton* action = ActionButton(controller, actionTitle);
  Check(action != nil, @"Expected real action button remains in the returned pane");
  if (action) CheckViewportFrameFit([action convertRect:action.bounds toView:controller.paneContainer], width,
    @"Returned action button is not clipped beyond viewport", originalDiagnosticWidth);
}

static NSDictionary* AllPaneSnapshot(NSString* selected) {
  NSMutableDictionary* panes = [Snapshot(@"profiles")[@"panes"] mutableCopy];
  for (NSString* kind in @[ @"account", @"tabs", @"shortcuts", @"sync", @"spaces", @"chat", @"about", @"electron-fallback" ])
    panes[kind] = @{@"id" : kind, @"kind" : kind, @"label" : kind};
  panes[@"tabs"] = @{@"id" : @"tabs",
    @"kind" : @"tabs",
    @"tabs" : @{@"layoutOptions" : @[
      @{@"id" : @"vertical",
        @"label" : @"Vertical",
        @"selected" : @YES},
      @{@"id" : @"horizontal", @"label" : @"Horizontal"}
    ]}};
  panes[@"spaces"] = @{@"id" : @"spaces",
    @"kind" : @"spaces",
    @"spaces" : @{@"items" : @[
      @{@"id" : @"space-one",
        @"name" : @"One",
        @"tabCount" : @11},
      @{@"id" : @"space-two",
        @"name" : @"Two",
        @"tabCount" : @10}
    ]}};
  panes[@"chat"] = @{@"id" : @"chat",
    @"kind" : @"chat",
    @"chat" : @{@"agentRows" : @[
      @{@"id" : @"codex", @"label" : @"Codex", @"setupStatus" : @"missing"}
    ]}};
  panes[@"shortcuts"] = @{@"id" : @"shortcuts",
    @"kind" : @"shortcuts",
    @"shortcuts" : @{@"commands" : @[
      @{@"id" : @"tabs.new", @"label" : @"New Tab", @"category" : @"tabs", @"accelerator" : @"CommandOrControl+T"},
      @{@"id" : @"tabs.close", @"label" : @"Close Tab", @"category" : @"tabs", @"accelerator" : @"CommandOrControl+W"}
    ]}};
  panes[@"privacy"] = @{@"id" : @"privacy",
    @"kind" : @"rows",
    @"rows" : @[
      @{@"id" : @"enable-content-blocking",
        @"kind" : @"checkbox",
        @"label" : @"Content blocking",
        @"checkboxValue" : @YES},
      @{@"id" : @"block-ads",
        @"kind" : @"checkbox",
        @"label" : @"Block ads",
        @"checkboxValue" : @NO}
    ]};
  NSMutableArray* rows = [NSMutableArray new];
  for (NSUInteger i = 0; i < 30; i++) [rows addObject:@{@"id" : [NSString stringWithFormat:@"row-%lu", (unsigned long)i],
    @"label" : [NSString stringWithFormat:@"Row %lu", (unsigned long)i],
    @"buttonLabel" : @"Open"}];
  panes[@"advanced"] = @{@"id" : @"advanced", @"kind" : @"rows", @"label" : @"Advanced", @"rows" : rows};
  return @{@"selectedPaneId" : selected,
    @"appearance" : @"light",
    @"toolbarItems" : @[],
    @"metadata" : @{@"profileId" : @"one"},
    @"panes" : panes};
}

static PreferencesWindowController* Controller(NSString* pane) {
  PreferencesWindowController* controller = [PreferencesWindowController new];
  controller.snapshot = AllPaneSnapshot(pane);
  controller.selectedPaneId = pane;
  controller.navigationHistory = [@[ @{@"paneId" : pane} ] mutableCopy];
  controller.navigationIndex = 0;
  [controller rebuildPaneContent];
  [controller.window.contentView layoutSubtreeIfNeeded];
  return controller;
}

static void CheckAllPaneGeometry() {
  for (NSString* pane in [AllPaneSnapshot(@"profiles")[@"panes"] allKeys]) {
    PreferencesWindowController* controller = Controller(pane);
    NSWindow* window = controller.window;
    if ([pane isEqual:@"advanced"]) [controller.scrollView.contentView scrollToPoint:NSMakePoint(0, 120)];
    NSDictionary* before = Geometry(controller);
    NSPoint scroll = controller.scrollView.contentView.bounds.origin;
    RadiusNuxBrowserHost* host = [[RadiusNuxBrowserHost alloc] initWithSettingsView:window.contentView];
    Require(host != nil, @"All-pane Settings lease attaches");
    Check(NSEqualSizes(controller.settingsViewportSize,
            NSMakeSize([before[@"document"][@"width"] doubleValue], NSHeight(controller.scrollView.bounds) - [controller settingsContentTopInset])),
      @"Temporary import does not widen the logical Settings viewport");
    Check(host.overlay.superview == window.contentView.superview &&
            NSEqualRects(host.overlay.frame, [window.contentView convertRect:window.contentView.bounds toView:host.overlay.superview]),
      @"Import overlay still fills the expanded native frame independently of Settings");
    Require([controller updateWithSnapshotJson:JsonString(AllPaneSnapshot(pane))], @"All-pane real snapshot update succeeds");
    NSArray* children = controller.paneContainer.subviews.copy;
    [host detach];
    [window.contentView layoutSubtreeIfNeeded];
    Check([Geometry(controller)[@"children"] isEqual:before[@"children"]],
      [NSString stringWithFormat:@"%@ child geometry is unchanged after snapshot/return", pane]);
    Check([controller.paneContainer.subviews isEqual:children], @"Detach never rebuilds pane controls");
    Check(NSEqualPoints(controller.scrollView.contentView.bounds.origin, scroll), @"Scroll position survives import/snapshot/return");
    CheckBodyFits(controller, nil);
    printf("PANE_GEOMETRY %s\n", JsonString(@{@"pane" : pane, @"before" : before, @"returned" : Geometry(controller)}).UTF8String);
    Check(!window.visible && !NSApp.active, @"All-pane controller stays hidden and inactive");
    [window close];
  }
}

static void CheckRouteAndEditorState() {
  NSArray* routes = @[
    @{@"paneId" : @"profiles", @"profileId" : @"two"},
    @{@"paneId" : @"profiles",
      @"profileDraft" : @YES,
      @"draftName" : @"Uncommitted profile"},
    @{@"paneId" : @"spaces", @"spaceId" : @"space-two"},
    @{@"paneId" : @"spaces",
      @"spaceDraft" : @YES,
      @"spaceDraftName" : @"Uncommitted space",
      @"spaceDraftProfileId" : @"two",
      @"spaceDraftColorId" : @"blue"},
    @{@"paneId" : @"chat", @"agentId" : @"codex"}
  ];
  for (NSDictionary* route in routes)
    for (NSNumber* refresh in @[ @NO, @YES ]) {
      PreferencesWindowController* controller = Controller(route[@"paneId"]);
      [controller applySettingsRoute:route];
      NSWindow* window = controller.window;
      NSDictionary* originalRoute = [controller currentSettingsRoute];
      NSArray* originalHistory = controller.navigationHistory.copy;
      NSTextField* field = refresh.boolValue ? controller.settingsSidebar.searchField : controller.profileNameField ?
                                                                                      : controller.spaceNameField   ?
                                                                                                                    : controller.settingsSidebar.searchField;
      Require([window makeFirstResponder:field], @"Hidden real field accepts its local field editor");
      NSTextView* editor = (id)window.firstResponder;
      Require([editor isKindOfClass:NSTextView.class], @"Editing state is the actual AppKit field editor");
      editor.selectedRange = NSMakeRange(0, MIN((NSUInteger)3, editor.string.length));
      NSRange selection = editor.selectedRange;
      RadiusNuxBrowserHost* host = [[RadiusNuxBrowserHost alloc] initWithSettingsView:window.contentView];
      Require(host != nil, @"Route/editor lease attaches");
      if (refresh.boolValue) Require([controller updateWithSnapshotJson:JsonString(controller.snapshot)], @"Route snapshot refresh succeeds");
      NSArray* controlsBeforeDetach = controller.paneContainer.subviews.copy;
      [host detach];
      Check([controller currentSettingsRoute] && [[controller currentSettingsRoute] isEqual:originalRoute] &&
              [controller.navigationHistory isEqual:originalHistory],
        @"Import retains route, selected IDs, drafts and history");
      Check([controller.paneContainer.subviews isEqual:controlsBeforeDetach], @"Return does not replace draft/detail controls");
      Check(window.firstResponder == editor && NSEqualRanges(editor.selectedRange, selection), @"Return preserves responder and text selection");
      if (controller.creatingProfile) Check([controller.profileNameField.stringValue isEqual:route[@"draftName"]], @"Profile draft remains editable and unchanged");
      if (controller.creatingSpace) Check([controller.spaceNameField.stringValue isEqual:route[@"spaceDraftName"]], @"Space draft remains editable and unchanged");
      CheckBodyFits(controller, nil);
      printf("ROUTE_STATE %s\n", JsonString(@{@"route" : route, @"refresh" : refresh, @"returned" : [controller currentSettingsRoute]}).UTF8String);
      [window close];
    }
}

static void CheckClampedReturnAndPolicy(BOOL supportedViewport) {
  NSRect large = NSMakeRect(0, 0, 1600, 1000), small = NSMakeRect(0, 0, 640, 480);
  for (NSNumber* resize in @[ @YES, @NO ]) {
    PreferencesWindowController* controller = Controller(@"profiles");
    NSWindow* window = controller.window;
    NSRect original = window.frame;
    NSView* content = window.contentView;
    content.autoresizesSubviews = resize.boolValue;
    NSRect originalScroll = controller.scrollView.frame;
    CGFloat originalViewportWidth = controller.settingsViewportSize.width;
    RadiusNuxBrowserHost* host = [[RadiusNuxBrowserHost alloc] initWithSettingsView:content];
    Require(host != nil, @"Clamp policy lease attaches");
    NSRect imported = RadiusNuxSettingsImportFrame(original, NSMakeSize(1180, 720), large);
    NSRect restored = RadiusNuxSettingsRestoredFrame(original, imported, small, small);
    Check(NSContainsRect(small, restored) && NSEqualSizes(restored.size, small.size), @"Cross-display pure frame contract clamps both axes");
    // Feed the pure destination result through the actual detach/setFrame path.
    // No NSScreen substitution or display topology changes: this is a simulated
    // destination rectangle, not a claim of physical cross-screen execution.
    restored.origin = original.origin;
    host.settingsFrame = restored;
    [host detach];
    [window.contentView layoutSubtreeIfNeeded];
    Check(NSEqualSizes(window.frame.size, small.size), @"Real unshown host accepts clamped return size");
    Check(content.autoresizesSubviews == resize.boolValue, @"Saved autoresizing policy is restored exactly");
    if (resize.boolValue) {
      Check(fabs(NSWidth(controller.scrollView.frame) - 460) < 0.5 && fabs(NSHeight(controller.scrollView.frame) - 480) < 0.5,
        @"Net original-to-returned delta resizes underlying viewport once, not from import size");
      // Deliberately inspect descendants too: a fitting scroll view alone must
      // not make this test claim that manual pane children are usable.
      CheckBodyFits(controller, @"Bring In…", supportedViewport ? originalViewportWidth : 0);
    } else Check(NSEqualRects(controller.scrollView.frame, originalScroll), @"An originally non-autoresizing content view keeps its original child frames");
    NSDictionary* returned = Geometry(controller);
    [host detach];
    Check([Geometry(controller) isEqual:returned], @"Repeated detach applies no second size delta");
    printf("CLAMP_GEOMETRY %s\n", JsonString(@{@"autoresizes" : resize, @"returned" : returned}).UTF8String);
    [window close];
  }
}

static void CheckOwnershipAndCleanup() {
  // Restore the old view's policy, but do not manually resize a replacement
  // content hierarchy that was not part of this lease.
  PreferencesWindowController* controller = Controller(@"profiles");
  NSWindow* window = controller.window;
  NSView* previousContent = window.contentView;
  RadiusNuxBrowserHost* host = [[RadiusNuxBrowserHost alloc] initWithSettingsView:previousContent];
  Require(host != nil, @"Replacement-content fixture attaches");
  NSView* replacement = [[NSView alloc] initWithFrame:window.contentView.frame];
  replacement.autoresizesSubviews = NO;
  NSView* replacementChild = [[NSView alloc] initWithFrame:NSMakeRect(12, 17, 321, 123)];
  replacementChild.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
  [replacement addSubview:replacementChild];
  window.contentView = replacement;
  NSRect replacementChildFrame = replacementChild.frame;
  [host detach];
  Check(previousContent.autoresizesSubviews && host.settingsContent == nil, @"Detach restores and releases the original content view");
  Check(window.contentView == replacement && !replacement.autoresizesSubviews &&
          NSEqualRects(replacementChild.frame, replacementChildFrame),
    @"Replacement content retains its own policy and child layout");
  [host detach];
  Check(NSEqualRects(replacementChild.frame, replacementChildFrame), @"Repeated cleanup never touches replacement content");
  [window close];

  controller = Controller(@"profiles");
  window = controller.window;
  RadiusNuxWindowController* nux = RadiusNuxWindowController.sharedController;
  NSRect originalFrame = window.frame;
  for (NSUInteger cycle = 0; cycle < 2; cycle++) {
    Require([nux showInSettingsView:window.contentView data:@{@"phase" : @"import"}], @"Actual NUX Settings entry attaches");
    host = nux.browserHost;
    NSRect importFrame = window.frame;
    Check(![nux showInSettingsView:window.contentView data:@{@"phase" : @"import"}] && nux.browserHost == host &&
            NSEqualRects(window.frame, importFrame) && !window.contentView.autoresizesSubviews,
      @"Nested Settings ownership is refused without disturbing the active lease");
    Check(![nux showInBrowserView:window.contentView data:@{@"phase" : @"import"}] && nux.browserHost == host,
      @"Onboarding cannot replace an active Settings import lease");
    for (RadiusSettingsOnboardingPage* page in ViewsOfClass(nux.sceneView, RadiusSettingsOnboardingPage.class))
      Check(page.progress.hidden, @"Settings global NUX progress remains hidden");
    if (cycle == 0) [nux close];
    else [window close];
    Check(host.detached && nux.browserHost == nil && window.contentView.autoresizesSubviews &&
            NSEqualRects(window.frame, originalFrame),
      @"Normal close and native window close both release layout ownership");
    Check(host.eventMonitor == nil && host.closeObserver == nil && host.resizeObserver == nil &&
            host.settingsContent == nil && host.overlay.superview == nil,
      @"Close releases retained content, overlay and observers");
    [host detach];
    Check(NSEqualRects(window.frame, originalFrame), @"Post-close repeated detach is inert");
  }
  // Same native host, now real onboarding rather than Settings import.
  Require([nux showInBrowserView:window.contentView data:@{@"phase" : @"import"}], @"Onboarding can reuse the released host");
  host = nux.browserHost;
  Check(!host.settingsImport && host.settingsContent == nil && window.contentView.autoresizesSubviews &&
          NSEqualRects(window.frame, originalFrame),
    @"True onboarding does not acquire or alter the Settings layout lease");
  NSArray* pages = ViewsOfClass(nux.sceneView, RadiusSettingsOnboardingPage.class);
  Check(pages.count > 0, @"Actual onboarding installed its page");
  for (RadiusSettingsOnboardingPage* page in pages) Check(!page.progress.hidden, @"True onboarding keeps global progress");
  [nux close];
  [window close];
  Check(!window.visible && !NSApp.active, @"All ownership controls stay hidden/inactive");
}

static void CheckOrdinaryClampCounterfactual() {
  NSMutableDictionary* results = [NSMutableDictionary new];
  for (NSString* mode in @[ @"ordinary-resize", @"import-return", @"first-render-at-640" ]) {
    NSUInteger startChecks = checks, startFailures = failures;
    PreferencesWindowController* controller = [PreferencesWindowController new];
    NSWindow* window = controller.window;
    NSRect smaller = window.frame;
    smaller.size = NSMakeSize(640, 480);
    NSSize originalMinimum = window.minSize;
    if ([mode isEqual:@"first-render-at-640"]) [window setFrame:smaller display:NO];
    controller.snapshot = Snapshot(@"profiles");
    controller.selectedPaneId = @"profiles";
    controller.navigationHistory = [@[ @{@"paneId" : @"profiles"} ] mutableCopy];
    controller.navigationIndex = 0;
    [controller rebuildPaneContent];
    [window.contentView layoutSubtreeIfNeeded];
    if ([mode isEqual:@"ordinary-resize"]) [window setFrame:smaller display:NO];
    else if ([mode isEqual:@"import-return"]) {
      RadiusNuxBrowserHost* host = [[RadiusNuxBrowserHost alloc] initWithSettingsView:window.contentView];
      Require(host != nil, @"Counterfactual import host attaches");
      // Same explicitly simulated clamp seam as the adversarial matrix.
      host.settingsFrame = smaller;
      [host detach];
    }
    [window.contentView layoutSubtreeIfNeeded];
    Check(NSEqualSizes(window.frame.size, smaller.size) && NSEqualSizes(window.minSize, originalMinimum) &&
            originalMinimum.width == 760,
      @"Counterfactual is explicitly below the original fixed 760-point minimum");
    CheckBodyFits(controller, @"Bring In…");
    Check(!window.visible && !NSApp.active, @"Counterfactual stays hidden/inactive");
    NSDictionary* geometry = Geometry(controller);
    results[mode] = geometry;
    printf("ORDINARY_CLAMP_GEOMETRY %s\n", JsonString(@{@"mode" : mode,
      @"checks" : @(checks - startChecks),
      @"failures" : @(failures - startFailures),
      @"geometry" : geometry})
                                             .UTF8String);
    [window close];
  }
  Check([results[@"ordinary-resize"][@"children"] isEqual:results[@"import-return"][@"children"]] &&
          [results[@"ordinary-resize"][@"document"] isEqual:results[@"import-return"][@"document"]] &&
          [results[@"ordinary-resize"][@"scroll"] isEqual:results[@"import-return"][@"scroll"]],
    @"Below-minimum ordinary resize and import return produce identical child/viewport geometry");
}

int main(int argc, const char* argv[]) {
  // Deliberate runtime gate while the shared GUI lab is coordinated. Compilation
  // is safe without it; running this executable creates only unshown windows.
  const char* authorized = getenv("RADIUS_RETURN_LAYOUT_TEST_AUTHORIZED");
  if (!authorized || strcmp(authorized, "1") != 0) {
    fprintf(stderr, "Explicit bounded native-test authorization required.\n");
    return 2;
  }
  BOOL counterfactual = argc == 2 && strcmp(argv[1], "--ordinary-clamp-control") == 0;
  BOOL supportedViewport = argc == 2 && strcmp(argv[1], "--supported-viewport") == 0;
  if (argc != 1 && !counterfactual && !supportedViewport) return 2;
  @autoreleasepool {
    [NSApplication sharedApplication];
    NSApplicationActivationPolicy previousPolicy = NSApp.activationPolicy;
    [NSApp setActivationPolicy:NSApplicationActivationPolicyProhibited];
    Method order = class_getInstanceMethod(NSWindow.class, @selector(orderWindow:relativeTo:));
    originalOrderWindow = method_setImplementation(order, (IMP)RefuseShowing);
    @try {
      if (counterfactual) {
        CheckOrdinaryClampCounterfactual();
      } else {
        // Controls with/without a snapshot rebuild distinguish autorelayout from
        // stale manually sized children created beneath the import overlay.
        for (NSString* pane in @[ @"profiles", @"advanced" ])
          for (NSNumber* refresh in @[ @NO, @YES ]) {
            PreferencesWindowController* controller = [PreferencesWindowController new];
            NSWindow* window = controller.window;
            controller.snapshot = Snapshot(pane);
            controller.selectedPaneId = pane;
            controller.navigationHistory = [@[ @{@"paneId" : pane} ] mutableCopy];
            controller.navigationIndex = 0;
            [controller rebuildPaneContent];
            [window.contentView layoutSubtreeIfNeeded];
            NSRect originalFrame = window.frame;
            NSDictionary* before = Geometry(controller);
            NSArray* history = [controller.navigationHistory copy];
            NSSize minimum = window.minSize, maximum = window.maxSize;
            NSTextField* search = controller.settingsSidebar.searchField;
            [window makeFirstResponder:search];
            NSResponder* responder = window.firstResponder;
            RadiusNuxBrowserHost* host = [[RadiusNuxBrowserHost alloc] initWithSettingsView:window.contentView];
            Require(host != nil, @"Actual Settings host attaches");
            [window.contentView layoutSubtreeIfNeeded];
            if (refresh.boolValue) Require([controller updateWithSnapshotJson:JsonString(Snapshot(pane))], @"Actual snapshot update while import expanded succeeds");
            NSDictionary* expanded = Geometry(controller);
            [host detach];
            [window.contentView layoutSubtreeIfNeeded];
            NSDictionary* returned = Geometry(controller);
            Check(NSEqualRects(window.frame, originalFrame) && NSEqualSizes(window.minSize, minimum) && NSEqualSizes(window.maxSize, maximum), @"Return restores exact host geometry and constraints");
            Check([controller.selectedPaneId isEqual:pane] && [controller.navigationHistory isEqual:history] && controller.navigationIndex == 0, @"Return does not navigate or modify route history");
            Check(window.firstResponder == responder, @"Return preserves existing owned responder identity");
            CheckBodyFits(controller, [pane isEqual:@"profiles"] ? @"Bring In…" : @"Open");
            // A settled checkpoint distinguishes missing layout from80ms motion.
            NSDate* end = [NSDate dateWithTimeIntervalSinceNow:0.25];
            while (end.timeIntervalSinceNow > 0) [NSRunLoop.currentRunLoop runMode:NSDefaultRunLoopMode beforeDate:end];
            CheckBodyFits(controller, [pane isEqual:@"profiles"] ? @"Bring In…" : @"Open");
            NSDictionary* report = @{@"pane" : pane, @"snapshotWhileExpanded" : refresh, @"before" : before, @"expanded" : expanded, @"returned" : returned, @"settled" : Geometry(controller)};
            printf("RETURN_GEOMETRY %s\n", JsonString(report).UTF8String);
            Check(!window.visible && !NSApp.active, @"Actual native regression stays hidden and inactive");
            [window close];
          }
        CheckAllPaneGeometry();
        CheckRouteAndEditorState();
        CheckClampedReturnAndPolicy(supportedViewport);
        CheckOwnershipAndCleanup();
      }
    } @finally {
      method_setImplementation(order, originalOrderWindow);
      [NSApp setActivationPolicy:previousPolicy];
    }
    printf("Settings return layout: %lu checks, %lu failures; scope=%s; excludedBelowMinimumChildFits=%lu\n",
      (unsigned long)checks, (unsigned long)failures,
      supportedViewport ? "supported-viewport" : counterfactual ? "ordinary-clamp-control"
                                                                : "adversarial-default",
      (unsigned long)excludedBelowMinimumChildFits);
    return failures ? 1 : 0;
  }
}
