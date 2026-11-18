// A presentation-only snapshot, not another browser/NUX host. It outlives the
// temporary Profile's NSWindow only until its prepared replacement is visible.
@interface RadiusNuxHandoffPanel : NSPanel
@end
@implementation RadiusNuxHandoffPanel
- (BOOL)canBecomeKeyWindow { return NO; }
- (BOOL)canBecomeMainWindow { return NO; }
@end

@interface RadiusNuxHandoffCover : NSObject
@property(nonatomic, strong) RadiusNuxHandoffPanel* panel;
@property(nonatomic, weak) NSWindow* destination;
@property(nonatomic, weak) NSWindow* source;
@property(nonatomic, strong) NSTimer* timer;
@property(nonatomic, strong) id deactivateObserver;
@property(nonatomic) CFTimeInterval deadline;
@property(nonatomic) BOOL ready;
@property(nonatomic) BOOL fading;
+ (instancetype)shared;
- (BOOL)beginFromView:(NSView*)view toWindow:(NSWindow*)destination;
- (void)finish;
- (void)close;
@end

@implementation RadiusNuxHandoffCover
+ (instancetype)shared {
  static RadiusNuxHandoffCover* cover;
  static dispatch_once_t once;
  dispatch_once(&once, ^{ cover = [RadiusNuxHandoffCover new]; });
  return cover;
}
- (BOOL)beginFromView:(NSView*)view toWindow:(NSWindow*)destination {
  [self close];
  NSWindow* source = view.window;
  if (!NSApp.active || !source.visible || !destination || source == destination ||
      source.attachedSheet || NSIsEmptyRect(view.bounds)) return NO;
  [view layoutSubtreeIfNeeded];
  NSBitmapImageRep* bitmap = [view bitmapImageRepForCachingDisplayInRect:view.bounds];
  if (!bitmap) return NO;
  [view cacheDisplayInRect:view.bounds toBitmapImageRep:bitmap];
  NSImage* image = [[NSImage alloc] initWithSize:view.bounds.size];
  [image addRepresentation:bitmap];
  RadiusNuxHandoffPanel* panel = [[RadiusNuxHandoffPanel alloc] initWithContentRect:source.frame
    styleMask:NSWindowStyleMaskBorderless|NSWindowStyleMaskNonactivatingPanel backing:NSBackingStoreBuffered defer:NO];
  panel.releasedWhenClosed = NO;
  panel.hidesOnDeactivate = YES;
  panel.level = source.level + 1;
  panel.collectionBehavior = NSWindowCollectionBehaviorTransient|NSWindowCollectionBehaviorIgnoresCycle|NSWindowCollectionBehaviorFullScreenAuxiliary;
  panel.opaque = NO; panel.backgroundColor = NSColor.clearColor;
  panel.hasShadow = YES;
  NSImageView* snapshot = [[NSImageView alloc] initWithFrame:NSMakeRect(0,0,source.frame.size.width,source.frame.size.height)];
  snapshot.image = image; snapshot.imageScaling = NSImageScaleAxesIndependently;
  snapshot.wantsLayer = YES; snapshot.layer.cornerRadius = 12; snapshot.layer.masksToBounds = YES;
  [snapshot setAccessibilityElement:NO];
  panel.contentView = snapshot;
  [panel setAccessibilityElement:NO];
  self.panel = panel; self.destination = destination; self.source = source;
  // Safety bound, not a presentation delay. Never strand an input-blocking
  // snapshot if the renderer exits, a close is vetoed, or main fails to finish.
  self.deadline = CACurrentMediaTime() + 5;
  __weak RadiusNuxHandoffCover* weakSelf = self;
  self.deactivateObserver = [NSNotificationCenter.defaultCenter addObserverForName:NSApplicationDidResignActiveNotification
    object:NSApp queue:nil usingBlock:^(NSNotification* note) { [weakSelf close]; }];
  self.timer = [NSTimer timerWithTimeInterval:1.0/60.0 repeats:YES block:^(NSTimer* timer) {
    [weakSelf tick];
  }];
  [NSRunLoop.mainRunLoop addTimer:self.timer forMode:NSRunLoopCommonModes];
  [panel orderFront:nil];
  return YES;
}
- (void)tick {
  if (!self.panel || self.fading) return;
  if (!self.destination || CACurrentMediaTime() >= self.deadline) { [self close]; return; }
  if (!self.ready) return;
  // A vetoed bootstrap retirement leaves the original host owning the browser.
  NSWindow* visible = self.destination.visible ? self.destination : (self.source.visible ? self.source : nil);
  if (!visible) return;
  // Flush native layout/display, not a guessed settling timeout. Chromium's
  // page and native shell readiness were awaited before beginning the cover.
  [visible.contentView layoutSubtreeIfNeeded];
  [visible displayIfNeeded];
  self.fading = YES;
  [self.timer invalidate]; self.timer = nil;
  if (NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion) { [self close]; return; }
  NSPanel* panel = self.panel;
  [NSAnimationContext runAnimationGroup:^(NSAnimationContext* context) {
    context.duration = RadiusInteractionDuration;
    context.timingFunction = [CAMediaTimingFunction functionWithName:kCAMediaTimingFunctionEaseInEaseOut];
    panel.animator.alphaValue = 0;
  } completionHandler:^{ if (self.panel == panel) [self close]; }];
}
- (void)finish { self.ready = YES; [self tick]; }
- (void)close {
  [self.timer invalidate]; self.timer = nil;
  if (self.deactivateObserver) [NSNotificationCenter.defaultCenter removeObserver:self.deactivateObserver];
  self.deactivateObserver = nil;
  [self.panel orderOut:nil]; [self.panel close]; self.panel = nil;
  self.destination = nil; self.source = nil; self.ready = NO; self.fading = NO;
}
@end
