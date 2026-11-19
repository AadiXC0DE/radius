// Cobalt Enamel is the new default from afffb861e (#1107). This checkpoint
// predates its regenerated production export; the named asset is already the
// exact same blob and ships in both development and packaged asset roots.
static NSImage* RadiusSettingsNuxAppIcon(void) {
  return SettingsAssetImage(@"app-icons/cobalt.png");
}

static const CGFloat RadiusSettingsOnboardingIconSize = 84;
static void RadiusSettingsDrawOnboardingIcon(NSImage* image, NSRect rect, CGFloat opacity) {
  CGFloat scale=MIN(NSWidth(rect),NSHeight(rect))/RadiusSettingsOnboardingIconSize;
  [[NSColor.labelColor colorWithAlphaComponent:0.035] setFill];
  [[NSBezierPath bezierPathWithRoundedRect:rect xRadius:20*scale yRadius:20*scale] fill];
  [image drawInRect:NSInsetRect(rect,4*scale,4*scale) fromRect:NSZeroRect operation:NSCompositingOperationSourceOver
    fraction:opacity respectFlipped:YES hints:@{NSImageHintInterpolation:@(NSImageInterpolationHigh)}];
}

@interface RadiusSettingsOnboardingIconView : NSImageView
@end

// Choice semantics with the same neutral rounded surface and title layout as
// onboarding actions. Selection is local; only the footer Continue commits it.
@interface RadiusSettingsOnboardingChoiceButton : RadiusSettingsActionButton
@end
@implementation RadiusSettingsOnboardingChoiceButton
- (instancetype)initWithFrame:(NSRect)frame {
  self=[super initWithFrame:frame];if(!self)return nil;
  self.onboardingStyle=YES;
  self.font=[NSFont systemFontOfSize:13 weight:NSFontWeightMedium];
  self.accessibilityRole=NSAccessibilityRadioButtonRole;
  return self;
}
- (void)setState:(NSControlStateValue)state {
  BOOL changed=self.state!=state;
  [super setState:state];
  self.prominent=state==NSControlStateValueOn;
  self.accessibilityValue=self.prominent?@"Selected":@"Not selected";
  self.needsDisplay=YES;
  if(changed&&self.window.visible&&!NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion){
    self.wantsLayer=YES;CATransition* fade=[CATransition animation];
    fade.type=kCATransitionFade;fade.duration=RadiusInteractionDuration;
    [self.layer addAnimation:fade forKey:@"choice-selection"];
  }
}
- (void)drawRect:(NSRect)dirtyRect {
  BOOL selected=self.state==NSControlStateValueOn;
  BOOL dark=SettingsViewUsesDarkAppearance(self);
  NSBezierPath* surface=[NSBezierPath bezierPathWithRoundedRect:NSInsetRect(self.bounds,1,1) xRadius:8 yRadius:8];
  if(selected){
    [NSGraphicsContext saveGraphicsState];
    NSShadow* shadow=[NSShadow new];shadow.shadowColor=[NSColor.blackColor colorWithAlphaComponent:dark?0.16:0.09];
    shadow.shadowBlurRadius=3;shadow.shadowOffset=NSMakeSize(0,-1);[shadow set];
    [(dark?HexColor(0x414141):NSColor.whiteColor) setFill];[surface fill];
    [NSGraphicsContext restoreGraphicsState];
  }else if(self.enabled&&(self.hovered||self.highlighted)){
    [[NSColor.labelColor colorWithAlphaComponent:self.highlighted?0.08:0.035]setFill];[surface fill];
  }
  if((self.window.isKeyWindow&&self.window.firstResponder==self)||NSWorkspace.sharedWorkspace.accessibilityDisplayShouldIncreaseContrast){
    [[NSColor.labelColor colorWithAlphaComponent:0.35]setStroke];surface.lineWidth=1;[surface stroke];
  }
  NSColor* ink=self.enabled?(selected?NSColor.labelColor:NSColor.secondaryLabelColor):NSColor.disabledControlTextColor;
  NSDictionary* attributes=@{NSFontAttributeName:self.font,NSForegroundColorAttributeName:ink};
  NSSize size=[self.title sizeWithAttributes:attributes];
  CGFloat combined=size.width+22,x=floor((NSWidth(self.bounds)-combined)/2);
  if(selected){
    NSImage* check=RadiusSettingsControlImage([NSImage imageWithSystemSymbolName:@"checkmark" accessibilityDescription:nil],ink);
    [check drawInRect:NSMakeRect(x,NSMidY(self.bounds)-6,12,12) fromRect:NSZeroRect operation:NSCompositingOperationSourceOver fraction:1 respectFlipped:YES hints:nil];
  }
  [self.title drawAtPoint:NSMakePoint(x+22,floor(NSMidY(self.bounds)-size.height/2)) withAttributes:attributes];
}
@end

// A native still-life inspired by the empty pane's separately tilted objects,
// soft colored ground and depth. Browser marks remain distinct image assets;
// this is decorative artwork, never another browser selector or a system action.
@interface RadiusSettingsBrowserBloom : FlippedView
@property(nonatomic,strong) NSArray<NSImage*>* browserImages;
@property(nonatomic,strong) NSImage* radiusImage;
@end
@implementation RadiusSettingsBrowserBloom
- (instancetype)initWithFrame:(NSRect)frame {
  self=[super initWithFrame:frame];if(!self)return nil;
  NSMutableArray* images=[NSMutableArray array];
  for(NSString* browser in @[@"chrome",@"firefox",@"brave",@"dia",@"safari",@"arc"]){
    NSImage* image=SettingsAssetImage([NSString stringWithFormat:@"settings/browser-import/%@-logo.png",browser]);
    [images addObject:image?:[NSImage imageWithSystemSymbolName:@"globe" accessibilityDescription:nil]];
  }
  self.browserImages=images;self.radiusImage=RadiusSettingsNuxAppIcon();
  self.identifier=@"nux-default-browser-bloom";
  self.accessibilityElement=NO;
  return self;
}
- (void)drawRect:(NSRect)dirtyRect {
  CGFloat scale=MIN(NSWidth(self.bounds)/520,NSHeight(self.bounds)/280);
  if(scale<=0)return;
  [NSGraphicsContext saveGraphicsState];
  NSAffineTransform* scene=[NSAffineTransform transform];
  [scene translateXBy:(NSWidth(self.bounds)-520*scale)/2 yBy:(NSHeight(self.bounds)-280*scale)/2];
  [scene scaleBy:scale];[scene concat];
  BOOL dark=SettingsViewUsesDarkAppearance(self);
  NSColor* blue=[NSColor colorWithSRGBRed:0.28 green:0.48 blue:0.76 alpha:1];
  NSGradient* glow=[[NSGradient alloc] initWithColors:@[[blue colorWithAlphaComponent:dark?0.17:0.09],
    [blue colorWithAlphaComponent:0]]];
  [glow drawInBezierPath:[NSBezierPath bezierPathWithOvalInRect:NSMakeRect(58,2,404,274)] relativeCenterPosition:NSZeroPoint];
  NSArray* colors=@[NSColor.systemYellowColor,NSColor.systemOrangeColor,NSColor.systemRedColor,
    NSColor.systemPurpleColor,NSColor.systemCyanColor,NSColor.systemPinkColor];
  CGFloat xs[]={260,386,386,260,134,134},ys[]={40,88,194,242,194,88};
  CGFloat angles[]={-8,14,-10,8,-13,10};
  // Translucent petals bloom outward, behind each browser and the central icon.
  for(NSUInteger i=0;i<6;i++){
    [NSGraphicsContext saveGraphicsState];
    NSAffineTransform* petal=[NSAffineTransform transform];[petal translateXBy:260 yBy:142];
    [petal rotateByRadians:atan2(ys[i]-142,xs[i]-260)];[petal concat];
    NSBezierPath* shape=[NSBezierPath bezierPathWithRoundedRect:NSMakeRect(0,-43,154,86) xRadius:43 yRadius:43];
    NSGradient* tint=[[NSGradient alloc] initWithStartingColor:[colors[i] colorWithAlphaComponent:dark?0.17:0.12]
      endingColor:[colors[i] colorWithAlphaComponent:0.025]];
    [tint drawInBezierPath:shape angle:0];
    [NSGraphicsContext restoreGraphicsState];
  }
  for(NSUInteger i=0;i<7;i++){
    BOOL center=i==6;CGFloat side=center?132:72;
    NSImage* image=center?self.radiusImage:self.browserImages[i];
    [NSGraphicsContext saveGraphicsState];
    NSAffineTransform* pose=[NSAffineTransform transform];
    [pose translateXBy:center?260:xs[i] yBy:center?142:ys[i]];
    [pose rotateByDegrees:center?-7:angles[i]];[pose concat];
    NSRect tile=NSMakeRect(-side/2,-side/2,side,side);
    NSShadow* shadow=[NSShadow new];shadow.shadowColor=[[NSColor colorWithSRGBRed:0.15 green:0.24 blue:0.31 alpha:1] colorWithAlphaComponent:dark?0.35:0.18];
    shadow.shadowBlurRadius=center?15:8;shadow.shadowOffset=NSMakeSize(0,-(center?8:4));[shadow set];
    [(dark?[NSColor colorWithWhite:0.2 alpha:1]:NSColor.whiteColor) setFill];
    NSBezierPath* background=[NSBezierPath bezierPathWithRoundedRect:tile xRadius:center?30:19 yRadius:center?30:19];[background fill];
    [NSGraphicsContext restoreGraphicsState];
    [NSGraphicsContext saveGraphicsState];[pose concat];
    [image drawInRect:NSInsetRect(tile,center?3:8,center?3:8) fromRect:NSZeroRect operation:NSCompositingOperationSourceOver
      fraction:1 respectFlipped:YES hints:@{NSImageHintInterpolation:@(NSImageInterpolationHigh)}];
    [NSGraphicsContext restoreGraphicsState];
  }
  [NSGraphicsContext restoreGraphicsState];
}
- (void)viewDidChangeEffectiveAppearance {[super viewDidChangeEffectiveAppearance];self.needsDisplay=YES;}
- (void)setFrameSize:(NSSize)size {[super setFrameSize:size];self.needsDisplay=YES;}
- (NSView*)hitTest:(NSPoint)point {return nil;}
- (BOOL)acceptsFirstResponder {return NO;}
- (BOOL)canBecomeKeyView {return NO;}
- (NSArray*)accessibilityChildren {return @[];}
@end
@implementation RadiusSettingsOnboardingIconView
- (BOOL)isFlipped { return YES; }
- (void)drawRect:(NSRect)dirtyRect { RadiusSettingsDrawOnboardingIcon(self.image,self.bounds,1); }
- (void)viewDidChangeEffectiveAppearance { [super viewDidChangeEffectiveAppearance];self.needsDisplay=YES; }
@end

// Settings-owned icon choice used by onboarding agents and browser sources.
@interface RadiusSettingsConnectedBadge : FlippedView
@end
@implementation RadiusSettingsConnectedBadge
- (NSView*)hitTest:(NSPoint)point { return nil; }
- (BOOL)isAccessibilityElement { return NO; }
- (void)drawRect:(NSRect)dirtyRect {
  [NSColor.controlBackgroundColor setFill];
  [[NSBezierPath bezierPathWithOvalInRect:self.bounds] fill];
  NSRect circle=NSInsetRect(self.bounds,2,2);
  [NSColor.systemGreenColor setFill];
  [[NSBezierPath bezierPathWithOvalInRect:circle] fill];
  [RadiusSettingsControlImage([NSImage imageWithSystemSymbolName:@"checkmark" accessibilityDescription:nil],NSColor.whiteColor)
    drawInRect:NSInsetRect(circle,5,5) fromRect:NSZeroRect operation:NSCompositingOperationSourceOver
    fraction:1 respectFlipped:YES hints:nil];
}
- (void)viewDidChangeEffectiveAppearance { [super viewDidChangeEffectiveAppearance];self.needsDisplay=YES; }
@end

@interface RadiusSettingsOnboardingChoice : RadiusSettingsPreviewChoice
@property(nonatomic, copy) NSString* detail;
@property(nonatomic) BOOL connected;
@property(nonatomic) BOOL animatesAgentSelection;
@property(nonatomic,strong) CAShapeLayer* agentSelectionRing;
@property(nonatomic,strong) RadiusSettingsConnectedBadge* connectedBadge;
@end
@implementation RadiusSettingsOnboardingChoice
- (void)layout {
  [super layout];
  CGFloat side=MIN(RadiusSettingsOnboardingIconSize,MIN(NSWidth(self.bounds)-24,NSHeight(self.bounds)-58));
  NSRect icon=NSMakeRect(floor((NSWidth(self.bounds)-side)/2),8,side,side);
  if (self.connected && !self.connectedBadge) {
    self.connectedBadge=[RadiusSettingsConnectedBadge new];
    self.connectedBadge.wantsLayer=YES;
    // A subview above the animated outline, not paint underneath a sublayer.
    self.connectedBadge.layer.zPosition=1;
    [self addSubview:self.connectedBadge];
  }
  self.connectedBadge.hidden=!self.connected;
  self.connectedBadge.frame=NSMakeRect(NSMaxX(icon)-20,NSMaxY(icon)-20,27,27);
  if (!self.animatesAgentSelection) return;
  if (!self.agentSelectionRing) {
    self.wantsLayer=YES; self.agentSelectionRing=[CAShapeLayer layer];
    self.agentSelectionRing.fillColor=NSColor.clearColor.CGColor;
    self.agentSelectionRing.lineWidth=2; self.agentSelectionRing.lineCap=kCALineCapRound;
    [self.layer addSublayer:self.agentSelectionRing];
  }
  CGPathRef path=CGPathCreateWithRoundedRect(NSInsetRect(icon,-5,-5),25,25,NULL);
  [CATransaction begin];[CATransaction setDisableActions:YES];
  self.agentSelectionRing.frame=self.bounds;self.agentSelectionRing.path=path;
  self.agentSelectionRing.strokeColor=NSColor.systemBlueColor.CGColor;
  self.agentSelectionRing.hidden=self.state!=NSControlStateValueOn;
  [CATransaction commit];CGPathRelease(path);
}
- (void)setConnected:(BOOL)connected {
  _connected=connected;
  self.connectedBadge.hidden=!connected;
  self.needsLayout=YES;
}
- (void)viewDidChangeEffectiveAppearance {
  [super viewDidChangeEffectiveAppearance];self.needsLayout=YES;
}
- (void)viewDidMoveToWindow {
  [super viewDidMoveToWindow];
  if (!self.window) [self.agentSelectionRing removeAllAnimations];
}
- (void)setState:(NSControlStateValue)value {
  BOOL changed = self.state != value;
  [super setState:value];
  self.needsDisplay = YES;
  if (self.animatesAgentSelection) {
    [self.agentSelectionRing removeAllAnimations];
    self.needsLayout=YES;[self layoutSubtreeIfNeeded];
    if (changed && value==NSControlStateValueOn && self.window.visible &&
        !NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion) {
      CABasicAnimation* trace=[CABasicAnimation animationWithKeyPath:@"strokeEnd"];
      trace.fromValue=@0;trace.toValue=@1;trace.duration=RadiusInteractionDuration;
      trace.timingFunction=[CAMediaTimingFunction functionWithName:kCAMediaTimingFunctionEaseOut];
      [self.agentSelectionRing addAnimation:trace forKey:@"agent-selection-trace"];
    }
  } else if (changed && self.window && !NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion) {
    self.wantsLayer = YES;
    CATransition* transition = [CATransition animation];
    transition.type = kCATransitionFade; transition.duration = RadiusInteractionDuration;
    [self.layer addAnimation:transition forKey:@"settings-choice-selection"];
  }
  self.accessibilityValue = value == NSControlStateValueOn ? @"Selected" : @"Not selected";
}
- (void)drawRect:(NSRect)dirtyRect {
  CGFloat w = NSWidth(self.bounds), h = NSHeight(self.bounds);
  CGFloat side = MIN(RadiusSettingsOnboardingIconSize, MIN(w - 24, h - 58));
  NSRect icon = NSMakeRect(floor((w-side)/2), 8, side, side);
  BOOL selected = self.state == NSControlStateValueOn;
  RadiusSettingsDrawOnboardingIcon(self.previewImage,icon,self.enabled ? 1 : 0.4);
  if (!self.animatesAgentSelection && (selected || self.highlighted)) {
    [NSColor.controlAccentColor setStroke];
    NSBezierPath* ring = [NSBezierPath bezierPathWithRoundedRect:NSInsetRect(icon,-5,-5) xRadius:25 yRadius:25];
    ring.lineWidth = selected ? 2 : 1; [ring stroke];
  }
  NSDictionary* titleAttributes = @{NSFontAttributeName:[NSFont systemFontOfSize:13 weight:NSFontWeightSemibold],NSForegroundColorAttributeName:NSColor.labelColor};
  NSSize size = [self.title sizeWithAttributes:titleAttributes];
  NSRect title = NSMakeRect(MAX(0,floor((w-size.width)/2)),NSMaxY(icon)+17,MIN(w,size.width),20);
  if(selected) {
    [[NSColor.labelColor colorWithAlphaComponent:0.05] setFill];
    [[NSBezierPath bezierPathWithRoundedRect:NSInsetRect(title,-6,-2) xRadius:5 yRadius:5] fill];
  }
  NSMutableParagraphStyle* centered=[NSMutableParagraphStyle new];centered.alignment=NSTextAlignmentCenter;centered.lineBreakMode=NSLineBreakByTruncatingTail;
  NSMutableDictionary* attrs=[titleAttributes mutableCopy];attrs[NSParagraphStyleAttributeName]=centered;
  [self.title drawInRect:NSMakeRect(0,title.origin.y,w,20) withAttributes:attrs];
  [(self.detail ?: @"") drawInRect:NSMakeRect(0,NSMaxY(icon)+44,w,18) withAttributes:@{NSFontAttributeName:[NSFont systemFontOfSize:12],NSForegroundColorAttributeName:NSColor.secondaryLabelColor,NSParagraphStyleAttributeName:centered}];
}
@end
