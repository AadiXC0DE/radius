#pragma once
#import <AppKit/AppKit.h>
#import <QuartzCore/QuartzCore.h>
#include "preview_motion.h"

// The detached preview addon cannot import the Swift sidebar module. Match
// RadiusNativeTabSelectionPaint's sRGB fill/rim here, over one native material.
// All decoration is pointer-transparent; the drag session owns drop targeting.
@interface BSSplitDropGlassSurface : NSView
@property(nonatomic, readonly) CALayer* paintLayer;
- (void)configureDark:(BOOL)dark active:(BOOL)active accent:(NSColor*)accent animated:(BOOL)animated;
- (void)setCornerRadius:(CGFloat)radius;
- (void)applyReduceTransparency:(BOOL)reduceTransparency increaseContrast:(BOOL)increaseContrast;
@end

@interface BSSplitDropGlassPaintView : NSView
@end
@implementation BSSplitDropGlassPaintView
- (BOOL)isFlipped { return YES; }
- (BOOL)wantsUpdateLayer { return YES; }
- (CALayer*)makeBackingLayer { return [CALayer layer]; }
- (NSView*)hitTest:(NSPoint)point { return nil; }
@end

@implementation BSSplitDropGlassSurface {
  NSView* _material;
  BSSplitDropGlassPaintView* _paintView;
  CAGradientLayer* _fill;
  CAGradientLayer* _rim;
  CAShapeLayer* _rimMask;
  CALayer* _tint;
  BOOL _dark;
  CGFloat _radius;
}

- (instancetype)initWithFrame:(NSRect)frame {
  if (!(self = [super initWithFrame:frame])) return nil;
  self.wantsLayer = YES;
  self.clipsToBounds = NO;
  self.layer = [CALayer layer];
  self.layer.geometryFlipped = YES;
  self.layer.masksToBounds = NO;
  self.identifier = @"radius.split-drop.glass";
  [self setAccessibilityHidden:YES];
  if (@available(macOS 26.0, *)) {
    NSGlassEffectView* glass = [[NSGlassEffectView alloc] initWithFrame:self.bounds];
    glass.style = NSGlassEffectViewStyleRegular;
    glass.contentView = [[NSView alloc] initWithFrame:self.bounds];
    _material = glass;
  } else {
    NSVisualEffectView* material = [[NSVisualEffectView alloc] initWithFrame:self.bounds];
    material.material = NSVisualEffectMaterialPopover;
    material.blendingMode = NSVisualEffectBlendingModeBehindWindow;
    material.state = NSVisualEffectStateActive;
    material.wantsLayer = YES;
    material.layer.masksToBounds = YES;
    _material = material;
  }
  [_material setAccessibilityHidden:YES];
  [self addSubview:_material];
  _paintView = [[BSSplitDropGlassPaintView alloc] initWithFrame:self.bounds];
  _paintView.wantsLayer = YES;
  _paintView.layer.zPosition = 1;
  [_paintView setAccessibilityHidden:YES];
  [self addSubview:_paintView];
  _fill = [CAGradientLayer layer]; _fill.name = @"radius.split-drop.fill";
  _rim = [CAGradientLayer layer]; _rim.name = @"radius.split-drop.rim";
  for (CAGradientLayer* gradient in @[_fill, _rim]) {
    gradient.startPoint = CGPointMake(.5, 0);
    gradient.endPoint = CGPointMake(.5, 1);
    gradient.locations = @[@0, @0.55, @1];
  }
  _tint = [CALayer layer]; _tint.name = @"radius.split-drop.accent";
  _tint.opacity = 0;
  _rimMask = [CAShapeLayer layer];
  _rimMask.fillColor = nil;
  _rimMask.strokeColor = NSColor.blackColor.CGColor;
  _rimMask.lineWidth = 1;
  _rim.mask = _rimMask;
  for (CALayer* child in @[_fill, _tint, _rim]) [_paintView.layer addSublayer:child];
  [NSWorkspace.sharedWorkspace.notificationCenter addObserver:self selector:@selector(refreshEnvironment:)
      name:NSWorkspaceAccessibilityDisplayOptionsDidChangeNotification object:nil];
  [self refreshEnvironment:nil];
  return self;
}

- (void)dealloc { [NSWorkspace.sharedWorkspace.notificationCenter removeObserver:self]; }
- (BOOL)isFlipped { return YES; }
- (BOOL)wantsDefaultClipping { return NO; }
- (NSView*)hitTest:(NSPoint)point { return nil; }
- (BOOL)isAccessibilityElement { return NO; }
- (CALayer*)paintLayer { return _paintView.layer; }
- (void)refreshEnvironment:(NSNotification*)notification {
  [self applyReduceTransparency:NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceTransparency
              increaseContrast:NSWorkspace.sharedWorkspace.accessibilityDisplayShouldIncreaseContrast];
}

- (void)configureDark:(BOOL)dark active:(BOOL)active accent:(NSColor*)accent animated:(BOOL)animated {
  const BOOL appearanceChanged = _dark != dark;
  _dark = dark;
  self.appearance = [NSAppearance appearanceNamed:dark ? NSAppearanceNameDarkAqua : NSAppearanceNameAqua];
  const float fromOpacity = (_tint.presentationLayer ?: _tint).opacity;
  [_tint removeAnimationForKey:@"radius.split-drop.accent"];
  [CATransaction begin]; [CATransaction setDisableActions:YES];
  _tint.backgroundColor = [accent colorWithAlphaComponent:1].CGColor;
  _tint.opacity = active ? (dark ? .20 : .13) : (dark ? .06 : .04);
  [CATransaction commit];
  [self refreshEnvironment:nil];
  if (animated && !appearanceChanged && !NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion) {
    CABasicAnimation* fade = [CABasicAnimation animationWithKeyPath:@"opacity"];
    fade.fromValue = @(fromOpacity); fade.toValue = @(_tint.opacity);
    fade.duration = kRadiusInteractionDuration;
    [_tint addAnimation:fade forKey:@"radius.split-drop.accent"];
  }
}

- (void)applyReduceTransparency:(BOOL)reduceTransparency increaseContrast:(BOOL)increaseContrast {
  const BOOL solid = reduceTransparency || increaseContrast;
  NSColor* base = _dark ? [NSColor colorWithSRGBRed:53.0/255 green:52.0/255 blue:63.0/255 alpha:1] : NSColor.whiteColor;
  NSColor* top = _dark ? [NSColor colorWithSRGBRed:base.redComponent + (1-base.redComponent)*.12
      green:base.greenComponent + (1-base.greenComponent)*.12 blue:base.blueComponent + (1-base.blueComponent)*.12 alpha:1] : base;
  NSArray* fills = solid ? @[(id)base.CGColor, (id)base.CGColor, (id)base.CGColor] : @[
    (id)[top colorWithAlphaComponent:_dark ? .70 : .80].CGColor,
    (id)[base colorWithAlphaComponent:_dark ? .50 : .59].CGColor,
    (id)[base colorWithAlphaComponent:_dark ? .62 : .69].CGColor];
  NSColor* contrast = [(_dark ? NSColor.whiteColor : NSColor.blackColor) colorWithAlphaComponent:.65];
  [CATransaction begin]; [CATransaction setDisableActions:YES];
  _material.hidden = solid;
  _fill.colors = fills;
  _rim.colors = increaseContrast ? @[(id)contrast.CGColor, (id)contrast.CGColor, (id)contrast.CGColor] : @[
    (id)[NSColor.whiteColor colorWithAlphaComponent:_dark ? .34 : .94].CGColor,
    (id)[NSColor.whiteColor colorWithAlphaComponent:_dark ? .05 : .14].CGColor,
    (id)[NSColor.blackColor colorWithAlphaComponent:_dark ? .30 : .10].CGColor];
  [CATransaction commit];
}

- (void)setCornerRadius:(CGFloat)radius {
  if (_radius == radius) return;
  _radius = radius;
  if (@available(macOS 26.0, *)) ((NSGlassEffectView*)_material).cornerRadius = radius;
  else _material.layer.cornerRadius = radius;
  self.needsLayout = YES;
}

- (void)layout {
  [super layout];
  [CATransaction begin]; [CATransaction setDisableActions:YES];
  _material.frame = self.bounds; _paintView.frame = self.bounds;
  _fill.frame = self.bounds; _fill.cornerRadius = _radius;
  _tint.frame = self.bounds; _tint.cornerRadius = _radius;
  _rim.frame = self.bounds; _rimMask.frame = self.bounds;
  CGRect edge = CGRectInset(self.bounds, .5, .5);
  edge.size.width = MAX(0, edge.size.width); edge.size.height = MAX(0, edge.size.height);
  CGPathRef path = CGPathCreateWithRoundedRect(edge, MAX(0, _radius-.5), MAX(0, _radius-.5), nil);
  _rimMask.path = path; CGPathRelease(path);
  [CATransaction commit];
}
@end
