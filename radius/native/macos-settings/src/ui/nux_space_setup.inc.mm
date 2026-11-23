#import <dlfcn.h>
// Unlike tutorial creation, this ABI requires source metadata before creating
// its first view. Never fall back to RadiusSettingsNuxBrowserDemo/sample data.
typedef void* (*RadiusNuxWorkspaceCreateFn)(double,double,const char*);
typedef void (*RadiusNuxWorkspaceUpdateFn)(void*,const char*);
static RadiusNuxWorkspaceCreateFn RadiusNuxWorkspaceCreate;
static RadiusNuxWorkspaceUpdateFn RadiusNuxWorkspaceUpdate;
static void RadiusNuxWorkspaceImageAnchor(void) {}
static BOOL RadiusNuxLoadWorkspacePreview(void) {
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    NSString* path=NSProcessInfo.processInfo.environment[@"RADIUS_NUX_PREVIEW_LIBRARY"];
    if(!path.length){
      Dl_info info={};dladdr((const void*)&RadiusNuxWorkspaceImageAnchor,&info);
      NSString* image=info.dli_fname?[NSString stringWithUTF8String:info.dli_fname]:@"";
      path=[[image stringByDeletingLastPathComponent] stringByAppendingPathComponent:@"libradius-nux-preview.dylib"];
    }
    void* library=dlopen(path.fileSystemRepresentation,RTLD_NOW|RTLD_LOCAL);
    if(library){
      RadiusNuxWorkspaceCreate=(RadiusNuxWorkspaceCreateFn)dlsym(library,"RadiusNuxPrototypeCreateWithWorkspaceJSON");
      RadiusNuxWorkspaceUpdate=(RadiusNuxWorkspaceUpdateFn)dlsym(library,"RadiusNuxPrototypeUpdateWorkspaceJSON");
    }
  });
  return RadiusNuxWorkspaceCreate && RadiusNuxWorkspaceUpdate;
}
@interface RadiusNuxImportWorkspacePreview : FlippedView
@property(nonatomic,copy) NSString* workspaceJSON;
@property(nonatomic,copy) NSDictionary* workspace;
@property(nonatomic,copy) NSDictionary* spaceLook;
@property(nonatomic,strong) NSColor* accentColor;
@property(nonatomic,copy) void (^onSelectWorkspace)(NSString*);
@property(nonatomic,strong,readonly) NSView* prototypeView;
@end
@implementation RadiusNuxImportWorkspacePreview {
  NSView* _prototypeView;
  NSTextField* _unavailable;
}
- (NSView*)prototypeView { return _prototypeView; }
- (instancetype)initWithFrame:(NSRect)frame {
  self=[super initWithFrame:frame];if(!self)return nil;
  self.identifier=@"nux-import-workspace-preview";self.accessibilityLabel=@"Selected browser spaces preview";
  _unavailable=RadiusOnboardingLabel(@"Browser preview unavailable",NSMakeRect(12,12,MAX(0,frame.size.width-24),44),NO);
  [self addSubview:_unavailable];return self;
}
- (void)setWorkspaceJSON:(NSString*)json {
  if([_workspaceJSON isEqual:json])return;
  _workspaceJSON=[json copy];
  NSData* data=[json dataUsingEncoding:NSUTF8StringEncoding];
  _workspace=data?[NSJSONSerialization JSONObjectWithData:data options:0 error:nil]:nil;
  if(!json.length||!RadiusNuxLoadWorkspacePreview())return;
  if(!_prototypeView){
    _prototypeView=(__bridge_transfer NSView*)RadiusNuxWorkspaceCreate(960,430,json.UTF8String);
    if(_prototypeView){[_unavailable removeFromSuperview];[self addSubview:_prototypeView];}
  }else RadiusNuxWorkspaceUpdate((__bridge void*)_prototypeView,json.UTF8String);
  // Review and customization share not just the browser view, but its complete
  // Look. An accent alone loses glass, gradient and grain until Continue.
  for(NSDictionary* space in NativeArray(_workspace[@"spaces"])?:@[]) {
    if([space[@"id"] isEqual:_workspace[@"selectedSpaceID"]]&&[space[@"look"] isKindOfClass:NSDictionary.class]) {
      self.spaceLook=space[@"look"];
      break;
    }
  }
  [self layout];
}
- (void)setWorkspace:(NSDictionary*)workspace {
  NSData* data=[NSJSONSerialization dataWithJSONObject:workspace?:@{@"spaces":@[]} options:0 error:nil];
  self.workspaceJSON=[[NSString alloc]initWithData:data encoding:NSUTF8StringEncoding];
}
- (void)setSpaceLook:(NSDictionary*)look {
  _spaceLook=[look copy];
  NSData* data=look?[NSJSONSerialization dataWithJSONObject:look options:0 error:nil]:nil;
  NSString* json=data?[[NSString alloc]initWithData:data encoding:NSUTF8StringEncoding]:nil;
  SEL selector=NSSelectorFromString(@"configureLookJSON:");
  if([_prototypeView respondsToSelector:selector])((BOOL(*)(id,SEL,id))objc_msgSend)(_prototypeView,selector,json);
}
- (void)setOnSelectWorkspace:(void (^)(NSString*))handler {
  _onSelectWorkspace=[handler copy];[_prototypeView setValue:handler forKey:@"onSelectWorkspace"];
  self.accessibilityRole=handler?NSAccessibilityGroupRole:NSAccessibilityImageRole;
}
- (void)layout {
  [super layout];
  // Reflow the real browser at the preview's size; don't letterbox or stretch it.
  _prototypeView.frame=self.bounds;
  _prototypeView.bounds=NSMakeRect(0,0,NSWidth(self.bounds),NSHeight(self.bounds));
}
- (void)setFrameSize:(NSSize)size { [super setFrameSize:size];[self layout]; }
- (NSView*)hitTest:(NSPoint)point {
  return self.onSelectWorkspace?[_prototypeView hitTest:[self convertPoint:point fromView:self.superview]]:nil;
}
- (NSArray*)accessibilityChildren {return self.onSelectWorkspace?@[_prototypeView]:@[];}
- (BOOL)acceptsFirstResponder { return NO; }
@end

// Both phases share this stage and its native preview. The browser slides into
// the list's column while the full color editor replaces its former right side.
@interface RadiusNuxSpaceSetupContent : FlippedView
@property(nonatomic,strong) RadiusNuxImportWorkspacePreview* preview;
@property(nonatomic,strong) NSScrollView* listScroll;
@property(nonatomic,strong) RadiusSettingsGroupView* editorGroup;
@property(nonatomic) BOOL customizing;
- (void)showCustomizationAnimated:(BOOL)animated;
@end
@implementation RadiusNuxSpaceSetupContent
- (void)layout {
  [super layout];
  CGFloat left=MIN(320,MAX(288,NSWidth(self.bounds)*0.34));
  CGFloat browserWidth=MAX(0,NSWidth(self.bounds)-left-24);
  self.listScroll.frame=NSMakeRect(0,0,left,NSHeight(self.bounds)-84);
  self.listScroll.hidden=self.customizing;
  self.preview.frame=NSMakeRect(self.customizing?0:left+24,0,browserWidth,NSHeight(self.bounds));
  CGFloat editorWidth=MIN(288,left),editorHeight=NSHeight(self.editorGroup.frame)?:334;
  self.editorGroup.frame=NSMakeRect(browserWidth+24+(left-editorWidth)/2,MAX(0,(NSHeight(self.bounds)-editorHeight)/2),editorWidth,editorHeight);
  for(NSView* child in self.editorGroup.subviews)
    if([child isKindOfClass:RadiusSettingsNuxColorEditorHost.class])child.frame=NSMakeRect(0,0,editorWidth,334);
  NSView* list=self.listScroll.documentView;
  [list setFrameSize:NSMakeSize(left,NSHeight(list.frame))];
  for(NSView* row in list.subviews){
    [row setFrameSize:NSMakeSize(left,NSHeight(row.frame))];
    for(NSView* label in row.subviews)label.frame=NSMakeRect(8,0,left-56,NSHeight(row.bounds));
  }
}
- (void)setFrameSize:(NSSize)size {[super setFrameSize:size];[self layout];}
- (void)showCustomizationAnimated:(BOOL)animated {
  BOOL entering=!self.customizing;
  CGFloat oldX=NSMinX(self.preview.frame);
  self.preview.wantsLayer=YES;
  CALayer* presentation=self.preview.layer.presentationLayer;
  if(presentation)oldX+=presentation.transform.m41;
  self.customizing=YES;
  [self layout];
  [self.preview.layer removeAnimationForKey:@"nux-space-browser-left"];
  [self.editorGroup.layer removeAnimationForKey:@"nux-space-editor-in"];
  if(!animated||!entering||NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion)return;
  self.editorGroup.wantsLayer=YES;
  CABasicAnimation* fade=[CABasicAnimation animationWithKeyPath:@"opacity"];
  fade.fromValue=@0;fade.toValue=@1;fade.duration=RadiusInteractionDuration;
  [self.editorGroup.layer addAnimation:fade forKey:@"nux-space-editor-in"];
  CABasicAnimation* shift=[CABasicAnimation animationWithKeyPath:@"transform.translation.x"];
  shift.fromValue=@(oldX-NSMinX(self.preview.frame));shift.toValue=@0;
  shift.duration=RadiusInteractionDuration;
  shift.timingFunction=[CAMediaTimingFunction functionWithName:kCAMediaTimingFunctionEaseInEaseOut];
  [self.preview.layer addAnimation:shift forKey:@"nux-space-browser-left"];
}
@end
