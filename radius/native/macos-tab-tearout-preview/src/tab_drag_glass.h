#pragma once
#import <AppKit/AppKit.h>

// A cached NSGlassEffectView paints an opaque fallback. Keep the material live
// in the floating panel and put only the row's foreground pixels above it.
@interface BSTabDragGlassView : NSView
- (instancetype)initWithFrame:(NSRect)frame dark:(BOOL)dark;
- (void)setCornerRadius:(CGFloat)radius;
- (void)applyReduceTransparency:(BOOL)reduceTransparency increaseContrast:(BOOL)increaseContrast;
@end

@implementation BSTabDragGlassView {
  NSView* _effect;
  NSView* _solid;
}
- (instancetype)initWithFrame:(NSRect)frame dark:(BOOL)dark {
  if (!(self = [super initWithFrame:frame])) return nil;
  self.wantsLayer = YES;
  self.appearance = [NSAppearance appearanceNamed:dark ? NSAppearanceNameDarkAqua : NSAppearanceNameAqua];
  if (@available(macOS 26.0, *)) {
    NSGlassEffectView* glass = [[NSGlassEffectView alloc] initWithFrame:self.bounds];
    glass.style = NSGlassEffectViewStyleRegular;
    glass.contentView = [[NSView alloc] initWithFrame:self.bounds];
    _effect = glass;
  } else {
    NSVisualEffectView* material = [[NSVisualEffectView alloc] initWithFrame:self.bounds];
    material.material = NSVisualEffectMaterialPopover;
    material.blendingMode = NSVisualEffectBlendingModeBehindWindow;
    material.state = NSVisualEffectStateActive;
    _effect = material;
  }
  _solid = [[NSView alloc] initWithFrame:self.bounds];
  _solid.wantsLayer = YES;
  for (NSView* child in @[_effect, _solid]) {
    child.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    [child setAccessibilityHidden:YES];
    [self addSubview:child];
  }
  [self setAccessibilityHidden:YES];
  [NSWorkspace.sharedWorkspace.notificationCenter addObserver:self selector:@selector(refreshEnvironment:)
      name:NSWorkspaceAccessibilityDisplayOptionsDidChangeNotification object:nil];
  [self refreshEnvironment:nil];
  return self;
}
- (void)dealloc { [NSWorkspace.sharedWorkspace.notificationCenter removeObserver:self]; }
- (BOOL)isFlipped { return YES; }
- (NSView*)hitTest:(NSPoint)point { return nil; }
- (void)setCornerRadius:(CGFloat)radius {
  _solid.layer.cornerRadius = radius;
  if (@available(macOS 26.0, *)) {
    ((NSGlassEffectView*)_effect).cornerRadius = radius;
  } else {
    _effect.wantsLayer = YES;
    _effect.layer.cornerRadius = radius;
    _effect.layer.masksToBounds = YES;
  }
}
- (void)refreshEnvironment:(NSNotification*)notification {
  [self applyReduceTransparency:NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceTransparency
      increaseContrast:NSWorkspace.sharedWorkspace.accessibilityDisplayShouldIncreaseContrast];
}
- (void)applyReduceTransparency:(BOOL)reduceTransparency increaseContrast:(BOOL)increaseContrast {
  _effect.hidden = reduceTransparency || increaseContrast;
  _solid.hidden = !_effect.hidden;
  [self.effectiveAppearance performAsCurrentDrawingAppearance:^{
    _solid.layer.backgroundColor = NSColor.windowBackgroundColor.CGColor;
  }];
}
@end
