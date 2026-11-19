// NUX presentation of the existing import stream. Reuses its particle count,
// path offsets, phase/pulse functions and CA keyframes; no progress is simulated.
@interface RadiusNuxImportTransferView : ImportFlowAnimationView
@property(nonatomic, strong) NSImageView* sourceImageView;
@property(nonatomic, strong) NSImageView* destinationImageView;
- (BOOL)usesReducedMotion;
- (BOOL)hasFlowPresentation;
@end

@implementation RadiusNuxImportTransferView
- (instancetype)initWithFrame:(NSRect)frame {
  if ((self=[super initWithFrame:frame])) {
    self.layer.backgroundColor=NSColor.clearColor.CGColor;
    // Do not display the old poster, decorative badges or its white background.
    self.flowImage=nil; self.folderBadgeImage=nil; self.clockBadgeImage=nil;
    _sourceImageView=[[RadiusSettingsOnboardingIconView alloc] initWithFrame:NSZeroRect];
    _destinationImageView=[[RadiusSettingsOnboardingIconView alloc] initWithFrame:NSZeroRect];
    _destinationImageView.image=RadiusSettingsNuxAppIcon();
    for(NSImageView* image in @[_sourceImageView,_destinationImageView]) {
      image.imageScaling=NSImageScaleProportionallyUpOrDown;
      image.accessibilityElement=NO;
      [self addSubview:image];
    }
    self.accessibilityElement=YES;
    self.accessibilityRole=NSAccessibilityProgressIndicatorRole;
    self.identifier=@"nux-import-transfer";
    [NSWorkspace.sharedWorkspace.notificationCenter addObserver:self
      selector:@selector(motionPreferenceChanged:)
      name:NSWorkspaceAccessibilityDisplayOptionsDidChangeNotification object:nil];
    [self updateFlowDotLayerGeometry];
  }
  return self;
}

- (void)installBadgeForegroundLayers {} // No clock/folder decoration in NUX.
- (void)installRadiusIconForegroundLayer {} // Use the actual app icon, not the poster crop.
- (void)drawRect:(NSRect)dirtyRect {} // AppKit image views + the original particle layers only.
- (void)setBrowserIcon:(NSImage*)icon {
  [super setBrowserIcon:icon]; self.sourceImageView.image=icon;
}
- (BOOL)usesReducedMotion { return NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion; }
- (BOOL)hasFlowPresentation { return self.window!=nil && !self.hiddenOrHasHiddenAncestor; }

- (CGFloat)iconSize {
  // Progress is a hero illustration: 50% larger than the selector, while
  // retaining room for the stream in compact layouts.
  return MAX(0,MIN(RadiusSettingsOnboardingIconSize*1.5,MIN(NSWidth(self.bounds)*0.30,NSHeight(self.bounds))));
}
- (NSRect)sourceIconFrame {
  CGFloat size=[self iconSize];
  return NSMakeRect(NSMinX(self.bounds)+8,NSMidY(self.bounds)-size/2,size,size);
}
- (NSRect)destinationIconFrame {
  NSRect source=[self sourceIconFrame];
  return NSMakeRect(NSMaxX(self.bounds)-8-NSWidth(source),NSMinY(source),NSWidth(source),NSHeight(source));
}

- (NSPoint)flowDotCenterForProgress:(CGFloat)progress index:(NSUInteger)index
                        destination:(NSRect)destination scaleX:(CGFloat)scaleX scaleY:(CGFloat)scaleY {
  // Rotate the original vertical stream into the space between the two icons.
  // Keep its actual lane offsets and per-dot jitter rather than inventing a path.
  NSPoint point=ImportFlowLayerSourcePoint(progress,index);
  CGFloat start=NSMaxY(ImportFlowBrowserIconSourceRect());
  CGFloat span=ImportFlowStreamDestinationY()-start;
  CGFloat phase=MAX(0,MIN(1,(point.y-start)/span));
  CGFloat leading=NSMaxX([self sourceIconFrame])+16;
  CGFloat trailing=NSMinX([self destinationIconFrame])-16;
  return NSMakePoint(leading+phase*MAX(0,trailing-leading),
    NSMidY(self.bounds)+(point.x-NSMidX(ImportFlowBrowserIconSourceRect())));
}

- (void)updateFlowDotLayerGeometry {
  [self installFlowDotLayers];
  [CATransaction begin]; [CATransaction setDisableActions:YES];
  self.sourceImageView.frame=[self sourceIconFrame];
  self.destinationImageView.frame=[self destinationIconFrame];
  CGFloat scale=MIN(1,MAX(0,NSWidth(self.bounds)/600));
  CGFloat radius=kImportFlowMaximumDotRadius*scale;
  for(NSUInteger index=0;index<self.flowDotLayers.count;index++) {
    CALayer* dot=self.flowDotLayers[index];
    CGFloat progress=ImportFlowDotPhaseOffset(index);
    dot.backgroundColor=NSColor.systemBlueColor.CGColor;
    dot.shadowOpacity=0;
    dot.bounds=CGRectMake(0,0,radius*2,radius*2); dot.cornerRadius=radius;
    dot.position=[self flowDotCenterForProgress:progress index:index destination:self.bounds scaleX:scale scaleY:scale];
    dot.opacity=0.34+0.52*ImportFlowDotPulse(progress);
    dot.hidden=NSIsEmptyRect(self.bounds);
  }
  [CATransaction commit];
}

- (void)restartFlowDotAnimations {
  for(CALayer* dot in self.flowDotLayers) [dot removeAnimationForKey:@"import-flow-dot"];
  if(!self.flowAnimationsRunning || [self usesReducedMotion] || ![self hasFlowPresentation] || NSIsEmptyRect(self.bounds))return;
  // This is continuous, indeterminate activity, not an interaction transition.
  // Preserve the existing ~3.92s repeating keyframe group (four flow cycles).
  // No new short interaction timing is introduced; those remain on the shared 80ms token.
  for(NSUInteger index=0;index<self.flowDotLayers.count;index++) {
    [self.flowDotLayers[index] addAnimation:[self flowDotAnimationForIndex:index
      destination:self.bounds scaleX:1 scaleY:1] forKey:@"import-flow-dot"];
  }
}
- (void)motionPreferenceChanged:(NSNotification*)notification {
  [self updateFlowDotLayerGeometry]; [self restartFlowDotAnimations];
}
- (void)viewDidHide {
  [super viewDidHide];
  for(CALayer* dot in self.flowDotLayers) [dot removeAnimationForKey:@"import-flow-dot"];
}
- (void)viewDidUnhide { [super viewDidUnhide]; [self restartFlowDotAnimations]; }
- (void)viewDidChangeEffectiveAppearance { [super viewDidChangeEffectiveAppearance]; [self updateFlowDotLayerGeometry]; }
- (void)dealloc { [NSWorkspace.sharedWorkspace.notificationCenter removeObserver:self]; }
@end

ImportFlowAnimationView* RadiusNuxImportTransferCreate(NSRect frame, NSImage* sourceIcon, NSString* title) {
  RadiusNuxImportTransferView* view=[[RadiusNuxImportTransferView alloc] initWithFrame:frame];
  view.browserIcon=sourceIcon; view.accessibilityLabel=title;
  return view;
}
