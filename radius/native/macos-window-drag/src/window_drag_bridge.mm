// Browser-shell native module: macOS window drag.
//
// Hands a left-mouse-down off to AppKit's window drag so the user can
// move the BrowserWindow with native semantics — edge snapping, multi-
// monitor crossings, double-click-titlebar-to-zoom, Stage Manager — all
// for free. Driving `BrowserWindow.setBounds` from JS `pointermove`
// loses every one of those.
//
// The renderer detects a "press-and-drag-past-threshold" gesture on
// chrome surfaces (URL bar surface, top-bar gaps) and calls into this
// bridge via IPC. The renderer-side `pointerdown` NSEvent is gone by
// the time the IPC reaches main (Chromium serializes IPC dispatch
// between AppKit event dispatches), so we synthesize a fresh
// `NSEventTypeLeftMouseDown` at the cursor position the renderer
// provides and hand that to `[NSWindow performWindowDragWithEvent:]`.
// AppKit accepts a synthesized event for this entry point and owns
// the rest of the gesture; the renderer is done.
//
// JavaScript surface (consumed by
// radius/src/main/features/window/native-window-drag-bridge.ts):
//
//   beginWindowDrag(sourceWindowHandle, screenX, screenY) -> bool
//     sourceWindowHandle  Buffer  raw NSView* from
//                                 BrowserWindow.getNativeWindowHandle()
//     screenX             number  cursor X in screen coords (top-left
//                                 origin, matches DOM `screenX`)
//     screenY             number  cursor Y in screen coords (top-left
//                                 origin, matches DOM `screenY`)
//
// Returns `true` when the gesture was forwarded to AppKit.

#import <AppKit/AppKit.h>

#include <node_api.h>
#include <cmath>
#include <string>
#include "page_window_drag.h"

namespace {

// Page requests arrive asynchronously, after Chromium dispatches the pointer
// events. Keep the real AppKit press, but revoke it on release. A page cannot
// manufacture a drag by sending coordinates or by replaying an old message.
NSEvent* pageMouseDown = nil;
id pageMouseMonitor = nil;

void RemovePageMouseMonitor(void*) {
  if (pageMouseMonitor) [NSEvent removeMonitor:pageMouseMonitor];
  pageMouseMonitor = nil;
  pageMouseDown = nil;
}

NSView* SourceViewFromHandleBuffer(napi_env env, napi_value value) {
  void* data = nullptr;
  size_t length = 0;
  if (napi_get_buffer_info(env, value, &data, &length) != napi_ok ||
      length < sizeof(NSView*)) {
    return nil;
  }
  // memcpy + bridge-cast so ARC doesn't treat the handle as a +1
  // strong reference (matches the other popover bridges).
  void* raw = nullptr;
  memcpy(&raw, data, sizeof(raw));
  return (__bridge NSView*)raw;
}

napi_value CreateBoolean(napi_env env, bool value) {
  napi_value result;
  napi_get_boolean(env, value, &result);
  return result;
}

double GetDoubleArgument(napi_env env, napi_value value, double fallback) {
  double result = fallback;
  if (napi_get_value_double(env, value, &result) != napi_ok) {
    return fallback;
  }
  return result;
}

// Convert a renderer-supplied cursor position (top-left origin, like
// DOM `screenX`/`screenY`) to AppKit's bottom-left screen coordinate
// space. Uses the primary screen's frame height — that's what AppKit
// uses for its global screen origin even on multi-monitor setups
// (other screens have negative Y on AppKit, positive Y on DOM, etc.).
NSPoint ConvertDomScreenPointToCocoa(double domX, double domY) {
  NSScreen* primaryScreen = [[NSScreen screens] firstObject];
  if (!primaryScreen) return NSMakePoint(domX, domY);
  CGFloat primaryHeight = NSHeight(primaryScreen.frame);
  return NSMakePoint(domX, primaryHeight - domY);
}

bool BeginWindowDragImpl(NSView* sourceView, double screenX, double screenY) {
  if (!sourceView) return false;
  NSWindow* window = sourceView.window;
  if (!window) return false;

  NSPoint cocoaScreenPoint = ConvertDomScreenPointToCocoa(screenX, screenY);
  NSPoint windowPoint =
      [window convertPointFromScreen:cocoaScreenPoint];

  NSEvent* synthesizedEvent =
      [NSEvent mouseEventWithType:NSEventTypeLeftMouseDown
                         location:windowPoint
                    modifierFlags:0
                        timestamp:[[NSProcessInfo processInfo] systemUptime]
                     windowNumber:window.windowNumber
                          context:nil
                      eventNumber:0
                       clickCount:1
                         pressure:1.0];
  if (!synthesizedEvent) return false;

  [window performWindowDragWithEvent:synthesizedEvent];
  return true;
}

napi_value BeginWindowDrag(napi_env env, napi_callback_info info) {
  size_t argc = 3;
  napi_value args[3];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 3) return CreateBoolean(env, false);

  NSView* sourceView = SourceViewFromHandleBuffer(env, args[0]);
  double screenX = GetDoubleArgument(env, args[1], 0.0);
  double screenY = GetDoubleArgument(env, args[2], 0.0);

  __block bool result = false;
  if ([NSThread isMainThread]) {
    @autoreleasepool {
      result = BeginWindowDragImpl(sourceView, screenX, screenY);
    }
  } else {
    dispatch_sync(dispatch_get_main_queue(), ^{
      @autoreleasepool {
        result = BeginWindowDragImpl(sourceView, screenX, screenY);
      }
    });
  }
  return CreateBoolean(env, result);
}

napi_value BeginPageWindowDrag(napi_env env, napi_callback_info info) {
  size_t argc = 5;
  napi_value args[5];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc != 5 || ![NSThread isMainThread]) return CreateBoolean(env, false);
  NSView* sourceView = SourceViewFromHandleBuffer(env, args[0]);
  double x = GetDoubleArgument(env, args[1], NAN);
  double y = GetDoubleArgument(env, args[2], NAN);
  double width = GetDoubleArgument(env, args[3], NAN);
  double height = GetDoubleArgument(env, args[4], NAN);
  NSPoint bottomLeft = ConvertDomScreenPointToCocoa(x, y + height);
  NSRect allowed = NSMakeRect(bottomLeft.x, bottomLeft.y, width, height);
  return CreateBoolean(env, RadiusBeginPageWindowDrag(sourceView, pageMouseDown, allowed,
      {[NSEvent mouseLocation], [NSEvent pressedMouseButtons], [NSEvent modifierFlags]}));
}

napi_value Init(napi_env env, napi_value exports) {
  if (!pageMouseMonitor) {
    pageMouseMonitor = [NSEvent addLocalMonitorForEventsMatchingMask:
        NSEventMaskLeftMouseDown | NSEventMaskLeftMouseUp
        handler:^NSEvent*(NSEvent* event) {
          pageMouseDown = event.type == NSEventTypeLeftMouseDown ? event : nil;
          return event;
        }];
    napi_add_env_cleanup_hook(env, RemovePageMouseMonitor, nullptr);
  }
  napi_property_descriptor properties[] = {
      {"beginPageWindowDrag", nullptr, BeginPageWindowDrag, nullptr, nullptr,
       nullptr, napi_default, nullptr},
      {"beginWindowDrag", nullptr, BeginWindowDrag, nullptr, nullptr,
       nullptr, napi_default, nullptr},
  };
  napi_define_properties(env, exports,
                         sizeof(properties) / sizeof(properties[0]),
                         properties);
  return exports;
}

}  // namespace

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
