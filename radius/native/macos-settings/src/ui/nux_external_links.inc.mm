// A still Launch notes page in native Radius chrome. No message overlays,
// click cues, or playback clock; the document is visible from the first frame.
#import "nux_google_docs.inc.mm"

static NSString* RadiusNuxDocsFaviconDataURL(void) {
  static NSString* uri;
  static dispatch_once_t once;
  dispatch_once(&once,^{
    NSData* data=[NSData dataWithContentsOfFile:SettingsAssetPath(@"settings/nux/external-links/google-docs.png")];
    uri=data?[@"data:image/png;base64," stringByAppendingString:[data base64EncodedStringWithOptions:0]]:@"";
  });
  return uri;
}

@interface RadiusNuxExternalAppIcon : FlippedView
@property(nonatomic) NSUInteger source;
@property(nonatomic,strong) NSImage* appImage;
@end
@implementation RadiusNuxExternalAppIcon
- (void)setSource:(NSUInteger)source {
  _source=source;
  NSString* name=@[@"mail",@"messages",@"slack"][source];
  self.appImage=SettingsAssetImage([NSString stringWithFormat:@"settings/nux/external-links/%@.png",name]);
  self.needsDisplay=YES;
}
- (void)drawRect:(NSRect)dirty {
  // Preserve the installed artwork's own silhouette, highlights and padding.
  NSRect icon=NSMakeRect((NSWidth(self.bounds)-72)/2,(NSHeight(self.bounds)-72)/2,72,72);
  [self.appImage drawInRect:icon fromRect:NSZeroRect operation:NSCompositingOperationSourceOver
    fraction:1 respectFlipped:YES hints:@{NSImageHintInterpolation:@(NSImageInterpolationHigh)}];
}
- (void)viewDidChangeEffectiveAppearance {[super viewDidChangeEffectiveAppearance];self.needsDisplay=YES;}
@end

@interface RadiusNuxExternalLinksPreview : FlippedView
@property(nonatomic,strong) RadiusNuxImportWorkspacePreview* browser;
@property(nonatomic,strong) RadiusNuxGoogleDocsPage* document;
@property(nonatomic,strong) NSArray<RadiusNuxExternalAppIcon*>* appIcons;
@property(nonatomic,strong) NSTextField* documentTitle;
@end

@implementation RadiusNuxExternalLinksPreview
- (instancetype)initWithFrame:(NSRect)frame {
  self=[super initWithFrame:frame];if(!self)return nil;
  self.identifier=@"nux-external-links-preview";
  self.wantsLayer=YES;
  self.accessibilityElement=YES;self.accessibilityRole=NSAccessibilityImageRole;
  self.accessibilityLabel=@"Links clicked in Mail, Messages, and Slack open as tabs in Radius.";
  // Direct replay may reach this page before the tutorial initializes the
  // shared content-frame ABI. Without it the document receives a zero frame.
  RadiusNuxLoadExistingPreview();
  self.browser=[[RadiusNuxImportWorkspacePreview alloc]initWithFrame:NSZeroRect];
  [self addSubview:self.browser];
  self.document=[[RadiusNuxGoogleDocsPage alloc]initWithFrame:NSZeroRect];
  [self addSubview:self.document];
  self.document.layer.zPosition=1;
  self.documentTitle=self.document.titleLabel;
  NSMutableArray* icons=[NSMutableArray array];
  for(NSUInteger i=0;i<3;i++){
    RadiusNuxExternalAppIcon* icon=[[RadiusNuxExternalAppIcon alloc]initWithFrame:NSZeroRect];
    icon.source=i;[self addSubview:icon];[icons addObject:icon];
  }
  self.appIcons=icons;
  NSDictionary* example=@{@"title":@"Launch notes",@"detail":@"What ships this week, and who has each part.",
    @"body":@"The little things add up\n\nA few finishing touches before we share it.\n\n•  A simpler way to get started\n•  Everything you need, one tab away\n•  Ready for the team's feedback"};
  [self.document showExample:example];
  self.browser.workspace=@{@"selectedSpaceID":@"external-links",@"spaces":@[
    @{@"id":@"external-links",@"name":@"Personal",@"colorHex":@"#D9A8BC",@"selected":@YES,
      @"previewItems":@[@{@"title":@"Launch notes",@"url":@"https://docs.google.com/",
        @"faviconDataUrl":RadiusNuxDocsFaviconDataURL(),@"pinned":@NO}]}]};
  [self addSubview:self.document positioned:NSWindowAbove relativeTo:self.browser];
  [self layout];
  return self;
}
- (BOOL)acceptsFirstResponder {return NO;}
- (BOOL)canBecomeKeyView {return NO;}
- (NSView*)hitTest:(NSPoint)point {return nil;}
- (NSArray*)accessibilityChildren {return @[];}
- (void)layout {
  [super layout];
  CGFloat width=NSWidth(self.bounds),height=NSHeight(self.bounds);
  self.browser.frame=NSMakeRect(88,0,MAX(0,width-88),height);
  double x=0,y=0,w=0,h=0;
  if(RadiusNuxPreviewContentFrame&&self.browser.prototypeView)
    RadiusNuxPreviewContentFrame((__bridge void*)self.browser.prototypeView,&x,&y,&w,&h);
  // Host above the Swift prototype's composited blank-page layers, not inside
  // its wrapper. Convert its native content rectangle to our sibling space.
  self.document.frame=[self.browser convertRect:NSMakeRect(x,y,w,h) toView:self];
  CGFloat top=MAX(8,(height-272)/2);
  for(NSUInteger i=0;i<self.appIcons.count;i++)self.appIcons[i].frame=NSMakeRect(0,top+i*100,72,72);
}
- (void)setFrameSize:(NSSize)size {[super setFrameSize:size];[self layout];}
@end
