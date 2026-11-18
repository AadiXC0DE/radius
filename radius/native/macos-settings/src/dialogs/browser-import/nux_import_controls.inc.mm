// Reuse Safari's archive handling, but adapt its named presentation slots to
// Settings. No arbitrary view-tree introspection or changes to the standalone UI.
@interface RadiusNuxSafariDropZone : SafariArchiveDropZoneView
@end

// Native, inert reconstruction of the supplied 386x470 Safari export image.
// Keep the reference geometry, menu labels, highlighted row and pointer; semantic
// colors replace the baked-in white screenshot so the example follows appearance.
@interface RadiusNuxSafariArtwork : FlippedView
@property(nonatomic,readonly) NSRect referenceFrame;
@end
@implementation RadiusNuxSafariArtwork
- (instancetype)initWithFrame:(NSRect)frame {
  self=[super initWithFrame:frame];if(!self)return nil;
  self.accessibilityElement=YES;self.accessibilityRole=NSAccessibilityImageRole;
  self.accessibilityLabel=@"Safari File menu, Export Browsing Data to File selected";
  self.accessibilityHelp=@"Illustration only. Open Safari to use this menu.";
  return self;
}
- (NSRect)referenceFrame {
  CGFloat scale=MIN(MAX(0,NSWidth(self.bounds)-0.5)/386,MAX(0,NSHeight(self.bounds)-0.5)/470);
  return NSMakeRect((NSWidth(self.bounds)-386*scale)/2,(NSHeight(self.bounds)-470*scale)/2,386*scale,470*scale);
}
- (void)drawRect:(NSRect)dirtyRect {
  if(NSIsEmptyRect(self.referenceFrame))return;
  [NSGraphicsContext saveGraphicsState];
  NSRect fit=self.referenceFrame;
  NSBezierPath* clip=[NSBezierPath bezierPathWithRoundedRect:fit xRadius:10 yRadius:10];
  [clip addClip];
  NSAffineTransform* transform=[NSAffineTransform transform];
  [transform translateXBy:NSMinX(fit) yBy:NSMinY(fit)];[transform scaleBy:NSWidth(fit)/386];[transform concat];
  [NSColor.windowBackgroundColor setFill];NSRectFill(NSMakeRect(0,0,386,470));
  auto text = ^(NSString* label, NSRect rect, CGFloat size, NSFontWeight weight, NSColor* color) {
    NSMutableParagraphStyle* paragraph=[NSMutableParagraphStyle new];
    paragraph.lineBreakMode=NSLineBreakByClipping;
    [label drawInRect:rect withAttributes:@{NSFontAttributeName:[NSFont systemFontOfSize:size weight:weight],
      NSForegroundColorAttributeName:color,NSParagraphStyleAttributeName:paragraph}];
  };
  NSColor* label=NSColor.labelColor;
  NSColor* disabled=NSWorkspace.sharedWorkspace.accessibilityDisplayShouldIncreaseContrast
    ? NSColor.secondaryLabelColor : NSColor.disabledControlTextColor;
  text(@"",NSMakeRect(25,13,24,26),23,NSFontWeightRegular,label);
  text(@"Safari",NSMakeRect(64,18,52,24),15,NSFontWeightSemibold,label);
  [[NSColor.labelColor colorWithAlphaComponent:0.08] setFill];
  [[NSBezierPath bezierPathWithRoundedRect:NSMakeRect(116,15,61,28) xRadius:10 yRadius:10] fill];
  text(@"File",NSMakeRect(134,18,40,24),15,NSFontWeightRegular,label);
  text(@"Edit",NSMakeRect(184,18,42,24),15,NSFontWeightRegular,disabled);
  text(@"View",NSMakeRect(235,18,52,24),15,NSFontWeightRegular,disabled);
  NSBezierPath* menu=[NSBezierPath bezierPathWithRoundedRect:NSMakeRect(116,42,320,391) xRadius:7 yRadius:7];
  [NSGraphicsContext saveGraphicsState];
  NSShadow* shadow=[NSShadow new];shadow.shadowColor=[NSColor.blackColor colorWithAlphaComponent:0.22];
  shadow.shadowBlurRadius=12;shadow.shadowOffset=NSMakeSize(0,-5);[shadow set];
  [NSColor.controlBackgroundColor setFill];[menu fill];
  [NSGraphicsContext restoreGraphicsState];
  [[NSColor.separatorColor colorWithAlphaComponent:0.6] setStroke];menu.lineWidth=0.7;[menu stroke];
  NSArray* labels=@[@"New Window",@"New Private Window",@"New Tab",@"Open File…",
    @"Close Window",@"Close All Windows",@"Close Tab",@"Save As…",@"Share",@"Export as PDF…",
    @"Import Browsing Data from File or Folder…",@"Export Browsing Data to File…",@"Import from Browser",@"Print"];
  CGFloat ys[]={51,75,99,123,165,189,213,237,263,287,319,343,377,410};
  for(NSUInteger i=0;i<labels.count;i++){
    if(i==11){
      [NSColor.systemBlueColor setFill];
      [[NSBezierPath bezierPathWithRoundedRect:NSMakeRect(122,337,308,24) xRadius:5 yRadius:5] fill];
    }
    text(labels[i],NSMakeRect(133,ys[i],295,22),14,NSFontWeightRegular,i==11?NSColor.whiteColor:disabled);
  }
  for(NSNumber* y in @[@147,@251,@309,@369,@398]){
    [NSColor.separatorColor setFill];NSRectFill(NSMakeRect(132,y.doubleValue,292,0.65));
  }
  // Match the screenshot's drawn arrow without moving the real pointer.
  NSBezierPath* pointer=[NSBezierPath bezierPath];
  [pointer moveToPoint:NSMakePoint(344,349)];[pointer lineToPoint:NSMakePoint(344,374)];
  [pointer lineToPoint:NSMakePoint(350,368)];[pointer lineToPoint:NSMakePoint(355,379)];
  [pointer lineToPoint:NSMakePoint(361,376)];[pointer lineToPoint:NSMakePoint(356,366)];
  [pointer lineToPoint:NSMakePoint(366,366)];[pointer closePath];
  [NSColor.whiteColor setStroke];pointer.lineWidth=2;pointer.lineJoinStyle=NSLineJoinStyleRound;[pointer stroke];
  [[NSColor colorWithWhite:0.15 alpha:1] setFill];[pointer fill];
  [NSGraphicsContext restoreGraphicsState];
}
- (void)viewDidChangeEffectiveAppearance {[super viewDidChangeEffectiveAppearance];self.needsDisplay=YES;}
- (void)setFrameSize:(NSSize)size {[super setFrameSize:size];self.needsDisplay=YES;}
- (NSView*)hitTest:(NSPoint)point {return nil;}
- (BOOL)acceptsFirstResponder {return NO;}
- (BOOL)canBecomeKeyView {return NO;}
- (NSArray*)accessibilityChildren {return @[];}
@end

// Equal-sized columns, centered together rather than spread across the window.
// Reflows in place so a selected archive survives window resizing.
@interface RadiusNuxSafariContent : FlippedView
@property(nonatomic,strong) FlippedView* instructions;
@property(nonatomic,strong) NSView* steps;
@property(nonatomic,strong) SafariArchiveDropZoneView* dropZone;
@property(nonatomic,strong) NSTextField* note;
@property(nonatomic,strong) RadiusSettingsGroupView* illustration;
@property(nonatomic,strong) NSView* artwork;
@end
@implementation RadiusNuxSafariContent
- (void)layout {
  [super layout];
  CGFloat width=MIN(688,MAX(0,NSWidth(self.bounds))),gap=24,height=392;
  CGFloat column=MAX(0,(width-gap)/2),x=(NSWidth(self.bounds)-width)/2;
  CGFloat y=MAX(8,(NSHeight(self.bounds)-height)/2);
  self.instructions.frame=NSMakeRect(x,y,column,height);
  self.illustration.frame=NSMakeRect(x+column+gap,y,column,height);
  self.steps.frame=NSMakeRect(0,20,column,150);
  for(NSView* child in self.steps.subviews)if([child isKindOfClass:NSTextField.class]){
    NSRect frame=child.frame;frame.size.width=MAX(0,column-30);child.frame=frame;
    ((NSTextField*)child).preferredMaxLayoutWidth=frame.size.width;
  }
  self.dropZone.frame=NSMakeRect(0,180,column,144);
  self.note.frame=NSMakeRect(0,340,column,44);self.note.preferredMaxLayoutWidth=column;
  self.artwork.frame=NSInsetRect(self.illustration.bounds,12,12);
  [self.artwork layoutSubtreeIfNeeded];
}
- (void)setFrameSize:(NSSize)size {[super setFrameSize:size];[self layout];}
@end

// An instructional image, never an authentication surface. The native material
// frames supplied artwork; it does not recreate editable fields or Allow buttons.
@interface RadiusNuxImportInstructionHero : RadiusSettingsGroupView
@property(nonatomic,strong) NSImageView* imageView;
@property(nonatomic,strong) NSTextField* captionLabel;
@property(nonatomic,strong) NSVisualEffectView* glass;
- (instancetype)initWithImage:(NSImage*)image caption:(NSString*)caption;
- (NSSize)preferredSizeForWidth:(CGFloat)width maximumHeight:(CGFloat)height;
- (void)updateInstructionAppearance;
- (void)instructionAccessibilityChanged:(NSNotification*)notification;
@end
@implementation RadiusNuxImportInstructionHero
- (instancetype)initWithImage:(NSImage*)image caption:(NSString*)caption {
  self=[super initWithFrame:NSZeroRect];if(!self)return nil;
  self.flippedContent=YES;self.wantsLayer=YES;
  self.layer.cornerRadius=RadiusSettingsGroupRadius;self.layer.masksToBounds=YES;
  self.glass=[[NSVisualEffectView alloc] initWithFrame:NSZeroRect];
  self.glass.material=NSVisualEffectMaterialPopover;self.glass.blendingMode=NSVisualEffectBlendingModeWithinWindow;
  self.glass.state=NSVisualEffectStateActive;[self addSubview:self.glass];
  self.imageView=[[NSImageView alloc] initWithFrame:NSZeroRect];
  self.imageView.image=image;self.imageView.imageScaling=NSImageScaleProportionallyUpOrDown;
  self.imageView.editable=NO;[self addSubview:self.imageView];
  self.captionLabel=RadiusOnboardingLabel(caption,NSZeroRect,NO);
  self.captionLabel.font=[NSFont systemFontOfSize:12];self.captionLabel.alignment=NSTextAlignmentCenter;
  self.captionLabel.selectable=NO;[self addSubview:self.captionLabel];
  self.accessibilityElement=YES;self.accessibilityRole=NSAccessibilityImageRole;
  self.accessibilityHelp=@"Instructional image only. No controls in this image can be used.";
  [NSWorkspace.sharedWorkspace.notificationCenter addObserver:self selector:@selector(instructionAccessibilityChanged:)
    name:NSWorkspaceAccessibilityDisplayOptionsDidChangeNotification object:nil];
  [self updateInstructionAppearance];return self;
}
- (NSSize)preferredSizeForWidth:(CGFloat)width maximumHeight:(CGFloat)height {
  NSSize image=self.imageView.image.size;
  CGFloat imageHeight=image.width>0?MAX(0,width-32)*image.height/image.width:0;
  return NSMakeSize(MAX(0,width),MIN(MAX(0,height),imageHeight+68));
}
- (void)layout {
  [super layout];self.glass.frame=self.bounds;
  CGFloat width=NSWidth(self.bounds),height=NSHeight(self.bounds);
  self.imageView.frame=NSMakeRect(16,16,MAX(0,width-32),MAX(0,height-68));
  self.captionLabel.frame=NSMakeRect(16,MAX(0,height-44),MAX(0,width-32),36);
  self.captionLabel.preferredMaxLayoutWidth=MAX(0,width-32);
}
- (void)setFrameSize:(NSSize)size {[super setFrameSize:size];[self layout];}
- (void)updateInstructionAppearance {
  self.glass.hidden=NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceTransparency;
  self.layer.borderWidth=NSWorkspace.sharedWorkspace.accessibilityDisplayShouldIncreaseContrast?2:1;
  self.layer.borderColor=NSColor.separatorColor.CGColor;self.needsDisplay=YES;
}
- (void)viewDidChangeEffectiveAppearance {[super viewDidChangeEffectiveAppearance];[self updateInstructionAppearance];}
- (void)instructionAccessibilityChanged:(NSNotification*)notification {[self updateInstructionAppearance];}
- (NSView*)hitTest:(NSPoint)point {return nil;}
- (BOOL)acceptsFirstResponder {return NO;}
- (BOOL)canBecomeKeyView {return NO;}
- (NSArray*)accessibilityChildren {return @[];}
- (void)dealloc {[NSWorkspace.sharedWorkspace.notificationCenter removeObserver:self];}
@end

// Import instructions share a two-column illustration at every NUX size.
// Its host follows the scrolling body; children reflow rather than clipping.
@interface RadiusNuxImportInstructionContent : FlippedView
@property(nonatomic,strong) NSTextField* intro;
@property(nonatomic,strong) NSTextField* instructions;
@property(nonatomic,strong) NSTextField* errorLabel;
@property(nonatomic,strong) NSView* illustration;
@property(nonatomic) BOOL centeredPrompt;
@property(nonatomic) NSSize promptSize;
@end
@implementation RadiusNuxImportInstructionContent
- (void)layout {
  [super layout];
  if(self.centeredPrompt){
    NSSize size=self.promptSize.width>0?self.promptSize:NSMakeSize(640,268);
    CGFloat errorHeight=self.errorLabel?56:0;
    CGFloat width=MIN(size.width,MAX(0,NSWidth(self.bounds)-32));
    width=MIN(width,MAX(0,NSHeight(self.bounds)-errorHeight-68)*size.width/size.height);
    CGFloat height=width*size.height/size.width+52;
    self.illustration.frame=NSMakeRect(round((NSWidth(self.bounds)-width)/2),MAX(8,round((NSHeight(self.bounds)-height-errorHeight)/2)),width,height);
    self.errorLabel.frame=NSMakeRect(NSMinX(self.illustration.frame),NSMaxY(self.illustration.frame)+8,width,48);
    self.errorLabel.preferredMaxLayoutWidth=width;
    self.errorLabel.alignment=NSTextAlignmentCenter;
    [self.illustration layoutSubtreeIfNeeded];
    return;
  }
  CGFloat width=MIN(1040,MAX(0,NSWidth(self.bounds))),height=320;
  CGFloat x=floor((NSWidth(self.bounds)-width)/2),y=MAX(8,floor((NSHeight(self.bounds)-height)/2));
  CGFloat leftWidth=MIN(420,width*0.46);
  self.intro.frame=NSMakeRect(x,y+58,leftWidth,54);
  self.intro.preferredMaxLayoutWidth=leftWidth;
  self.instructions.frame=NSMakeRect(x,y+132,leftWidth,96);
  self.instructions.preferredMaxLayoutWidth=leftWidth;
  self.errorLabel.frame=NSMakeRect(x,y+244,leftWidth,60);
  self.errorLabel.preferredMaxLayoutWidth=leftWidth;
  CGFloat available=MAX(0,width-leftWidth-32),imageWidth=available,imageHeight=height;
  if([self.illustration isKindOfClass:RadiusNuxImportInstructionHero.class]){
    NSSize size=[(RadiusNuxImportInstructionHero*)self.illustration preferredSizeForWidth:available maximumHeight:height];
    imageWidth=size.width;imageHeight=size.height;
  }else if([self.illustration isKindOfClass:NSImageView.class]){
    NSSize size=[(NSImageView*)self.illustration image].size;
    if(size.width>0&&size.height>0){
      CGFloat scale=MIN(available/size.width,height/size.height);
      imageWidth=size.width*scale;imageHeight=size.height*scale;
    }
  }
  self.illustration.frame=NSMakeRect(x+leftWidth+32+(available-imageWidth)/2,y+(height-imageHeight)/2,imageWidth,imageHeight);
}
- (void)setFrameSize:(NSSize)size { [super setFrameSize:size];[self layout]; }
@end
// Existing credential harnesses keep the same type while sharing the layout.
@compatibility_alias RadiusNuxPasswordImportContent RadiusNuxImportInstructionContent;

static RadiusNuxImportInstructionContent* RadiusNuxInstallImportInstructionContent(RadiusSettingsOnboardingPage* page) {
  [page setDocumentHeight:336];
  RadiusNuxImportInstructionContent* content=[[RadiusNuxImportInstructionContent alloc] initWithFrame:
    NSMakeRect(24,0,MAX(0,NSWidth(page.body.bounds)-48),NSHeight(page.body.bounds))];
  content.autoresizingMask=NSViewWidthSizable|NSViewHeightSizable;
  [page.body addSubview:content];
  return content;
}


static NSString* RadiusNuxImportMetadataText(id raw, NSUInteger limit) {
  NSString* text = [raw isKindOfClass:NSString.class] ? raw : @"";
  return text.length > limit ? [text substringToIndex:limit] : text;
}
static NSArray* RadiusNuxImportPreviewItems(id raw) {
  NSMutableArray* items = [NSMutableArray array];
  for (id item in NativeArray(raw) ?: @[]) {
    if (![item isKindOfClass:NSDictionary.class]) continue;
    NSMutableDictionary* clean = [NSMutableDictionary dictionary];
    for (NSString* key in @[@"title", @"url", @"domain"])
      if ([item[key] isKindOfClass:NSString.class]) clean[key] = RadiusNuxImportMetadataText(item[key], [key isEqual:@"url"] ? 4096 : 512);
    NSString* favicon = RadiusNuxImportMetadataText(item[@"faviconDataUrl"], 262144);
    if ([favicon hasPrefix:@"data:image/"]) clean[@"faviconDataUrl"] = favicon;
    if ([item[@"pinned"] isKindOfClass:NSNumber.class]) clean[@"pinned"] = @([item[@"pinned"] boolValue]);
    [items addObject:clean]; if (items.count == 64) break;
  }
  return items;
}
@implementation RadiusNuxSafariDropZone
- (instancetype)initWithFrame:(NSRect)frame {
  self = [super initWithFrame:frame];
  if (self) {
    self.labelField.font = [NSFont systemFontOfSize:13];
    self.labelField.textColor = NSColor.labelColor;
    self.iconView.contentTintColor = NSColor.secondaryLabelColor;
    [self updateSettingsAppearance];
  }
  return self;
}
- (void)updateSettingsAppearance {
  self.layer.backgroundColor = SettingsCardBackgroundColorForView(self).CGColor;
  self.borderLayer.strokeColor = NSColor.separatorColor.CGColor;
}
- (void)viewDidChangeEffectiveAppearance { [super viewDidChangeEffectiveAppearance]; [self updateSettingsAppearance]; }
- (void)mouseEntered:(NSEvent*)event { [self updateSettingsAppearance]; }
- (void)mouseExited:(NSEvent*)event { [self updateSettingsAppearance]; }
@end
