// Keep material choice separate from geometry and controls. A translucent
// NSColor or within-window blur is not equivalent to Liquid Glass.
@interface RadiusSettingsOverlayScrollView : NSScrollView
@end
@implementation RadiusSettingsOverlayScrollView
// AppKit reapplies preferredScrollerStyle when a window becomes visible. Keep
// the settings page width stable even when macOS prefers legacy scrollbars.
- (void)setScrollerStyle:(NSScrollerStyle)style { [super setScrollerStyle:NSScrollerStyleOverlay]; }
- (void)viewDidMoveToWindow { [super viewDidMoveToWindow]; self.scrollerStyle = NSScrollerStyleOverlay; }
@end

@interface RadiusSettingsGlassBackdrop : NSView
@property(nonatomic, strong) NSView* effect;
@property(nonatomic, readonly) BOOL usesNativeGlass;
- (instancetype)initWithFrame:(NSRect)frame cornerRadius:(CGFloat)radius;
@end

@implementation RadiusSettingsGlassBackdrop
- (instancetype)initWithFrame:(NSRect)frame cornerRadius:(CGFloat)radius {
  self = [super initWithFrame:frame];
  if (!self) return nil;
  self.accessibilityElement = NO;
  if (@available(macOS 26.0, *)) {
    NSGlassEffectView* glass = [[NSGlassEffectView alloc] initWithFrame:self.bounds];
    glass.style = NSGlassEffectViewStyleRegular;
    glass.cornerRadius = radius;
    glass.contentView = [[NSView alloc] initWithFrame:glass.bounds];
    self.effect = glass;
    _usesNativeGlass = YES;
  } else {
    NSVisualEffectView* material = [[NSVisualEffectView alloc] initWithFrame:self.bounds];
    material.material = NSVisualEffectMaterialPopover;
    material.blendingMode = NSVisualEffectBlendingModeWithinWindow;
    material.state = NSVisualEffectStateFollowsWindowActiveState;
    material.wantsLayer = YES;
    material.layer.cornerRadius = radius;
    material.layer.masksToBounds = YES;
    self.effect = material;
  }
  self.effect.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
  [self addSubview:self.effect];
  return self;
}
// Decorative siblings must not intercept a click or add an accessibility stop.
- (NSView*)hitTest:(NSPoint)point { return nil; }
- (BOOL)isAccessibilityElement { return NO; }
- (NSArray*)accessibilityChildren { return @[]; }
@end

static char kRadiusSettingsGlassBackdrop;
static RadiusSettingsGlassBackdrop* RadiusSettingsControlBackdrop(NSView* control) {
  return objc_getAssociatedObject(control, &kRadiusSettingsGlassBackdrop);
}
static void RadiusSettingsRemoveControlBackdrop(NSView* control) {
  [RadiusSettingsControlBackdrop(control) removeFromSuperview];
  objc_setAssociatedObject(control, &kRadiusSettingsGlassBackdrop, nil, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
}
static void RadiusSettingsUpdateControlBackdrop(NSView* control, CGFloat radius) {
  if (!control.superview) { RadiusSettingsRemoveControlBackdrop(control); return; }
  RadiusSettingsGlassBackdrop* backdrop = RadiusSettingsControlBackdrop(control);
  if (!backdrop) {
    backdrop = [[RadiusSettingsGlassBackdrop alloc] initWithFrame:control.frame cornerRadius:radius];
    objc_setAssociatedObject(control, &kRadiusSettingsGlassBackdrop, backdrop, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  }
  if (backdrop.superview != control.superview) {
    [control.superview addSubview:backdrop positioned:NSWindowBelow relativeTo:control];
  }
  backdrop.frame = control.frame;
  backdrop.hidden = control.hidden;
  backdrop.appearance = control.appearance;
}

// One shell for choice menus and small content popovers. Menu material avoids
// stacking Popover's bezel with a second custom outline. Keep the native window
// shadow outside this clipped surface. The material owns its normal edge; only
// Increase Contrast adds an explicit outline.
static const CGFloat RadiusSettingsPopupCornerRadius = 12;
@interface RadiusSettingsPopupSurface : NSVisualEffectView
@end
@implementation RadiusSettingsPopupSurface
- (void)updatePopupOutline {
  BOOL contrast = NSWorkspace.sharedWorkspace.accessibilityDisplayShouldIncreaseContrast;
  BOOL dark = [[self.effectiveAppearance bestMatchFromAppearancesWithNames:@[NSAppearanceNameAqua,NSAppearanceNameDarkAqua]] isEqual:NSAppearanceNameDarkAqua];
  self.layer.borderWidth = contrast ? 1 : 0;
  self.layer.borderColor = [NSColor.labelColor colorWithAlphaComponent:contrast ? 0.55 : dark ? 0.18 : 0.09].CGColor;
}
- (instancetype)initWithFrame:(NSRect)frame {
  self = [super initWithFrame:frame];
  if (!self) return nil;
  self.material = NSVisualEffectMaterialMenu;
  self.blendingMode = NSVisualEffectBlendingModeBehindWindow;
  self.state = NSVisualEffectStateActive;
  self.wantsLayer = YES;
  self.layer.cornerRadius = RadiusSettingsPopupCornerRadius;
  self.layer.masksToBounds = YES;
  [self updatePopupOutline];
  return self;
}
- (void)setFrameSize:(NSSize)size {
  [super setFrameSize:size];
  // Layer clipping alone does not shape the behind-window backdrop or its
  // shadow. Mask the material itself so no square fringe survives at corners.
  if (size.width <= 0 || size.height <= 0) return;
  self.maskImage = [NSImage imageWithSize:size flipped:NO drawingHandler:^BOOL(NSRect rect) {
    [NSColor.blackColor setFill];
    [[NSBezierPath bezierPathWithRoundedRect:rect xRadius:RadiusSettingsPopupCornerRadius yRadius:RadiusSettingsPopupCornerRadius] fill];
    return YES;
  }];
}
- (void)viewDidChangeEffectiveAppearance { [super viewDidChangeEffectiveAppearance]; [self updatePopupOutline]; }
@end
static NSVisualEffectView* RadiusSettingsPopupMaterial(NSRect frame) {
  return [[RadiusSettingsPopupSurface alloc] initWithFrame:frame];
}
