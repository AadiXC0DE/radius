#import <AppKit/AppKit.h>
#include <node_api.h>
#include <cstring>
// Process-local test access to the production AppKit controls. No global input.
@interface NSObject (SpaceLookTest)
- (void)visitSettingsRoute:(NSDictionary*)route;
- (void)showSpaceColorMenu:(NSView*)sender;
- (void)showSpaceIconPicker:(NSView*)sender;
- (void)pickColor:(NSButton*)sender;
- (void)chooseDrawing:(NSButton*)sender;
- (void)changeAppearance:(id)sender;
- (void)rebuildGrid;
- (BOOL)moveBy:(NSInteger)offset;
@end
static NSView* Find(NSView* root, NSString* name) {
  if ([root.accessibilityLabel isEqual:name] || [root.identifier isEqual:name] || [root.accessibilityIdentifier isEqual:name] || [NSStringFromClass(root.class) hasSuffix:name]) return root;
  for (NSView* child in root.subviews) if (NSView* found=Find(child,name)) return found;
  return nil;
}
static napi_value Probe(napi_env env,napi_callback_info info) {
  size_t argc=3,length=0; napi_value args[3],result;void* bytes=nullptr;
  napi_get_cb_info(env,info,&argc,args,nullptr,nullptr);
  if (!getenv("RADIUS_SPACE_LOOK_TEST") || argc!=3 || napi_get_buffer_info(env,args[0],&bytes,&length)!=napi_ok || length!=sizeof(void*)) {napi_throw_error(env,nullptr,"Owned Look harness only");return nullptr;}
  char operation[64]={},value[4096]={};napi_get_value_string_utf8(env,args[1],operation,sizeof(operation),nullptr);napi_get_value_string_utf8(env,args[2],value,sizeof(value),nullptr);
  void* pointer=nullptr;std::memcpy(&pointer,bytes,sizeof(pointer));NSWindow* browser=[(__bridge NSView*)pointer window];
  if (!browser) {napi_throw_error(env,nullptr,"No owned browser window");return nullptr;}
  NSString* argument=[NSString stringWithUTF8String:value];
  id controller=nil;NSWindow* settings=nil;
  for (NSWindow* window in NSApp.windows) if ([NSStringFromClass(window.windowController.class) isEqual:@"PreferencesWindowController"]) {controller=window.windowController;settings=window;break;}
  @try {
    if (!strcmp(operation,"look-capture")) {
      NSView* view=Find(browser.contentView,@"radius.native-shell.window-glass");
      [browser.contentView layoutSubtreeIfNeeded];
      NSBitmapImageRep* rep=[view bitmapImageRepForCachingDisplayInRect:view.bounds];[view cacheDisplayInRect:view.bounds toBitmapImageRep:rep];
      if (!rep || ![[rep representationUsingType:NSBitmapImageFileTypePNG properties:@{}]writeToFile:argument atomically:YES]) @throw [NSException exceptionWithName:@"capture" reason:@"No Look image" userInfo:nil];
    } else if (!strcmp(operation,"space-position")) {
      [browser.contentView layoutSubtreeIfNeeded];
      NSView* view=Find(browser.contentView,[@"radius.native-shell.space." stringByAppendingString:argument]);
      if (!view) @throw [NSException exceptionWithName:@"missing" reason:@"No Space button" userInfo:nil];
      napi_create_double(env,[view convertPoint:NSZeroPoint toView:browser.contentView].x,&result);return result;
    } else {
      if (!controller) @throw [NSException exceptionWithName:@"missing" reason:@"No Settings controller" userInfo:nil];
      if (!strcmp(operation,"detail")) [controller visitSettingsRoute:@{@"paneId":@"spaces",@"spaceId":argument}];
      else if (!strcmp(operation,"look")) [controller showSpaceColorMenu:[controller valueForKey:@"spaceLookAnchor"]];
      else if (!strcmp(operation,"reset-menu")) {
        NSView* editor=[controller valueForKey:@"spaceLookEditor"];
        [(NSButton*)Find(editor,@"More Look options") performClick:nil];
      } else if (!strcmp(operation,"reset")) {
        for (NSWindow* window in NSApp.windows) if ([NSStringFromClass(window.class)isEqual:@"RadiusSettingsMenuPanel"]) {
          [(NSButton*)Find(window.contentView,@"RadiusSettingsMenuRow") performClick:nil];break;
        }
      } else if (!strcmp(operation,"gradient")) {
        id editor=[controller valueForKey:@"spaceLookEditor"];[editor setValue:@1 forKey:@"palettePage"];NSButton* choice=[NSButton new];choice.tag=0;[editor pickColor:choice];
      } else if (!strcmp(operation,"drawing")) {NSButton* choice=[NSButton new];choice.identifier=argument;[[controller valueForKey:@"spaceLookEditor"]chooseDrawing:choice];}
      else if (!strcmp(operation,"dark")) {id editor=[controller valueForKey:@"spaceLookEditor"];[[editor valueForKey:@"appearancePicker"]setSelectedSegment:2];[editor changeAppearance:nil];}
      else if (!strcmp(operation,"icon")) {
        NSView* hero=Find(settings.contentView,@"RadiusSettingsSpaceIconButton");[controller showSpaceIconPicker:hero];
        id popover=[controller valueForKey:@"spaceIconPopover"];id picker=[[popover contentViewController] view];
        [[picker valueForKey:@"tabs"]setSelectedSegment:1];[[picker valueForKey:@"search"]setStringValue:argument];[picker rebuildGrid];
        NSCollectionView* grid=[[picker valueForKey:@"scroll"]documentView];[grid layoutSubtreeIfNeeded];[(NSButton*)[grid itemAtIndexPath:[NSIndexPath indexPathForItem:0 inSection:0]].view performClick:nil];
      } else if (!strcmp(operation,"reorder")) {
        [controller visitSettingsRoute:@{@"paneId":@"spaces"}];
        NSView* list=Find(settings.contentView,@"RadiusSettingsSpaceList");
        for (NSView* row in list.subviews) if ([row isKindOfClass:NSClassFromString(@"RadiusSettingsSpaceRow")] && [[row valueForKey:@"spaceId"]isEqual:argument]) {[row moveBy:1];break;}
      } else if (!strcmp(operation,"settings-capture")) {
        NSBitmapImageRep* rep=[settings.contentView bitmapImageRepForCachingDisplayInRect:settings.contentView.bounds];[settings.contentView cacheDisplayInRect:settings.contentView.bounds toBitmapImageRep:rep];
        [[rep representationUsingType:NSBitmapImageFileTypePNG properties:@{}]writeToFile:argument atomically:YES];
      } else if (!strcmp(operation,"look-open")) {napi_get_boolean(env,[[controller valueForKey:@"spaceLookPopover"]isShown],&result);return result;}
      else @throw [NSException exceptionWithName:@"unknown" reason:@"Unknown test operation" userInfo:nil];
      if (settings.visible) {
        BOOL contained=NO; for (NSScreen* screen in NSScreen.screens) if ([[screen.deviceDescription objectForKey:@"NSScreenNumber"]unsignedIntValue]==strtoul(getenv("CODEX_VIRTUAL_DISPLAY_ID"),nullptr,10)) contained=NSContainsRect(screen.frame,settings.frame);
        if (!contained) @throw [NSException exceptionWithName:@"placement" reason:@"Settings left leased display" userInfo:nil];
      }
    }
  } @catch(NSException* exception) {napi_throw_error(env,nullptr,exception.reason.UTF8String);return nullptr;}
  napi_get_boolean(env,true,&result);return result;
}
static napi_value Init(napi_env env,napi_value exports){napi_property_descriptor property={"probe",nullptr,Probe,nullptr,nullptr,nullptr,napi_default,nullptr};napi_define_properties(env,exports,1,&property);return exports;}
NAPI_MODULE(NODE_GYP_MODULE_NAME,Init)
