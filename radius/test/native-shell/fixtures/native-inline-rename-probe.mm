#import <AppKit/AppKit.h>
#include <node_api.h>
#include <cstring>

// Test-only AppKit input: requires an owned hidden window, never global events.
static NSView* Find(NSView* root, NSString* identifier) {
  if ([root.accessibilityIdentifier isEqualToString:identifier]) return root;
  for (NSView* child in root.subviews) {
    if (NSView* found = Find(child, identifier)) return found;
  }
  return nil;
}

static napi_value Run(napi_env env, napi_callback_info info) {
  size_t argc = 2, size = 0;
  napi_value args[2];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  void* data = nullptr;
  char action[32] = {};
  if (argc != 2 || napi_get_buffer_info(env, args[0], &data, &size) != napi_ok ||
      size != sizeof(void*) ||
      napi_get_value_string_utf8(env, args[1], action, sizeof(action), nullptr) != napi_ok) {
    napi_throw_error(env, nullptr, "Expected native handle and action"); return nullptr;
  }
  void* pointer = nullptr;
  std::memcpy(&pointer, data, sizeof(pointer));
  NSWindow* window = [(__bridge NSView*)pointer window];
  if (!window || window.isVisible) {
    napi_throw_error(env, nullptr, "Requires an owned hidden window"); return nullptr;
  }
  NSView* row = Find(window.contentView, @"radius.native-shell.tab.2");
  if (!row) { napi_throw_error(env, nullptr, "Tab row not found"); return nullptr; }
  const NSRect before = row.frame;
  if (std::strcmp(action, "begin") == 0) {
    NSPoint point = [row convertPoint:NSMakePoint(NSMidX(row.bounds), NSMidY(row.bounds)) toView:nil];
    for (NSNumber* type in @[@(NSEventTypeLeftMouseDown), @(NSEventTypeLeftMouseUp)]) {
      NSEvent* event = [NSEvent mouseEventWithType:(NSEventType)type.unsignedIntegerValue
        location:point modifierFlags:0 timestamp:NSProcessInfo.processInfo.systemUptime
        windowNumber:window.windowNumber context:nil eventNumber:1 clickCount:2 pressure:1];
      if (event.type == NSEventTypeLeftMouseDown) [row mouseDown:event];
      else [row mouseUp:event];
    }
  } else if (std::strcmp(action, "type") == 0) {
    if (![window.firstResponder isKindOfClass:NSTextView.class]) {
      napi_throw_error(env, nullptr, "Rename field does not own keyboard input"); return nullptr;
    }
    NSTextView* editor = (NSTextView*)window.firstResponder;
    [editor insertText:@"Renamed café" replacementRange:editor.selectedRange];
  } else if (std::strcmp(action, "commit") == 0 || std::strcmp(action, "cancel") == 0) {
    const bool cancel = std::strcmp(action, "cancel") == 0;
    NSString* text = cancel ? @"\x1b" : @"\r";
    [window sendEvent:[NSEvent keyEventWithType:NSEventTypeKeyDown location:NSZeroPoint
      modifierFlags:0 timestamp:NSProcessInfo.processInfo.systemUptime
      windowNumber:window.windowNumber context:nil characters:text charactersIgnoringModifiers:text
      isARepeat:NO keyCode:cancel ? 53 : 36]];
  }
  NSTextField* field = (NSTextField*)Find(window.contentView, @"radius.rename-tab.field");
  const bool editing = field && !field.hidden && field.currentEditor == window.firstResponder;
  NSDictionary* state = @{
    @"editing": @(editing), @"sheetCount": @(window.sheets.count),
    @"rowUnchanged": @(NSEqualRects(before, row.frame)),
    @"value": editing ? field.currentEditor.string : (field.stringValue ?: @""),
    @"hidden": @(!window.visible),
  };
  NSData* json = [NSJSONSerialization dataWithJSONObject:state options:0 error:nil];
  napi_value result;
  napi_create_string_utf8(env, (const char*)json.bytes, json.length, &result);
  return result;
}

static napi_value Init(napi_env env, napi_value exports) {
  napi_value function;
  napi_create_function(env, "run", NAPI_AUTO_LENGTH, Run, nullptr, &function);
  napi_set_named_property(env, exports, "run", function);
  return exports;
}
NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
