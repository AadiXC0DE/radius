#import <AppKit/AppKit.h>
#import <objc/runtime.h>
#include <node_api.h>
#include <cstring>

// Select the real menu action without displaying a popup on the user's screen.
// This override lives only in the fixture process and is restored after one use.
static IMP originalMenuPopUp = nullptr;
static __weak NSWindow* menuProbeWindow;
static __weak NSView* editedTitle;

static void RestoreMenuPopUp() {
  if (!originalMenuPopUp) return;
  Method method = class_getInstanceMethod(NSMenu.class,
    @selector(popUpMenuPositioningItem:atLocation:inView:));
  method_setImplementation(method, originalMenuPopUp);
  originalMenuPopUp = nullptr;
}

static BOOL ChooseRename(NSMenu* menu, SEL, NSMenuItem*, NSPoint, NSView* source) {
  RestoreMenuPopUp();
  if (!menuProbeWindow || source.window != menuProbeWindow || source.window.isVisible) return NO;
  for (NSInteger index = 0; index < menu.numberOfItems; ++index) {
    if ([[menu itemAtIndex:index].title isEqualToString:@"Rename..."]) {
      [menu performActionForItemAtIndex:index];
      return YES;
    }
  }
  return NO;
}

// Test-only AppKit input: requires an owned hidden window, never global events.
static NSView* Find(NSView* root, NSString* identifier, bool visibleOnly = false) {
  if ([root.accessibilityIdentifier isEqualToString:identifier] &&
      (!visibleOnly || !root.isHiddenOrHasHiddenAncestor)) return root;
  for (NSView* child in root.subviews) {
    if (NSView* found = Find(child, identifier, visibleOnly)) return found;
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
  if (std::strcmp(action, "prepare-menu") == 0) {
    RestoreMenuPopUp();
    menuProbeWindow = window;
    Method method = class_getInstanceMethod(NSMenu.class,
      @selector(popUpMenuPositioningItem:atLocation:inView:));
    originalMenuPopUp = method_setImplementation(method, (IMP)ChooseRename);
  } else if (std::strcmp(action, "restore-menu") == 0) {
    RestoreMenuPopUp();
    menuProbeWindow = nil;
  } else if (std::strcmp(action, "context-menu") == 0) {
    NSPoint point = [row convertPoint:NSMakePoint(NSMidX(row.bounds), NSMidY(row.bounds)) toView:nil];
    NSEvent* event = [NSEvent mouseEventWithType:NSEventTypeRightMouseDown
      location:point modifierFlags:0 timestamp:NSProcessInfo.processInfo.systemUptime
      windowNumber:window.windowNumber context:nil eventNumber:1 clickCount:1 pressure:1];
    [row menuForEvent:event];
  } else if (std::strcmp(action, "begin") == 0) {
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
  // A row converted to a split retains its hidden ordinary title field.
  NSTextField* field = (NSTextField*)Find(window.contentView, @"radius.rename-tab.field", true);
  const bool editing = field && !field.hidden && field.currentEditor == window.firstResponder;
  // Follow the field editor's own label through commit. Converting a normal
  // row to a split can briefly retain an outgoing row with the same tab ID;
  // looking that ID up again would capture its retired title instead.
  if (editing) editedTitle = field.superview;
  NSView* title = editedTitle.window == window ? editedTitle : nil;
  NSString* titleImage = @"";
  if (title && !NSIsEmptyRect(title.bounds)) {
    NSBitmapImageRep* bitmap = [title bitmapImageRepForCachingDisplayInRect:title.bounds];
    [title cacheDisplayInRect:title.bounds toBitmapImageRep:bitmap];
    titleImage = [[bitmap representationUsingType:NSBitmapImageFileTypePNG properties:@{}]
      base64EncodedStringWithOptions:0] ?: @"";
  }
  NSDictionary* state = @{
    @"editing": @(editing), @"sheetCount": @(window.sheets.count),
    @"rowUnchanged": @(NSEqualRects(before, row.frame)),
    @"value": editing ? field.currentEditor.string : (field.stringValue ?: @""),
    @"hidden": @(!window.visible),
    @"titleImage": titleImage,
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
