#import <objc/runtime.h>

static NSView* RadiusNuxHitViewForMouseEvent(NSEvent* event) {
  NSView* content=event.window.contentView;
  if(!content)return nil;
  // hitTest: takes its receiver's PARENT coordinates, not local coordinates.
  // Start at the native frame so flipped NUX roots and traffic lights both
  // retain correct mouse ownership in standalone and Electron-hosted windows.
  NSView* frame=content.superview?:content;
  NSPoint point=frame.superview?[frame.superview convertPoint:event.locationInWindow fromView:nil]:event.locationInWindow;
  return [frame hitTest:point];
}

// Dragging is opt-in, never inferred from the absence of a mouseDown override.
// A new/custom interactive view is safe by default. Walk all the way to the
// root so a label inside a button can never turn the button into a drag surface.
static BOOL RadiusNuxCanDragFromView(NSView* hit, NSView* root) {
  if(!hit||!root||!(hit==root||[hit isDescendantOf:root]))return NO;
  for(NSView* view=hit;view;view=view.superview){
    if([view isKindOfClass:NSTextField.class]){
      NSTextField* field=(id)view;
      if(field.editable||field.selectable)return NO;
    }else if([view isKindOfClass:NSImageView.class]){
      if(((NSImageView*)view).editable)return NO;
    }else if([view isKindOfClass:NSControl.class]||[view isKindOfClass:NSTextView.class])return NO;
    else if(view!=root&&![view isKindOfClass:NSScrollView.class]&&![view isKindOfClass:NSClipView.class]){
      static NSSet<NSString*>* passiveContainers;
      static dispatch_once_t once;
      dispatch_once(&once, ^{passiveContainers=[NSSet setWithArray:@[@"NSView",@"FlippedView",
        @"RadiusSettingsGroupView",@"RadiusSettingsPageView",@"RadiusSettingsOnboardingPage",
        @"RadiusSettingsOnboardingProgress",@"NuxBrowserImportBackdropView",@"RadiusNuxImportTransferView"]];});
      if(![passiveContainers containsObject:NSStringFromClass(view.class)]){
        if(getenv("RADIUS_DEBUG_NUX_INPUT"))fprintf(stderr,"[nux-input] non-drag-container=%s\n",NSStringFromClass(view.class).UTF8String);
        return NO;
      }
    }
    if(view.gestureRecognizers.count&&![view isKindOfClass:NSScrollView.class]&&![view isKindOfClass:NSClipView.class]&&
       ![view isKindOfClass:NSTextField.class]&&![view isKindOfClass:NSImageView.class]){
      if(getenv("RADIUS_DEBUG_NUX_INPUT"))fprintf(stderr,"[nux-input] gesture-owner=%s\n",NSStringFromClass(view.class).UTF8String);
      return NO;
    }
    if(view==root)return YES;
  }
  return NO;
}

// Opt-in diagnostics contain classes/routing only: never field values, labels,
// URLs, key events, or event descriptions (which may include typed content).
static void RadiusNuxTracePointer(NSEvent* event,NSView* root,NSString* route) {
  if(!getenv("RADIUS_DEBUG_NUX_INPUT"))return;
  NSView* hit=RadiusNuxHitViewForMouseEvent(event);
  fprintf(stderr,"[nux-input] window=%ld type=%ld route=%s hit=%s responder=%s inside=%d\n",
    (long)event.window.windowNumber,(long)event.type,route.UTF8String,
    NSStringFromClass(hit.class).UTF8String?:"nil",NSStringFromClass(event.window.firstResponder.class).UTF8String?:"nil",
    hit==root||[hit isDescendantOf:root]);
}

// Pure frame contracts keep screen bounds independent of WindowServer state.
// The host remains responsible for reading its current screen and restoring
// the original AppKit constraints when the Settings import lease ends.
static NSRect RadiusNuxSettingsImportFrame(NSRect original, NSSize preferred, NSRect available) {
  if (NSIsEmptyRect(available)) return original;
  NSRect frame = original;
  frame.size.width = MIN(NSWidth(available), MAX(NSWidth(frame), preferred.width));
  frame.size.height = MIN(NSHeight(available), MAX(NSHeight(frame), preferred.height));
  frame.origin.x = MIN(MAX(NSMidX(original) - frame.size.width / 2, NSMinX(available)), NSMaxX(available) - frame.size.width);
  frame.origin.y = MIN(MAX(NSMaxY(original) - frame.size.height, NSMinY(available)), NSMaxY(available) - frame.size.height);
  return frame;
}

static NSRect RadiusNuxSettingsRestoredFrame(NSRect original, NSRect imported, NSRect current, NSRect available) {
  NSRect frame = original;
  if (!NSEqualRects(current, imported)) {
    // Keep the user's new location, but release the temporary import size.
    frame.origin.x = NSMidX(current) - NSWidth(frame) / 2;
    frame.origin.y = NSMaxY(current) - NSHeight(frame);
  }
  if (!NSIsEmptyRect(available)) {
    frame.size.width = MIN(NSWidth(frame), NSWidth(available));
    frame.size.height = MIN(NSHeight(frame), NSHeight(available));
    frame.origin.x = MIN(MAX(NSMinX(frame), NSMinX(available)), NSMaxX(available) - NSWidth(frame));
    frame.origin.y = MIN(MAX(NSMinY(frame), NSMinY(available)), NSMaxY(available) - NSHeight(frame));
  }
  return frame;
}

// A view lease on an existing Electron NSWindow, never a replacement window.
// Keep Chromium's delegate and content view alive for the entire NUX.
@interface RadiusNuxBrowserHost : NSObject
@property(nonatomic, weak) NSWindow* window;
@property(nonatomic, strong) NuxBrowserImportBackdropView* overlay;
@property(nonatomic, weak) id<NSWindowDelegate> browserDelegate;
@property(nonatomic, weak) id<NSWindowDelegate> nuxDelegate;
@property(nonatomic, weak) NSResponder* previousResponder;
@property(nonatomic, strong) NSButtonCell* previousDefaultButton;
@property(nonatomic, copy) void (^onClosed)(void);
@property(nonatomic, copy) BOOL (^handleEvent)(NSEvent*);
@property(nonatomic, strong) id eventMonitor;
@property(nonatomic, strong) id closeObserver;
@property(nonatomic, strong) id resizeObserver;
@property(nonatomic, copy) NSArray<NSDictionary*>* windowButtonState;
@property(nonatomic) BOOL previousAutoKeyLoop;
@property(nonatomic) BOOL observingDelegate;
@property(nonatomic) BOOL restoringDelegate;
@property(nonatomic) BOOL finishing;
@property(nonatomic) BOOL completed;
@property(nonatomic) BOOL detached;
@property(nonatomic, readonly) BOOL settingsImport;
@property(nonatomic) NSRect settingsFrame;
@property(nonatomic) NSRect importFrame;
@property(nonatomic) NSSize settingsMinSize;
@property(nonatomic) NSSize settingsMaxSize;
@property(nonatomic, strong) NSView* settingsContent;
@property(nonatomic) BOOL settingsAutoresizesSubviews;
@property(nonatomic) NSSize settingsContentSize;
- (instancetype)initWithBrowserView:(NSView*)view;
- (instancetype)initWithSettingsView:(NSView*)view;
- (void)keepOverlayAboveBrowser;
- (void)detach;
- (BOOL)complete:(void (^)(void))completion;
- (BOOL)handleBackgroundDrag:(NSEvent*)event;
@end

@implementation RadiusNuxBrowserHost
- (instancetype)initWithSettingsView:(NSView*)view {
  self = [self initWithBrowserView:view];
  if (!self) return nil;
  _settingsImport = YES;
  NSWindow* window = self.window;
  self.settingsFrame = window.frame;
  self.settingsMinSize = window.minSize;
  self.settingsMaxSize = window.maxSize;
  // The import overlay is a sibling of Settings, not a new Settings viewport.
  // Keep the underlying sidebar/page at their real size while the window is
  // leased: snapshot updates may rebuild manually laid-out pane children, and
  // building them at the temporary import width leaves them clipped on return.
  // Preserving the existing hierarchy also preserves drafts, scroll and focus;
  // detaching must not rebuild or navigate the Settings page to repair layout.
  self.settingsContent = window.contentView;
  self.settingsAutoresizesSubviews = self.settingsContent.autoresizesSubviews;
  self.settingsContentSize = self.settingsContent.bounds.size;
  self.settingsContent.autoresizesSubviews = NO;
  // Settings normally has a compact fixed size. Lease enough room for the
  // shared import pages without changing the browser/onboarding window policy.
  NSRect available = window.screen.visibleFrame;
  if (!NSIsEmptyRect(available)) {
    NSSize desired = [window frameRectForContentRect:NSMakeRect(0, 0, 1180, 720)].size;
    NSRect frame = RadiusNuxSettingsImportFrame(self.settingsFrame, desired, available);
    window.minSize = frame.size;
    window.maxSize = frame.size;
    [window setFrame:frame display:NO];
  }
  self.importFrame = window.frame;
  [self keepOverlayAboveBrowser];
  return self;
}
- (instancetype)initWithBrowserView:(NSView*)view {
  NSWindow* window = view.window;
  NSView* content = window.contentView;
  // Chromium's content root consults renderer drag regions before visiting
  // native children. The NUX must be a sibling of that root, not its child:
  // AppKit then resolves controls before Chromium can consume the click.
  // Preserve Electron's contentView, delegate and NSWindow ownership.
  NSView* container = content.superview;
  if (!window || !content || !container || NSIsEmptyRect(content.bounds)) return nil;
  self = [super init];
  if (!self) return nil;
  _window = window;
  _browserDelegate = window.delegate;
  _previousResponder = window.firstResponder;
  _previousDefaultButton = window.defaultButtonCell;
  _previousAutoKeyLoop = window.autorecalculatesKeyViewLoop;
  window.autorecalculatesKeyViewLoop = NO;
  NSMutableArray* buttons = [NSMutableArray array];
  for (NSNumber* type in @[@(NSWindowCloseButton), @(NSWindowMiniaturizeButton), @(NSWindowZoomButton)]) {
    NSButton* button = [window standardWindowButton:(NSWindowButton)type.integerValue];
    if (button) [buttons addObject:@{@"button":button, @"hidden":@(button.hidden), @"alpha":@(button.alphaValue)}];
  }
  _windowButtonState = buttons;
  _overlay = [[NuxBrowserImportBackdropView alloc] initWithFrame:[content convertRect:content.bounds toView:container]];
  _overlay.identifier = @"radius-nux-browser-overlay";
  _overlay.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
  _overlay.wantsLayer = YES;
  // NUX dialogs belong inside this overlay (currentSceneContainer). Higher
  // sibling overlays in the native frame retain their own input ownership.
  [self keepOverlayAboveBrowser];
  __weak RadiusNuxBrowserHost* weakSelf = self;
  _eventMonitor = [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskKeyDown | NSEventMaskLeftMouseDown | NSEventMaskRightMouseDown handler:^NSEvent*(NSEvent* event) {
    RadiusNuxBrowserHost* host = weakSelf;
    if (!host || host.detached || event.window != host.window) return event;
    if (host.finishing) return nil;
    if (host.overlay.hidden || host.overlay.alphaValue <= 0) return event;
    [host keepOverlayAboveBrowser];
    for (NSView* sibling in host.overlay.superview.subviews)
      if (sibling != host.overlay && !sibling.hidden && sibling.alphaValue > 0 &&
          sibling.layer.zPosition > host.overlay.layer.zPosition) return event;
    if([host handleBackgroundDrag:event])return nil;
    if(event.type==NSEventTypeLeftMouseDown)RadiusNuxTracePointer(event,host.overlay,@"native-control");
    if (event.type != NSEventTypeKeyDown) return event;
    if (host.handleEvent && host.handleEvent(event)) return nil;
    return event;
  }];
  _closeObserver = [NSNotificationCenter.defaultCenter addObserverForName:NSWindowWillCloseNotification object:window
    queue:nil usingBlock:^(NSNotification* notification) {
      RadiusNuxBrowserHost* host = weakSelf;
      if (!host || host.detached) return;
      // Close any nested import loop without replacing Electron's delegate.
      if (NSApp.modalWindow == host.window) [NSApp stopModalWithCode:NSModalResponseCancel];
      void (^closed)(void) = host.onClosed;
      [host detach];
      if (closed) closed();
    }];
  _resizeObserver = [NSNotificationCenter.defaultCenter addObserverForName:NSWindowDidResizeNotification object:window
    queue:nil usingBlock:^(NSNotification* notification) { [weakSelf keepOverlayAboveBrowser]; }];
  // Older NUX/import scenes assign panel.delegate. Those are local NUX
  // delegates, not permission to replace Electron's owning delegate. KVO is
  // synchronous, so restore it before the setter returns to those callers.
  [window addObserver:self forKeyPath:@"delegate" options:NSKeyValueObservingOptionNew context:(__bridge void*)self];
  _observingDelegate = YES;
  return self;
}
- (BOOL)handleBackgroundDrag:(NSEvent*)event {
  NSWindow* window=self.window;
  if(self.detached||self.finishing||!window||window.attachedSheet||!self.overlay.superview||
     self.overlay.hidden||event.window!=window||event.type!=NSEventTypeLeftMouseDown||
     (event.modifierFlags&NSEventModifierFlagControl))return NO;
  for(NSView* sibling in self.overlay.superview.subviews)
    if(sibling!=self.overlay&&!sibling.hidden&&sibling.alphaValue>0&&
       sibling.layer.zPosition>self.overlay.layer.zPosition)return NO;
  NSPoint point=[self.overlay convertPoint:event.locationInWindow fromView:nil];
  if(!NSPointInRect(point,self.overlay.bounds))return NO;
  // Test the actual window hierarchy first, preserving traffic-light controls.
  NSView* hit=RadiusNuxHitViewForMouseEvent(event);
  if(!RadiusNuxCanDragFromView(hit,self.overlay))return NO;
  RadiusNuxTracePointer(event,self.overlay,@"background-drag");
  [window makeFirstResponder:nil];
  [window performWindowDragWithEvent:event];
  return YES;
}
- (void)observeValueForKeyPath:(NSString*)keyPath ofObject:(id)object change:(NSDictionary*)change context:(void*)context {
  if (context != (__bridge void*)self) { [super observeValueForKeyPath:keyPath ofObject:object change:change context:context]; return; }
  if (self.detached || self.restoringDelegate || self.window.delegate == self.browserDelegate) return;
  id delegate = self.window.delegate;
  NSString* name = delegate ? NSStringFromClass([delegate class]) : @"";
  if (![name isEqualToString:@"RadiusNuxWindowController"] && ![name isEqualToString:@"BrowserImportDialogHelper"]) {
    // Electron legitimately clears its delegate before native destruction.
    // Restoring the old pointer then calls an already-destroyed owner.
    // Only legacy NUX assignments are ours to intercept.
    self.browserDelegate = delegate;
    return;
  }
  self.nuxDelegate = delegate;
  self.restoringDelegate = YES;
  self.window.delegate = self.browserDelegate;
  self.restoringDelegate = NO;
}
- (void)keepOverlayAboveBrowser {
  if (self.detached) return;
  NSView* content = self.window.contentView;
  NSView* container = content.superview;
  if (!container) return;
  NSRect frame = [content convertRect:content.bounds toView:container];
  if (!NSEqualRects(self.overlay.frame, frame)) self.overlay.frame = frame;
  NSView* modal = nil;
  for (NSView* view in container.subviews)
    if (view != self.overlay && view != content && !view.hidden && view.alphaValue > 0 &&
        view.layer.zPosition > self.overlay.layer.zPosition) { modal = view; break; }
  // The AppKit titlebar/traffic lights must remain above onboarding too.
  NSView* titlebar = [self.window standardWindowButton:NSWindowCloseButton];
  while (titlebar && titlebar.superview != container) titlebar = titlebar.superview;
  NSArray<NSView*>* siblings = container.subviews;
  if (titlebar && titlebar != content && (!modal ||
      [siblings indexOfObjectIdenticalTo:titlebar] < [siblings indexOfObjectIdenticalTo:modal])) modal = titlebar;
  NSUInteger index = [siblings indexOfObjectIdenticalTo:self.overlay];
  NSUInteger anchor = [siblings indexOfObjectIdenticalTo:modal ?: content];
  BOOL ordered = self.overlay.superview == container && index != NSNotFound &&
    (modal ? index + 1 == anchor : index == anchor + 1);
  if (!ordered) [container addSubview:self.overlay positioned:modal ? NSWindowBelow : NSWindowAbove relativeTo:modal ?: content];
}
- (void)detach {
  if (self.detached) return;
  self.detached = YES;
  NSWindow* window = self.window;
  if (self.observingDelegate && window) [window removeObserver:self forKeyPath:@"delegate" context:(__bridge void*)self];
  self.observingDelegate = NO;
  if (self.eventMonitor) [NSEvent removeMonitor:self.eventMonitor];
  self.eventMonitor = nil;
  for (id observer in @[self.closeObserver ?: NSNull.null, self.resizeObserver ?: NSNull.null])
    if (observer != NSNull.null) [NSNotificationCenter.defaultCenter removeObserver:observer];
  self.closeObserver = nil; self.resizeObserver = nil;
  [self.overlay.layer removeAllAnimations];
  [self.overlay removeFromSuperview];
  if (self.settingsImport) {
    NSRect frame = RadiusNuxSettingsRestoredFrame(self.settingsFrame, self.importFrame, window.frame, window.screen.visibleFrame);
    window.minSize = self.settingsMinSize;
    window.maxSize = self.settingsMaxSize;
    [window setFrame:frame display:NO];
    self.settingsContent.autoresizesSubviews = self.settingsAutoresizesSubviews;
    // The window may have moved to a smaller screen during import. AppKit did
    // not resize these children while leased; apply only the net change from
    // their ORIGINAL viewport, never the temporary import size. A replacement
    // content view belongs to its new owner and must not be laid out by us.
    if (window.contentView == self.settingsContent && self.settingsAutoresizesSubviews &&
        !NSEqualSizes(self.settingsContent.bounds.size, self.settingsContentSize))
      [self.settingsContent resizeSubviewsWithOldSize:self.settingsContentSize];
    self.settingsContent = nil;
  }
  window.autorecalculatesKeyViewLoop = self.previousAutoKeyLoop;
  window.defaultButtonCell = self.previousDefaultButton;
  for (NSDictionary* state in self.windowButtonState) {
    NSButton* button = state[@"button"];
    [button.layer removeAllAnimations];
    button.hidden = [state[@"hidden"] boolValue]; button.alphaValue = [state[@"alpha"] doubleValue];
  }
  if ([self.previousResponder isKindOfClass:NSView.class] && ((NSView*)self.previousResponder).window == window)
    [window makeFirstResponder:self.previousResponder];
  else [window makeFirstResponder:window.contentView];
  self.handleEvent = nil; self.onClosed = nil;
}
- (BOOL)complete:(void (^)(void))completion {
  if (self.detached || self.finishing || !self.window || !self.overlay.superview) return NO;
  self.finishing = YES;
  [self keepOverlayAboveBrowser];
  void (^finish)(void) = ^{
    if (self.detached) return;
    self.completed = YES;
    [self detach];
    if (completion) completion();
  };
  if (NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion) finish();
  else [NSAnimationContext runAnimationGroup:^(NSAnimationContext* context) {
    context.duration = RadiusInteractionDuration;
    context.timingFunction = [CAMediaTimingFunction functionWithName:kCAMediaTimingFunctionEaseInEaseOut];
    self.overlay.animator.alphaValue = 0;
  } completionHandler:finish];
  return YES;
}
- (void)dealloc { [self detach]; }
@end
