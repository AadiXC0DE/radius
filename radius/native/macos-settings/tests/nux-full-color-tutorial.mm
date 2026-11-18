// Actual shared editor and tutorial host. Offscreen only; no imports or commands.
#import "../src/macos_settings_bridge.mm"
#include <stdio.h>
static NSUInteger checks,failures;
static void Check(BOOL okay,NSString* message){checks++;if(!okay){failures++;fprintf(stderr,"FAIL %s\n",message.UTF8String);}}
static NSArray<NSView*>* Descendants(NSView* root){NSMutableArray* result=[NSMutableArray array];for(NSView* child in root.subviews){[result addObject:child];[result addObjectsFromArray:Descendants(child)];}return result;}
static BOOL Placeholder(NSString* text){
  static NSRegularExpression* expression;static dispatch_once_t once;
  dispatch_once(&once,^{expression=[NSRegularExpression regularExpressionWithPattern:@"(?i)\\b(?:demo|sample)\\b|preview\\s+content|static\\s+tutorial\\s+preview|local\\s+tutorial\\s+project|no\\s+(?:account\\s+is\\s+connected|files\\s+opened|terminal\\s+process\\s+is\\s+running)" options:0 error:nil];});
  return [expression firstMatchInString:text?:@"" options:0 range:NSMakeRange(0,text.length)]!=nil;
}
static BOOL VisibleIn(NSView* view,NSView* root){
  if(NSIsEmptyRect(view.bounds)||!NSIntersectsRect([view convertRect:view.bounds toView:root],root.bounds))return NO;
  for(NSView* ancestor=view;ancestor;ancestor=ancestor.superview){
    if(ancestor.hidden||ancestor.alphaValue<=0.001||(ancestor.layer&&(ancestor.layer.hidden||ancestor.layer.opacity<=0.001)))return NO;
    if(ancestor==root)return YES;
  }return NO;
}
static void CheckControlCopy(NSView* root){
  for(NSView* view in Descendants(root))if(VisibleIn(view,root)){
    NSString* text=@"";
    if([view isKindOfClass:NSTextField.class])text=[(NSTextField*)view stringValue];
    else if([view isKindOfClass:NSTextView.class])text=[(NSTextView*)view string];
    else if([view isKindOfClass:NSButton.class]&&[(NSButton*)view imagePosition]!=NSImageOnly)text=[(NSButton*)view title];
    Check(!Placeholder(text),[NSString stringWithFormat:@"No visible fixture/disclaimer label: %@",text]);
  }
}

// Production sidebar/omnibox labels paint attributed strings directly; they
// are not NSTextFields and their Swift properties need not be ObjC-visible.
// Observe actual text-paint calls during an offscreen render, in this test
// process only. AX help/value, identifiers and undrawn backing strings are not
// drawing calls and must not cause false failures. Restore hooks immediately.
static NSMutableArray<NSString*>* paintedStrings;
@interface NSAttributedString (NuxPaintAudit)
- (void)nuxAuditDrawWithRect:(NSRect)rect options:(NSStringDrawingOptions)options context:(NSStringDrawingContext*)context;
- (void)nuxAuditDrawInRect:(NSRect)rect;
- (void)nuxAuditDrawAtPoint:(NSPoint)point;
@end
@implementation NSAttributedString (NuxPaintAudit)
- (void)nuxAuditDrawWithRect:(NSRect)rect options:(NSStringDrawingOptions)options context:(NSStringDrawingContext*)context {
  if(!NSIsEmptyRect(rect)&&self.length)[paintedStrings addObject:self.string];[self nuxAuditDrawWithRect:rect options:options context:context];
}
- (void)nuxAuditDrawInRect:(NSRect)rect {
  if(!NSIsEmptyRect(rect)&&self.length)[paintedStrings addObject:self.string];[self nuxAuditDrawInRect:rect];
}
- (void)nuxAuditDrawAtPoint:(NSPoint)point {
  if(self.length)[paintedStrings addObject:self.string];[self nuxAuditDrawAtPoint:point];
}
@end
static void TogglePaintAudit(void){
  Class cls=NSAttributedString.class;
  for(NSArray<NSString*>* pair in @[@[@"drawWithRect:options:context:",@"nuxAuditDrawWithRect:options:context:"],
    @[@"drawInRect:",@"nuxAuditDrawInRect:"],@[@"drawAtPoint:",@"nuxAuditDrawAtPoint:"]]){
    Method original=class_getInstanceMethod(cls,NSSelectorFromString(pair[0]));
    Method audit=class_getInstanceMethod(cls,NSSelectorFromString(pair[1]));
    if(!original||!audit)abort();method_exchangeImplementations(original,audit);
  }
}
static NSArray<NSString*>* OffscreenPaintedStrings(NSView* root){
  [root layoutSubtreeIfNeeded];paintedStrings=[NSMutableArray array];TogglePaintAudit();
  @try {
    NSBitmapImageRep* bitmap=[root bitmapImageRepForCachingDisplayInRect:root.bounds];
    Check(bitmap!=nil,@"Offscreen paint audit obtains a bitmap without a display");
    if(bitmap)[root cacheDisplayInRect:root.bounds toBitmapImageRep:bitmap];
  }@finally {TogglePaintAudit();}
  NSArray* result=paintedStrings.copy;paintedStrings=nil;return result;
}
@interface NuxPaintAuditProbe : NSView
@end
@implementation NuxPaintAuditProbe
- (void)drawRect:(NSRect)dirtyRect {
  NSAttributedString* text=[[NSAttributedString alloc]initWithString:@"Painted sample" attributes:@{NSFontAttributeName:[NSFont systemFontOfSize:13]}];
  [text drawWithRect:NSMakeRect(4,4,180,24) options:NSStringDrawingUsesLineFragmentOrigin context:nil];
}
@end
static void CheckPaintAudit(void){
  NuxPaintAuditProbe* probe=[[NuxPaintAuditProbe alloc]initWithFrame:NSMakeRect(0,0,220,44)];
  probe.accessibilityHelp=@"Accessibility-only demo help";
  NSTextField* hidden=[NSTextField labelWithString:@"Undrawn sample label"];hidden.frame=probe.bounds;hidden.hidden=YES;[probe addSubview:hidden];
  NSArray* strings=OffscreenPaintedStrings(probe);
  Check([strings containsObject:@"Painted sample"],@"Paint audit detects custom-drawn text without relying on accessibility");
  Check(![strings containsObject:probe.accessibilityHelp]&&![strings containsObject:hidden.stringValue],
    @"AX-only disclaimers and undrawn hidden text do not count as visible labels");
}
static void CheckBrowserGeometry(RadiusSettingsNuxBrowserDemo* demo){
  NSView* canvas=demo.prototypeView.superview;
  Check(canvas!=nil&&NSEqualRects(canvas.frame,demo.bounds)&&NSEqualSizes(canvas.bounds.size,demo.bounds.size),
    @"Tutorial content canvas fills the actual browser view without scaling or letterboxing");
  Check(NSEqualRects(demo.prototypeView.frame,canvas.bounds)&&NSEqualSizes(demo.prototypeView.bounds.size,demo.bounds.size),
    @"Production chrome reflows at the real view size, not a 960x430 drawing canvas");
  NSRect content=[demo browserContentFrame];
  Check(!NSIsEmptyRect(content)&&NSContainsRect(demo.prototypeView.bounds,content),@"Native browser supplies a nonempty content rectangle inside its actual bounds");
  BOOL agentBeat=demo.showsSampleContent&&(demo.beat==3||demo.beat==4);
  NSUInteger chatCount=0;
  for(NSView* child in Descendants(demo)){
    if([child isKindOfClass:RadiusSettingsNuxChatView.class])chatCount++;
    Check(![child.identifier isEqual:@"nux-demo-agent-composer"],@"No hand-drawn AppKit agent composer remains");
  }
  Check(chatCount==(agentBeat?1:0),@"Only agent work and result beats contain the actual WebKit chat host");
  if(agentBeat){
    RadiusSettingsNuxChatView* chat=demo.chatView;
    NSArray<NSValue*>* panes=[demo.prototypeView valueForKey:@"splitContentFrames"];
    NSArray<NSView*>* headers=[demo.prototypeView valueForKey:@"nativeSplitHeaderViews"];
    Check(panes.count==2&&headers.count==2&&[demo.prototypeView valueForKey:@"nativeSplitRowView"]!=nil,
      @"Both agent beats use the actual native split and its two title bars");
    if(panes.count==2)Check(NSEqualRects(chat.frame,panes[1].rectValue),@"Chat tracks the exact right native viewport through live resize");
    if(headers.count==2)Check(!NSIntersectsRect(chat.frame,headers[1].frame),@"Chat never covers the native pane title bar");
    Check(chat.superview==canvas&&NSEqualRects(chat.webView.frame,chat.bounds)&&chat.showsResult==(demo.beat==4),
      @"Working/result state and WebKit size stay synchronized with native pane layout");
    Check(!chat.acceptsFirstResponder&&[chat hitTest:NSMakePoint(10,10)]==nil&&
      !chat.webView.acceptsFirstResponder&&!chat.webView.canBecomeKeyView,
      @"Offscreen chat remains passive without taking input or keyboard navigation");
    Check(chat.window==nil&&chat.activeNavigation==nil&&chat.loadGeneration==0&&!chat.terminalReady,
      @"A windowless geometry check neither loads HTML nor claims actual React readiness");
    for(NSView* child in chat.subviews)Check(child==chat.webView||child==chat.unavailableLabel,
      @"Chat is a WebKit host, not replacement AppKit messages or input fields");
  }
  for(NSView* surface in canvas.subviews){
    if(surface==demo.prototypeView||!VisibleIn(surface,canvas))continue;
    // The passive OS chooser screenshot, like a real modal, covers chrome as
    // well as content. All webpage/terminal overlays stay in the native pane.
    NSRect allowed=[surface.identifier isEqual:@"nux-project-folder-picker"]?demo.prototypeView.bounds:content;
    Check(NSContainsRect(NSInsetRect(allowed,-1,-1),surface.frame),
      [NSString stringWithFormat:@"Tutorial content %@ fits native browser region: %@ in %@",surface.identifier,NSStringFromRect(surface.frame),NSStringFromRect(allowed)]);
    for(NSView* child in Descendants(surface)){
      if(child.hiddenOrHasHiddenAncestor||NSIsEmptyRect(child.frame))continue;
      // A scroll document can be intentionally larger than its clip view;
      // authored labels/buttons/groups must fit their immediate content parent.
      if([child isKindOfClass:NSClipView.class]||[child.superview isKindOfClass:NSClipView.class])continue;
      if(![child isKindOfClass:NSTextField.class]&&![child isKindOfClass:NSButton.class]&&
        ![child isKindOfClass:RadiusSettingsGroupView.class]&&![child isKindOfClass:RadiusSettingsNuxDemoSurface.class])continue;
      Check(NSContainsRect(NSInsetRect(child.superview.bounds,-1,-1),child.frame),
        [NSString stringWithFormat:@"Nested tutorial content %@ fits its parent: %@ in %@",child.identifier?:NSStringFromClass(child.class),NSStringFromRect(child.frame),NSStringFromRect(child.superview.bounds)]);
    }
  }
  CheckControlCopy(demo);
}
@interface NuxColorKeyProbe : NSWindow
@property NSUInteger nexts;
@property NSUInteger previous;
@end
@implementation NuxColorKeyProbe
- (void)orderWindow:(NSWindowOrderingMode)place relativeTo:(NSInteger)other{if(place!=NSWindowOut)abort();[super orderWindow:place relativeTo:other];}
- (void)selectNextKeyView:(id)sender{self.nexts++;}
- (void)selectPreviousKeyView:(id)sender{self.previous++;}
@end
static void Capture(NSView* view,NSString* filename){
  NSString* directory=NSProcessInfo.processInfo.environment[@"RADIUS_NUX_COMPONENT_CAPTURE_DIR"];if(!directory.length)return;
  [NSFileManager.defaultManager createDirectoryAtPath:directory withIntermediateDirectories:YES attributes:nil error:nil];
  [view layoutSubtreeIfNeeded];NSBitmapImageRep* bitmap=[view bitmapImageRepForCachingDisplayInRect:view.bounds];[view cacheDisplayInRect:view.bounds toBitmapImageRep:bitmap];
  Check([[bitmap representationUsingType:NSBitmapImageFileTypePNG properties:@{}] writeToFile:[directory stringByAppendingPathComponent:filename] atomically:YES],@"Offscreen render saved");
}
int main(){@autoreleasepool{
  [NSApplication sharedApplication];
  [NSApp setActivationPolicy:NSApplicationActivationPolicyProhibited];
  CheckPaintAudit();
  for(NSString* appearance in @[NSAppearanceNameAqua,NSAppearanceNameDarkAqua]){
    NSString* mode=[appearance isEqual:NSAppearanceNameAqua]?@"light":@"dark";
    RadiusSettingsNuxColorEditorHost* host=[[RadiusSettingsNuxColorEditorHost alloc]initWithFrame:NSMakeRect(0,0,288,262)];host.appearance=[NSAppearance appearanceNamed:appearance];
    RadiusSettingsColorEditor* editor=host.editor;
    Check(editor.class==RadiusSettingsColorEditor.class,@"Exact in-app editor class, not redraw");
    Check(editor.field.class==RadiusSettingsColorField.class,@"Exact shared field inside full editor");
    Check(editor.colorsOnly&&editor.appearancePicker.hidden&&editor.glassSlider.hidden&&editor.grainSlider.hidden,@"Color-only mode hides unrelated settings");
    Check(editor.field.tabExitsAfterLastPoint,@"NUX opts into bounded Tab traversal");
    NSMutableDictionary* initial=[RadiusDefaultLook(@"#336699") mutableCopy];initial[@"grain"]=@0.62;initial[@"transparency"]=@0.42;initial[@"appearance"]=@"dark";initial[@"shiftWithTabs"]=@YES;
    [editor configureLook:initial];
    __block NSUInteger previews=0;host.onLookPreview=^(NSDictionary* look){previews++;};
    [editor addColor:nil];Check(editor.field.colors.count==2,@"Actual add-color action works");
    [editor addColor:nil];Check(editor.field.colors.count==3&&!editor.addButton.enabled,@"Actual maximum-three guard works");
    NSPoint previous=editor.field.points[2].pointValue;[editor.field movePoint:NSMakePoint(.75,.25)];
    Check(!NSEqualPoints(previous,editor.field.points[2].pointValue)&&previews>0,@"Actual field publishes point edits");
    for(NSString* key in @[@"grain",@"transparency",@"appearance",@"shiftWithTabs"])
      Check([[editor lookValue][key] isEqual:initial[key]],@"Color-only draft preserves noncolor look");
    editor.palettePage=1;[editor rebuildPalette];NSButton* palette=nil;
    for(NSView* child in editor.palette.subviews)if([child isKindOfClass:RadiusSettingsLookSwatch.class]){palette=(NSButton*)child;break;}
    [editor pickColor:palette];Check(editor.field.colors.count==3,@"Original gradient palette retained");
    Capture(host,[NSString stringWithFormat:@"full-color-%@.png",mode]);
    [editor resetLook:nil];Check(editor.field.colors.count==1,@"Color reset restored default points");
    for(NSString* key in @[@"grain",@"transparency",@"appearance",@"shiftWithTabs"])
      Check([[editor lookValue][key] isEqual:initial[key]],@"Color reset does not reset unrelated look settings");
    RadiusSettingsColorEditor* settings=[[RadiusSettingsColorEditor alloc]initWithFrame:NSZeroRect];
    Check(!settings.colorsOnly&&!settings.appearancePicker.hidden&&!settings.glassSlider.hidden&&settings.footer!=nil,@"Default Settings retains complete editor");
    Check(!settings.field.tabExitsAfterLastPoint,@"Default Settings keyboard contract unchanged");
    NuxColorKeyProbe* window=[[NuxColorKeyProbe alloc]initWithContentRect:NSMakeRect(0,0,320,300) styleMask:NSWindowStyleMaskBorderless backing:NSBackingStoreBuffered defer:YES];window.releasedWhenClosed=NO;window.contentView=host;
    NSEvent* tab=[NSEvent keyEventWithType:NSEventTypeKeyDown location:NSZeroPoint modifierFlags:0 timestamp:0 windowNumber:0 context:nil characters:@"\t" charactersIgnoringModifiers:@"\t" isARepeat:NO keyCode:48];
    NSEvent* back=[NSEvent keyEventWithType:NSEventTypeKeyDown location:NSZeroPoint modifierFlags:NSEventModifierFlagShift timestamp:0 windowNumber:0 context:nil characters:@"\t" charactersIgnoringModifiers:@"\t" isARepeat:NO keyCode:48];
    [editor.field keyDown:tab];[editor.field keyDown:back];Check(window.nexts==1&&window.previous==1,@"Single point Tab exits forward and backward");
    [editor addColor:nil];editor.field.selectedPoint=0;[editor.field keyDown:tab];Check(editor.field.selectedPoint==1&&window.nexts==1,@"Tab reaches second point first");
    [editor.field keyDown:tab];Check(window.nexts==2,@"Last point exits without focus trap");window.contentView=nil;[window close];
    RadiusSettingsNuxBrowserDemo* demo=[[RadiusSettingsNuxBrowserDemo alloc]initWithFrame:NSMakeRect(0,0,912,484)];demo.appearance=[NSAppearance appearanceNamed:appearance];
    Check(demo.prototypeView!=nil,@"Existing Radius prototype loaded");
    NSInteger supportedBeats=0;
    for(NSInteger beat=0;beat<10;beat++){
      demo.beat=beat;Check(demo.beat==beat,@"All ten traced tutorial states remain reachable");supportedBeats++;
      [demo layoutSubtreeIfNeeded];
      for(NSView* child in Descendants(demo))Check(![child.identifier isEqual:@"nux-demo-omnibox"],@"No hand-drawn picker remains");
      NSView* picker=[demo.prototypeView valueForKey:@"nativePickerView"];
      Check(picker.hidden != (beat==2||beat==8),@"Native picker appears only for search or Terminal in Group");
      for(NSValue* size in @[[NSValue valueWithSize:NSMakeSize(912,484)],
        [NSValue valueWithSize:NSMakeSize(1080,604)],[NSValue valueWithSize:NSMakeSize(960,524)]]){
        RadiusSettingsNuxChatView* retainedChat=demo.chatView;
        WKWebView* retainedWebView=retainedChat.webView;
        [demo setFrameSize:size.sizeValue];[demo layoutSubtreeIfNeeded];CheckBrowserGeometry(demo);
        if(beat==3||beat==4)Check(demo.chatView==retainedChat&&demo.chatView.webView==retainedWebView,
          @"Resizing an agent beat retains its existing chat host and WebKit instance");
      }
      NSArray* strings=OffscreenPaintedStrings(demo);
      Check(strings.count>0,@"Paint audit observes real native text in every tutorial state");
      for(NSString* text in strings)Check(!Placeholder(text),[NSString stringWithFormat:@"Custom-drawn tutorial text has no visible fixture/disclaimer: %@",text]);
      Check(demo.window==nil,@"No displayed window");
      if(beat>=5)Capture(demo,[NSString stringWithFormat:@"tutorial-%ld-%@.png",(long)beat,mode]);
    }
    Check(supportedBeats==10,@"Verify the complete traced Add Project → folder chooser → group → terminal flow");
    demo.spaceLook=initial;demo.showsSampleContent=NO;
    Check(demo.spaceLook==initial||[demo.spaceLook isEqual:initial],@"Full look forwarded to existing native backdrop renderer");
    for(NSValue* size in @[[NSValue valueWithSize:NSMakeSize(728,480)],[NSValue valueWithSize:NSMakeSize(580,380)]]){
      [demo setFrameSize:size.sizeValue];[demo layoutSubtreeIfNeeded];
      Check(NSEqualSizes(demo.prototypeView.frame.size,size.sizeValue),@"Color browser fills the taller preview instead of letterboxing");
      Check(NSEqualSizes(demo.prototypeView.bounds.size,size.sizeValue),@"Native chrome reflows without stretching");
    }
    demo.showsSampleContent=YES;
    [demo layoutSubtreeIfNeeded];
    Check(NSEqualSizes(demo.prototypeView.bounds.size,demo.bounds.size)&&NSEqualRects(demo.prototypeView.frame,demo.bounds),
      @"Returning from color preview preserves actual bounds instead of restoring the old 960x430 canvas");
  }
  printf("%lu checks, %lu failures; no windows shown.\n",(unsigned long)checks,(unsigned long)failures);return failures?1:0;
}}
