// Passive Google Docs editor reproduction. The document content is local;
// Google's own logo, favicon and Material Symbols are bundled, not approximated
// with SF Symbols. Keep the website light even inside dark Radius chrome.
static NSFont* RadiusNuxDocsSymbolFont(CGFloat size) {
  static NSFont* font;
  static dispatch_once_t once;
  dispatch_once(&once,^{
    NSString* path=SettingsAssetPath(@"settings/nux/external-links/google-docs-symbols.ttf");
    if(!path)return;
    CGDataProviderRef provider=CGDataProviderCreateWithFilename(path.fileSystemRepresentation);
    CGFontRef graphicsFont=provider?CGFontCreateWithDataProvider(provider):nullptr;
    if(graphicsFont){
      font=CFBridgingRelease(CTFontCreateWithGraphicsFont(graphicsFont,20,nullptr,nullptr));
      CGFontRelease(graphicsFont);
    }
    if(provider)CGDataProviderRelease(provider);
  });
  return font?[NSFontManager.sharedFontManager convertFont:font toSize:size]:[NSFont systemFontOfSize:size];
}

static void RadiusNuxDocsGlyph(unichar glyph,CGFloat x,CGFloat y,CGFloat size) {
  [[NSString stringWithCharacters:&glyph length:1]drawAtPoint:NSMakePoint(x,y)
    withAttributes:@{NSFontAttributeName:RadiusNuxDocsSymbolFont(size),NSForegroundColorAttributeName:HexColor(0x444746)}];
}
static void RadiusNuxDocsText(NSString* text,CGFloat x,CGFloat y,CGFloat size,NSColor* color) {
  [text drawAtPoint:NSMakePoint(x,y) withAttributes:@{NSFontAttributeName:[NSFont fontWithName:@"Arial" size:size],
    NSForegroundColorAttributeName:color?:HexColor(0x202124)}];
}

@interface RadiusNuxGoogleDocsPage : FlippedView
@property(nonatomic,strong) NSTextField* titleLabel;
@property(nonatomic,strong) NSTextField* pageTitle;
@property(nonatomic,strong) NSTextField* detailLabel;
@property(nonatomic,strong) NSTextField* bodyLabel;
@property(nonatomic,strong) NSImage* logo;
@property(nonatomic,copy) NSString* documentTitle;
@property(nonatomic) NSRect paperFrame;
- (void)showExample:(NSDictionary*)example;
@end
@implementation RadiusNuxGoogleDocsPage
- (instancetype)initWithFrame:(NSRect)frame {
  self=[super initWithFrame:frame];if(!self)return nil;
  self.appearance=[NSAppearance appearanceNamed:NSAppearanceNameAqua];
  self.wantsLayer=YES;self.layer.cornerRadius=10;self.layer.masksToBounds=YES;
  self.logo=SettingsAssetImage(@"settings/nux/external-links/google-docs-logo.png");
  self.titleLabel=RadiusNuxDemoLabel(self,@"",NSZeroRect,18,NSFontWeightRegular,NO);
  self.titleLabel.font=[NSFont fontWithName:@"Arial" size:18];
  self.pageTitle=RadiusNuxDemoLabel(self,@"",NSZeroRect,26,NSFontWeightRegular,NO);
  self.pageTitle.font=[NSFont fontWithName:@"Arial" size:26];
  self.detailLabel=RadiusNuxDemoLabel(self,@"",NSZeroRect,12,NSFontWeightRegular,NO);
  self.bodyLabel=RadiusNuxDemoLabel(self,@"",NSZeroRect,12,NSFontWeightRegular,NO);
  for(NSTextField* label in @[self.detailLabel,self.bodyLabel])label.font=[NSFont fontWithName:@"Arial" size:12];
  return self;
}
- (void)showExample:(NSDictionary*)example {
  self.documentTitle=example[@"title"];
  self.titleLabel.stringValue=self.documentTitle;self.pageTitle.stringValue=self.documentTitle;
  self.detailLabel.stringValue=example[@"detail"];
  NSMutableParagraphStyle* paragraph=[NSMutableParagraphStyle new];paragraph.lineSpacing=6;
  self.bodyLabel.attributedStringValue=[[NSAttributedString alloc]initWithString:example[@"body"]
    attributes:@{NSFontAttributeName:self.bodyLabel.font,NSForegroundColorAttributeName:HexColor(0x202124),NSParagraphStyleAttributeName:paragraph}];
  [self layout];self.needsDisplay=YES;
}
- (void)layout {
  [super layout];
  CGFloat width=NSWidth(self.bounds),paperWidth=MIN(612,MAX(0,width-48));
  self.paperFrame=NSMakeRect((width-paperWidth)/2,124,paperWidth,MAX(792,NSHeight(self.bounds)-124));
  self.titleLabel.frame=NSMakeRect(52,11,MAX(0,width-236),25);
  CGFloat padding=MIN(60,paperWidth*0.13),textWidth=MAX(0,paperWidth-padding*2);
  CGFloat x=NSMinX(self.paperFrame)+padding;
  self.pageTitle.frame=NSMakeRect(x,NSMinY(self.paperFrame)+64,textWidth,40);
  self.detailLabel.frame=NSMakeRect(x,NSMinY(self.paperFrame)+119,textWidth,44);
  CGFloat bodyY=NSMinY(self.paperFrame)+182;
  self.bodyLabel.frame=NSMakeRect(x,bodyY,textWidth,MAX(0,NSHeight(self.bounds)-bodyY-16));
}
- (void)setFrameSize:(NSSize)size {[super setFrameSize:size];[self layout];self.needsDisplay=YES;}
- (void)drawRect:(NSRect)dirty {
  CGFloat width=NSWidth(self.bounds);
  [HexColor(0xF9FBFD)setFill];NSRectFill(self.bounds);
  [self.logo drawInRect:NSMakeRect(10,12,36,36) fromRect:NSZeroRect operation:NSCompositingOperationSourceOver fraction:1 respectFlipped:YES hints:nil];
  CGFloat menuX=52;
  for(NSString* menu in @[@"File",@"Edit",@"View",@"Insert",@"Format",@"Tools",@"Extensions",@"Help"]){
    CGFloat textWidth=[menu sizeWithAttributes:@{NSFontAttributeName:[NSFont fontWithName:@"Arial" size:13]}].width;
    if(menuX+textWidth>(width<600?width-120:width-12))break;
    RadiusNuxDocsText(menu,menuX,39,13,HexColor(0x444746));menuX+=textWidth+15;
  }
  RadiusNuxDocsGlyph(0xe889,width-180,17,22);
  RadiusNuxDocsGlyph(0xe0b9,width-146,17,22);
  NSRect share=NSMakeRect(width-111,10,96,36);
  [HexColor(0xC2E7FF)setFill];[[NSBezierPath bezierPathWithRoundedRect:share xRadius:18 yRadius:18]fill];
  RadiusNuxDocsGlyph(0xe897,width-96,20,16);RadiusNuxDocsText(@"Share",width-72,20,13,HexColor(0x001D35));
  RadiusNuxDocsGlyph(0xe5cf,width-35,20,16);
  [HexColor(0xEDF2FA)setFill];
  [[NSBezierPath bezierPathWithRoundedRect:NSMakeRect(8,64,MAX(0,width-16),40) xRadius:20 yRadius:20]fill];
  CGFloat x=19;
  for(NSNumber* code in @[@0xe8b6,@0xe166,@0xe15a,@0xe8ad,@0xe8ce,@0xe243]){
    RadiusNuxDocsGlyph(code.unsignedShortValue,x,74,18);x+=28;
  }
  RadiusNuxDocsText(@"75%",x+2,76,12,nil);RadiusNuxDocsGlyph(0xe5cf,x+32,76,14);x+=58;
  [HexColor(0xC7C7C7)setFill];NSRectFill(NSMakeRect(x-6,75,1,17));
  RadiusNuxDocsText(@"Normal text",x+2,76,12,nil);RadiusNuxDocsGlyph(0xe5cf,x+70,76,14);x+=94;
  RadiusNuxDocsText(@"Arial",x,76,12,nil);RadiusNuxDocsGlyph(0xe5cf,x+44,76,14);x+=72;
  // Match Docs' overflow behavior: controls that do not fit move into More.
  if(x+85<width-42){
    RadiusNuxDocsText(@"−",x,74,16,nil);
    [HexColor(0x747775)setStroke];NSBezierPath* box=[NSBezierPath bezierPathWithRoundedRect:NSMakeRect(x+23,72,30,24) xRadius:3 yRadius:3];box.lineWidth=1;[box stroke];
    RadiusNuxDocsText(@"11",x+31,76,12,nil);RadiusNuxDocsText(@"+",x+62,75,15,nil);x+=90;
  }
  for(NSNumber* code in @[@0xe238,@0xe23f,@0xe249,@0xe23c,@0xe22b,@0xe250,@0xe266,@0xe3f4,@0xe236]){
    if(x+25>width-42)break;
    RadiusNuxDocsGlyph(code.unsignedShortValue,x,74,18);x+=27;
  }
  RadiusNuxDocsGlyph(0xe5d4,width-35,74,18);
  // The ruler and white paged canvas are part of Docs, not Radius chrome.
  [HexColor(0xDADCE0)setStroke];NSBezierPath* paper=[NSBezierPath bezierPathWithRect:self.paperFrame];
  [NSColor.whiteColor setFill];[paper fill];paper.lineWidth=1;[paper stroke];
  CGFloat origin=NSMinX(self.paperFrame)+60;
  for(NSUInteger tick=0;origin+tick*9<NSMaxX(self.paperFrame)-32;tick++){
    CGFloat tx=origin+tick*9;
    if(tick%8==0)RadiusNuxDocsText([NSString stringWithFormat:@"%lu",(unsigned long)(tick/8)],tx-3,107,9,HexColor(0x5F6368));
    else { [HexColor(0x9AA0A6)setFill];NSRectFill(NSMakeRect(tx,117,tick%4==0?1:0.5,tick%4==0?4:2)); }
  }
  RadiusNuxDocsGlyph(0xe5d2,9,138,18);
}
@end
