#import <AppKit/AppKit.h>
#import <objc/runtime.h>
#include <node_api.h>
#include <cstring>

static const void* kDownloadIdKey = &kDownloadIdKey;

static napi_env gCallbackEnv = nullptr;
static napi_ref gOnActionRef = nullptr;

#pragma mark - JSON Helpers

static NSDictionary* ParseJson(NSString* json) {
  if (json.length == 0) return nil;
  NSData* data = [json dataUsingEncoding:NSUTF8StringEncoding];
  if (!data) return nil;
  NSError* error = nil;
  id object = [NSJSONSerialization JSONObjectWithData:data options:0 error:&error];
  if (error || ![object isKindOfClass:[NSDictionary class]]) return nil;
  return (NSDictionary*)object;
}

static NSString* NativeString(id value, NSString* fallback) {
  return [value isKindOfClass:[NSString class]] && [((NSString*)value) length] > 0 ? (NSString*)value : fallback;
}

static BOOL NativeBool(id value, BOOL fallback) {
  return [value respondsToSelector:@selector(boolValue)] ? [value boolValue] : fallback;
}

static NSColor* DownloadActionGlyphColor() {
  return [NSColor colorWithCalibratedRed:233.0 / 255.0 green:228.0 / 255.0 blue:227.0 / 255.0 alpha:0.72];
}

static NSString* JsonString(NSDictionary* payload) {
  NSData* data = [NSJSONSerialization dataWithJSONObject:payload options:0 error:nil];
  if (!data) return nil;
  return [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
}

#pragma mark - N-API Callbacks

static void InvokeActionCallback(NSString* actionJson) {
  if (!gCallbackEnv || !gOnActionRef || !actionJson) return;
  napi_handle_scope scope;
  if (napi_open_handle_scope(gCallbackEnv, &scope) != napi_ok) return;
  napi_value callback, global, argv[1], result;
  napi_get_reference_value(gCallbackEnv, gOnActionRef, &callback);
  napi_get_global(gCallbackEnv, &global);
  napi_create_string_utf8(gCallbackEnv, actionJson.UTF8String, NAPI_AUTO_LENGTH, &argv[0]);
  napi_call_function(gCallbackEnv, global, callback, 1, argv, &result);
  napi_close_handle_scope(gCallbackEnv, scope);
}

static void EmitAction(NSDictionary* payload) {
  NSString* json = JsonString(payload);
  if (json) InvokeActionCallback(json);
}

static bool ValueIsFunction(napi_env env, napi_value value) {
  napi_valuetype type;
  return napi_typeof(env, value, &type) == napi_ok && type == napi_function;
}

#pragma mark - Flipped Container View

@interface DownloadsFlippedView : NSView
@end

@implementation DownloadsFlippedView
- (BOOL)isFlipped { return YES; }
@end

#pragma mark - Circular progress ring

@interface DownloadProgressRingView : NSView
@property(nonatomic, assign) double progress;
@end

@implementation DownloadProgressRingView

- (void)drawRect:(NSRect)dirtyRect {
  CGFloat lineWidth = 1.5;
  CGFloat inset = lineWidth / 2 + 0.5;
  NSRect ringRect = NSInsetRect(self.bounds, inset, inset);
  CGFloat radius = ringRect.size.width / 2;
  NSPoint center = NSMakePoint(NSMidX(ringRect), NSMidY(ringRect));

  NSBezierPath* trackPath = [NSBezierPath bezierPath];
  [trackPath appendBezierPathWithArcWithCenter:center radius:radius startAngle:0 endAngle:360];
  trackPath.lineWidth = lineWidth;
  [[NSColor separatorColor] setStroke];
  [trackPath stroke];

  if (self.progress > 0) {
    CGFloat startAngle = 90;
    CGFloat endAngle = startAngle - (self.progress * 360);
    NSBezierPath* progressPath = [NSBezierPath bezierPath];
    [progressPath appendBezierPathWithArcWithCenter:center radius:radius startAngle:startAngle endAngle:endAngle clockwise:YES];
    progressPath.lineWidth = lineWidth;
    progressPath.lineCapStyle = NSLineCapStyleRound;
    [[NSColor controlAccentColor] setStroke];
    [progressPath stroke];
  }

  if (@available(macOS 11.0, *)) {
    NSImage* arrowImg = [NSImage imageWithSystemSymbolName:@"arrow.down" accessibilityDescription:nil];
    if (arrowImg) {
      CGFloat arrowSize = self.bounds.size.width * 0.55;
      NSImageSymbolConfiguration* config = [NSImageSymbolConfiguration configurationWithPointSize:arrowSize weight:NSFontWeightThin];
      NSImage* configured = [arrowImg imageWithSymbolConfiguration:config];
      NSSize imgSize = [configured size];
      NSRect imgRect = NSMakeRect(
        center.x - imgSize.width / 2,
        center.y - imgSize.height / 2,
        imgSize.width, imgSize.height);
      [[NSColor controlAccentColor] set];
      [configured drawInRect:imgRect fromRect:NSZeroRect operation:NSCompositingOperationSourceOver fraction:1.0];
    }
  }
}

@end

#pragma mark - Hover-tracking row view

static BOOL ViewIsDescendantOfView(NSView* view, NSView* ancestor) {
  if (!ancestor) return NO;
  for (NSView* current = view; current; current = current.superview) {
    if (current == ancestor) return YES;
  }
  return NO;
}

@interface DownloadRowView : NSView <NSDraggingSource> {
  NSTrackingArea* _trackingArea;
  NSPoint _mouseDownPoint;
  BOOL _didStartDrag;
}
@property(nonatomic, assign) BOOL isHovered;
@property(nonatomic, copy) NSString* downloadId;
@property(nonatomic, copy) NSString* filePath;
@property(nonatomic, assign) BOOL isOpenable;
@property(nonatomic, assign) BOOL isActiveDownload;
@property(nonatomic, assign) BOOL isPausedDownload;
@property(nonatomic, assign) BOOL previewOnly;
@property(nonatomic, weak) NSView* showInFinderButton;
@property(nonatomic, weak) NSView* pauseResumeButton;
@property(nonatomic, weak) NSView* cancelButton;
@property(nonatomic, strong) NSTextField* nameField;
@property(nonatomic, strong) NSTextField* secondaryTextField;
@property(nonatomic, strong) NSProgressIndicator* progressIndicator;
@property(nonatomic, strong) NSImageView* fileIconView;
@end

@implementation DownloadRowView

- (void)removeFromSuperview {
  if (_trackingArea) {
    [self removeTrackingArea:_trackingArea];
    _trackingArea = nil;
  }
  [super removeFromSuperview];
}

- (void)dealloc {
  if (_trackingArea) {
    [self removeTrackingArea:_trackingArea];
    _trackingArea = nil;
  }
}

- (void)updateTrackingAreas {
  [super updateTrackingAreas];
  if (_trackingArea) [self removeTrackingArea:_trackingArea];
  if (!self.superview) {
    _trackingArea = nil;
    return;
  }
  _trackingArea = [[NSTrackingArea alloc]
    initWithRect:self.bounds
         options:(NSTrackingMouseEnteredAndExited | NSTrackingActiveInActiveApp | NSTrackingInVisibleRect)
           owner:self
        userInfo:nil];
  [self addTrackingArea:_trackingArea];
}

- (void)resetCursorRects {
  if (self.isOpenable) {
    [self addCursorRect:self.bounds cursor:[NSCursor pointingHandCursor]];
  }
}

- (NSView*)hitTest:(NSPoint)point {
  NSView* hitView = [super hitTest:point];
  if (!hitView) return nil;

  if (ViewIsDescendantOfView(hitView, self.showInFinderButton) ||
      ViewIsDescendantOfView(hitView, self.pauseResumeButton) ||
      ViewIsDescendantOfView(hitView, self.cancelButton)) {
    return hitView;
  }

  // Treat labels and icons as part of the row so click and drag gestures are
  // delivered to the same view. Interactive action buttons remain independent.
  return self;
}

- (void)mouseEntered:(NSEvent*)event {
  self.isHovered = YES;
  [self setNeedsDisplay:YES];
  if (self.isActiveDownload) {
    self.pauseResumeButton.hidden = NO;
  } else if (self.isOpenable && self.showInFinderButton) {
    self.showInFinderButton.hidden = NO;
  }
}

- (void)mouseExited:(NSEvent*)event {
  self.isHovered = NO;
  [self setNeedsDisplay:YES];
  if (self.isActiveDownload) {
    self.pauseResumeButton.hidden = YES;
  } else if (self.showInFinderButton) {
    self.showInFinderButton.hidden = YES;
  }
}

- (void)mouseDown:(NSEvent*)event {
  _mouseDownPoint = [self convertPoint:event.locationInWindow fromView:nil];
  _didStartDrag = NO;
}

- (void)mouseDragged:(NSEvent*)event {
  if (_didStartDrag || self.filePath.length == 0 || !self.filePath.isAbsolutePath) return;

  NSPoint currentPoint = [self convertPoint:event.locationInWindow fromView:nil];
  CGFloat deltaX = currentPoint.x - _mouseDownPoint.x;
  CGFloat deltaY = currentPoint.y - _mouseDownPoint.y;
  if (deltaX * deltaX + deltaY * deltaY < 9.0) return;

  BOOL isDirectory = NO;
  if (![[NSFileManager defaultManager] fileExistsAtPath:self.filePath isDirectory:&isDirectory] || isDirectory) {
    return;
  }

  NSURL* fileURL = [NSURL fileURLWithPath:self.filePath isDirectory:NO];
  NSDraggingItem* draggingItem = [[NSDraggingItem alloc] initWithPasteboardWriter:fileURL];
  NSImage* dragImage = self.fileIconView.image ?: [[NSWorkspace sharedWorkspace] iconForFile:self.filePath];
  NSRect dragFrame = NSMakeRect(currentPoint.x - 16.0, currentPoint.y - 16.0, 32.0, 32.0);
  [draggingItem setDraggingFrame:dragFrame contents:dragImage];

  _didStartDrag = YES;
  [self beginDraggingSessionWithItems:@[ draggingItem ] event:event source:self];
}

- (void)mouseUp:(NSEvent*)event {
  if (_didStartDrag) return;
  if (!self.previewOnly && self.isOpenable && self.downloadId) {
    EmitAction(@{ @"type": @"open", @"id": self.downloadId });
  }
}

- (NSDragOperation)draggingSession:(NSDraggingSession*)session
  sourceOperationMaskForDraggingContext:(NSDraggingContext)context {
  return NSDragOperationCopy;
}

- (void)drawRect:(NSRect)dirtyRect {
  if (self.isHovered) {
    NSColor* hoverColor;
    if (@available(macOS 10.14, *)) {
      BOOL isDark = self.effectiveAppearance.name == NSAppearanceNameDarkAqua ||
                    [self.effectiveAppearance.name containsString:@"Dark"];
      hoverColor = isDark
        ? [NSColor colorWithWhite:1.0 alpha:0.10]
        : [NSColor colorWithWhite:0.0 alpha:0.06];
    } else {
      hoverColor = [NSColor colorWithWhite:0.0 alpha:0.06];
    }
    NSBezierPath* path = [NSBezierPath bezierPathWithRoundedRect:self.bounds xRadius:10.0 yRadius:10.0];
    [hoverColor setFill];
    [path fill];
  }
}

- (BOOL)acceptsFirstResponder { return self.isOpenable; }

- (void)keyDown:(NSEvent*)event {
  if (!self.previewOnly && (event.keyCode == 36 || event.keyCode == 49) && self.isOpenable && self.downloadId) {
    EmitAction(@{ @"type": @"open", @"id": self.downloadId });
    return;
  }
  [super keyDown:event];
}

@end

#pragma mark - Hover-tracking clear button

@interface DownloadsClearButton : NSButton {
  NSTrackingArea* _clearTrackingArea;
}
@property(nonatomic, assign) BOOL isHovered;
@end

@implementation DownloadsClearButton

- (void)removeFromSuperview {
  if (_clearTrackingArea) {
    [self removeTrackingArea:_clearTrackingArea];
    _clearTrackingArea = nil;
  }
  [super removeFromSuperview];
}

- (void)dealloc {
  if (_clearTrackingArea) {
    [self removeTrackingArea:_clearTrackingArea];
    _clearTrackingArea = nil;
  }
}

- (void)updateTrackingAreas {
  [super updateTrackingAreas];
  if (_clearTrackingArea) [self removeTrackingArea:_clearTrackingArea];
  if (!self.superview) {
    _clearTrackingArea = nil;
    return;
  }
  _clearTrackingArea = [[NSTrackingArea alloc]
    initWithRect:self.bounds
         options:(NSTrackingMouseEnteredAndExited | NSTrackingActiveInActiveApp | NSTrackingInVisibleRect)
           owner:self
        userInfo:nil];
  [self addTrackingArea:_clearTrackingArea];
}

- (void)setIsHovered:(BOOL)isHovered {
  _isHovered = isHovered;
  self.layer.backgroundColor = (isHovered
    ? [NSColor colorWithWhite:0.0 alpha:0.10]
    : [NSColor colorWithWhite:0.0 alpha:0.06]).CGColor;
}

- (void)mouseEntered:(NSEvent*)event {
  self.isHovered = YES;
}

- (void)mouseExited:(NSEvent*)event {
  self.isHovered = NO;
}

@end

#pragma mark - Hover-tracking icon button

@interface DownloadsHoverIconButtonView : NSView {
  NSTrackingArea* _buttonTrackingArea;
}
@property(nonatomic, assign) BOOL isHovered;
@property(nonatomic, strong) NSImageView* imageView;
@property(nonatomic, strong) NSView* circleView;
@end

@implementation DownloadsHoverIconButtonView

- (void)removeFromSuperview {
  if (_buttonTrackingArea) {
    [self removeTrackingArea:_buttonTrackingArea];
    _buttonTrackingArea = nil;
  }
  [super removeFromSuperview];
}

- (void)dealloc {
  if (_buttonTrackingArea) {
    [self removeTrackingArea:_buttonTrackingArea];
    _buttonTrackingArea = nil;
  }
}

- (void)updateTrackingAreas {
  [super updateTrackingAreas];
  if (_buttonTrackingArea) [self removeTrackingArea:_buttonTrackingArea];
  if (!self.superview) {
    _buttonTrackingArea = nil;
    return;
  }
  _buttonTrackingArea = [[NSTrackingArea alloc]
    initWithRect:self.bounds
         options:(NSTrackingMouseEnteredAndExited | NSTrackingActiveInActiveApp | NSTrackingInVisibleRect)
           owner:self
        userInfo:nil];
  [self addTrackingArea:_buttonTrackingArea];
}

- (void)setIsHovered:(BOOL)isHovered {
  _isHovered = isHovered;
  NSColor* backgroundColor = nil;
  NSColor* iconColor = [NSColor colorWithCalibratedWhite:0.40 alpha:1.0];
  if (isHovered) {
    backgroundColor = [NSColor colorWithWhite:0.0 alpha:0.08];
  }
  self.layer.backgroundColor = backgroundColor.CGColor;
  if (self.imageView && !self.circleView) {
    self.imageView.contentTintColor = iconColor;
  }
}

- (void)mouseEntered:(NSEvent*)event {
  self.isHovered = YES;
}

- (void)mouseExited:(NSEvent*)event {
  self.isHovered = NO;
}

@end

#pragma mark - Hover-tracking footer view

@interface FooterRowView : NSView {
  NSTrackingArea* _footerTrackingArea;
}
@property(nonatomic, assign) BOOL isHovered;
@property(nonatomic, weak) id target;
@property(nonatomic, assign) SEL action;
@end

@implementation FooterRowView

- (void)removeFromSuperview {
  if (_footerTrackingArea) { [self removeTrackingArea:_footerTrackingArea]; _footerTrackingArea = nil; }
  [super removeFromSuperview];
}

- (void)dealloc {
  if (_footerTrackingArea) { [self removeTrackingArea:_footerTrackingArea]; _footerTrackingArea = nil; }
}

- (void)updateTrackingAreas {
  [super updateTrackingAreas];
  if (_footerTrackingArea) [self removeTrackingArea:_footerTrackingArea];
  if (!self.superview) { _footerTrackingArea = nil; return; }
  _footerTrackingArea = [[NSTrackingArea alloc]
    initWithRect:self.bounds
         options:(NSTrackingMouseEnteredAndExited | NSTrackingActiveInActiveApp | NSTrackingInVisibleRect)
           owner:self
        userInfo:nil];
  [self addTrackingArea:_footerTrackingArea];
}

- (void)resetCursorRects {
  [self addCursorRect:self.bounds cursor:[NSCursor pointingHandCursor]];
}

- (void)mouseEntered:(NSEvent*)event {
  self.isHovered = YES;
  [self setNeedsDisplay:YES];
}

- (void)mouseExited:(NSEvent*)event {
  self.isHovered = NO;
  [self setNeedsDisplay:YES];
}

- (void)mouseUp:(NSEvent*)event {
  if (self.target && self.action) {
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Warc-performSelector-leaks"
    [self.target performSelector:self.action withObject:self];
#pragma clang diagnostic pop
  }
}

- (void)drawRect:(NSRect)dirtyRect {
  if (self.isHovered) {
    NSColor* hoverColor;
    if (@available(macOS 10.14, *)) {
      BOOL isDark = self.effectiveAppearance.name == NSAppearanceNameDarkAqua ||
                    [self.effectiveAppearance.name containsString:@"Dark"];
      hoverColor = isDark
        ? [NSColor colorWithWhite:1.0 alpha:0.10]
        : [NSColor colorWithWhite:0.0 alpha:0.06];
    } else {
      hoverColor = [NSColor colorWithWhite:0.0 alpha:0.06];
    }
    [hoverColor setFill];
    [[NSBezierPath bezierPathWithRoundedRect:self.bounds xRadius:10.0 yRadius:10.0] fill];
  }
}

@end

#pragma mark - DownloadsPopoverController

@interface DownloadsPopoverController : NSObject <NSPopoverDelegate>

@property(nonatomic, strong) NSPopover* popover;
@property(nonatomic, strong) NSPanel* previewWindow;
@property(nonatomic, strong) DownloadsFlippedView* previewRootView;
@property(nonatomic, strong) NSDictionary* snapshot;
@property(nonatomic, strong) DownloadsFlippedView* contentContainer;
@property(nonatomic, copy) NSArray<NSString*>* orderedDownloadIds;
@property(nonatomic, copy) NSArray<NSString*>* orderedDownloadStatuses;
@property(nonatomic, assign) BOOL previewShowsHoverActions;
@property(nonatomic, assign) BOOL previewShowsActiveControls;
@property(nonatomic, assign) BOOL previewUsesDarkAppearance;
@property(nonatomic, assign) BOOL previewOnly;

+ (instancetype)sharedController;
+ (instancetype)previewController;
- (void)emitAction:(NSDictionary*)action;
- (BOOL)showWithSnapshotJson:(NSString*)snapshotJson anchorX:(CGFloat)anchorX anchorY:(CGFloat)anchorY targetWindow:(NSWindow*)targetWindow;
- (BOOL)updateWithSnapshotJson:(NSString*)snapshotJson;
- (BOOL)closePopover:(BOOL)immediate;
- (BOOL)isVisible;
- (BOOL)showPreviewWindowWithSnapshotJson:(NSString*)snapshotJson;
- (BOOL)closePreviewWindow;
- (BOOL)isPreviewWindowVisible;
- (void)renderPreviewWindow;
- (NSView*)makePreviewControlsWithFrame:(NSRect)frame;
- (void)applyPreviewToggles;
- (void)togglePreviewHoverActions:(NSButton*)sender;
- (void)togglePreviewActiveControls:(NSButton*)sender;
- (void)togglePreviewAppearance:(NSButton*)sender;

@end

@implementation DownloadsPopoverController

+ (instancetype)sharedController {
  static DownloadsPopoverController* instance = nil;
  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{ instance = [[DownloadsPopoverController alloc] init]; });
  return instance;
}

- (instancetype)init {
  self = [super init];
  return self;
}

+ (instancetype)previewController {
  // Share the renderer, not the live snapshot, views, or action routing.
  static DownloadsPopoverController* instance = nil;
  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{
    instance = [[DownloadsPopoverController alloc] init];
    instance.previewOnly = YES;
  });
  return instance;
}

- (void)emitAction:(NSDictionary*)action {
  if (!self.previewOnly) EmitAction(action);
}

- (void)createFreshPopover {
  if (self.popover) {
    self.popover.delegate = nil;
    if (self.popover.isShown) {
      [self.popover close];
    }
    self.popover = nil;
  }
  self.popover = [[NSPopover alloc] init];
  self.popover.behavior = NSPopoverBehaviorTransient;
  self.popover.animates = YES;
  self.popover.delegate = self;
}

- (void)popoverDidClose:(NSNotification*)notification {
  [self emitAction:@{@"type" : @"popover-closed"}];
}

#pragma mark - Show / Update / Close

- (BOOL)showWithSnapshotJson:(NSString*)snapshotJson anchorX:(CGFloat)anchorX anchorY:(CGFloat)anchorY targetWindow:(NSWindow*)targetWindow {
  NSDictionary* snapshot = ParseJson(snapshotJson);
  if (!snapshot) return NO;

  self.snapshot = snapshot;

  if (!targetWindow) return NO;

  [self createFreshPopover];
  self.popover.appearance = targetWindow.effectiveAppearance;

  NSViewController* vc = [[NSViewController alloc] init];
  NSView* rootView = [[NSView alloc] initWithFrame:NSMakeRect(0, 0, 268, 10)];

  self.contentContainer = [[DownloadsFlippedView alloc] initWithFrame:NSMakeRect(0, 0, 268, 10)];
  [rootView addSubview:self.contentContainer];

  vc.view = rootView;
  self.popover.contentViewController = vc;

  [self rebuildContent];

  CGFloat contentHeight = self.contentContainer.frame.size.height;
  CGFloat contentWidth = self.contentContainer.frame.size.width;
  rootView.frame = NSMakeRect(0, 0, contentWidth, contentHeight);
  self.popover.contentSize = NSMakeSize(contentWidth, contentHeight);

  NSView* contentView = targetWindow.contentView;
  if (!contentView) return NO;

  CGFloat screenHeight = NSScreen.screens.firstObject.frame.size.height;
  NSPoint screenPoint = NSMakePoint(anchorX, screenHeight - anchorY);

  NSRect windowRect = [targetWindow convertRectFromScreen:NSMakeRect(screenPoint.x, screenPoint.y, 1, 1)];
  NSPoint windowPoint = windowRect.origin;
  NSPoint contentPoint = [contentView convertPoint:windowPoint fromView:nil];

  NSRect anchorRect = NSMakeRect(contentPoint.x - 1, contentPoint.y - 1, 2, 2);
  [self.popover showRelativeToRect:anchorRect ofView:contentView preferredEdge:NSRectEdgeMinY];

  return self.popover.isShown;
}

- (BOOL)updateWithSnapshotJson:(NSString*)snapshotJson {
  if (!snapshotJson) return NO;

  NSDictionary* snapshot = ParseJson(snapshotJson);
  if (!snapshot) return NO;

  self.snapshot = snapshot;

  if (self.popover.isShown) {
    if ([self structureChangedForSnapshot:snapshot]) {
      [self rebuildContent];
      CGFloat contentHeight = self.contentContainer.frame.size.height;
      CGFloat contentWidth = self.contentContainer.frame.size.width;
      self.popover.contentSize = NSMakeSize(contentWidth, contentHeight);
    } else {
      [self updateContentInPlace];
    }
  }

  return YES;
}

- (BOOL)closePopover:(BOOL)immediate {
  if (!self.popover || !self.popover.isShown) return NO;
  // Owner invalidation is cleanup, not interaction motion: no old profile UI
  // may remain onscreen during AppKit's fixed-duration closing animation.
  if (immediate) self.popover.animates = NO;
  [self.popover close];
  return YES;
}

- (BOOL)isVisible {
  return self.popover.isShown;
}

- (BOOL)showPreviewWindowWithSnapshotJson:(NSString*)snapshotJson {
  NSDictionary* snapshot = ParseJson(snapshotJson);
  if (!snapshot) return NO;

  self.snapshot = snapshot;

  if (!self.previewWindow || !self.previewWindow.isVisible) {
    NSRect visibleFrame = NSScreen.mainScreen.visibleFrame;
    NSRect frame = NSMakeRect(
      NSMaxX(visibleFrame) - 296,
      NSMaxY(visibleFrame) - 360,
      268,
      304);

    self.previewWindow = [[NSPanel alloc]
      initWithContentRect:frame
                styleMask:(NSWindowStyleMaskTitled | NSWindowStyleMaskClosable | NSWindowStyleMaskUtilityWindow)
                  backing:NSBackingStoreBuffered
                    defer:NO];
    self.previewWindow.title = @"Downloads Popover Preview";
    self.previewWindow.floatingPanel = YES;
    self.previewWindow.hidesOnDeactivate = NO;
    self.previewWindow.level = NSFloatingWindowLevel;
    self.previewWindow.collectionBehavior = NSWindowCollectionBehaviorCanJoinAllSpaces |
      NSWindowCollectionBehaviorFullScreenAuxiliary;
  }

  [self renderPreviewWindow];
  [self.previewWindow orderFrontRegardless];
  return YES;
}

- (BOOL)closePreviewWindow {
  if (!self.previewWindow || !self.previewWindow.isVisible) return NO;
  [self.previewWindow close];
  return YES;
}

- (BOOL)isPreviewWindowVisible {
  return self.previewWindow && self.previewWindow.isVisible;
}

- (void)renderPreviewWindow {
  if (!self.previewWindow || !self.snapshot) return;

  CGFloat controlsHeight = 34;
  CGFloat panelWidth = 268;

  self.contentContainer = [[DownloadsFlippedView alloc] initWithFrame:NSMakeRect(0, controlsHeight, panelWidth, 10)];
  [self rebuildContent];
  [self applyPreviewToggles];

  CGFloat contentHeight = self.contentContainer.frame.size.height;
  CGFloat totalHeight = controlsHeight + contentHeight;

  DownloadsFlippedView* rootView = [[DownloadsFlippedView alloc] initWithFrame:NSMakeRect(0, 0, panelWidth, totalHeight)];
  rootView.wantsLayer = YES;
  rootView.layer.cornerRadius = 10;
  rootView.layer.masksToBounds = YES;

  NSVisualEffectView* backgroundView = [[NSVisualEffectView alloc] initWithFrame:rootView.bounds];
  backgroundView.material = NSVisualEffectMaterialPopover;
  backgroundView.blendingMode = NSVisualEffectBlendingModeBehindWindow;
  backgroundView.state = NSVisualEffectStateActive;
  backgroundView.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
  [rootView addSubview:backgroundView];

  [rootView addSubview:[self makePreviewControlsWithFrame:NSMakeRect(8, 5, panelWidth - 16, controlsHeight - 8)]];
  [rootView addSubview:self.contentContainer];

  self.previewRootView = rootView;
  self.previewWindow.contentView = rootView;
  self.previewWindow.opaque = NO;
  self.previewWindow.backgroundColor = [NSColor clearColor];
  self.previewWindow.appearance = self.previewUsesDarkAppearance
    ? [NSAppearance appearanceNamed:NSAppearanceNameDarkAqua]
    : nil;
  [self.previewWindow setContentSize:NSMakeSize(panelWidth, totalHeight)];
}

- (NSView*)makePreviewControlsWithFrame:(NSRect)frame {
  NSView* controls = [[NSView alloc] initWithFrame:frame];

  NSButton* hoverToggle = [NSButton checkboxWithTitle:@"Hover" target:self action:@selector(togglePreviewHoverActions:)];
  hoverToggle.state = self.previewShowsHoverActions ? NSControlStateValueOn : NSControlStateValueOff;
  hoverToggle.font = [NSFont systemFontOfSize:11];
  hoverToggle.frame = NSMakeRect(0, 0, 72, 22);
  [controls addSubview:hoverToggle];

  NSButton* activeToggle = [NSButton checkboxWithTitle:@"Controls" target:self action:@selector(togglePreviewActiveControls:)];
  activeToggle.state = self.previewShowsActiveControls ? NSControlStateValueOn : NSControlStateValueOff;
  activeToggle.font = [NSFont systemFontOfSize:11];
  activeToggle.frame = NSMakeRect(78, 0, 92, 22);
  [controls addSubview:activeToggle];

  NSButton* darkToggle = [NSButton checkboxWithTitle:@"Dark" target:self action:@selector(togglePreviewAppearance:)];
  darkToggle.state = self.previewUsesDarkAppearance ? NSControlStateValueOn : NSControlStateValueOff;
  darkToggle.font = [NSFont systemFontOfSize:11];
  darkToggle.frame = NSMakeRect(174, 0, 72, 22);
  [controls addSubview:darkToggle];

  return controls;
}

- (void)applyPreviewToggles {
  for (NSView* sub in self.contentContainer.subviews) {
    if (![sub isKindOfClass:[DownloadRowView class]]) continue;
    DownloadRowView* row = (DownloadRowView*)sub;

    if (self.previewShowsHoverActions) {
      row.isHovered = YES;
      [row setNeedsDisplay:YES];
      if (row.isOpenable && row.showInFinderButton) {
        row.showInFinderButton.hidden = NO;
      }
      for (NSView* rowSubview in row.subviews) {
        if ([rowSubview isKindOfClass:[DownloadsHoverIconButtonView class]]) {
          ((DownloadsHoverIconButtonView*)rowSubview).isHovered = YES;
        }
      }
    }

    if (self.previewShowsActiveControls && row.isActiveDownload && row.pauseResumeButton) {
      row.pauseResumeButton.hidden = NO;
    }
  }
}

- (void)togglePreviewHoverActions:(NSButton*)sender {
  self.previewShowsHoverActions = sender.state == NSControlStateValueOn;
  [self renderPreviewWindow];
}

- (void)togglePreviewActiveControls:(NSButton*)sender {
  self.previewShowsActiveControls = sender.state == NSControlStateValueOn;
  [self renderPreviewWindow];
}

- (void)togglePreviewAppearance:(NSButton*)sender {
  self.previewUsesDarkAppearance = sender.state == NSControlStateValueOn;
  [self renderPreviewWindow];
}

#pragma mark - Content Rendering

- (void)rebuildContent {
  for (NSView* sub in self.contentContainer.subviews.copy) {
    [sub removeFromSuperview];
  }

  NSArray* downloads = [self.snapshot[@"downloads"] isKindOfClass:[NSArray class]]
    ? self.snapshot[@"downloads"] : @[];

  CGFloat y = 0;
  CGFloat panelWidth = 268.0;
  CGFloat rowInsetX = 6.0;

  // Header
  {
    CGFloat headerHeight = 44;
    NSView* header = [[NSView alloc] initWithFrame:NSMakeRect(0, y, panelWidth, headerHeight)];

    CGFloat labelY = 12;
    NSTextField* label = [NSTextField labelWithString:@"RECENT DOWNLOADS"];
    label.font = [NSFont systemFontOfSize:11.5 weight:NSFontWeightMedium];
    label.textColor = [NSColor secondaryLabelColor];
    label.frame = NSMakeRect(14, labelY, 180, 16);
    [header addSubview:label];

    DownloadsClearButton* clearBtn = [[DownloadsClearButton alloc] init];
    clearBtn.title = @"Clear";
    clearBtn.bezelStyle = NSBezelStyleRecessed;
    clearBtn.bordered = NO;
    clearBtn.font = [NSFont systemFontOfSize:13];
    clearBtn.target = self;
    clearBtn.action = @selector(clearDownloads:);
    clearBtn.wantsLayer = YES;
    clearBtn.layer.cornerRadius = 5;
    clearBtn.isHovered = NO;
    [clearBtn sizeToFit];
    CGFloat btnPadX = 5;
    CGFloat btnPadY = 6;
    CGFloat btnWidth = clearBtn.frame.size.width + btnPadX * 2;
    CGFloat btnHeight = clearBtn.frame.size.height + btnPadY;
    clearBtn.frame = NSMakeRect(panelWidth - btnWidth - 10, labelY + (16 - btnHeight) / 2 + 2, btnWidth, btnHeight);
    [header addSubview:clearBtn];

    [self.contentContainer addSubview:header];
    y += headerHeight;
  }

  // Download rows
  for (NSDictionary* download in downloads) {
    NSString* downloadId = NativeString(download[@"id"], @"");
    NSString* filename = NativeString(download[@"filename"], @"Unknown file");
    NSString* filePath = NativeString(download[@"filePath"], @"");
    NSString* secondaryText = NativeString(download[@"secondaryText"], @"");
    NSString* status = NativeString(download[@"status"], @"completed");
    NSString* fileIconDataUrl = NativeString(download[@"fileIconDataUrl"], @"");
    BOOL canPause = NativeBool(download[@"canPause"], [status isEqualToString:@"progressing"]);
    BOOL canResume = NativeBool(download[@"canResume"], [status isEqualToString:@"paused"]);
    BOOL canCancel = NativeBool(download[@"canCancel"], [status isEqualToString:@"progressing"] || [status isEqualToString:@"paused"]);
    BOOL canShowInFolder = NativeBool(download[@"canShowInFolder"], [status isEqualToString:@"completed"]);
    BOOL isActive = [status isEqualToString:@"progressing"] || [status isEqualToString:@"paused"];
    BOOL isPaused = canResume;
    BOOL canOpen = NativeBool(download[@"canOpen"], [status isEqualToString:@"completed"]);
    BOOL showsTransferControls = canPause || canResume || canCancel;

    CGFloat rowHeight = 40;
    CGFloat rowWidth = panelWidth - rowInsetX * 2;
    DownloadRowView* row = [[DownloadRowView alloc] initWithFrame:NSMakeRect(rowInsetX, y, rowWidth, rowHeight)];
    row.downloadId = downloadId;
    row.previewOnly = self.previewOnly;
    row.filePath = canOpen ? filePath : @"";
    row.isOpenable = canOpen;
    row.isActiveDownload = isActive;
    row.isPausedDownload = isPaused;

    CGFloat iconSize = 20;
    CGFloat iconX = 10;
    CGFloat iconY = (rowHeight - iconSize) / 2;

    BOOL isFailed = [status isEqualToString:@"cancelled"] || [status isEqualToString:@"interrupted"] || [status isEqualToString:@"failed"];

    if (isActive) {
      double progress = [download[@"progress"] doubleValue];
      DownloadProgressRingView* ring = [[DownloadProgressRingView alloc] initWithFrame:NSMakeRect(iconX, iconY, iconSize, iconSize)];
      ring.progress = progress;
      [row addSubview:ring];
      row.progressIndicator = nil;
    } else if (isFailed) {
      if (@available(macOS 11.0, *)) {
        NSImage* arrowImg = [NSImage imageWithSystemSymbolName:@"arrow.down" accessibilityDescription:@"Download"];
        if (arrowImg) {
          NSImageSymbolConfiguration* config = [NSImageSymbolConfiguration configurationWithPointSize:iconSize * 0.7 weight:NSFontWeightMedium];
          NSImageView* arrowView = [[NSImageView alloc] initWithFrame:NSMakeRect(iconX, iconY, iconSize, iconSize)];
          arrowView.image = [arrowImg imageWithSymbolConfiguration:config];
          arrowView.imageAlignment = NSImageAlignCenter;
          arrowView.contentTintColor = [NSColor secondaryLabelColor];
          [row addSubview:arrowView];
        }
      }
    } else if (fileIconDataUrl.length > 0) {
      NSImage* icon = [self imageFromDataUrl:fileIconDataUrl];
      if (icon) {
        NSImageView* iconView = [[NSImageView alloc] initWithFrame:NSMakeRect(iconX, iconY, iconSize, iconSize)];
        iconView.image = icon;
        iconView.imageScaling = NSImageScaleProportionallyUpOrDown;
        [row addSubview:iconView];
        row.fileIconView = iconView;
      } else {
        [self addFallbackIconToRow:row atX:iconX y:iconY size:iconSize];
      }
    } else {
      [self addFallbackIconToRow:row atX:iconX y:iconY size:iconSize];
    }

    CGFloat textX = iconX + iconSize + 8;
    CGFloat textWidth = rowWidth - textX - 52;
    CGFloat nameH = 16;
    CGFloat subH = 13;
    CGFloat gap = 1;
    CGFloat textBlockHeight = nameH + gap + subH;
    CGFloat textBaseY = (rowHeight - textBlockHeight) / 2;

    NSTextField* nameLabel = [NSTextField labelWithString:[self formatFilename:filename]];
    nameLabel.font = [NSFont systemFontOfSize:13 weight:NSFontWeightRegular];
    nameLabel.textColor = [NSColor labelColor];
    nameLabel.lineBreakMode = NSLineBreakByTruncatingMiddle;
    nameLabel.frame = NSMakeRect(textX, textBaseY + subH + gap, textWidth, nameH);
    [row addSubview:nameLabel];
    row.nameField = nameLabel;

    NSTextField* extField = [NSTextField labelWithString:secondaryText];
    extField.font = [NSFont systemFontOfSize:10];
    extField.textColor = [NSColor secondaryLabelColor];
    extField.lineBreakMode = NSLineBreakByTruncatingTail;
    extField.frame = NSMakeRect(textX, textBaseY, textWidth, subH);
    [row addSubview:extField];
    row.secondaryTextField = extField;

    CGFloat actionColumnWidth = 20;
    CGFloat actionColumnHeight = 26;
    CGFloat actionGap = 2;
    CGFloat actionColumnY = (rowHeight - actionColumnHeight) / 2 - 2;
    CGFloat actionRightX = rowWidth - actionColumnWidth - 9;

    if (showsTransferControls) {
      NSView* pauseResumeBtn = [self makeSmallIconButton:canResume ? @"play.fill" : @"pause.fill"
                                                  action:@selector(pauseResumeDownload:)];
      objc_setAssociatedObject(pauseResumeBtn, kDownloadIdKey, downloadId, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
      pauseResumeBtn.frame = NSMakeRect(
        actionRightX - actionColumnWidth - actionGap,
        actionColumnY,
        actionColumnWidth,
        actionColumnHeight);
      pauseResumeBtn.hidden = !canResume;
      [row addSubview:pauseResumeBtn];
      row.pauseResumeButton = pauseResumeBtn;

      if (canCancel) {
        NSView* cancelBtn = [self makeSmallIconButton:@"xmark" action:@selector(cancelDownload:)];
        objc_setAssociatedObject(cancelBtn, kDownloadIdKey, downloadId, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
        cancelBtn.frame = NSMakeRect(actionRightX, actionColumnY, actionColumnWidth, actionColumnHeight);
        [row addSubview:cancelBtn];
        row.cancelButton = cancelBtn;
      }
    } else if (canOpen || canShowInFolder) {
      NSView* finderBtn = [self makeFinderIconButton];
      objc_setAssociatedObject(finderBtn, kDownloadIdKey, downloadId, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
      finderBtn.frame = NSMakeRect(
        rowWidth - finderBtn.frame.size.width - 9,
        (rowHeight - finderBtn.frame.size.height) / 2 - 2,
        finderBtn.frame.size.width,
        finderBtn.frame.size.height);
      finderBtn.hidden = YES;
      [row addSubview:finderBtn];
      row.showInFinderButton = finderBtn;
    }

    [self.contentContainer addSubview:row];
    y += rowHeight;
  }

  // Separator
  {
    NSBox* sep = [[NSBox alloc] initWithFrame:NSMakeRect(14, y + 3, panelWidth - 28, 1)];
    sep.boxType = NSBoxSeparator;
    [self.contentContainer addSubview:sep];
    y += 7;
  }

  // Footer: "View all downloads" with arrow and hover
  {
    CGFloat footerHeight = 30;
    CGFloat footerWidth = panelWidth - rowInsetX * 2;
    FooterRowView* footer = [[FooterRowView alloc] initWithFrame:NSMakeRect(rowInsetX, y, footerWidth, footerHeight)];
    footer.target = self;
    footer.action = @selector(viewAllDownloads:);

    NSTextField* footerLabel = [NSTextField labelWithString:@"View all downloads"];
    footerLabel.font = [NSFont systemFontOfSize:12 weight:NSFontWeightMedium];
    footerLabel.textColor = [NSColor labelColor];
    footerLabel.frame = NSMakeRect(6, (footerHeight - 16) / 2, 170, 16);
    [footer addSubview:footerLabel];

    if (@available(macOS 11.0, *)) {
      NSImage* arrowImg = [NSImage imageWithSystemSymbolName:@"arrow.up.right" accessibilityDescription:nil];
      if (arrowImg) {
        NSImageSymbolConfiguration* config = [NSImageSymbolConfiguration configurationWithPointSize:13 weight:NSFontWeightMedium];
        CGFloat arrowSize = 18;
        CGFloat arrowX = footerWidth - 14 - 8 + (14 - arrowSize) / 2;
        NSImageView* arrowView = [[NSImageView alloc] initWithFrame:NSMakeRect(arrowX, (footerHeight - arrowSize) / 2, arrowSize, arrowSize)];
        arrowView.image = [arrowImg imageWithSymbolConfiguration:config];
        arrowView.contentTintColor = [NSColor secondaryLabelColor];
        [footer addSubview:arrowView];
      }
    }

    [self.contentContainer addSubview:footer];
    y += footerHeight + 4;
  }

  [self.contentContainer setFrameSize:NSMakeSize(panelWidth, y)];

  NSMutableArray<NSString*>* ids = [NSMutableArray arrayWithCapacity:downloads.count];
  NSMutableArray<NSString*>* statuses = [NSMutableArray arrayWithCapacity:downloads.count];
  for (NSDictionary* dl in downloads) {
    [ids addObject:NativeString(dl[@"id"], @"")];
    [statuses addObject:NativeString(dl[@"status"], @"completed")];
  }
  self.orderedDownloadIds = ids;
  self.orderedDownloadStatuses = statuses;
}

#pragma mark - In-place Updates

- (DownloadRowView*)rowForDownloadId:(NSString*)downloadId {
  for (NSView* sub in self.contentContainer.subviews) {
    if ([sub isKindOfClass:[DownloadRowView class]]) {
      DownloadRowView* row = (DownloadRowView*)sub;
      if ([row.downloadId isEqualToString:downloadId]) return row;
    }
  }
  return nil;
}

- (BOOL)structureChangedForSnapshot:(NSDictionary*)snapshot {
  NSArray* downloads = [snapshot[@"downloads"] isKindOfClass:[NSArray class]]
    ? snapshot[@"downloads"] : @[];
  if ((NSUInteger)downloads.count != self.orderedDownloadIds.count) return YES;
  for (NSUInteger i = 0; i < downloads.count; i++) {
    NSString* newId = NativeString(downloads[i][@"id"], @"");
    if (![newId isEqualToString:self.orderedDownloadIds[i]]) return YES;
    NSString* newStatus = NativeString(downloads[i][@"status"], @"completed");
    if (i >= self.orderedDownloadStatuses.count ||
        ![newStatus isEqualToString:self.orderedDownloadStatuses[i]]) {
      return YES;
    }
  }
  return NO;
}

- (void)updateContentInPlace {
  NSArray* downloads = [self.snapshot[@"downloads"] isKindOfClass:[NSArray class]]
    ? self.snapshot[@"downloads"] : @[];

  for (NSDictionary* dl in downloads) {
    NSString* dlId = NativeString(dl[@"id"], @"");
    DownloadRowView* row = [self rowForDownloadId:dlId];
    if (!row) continue;

    NSString* secondaryText = NativeString(dl[@"secondaryText"], @"");
    if (row.secondaryTextField) {
      row.secondaryTextField.stringValue = secondaryText;
    }

    double progress = [dl[@"progress"] doubleValue];
    for (NSView* sub in row.subviews) {
      if ([sub isKindOfClass:[DownloadProgressRingView class]]) {
        DownloadProgressRingView* ring = (DownloadProgressRingView*)sub;
        ring.progress = progress;
        [ring setNeedsDisplay:YES];
        break;
      }
    }

    NSString* status = NativeString(dl[@"status"], @"");
    BOOL isActive = [status isEqualToString:@"progressing"] || [status isEqualToString:@"paused"];
    BOOL canOpen = NativeBool(dl[@"canOpen"], [status isEqualToString:@"completed"]);
    row.isActiveDownload = isActive;
    row.isOpenable = canOpen;
    row.filePath = canOpen ? NativeString(dl[@"filePath"], @"") : @"";
  }
}

#pragma mark - Helpers

- (NSImage*)imageFromDataUrl:(NSString*)dataUrl {
  if (![dataUrl hasPrefix:@"data:"]) return nil;

  NSRange commaRange = [dataUrl rangeOfString:@","];
  if (commaRange.location == NSNotFound) return nil;

  NSString* base64String = [dataUrl substringFromIndex:commaRange.location + 1];
  NSData* imageData = [[NSData alloc] initWithBase64EncodedString:base64String options:NSDataBase64DecodingIgnoreUnknownCharacters];
  if (!imageData) return nil;

  return [[NSImage alloc] initWithData:imageData];
}

- (void)addFallbackIconToRow:(DownloadRowView*)row atX:(CGFloat)x y:(CGFloat)y size:(CGFloat)size {
  if (@available(macOS 11.0, *)) {
    NSImage* icon = [NSImage imageWithSystemSymbolName:@"doc" accessibilityDescription:@"File"];
    if (icon) {
      NSImageView* iconView = [[NSImageView alloc] initWithFrame:NSMakeRect(x, y, size, size)];
      iconView.image = icon;
      iconView.contentTintColor = [NSColor secondaryLabelColor];
      [row addSubview:iconView];
      row.fileIconView = iconView;
    }
  }
}

- (NSString*)formatFilename:(NSString*)filename {
  // Middle ellipsis truncation for long filenames.
  if (filename.length <= 22) return filename;

  NSString* extension = @"";
  NSString* basename = filename;
  NSRange lastDot = [filename rangeOfString:@"." options:NSBackwardsSearch];
  if (lastDot.location != NSNotFound && lastDot.location > 0 && lastDot.location < filename.length - 1) {
    extension = [filename substringFromIndex:lastDot.location];
    basename = [filename substringToIndex:lastDot.location];
  }

  NSUInteger bl = basename.length;
  if (bl < 10) return filename;

  NSUInteger tailBaseLen = MIN(32, MAX(8, (NSUInteger)round(bl * 0.38)));
  NSUInteger headLen = bl - tailBaseLen;

  if (headLen < 8 || tailBaseLen >= bl) return filename;

  NSString* head = [basename substringToIndex:headLen];
  NSString* tail = [[basename substringFromIndex:bl - tailBaseLen] stringByAppendingString:extension];
  return [NSString stringWithFormat:@"%@\u2026%@", head, tail];
}

- (NSView*)makeSmallIconButton:(NSString*)symbolName action:(SEL)action {
  CGFloat btnSize = 14;
  CGFloat columnWidth = 20;
  CGFloat columnHeight = 26;
  DownloadsHoverIconButtonView* container =
    [[DownloadsHoverIconButtonView alloc] initWithFrame:NSMakeRect(0, 0, columnWidth, columnHeight)];
  container.wantsLayer = YES;
  container.layer.cornerRadius = 6;
  container.layer.masksToBounds = YES;

  NSView* circle = [[NSView alloc] initWithFrame:NSMakeRect(
    (columnWidth - btnSize) / 2,
    (columnHeight - btnSize) / 2,
    btnSize,
    btnSize)];
  circle.wantsLayer = YES;
  circle.layer.cornerRadius = btnSize / 2;
  circle.layer.backgroundColor = [NSColor secondaryLabelColor].CGColor;
  container.circleView = circle;
  [container addSubview:circle];

  if (@available(macOS 11.0, *)) {
    NSImage* image = [NSImage imageWithSystemSymbolName:symbolName accessibilityDescription:nil];
    if (image) {
      NSImageSymbolConfiguration* config = [NSImageSymbolConfiguration configurationWithPointSize:8 weight:NSFontWeightBold];
      NSImageView* iv = [[NSImageView alloc] initWithFrame:NSMakeRect(0, 0, btnSize, btnSize)];
      iv.image = [image imageWithSymbolConfiguration:config];
      iv.imageAlignment = NSImageAlignCenter;
      iv.contentTintColor = DownloadActionGlyphColor();
      BOOL isPlay = [symbolName containsString:@"play"];
      if (isPlay) {
        iv.frame = NSMakeRect(0.5, 0.5, btnSize, btnSize);
      }
      iv.tag = 100;
      container.imageView = iv;
      [circle addSubview:iv];
    }
  }

  NSButton* hitBtn = [[NSButton alloc] initWithFrame:container.bounds];
  hitBtn.transparent = YES;
  hitBtn.target = self;
  hitBtn.action = action;
  [container addSubview:hitBtn];

  return container;
}

- (NSView*)makeFinderIconButton {
  CGFloat btnWidth = 20;
  CGFloat btnHeight = 26;
  CGFloat circleSize = 14;
  DownloadsHoverIconButtonView* container =
    [[DownloadsHoverIconButtonView alloc] initWithFrame:NSMakeRect(0, 0, btnWidth, btnHeight)];
  container.wantsLayer = YES;
  container.layer.cornerRadius = 6;
  container.layer.masksToBounds = YES;

  NSView* circle = [[NSView alloc] initWithFrame:NSMakeRect(
    (btnWidth - circleSize) / 2,
    (btnHeight - circleSize) / 2,
    circleSize,
    circleSize)];
  circle.wantsLayer = YES;
  circle.layer.cornerRadius = circleSize / 2;
  circle.layer.backgroundColor = [NSColor secondaryLabelColor].CGColor;
  container.circleView = circle;
  [container addSubview:circle];

  if (@available(macOS 11.0, *)) {
    NSImage* image = [NSImage imageWithSystemSymbolName:@"magnifyingglass" accessibilityDescription:@"Show in Finder"];
    if (image) {
      NSImageSymbolConfiguration* config =
        [NSImageSymbolConfiguration configurationWithPointSize:8 weight:NSFontWeightBold];
      NSImageView* iv = [[NSImageView alloc] initWithFrame:NSMakeRect(0, 0, circleSize, circleSize)];
      iv.image = [image imageWithSymbolConfiguration:config];
      iv.imageAlignment = NSImageAlignCenter;
      iv.contentTintColor = DownloadActionGlyphColor();
      container.imageView = iv;
      [circle addSubview:iv];
    }
  }

  NSButton* hitBtn = [[NSButton alloc] initWithFrame:container.bounds];
  hitBtn.transparent = YES;
  hitBtn.target = self;
  hitBtn.action = @selector(showInFinder:);
  [container addSubview:hitBtn];
  container.isHovered = NO;

  return container;
}

#pragma mark - Actions

- (void)clearDownloads:(id)sender {
  [self emitAction:@{@"type" : @"clear"}];
}

- (void)viewAllDownloads:(id)sender {
  [self emitAction:@{@"type" : @"view-all"}];
  [self.popover performClose:nil];
}

- (void)showInFinder:(NSButton*)sender {
  NSString* downloadId = objc_getAssociatedObject(sender.superview, kDownloadIdKey);
  if (downloadId) {
    [self emitAction:@{@"type" : @"show-in-folder", @"id" : downloadId}];
  }
}

- (void)pauseResumeDownload:(NSButton*)sender {
  NSView* container = sender.superview;
  NSString* downloadId = objc_getAssociatedObject(container, kDownloadIdKey);
  if (!downloadId) return;

  NSArray* downloads = [self.snapshot[@"downloads"] isKindOfClass:[NSArray class]]
    ? self.snapshot[@"downloads"] : @[];
  for (NSDictionary* dl in downloads) {
    if ([NativeString(dl[@"id"], @"") isEqualToString:downloadId]) {
      BOOL shouldResume = NativeBool(dl[@"canResume"], [NativeString(dl[@"status"], @"") isEqualToString:@"paused"]);
      [self emitAction:@{@"type" : shouldResume ? @"resume" : @"pause", @"id" : downloadId}];

      if (@available(macOS 11.0, *)) {
        NSString* newSymbol = shouldResume ? @"pause.fill" : @"play.fill";
        BOOL isPlay = !shouldResume;
        NSImage* img = [NSImage imageWithSystemSymbolName:newSymbol accessibilityDescription:nil];
        if (img) {
          NSImageSymbolConfiguration* config = [NSImageSymbolConfiguration configurationWithPointSize:8 weight:NSFontWeightBold];
          NSImageView* iv = nil;
          if ([container isKindOfClass:[DownloadsHoverIconButtonView class]]) {
            iv = ((DownloadsHoverIconButtonView*)container).imageView;
          }
          if (!iv) {
            iv = [container viewWithTag:100];
          }
          if (iv) {
            iv.image = [img imageWithSymbolConfiguration:config];
            CGFloat btnSize = iv.superview.frame.size.width;
            iv.frame = isPlay ? NSMakeRect(0.5, 0.5, btnSize, btnSize) : NSMakeRect(0, 0, btnSize, btnSize);
          }
        }
      }
      return;
    }
  }
}

- (void)cancelDownload:(NSButton*)sender {
  NSView* container = sender.superview;
  NSString* downloadId = objc_getAssociatedObject(container, kDownloadIdKey);
  if (downloadId) {
    [self emitAction:@{@"type" : @"cancel", @"id" : downloadId}];

    DownloadRowView* row = (DownloadRowView*)container.superview;
    if ([row isKindOfClass:[DownloadRowView class]]) {
      row.pauseResumeButton.hidden = YES;
      container.hidden = YES;
      row.isActiveDownload = NO;
      row.isOpenable = NO;
      row.secondaryTextField.stringValue = @"Cancelled";

      for (NSView* sub in row.subviews.copy) {
        if ([sub isKindOfClass:[DownloadProgressRingView class]]) {
          NSRect iconFrame = sub.frame;
          [sub removeFromSuperview];
          if (@available(macOS 11.0, *)) {
            NSImage* arrowImg = [NSImage imageWithSystemSymbolName:@"arrow.down" accessibilityDescription:@"Download"];
            if (arrowImg) {
              CGFloat sz = iconFrame.size.width;
              NSImageSymbolConfiguration* config = [NSImageSymbolConfiguration configurationWithPointSize:sz * 0.7 weight:NSFontWeightMedium];
              NSImageView* arrowView = [[NSImageView alloc] initWithFrame:iconFrame];
              arrowView.image = [arrowImg imageWithSymbolConfiguration:config];
              arrowView.imageAlignment = NSImageAlignCenter;
              arrowView.contentTintColor = [NSColor secondaryLabelColor];
              [row addSubview:arrowView];
            }
          }
          break;
        }
      }
    }
  }
}

@end

#pragma mark - N-API Bridge

static napi_value BoolResult(napi_env env, bool value) {
  napi_value result;
  napi_get_boolean(env, value, &result);
  return result;
}

static NSString* GetStringArgument(napi_env env, napi_value value) {
  size_t length = 0;
  napi_get_value_string_utf8(env, value, nullptr, 0, &length);
  char* buffer = (char*)malloc(length + 1);
  napi_get_value_string_utf8(env, value, buffer, length + 1, &length);
  NSString* str = [NSString stringWithUTF8String:buffer];
  free(buffer);
  return str;
}

static double GetDoubleArgument(napi_env env, napi_value value) {
  double result = 0;
  napi_get_value_double(env, value, &result);
  return result;
}

static void StoreCallbackRef(napi_env env, napi_value callbacks) {
  gCallbackEnv = env;

  napi_value onActionValue;
  if (napi_get_named_property(env, callbacks, "onAction", &onActionValue) == napi_ok && ValueIsFunction(env, onActionValue)) {
    if (gOnActionRef) napi_delete_reference(env, gOnActionRef);
    napi_create_reference(env, onActionValue, 1, &gOnActionRef);
  }
}

// showDownloadsPopover(snapshotJson, anchorX, anchorY, callbacks, parentHandle?)
static napi_value ShowDownloadsPopover(napi_env env, napi_callback_info info) {
  size_t argc = 5;
  napi_value argv[5];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  if (argc < 3) return BoolResult(env, false);

  // Radius supplies its physical presentation host. Older dev-preview callers
  // may omit it; an explicitly invalid handle must never select a foreign key window.
  NSView* sourceView = nil;
  bool hasParent = false;
  if (argc > 4) {
    napi_valuetype type;
    if (napi_typeof(env, argv[4], &type) != napi_ok) return BoolResult(env, false);
    hasParent = type != napi_undefined;
    if (hasParent) {
      void* data = nullptr;
      size_t length = 0;
      if (napi_get_buffer_info(env, argv[4], &data, &length) != napi_ok || length < sizeof(NSView*)) return BoolResult(env, false);
      void* raw = nullptr;
      std::memcpy(&raw, data, sizeof(raw));
      sourceView = (__bridge NSView*)raw;
      if (!sourceView) return BoolResult(env, false);
    }
  }

  NSString* snapshotJson = GetStringArgument(env, argv[0]);
  CGFloat anchorX = (CGFloat)GetDoubleArgument(env, argv[1]);
  CGFloat anchorY = (CGFloat)GetDoubleArgument(env, argv[2]);

  if (argc > 3) {
    StoreCallbackRef(env, argv[3]);
  }

  __block BOOL opened = NO;
  if ([NSThread isMainThread]) {
    opened = [[DownloadsPopoverController sharedController] showWithSnapshotJson:snapshotJson anchorX:anchorX anchorY:anchorY targetWindow:hasParent ? sourceView.window : NSApp.keyWindow];
  } else {
    dispatch_sync(dispatch_get_main_queue(), ^{
      opened = [[DownloadsPopoverController sharedController] showWithSnapshotJson:snapshotJson anchorX:anchorX anchorY:anchorY targetWindow:hasParent ? sourceView.window : NSApp.keyWindow];
    });
  }
  return BoolResult(env, opened);
}

static napi_value UpdateDownloadsPopover(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  NSString* snapshotJson = GetStringArgument(env, argv[0]);

  __block BOOL updated = NO;
  if ([NSThread isMainThread]) {
    updated = [[DownloadsPopoverController sharedController] updateWithSnapshotJson:snapshotJson];
  } else {
    dispatch_sync(dispatch_get_main_queue(), ^{
      updated = [[DownloadsPopoverController sharedController] updateWithSnapshotJson:snapshotJson];
    });
  }
  return BoolResult(env, updated);
}

static napi_value CloseDownloadsPopover(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  bool immediate = false;
  if (argc > 0) napi_get_value_bool(env, argv[0], &immediate);
  __block BOOL closed = NO;
  if ([NSThread isMainThread]) {
    closed = [[DownloadsPopoverController sharedController] closePopover:immediate];
  } else {
    dispatch_sync(dispatch_get_main_queue(), ^{
      closed = [[DownloadsPopoverController sharedController] closePopover:immediate];
    });
  }
  return BoolResult(env, closed);
}

static napi_value IsDownloadsPopoverVisible(napi_env env, napi_callback_info info) {
  __block BOOL visible = NO;
  if ([NSThread isMainThread]) {
    visible = [[DownloadsPopoverController sharedController] isVisible];
  } else {
    dispatch_sync(dispatch_get_main_queue(), ^{
      visible = [[DownloadsPopoverController sharedController] isVisible];
    });
  }
  return BoolResult(env, visible);
}

static napi_value ShowDownloadsPreviewWindow(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  NSString* snapshotJson = GetStringArgument(env, argv[0]);

  __block BOOL opened = NO;
  if ([NSThread isMainThread]) {
    opened = [[DownloadsPopoverController previewController] showPreviewWindowWithSnapshotJson:snapshotJson];
  } else {
    dispatch_sync(dispatch_get_main_queue(), ^{
      opened = [[DownloadsPopoverController previewController] showPreviewWindowWithSnapshotJson:snapshotJson];
    });
  }
  return BoolResult(env, opened);
}

static napi_value CloseDownloadsPreviewWindow(napi_env env, napi_callback_info info) {
  __block BOOL closed = NO;
  if ([NSThread isMainThread]) {
    closed = [[DownloadsPopoverController previewController] closePreviewWindow];
  } else {
    dispatch_sync(dispatch_get_main_queue(), ^{
      closed = [[DownloadsPopoverController previewController] closePreviewWindow];
    });
  }
  return BoolResult(env, closed);
}

static napi_value IsDownloadsPreviewWindowVisible(napi_env env, napi_callback_info info) {
  __block BOOL visible = NO;
  if ([NSThread isMainThread]) {
    visible = [[DownloadsPopoverController previewController] isPreviewWindowVisible];
  } else {
    dispatch_sync(dispatch_get_main_queue(), ^{
      visible = [[DownloadsPopoverController previewController] isPreviewWindowVisible];
    });
  }
  return BoolResult(env, visible);
}

static napi_value Init(napi_env env, napi_value exports) {
  napi_property_descriptor descriptors[] = {
    { "showDownloadsPopover", nullptr, ShowDownloadsPopover, nullptr, nullptr, nullptr, napi_default, nullptr },
    { "updateDownloadsPopover", nullptr, UpdateDownloadsPopover, nullptr, nullptr, nullptr, napi_default, nullptr },
    { "closeDownloadsPopover", nullptr, CloseDownloadsPopover, nullptr, nullptr, nullptr, napi_default, nullptr },
    { "isDownloadsPopoverVisible", nullptr, IsDownloadsPopoverVisible, nullptr, nullptr, nullptr, napi_default, nullptr },
    { "showDownloadsPreviewWindow", nullptr, ShowDownloadsPreviewWindow, nullptr, nullptr, nullptr, napi_default, nullptr },
    { "closeDownloadsPreviewWindow", nullptr, CloseDownloadsPreviewWindow, nullptr, nullptr, nullptr, napi_default, nullptr },
    { "isDownloadsPreviewWindowVisible", nullptr, IsDownloadsPreviewWindowVisible, nullptr, nullptr, nullptr, napi_default, nullptr },
  };
  napi_define_properties(env, exports, sizeof(descriptors) / sizeof(descriptors[0]), descriptors);
  return exports;
}

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
