// Offline teaching pages, not interactive websites. Both render at the live
// viewport size and are clipped by RadiusNuxExamplePage during pane motion.
@interface RadiusNuxExampleContent : FlippedView
@property(nonatomic) BOOL documentation;
@property(nonatomic) BOOL launchPlan;
@property(nonatomic,strong) NSImage* githubIcon;
@end
@implementation RadiusNuxExampleContent
- (void)setFrameSize:(NSSize)size{[super setFrameSize:size];self.needsDisplay=YES;}
- (void)viewDidChangeEffectiveAppearance{[super viewDidChangeEffectiveAppearance];self.needsDisplay=YES;}
- (void)text:(NSString*)text rect:(NSRect)rect size:(CGFloat)size bold:(BOOL)bold color:(NSColor*)color {
  NSMutableParagraphStyle* style=[NSMutableParagraphStyle new];style.lineBreakMode=NSLineBreakByTruncatingTail;
  [text drawInRect:rect withAttributes:@{NSFontAttributeName:[NSFont systemFontOfSize:size weight:bold?NSFontWeightSemibold:NSFontWeightRegular],
    NSForegroundColorAttributeName:color,NSParagraphStyleAttributeName:style}];
}
- (void)badgeText:(NSString*)text inRect:(NSRect)rect {
  NSAttributedString* label=[[NSAttributedString alloc]initWithString:text attributes:@{
    NSFontAttributeName:[NSFont systemFontOfSize:12 weight:NSFontWeightSemibold],
    NSForegroundColorAttributeName:[NSColor colorWithWhite:0.12 alpha:1]}];
  CTLineRef line=CTLineCreateWithAttributedString((__bridge CFAttributedStringRef)label);
  // Center the visible glyphs, not a line box with unused ascender/descender
  // space. In particular, "enhancement" and "bug" have different ink bounds.
  CGRect ink=CTLineGetBoundsWithOptions(line,kCTLineBoundsUseGlyphPathBounds);
  CGContextRef context=NSGraphicsContext.currentContext.CGContext;
  CGContextSaveGState(context);
  CGContextClipToRect(context,rect);
  CGContextTranslateCTM(context,NSMinX(rect)+8,NSMidY(rect)+CGRectGetMidY(ink));
  CGContextScaleCTM(context,1,-1); // This tutorial view uses top-left coordinates.
  CGContextSetTextMatrix(context,CGAffineTransformIdentity);
  CGContextSetTextPosition(context,0,0);
  CTLineDraw(line,context);
  CGContextRestoreGState(context);
  CFRelease(line);
}
- (void)box:(NSRect)rect fill:(NSColor*)fill stroke:(NSColor*)stroke radius:(CGFloat)radius {
  NSBezierPath* path=[NSBezierPath bezierPathWithRoundedRect:NSInsetRect(rect,0.5,0.5) xRadius:radius yRadius:radius];
  [fill setFill];[path fill];if(stroke){[stroke setStroke];path.lineWidth=1;[path stroke];}
}
- (void)symbol:(NSString*)name rect:(NSRect)rect color:(NSColor*)color {
  NSImage* image=[[NSImage imageWithSystemSymbolName:name accessibilityDescription:nil]
    imageWithSymbolConfiguration:[NSImageSymbolConfiguration configurationWithPointSize:16 weight:NSFontWeightMedium]];
  [RadiusSettingsControlImage(image,color) drawInRect:rect fromRect:NSZeroRect operation:NSCompositingOperationSourceOver fraction:1 respectFlipped:YES hints:nil];
}
- (void)pullRequestAt:(NSPoint)origin color:(NSColor*)color {
  // GitHub uses a bare 16pt status glyph, without a decorative icon tile.
  [NSGraphicsContext saveGraphicsState];NSAffineTransform* t=[NSAffineTransform transform];[t translateXBy:origin.x yBy:origin.y];[t concat];
  [color setStroke];NSBezierPath* p=[NSBezierPath bezierPath];p.lineWidth=1.8;p.lineCapStyle=NSLineCapStyleRound;p.lineJoinStyle=NSLineJoinStyleRound;
  [p moveToPoint:NSMakePoint(3,5)];[p lineToPoint:NSMakePoint(3,11)];
  [p moveToPoint:NSMakePoint(9,3)];[p lineToPoint:NSMakePoint(11,3)];[p curveToPoint:NSMakePoint(13,6) controlPoint1:NSMakePoint(13,3) controlPoint2:NSMakePoint(13,4)];[p lineToPoint:NSMakePoint(13,11)];
  [p moveToPoint:NSMakePoint(10,1)];[p lineToPoint:NSMakePoint(8,3)];[p lineToPoint:NSMakePoint(10,5)];[p stroke];
  for(NSValue* point in @[[NSValue valueWithPoint:NSMakePoint(3,3)],[NSValue valueWithPoint:NSMakePoint(3,13)],[NSValue valueWithPoint:NSMakePoint(13,13)]]){
    NSPoint c=point.pointValue;NSBezierPath* circle=[NSBezierPath bezierPathWithOvalInRect:NSMakeRect(c.x-1.6,c.y-1.6,3.2,3.2)];circle.lineWidth=1.6;[circle stroke];
  }
  [NSGraphicsContext restoreGraphicsState];
}
- (void)drawLaunchPlan:(BOOL)dark {
  // Notion document chrome, callout and simple-table layout measured from the
  // public GTM Plan template on 2026-11-16. Content below is our own launch
  // fixture; no template marketing banner, remote assets or live account.
  // Reference: peridot-comte-5ca.notion.site/GTM-Plan-1f469e8fdedc8094a1b7f9bbcd8714e7
  CGFloat w=NSWidth(self.bounds),margin=w<560?24:48,body=w-2*margin;
  NSColor* bg=HexColor(dark?0x191919:0xffffff);
  NSColor* ink=HexColor(dark?0xd4d4d4:0x2c2c2b);
  NSColor* secondary=HexColor(dark?0x9b9b9b:0x787774);
  NSColor* line=HexColor(dark?0x373737:0xe3e2e0);
  NSColor* property=HexColor(dark?0x252525:0xf1f1ef);
  [bg setFill];NSRectFill(self.bounds);
  [self symbol:@"sidebar.left" rect:NSMakeRect(16,14,16,16) color:secondary];
  [self text:@"📣  GTM  /  GTM launch plan" rect:NSMakeRect(46,12,MAX(0,w-242),24) size:14 bold:NO color:ink];
  [self text:@"Share" rect:NSMakeRect(w-138,12,46,24) size:14 bold:NO color:ink];
  [self symbol:@"star" rect:NSMakeRect(w-72,14,16,16) color:secondary];
  [self symbol:@"ellipsis" rect:NSMakeRect(w-36,14,18,16) color:secondary];
  [self text:@"GTM launch plan" rect:NSMakeRect(margin,76,body,50) size:w<560?34:40 bold:YES color:ink];
  [self box:NSMakeRect(margin,146,body,62) fill:bg stroke:line radius:10];
  [self text:@"🚀" rect:NSMakeRect(margin+14,162,26,28) size:20 bold:NO color:ink];
  [self text:@"Launch Radius to teams that build.\nMessaging, campaigns, and launch-day coordination."
    rect:NSMakeRect(margin+48,158,body-64,46) size:15 bold:NO color:ink];
  [self text:@"📋 Executive Summary" rect:NSMakeRect(margin,238,body,34) size:24 bold:YES color:ink];
  CGFloat top=286,rowHeight=35,keyWidth=MIN(174,body*0.34);
  NSArray* labels=@[@"What’s New?",@"Product Description",@"Launch Date",@"Target Users",@"Positioning Statement",@"GTM Slack Channel"];
  NSArray* values=@[@"Radius for teams",@"Browse, chat, and build in one workspace.",@"November 23, 2026",@"Engineering and go-to-market teams",@"Keep every workstream in its own space.",@"#launch-radius"];
  [property setFill];NSRectFill(NSMakeRect(margin,top,keyWidth,rowHeight*labels.count));
  [line setStroke];NSBezierPath* grid=[NSBezierPath bezierPath];grid.lineWidth=1;
  for(NSUInteger i=0;i<=labels.count;i++){
    CGFloat y=top+i*rowHeight+0.5;[grid moveToPoint:NSMakePoint(margin,y)];[grid lineToPoint:NSMakePoint(margin+body,y)];
  }
  for(NSNumber* x in @[@(margin),@(margin+keyWidth),@(margin+body)]){
    [grid moveToPoint:NSMakePoint(x.doubleValue+0.5,top)];[grid lineToPoint:NSMakePoint(x.doubleValue+0.5,top+rowHeight*labels.count)];
  }
  [grid stroke];
  for(NSUInteger i=0;i<labels.count;i++){
    CGFloat y=top+i*rowHeight+8;
    [self text:labels[i] rect:NSMakeRect(margin+10,y,keyWidth-20,22) size:14 bold:NO color:ink];
    [self text:values[i] rect:NSMakeRect(margin+keyWidth+10,y,body-keyWidth-20,22) size:14 bold:NO color:ink];
  }
}
- (void)drawRect:(NSRect)dirty {
  BOOL dark=[[self.effectiveAppearance bestMatchFromAppearancesWithNames:@[NSAppearanceNameAqua,NSAppearanceNameDarkAqua]]isEqual:NSAppearanceNameDarkAqua];
  if(self.launchPlan){[self drawLaunchPlan:dark];return;}
  // GitHub's published theme tokens, inspected 2026-11-16.
  NSColor* bg=HexColor(dark?0x0d1117:0xffffff);
  NSColor* subtle=HexColor(dark?0x151b23:0xf6f8fa);
  NSColor* ink=HexColor(dark?0xf0f6fc:0x1f2328);
  NSColor* secondary=HexColor(dark?0x9198a1:0x59636e);
  NSColor* line=HexColor(dark?0x3d444d:0xd1d9e0);
  NSColor* green=dark?[NSColor colorWithSRGBRed:0.25 green:0.77 blue:0.39 alpha:1]:[NSColor colorWithSRGBRed:0.10 green:0.50 blue:0.22 alpha:1];
  CGFloat w=NSWidth(self.bounds);BOOL compact=w<480;
  [bg setFill];NSRectFill(self.bounds);
  if(self.documentation){
    [self symbol:@"book.closed.fill" rect:NSMakeRect(24,24,20,22) color:NSColor.systemBlueColor];
    [self text:@"Radius Docs" rect:NSMakeRect(54,25,w-78,24) size:15 bold:YES color:ink];
    [self text:@"Keyboard shortcuts" rect:NSMakeRect(24,83,w-48,34) size:24 bold:YES color:ink];
    [self text:@"Common actions" rect:NSMakeRect(24,130,w-48,24) size:13 bold:NO color:secondary];
    NSArray* names=@[@"Command palette",@"New tab",@"Find on this page"];
    NSArray* shortcuts=@[@"⌘ L",@"⌘ T",@"⌘ F"];
    for(NSUInteger i=0;i<3;i++){
      CGFloat y=170+i*58;[self box:NSMakeRect(24,y,w-48,49) fill:subtle stroke:line radius:8];
      [self text:names[i] rect:NSMakeRect(36,y+15,w-120,22) size:13 bold:NO color:ink];
      [self text:shortcuts[i] rect:NSMakeRect(w-74,y+15,44,22) size:13 bold:YES color:secondary];
    }
    return;
  }
  // Layout measured against GitHub's pull-request dashboard at 728px and
  // 352px. Repository identity and PR data remain local tutorial fixtures.
  NSColor* blue=[NSColor colorWithSRGBRed:9.0/255 green:105.0/255 blue:218.0/255 alpha:1];
  [subtle setFill];NSRectFill(NSMakeRect(0,0,w,100));
  [self box:NSMakeRect(16,16,32,32) fill:subtle stroke:line radius:6];
  [self symbol:@"line.3.horizontal" rect:NSMakeRect(24,24,16,16) color:secondary];
  if(self.githubIcon){
    NSImage* logo=RadiusNuxGithubBrandImage(ink);
    [logo drawInRect:NSMakeRect(60,16,32,32) fromRect:NSZeroRect operation:NSCompositingOperationSourceOver fraction:1 respectFlipped:YES hints:nil];
  }
  [self text:@"radius  /  browser" rect:NSMakeRect(104,23,MAX(0,w-(compact?206:310)),22) size:14 bold:YES color:ink];
  [self box:NSMakeRect(w-88,16,32,32) fill:subtle stroke:line radius:6];
  [self symbol:@"magnifyingglass" rect:NSMakeRect(w-80,24,16,16) color:secondary];
  [self box:NSMakeRect(w-48,16,32,32) fill:subtle stroke:line radius:16];
  [self symbol:@"person.crop.circle" rect:NSMakeRect(w-42,22,20,20) color:secondary];
  if(!compact){
    [self box:NSMakeRect(w-136,16,40,32) fill:subtle stroke:line radius:6];
    [self symbol:@"plus" rect:NSMakeRect(w-124,24,16,16) color:secondary];
  }
  [self text:@"Code" rect:NSMakeRect(24,69,42,22) size:14 bold:NO color:ink];
  [self text:@"Issues" rect:NSMakeRect(84,69,46,22) size:14 bold:NO color:ink];
  [self box:NSMakeRect(136,68,28,20) fill:[ink colorWithAlphaComponent:0.07] stroke:nil radius:10];
  [self text:@"12" rect:NSMakeRect(143,69,20,20) size:12 bold:YES color:ink];
  if(!compact){
    [self text:@"Pull requests" rect:NSMakeRect(188,69,96,22) size:14 bold:YES color:ink];
    [self box:NSMakeRect(292,68,24,20) fill:[ink colorWithAlphaComponent:0.07] stroke:nil radius:10];
    [self text:@"3" rect:NSMakeRect(300,69,16,20) size:12 bold:YES color:ink];
    [self text:@"Agents" rect:NSMakeRect(340,69,55,22) size:14 bold:NO color:ink];
    if(w>600)[self text:@"Discussions     Actions" rect:NSMakeRect(410,69,w-494,22) size:14 bold:NO color:ink];
  }
  [self text:@"More" rect:NSMakeRect(w-82,69,42,22) size:14 bold:compact color:ink];
  [self symbol:@"chevron.down" rect:NSMakeRect(w-34,75,8,6) color:secondary];
  [line setFill];NSRectFill(NSMakeRect(0,99,w,1));
  [[NSColor colorWithSRGBRed:1 green:0.50 blue:0.43 alpha:1]setFill];
  NSRectFill(NSMakeRect(compact?w-94:180,98,compact?78:144,2));

  [self text:@"Pull requests" rect:NSMakeRect(16,119,MAX(0,w-180),28) size:20 bold:YES color:ink];
  [self box:NSMakeRect(w-153,116,137,32) fill:blue stroke:[ink colorWithAlphaComponent:0.15] radius:6];
  [self text:@"New pull request" rect:NSMakeRect(w-140,122,116,22) size:14 bold:YES color:NSColor.whiteColor];
  [self box:NSMakeRect(16,164,w-32,32) fill:bg stroke:line radius:6];
  [self text:@"is:pr state:open" rect:NSMakeRect(28,170,w-104,22) size:14 bold:NO color:ink];
  [self symbol:@"xmark.circle.fill" rect:NSMakeRect(w-71,173,14,14) color:secondary];
  [line setFill];NSRectFill(NSMakeRect(w-48,165,1,30));
  [self symbol:@"magnifyingglass" rect:NSMakeRect(w-39,173,14,14) color:secondary];
  CGFloat tableTop=212,headerHeight=compact?80:48;
  CGFloat titleWidth=MAX(40,w-98);
  NSArray* titles=@[@"Keep your workspace in sync",@"Add split-view shortcuts",@"Polish the sidebar"];
  NSArray* authors=@[@"alex",@"sam",@"casey"];
  NSArray* badges=@[@"enhancement",@"enhancement",@"bug"];
  NSMutableArray<NSNumber*>* heights=[NSMutableArray array];
  CGFloat tableHeight=headerHeight;
  NSMutableParagraphStyle* rowStyle=[NSMutableParagraphStyle new];rowStyle.lineBreakMode=NSLineBreakByWordWrapping;rowStyle.minimumLineHeight=24;rowStyle.maximumLineHeight=24;
  for(NSString* title in titles){
    NSRect measured=[title boundingRectWithSize:NSMakeSize(titleWidth,100) options:NSStringDrawingUsesLineFragmentOrigin
      attributes:@{NSFontAttributeName:[NSFont systemFontOfSize:16 weight:NSFontWeightMedium],NSParagraphStyleAttributeName:rowStyle}];
    CGFloat h=MAX(24,ceil(measured.size.height))+64;
    [heights addObject:@(h)];tableHeight+=h;
  }
  [self box:NSMakeRect(16,tableTop,w-32,tableHeight) fill:bg stroke:line radius:6];
  [self box:NSMakeRect(17,tableTop+1,w-34,headerHeight-1) fill:subtle stroke:nil radius:6];
  [self text:@"Open" rect:NSMakeRect(32,tableTop+14,40,22) size:14 bold:YES color:ink];
  [self box:NSMakeRect(80,tableTop+14,24,20) fill:[ink colorWithAlphaComponent:0.07] stroke:nil radius:10];
  [self text:@"3" rect:NSMakeRect(88,tableTop+15,16,20) size:12 bold:YES color:ink];
  [self text:@"Closed" rect:NSMakeRect(124,tableTop+14,48,22) size:14 bold:NO color:secondary];
  [self box:NSMakeRect(180,tableTop+14,30,20) fill:[ink colorWithAlphaComponent:0.07] stroke:nil radius:10];
  [self text:@"12" rect:NSMakeRect(187,tableTop+15,24,20) size:12 bold:YES color:ink];
  if(w>600)[self text:@"Author⌄     Label⌄     Projects⌄" rect:NSMakeRect(w-395,tableTop+14,260,22) size:14 bold:NO color:secondary];
  CGFloat toolsY=tableTop+(compact?40:8);
  [self symbol:@"ellipsis" rect:NSMakeRect(w-115,toolsY+9,16,16) color:secondary];
  [self box:NSMakeRect(w-88,toolsY,64,32) fill:bg stroke:line radius:6];
  [self symbol:@"rectangle.split.1x2" rect:NSMakeRect(w-80,toolsY+8,16,16) color:secondary];
  [self box:NSMakeRect(w-56,toolsY,32,32) fill:[ink colorWithAlphaComponent:0.06] stroke:nil radius:6];
  [self symbol:@"line.3.horizontal" rect:NSMakeRect(w-48,toolsY+8,16,16) color:secondary];
  CGFloat y=tableTop+headerHeight;
  for(NSUInteger i=0;i<3;i++){
    CGFloat rowHeight=heights[i].doubleValue,titleHeight=rowHeight-64;
    [line setFill];NSRectFill(NSMakeRect(17,y,w-34,1));
    [self pullRequestAt:NSMakePoint(32,y+15) color:green];
    [titles[i] drawInRect:NSMakeRect(56,y+10,titleWidth,titleHeight+4) withAttributes:@{
      NSFontAttributeName:[NSFont systemFontOfSize:16 weight:NSFontWeightMedium],NSForegroundColorAttributeName:ink,NSParagraphStyleAttributeName:rowStyle}];
    CGFloat badgeY=y+12+titleHeight;
    NSColor* badgeColor=i==2?[NSColor colorWithSRGBRed:1 green:0.82 blue:0.82 alpha:1]:[NSColor colorWithSRGBRed:0.73 green:0.88 blue:0.91 alpha:1];
    CGFloat badgeWidth=i==2?34:102;
    NSRect badge=NSMakeRect(56,badgeY,badgeWidth,20);
    [self box:badge fill:badgeColor stroke:nil radius:10];
    [self badgeText:badges[i] inRect:badge];
    NSString* metadata=[NSString stringWithFormat:@"#%lu · %@ opened 1 hour ago",(unsigned long)(128-i),authors[i]];
    [self text:metadata rect:NSMakeRect(56,y+rowHeight-24,w-96,20) size:12 bold:NO color:secondary];
    [self symbol:@"bubble.right" rect:NSMakeRect(w-45,y+16,14,14) color:secondary];
    y+=rowHeight;
  }
}
@end

@interface RadiusNuxExamplePage : RadiusSettingsGroupView
@property(nonatomic,strong) RadiusNuxExampleContent* content;
- (instancetype)initWithFrame:(NSRect)frame documentation:(BOOL)documentation;
- (void)fitViewport:(NSRect)frame entering:(BOOL)entering;
@end
@implementation RadiusNuxExamplePage
- (instancetype)initWithFrame:(NSRect)frame documentation:(BOOL)documentation {
  self=[super initWithFrame:frame];if(!self)return nil;
  self.wantsLayer=YES;self.layer.masksToBounds=YES;self.layer.cornerRadius=8;
  self.content=[[RadiusNuxExampleContent alloc]initWithFrame:self.bounds];self.content.documentation=documentation;self.content.wantsLayer=YES;
  [self addSubview:self.content];return self;
}
- (void)fitViewport:(NSRect)frame entering:(BOOL)entering {
  NSRect previous=self.content.frame;
  // The outer viewport always agrees with the native chrome this frame.
  // Only the content inside it moves; it cannot cross a header or gutter.
  [CATransaction begin];[CATransaction setDisableActions:YES];self.frame=frame;[CATransaction commit];
  NSRect target=self.bounds;
  if(NSEqualRects(previous,target)&&!entering)return;
  if(self.window.visible&&!NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion){
    if(entering)self.content.frame=NSOffsetRect(target,24,0);
    [NSAnimationContext runAnimationGroup:^(NSAnimationContext* context){
      context.duration=RadiusNuxNarrativeDuration;context.timingFunction=RadiusNuxNarrativeTiming();
      [[self.content animator]setFrame:target];
    } completionHandler:nil];
  }else{[self.content.layer removeAllAnimations];self.content.frame=target;}
}
@end
