#import <AppKit/AppKit.h>
#import <objc/message.h>
#include <node_api.h>
static BOOL lastEscapeHandled;
// Inspection and targeted events in this owned fixture process only.
static napi_value ProbeHost(napi_env env, napi_callback_info info) {
  size_t argc = 2; napi_value args[2], result;
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  void* data = nullptr; size_t length = 0; void* raw = nullptr;
  if (!getenv("NUX_FIXTURE_DIR") || !getenv("CODEX_VIRTUAL_DISPLAY_ID") || !NSThread.isMainThread ||
      argc < 1 || napi_get_buffer_info(env,args[0],&data,&length) != napi_ok || length != sizeof(raw)) {
    napi_throw_error(env,nullptr,"Owned fixture native handle required"); return nullptr;
  }
  memcpy(&raw,data,sizeof(raw));
  NSWindow* window = ((__bridge NSView*)raw).window;
  if (!window) { napi_throw_error(env,nullptr,"Live fixture window required"); return nullptr; }
  char command[64] = {};
  if (argc > 1) napi_get_value_string_utf8(env,args[1],command,sizeof(command),nullptr);
  Class cls = NSClassFromString(@"RadiusNuxWindowController");
  id controller = cls ? ((id (*)(id,SEL))objc_msgSend)(cls,NSSelectorFromString(@"sharedController")) : nil;
  if (!strcmp(command,"escape")) {
    // Local target delivery; no global keyboard event or foreground change.
    [window makeKeyWindow];
    NSEvent* event = [NSEvent keyEventWithType:NSEventTypeKeyDown location:NSZeroPoint modifierFlags:0
      timestamp:NSProcessInfo.processInfo.systemUptime windowNumber:window.windowNumber context:nil
      characters:@"\x1b" charactersIgnoringModifiers:@"\x1b" isARepeat:NO keyCode:53];
    lastEscapeHandled = ((BOOL (*)(id,SEL,id))objc_msgSend)(controller,NSSelectorFromString(@"handleDismissModalKeyEquivalent:"),event);
  } else if (!strcmp(command,"dismiss-modal")) {
    ((void (*)(id,SEL,id))objc_msgSend)(controller,NSSelectorFromString(@"dismissSkipSubscriptionConfirmation:"),nil);
  } else if (!strcmp(command,"show-modal")) {
    ((void (*)(id,SEL))objc_msgSend)(controller,NSSelectorFromString(@"showSkipSubscriptionConfirmation"));
  } else if (!strcmp(command,"arm-confirmation-primary") || !strcmp(command,"arm-confirmation-cancel")) {
    BOOL cancel = !strcmp(command,"arm-confirmation-cancel");
    NSTimer* timer = [NSTimer timerWithTimeInterval:0.15 repeats:NO block:^(NSTimer* timer) {
      if (cancel) [NSApp stopModalWithCode:NSModalResponseCancel];
      else [(NSButton*)[controller valueForKey:@"nuxConfirmationPrimaryButton"] performClick:nil];
    }];
    [NSRunLoop.currentRunLoop addTimer:timer forMode:NSModalPanelRunLoopMode];
  } else if (!strcmp(command,"close")) {
    [window performClose:nil];
  }
  id host = [controller valueForKey:@"browserHost"];
  NSView* overlay = [host valueForKey:@"overlay"];
  NSMutableArray* windows = [NSMutableArray array];
  for (NSWindow* other in NSApp.windows) if (NSWidth(other.frame) >= 100 && NSHeight(other.frame) >= 100) {
    [windows addObject:@{@"windowId":@(other.windowNumber),@"visible":@(other.visible),@"class":NSStringFromClass(other.class)}];
  }
  NSDictionary* payload = @{
    @"windowId":@(window.windowNumber),@"visible":@(window.visible),
    @"key":@(window.keyWindow), @"escapeHandled":@(lastEscapeHandled), @"active":@(NSApp.active),
    @"delegate": [NSString stringWithFormat:@"%p",window.delegate],
    @"delegateClass": window.delegate ? NSStringFromClass([(id)window.delegate class]) : @"",
    @"attached":@(overlay.window == window), @"overlayAlpha":@(overlay.alphaValue),
    @"delegatePreserved":@(!host || window.delegate == [host valueForKey:@"browserDelegate"]),
    @"phase": [controller valueForKey:@"phase"] ?: @"",
    @"modalVisible":@([(NSView*)[controller valueForKey:@"skipSubscriptionOverlay"] superview] != nil),
    @"windows":windows,
  };
  NSData* json = [NSJSONSerialization dataWithJSONObject:payload options:0 error:nil];
  napi_create_string_utf8(env,(const char*)json.bytes,json.length,&result); return result;
}
static napi_value Init(napi_env env,napi_value exports) {
  napi_property_descriptor d={"probeHost",nullptr,ProbeHost,nullptr,nullptr,nullptr,napi_default,nullptr};
  napi_define_properties(env,exports,1,&d); return exports;
}
NAPI_MODULE(NODE_GYP_MODULE_NAME,Init)
