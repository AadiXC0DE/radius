#pragma mark - Flipped Container View

@interface FlippedView : NSView
@end

@implementation FlippedView
- (BOOL)isFlipped {
  return YES;
}
@end

@protocol ShortcutListNavigationDelegate <NSObject>
- (void)moveShortcutSelectionBy:(NSInteger)delta;
- (void)moveShortcutSelectionToBeginning;
- (void)moveShortcutSelectionToEnd;
- (void)recordSelectedShortcut;
@end

@interface ClickThroughTextField : NSTextField
@end

@implementation ClickThroughTextField
- (NSView*)hitTest:(NSPoint)point {
  (void)point;
  return nil;
}
@end

@interface ClickThroughImageView : NSImageView
@end

@implementation ClickThroughImageView
- (NSView*)hitTest:(NSPoint)point {
  (void)point;
  return nil;
}
@end

@interface BrandImportHeroView : NSView
@property(nonatomic, strong) NSImage* image;
@property(nonatomic, strong) NSColor* backgroundColor;
- (instancetype)initWithFrame:(NSRect)frame image:(NSImage*)image;
@end

@implementation BrandImportHeroView

- (instancetype)initWithFrame:(NSRect)frame image:(NSImage*)image {
  self = [super initWithFrame:frame];
  if (!self) return nil;
  self.image = image;
  self.backgroundColor = HexColor(0x0F1614);
  self.wantsLayer = YES;
  self.layer.masksToBounds = YES;
  self.layer.contentsScale = NSScreen.mainScreen.backingScaleFactor ?: 2.0;
  return self;
}

- (BOOL)isOpaque {
  return YES;
}

- (void)drawRect:(NSRect)dirtyRect {
  (void)dirtyRect;
  NSRect bounds = self.bounds;
  [self.backgroundColor setFill];
  NSRectFill(bounds);

  NSGraphicsContext* context = NSGraphicsContext.currentContext;
  NSImageInterpolation previousInterpolation = context.imageInterpolation;
  context.imageInterpolation = NSImageInterpolationHigh;
  DrawAspectFillImage(self.image, bounds, 1.0, NSCompositingOperationSourceOver);
  context.imageInterpolation = previousInterpolation;
}

@end

static ClickThroughTextField* ShortcutListLabel(NSString* string) {
  ClickThroughTextField* label = [[ClickThroughTextField alloc] initWithFrame:NSZeroRect];
  label.stringValue = string ?: @"";
  label.bezeled = NO;
  label.drawsBackground = NO;
  label.editable = NO;
  label.selectable = NO;
  return label;
}

@interface ShortcutListView : FlippedView
@property(nonatomic, weak) id<ShortcutListNavigationDelegate> navigationDelegate;
@property(nonatomic, weak) NSButton* selectedRow;
@end

@implementation ShortcutListView
- (BOOL)becomeFirstResponder { self.selectedRow.state = NSControlStateValueOn; return YES; }
- (BOOL)resignFirstResponder { self.selectedRow.state = NSControlStateValueOff; return YES; }
- (BOOL)acceptsFirstResponder {
  return YES;
}
- (BOOL)canBecomeKeyView {
  return YES;
}

- (void)mouseDown:(NSEvent*)event {
  [self.window makeFirstResponder:self];
  [super mouseDown:event];
}

- (void)keyDown:(NSEvent*)event {
  if (event.keyCode == 36 || event.keyCode == 49) { [self.navigationDelegate recordSelectedShortcut]; return; }
  if (event.keyCode == 125) {
    [self.navigationDelegate moveShortcutSelectionBy:1];
    return;
  }
  if (event.keyCode == 126) {
    [self.navigationDelegate moveShortcutSelectionBy:-1];
    return;
  }
  if (event.keyCode == 115) {
    [self.navigationDelegate moveShortcutSelectionToBeginning];
    return;
  }
  if (event.keyCode == 119) {
    [self.navigationDelegate moveShortcutSelectionToEnd];
    return;
  }
  [super keyDown:event];
}
@end

static BOOL ViewOwnsCurrentHitForEvent(NSView* view, NSEvent* event) {
  if (!view || !event || !view.window || view.hidden) return NO;
  NSView* rootView = view.window.contentView;
  if (!rootView) return NO;
  NSPoint rootPoint = [rootView convertPoint:event.locationInWindow fromView:nil];
  NSView* hitView = [rootView hitTest:rootPoint];
  while (hitView) {
    if (hitView == view) return YES;
    hitView = hitView.superview;
  }
  return NO;
}

#pragma mark - Modal Scrim View

@interface ModalScrimView : FlippedView
@end

@implementation ModalScrimView

- (BOOL)acceptsFirstMouse:(NSEvent*)event {
  (void)event;
  return YES;
}

- (NSView*)hitTest:(NSPoint)point {
  if (self.hidden || !NSPointInRect(point, self.bounds)) return nil;
  NSView* hitView = [super hitTest:point];
  return hitView ?: self;
}

- (void)resetCursorRects {
  [super resetCursorRects];
  [self addCursorRect:self.bounds cursor:NSCursor.arrowCursor];
}

- (void)mouseDown:(NSEvent*)event {
  (void)event;
}
- (void)mouseMoved:(NSEvent*)event {
  (void)event;
}
- (void)mouseDragged:(NSEvent*)event {
  (void)event;
}

@end

#pragma mark - Hover Pill Button

@interface HoverPillButton : NSButton
@property(nonatomic, strong) NSTrackingArea* hoverTrackingArea;
@property(nonatomic, assign) BOOL hovering;
@property(nonatomic, assign) BOOL hoverEnabled;
@property(nonatomic, strong) NSImage* hoverImage;
@end

@implementation HoverPillButton

- (instancetype)initWithFrame:(NSRect)frame {
  self = [super initWithFrame:frame];
  if (!self) return nil;
  self.wantsLayer = YES;
  self.layer.cornerRadius = 4.0;
  self.layer.backgroundColor = NSColor.clearColor.CGColor;
  self.layer.masksToBounds = YES;
  return self;
}

- (BOOL)acceptsFirstMouse:(NSEvent*)event {
  (void)event;
  return YES;
}

- (void)updateTrackingAreas {
  [super updateTrackingAreas];
  if (self.hoverTrackingArea) {
    [self removeTrackingArea:self.hoverTrackingArea];
  }
  self.hoverTrackingArea = [[NSTrackingArea alloc] initWithRect:self.bounds
                                                        options:NSTrackingMouseEnteredAndExited | NSTrackingActiveAlways | NSTrackingInVisibleRect
                                                          owner:self
                                                       userInfo:nil];
  [self addTrackingArea:self.hoverTrackingArea];
}

- (void)setHovering:(BOOL)hovering {
  _hovering = hovering && self.hoverEnabled;
  self.layer.backgroundColor = NSColor.clearColor.CGColor;
  self.image = _hovering ? self.hoverImage : nil;
}

- (void)setHoverEnabled:(BOOL)hoverEnabled {
  _hoverEnabled = hoverEnabled;
  if (!hoverEnabled) {
    self.hovering = NO;
  }
}

- (void)setHoverImage:(NSImage*)hoverImage {
  _hoverImage = hoverImage;
  self.image = (self.hovering && self.hoverEnabled) ? hoverImage : nil;
}

- (void)mouseEntered:(NSEvent*)event {
  (void)event;
  if (!self.hoverEnabled) return;
  self.hovering = YES;
}

- (void)mouseExited:(NSEvent*)event {
  (void)event;
  self.hovering = NO;
}

@end

#pragma mark - Browser Import Card Button

@interface BrowserImportCardButton : NSButton
@property(nonatomic, strong) NSTrackingArea* hoverTrackingArea;
@property(nonatomic, weak) NSView* profileHoverBackground;
@property(nonatomic, weak) HoverPillButton* profileButton;
@property(nonatomic, copy) NSString* browserId;
@property(nonatomic, assign) BOOL profileHoverEnabled;
@property(nonatomic, assign) BOOL lastProfileHovering;
@property(nonatomic, assign) BOOL keyboardFocused;
@property(nonatomic, assign) BOOL browserImportSelected;
- (void)setBrowserImportSelected:(BOOL)selected;
- (void)setKeyboardFocused:(BOOL)keyboardFocused;
@end

@implementation BrowserImportCardButton

- (BOOL)acceptsFirstMouse:(NSEvent*)event {
  (void)event;
  return YES;
}

- (BOOL)acceptsFirstResponder {
  return YES;
}

- (BOOL)canBecomeKeyView {
  return YES;
}

- (void)updateKeyboardFocusRing {
  if (!self.wantsLayer) return;
  [CATransaction begin];
  [CATransaction setDisableActions:YES];
  self.layer.backgroundColor = (self.browserImportSelected ? HexColor(0xF1F4F8) : HexColor(0xF5F5F6)).CGColor;
  self.layer.borderColor = (self.keyboardFocused ? HexColor(0xA8ADB5) : (self.browserImportSelected ? HexColor(0xC7D2E2) : [NSColor clearColor])).CGColor;
  self.layer.borderWidth = self.keyboardFocused ? 1.5 : (self.browserImportSelected ? 1.0 : 0.0);
  [CATransaction commit];
}

- (void)setBrowserImportSelected:(BOOL)selected {
  _browserImportSelected = selected;
  [self updateKeyboardFocusRing];
}

- (void)setKeyboardFocused:(BOOL)keyboardFocused {
  _keyboardFocused = keyboardFocused;
  [self updateKeyboardFocusRing];
}

- (BOOL)becomeFirstResponder {
  return [super becomeFirstResponder];
}

- (BOOL)resignFirstResponder {
  BOOL resignedFirstResponder = [super resignFirstResponder];
  if (resignedFirstResponder) {
    self.keyboardFocused = NO;
    [self updateKeyboardFocusRing];
  }
  return resignedFirstResponder;
}

- (void)setFrameSize:(NSSize)newSize {
  [super setFrameSize:newSize];
  [self updateKeyboardFocusRing];
}

- (BOOL)browserImportShouldActivateForKeyEvent:(NSEvent*)event {
  if (!event || event.type != NSEventTypeKeyDown || event.isARepeat) return NO;
  NSEventModifierFlags disallowedModifiers = NSEventModifierFlagCommand | NSEventModifierFlagControl | NSEventModifierFlagOption | NSEventModifierFlagShift;
  if ((event.modifierFlags & disallowedModifiers) != 0) return NO;
  NSString* characters = event.charactersIgnoringModifiers ?: event.characters ?: @"";
  return [characters isEqualToString:@"\r"] || [characters isEqualToString:@"\n"] || [characters isEqualToString:@" "] || event.keyCode == 36 || event.keyCode == 76 || event.keyCode == 49;
}

- (void)keyDown:(NSEvent*)event {
  if ([self browserImportShouldActivateForKeyEvent:event] && self.enabled && self.target && self.action) {
    [NSApp sendAction:self.action to:self.target from:self];
    return;
  }
  [super keyDown:event];
}

- (void)updateTrackingAreas {
  [super updateTrackingAreas];
  if (self.hoverTrackingArea) {
    [self removeTrackingArea:self.hoverTrackingArea];
  }
  self.hoverTrackingArea = [[NSTrackingArea alloc] initWithRect:self.bounds
                                                        options:(NSTrackingMouseEnteredAndExited | NSTrackingMouseMoved | NSTrackingActiveAlways | NSTrackingInVisibleRect)
                                                          owner:self
                                                       userInfo:nil];
  [self addTrackingArea:self.hoverTrackingArea];
}

- (void)setProfileHoverEnabled:(BOOL)profileHoverEnabled {
  _profileHoverEnabled = profileHoverEnabled;
  self.profileButton.hoverEnabled = profileHoverEnabled;
  self.profileHoverBackground.hidden = YES;
  if (!profileHoverEnabled) {
    self.profileButton.hovering = NO;
    self.lastProfileHovering = NO;
  }
}

- (BOOL)eventIsOverProfileButton:(NSEvent*)event {
  if (!self.profileButton || self.profileButton.hidden) return NO;
  NSPoint point = [self.profileButton convertPoint:event.locationInWindow fromView:nil];
  return NSPointInRect(point, self.profileButton.bounds);
}

- (void)updateProfileHoverForEvent:(NSEvent*)event {
  BOOL hovering = self.profileHoverEnabled && [self eventIsOverProfileButton:event];
  self.lastProfileHovering = hovering;
  self.profileButton.hovering = hovering;
  self.profileHoverBackground.hidden = !hovering;
}

- (void)mouseEntered:(NSEvent*)event {
  [self updateProfileHoverForEvent:event];
}

- (void)mouseMoved:(NSEvent*)event {
  [self updateProfileHoverForEvent:event];
}

- (void)mouseExited:(NSEvent*)event {
  (void)event;
  self.lastProfileHovering = NO;
  self.profileButton.hovering = NO;
  self.profileHoverBackground.hidden = YES;
}

- (void)mouseDown:(NSEvent*)event {
  if (
    self.profileHoverEnabled &&
    [self eventIsOverProfileButton:event] &&
    self.profileButton.target &&
    self.profileButton.action) {
    [NSApp sendAction:self.profileButton.action to:self.profileButton.target from:self.profileButton];
    return;
  }
  [super mouseDown:event];
}

@end

#pragma mark - Safari Archive Drop Zone

@interface SafariArchiveDropZoneView : FlippedView
@property(nonatomic, weak) id target;
@property(nonatomic, assign) SEL chooseAction;
@property(nonatomic, assign) SEL dropAction;
@property(nonatomic, strong) CAShapeLayer* borderLayer;
@property(nonatomic, strong) NSTextField* labelField;
@property(nonatomic, strong) NSImageView* iconView;
@property(nonatomic, copy) NSString* archivePath;
- (void)setArchivePath:(NSString*)path;
@end

@implementation SafariArchiveDropZoneView

- (instancetype)initWithFrame:(NSRect)frame {
  self = [super initWithFrame:frame];
  if (!self) return nil;

  self.wantsLayer = YES;
  self.layer.cornerRadius = 13.0;
  self.layer.backgroundColor = NSColor.whiteColor.CGColor;
  [self registerForDraggedTypes:@[ NSPasteboardTypeFileURL ]];

  self.borderLayer = [CAShapeLayer layer];
  self.borderLayer.fillColor = NSColor.clearColor.CGColor;
  self.borderLayer.strokeColor = HexColor(0xDFDFE3).CGColor;
  self.borderLayer.lineDashPattern = @[ @4, @4 ];
  self.borderLayer.lineWidth = 1.0;
  [self.layer addSublayer:self.borderLayer];

  self.iconView = [[NSImageView alloc] initWithFrame:NSMakeRect((frame.size.width - 24.0) / 2.0, 33.0, 24.0, 24.0)];
  if (@available(macOS 11.0, *)) {
    self.iconView.image = [NSImage imageWithSystemSymbolName:@"square.and.arrow.down" accessibilityDescription:@"Choose file"];
    self.iconView.contentTintColor = HexColor(0x7E7E83);
  }
  self.iconView.imageScaling = NSImageScaleProportionallyUpOrDown;
  [self addSubview:self.iconView];

  self.labelField = [NSTextField labelWithString:@"Choose .zip file or drag it here"];
  self.labelField.font = [NSFont systemFontOfSize:16.0 weight:NSFontWeightRegular];
  self.labelField.textColor = HexColor(0x111111);
  self.labelField.alignment = NSTextAlignmentCenter;
  self.labelField.frame = NSMakeRect(20.0, 64.0, frame.size.width - 40.0, 24.0);
  [self addSubview:self.labelField];

  return self;
}

- (void)layout {
  [super layout];
  self.borderLayer.frame = self.bounds;
  CGPathRef borderPath = CGPathCreateWithRoundedRect(NSRectToCGRect(NSInsetRect(self.bounds, 0.5, 0.5)), 13.0, 13.0, nil);
  self.borderLayer.path = borderPath;
  CGPathRelease(borderPath);
  self.iconView.frame = NSMakeRect((self.bounds.size.width - 24.0) / 2.0, 33.0, 24.0, 24.0);
  self.labelField.frame = NSMakeRect(20.0, 64.0, self.bounds.size.width - 40.0, 24.0);
}

- (void)updateTrackingAreas {
  [super updateTrackingAreas];
  for (NSTrackingArea* area in [self.trackingAreas copy]) {
    [self removeTrackingArea:area];
  }
  NSTrackingArea* area = [[NSTrackingArea alloc] initWithRect:self.bounds
                                                      options:NSTrackingMouseEnteredAndExited | NSTrackingActiveAlways | NSTrackingInVisibleRect
                                                        owner:self
                                                     userInfo:nil];
  [self addTrackingArea:area];
}

- (void)mouseEntered:(NSEvent*)event {
  if (!ViewOwnsCurrentHitForEvent(self, event)) {
    self.layer.backgroundColor = NSColor.whiteColor.CGColor;
    return;
  }
  self.layer.backgroundColor = HexColor(0xF7F7F8).CGColor;
}

- (void)mouseExited:(NSEvent*)event {
  (void)event;
  self.layer.backgroundColor = NSColor.whiteColor.CGColor;
}

- (void)mouseDown:(NSEvent*)event {
  (void)event;
  if (self.target && self.chooseAction && [self.target respondsToSelector:self.chooseAction]) {
    [NSApp sendAction:self.chooseAction to:self.target from:self];
  }
}

- (NSString*)zipPathFromPasteboard:(NSPasteboard*)pasteboard {
  NSArray<NSURL*>* urls = [pasteboard readObjectsForClasses:@[ NSURL.class ]
                                                    options:@{NSPasteboardURLReadingFileURLsOnlyKey : @YES}];
  for (NSURL* url in urls) {
    NSString* path = url.path;
    if ([[path.pathExtension lowercaseString] isEqualToString:@"zip"]) return path;
  }
  return nil;
}

- (NSDragOperation)draggingEntered:(id<NSDraggingInfo>)sender {
  return [self zipPathFromPasteboard:sender.draggingPasteboard] ? NSDragOperationCopy : NSDragOperationNone;
}

- (BOOL)performDragOperation:(id<NSDraggingInfo>)sender {
  NSString* path = [self zipPathFromPasteboard:sender.draggingPasteboard];
  if (path.length == 0) return NO;
  [self setArchivePath:path];
  if (self.target && self.dropAction && [self.target respondsToSelector:self.dropAction]) {
    NSMethodSignature* signature = [self.target methodSignatureForSelector:self.dropAction];
    NSInvocation* invocation = [NSInvocation invocationWithMethodSignature:signature];
    invocation.target = self.target;
    invocation.selector = self.dropAction;
    [invocation setArgument:&path atIndex:2];
    [invocation invoke];
  }
  return YES;
}

- (void)setArchivePath:(NSString*)path {
  _archivePath = [path copy];
  self.labelField.stringValue = path.length > 0 ? path.lastPathComponent : @"Choose .zip file or drag it here";
}

@end

#pragma mark - Profile Color Dot View

// Small clickable circle used in the profile list. We avoid `NSButton` here
// because an unbordered NSButton with an empty title shrinks its hit-test
// region to roughly the cell content rect, which made the 14x14 dot ignore
// most clicks. This subclass handles mouseDown directly so the entire visible
// circle reliably triggers the action.
@interface ProfileColorDotView : NSView
@property(nonatomic, weak) id target;
@property(nonatomic, assign) SEL action;
@end

@implementation ProfileColorDotView
- (BOOL)isAccessibilityElement { return YES; }
- (NSString*)accessibilityRole { return NSAccessibilityButtonRole; }
- (BOOL)accessibilityPerformPress {
  return self.target && self.action && [NSApp sendAction:self.action to:self.target from:self];
}
- (BOOL)isFlipped {
  return YES;
}
- (BOOL)acceptsFirstMouse:(NSEvent*)event {
  (void)event;
  return YES;
}
- (void)mouseDown:(NSEvent*)event {
  (void)event;
  // Important: do NOT call [super mouseDown:event]. Consuming the event here
  // is what stops the parent ProfileListRowView from also treating the click
  // as a row-selection tap.
  if (self.target && self.action && [self.target respondsToSelector:self.action]) {
    [NSApp sendAction:self.action to:self.target from:self];
  }
}
@end

#pragma mark - Profile List Row View

// Row container in the profile list. Uses direct mouseDown handling rather
// than an NSClickGestureRecognizer attached to a plain NSView: with the
// gesture recogniser we hit a window-level event observer that fired even
// when a subview (the colour dot) consumed the click, which prevented the
// dot popover from appearing. With a normal mouseDown override the deepest
// hit view receives the click first via standard responder dispatch, and
// if that view consumes it, the row never sees it.
@interface ProfileListRowView : NSView
@property(nonatomic, weak) id target;
@property(nonatomic, assign) SEL action;
// Selector invoked to build the right-click context menu. Must take the
// ProfileListRowView as its single argument and return an NSMenu* (or nil).
@property(nonatomic, assign) SEL menuAction;
@end

@implementation ProfileListRowView
- (void)rightMouseDown:(NSEvent*)event {
  NSMenu* menu = [self menuForEvent:event];
  if (menu) RadiusSettingsPresentMenu(menu,self); else [super rightMouseDown:event];
}
- (BOOL)acceptsFirstMouse:(NSEvent*)event {
  (void)event;
  return YES;
}
- (void)mouseDown:(NSEvent*)event {
  (void)event;
  if (self.target && self.action && [self.target respondsToSelector:self.action]) {
    [NSApp sendAction:self.action to:self.target from:self];
  }
}
- (NSMenu*)menuForEvent:(NSEvent*)event {
  (void)event;
  if (self.target && self.menuAction && [self.target respondsToSelector:self.menuAction]) {
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Warc-performSelector-leaks"
    id result = [self.target performSelector:self.menuAction withObject:self];
#pragma clang diagnostic pop
    if ([result isKindOfClass:[NSMenu class]]) {
      return (NSMenu*)result;
    }
  }
  return [super menuForEvent:event];
}
@end

#pragma mark - Profile List Whitespace View

// Click target for the empty space below the last profile row. Same rationale
// as ProfileListRowView — direct mouseDown handling lets us avoid
// NSClickGestureRecognizer races with subview clicks.
@interface ProfileListWhitespaceView : NSView
@property(nonatomic, weak) id target;
@property(nonatomic, assign) SEL action;
@end

@implementation ProfileListWhitespaceView
- (BOOL)acceptsFirstMouse:(NSEvent*)event {
  (void)event;
  return YES;
}
- (void)mouseDown:(NSEvent*)event {
  (void)event;
  if (self.target && self.action && [self.target respondsToSelector:self.action]) {
    [NSApp sendAction:self.action to:self.target from:self];
  }
}
@end

#pragma mark - Passthrough Label

// NSTextField labels created with +labelWithString: are NSControls. Their
// underlying NSCell.trackMouse: can absorb mouseDown events even when the
// label is non-editable and non-selectable, which would prevent the parent
// row from ever seeing the click. Returning nil from hitTest: removes the
// label from hit-testing entirely, so the parent row becomes the deepest
// hit view and receives mouseDown directly. Visual rendering is unaffected.
@interface PassthroughLabel : NSTextField
@end

@implementation PassthroughLabel
- (NSView*)hitTest:(NSPoint)point {
  (void)point;
  return nil;
}
@end

#pragma mark - Hoverable Row View

@interface HoverableRowView : FlippedView
@property(nonatomic, strong) NSTrackingArea* hoverTrackingArea;
@end

@interface HoverableFillView : FlippedView
@property(nonatomic, strong) NSTrackingArea* hoverTrackingArea;
@property(nonatomic, strong) NSColor* restingColor;
@property(nonatomic, strong) NSColor* hoverColor;
@end
