#import <AppKit/AppKit.h>
#import <objc/runtime.h>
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
// Only the owned fixture window reports this synthetic pointer/key status.
// This exercises tracking without activating Radius or moving the user's mouse.
static NSPoint tooltipPointer;
static __weak NSWindow* tooltipWindow;
static IMP originalTooltipPointer, originalTooltipKey;
static NSUInteger NoPressedButtons(id self, SEL cmd) { return 0; }
static id NoGlobalTooltipMonitor(id self, SEL cmd, NSEventMask mask, id handler) { return nil; }
static NSPoint TooltipPointer(id self, SEL cmd) { return self==tooltipWindow ? tooltipPointer : ((NSPoint(*)(id,SEL))originalTooltipPointer)(self,cmd); }
static BOOL TooltipKey(id self, SEL cmd) { return self==tooltipWindow ? YES : ((BOOL(*)(id,SEL))originalTooltipKey)(self,cmd); }
static napi_value Probe(napi_env env,napi_callback_info info) {
  size_t argc=3,length=0; napi_value args[3],result;void* bytes=nullptr;
  napi_get_cb_info(env,info,&argc,args,nullptr,nullptr);
  if (!getenv("RADIUS_SPACE_LOOK_TEST") || argc!=3 || napi_get_buffer_info(env,args[0],&bytes,&length)!=napi_ok || length!=sizeof(void*)) {napi_throw_error(env,nullptr,"Owned Look harness only");return nullptr;}
  char operation[64]={},value[4096]={};napi_get_value_string_utf8(env,args[1],operation,sizeof(operation),nullptr);napi_get_value_string_utf8(env,args[2],value,sizeof(value),nullptr);
  // A closed BrowserWindow's native handle is no longer safe to dereference.
  // Visibility checks after parent-close only inspect this fixture's panels.
  if (!strcmp(operation,"standalone-open")) {
    BOOL shown=NO;
    for(NSWindow* window in NSApp.windows) if(window.visible && ([window.accessibilityLabel isEqual:@"Space theme color"] || [window.accessibilityLabel isEqual:@"Space icon"])) shown=YES;
    napi_get_boolean(env,shown,&result);return result;
  }
  void* pointer=nullptr;std::memcpy(&pointer,bytes,sizeof(pointer));NSWindow* browser=[(__bridge NSView*)pointer window];
  if (!browser) {napi_throw_error(env,nullptr,"No owned browser window");return nullptr;}
  NSString* argument=[NSString stringWithUTF8String:value];
  id controller=nil;NSWindow* settings=nil;
  for (NSWindow* window in NSApp.windows) if ([NSStringFromClass(window.windowController.class) isEqual:@"PreferencesWindowController"]) {controller=window.windowController;settings=window;break;}
  @try {
    static __weak NSView* draggedSpace=nil;
    static NSPoint dragStart, dragPoint;
    if (!strncmp(operation,"tooltip-",8)) {
      if (!strcmp(operation,"tooltip-isolate")) {
        // The fixture uses a synthetic pointer. Physical-desktop input must not
        // cancel its tooltip; production keeps the normal global monitor.
        NSMutableDictionary* arguments=[[NSUserDefaults.standardUserDefaults volatileDomainForName:NSArgumentDomain] mutableCopy];
        arguments[@"radius.native-sidebar.presentation.version"]=@2;
        arguments[@"radius.native-sidebar.presentation.collapsed"]=@NO;
        arguments[@"radius.native-sidebar.presentation.width"]=@320;
        [NSUserDefaults.standardUserDefaults setVolatileDomain:arguments forName:NSArgumentDomain];
        Method method=class_getClassMethod(NSEvent.class,@selector(addGlobalMonitorForEventsMatchingMask:handler:));
        method_setImplementation(method,(IMP)NoGlobalTooltipMonitor);
        method_setImplementation(class_getClassMethod(NSEvent.class,@selector(pressedMouseButtons)),(IMP)NoPressedButtons);
        napi_get_boolean(env,true,&result);return result;
      }
      if (!strcmp(operation,"tooltip-visible")) {
        NSWindow* tooltip=nil;
        for(NSWindow* w in NSApp.windows) if(w.visible && [w.accessibilityLabel isEqual:@"Radius tooltip"]) tooltip=w;
        if(tooltip && (tooltip.parentWindow!=browser || tooltip.canBecomeKeyWindow || !tooltip.ignoresMouseEvents || tooltip.level<=browser.level || tooltip.frame.size.width<30 || tooltip.frame.size.height<20))
          @throw [NSException exceptionWithName:@"tooltip" reason:@"Incorrect tooltip ownership or level" userInfo:nil];
        napi_get_boolean(env,tooltip!=nil,&result);return result;
      }
      [browser.contentView layoutSubtreeIfNeeded];
      NSView* view=Find(browser.contentView,[@"radius.native-shell.space." stringByAppendingString:argument]);
      if(!view) @throw [NSException exceptionWithName:@"tooltip" reason:@"Missing Space" userInfo:nil];
      if(!strcmp(operation,"tooltip-enter")) {
        if(!tooltipWindow) {
          Class cls=object_getClass(browser);
          originalTooltipPointer=class_getMethodImplementation(cls,@selector(mouseLocationOutsideOfEventStream));
          originalTooltipKey=class_getMethodImplementation(cls,@selector(isKeyWindow));
          class_replaceMethod(cls,@selector(mouseLocationOutsideOfEventStream),(IMP)TooltipPointer,method_getTypeEncoding(class_getInstanceMethod(cls,@selector(mouseLocationOutsideOfEventStream))));
          class_replaceMethod(cls,@selector(isKeyWindow),(IMP)TooltipKey,"B@:");
          tooltipWindow=browser;
        }
      }
      tooltipPointer=[view convertPoint:NSMakePoint(NSMidX(view.bounds),NSMidY(view.bounds)) toView:nil];
      for(NSTrackingArea* area in view.trackingAreas) if([NSStringFromClass([area.owner class]) hasSuffix:@"RadiusNativeTooltip"]) {
        NSEvent* e=[NSEvent enterExitEventWithType:NSEventTypeMouseEntered location:tooltipPointer modifierFlags:0 timestamp:0 windowNumber:browser.windowNumber context:nil eventNumber:1 trackingNumber:0 userData:nil];
        if(!strcmp(operation,"tooltip-enter")) [area.owner mouseEntered:e];
        else if(!strcmp(operation,"tooltip-exit")) [area.owner mouseExited:e];
        else if(!strcmp(operation,"tooltip-hide-source")) view.hidden=YES;
      }
    } else if (!strncmp(operation,"page-actions-",13)) {
      NSView* floating=Find(browser.contentView,@"radius.native-shell.floating-sidebar-backdrop");
      if(!strcmp(operation,"page-actions-collapsed")) { napi_get_boolean(env,floating && !floating.hidden,&result); return result; }
      NSWindow* panel=nil;
      for(NSWindow* window in NSApp.windows) if(window.visible && Find(window.contentView,@"radius.page-actions.quick")) { panel=window; break; }
      if(!strcmp(operation,"page-actions-open")) { napi_get_boolean(env,panel!=nil,&result); return result; }
      if(!panel || !Find(panel.contentView,@"radius.page-actions.extensions-section"))
        @throw [NSException exceptionWithName:@"missing" reason:@"Shortcut must open the page actions and extensions card" userInfo:nil];
      for(NSString* label in @[@"Share",@"Copy Link",@"Split"])
        if(!Find(panel.contentView,label)) @throw [NSException exceptionWithName:@"missing" reason:label userInfo:nil];
      if([argument isEqual:@"collapsed"] && (!floating || floating.hidden || floating.alphaValue<0.99))
        @throw [NSException exceptionWithName:@"reveal" reason:@"Shortcut must reveal the collapsed sidebar" userInfo:nil];
      if(!strcmp(operation,"page-actions-manage")) [(NSButton*)Find(panel.contentView,@"radius.page-actions.add-extension") performClick:nil];
    } else if (!strncmp(operation,"standalone-",11)) {
      NSWindow* panel=nil;
      for (NSWindow* w in NSApp.windows) if (w.visible && ([w.accessibilityLabel isEqual:@"Space theme color"] || [w.accessibilityLabel isEqual:@"Space icon"])) { panel=w; break; }
      if (!strcmp(operation,"standalone-open")) { napi_get_boolean(env,panel!=nil,&result);return result; }
      if (!panel) @throw [NSException exceptionWithName:@"missing" reason:@"No standalone theme popup" userInfo:nil];
      NSView* editor=Find(panel.contentView,@"RadiusSettingsColorEditor");
      if (!strcmp(operation,"standalone-isolate")) {
        // Keep physical-desktop clicks from cancelling this owned-display test.
        id owner=[panel valueForKey:@"owner"], monitor=[owner valueForKey:@"globalMonitor"];
        if(monitor){[NSEvent removeMonitor:monitor];[owner setValue:nil forKey:@"globalMonitor"];}
      } else if (!strcmp(operation,"standalone-placement")) {
        NSView* sidebar=Find(browser.contentView,@"radius.native-shell.sidebar");
        NSRect anchor=[browser convertRectToScreen:[sidebar convertRect:sidebar.bounds toView:nil]];
        if (NSMinX(panel.frame)<NSMaxX(anchor) || panel.parentWindow!=browser || panel.level<=browser.level || settings.visible)
          @throw [NSException exceptionWithName:@"placement" reason:@"Theme editor must sit right of the sidebar above the page without Settings" userInfo:nil];
        if (fabs(NSMinY(panel.frame)-NSMinY(anchor)-8)>1)
          @throw [NSException exceptionWithName:@"placement" reason:[NSString stringWithFormat:@"Space appearance picker must align to sidebar bottom: panel %@, sidebar %@, rect %@, size %@",NSStringFromRect(panel.frame),NSStringFromRect(anchor),NSStringFromRect([[panel valueForKey:@"owner"] positioningRect]),NSStringFromSize([[panel valueForKey:@"owner"] contentSize])] userInfo:nil];
      } else if (!strcmp(operation,"standalone-capture")) {
        NSBitmapImageRep* rep=[panel.contentView bitmapImageRepForCachingDisplayInRect:panel.contentView.bounds];
        [panel.contentView cacheDisplayInRect:panel.contentView.bounds toBitmapImageRep:rep];
        [[rep representationUsingType:NSBitmapImageFileTypePNG properties:@{}]writeToFile:argument atomically:YES];
      } else if (!strcmp(operation,"standalone-escape")) {
        [panel keyDown:[NSEvent keyEventWithType:NSEventTypeKeyDown location:NSZeroPoint modifierFlags:0 timestamp:0 windowNumber:panel.windowNumber context:nil characters:@"\x1b" charactersIgnoringModifiers:@"\x1b" isARepeat:NO keyCode:53]];
      } else if (!strcmp(operation,"standalone-outside")) {
        [NSApp sendEvent:[NSEvent mouseEventWithType:NSEventTypeLeftMouseDown location:NSMakePoint(850,300) modifierFlags:0 timestamp:0 windowNumber:browser.windowNumber context:nil eventNumber:1 clickCount:1 pressure:1]];
      } else if (!strncmp(operation,"standalone-icon-",16)) {
        NSView* picker=Find(panel.contentView,@"RadiusSettingsSpaceIconPicker");
        if(!picker) @throw [NSException exceptionWithName:@"missing" reason:@"No standalone icon picker" userInfo:nil];
        NSTextField* search=[picker valueForKey:@"search"];
        NSCollectionView* grid=[[picker valueForKey:@"scroll"]documentView];
        if(!strcmp(operation,"standalone-icon-search")) {
          [[picker valueForKey:@"tabs"]setSelectedSegment:[argument hasPrefix:@"symbol:"] ? 1 : 0];
          search.stringValue=[argument hasPrefix:@"symbol:"] ? [argument substringFromIndex:7] : argument;
          [picker controlTextDidChange:[NSNotification notificationWithName:NSControlTextDidChangeNotification object:search]];
        } else if(!strcmp(operation,"standalone-icon-choose")) {
          [grid layoutSubtreeIfNeeded];
          NSButton* choice=(NSButton*)[grid itemAtIndexPath:[NSIndexPath indexPathForItem:0 inSection:0]].view;
          if(![choice.identifier isEqual:argument]) @throw [NSException exceptionWithName:@"selection" reason:@"Filtered icon did not match" userInfo:nil];
          [choice performClick:nil];
        } else if(!strcmp(operation,"standalone-icon-focus")) {
          if(!search.currentEditor || panel.firstResponder!=search.currentEditor) @throw [NSException exceptionWithName:@"focus" reason:@"Search must own the native field editor" userInfo:nil];
        } else if(!strcmp(operation,"standalone-icon-selected")) {
          NSString* selected=[picker valueForKey:@"selectedIcon"];
          if(![selected isEqual:argument] || [[picker valueForKey:@"tabs"]selectedSegment]!=([argument hasPrefix:@"symbol:"] ? 1 : 0))
            @throw [NSException exceptionWithName:@"selection" reason:@"Current icon and tab must be selected on reopen" userInfo:nil];
        }
      } else {
        NSView* field=[editor valueForKey:@"field"];
        NSEventType type=!strcmp(operation,"standalone-drag-start") ? NSEventTypeLeftMouseDown :
          !strcmp(operation,"standalone-drag-move") ? NSEventTypeLeftMouseDragged : NSEventTypeLeftMouseUp;
        NSPoint local=NSMakePoint(field.bounds.size.width*0.85,field.bounds.size.height*0.8);
        NSEvent* event=[NSEvent mouseEventWithType:type location:[field convertPoint:local toView:nil] modifierFlags:0 timestamp:NSProcessInfo.processInfo.systemUptime windowNumber:panel.windowNumber context:nil eventNumber:1 clickCount:1 pressure:type==NSEventTypeLeftMouseUp?0:1];
        if(type==NSEventTypeLeftMouseDown)[field mouseDown:event];else if(type==NSEventTypeLeftMouseDragged)[field mouseDragged:event];else[field mouseUp:event];
      }
    } else if (!strcmp(operation,"space-drag-start")) {
      draggedSpace=Find(browser.contentView,[@"radius.native-shell.space." stringByAppendingString:argument]);
      if (!draggedSpace) @throw [NSException exceptionWithName:@"missing" reason:@"No dragged Space" userInfo:nil];
      dragStart=dragPoint=[draggedSpace convertPoint:NSMakePoint(4,16) toView:nil];
      [draggedSpace mouseDown:[NSEvent mouseEventWithType:NSEventTypeLeftMouseDown location:dragPoint modifierFlags:0 timestamp:NSProcessInfo.processInfo.systemUptime windowNumber:browser.windowNumber context:nil eventNumber:1 clickCount:1 pressure:1]];
    } else if (!strcmp(operation,"space-drag-cancel")) {
      [draggedSpace keyDown:[NSEvent keyEventWithType:NSEventTypeKeyDown location:dragPoint modifierFlags:0 timestamp:NSProcessInfo.processInfo.systemUptime windowNumber:browser.windowNumber context:nil characters:@"\x1b" charactersIgnoringModifiers:@"\x1b" isARepeat:NO keyCode:53]];
      draggedSpace=nil;
    } else if (!strcmp(operation,"space-drag-move") || !strcmp(operation,"space-drag-end")) {
      if (!draggedSpace) @throw [NSException exceptionWithName:@"missing" reason:@"No active Space drag" userInfo:nil];
      BOOL end=!strcmp(operation,"space-drag-end");
      if (!end) dragPoint=NSMakePoint(dragStart.x+argument.doubleValue,dragStart.y);
      NSEvent* event=[NSEvent mouseEventWithType:end?NSEventTypeLeftMouseUp:NSEventTypeLeftMouseDragged location:dragPoint modifierFlags:0 timestamp:NSProcessInfo.processInfo.systemUptime windowNumber:browser.windowNumber context:nil eventNumber:1 clickCount:1 pressure:end?0:1];
      if (end) { [draggedSpace mouseUp:event]; draggedSpace=nil; } else [draggedSpace mouseDragged:event];
    } else if (!strcmp(operation,"look-capture") || !strcmp(operation,"footer-capture")) {
      NSView* view=Find(browser.contentView,!strcmp(operation,"footer-capture") ? @"radius.native-shell.spaces" : @"radius.native-shell.window-glass");
      [browser.contentView layoutSubtreeIfNeeded];
      NSBitmapImageRep* rep=[view bitmapImageRepForCachingDisplayInRect:view.bounds];[view cacheDisplayInRect:view.bounds toBitmapImageRep:rep];
      if (!rep || ![[rep representationUsingType:NSBitmapImageFileTypePNG properties:@{}]writeToFile:argument atomically:YES]) @throw [NSException exceptionWithName:@"capture" reason:@"No Look image" userInfo:nil];
    } else if (!strcmp(operation,"space-scroll-position") || !strcmp(operation,"space-lane-width") || !strcmp(operation,"space-position") || !strcmp(operation,"space-width") || !strcmp(operation,"space-hover") || !strcmp(operation,"space-exit")) {
      [browser.contentView layoutSubtreeIfNeeded];
      NSView* view=Find(browser.contentView,[@"radius.native-shell.space." stringByAppendingString:argument]);
      if (!view) @throw [NSException exceptionWithName:@"missing" reason:@"No Space button" userInfo:nil];
      if (!strcmp(operation,"space-hover") || !strcmp(operation,"space-exit")) {
        BOOL enter=!strcmp(operation,"space-hover");
        NSEvent* event=[NSEvent enterExitEventWithType:enter?NSEventTypeMouseEntered:NSEventTypeMouseExited
          location:[view convertPoint:NSMakePoint(NSMidX(view.bounds),NSMidY(view.bounds)) toView:nil]
          modifierFlags:0 timestamp:NSProcessInfo.processInfo.systemUptime windowNumber:browser.windowNumber
          context:nil eventNumber:1 trackingNumber:0 userData:nullptr];
        if(enter)[view mouseEntered:event];else[view mouseExited:event];
        napi_get_boolean(env,true,&result);return result;
      }
      if (!strcmp(operation,"space-scroll-position") || !strcmp(operation,"space-lane-width")) {
        napi_create_double(env,!strcmp(operation,"space-scroll-position") ? view.enclosingScrollView.contentView.bounds.origin.x : view.enclosingScrollView.contentSize.width,&result);return result;
      }
      napi_create_double(env,!strcmp(operation,"space-width") ? view.bounds.size.width : [view convertPoint:NSZeroPoint toView:browser.contentView].x,&result);return result;
    } else {
      if (!controller) @throw [NSException exceptionWithName:@"missing" reason:@"No Settings controller" userInfo:nil];
      if (!strcmp(operation,"detail")) [controller visitSettingsRoute:@{@"paneId":@"spaces",@"spaceId":argument}];
      else if (!strcmp(operation,"look")) [controller showSpaceColorMenu:[controller valueForKey:@"spaceLookAnchor"]];
      else if (!strcmp(operation,"drag-start") || !strcmp(operation,"drag-move") || !strcmp(operation,"drag-end")) {
        NSView* editor=[controller valueForKey:@"spaceLookEditor"];
        NSView* field=[editor valueForKey:@"field"];
        NSEventType type=!strcmp(operation,"drag-start") ? NSEventTypeLeftMouseDown :
          !strcmp(operation,"drag-move") ? NSEventTypeLeftMouseDragged : NSEventTypeLeftMouseUp;
        NSPoint local=NSMakePoint(field.bounds.size.width*0.85,field.bounds.size.height*0.8);
        NSEvent* event=[NSEvent mouseEventWithType:type location:[field convertPoint:local toView:nil]
          modifierFlags:0 timestamp:NSProcessInfo.processInfo.systemUptime windowNumber:field.window.windowNumber
          context:nil eventNumber:1 clickCount:1 pressure:type==NSEventTypeLeftMouseUp?0:1];
        // Deliver only to this process's real view; never move the global pointer.
        if(type==NSEventTypeLeftMouseDown)[field mouseDown:event];
        else if(type==NSEventTypeLeftMouseDragged)[field mouseDragged:event];else[field mouseUp:event];
      }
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
