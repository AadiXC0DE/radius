static NSImage* TintedTexturedAccountHeroAssetImage(NSString* fileName, NSColor* color, NSImage* texture) {
  NSImage* source = AccountHeroAssetImage(fileName);
  if (!source || source.size.width <= 0 || source.size.height <= 0) return nil;

  NSImage* image = [[NSImage alloc] initWithSize:source.size];
  [image lockFocus];

  NSRect bounds = NSMakeRect(0, 0, source.size.width, source.size.height);
  NSGraphicsContext* context = NSGraphicsContext.currentContext;
  NSImageInterpolation previousInterpolation = context.imageInterpolation;
  context.imageInterpolation = NSImageInterpolationHigh;
  [source drawInRect:bounds fromRect:NSZeroRect operation:NSCompositingOperationSourceOver fraction:1.0 respectFlipped:NO hints:nil];
  [color setFill];
  NSRectFillUsingOperation(bounds, NSCompositingOperationSourceIn);
  DrawAspectFillImage(texture, bounds, 0.22, NSCompositingOperationSourceAtop);
  [source drawInRect:bounds fromRect:NSZeroRect operation:NSCompositingOperationDestinationIn fraction:1.0 respectFlipped:NO hints:nil];
  context.imageInterpolation = previousInterpolation;

  [image unlockFocus];
  [image setTemplate:NO];
  return image;
}

static NSImage* AccountHeroImage(NSSize size) {
  NSImage* image = [[NSImage alloc] initWithSize:size];
  [image lockFocus];

  NSRect bounds = NSMakeRect(0, 0, size.width, size.height);
  NSBezierPath* cardPath = [NSBezierPath bezierPathWithRoundedRect:bounds xRadius:14.0 yRadius:14.0];
  [cardPath addClip];

  NSGradient* sky = [[NSGradient alloc] initWithColors:@[
    [NSColor colorWithCalibratedRed:0.42
                              green:0.60
                               blue:0.73
                              alpha:1.0],
    [NSColor colorWithCalibratedRed:0.34
                              green:0.52
                               blue:0.66
                              alpha:1.0],
  ]];
  [sky drawInBezierPath:cardPath angle:-90.0];

  NSImage* texture = AccountHeroAssetImage(@"cardboard-texture.png");
  DrawAspectFillImage(texture, bounds, 0.38, NSCompositingOperationMultiply);
  DrawAspectFillImage(texture, bounds, 0.08, NSCompositingOperationScreen);

  NSImage* mark = TintedTexturedAccountHeroAssetImage(
    @"secondary-logo.png",
    [NSColor colorWithCalibratedRed:0.96
                              green:0.93
                               blue:0.85
                              alpha:1.0],
    texture);
  CGFloat markSize = floor(MIN(NSWidth(bounds) * 0.72, NSHeight(bounds) * 0.42));
  NSString* tagline = @"Built for everyone.\nMade for you.";
  NSMutableParagraphStyle* taglineStyle = [[NSMutableParagraphStyle alloc] init];
  taglineStyle.alignment = NSTextAlignmentCenter;
  taglineStyle.lineSpacing = 3.0;
  CGFloat taglineFontSize = MAX(15.0, MIN(24.0, NSWidth(bounds) * 0.075));
  NSDictionary* taglineAttributes = @{
    NSFontAttributeName : [NSFont systemFontOfSize:taglineFontSize weight:NSFontWeightLight],
    NSForegroundColorAttributeName : [[NSColor whiteColor] colorWithAlphaComponent:0.74],
    NSParagraphStyleAttributeName : taglineStyle,
  };
  CGFloat taglineMaxWidth = NSWidth(bounds) - 48.0;
  NSRect taglineMeasured = [tagline boundingRectWithSize:NSMakeSize(taglineMaxWidth, 1000.0)
                                                 options:NSStringDrawingUsesLineFragmentOrigin
                                              attributes:taglineAttributes];
  CGFloat taglineHeight = ceil(NSHeight(taglineMeasured));
  CGFloat groupGap = MAX(24.0, MIN(34.0, NSHeight(bounds) * 0.085));
  CGFloat totalGroupHeight = markSize + groupGap + taglineHeight;
  CGFloat groupY = floor((NSHeight(bounds) - totalGroupHeight) / 2.0);
  CGFloat taglineY = MAX(28.0, groupY);
  NSRect markBounds = NSMakeRect(
    floor((NSWidth(bounds) - markSize) / 2.0),
    floor(taglineY + taglineHeight + groupGap),
    markSize,
    markSize);
  NSRect markRect = AspectFitRect(mark.size, markBounds);
  if (mark && !NSEqualRects(markRect, NSZeroRect)) {
    NSGraphicsContext* context = NSGraphicsContext.currentContext;
    NSImageInterpolation previousInterpolation = context.imageInterpolation;
    context.imageInterpolation = NSImageInterpolationHigh;
    [mark drawInRect:markRect fromRect:NSZeroRect operation:NSCompositingOperationSourceOver fraction:1.0 respectFlipped:NO hints:nil];
    context.imageInterpolation = previousInterpolation;
  }

  NSRect taglineRect = NSMakeRect(24.0, taglineY, taglineMaxWidth, taglineHeight + 2.0);
  [tagline drawInRect:taglineRect withAttributes:taglineAttributes];

  [[[NSColor whiteColor] colorWithAlphaComponent:0.07] setStroke];
  cardPath.lineWidth = 1.0;
  [cardPath stroke];

  [image unlockFocus];
  [image setTemplate:NO];
  return image;
}

@interface TiltAccountHeroImageView : NSImageView
@property(nonatomic, strong) NSTrackingArea* hoverTrackingArea;
@end

@implementation TiltAccountHeroImageView

- (instancetype)initWithFrame:(NSRect)frame {
  self = [super initWithFrame:frame];
  if (!self) return nil;
  self.wantsLayer = YES;
  self.layer.cornerRadius = 14.0;
  self.layer.masksToBounds = YES;
  self.layer.edgeAntialiasingMask = kCALayerLeftEdge | kCALayerRightEdge | kCALayerTopEdge | kCALayerBottomEdge;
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
  self.hoverTrackingArea = [[NSTrackingArea alloc]
    initWithRect:NSZeroRect
         options:(NSTrackingInVisibleRect |
                   NSTrackingActiveInActiveApp |
                   NSTrackingMouseEnteredAndExited |
                   NSTrackingMouseMoved)
           owner:self
        userInfo:nil];
  [self addTrackingArea:self.hoverTrackingArea];
}

- (void)applyTiltForPoint:(NSPoint)point animated:(BOOL)animated {
  if (!self.layer || NSWidth(self.bounds) <= 0 || NSHeight(self.bounds) <= 0) return;

  CGFloat normalizedX = ((point.x / NSWidth(self.bounds)) - 0.5) * 2.0;
  CGFloat normalizedY = ((point.y / NSHeight(self.bounds)) - 0.5) * 2.0;
  normalizedX = MAX(-1.0, MIN(1.0, normalizedX));
  normalizedY = MAX(-1.0, MIN(1.0, normalizedY));

  CGFloat maxTilt = 1.2 * (CGFloat)M_PI / 180.0;
  CATransform3D transform = CATransform3DIdentity;
  transform.m34 = -1.0 / 1800.0;
  transform = CATransform3DRotate(transform, -normalizedY * maxTilt, 1.0, 0.0, 0.0);
  transform = CATransform3DRotate(transform, normalizedX * maxTilt, 0.0, 1.0, 0.0);
  transform = CATransform3DScale(transform, 0.998, 0.998, 1.0);

  [CATransaction begin];
  [CATransaction setAnimationDuration:animated ? 0.22 : 0.14];
  [CATransaction setAnimationTimingFunction:[CAMediaTimingFunction functionWithName:kCAMediaTimingFunctionEaseInEaseOut]];
  self.layer.transform = transform;
  [CATransaction commit];
}

- (void)resetTiltAnimated:(BOOL)animated {
  if (!self.layer) return;
  [CATransaction begin];
  [CATransaction setAnimationDuration:animated ? 0.36 : 0.0];
  [CATransaction setAnimationTimingFunction:[CAMediaTimingFunction functionWithName:kCAMediaTimingFunctionEaseInEaseOut]];
  self.layer.transform = CATransform3DIdentity;
  [CATransaction commit];
}

- (void)mouseEntered:(NSEvent*)event {
  [self applyTiltForPoint:[self convertPoint:event.locationInWindow fromView:nil] animated:YES];
}

- (void)mouseMoved:(NSEvent*)event {
  [self applyTiltForPoint:[self convertPoint:event.locationInWindow fromView:nil] animated:NO];
}

- (void)mouseExited:(NSEvent*)event {
  (void)event;
  [self resetTiltAnimated:YES];
}

@end
