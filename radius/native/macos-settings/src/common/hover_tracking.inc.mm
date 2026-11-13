// Enter/exit events alone are insufficient when a scroll view moves controls
// beneath a stationary pointer or replaces their tracking areas.
@interface RadiusSettingsHoverTracker : NSObject
@property(nonatomic, weak) NSView* view;
@property(nonatomic, weak) NSWindow* observedWindow;
@property(nonatomic, weak) NSWindow* observedParentWindow;
@property(nonatomic, weak) NSClipView* observedClip;
@property(nonatomic, strong) NSTrackingArea* area;
@property(nonatomic, copy) void (^onChange)(BOOL hovered);
- (void)update;
- (void)refresh;
@end

@implementation RadiusSettingsHoverTracker
- (void)refresh {
  NSView* view = self.view;
  NSWindow* window = view.window;
  BOOL active = window && (window.isKeyWindow || (window.visible && window.parentWindow.isKeyWindow)) && !view.isHiddenOrHasHiddenAncestor;
  if ([view isKindOfClass:NSControl.class]) active = active && [(NSControl*)view isEnabled];
  NSPoint point = [view convertPoint:window.mouseLocationOutsideOfEventStream fromView:nil];
  BOOL hovered = active && NSPointInRect(point, NSIntersectionRect(view.bounds,view.visibleRect));
  if (self.onChange) self.onChange(hovered);
}
- (void)geometryChanged:(NSNotification*)notification { [self refresh]; }
- (void)mouseEntered:(NSEvent*)event { [self refresh]; }
- (void)mouseExited:(NSEvent*)event {
  // The exit is authoritative. During native button tracking, the window's
  // cached pointer can still be inside and must not re-latch the hover fill.
  if (self.onChange) self.onChange(NO);
}
- (void)update {
  NSView* view = self.view;
  NSNotificationCenter* center = NSNotificationCenter.defaultCenter;
  NSClipView* clip = view.enclosingScrollView.contentView;
  if (self.observedClip != clip || self.observedWindow != view.window || self.observedParentWindow != view.window.parentWindow) {
    [center removeObserver:self];
    self.observedClip = clip; self.observedWindow = view.window;
    self.observedParentWindow = view.window.parentWindow;
    if (clip) {
      clip.postsBoundsChangedNotifications = YES;
      [center addObserver:self selector:@selector(geometryChanged:) name:NSViewBoundsDidChangeNotification object:clip];
    }
    if (view.window) {
      [center addObserver:self selector:@selector(geometryChanged:) name:NSWindowDidBecomeKeyNotification object:view.window];
      [center addObserver:self selector:@selector(geometryChanged:) name:NSWindowDidResignKeyNotification object:view.window];
    }
    if (self.observedParentWindow) {
      [center addObserver:self selector:@selector(geometryChanged:) name:NSWindowDidBecomeKeyNotification object:self.observedParentWindow];
      [center addObserver:self selector:@selector(geometryChanged:) name:NSWindowDidResignKeyNotification object:self.observedParentWindow];
    }
  }
  if (self.area) [view removeTrackingArea:self.area];
  self.area = nil;
  if (view.window) {
    self.area = [[NSTrackingArea alloc] initWithRect:NSZeroRect
      options:NSTrackingMouseEnteredAndExited | NSTrackingActiveInActiveApp | NSTrackingInVisibleRect
      owner:self userInfo:nil];
    [view addTrackingArea:self.area];
  }
  [self refresh];
}
- (void)dealloc {
  [NSNotificationCenter.defaultCenter removeObserver:self];
  if (self.area) [self.view removeTrackingArea:self.area];
}
@end
