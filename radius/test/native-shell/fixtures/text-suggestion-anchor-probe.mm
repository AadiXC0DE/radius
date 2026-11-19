#import <AppKit/AppKit.h>
#include <node_api.h>
#include <cstring>

// Test-only observer loaded into the owned Radius main process. It neither
// replaces Chromium geometry nor posts input to WindowServer.
static NSDictionary* ScreenRectJSON(NSRect rect, CGFloat primaryHeight) {
  return @{ @"x": @(NSMinX(rect)), @"y": @(primaryHeight - NSMaxY(rect)),
            @"width": @(NSWidth(rect)), @"height": @(NSHeight(rect)) };
}

static napi_value Snapshot(napi_env env, napi_callback_info info) {
  size_t argc = 1, length = 0;
  napi_value arg, result;
  void* bytes = nullptr;
  napi_get_cb_info(env, info, &argc, &arg, nullptr, nullptr);
  if (argc != 1 || napi_get_buffer_info(env, arg, &bytes, &length) != napi_ok ||
      length != sizeof(void*) || !NSThread.isMainThread) {
    napi_throw_error(env, nullptr, "Expected owned native window handle on main thread");
    return nullptr;
  }
  void* pointer = nullptr;
  std::memcpy(&pointer, bytes, sizeof(pointer));
  NSWindow* window = [(__bridge NSView*)pointer window];
  NSResponder* responder = window.firstResponder;
  if (!window || ![responder isKindOfClass:NSView.class] ||
      ![NSStringFromClass(responder.class) containsString:@"RenderWidgetHostViewCocoa"] ||
      ![responder respondsToSelector:@selector(firstRectForCharacterRange:actualRange:)]) {
    napi_throw_error(env, nullptr, "Owned window's first responder is not a Chromium text input view");
    return nullptr;
  }
  NSView<NSTextInputClient>* view = (NSView<NSTextInputClient>*)responder;
  NSRange selected = view.selectedRange;
  if (selected.location == NSNotFound) {
    napi_throw_error(env, nullptr, "Chromium has no selected text range yet");
    return nullptr;
  }
  NSRange actual = NSMakeRange(NSNotFound, 0);
  NSRect anchor = [view firstRectForCharacterRange:NSMakeRange(selected.location, 0)
                                     actualRange:&actual];
  // Independent AppKit conversions: do not consume the browser-side cached
  // view_bounds_in_window_dip_ that the implementation under test uses.
  NSRect page = [window convertRectToScreen:[view convertRect:view.bounds toView:nil]];
  NSView* content = window.contentView;
  NSRect contentRect = [window convertRectToScreen:[content convertRect:content.bounds toView:nil]];
  CGFloat primaryHeight = NSMaxY(NSScreen.screens.firstObject.frame);
  NSMutableArray* panels = [NSMutableArray array];
  for (NSWindow* candidate in NSApp.windows) {
    if (candidate.isVisible &&
        [NSStringFromClass(candidate.class) isEqualToString:@"SPRoundedWindow"]) {
      [panels addObject:@{ @"class": NSStringFromClass(candidate.class),
        @"number": @(candidate.windowNumber), @"level": @(candidate.level),
        @"frame": ScreenRectJSON(candidate.frame, primaryHeight) }];
    }
  }
  NSDictionary* record = @{
    @"autoFillPanels": panels,
    @"anchor": ScreenRectJSON(anchor, primaryHeight), @"page": ScreenRectJSON(page, primaryHeight),
    @"content": ScreenRectJSON(contentRect, primaryHeight), @"window": ScreenRectJSON(window.frame, primaryHeight),
    @"responder": NSStringFromClass(responder.class),
    @"selectedLocation": @(selected.location), @"selectedLength": @(selected.length),
    @"actualLocation": @(actual.location), @"actualLength": @(actual.length),
    @"visible": @(window.isVisible), @"scaleFactor": @(window.backingScaleFactor),
    @"applicationActive": @(NSApp.isActive), @"keyWindow": @(window.isKeyWindow),
    @"windowNumber": @(window.windowNumber),
    @"displayId": window.screen.deviceDescription[@"NSScreenNumber"] ?: @0
  };
  NSData* json = [NSJSONSerialization dataWithJSONObject:record options:0 error:nil];
  napi_create_string_utf8(env, (const char*)json.bytes, json.length, &result);
  return result;
}

static napi_value Init(napi_env env, napi_value exports) {
  napi_value function;
  napi_create_function(env, "snapshot", NAPI_AUTO_LENGTH, Snapshot, nullptr, &function);
  napi_set_named_property(env, exports, "snapshot", function);
  return exports;
}
NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
