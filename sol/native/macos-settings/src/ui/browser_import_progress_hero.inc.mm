#pragma mark - Browser Import Progress Hero

@interface ImportFlowAnimationView : NSView
@property(nonatomic, strong) NSImage* browserIcon;
@property(nonatomic, strong) NSImage* flowImage;
@property(nonatomic, strong) NSImage* folderBadgeImage;
@property(nonatomic, strong) NSImage* clockBadgeImage;
@property(nonatomic, strong) NSMutableArray<CALayer*>* flowDotLayers;
@property(nonatomic, strong) CALayer* browserTileForegroundLayer;
@property(nonatomic, strong) CALayer* browserIconForegroundLayer;
@property(nonatomic, strong) NSImageView* browserIconView;
@property(nonatomic, strong) CALayer* folderBadgeForegroundLayer;
@property(nonatomic, strong) CALayer* clockBadgeForegroundLayer;
@property(nonatomic, strong) CALayer* solIconForegroundLayer;
@property(nonatomic, assign) BOOL flowAnimationsRunning;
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
  self.flowImage = SettingsAssetImage(@"settings/browser-import/password-import-flow.png");
  self.folderBadgeImage = SettingsAssetImage(@"settings/browser-import/import-flow-folder-badge.png");
  self.clockBadgeImage = SettingsAssetImage(@"settings/browser-import/import-flow-clock-badge.png");
  [self installFlowDotLayers];
  [self installBrowserForegroundLayers];
  [self installBadgeForegroundLayers];
  [self installSolIconForegroundLayer];
  [self installBrowserIconView];
  [self startAnimation];
  return self;
}

- (void)setBrowserIcon:(NSImage*)browserIcon {
  _browserIcon = browserIcon;
  [self installBrowserIconView];
  self.browserIconView.image = browserIcon;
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

- (void)installSolIconForegroundLayer {
  if (self.solIconForegroundLayer) return;
  self.solIconForegroundLayer = [CALayer layer];
  self.solIconForegroundLayer.zPosition = 2.0;
  self.solIconForegroundLayer.masksToBounds = YES;
  self.solIconForegroundLayer.contentsGravity = kCAGravityResize;
  self.solIconForegroundLayer.actions = @{
    @"bounds": [NSNull null],
    @"cornerRadius": [NSNull null],
    @"contents": [NSNull null],
    @"contentsRect": [NSNull null],
    @"hidden": [NSNull null],
    @"position": [NSNull null],
  };
  [self.layer addSublayer:self.solIconForegroundLayer];
}

- (CALayer*)foregroundImageLayerWithZPosition:(CGFloat)zPosition {
  CALayer* imageLayer = [CALayer layer];
  imageLayer.zPosition = zPosition;
  imageLayer.masksToBounds = YES;
  imageLayer.contentsGravity = kCAGravityResize;
  imageLayer.minificationFilter = kCAFilterTrilinear;
  imageLayer.magnificationFilter = kCAFilterLinear;
  imageLayer.actions = @{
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

- (void)installBrowserIconView {
  if (self.browserIconView) return;
  self.browserIconView = [[NSImageView alloc] initWithFrame:NSZeroRect];
  self.browserIconView.imageScaling = NSImageScaleProportionallyUpOrDown;
  self.browserIconView.hidden = YES;
  self.browserIconView.wantsLayer = YES;
  self.browserIconView.layer.zPosition = 4.0;
  [self addSubview:self.browserIconView];
}

- (void)installBrowserForegroundLayers {
  if (!self.browserTileForegroundLayer) {
    self.browserTileForegroundLayer = [self foregroundImageLayerWithZPosition:2.0];
  }
  if (!self.browserIconForegroundLayer) {
    self.browserIconForegroundLayer = [self foregroundImageLayerWithZPosition:3.0];
    self.browserIconForegroundLayer.contentsGravity = kCAGravityResizeAspect;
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
  if (!self.flowImage) return NSZeroRect;
  return AspectFillRect(self.flowImage.size, bounds);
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

- (void)updateSolIconForegroundLayerWithDestination:(NSRect)destination
                                             scaleX:(CGFloat)scaleX
                                             scaleY:(CGFloat)scaleY
                                       backingScale:(CGFloat)backingScale
                                       hasFlowImage:(BOOL)hasFlowImage {
  [self installSolIconForegroundLayer];
  self.solIconForegroundLayer.hidden = !hasFlowImage;
  if (!hasFlowImage) return;

  NSRect sourceRect = ImportFlowSolIconSourceRect();
  NSRect layerFrame = [self flowDestinationRectForSourceRect:sourceRect
                                                 destination:destination
                                                      scaleX:scaleX
                                                      scaleY:scaleY];
  NSRect imageRect = NSMakeRect(0, 0, self.flowImage.size.width, self.flowImage.size.height);
  CGImageRef flowImageRef = [self.flowImage CGImageForProposedRect:&imageRect context:nil hints:nil];
  self.solIconForegroundLayer.frame = layerFrame;
  self.solIconForegroundLayer.contentsScale = backingScale;
  self.solIconForegroundLayer.contents = flowImageRef ? (__bridge id)flowImageRef : nil;
  self.solIconForegroundLayer.cornerRadius = ImportFlowSolIconCornerRadius() * ((scaleX + scaleY) / 2.0);
  self.solIconForegroundLayer.contentsRect = CGRectMake(
    NSMinX(sourceRect) / self.flowImage.size.width,
    NSMinY(sourceRect) / self.flowImage.size.height,
    NSWidth(sourceRect) / self.flowImage.size.width,
    NSHeight(sourceRect) / self.flowImage.size.height
  );
}

- (void)updateBrowserForegroundLayersWithDestination:(NSRect)destination
                                             scaleX:(CGFloat)scaleX
                                             scaleY:(CGFloat)scaleY
                                       backingScale:(CGFloat)backingScale
                                       hasFlowImage:(BOOL)hasFlowImage {
  [self installBrowserForegroundLayers];
  [self installBrowserIconView];
  self.browserTileForegroundLayer.hidden = !hasFlowImage;
  self.browserIconForegroundLayer.hidden = YES;
  self.browserIconView.hidden = !hasFlowImage || !self.browserIcon;
  if (!hasFlowImage) return;

  NSRect imageRect = NSMakeRect(0, 0, self.flowImage.size.width, self.flowImage.size.height);
  CGImageRef flowImageRef = [self.flowImage CGImageForProposedRect:&imageRect context:nil hints:nil];
  NSRect tileSourceRect = ImportFlowBrowserIconSourceRect();
  NSRect tileFrame = [self flowDestinationRectForSourceRect:tileSourceRect
                                                destination:destination
                                                     scaleX:scaleX
                                                     scaleY:scaleY];
  self.browserTileForegroundLayer.frame = tileFrame;
  self.browserTileForegroundLayer.contentsScale = backingScale;
  self.browserTileForegroundLayer.contents = flowImageRef ? (__bridge id)flowImageRef : nil;
  self.browserTileForegroundLayer.cornerRadius = ImportFlowBrowserIconCornerRadius() * ((scaleX + scaleY) / 2.0);
  self.browserTileForegroundLayer.contentsRect = CGRectMake(
    NSMinX(tileSourceRect) / self.flowImage.size.width,
    NSMinY(tileSourceRect) / self.flowImage.size.height,
    NSWidth(tileSourceRect) / self.flowImage.size.width,
    NSHeight(tileSourceRect) / self.flowImage.size.height
  );

  if (!self.browserIcon) return;

  NSRect iconSlotSourceRect = ImportFlowBrowserIconSlotSourceRect();
  NSRect iconFrame = [self flowDestinationRectForSourceRect:iconSlotSourceRect
                                                destination:destination
                                                     scaleX:scaleX
                                                     scaleY:scaleY];
  self.browserIconView.frame = iconFrame;
  self.browserIconView.layer.contentsScale = backingScale;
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
  [self installSolIconForegroundLayer];

  NSRect bounds = self.bounds;
  NSRect destination = [self flowImageDestinationForBounds:bounds];
  BOOL hasFlowImage = self.flowImage && !NSIsEmptyRect(destination);
  CGFloat scaleX = hasFlowImage ? NSWidth(destination) / self.flowImage.size.width : 1.0;
  CGFloat scaleY = hasFlowImage ? NSHeight(destination) / self.flowImage.size.height : 1.0;
  CGFloat averageScale = (scaleX + scaleY) / 2.0;
  CGFloat maxRadius = kImportFlowMaximumDotRadius * averageScale;
  CGFloat backingScale = self.window.backingScaleFactor;
  if (backingScale <= 0) backingScale = NSScreen.mainScreen.backingScaleFactor;
  if (backingScale <= 0) backingScale = 1.0;

  [CATransaction begin];
  [CATransaction setDisableActions:YES];
  [self updateBrowserForegroundLayersWithDestination:destination
                                             scaleX:scaleX
                                             scaleY:scaleY
                                       backingScale:backingScale
                                       hasFlowImage:hasFlowImage];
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
  [self updateSolIconForegroundLayerWithDestination:destination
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
  CGFloat scaleX = NSWidth(destination) / self.flowImage.size.width;
  CGFloat scaleY = NSHeight(destination) / self.flowImage.size.height;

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
    NSRect destination = AspectFillRect(self.flowImage.size, bounds);
    NSDictionary* hints = @{ NSImageHintInterpolation: @(NSImageInterpolationHigh) };
    [self.flowImage drawInRect:destination
                       fromRect:NSZeroRect
                      operation:NSCompositingOperationSourceOver
                       fraction:1.0
                 respectFlipped:YES
                          hints:hints];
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
