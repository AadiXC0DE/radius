#pragma mark - Browser Import Progress Hero

static NSSize BrowserImportImageSourceSize(NSImage* image) {
  if (!image) return NSMakeSize(0.0, 0.0);

  for (NSImageRep* representation in image.representations) {
    if (representation.pixelsWide > 0 && representation.pixelsHigh > 0) {
      return NSMakeSize((CGFloat)representation.pixelsWide, (CGFloat)representation.pixelsHigh);
    }
  }

  NSRect imageRect = NSMakeRect(0.0, 0.0, image.size.width, image.size.height);
  CGImageRef imageRef = [image CGImageForProposedRect:&imageRect context:nil hints:nil];
  if (imageRef) {
    return NSMakeSize((CGFloat)CGImageGetWidth(imageRef), (CGFloat)CGImageGetHeight(imageRef));
  }

  return image.size;
}

@interface ImportFlowAnimationView : NSView
@property(nonatomic, strong) NSImage* browserIcon;
@property(nonatomic, strong) NSImage* flowImage;
@property(nonatomic, strong) NSImage* folderBadgeImage;
@property(nonatomic, strong) NSImage* clockBadgeImage;
@property(nonatomic, strong) NSMutableArray<CALayer*>* flowDotLayers;
@property(nonatomic, strong) CALayer* folderBadgeForegroundLayer;
@property(nonatomic, strong) CALayer* clockBadgeForegroundLayer;
@property(nonatomic, strong) CALayer* radiusIconForegroundLayer;
@property(nonatomic, assign) BOOL flowAnimationsRunning;
@property(nonatomic, assign) NSUInteger debugGeometryLogCount;
- (void)startAnimation;
- (void)stopAnimation;
@end

@implementation ImportFlowAnimationView

- (BOOL)isFlipped { return YES; }

- (instancetype)initWithFrame:(NSRect)frame {
  self = [super initWithFrame:frame];
  if (!self) return nil;
  self.wantsLayer = YES;
  self.layer.backgroundColor = NSColor.whiteColor.CGColor;
  self.layer.masksToBounds = YES;
  NSString* flowImagePath = SettingsAssetPath(@"settings/browser-import/password-import-flow.png");
  NSString* folderBadgePath = SettingsAssetPath(@"settings/browser-import/import-flow-folder-badge.png");
  NSString* clockBadgePath = SettingsAssetPath(@"settings/browser-import/import-flow-clock-badge.png");
  self.flowImage = flowImagePath ? [[NSImage alloc] initWithContentsOfFile:flowImagePath] : nil;
  self.folderBadgeImage = folderBadgePath ? [[NSImage alloc] initWithContentsOfFile:folderBadgePath] : nil;
  self.clockBadgeImage = clockBadgePath ? [[NSImage alloc] initWithContentsOfFile:clockBadgePath] : nil;
  BrowserImportFlowDebugLog(@"assets flow=%@ size=%@ folder=%@ size=%@ clock=%@ size=%@",
                            flowImagePath ?: @"(missing)",
                            self.flowImage ? NSStringFromSize(self.flowImage.size) : @"(nil)",
                            folderBadgePath ?: @"(missing)",
                            self.folderBadgeImage ? NSStringFromSize(self.folderBadgeImage.size) : @"(nil)",
                            clockBadgePath ?: @"(missing)",
                            self.clockBadgeImage ? NSStringFromSize(self.clockBadgeImage.size) : @"(nil)");
  [self installFlowDotLayers];
  [self installBadgeForegroundLayers];
  [self installRadiusIconForegroundLayer];
  [self startAnimation];
  return self;
}

- (NSSize)flowImageSourceSize {
  return BrowserImportImageSourceSize(self.flowImage);
}

- (void)setBrowserIcon:(NSImage*)browserIcon {
  _browserIcon = browserIcon;
  [self updateFlowDotLayerGeometry];
  [self setNeedsDisplay:YES];
}

- (void)startAnimation {
  if (self.flowAnimationsRunning) return;
  self.flowAnimationsRunning = YES;
  [self updateFlowDotLayerGeometry];
  [self restartFlowDotAnimations];
}

- (void)layout {
  [super layout];
  [self updateFlowDotLayerGeometry];
  if (self.flowAnimationsRunning) {
    [self restartFlowDotAnimations];
  }
}

- (void)viewDidMoveToWindow {
  [super viewDidMoveToWindow];
  [self updateFlowDotLayerGeometry];
  if (self.flowAnimationsRunning) {
    [self restartFlowDotAnimations];
  }
}

- (void)installFlowDotLayers {
  if (self.flowDotLayers.count == kImportFlowDotCount) return;
  self.flowDotLayers = [NSMutableArray arrayWithCapacity:kImportFlowDotCount];
  for (NSUInteger index = 0; index < kImportFlowDotCount; index++) {
    CALayer* dotLayer = [CALayer layer];
    dotLayer.backgroundColor = NSColor.whiteColor.CGColor;
    dotLayer.shadowColor = NSColor.whiteColor.CGColor;
    dotLayer.shadowOpacity = 0.55;
    dotLayer.shadowRadius = 5.0;
    dotLayer.shadowOffset = CGSizeZero;
    dotLayer.zPosition = 1.0;
    dotLayer.actions = @{
      @"bounds": [NSNull null],
      @"cornerRadius": [NSNull null],
      @"hidden": [NSNull null],
      @"opacity": [NSNull null],
      @"position": [NSNull null],
      @"shadowPath": [NSNull null],
      @"transform": [NSNull null],
    };
    [self.layer addSublayer:dotLayer];
    [self.flowDotLayers addObject:dotLayer];
  }
}

- (void)installRadiusIconForegroundLayer {
  if (self.radiusIconForegroundLayer) return;
  self.radiusIconForegroundLayer = [CALayer layer];
  self.radiusIconForegroundLayer.zPosition = 2.0;
  self.radiusIconForegroundLayer.masksToBounds = YES;
  self.radiusIconForegroundLayer.contentsGravity = kCAGravityResize;
  self.radiusIconForegroundLayer.actions = @{
    @"bounds": [NSNull null],
    @"cornerRadius": [NSNull null],
    @"contents": [NSNull null],
    @"contentsRect": [NSNull null],
    @"hidden": [NSNull null],
    @"position": [NSNull null],
  };
  [self.layer addSublayer:self.radiusIconForegroundLayer];
}

- (CALayer*)foregroundImageLayerWithZPosition:(CGFloat)zPosition {
  CALayer* imageLayer = [CALayer layer];
  imageLayer.zPosition = zPosition;
  imageLayer.masksToBounds = YES;
  imageLayer.contentsGravity = kCAGravityResize;
  imageLayer.minificationFilter = kCAFilterTrilinear;
  imageLayer.magnificationFilter = kCAFilterLinear;
  imageLayer.actions = @{
    @"borderColor": [NSNull null],
    @"borderWidth": [NSNull null],
    @"bounds": [NSNull null],
    @"cornerRadius": [NSNull null],
    @"contents": [NSNull null],
    @"contentsGravity": [NSNull null],
    @"contentsRect": [NSNull null],
    @"hidden": [NSNull null],
    @"opacity": [NSNull null],
    @"position": [NSNull null],
  };
  [self.layer addSublayer:imageLayer];
  return imageLayer;
}

- (NSRect)browserIconDestinationRectForDestination:(NSRect)destination
                                          scaleX:(CGFloat)scaleX
                                          scaleY:(CGFloat)scaleY {
  NSRect iconSlotSourceRect = ImportFlowBrowserIconSlotSourceRect();
  return [self flowDestinationRectForSourceRect:iconSlotSourceRect
                                    destination:destination
                                         scaleX:scaleX
                                         scaleY:scaleY];
}

- (void)drawBrowserIconInDestination:(NSRect)destination {
  if (!self.flowImage || NSIsEmptyRect(destination)) return;

  NSSize sourceSize = [self flowImageSourceSize];
  if (sourceSize.width <= 0.0 || sourceSize.height <= 0.0) return;

  CGFloat scaleX = NSWidth(destination) / kImportFlowDesignWidth;
  CGFloat scaleY = NSHeight(destination) / kImportFlowDesignHeight;
  NSRect tileFrame = [self flowDestinationRectForSourceRect:ImportFlowBrowserIconSourceRect()
                                                destination:destination
                                                     scaleX:scaleX
                                                     scaleY:scaleY];
  NSRect iconFrame = [self browserIconDestinationRectForDestination:destination
                                                             scaleX:scaleX
                                                             scaleY:scaleY];
  BOOL hasIcon = self.browserIcon != nil;

  if (BrowserImportFlowDebugEnabled() && self.debugGeometryLogCount < 12) {
    self.debugGeometryLogCount += 1;
    BrowserImportFlowDebugLog(@"draw icon geometry #%lu bounds=%@ destination=%@ scale=(%.4f, %.4f) tileFrame=%@ iconFrame=%@ iconCenter=(%.1f, %.1f) hasIcon=%d iconSize=%@",
                              (unsigned long)self.debugGeometryLogCount,
                              NSStringFromRect(self.bounds),
                              NSStringFromRect(destination),
                              scaleX,
                              scaleY,
                              NSStringFromRect(tileFrame),
                              NSStringFromRect(iconFrame),
                              NSMidX(iconFrame),
                              NSMidY(iconFrame),
                              hasIcon,
                              hasIcon ? NSStringFromSize(self.browserIcon.size) : @"(nil)");
  }

  NSGraphicsContext* context = NSGraphicsContext.currentContext;
  if (hasIcon) {
    NSImageInterpolation previousInterpolation = context.imageInterpolation;
    context.imageInterpolation = NSImageInterpolationHigh;
    [NSGraphicsContext saveGraphicsState];
    NSBezierPath* clipPath = [NSBezierPath bezierPathWithRoundedRect:iconFrame
                                                             xRadius:NSWidth(iconFrame) / 2.0
                                                             yRadius:NSHeight(iconFrame) / 2.0];
    [clipPath addClip];
    [self.browserIcon drawInRect:iconFrame
                        fromRect:NSZeroRect
                       operation:NSCompositingOperationSourceOver
                        fraction:1.0
                  respectFlipped:YES
                           hints:@{ NSImageHintInterpolation: @(NSImageInterpolationHigh) }];
    [NSGraphicsContext restoreGraphicsState];
    context.imageInterpolation = previousInterpolation;
  }

  if (BrowserImportFlowDebugEnabled()) {
    [[NSColor colorWithCalibratedRed:1.0 green:0.0 blue:0.0 alpha:0.92] setStroke];
    NSBezierPath* tilePath = [NSBezierPath bezierPathWithRoundedRect:tileFrame
                                                            xRadius:ImportFlowBrowserIconCornerRadius() * ((scaleX + scaleY) / 2.0)
                                                            yRadius:ImportFlowBrowserIconCornerRadius() * ((scaleX + scaleY) / 2.0)];
    tilePath.lineWidth = 2.0;
    [tilePath stroke];
    [[NSColor colorWithCalibratedRed:0.0 green:0.85 blue:0.15 alpha:0.95] setStroke];
    NSBezierPath* iconPath = [NSBezierPath bezierPathWithOvalInRect:iconFrame];
    iconPath.lineWidth = 2.0;
    [iconPath stroke];
  }
}

- (void)installBadgeForegroundLayers {
  if (!self.folderBadgeForegroundLayer) {
    self.folderBadgeForegroundLayer = [self foregroundImageLayerWithZPosition:2.5];
    self.folderBadgeForegroundLayer.contentsGravity = kCAGravityResizeAspect;
  }
  if (!self.clockBadgeForegroundLayer) {
    self.clockBadgeForegroundLayer = [self foregroundImageLayerWithZPosition:2.5];
    self.clockBadgeForegroundLayer.contentsGravity = kCAGravityResizeAspect;
  }
}

- (NSRect)flowImageDestinationForBounds:(NSRect)bounds {
  NSSize sourceSize = [self flowImageSourceSize];
  if (!self.flowImage || sourceSize.width <= 0.0 || sourceSize.height <= 0.0) return NSZeroRect;
  return AspectFillRect(sourceSize, bounds);
}

- (NSRect)flowDestinationRectForSourceRect:(NSRect)sourceRect
                               destination:(NSRect)destination
                                    scaleX:(CGFloat)scaleX
                                    scaleY:(CGFloat)scaleY {
  return NSMakeRect(
    NSMinX(destination) + NSMinX(sourceRect) * scaleX,
    NSMinY(destination) + NSMinY(sourceRect) * scaleY,
    NSWidth(sourceRect) * scaleX,
    NSHeight(sourceRect) * scaleY
  );
}

- (void)updateBadgeForegroundLayer:(CALayer*)layer
                              image:(NSImage*)image
                         sourceRect:(NSRect)sourceRect
                        destination:(NSRect)destination
                             scaleX:(CGFloat)scaleX
                             scaleY:(CGFloat)scaleY
                       backingScale:(CGFloat)backingScale
                       hasFlowImage:(BOOL)hasFlowImage {
  layer.hidden = !hasFlowImage || !image;
  if (layer.hidden) return;

  NSRect layerFrame = [self flowDestinationRectForSourceRect:sourceRect
                                                 destination:destination
                                                      scaleX:scaleX
                                                      scaleY:scaleY];
  NSRect imageRect = NSMakeRect(0, 0, image.size.width, image.size.height);
  CGImageRef imageRef = [image CGImageForProposedRect:&imageRect context:nil hints:nil];
  layer.frame = layerFrame;
  layer.contentsScale = backingScale;
  layer.contents = imageRef ? (__bridge id)imageRef : nil;
  layer.contentsRect = CGRectMake(0.0, 0.0, 1.0, 1.0);
  layer.opacity = kImportFlowBadgeForegroundOpacity;
}

- (void)updateRadiusIconForegroundLayerWithDestination:(NSRect)destination
                                             scaleX:(CGFloat)scaleX
                                             scaleY:(CGFloat)scaleY
                                       backingScale:(CGFloat)backingScale
                                       hasFlowImage:(BOOL)hasFlowImage {
  [self installRadiusIconForegroundLayer];
  self.radiusIconForegroundLayer.hidden = !hasFlowImage;
  if (!hasFlowImage) return;
  NSSize sourceSize = [self flowImageSourceSize];
  if (sourceSize.width <= 0.0 || sourceSize.height <= 0.0) return;

  NSRect sourceRect = ImportFlowRadiusIconSourceRect();
  NSRect layerFrame = [self flowDestinationRectForSourceRect:sourceRect
                                                 destination:destination
                                                      scaleX:scaleX
                                                      scaleY:scaleY];
  NSRect imageRect = NSMakeRect(0, 0, self.flowImage.size.width, self.flowImage.size.height);
  CGImageRef flowImageRef = [self.flowImage CGImageForProposedRect:&imageRect context:nil hints:nil];
  self.radiusIconForegroundLayer.frame = layerFrame;
  self.radiusIconForegroundLayer.contentsScale = backingScale;
  self.radiusIconForegroundLayer.contents = flowImageRef ? (__bridge id)flowImageRef : nil;
  self.radiusIconForegroundLayer.cornerRadius = ImportFlowRadiusIconCornerRadius() * ((scaleX + scaleY) / 2.0);
  self.radiusIconForegroundLayer.contentsRect = CGRectMake(
    NSMinX(sourceRect) / kImportFlowDesignWidth,
    NSMinY(sourceRect) / kImportFlowDesignHeight,
    NSWidth(sourceRect) / kImportFlowDesignWidth,
    NSHeight(sourceRect) / kImportFlowDesignHeight
  );
}

- (NSPoint)flowDotCenterForProgress:(CGFloat)progress
                              index:(NSUInteger)index
                        destination:(NSRect)destination
                             scaleX:(CGFloat)scaleX
                             scaleY:(CGFloat)scaleY {
  NSPoint sourcePoint = ImportFlowLayerSourcePoint(progress, index);
  return NSMakePoint(
    NSMinX(destination) + sourcePoint.x * scaleX,
    NSMinY(destination) + sourcePoint.y * scaleY
  );
}

- (void)updateFlowDotLayerGeometry {
  [self installFlowDotLayers];
  [self installBadgeForegroundLayers];
  [self installRadiusIconForegroundLayer];

  NSRect bounds = self.bounds;
  NSRect destination = [self flowImageDestinationForBounds:bounds];
  NSSize sourceSize = [self flowImageSourceSize];
  BOOL hasFlowImage = self.flowImage && !NSIsEmptyRect(destination) && sourceSize.width > 0.0 && sourceSize.height > 0.0;
  CGFloat scaleX = hasFlowImage ? NSWidth(destination) / kImportFlowDesignWidth : 1.0;
  CGFloat scaleY = hasFlowImage ? NSHeight(destination) / kImportFlowDesignHeight : 1.0;
  CGFloat averageScale = (scaleX + scaleY) / 2.0;
  CGFloat maxRadius = kImportFlowMaximumDotRadius * averageScale;
  CGFloat backingScale = self.window.backingScaleFactor;
  if (backingScale <= 0) backingScale = NSScreen.mainScreen.backingScaleFactor;
  if (backingScale <= 0) backingScale = 1.0;

  [CATransaction begin];
  [CATransaction setDisableActions:YES];
  [self updateBadgeForegroundLayer:self.folderBadgeForegroundLayer
                              image:self.folderBadgeImage
                         sourceRect:ImportFlowFolderBadgeSourceRect()
                        destination:destination
                             scaleX:scaleX
                             scaleY:scaleY
                       backingScale:backingScale
                       hasFlowImage:hasFlowImage];
  [self updateBadgeForegroundLayer:self.clockBadgeForegroundLayer
                              image:self.clockBadgeImage
                         sourceRect:ImportFlowClockBadgeSourceRect()
                        destination:destination
                             scaleX:scaleX
                             scaleY:scaleY
                       backingScale:backingScale
                       hasFlowImage:hasFlowImage];
  [self updateRadiusIconForegroundLayerWithDestination:destination
                                             scaleX:scaleX
                                             scaleY:scaleY
                                       backingScale:backingScale
                                       hasFlowImage:hasFlowImage];
  for (NSUInteger index = 0; index < self.flowDotLayers.count; index++) {
    CALayer* dotLayer = self.flowDotLayers[index];
    dotLayer.hidden = !hasFlowImage;
    if (!hasFlowImage) continue;

    CGFloat phaseOffset = ImportFlowDotPhaseOffset(index);
    CGFloat clampedPulse = ImportFlowDotPulse(phaseOffset);
    CGFloat alpha = 0.34 + clampedPulse * 0.52;
    NSPoint dotCenter = [self flowDotCenterForProgress:phaseOffset
                                                 index:index
                                           destination:destination
                                                scaleX:scaleX
                                                scaleY:scaleY];
    dotLayer.bounds = NSMakeRect(0, 0, maxRadius * 2.0, maxRadius * 2.0);
    dotLayer.cornerRadius = maxRadius;
    dotLayer.contentsScale = backingScale;
    dotLayer.opacity = alpha;
    dotLayer.position = dotCenter;
    CGRect shadowBounds = CGRectMake(0, 0, maxRadius * 2.0, maxRadius * 2.0);
    CGPathRef dotShadowPath = CGPathCreateWithEllipseInRect(shadowBounds, nullptr);
    dotLayer.shadowPath = dotShadowPath;
    CGPathRelease(dotShadowPath);
  }
  [CATransaction commit];
}

- (CAAnimationGroup*)flowDotAnimationForIndex:(NSUInteger)index
                                  destination:(NSRect)destination
                                       scaleX:(CGFloat)scaleX
                                       scaleY:(CGFloat)scaleY {
  NSMutableArray<NSValue*>* positionValues = [NSMutableArray arrayWithCapacity:kImportFlowKeyframeCount];
  NSMutableArray<NSNumber*>* opacityValues = [NSMutableArray arrayWithCapacity:kImportFlowKeyframeCount];
  NSMutableArray<NSNumber*>* scaleValues = [NSMutableArray arrayWithCapacity:kImportFlowKeyframeCount];
  NSMutableArray<NSNumber*>* keyTimes = [NSMutableArray arrayWithCapacity:kImportFlowKeyframeCount];
  NSMutableArray<CAMediaTimingFunction*>* timingFunctions = [NSMutableArray arrayWithCapacity:kImportFlowKeyframeCount - 1];
  CGFloat phaseOffset = ImportFlowDotPhaseOffset(index);
  CGFloat cycleRate = ImportFlowDotCycleRate(index);

  for (NSUInteger frame = 0; frame < kImportFlowKeyframeCount; frame++) {
    CGFloat keyTime = (CGFloat)frame / (CGFloat)(kImportFlowKeyframeCount - 1);
    CGFloat phase = keyTime * kImportFlowAnimationCycleSpan;
    CGFloat progress = ImportFlowNormalizedPhase(phase * cycleRate + phaseOffset + ImportFlowDotPhaseWarp(keyTime, index));
    CGFloat clampedPulse = ImportFlowDotPulse(progress);
    CGFloat radius = 2.8 + clampedPulse * 2.0;
    CGFloat alpha = 0.34 + clampedPulse * 0.52;
    NSPoint dotCenter = [self flowDotCenterForProgress:progress
                                                 index:index
                                           destination:destination
                                                scaleX:scaleX
                                                scaleY:scaleY];
    [positionValues addObject:[NSValue valueWithPoint:dotCenter]];
    [opacityValues addObject:@(alpha)];
    [scaleValues addObject:@(radius / kImportFlowMaximumDotRadius)];
    [keyTimes addObject:@(keyTime)];
    if (frame + 1 < kImportFlowKeyframeCount) {
      [timingFunctions addObject:[CAMediaTimingFunction functionWithName:kCAMediaTimingFunctionLinear]];
    }
  }

  CGFloat duration = ImportFlowCycleDuration() * kImportFlowAnimationCycleSpan;

  CAKeyframeAnimation* positionAnimation = [CAKeyframeAnimation animationWithKeyPath:@"position"];
  positionAnimation.values = positionValues;
  positionAnimation.keyTimes = keyTimes;
  positionAnimation.timingFunctions = timingFunctions;
  positionAnimation.calculationMode = kCAAnimationLinear;
  positionAnimation.duration = duration;

  CAKeyframeAnimation* opacityAnimation = [CAKeyframeAnimation animationWithKeyPath:@"opacity"];
  opacityAnimation.values = opacityValues;
  opacityAnimation.keyTimes = keyTimes;
  opacityAnimation.timingFunctions = timingFunctions;
  opacityAnimation.calculationMode = kCAAnimationLinear;
  opacityAnimation.duration = duration;

  CAKeyframeAnimation* scaleAnimation = [CAKeyframeAnimation animationWithKeyPath:@"transform.scale"];
  scaleAnimation.values = scaleValues;
  scaleAnimation.keyTimes = keyTimes;
  scaleAnimation.timingFunctions = timingFunctions;
  scaleAnimation.calculationMode = kCAAnimationLinear;
  scaleAnimation.duration = duration;

  CAAnimationGroup* group = [CAAnimationGroup animation];
  group.animations = @[positionAnimation, opacityAnimation, scaleAnimation];
  group.duration = duration;
  group.repeatCount = HUGE_VALF;
  group.removedOnCompletion = NO;
  group.timingFunction = [CAMediaTimingFunction functionWithName:kCAMediaTimingFunctionLinear];
  return group;
}

- (void)restartFlowDotAnimations {
  NSRect destination = [self flowImageDestinationForBounds:self.bounds];
  if (!self.flowImage || NSIsEmptyRect(destination)) return;
  NSSize sourceSize = [self flowImageSourceSize];
  if (sourceSize.width <= 0.0 || sourceSize.height <= 0.0) return;
  CGFloat scaleX = NSWidth(destination) / kImportFlowDesignWidth;
  CGFloat scaleY = NSHeight(destination) / kImportFlowDesignHeight;

  for (NSUInteger index = 0; index < self.flowDotLayers.count; index++) {
    CALayer* dotLayer = self.flowDotLayers[index];
    [dotLayer removeAnimationForKey:@"import-flow-dot"];
    [dotLayer addAnimation:[self flowDotAnimationForIndex:index
                                              destination:destination
                                                   scaleX:scaleX
                                                   scaleY:scaleY]
                    forKey:@"import-flow-dot"];
  }
}

- (void)drawRect:(NSRect)dirtyRect {
  [super drawRect:dirtyRect];

  NSRect bounds = self.bounds;
  if (self.flowImage) {
    NSRect destination = [self flowImageDestinationForBounds:bounds];
    if (NSIsEmptyRect(destination)) return;
    NSDictionary* hints = @{ NSImageHintInterpolation: @(NSImageInterpolationHigh) };
    [self.flowImage drawInRect:destination
                       fromRect:NSZeroRect
                      operation:NSCompositingOperationSourceOver
                       fraction:1.0
                 respectFlipped:YES
                          hints:hints];
    [self drawBrowserIconInDestination:destination];
    return;
  }

  NSGradient* gradient = [[NSGradient alloc] initWithColorsAndLocations:
    HexColor(0xEFF5FF), 0.0,
    HexColor(0xFFF3BC), 0.42,
    HexColor(0xF6C9E6), 0.68,
    HexColor(0xDCE8FF), 1.0,
    nil];
  [gradient drawInRect:bounds angle:260.0];

  [[NSColor colorWithWhite:1.0 alpha:0.58] setFill];
  NSRect leftWash = NSMakeRect(0, 0, bounds.size.width * 0.42, bounds.size.height);
  NSBezierPath* washPath = [NSBezierPath bezierPathWithRect:leftWash];
  [washPath fill];

  CGFloat centerX = NSMidX(bounds);
  NSShadow* topShadow = [[NSShadow alloc] init];
  topShadow.shadowColor = [[NSColor blackColor] colorWithAlphaComponent:0.13];
  topShadow.shadowBlurRadius = 9.0;
  topShadow.shadowOffset = NSMakeSize(0, -2);
  [NSGraphicsContext saveGraphicsState];
  [topShadow set];
  [[NSColor whiteColor] setFill];
  NSBezierPath* targetPath = [NSBezierPath bezierPath];
  CGFloat topY = 108.0;
  [targetPath moveToPoint:NSMakePoint(centerX - 45.0, topY + 38.0)];
  [targetPath curveToPoint:NSMakePoint(centerX - 18.0, topY + 3.0)
             controlPoint1:NSMakePoint(centerX - 45.0, topY + 14.0)
             controlPoint2:NSMakePoint(centerX - 31.0, topY + 2.0)];
  [targetPath curveToPoint:NSMakePoint(centerX + 45.0, topY + 38.0)
             controlPoint1:NSMakePoint(centerX + 6.0, topY - 2.0)
             controlPoint2:NSMakePoint(centerX + 45.0, topY + 4.0)];
  [targetPath curveToPoint:NSMakePoint(centerX, topY + 78.0)
             controlPoint1:NSMakePoint(centerX + 45.0, topY + 61.0)
             controlPoint2:NSMakePoint(centerX + 25.0, topY + 78.0)];
  [targetPath curveToPoint:NSMakePoint(centerX - 45.0, topY + 38.0)
             controlPoint1:NSMakePoint(centerX - 25.0, topY + 78.0)
             controlPoint2:NSMakePoint(centerX - 45.0, topY + 61.0)];
  [targetPath closePath];
  [targetPath fill];
  [NSGraphicsContext restoreGraphicsState];

  if (self.browserIcon) {
    CGFloat iconSize = 74.0;
    NSRect iconRect = NSMakeRect(centerX - iconSize / 2.0, bounds.size.height - 94.0, iconSize, iconSize);
    NSDictionary* hints = @{ NSImageHintInterpolation: @(NSImageInterpolationHigh) };
    [self.browserIcon drawInRect:iconRect
                         fromRect:NSZeroRect
                        operation:NSCompositingOperationSourceOver
                         fraction:1.0
                   respectFlipped:YES
                            hints:hints];
  }
}

- (void)stopAnimation {
  self.flowAnimationsRunning = NO;
  for (CALayer* dotLayer in self.flowDotLayers) {
    [dotLayer removeAnimationForKey:@"import-flow-dot"];
  }
}

- (void)dealloc {
  [self stopAnimation];
}

@end
