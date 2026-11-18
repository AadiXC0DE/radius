#import <AppKit/AppKit.h>
#import <objc/message.h>
#include <node_api.h>
#include <cstring>

static NSView* FindShell(NSView* view) {
  if([view.accessibilityIdentifier isEqualToString:@"radius.native-shell.root"] && !view.hidden)return view;
  for(NSView* child in view.subviews)if(NSView* found=FindShell(child))return found;
  return nil;
}

// Test-only process-local AppKit events. Never move the user's pointer or
// dispatch directly to the control: Electron's real frame must choose the hit.
static void Click(NSWindow* window, NSPoint location, BOOL outside) {
  for(NSNumber* kind in @[@(NSEventTypeLeftMouseDown),@(NSEventTypeLeftMouseDragged),@(NSEventTypeLeftMouseUp)]) {
    NSEventType type=(NSEventType)kind.integerValue;
    NSPoint end=outside?NSMakePoint(5,80):NSMakePoint(location.x+.2,location.y+.2);
    NSEvent* event=[NSEvent mouseEventWithType:type location:type==NSEventTypeLeftMouseDown?location:end modifierFlags:0
      timestamp:NSProcessInfo.processInfo.systemUptime windowNumber:window.windowNumber
      context:nil eventNumber:1 clickCount:1 pressure:type==NSEventTypeLeftMouseUp?0:1];
    [NSApp postEvent:event atStart:NO];
  }
  NSDate* deadline=[NSDate dateWithTimeIntervalSinceNow:.02];
  NSEvent* next;
  while((next=[NSApp nextEventMatchingMask:NSEventMaskLeftMouseDown|NSEventMaskLeftMouseDragged|NSEventMaskLeftMouseUp
    untilDate:deadline inMode:NSDefaultRunLoopMode dequeue:YES]))[NSApp sendEvent:next];
}

static napi_value Probe(napi_env env, napi_callback_info info) {
  size_t count=5; napi_value args[5], result;
  napi_get_cb_info(env,info,&count,args,nullptr,nullptr);
  void* bytes=nullptr; size_t length=0; void* pointer=nullptr;
  if(!getenv("CODEX_VIRTUAL_DISPLAY_ID")||count!=5||
     napi_get_buffer_info(env,args[0],&bytes,&length)!=napi_ok||length!=sizeof(pointer)) {
    napi_throw_error(env,nullptr,"Owned virtual-display window required");return nullptr;
  }
  memcpy(&pointer,bytes,length);
  NSWindow* window=[(__bridge NSView*)pointer window];
  NSScreen* screen=window.screen;
  if(!window||[screen.deviceDescription[@"NSScreenNumber"] unsignedIntValue]!=atoi(getenv("CODEX_VIRTUAL_DISPLAY_ID"))) {
    napi_throw_error(env,nullptr,"Window must remain on the leased display");return nullptr;
  }
  char operation[40]={}, key[80]={}; double x=0,y=0;
  napi_get_value_string_utf8(env,args[1],operation,sizeof(operation),nullptr);
  napi_get_value_string_utf8(env,args[2],key,sizeof(key),nullptr);
  napi_get_value_double(env,args[3],&x);napi_get_value_double(env,args[4],&y);
  id controller=((id(*)(id,SEL))objc_msgSend)(NSClassFromString(@"RadiusNuxWindowController"),NSSelectorFromString(@"sharedController"));
  if(!strcmp(operation,"window-chrome")) {
    NSView* root=FindShell(window.contentView);
    NSMutableArray* buttons=[NSMutableArray array];
    for(NSNumber* type in @[@(NSWindowCloseButton),@(NSWindowMiniaturizeButton),@(NSWindowZoomButton)]) {
      NSButton* button=[window standardWindowButton:(NSWindowButton)type.integerValue];
      NSRect r=[button convertRect:button.bounds toView:root?:window.contentView];
      NSRect inWindow=[button convertRect:button.bounds toView:nil];
      [buttons addObject:@{@"x":@(r.origin.x),@"centerY":@(NSMidY(r)),
        @"windowTop":@(NSHeight(window.frame)-NSMaxY(inWindow)),@"windowX":@(inWindow.origin.x),
        @"hidden":@(button.hidden),@"alpha":@(button.alphaValue),
        @"parent":NSStringFromClass(button.superview.class)?:@"nil"}];
    }
    NSDictionary* value=@{@"buttons":buttons,@"shellPresent":@(root!=nil),
      @"rootFlipped":@(root.isFlipped),@"windowId":@(window.windowNumber),
      @"contentHeight":@(NSHeight(window.contentView.frame)),
      @"frameHeight":@(NSHeight(window.contentView.superview.frame))};
    NSData* json=[NSJSONSerialization dataWithJSONObject:value options:0 error:nil];
    napi_create_string_utf8(env,(const char*)json.bytes,json.length,&result);return result;
  }
  NSView* view=!strcmp(key,"closeButton")?[window standardWindowButton:NSWindowCloseButton]:
    (key[0]?[controller valueForKeyPath:[NSString stringWithUTF8String:key]]:window.contentView);
  if(![view isKindOfClass:NSView.class]) { napi_throw_error(env,nullptr,"NUX view missing");return nullptr; }
  NSPoint location=[view convertPoint:NSMakePoint(x,y) toView:nil];
  NSView* frame=window.contentView.superview?:window.contentView;
  NSView* hit=[frame hitTest:frame.superview?[frame.superview convertPoint:location fromView:nil]:location];
  NSMutableDictionary* data=[@{@"hit":hit?NSStringFromClass(hit.class):@"nil",
    @"ownsHit":@(hit==view||[hit isDescendantOf:view]),@"width":@(NSWidth(view.bounds)),@"height":@(NSHeight(view.bounds)),
    @"parent":NSStringFromClass(view.superview.class)?:@"nil"} mutableCopy];
  if(!strcmp(operation,"click")||!strcmp(operation,"cancel-click")) {
    Click(window,location,!strcmp(operation,"cancel-click"));
  } else if(!strcmp(operation,"focus-browser")) {
    [window makeFirstResponder:window.contentView];
  } else if(!strcmp(operation,"hide")) {
    view.hidden=YES;
  } else if(!strcmp(operation,"show")) {
    view.hidden=NO;
  } else if(!strcmp(operation,"modal-cancel")) {
    NSTimer* timer=[NSTimer timerWithTimeInterval:.05 repeats:NO block:^(NSTimer* timer) {
      // A real NUX confirmation scrim must block this underlying provider.
      Click(window,location,NO);
      NSButton* cancel=[controller valueForKey:@"nuxConfirmationSecondaryButton"];
      if(cancel) Click(window,[cancel convertPoint:NSMakePoint(2,2) toView:nil],NO);
    }];
    [NSRunLoop.mainRunLoop addTimer:timer forMode:NSRunLoopCommonModes];
    [NSRunLoop.mainRunLoop addTimer:timer forMode:NSModalPanelRunLoopMode];
    NSTimer* watchdog=[NSTimer timerWithTimeInterval:5 repeats:NO block:^(NSTimer* timer) {
      if(NSApp.modalWindow==window)[NSApp stopModalWithCode:-999];
    }];
    [NSRunLoop.mainRunLoop addTimer:watchdog forMode:NSModalPanelRunLoopMode];
  }
  data[@"focused"]=@([window.firstResponder isKindOfClass:NSView.class]&&
    (((NSView*)window.firstResponder)==view||[(NSView*)window.firstResponder isDescendantOf:view]));
  data[@"signup"]=[controller valueForKey:@"authSignupMode"]?:@NO;
  data[@"responder"]=window.firstResponder?NSStringFromClass(window.firstResponder.class):@"nil";
  if([view respondsToSelector:NSSelectorFromString(@"activeInputField")]) {
    NSTextField* field=[view valueForKey:@"activeInputField"];
    data[@"editorFocused"]=@(field.currentEditor!=nil&&field.currentEditor==window.firstResponder);
    data[@"inputEnabled"]=@(field.enabled);
    data[@"inputHidden"]=@(field.hidden);
    data[@"revealed"]=[view valueForKey:@"revealsSecureText"]?:@NO;
  }
  NSRect rect=[view convertRect:view.bounds toView:nil];
  data[@"rect"]=@[@(rect.origin.x),@(rect.origin.y),@(rect.size.width),@(rect.size.height)];
  NSData* json=[NSJSONSerialization dataWithJSONObject:data options:0 error:nil];
  napi_create_string_utf8(env,(const char*)json.bytes,json.length,&result);return result;
}
static napi_value Init(napi_env env,napi_value exports) {
  napi_value function;napi_create_function(env,"probe",NAPI_AUTO_LENGTH,Probe,nullptr,&function);
  napi_set_named_property(env,exports,"probe",function);return exports;
}
NAPI_MODULE(NODE_GYP_MODULE_NAME,Init)
