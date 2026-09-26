#pragma once
#import <AppKit/AppKit.h>
#import <QuartzCore/QuartzCore.h>
#include "preview_image_layout.h"
#include "preview_path_geometry.h"

// Numerical values reconstructed from the installed Dia 1.46.0 preview layout,
// shadow factory and DragDrop color catalog. No Dia code or assets are linked.
static const CGFloat kPreviewOuterRadius = 4.0;
static const CGFloat kPreviewInnerRadius = 2.0;
static const CGFloat kPreviewShadowRadius = 14.0;
// Radius panel implementation detail: reserve space outside the logical card
// so the native window doesn't clip the recovered shadow.
static const CGFloat kPreviewShadowPadding = 32.0;

// Reconstructed horizontal silhouette helper: four circular arcs, not a
// rounded rectangle. Local coordinates are flipped, as in the source view.
static void AddPreviewTabSilhouette(CGMutablePathRef path, CGRect frame) {
  const CGFloat w = CGRectGetWidth(frame), h = CGRectGetHeight(frame);
  const CGFloat radius = MIN(4, h/2);
  const CGAffineTransform offset = CGAffineTransformMakeTranslation(frame.origin.x, frame.origin.y);
  CGPathMoveToPoint(path, &offset, 0, h);
  CGPathAddArc(path, &offset, 0, h-radius, radius, M_PI_2, 0, true);
  CGPathAddLineToPoint(path, &offset, radius, 2*radius);
  CGPathAddArc(path, &offset, 2*radius, radius, radius, M_PI, 3*M_PI_2, false);
  CGPathAddLineToPoint(path, &offset, w-2*radius, 0);
  CGPathAddArc(path, &offset, w-2*radius, radius, radius, 3*M_PI_2, 2*M_PI, false);
  CGPathAddLineToPoint(path, &offset, w-radius, h-radius);
  CGPathAddArc(path, &offset, w, h-radius, radius, M_PI, M_PI_2, true);
  CGPathAddLineToPoint(path, &offset, 0, h);
  CGPathCloseSubpath(path);
}

@interface BSDragWindowPreviewView : NSView
@property(nonatomic, readonly) CALayer* imageViewport;
@property(nonatomic, readonly) CALayer* imageLayer;
- (instancetype)initWithFrame:(NSRect)frame image:(NSImage*)image
                     sidebar:(BOOL)sidebar dark:(BOOL)dark;
- (void)setSnapshot:(NSImage*)image;
- (void)setDark:(BOOL)dark;
- (void)setContentPane:(BOOL)contentPane animated:(BOOL)animated;
@end

@implementation BSDragWindowPreviewView {
  CALayer* _shadowLayer;
  NSVisualEffectView* _materialView;
  CALayer* _contentLayer;
  CAShapeLayer* _silhouetteLayer;
  CALayer* _controlsLayer;
  NSArray<CALayer*>* _controlDots;
  NSSize _imageSize;
  BOOL _sidebar;
  BOOL _dark;
  BOOL _contentPane;
}
- (BOOL)isFlipped { return YES; }

- (instancetype)initWithFrame:(NSRect)frame image:(NSImage*)image
                     sidebar:(BOOL)sidebar dark:(BOOL)dark {
  if (!(self = [super initWithFrame:frame])) return nil;
  _sidebar = sidebar;
  self.wantsLayer = YES;
  self.layer = [CALayer layer];
  self.layer.geometryFlipped = YES;
  self.layer.masksToBounds = NO;
  _shadowLayer = [CALayer layer];
  _shadowLayer.shadowColor = NSColor.blackColor.CGColor;
  _shadowLayer.shadowOpacity = 0.38;
  _shadowLayer.shadowRadius = kPreviewShadowRadius;
  _shadowLayer.shadowOffset = CGSizeMake(0, 1.5);
  [self.layer addSublayer:_shadowLayer];

  _materialView = [[NSVisualEffectView alloc] initWithFrame:self.bounds];
  _materialView.material = NSVisualEffectMaterialHUDWindow;
  _materialView.blendingMode = NSVisualEffectBlendingModeBehindWindow;
  _materialView.state = NSVisualEffectStateActive;
  _materialView.wantsLayer = YES;
  _materialView.layer.cornerRadius = kPreviewOuterRadius;
  _materialView.layer.masksToBounds = YES;
  [self addSubview:_materialView];

  // Layer hosting inside the effect view avoids a second backing bitmap of
  // the mini-window. Text is sampled once from the original page image.
  _contentLayer = [CALayer layer];
  _contentLayer.geometryFlipped = YES;
  _contentLayer.zPosition = 1;
  [_materialView.layer addSublayer:_contentLayer];
  _silhouetteLayer = [CAShapeLayer layer];
  _silhouetteLayer.shadowColor = NSColor.blackColor.CGColor;
  _silhouetteLayer.shadowOpacity = 0.25;
  _silhouetteLayer.shadowRadius = 1.0;
  _silhouetteLayer.shadowOffset = CGSizeMake(0, 0.5);
  [_contentLayer addSublayer:_silhouetteLayer];
  _imageViewport = [CALayer layer];
  _imageViewport.geometryFlipped = YES;
  _imageViewport.masksToBounds = YES;
  _imageViewport.cornerRadius = kPreviewInnerRadius;
  _imageLayer = [CALayer layer];
  _imageLayer.contentsGravity = kCAGravityResize;
  [_imageViewport addSublayer:_imageLayer];
  [_contentLayer addSublayer:_imageViewport];

  _controlsLayer = [CALayer layer];
  [_materialView.layer addSublayer:_controlsLayer];
  NSMutableArray<CALayer*>* dots = [NSMutableArray array];
  for (NSNumber* value in @[@0xFE5F58, @0xFEBC2E, @0x2BC840]) {
    const unsigned int rgb = value.unsignedIntValue;
    CALayer* dot = [CALayer layer];
    dot.backgroundColor = [NSColor colorWithSRGBRed:((rgb >> 16) & 255) / 255.0
        green:((rgb >> 8) & 255) / 255.0 blue:(rgb & 255) / 255.0 alpha:1].CGColor;
    dot.cornerRadius = 2;
    [_controlsLayer addSublayer:dot];
    [dots addObject:dot];
  }
  _controlDots = dots;
  [self setSnapshot:image];
  [self setDark:dark];
  [self layout];
  return self;
}

- (void)setSnapshot:(NSImage*)image {
  _imageSize = image ? image.size : NSZeroSize;
  _imageLayer.contents = image;
  self.needsLayout = YES;
}

- (void)setDark:(BOOL)dark {
  _dark = dark;
  self.appearance = [NSAppearance appearanceNamed:dark ? NSAppearanceNameDarkAqua : NSAppearanceNameAqua];
  [CATransaction begin];
  [CATransaction setDisableActions:YES];
  _materialView.layer.borderColor = (dark
      ? [NSColor colorWithSRGBRed:1 green:1 blue:1 alpha:0.33]
      : [NSColor colorWithSRGBRed:0 green:0 blue:0 alpha:0.28]).CGColor;
  NSColor* fill = dark
      ? [NSColor colorWithSRGBRed:15.0/255 green:15.0/255 blue:20.0/255 alpha:1]
      : [NSColor colorWithSRGBRed:1 green:1 blue:1 alpha:1];
  _silhouetteLayer.fillColor = fill.CGColor;
  _imageViewport.backgroundColor = fill.CGColor;
  [CATransaction commit];
}

- (void)setContentPane:(BOOL)contentPane animated:(BOOL)animated {
  if (_contentPane == contentPane) return;
  // Dia's preview-type switch is a separate 200ms cubic transition, NOT the
  // lift spring. Snapshot presentation values before updating layout so rapid
  // split-target entry/exit continues from the currently visible geometry.
  NSArray<CALayer*>* layers = @[_imageViewport, _imageLayer, _silhouetteLayer];
  NSArray<NSString*>* keys = @[@"bounds", @"position", @"path", @"shadowPath"];
  NSMutableArray* previous = [NSMutableArray array];
  for (CALayer* layer in layers) {
    CALayer* presentation = layer.presentationLayer ?: layer;
    NSMutableDictionary* values = [NSMutableDictionary dictionary];
    for (NSString* key in keys) {
      if ([key isEqualToString:@"path"] && layer != _silhouetteLayer) continue;
      id value = [presentation valueForKey:key];
      if (value) values[key] = value;
    }
    [previous addObject:values];
  }
  _contentPane = contentPane;
  [self layout];
  const BOOL animate = animated && !NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion;
  for (NSUInteger index = 0; index < layers.count; ++index) {
    CALayer* layer = layers[index];
    for (NSString* key in previous[index]) {
      NSString* animationKey = [@"radius.previewType." stringByAppendingString:key];
      [layer removeAnimationForKey:animationKey];
      if (!animate) continue;
      CABasicAnimation* animation = [CABasicAnimation animationWithKeyPath:key];
      animation.fromValue = previous[index][key];
      animation.toValue = [layer valueForKey:key];
      animation.duration = 0.2;
      animation.timingFunction = [CAMediaTimingFunction functionWithControlPoints:.215 :.61 :.355 :1];
      [layer addAnimation:animation forKey:animationKey];
    }
  }
}

- (void)layout {
  [super layout];
  [CATransaction begin];
  [CATransaction setDisableActions:YES];
  const CGFloat width = MAX(0, NSWidth(self.bounds));
  const CGFloat height = MAX(0, NSHeight(self.bounds));
  _materialView.frame = NSMakeRect(0, 0, width, height);
  const CGFloat scale = self.window ? self.window.backingScaleFactor : 1;
  _materialView.layer.borderWidth = 1.0 / MAX(1.0, scale);
  CGPathRef shadow = radius::tearout::CreatePreviewRoundedRect(self.bounds, kPreviewOuterRadius);
  _shadowLayer.frame = self.bounds;
  _shadowLayer.shadowPath = shadow;
  CGPathRelease(shadow);
  // NSVisualEffectView's layer is unflipped; its child content explicitly
  // flips geometry. Equal insets are invariant under that conversion.
  _contentLayer.frame = CGRectMake(2, 2, MAX(0, width-4), MAX(0, height-4));
  _controlsLayer.frame = CGRectMake(6, height-9, 16, 4);
  for (NSUInteger index = 0; index < _controlDots.count; ++index) {
    _controlDots[index].frame = CGRectMake(index*6, 0, 4, 4);
  }
  const CGRect bounds = _contentLayer.bounds;
  const CGFloat left = _sidebar && !_contentPane ? 45 : 0;
  const CGFloat top = !_sidebar && !_contentPane ? 10 : 0;
  _imageViewport.frame = CGRectMake(left, top,
      MAX(0, CGRectGetWidth(bounds)-left), MAX(0, CGRectGetHeight(bounds)-top));
  const auto imageSize = radius::tearout::WidthFittedImageSize(
      _imageSize.width, _imageSize.height, CGRectGetWidth(_imageViewport.bounds));
  _imageLayer.frame = CGRectMake(0, 0, imageSize.width, imageSize.height);
  _silhouetteLayer.frame = bounds;
  CGMutablePathRef silhouette = CGPathCreateMutable();
  if (_sidebar) {
    radius::tearout::AddPreviewRoundedRect(silhouette, CGRectMake(2, 12, 40, 8), 2.5);
  } else {
    AddPreviewTabSilhouette(silhouette, CGRectMake(23, 1, 42, 9));
  }
  radius::tearout::AddPreviewRoundedRect(silhouette, _imageViewport.frame, kPreviewInnerRadius);
  _silhouetteLayer.path = silhouette;
  _silhouetteLayer.shadowPath = silhouette;
  CGPathRelease(silhouette);
  [CATransaction commit];
}
@end
