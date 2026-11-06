#import <AppKit/AppKit.h>
#import <QuartzCore/QuartzCore.h>
#import <mach/mach_time.h>
#include <node_api.h>
#include <cstring>
#include <initializer_list>

static NSRunningApplication* previousApplication;
static __weak NSWindow* fixtureWindow;
static __weak NSView* sidebarDragTarget;

static NSView* FindSidebarResizeHandle(NSView* view) {
  if ([NSStringFromClass(view.class) hasSuffix:@"RadiusNativeSidebarResizeHandle"] && !view.isHiddenOrHasHiddenAncestor) return view;
  for (NSView* child in view.subviews) if (NSView* found = FindSidebarResizeHandle(child)) return found;
  return nil;
}

// Deliver the same mouse methods as AppKit, only to this fixture's resize
// handle. No global cursor movement, application activation or event posting.
static napi_value SidebarPointer(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value args[2], result;
  int32_t phase = 0;
  double x = 0;
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc != 2 || napi_get_value_int32(env, args[0], &phase) != napi_ok ||
      napi_get_value_double(env, args[1], &x) != napi_ok || !fixtureWindow || phase < 0 || phase > 2) {
    napi_throw_error(env, nullptr, "Expected sidebar phase and x in the fixture window"); return nullptr;
  }
  if (phase == 0) sidebarDragTarget = FindSidebarResizeHandle(fixtureWindow.contentView);
  if (!sidebarDragTarget) { napi_throw_error(env, nullptr, "Fixture sidebar resize handle absent"); return nullptr; }
  NSEventType type = phase == 0 ? NSEventTypeLeftMouseDown : phase == 1 ? NSEventTypeLeftMouseDragged : NSEventTypeLeftMouseUp;
  NSEvent* event = [NSEvent mouseEventWithType:type location:NSMakePoint(x, 200)
    modifierFlags:0 timestamp:NSProcessInfo.processInfo.systemUptime windowNumber:fixtureWindow.windowNumber
    context:nil eventNumber:0 clickCount:1 pressure:1];
  if (phase == 0) [sidebarDragTarget mouseDown:event];
  else if (phase == 1) [sidebarDragTarget mouseDragged:event];
  else { [sidebarDragTarget mouseUp:event]; sidebarDragTarget = nil; }
  napi_get_undefined(env, &result); return result;
}

static NSDictionary* DescribeView(NSView* view, NSUInteger depth) {
  NSMutableArray* children = [NSMutableArray array];
  if (depth < 6) for (NSView* child in view.subviews) [children addObject:DescribeView(child, depth + 1)];
  return @{ @"class": NSStringFromClass(view.class), @"frame": NSStringFromRect(view.frame),
    @"z": @(view.layer.zPosition), @"hidden": @(view.isHidden), @"flipped": @(view.isFlipped), @"children": children };
}
static napi_value Tree(napi_env env, napi_callback_info info) {
  NSData* json = [NSJSONSerialization dataWithJSONObject:fixtureWindow ? DescribeView(fixtureWindow.contentView, 0) : @{}
    options:0 error:nil];
  napi_value result;
  napi_create_string_utf8(env, (const char*)json.bytes, json.length, &result);
  return result;
}

static napi_value HitTest(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value args[2], result;
  double x = 0, y = 0;
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc != 2 || napi_get_value_double(env, args[0], &x) != napi_ok ||
      napi_get_value_double(env, args[1], &y) != napi_ok || !fixtureWindow) {
    napi_throw_error(env, nullptr, "Expected a point in the owned fixture window");
    return nullptr;
  }
  NSView* content = fixtureWindow.contentView;
  NSPoint point = NSMakePoint(x, content.isFlipped ? y : content.bounds.size.height - y);
  NSView* hit = [content hitTest:[content convertPoint:point toView:content.superview]];
  NSString* name = hit ? NSStringFromClass(hit.class) : @"none";
  napi_create_string_utf8(env, name.UTF8String, NAPI_AUTO_LENGTH, &result);
  return result;
}

// Exercise the returned native view with a real AppKit mouse method, without
// moving the global pointer or making the fixture window key.
static napi_value ClickAt(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value args[2], result;
  double x = 0, y = 0;
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc != 2 || napi_get_value_double(env, args[0], &x) != napi_ok ||
      napi_get_value_double(env, args[1], &y) != napi_ok || !fixtureWindow) {
    napi_throw_error(env, nullptr, "Expected a point in the owned fixture window"); return nullptr;
  }
  NSView* content = fixtureWindow.contentView;
  NSPoint point = NSMakePoint(x, content.isFlipped ? y : content.bounds.size.height - y);
  NSView* hit = [content hitTest:[content convertPoint:point toView:content.superview]];
  NSPoint location = [content convertPoint:point toView:nil];
  for (NSEventType type : {NSEventTypeLeftMouseDown, NSEventTypeLeftMouseUp}) {
    NSEvent* event = [NSEvent mouseEventWithType:type location:location modifierFlags:0
      timestamp:NSProcessInfo.processInfo.systemUptime windowNumber:fixtureWindow.windowNumber
      context:nil eventNumber:0 clickCount:1 pressure:type == NSEventTypeLeftMouseDown ? 1 : 0];
    if (type == NSEventTypeLeftMouseDown) [hit mouseDown:event];
    else [hit mouseUp:event];
  }
  napi_get_undefined(env, &result); return result;
}

static napi_value Clock(napi_env env, napi_callback_info info) {
  mach_timebase_info_data_t scale; mach_timebase_info(&scale);
  uint64_t start = mach_continuous_time(), absolute = mach_absolute_time(), end = mach_continuous_time();
  double factor = (double)scale.numer / scale.denom / 1e6;
  napi_value result, value;
  napi_create_object(env, &result);
  napi_create_double(env, (start + (end - start) / 2) * factor, &value);
  napi_set_named_property(env, result, "continuousMs", value);
  napi_create_double(env, absolute * factor, &value);
  napi_set_named_property(env, result, "absoluteMs", value);
  napi_create_double(env, (end - start) * factor, &value);
  napi_set_named_property(env, result, "uncertaintyMs", value);
  napi_create_double(env, NSDate.date.timeIntervalSince1970 * 1000, &value);
  napi_set_named_property(env, result, "epochMs", value);
  return result;
}

static napi_value RestoreFocus(napi_env env, napi_callback_info info) {
  bool restored = false;
  if (previousApplication && !previousApplication.terminated &&
      NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier == NSProcessInfo.processInfo.processIdentifier) {
    restored = [previousApplication activateWithOptions:0];
  }
  previousApplication = nil;
  napi_value result;
  napi_get_boolean(env, restored, &result);
  return result;
}

// A compositor-only capture heartbeat, outside all sampled page rectangles.
// It does not wake/render a guest, call application code, or post input.
@interface RadiusSplitCaptureClock : NSView
@property(nonatomic, strong) id activity;
@end
@implementation RadiusSplitCaptureClock
- (NSView*)hitTest:(NSPoint)point { return nil; }
- (void)dealloc { if (_activity) [NSProcessInfo.processInfo endActivity:_activity]; }
@end

static napi_value Install(napi_env env, napi_callback_info info) {
  size_t argc = 1, length = 0;
  napi_value args[1], result;
  void* bytes = nullptr;
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (!getenv("RADIUS_SPLIT_FLASH_RUN_DIR") || argc != 1 ||
      napi_get_buffer_info(env, args[0], &bytes, &length) != napi_ok || length != sizeof(void*)) {
    napi_throw_error(env, nullptr, "Expected owned split fixture window handle");
    return nullptr;
  }
  void* pointer = nullptr;
  memcpy(&pointer, bytes, sizeof(pointer));
  NSWindow* window = [(__bridge NSView*)pointer window];
  if (!window) { napi_throw_error(env, nullptr, "No fixture window"); return nullptr; }
  fixtureWindow = window;
  const char* activation = getenv("RADIUS_SPLIT_FLASH_ACTIVATE");
  if (activation && !strcmp(activation, "1") && !previousApplication) {
    previousApplication = NSWorkspace.sharedWorkspace.frontmostApplication;
  }
  RadiusSplitCaptureClock* view = [[RadiusSplitCaptureClock alloc]
    initWithFrame:NSMakeRect(8, window.contentView.bounds.size.height - 4, 132, 3)];
  view.activity = [NSProcessInfo.processInfo beginActivityWithOptions:
    NSActivityUserInitiatedAllowingIdleSystemSleep | NSActivityLatencyCritical
    reason:@"Measure isolated native split presentation without App Nap"];
  view.wantsLayer = YES;
  view.layer.zPosition = 100000;
  view.layer.backgroundColor = NSColor.blackColor.CGColor;
  view.autoresizingMask = NSViewMinYMargin;
  CALayer* marker = [CALayer layer];
  marker.frame = CGRectMake(0, 0, 8, 3);
  marker.backgroundColor = NSColor.whiteColor.CGColor;
  [view.layer addSublayer:marker];
  [window.contentView addSubview:view];
  CABasicAnimation* animation = [CABasicAnimation animationWithKeyPath:@"transform.translation.x"];
  animation.fromValue = @0;
  animation.toValue = @124;
  animation.duration = 1;
  animation.repeatCount = HUGE_VALF;
  animation.timingFunction = [CAMediaTimingFunction functionWithName:kCAMediaTimingFunctionLinear];
  [marker addAnimation:animation forKey:@"capture-clock"];
  napi_get_undefined(env, &result);
  return result;
}
NAPI_MODULE_INIT() {
  napi_value function, restore, clock, tree, hitTest, clickAt, sidebarPointer;
  napi_create_function(env, "install", NAPI_AUTO_LENGTH, Install, nullptr, &function);
  napi_create_function(env, "restoreFocus", NAPI_AUTO_LENGTH, RestoreFocus, nullptr, &restore);
  napi_set_named_property(env, function, "restoreFocus", restore);
  napi_create_function(env, "clock", NAPI_AUTO_LENGTH, Clock, nullptr, &clock);
  napi_set_named_property(env, function, "clock", clock);
  napi_create_function(env, "tree", NAPI_AUTO_LENGTH, Tree, nullptr, &tree);
  napi_set_named_property(env, function, "tree", tree);
  napi_create_function(env, "hitTest", NAPI_AUTO_LENGTH, HitTest, nullptr, &hitTest);
  napi_set_named_property(env, function, "hitTest", hitTest);
  napi_create_function(env, "clickAt", NAPI_AUTO_LENGTH, ClickAt, nullptr, &clickAt);
  napi_set_named_property(env, function, "clickAt", clickAt);
  napi_create_function(env, "sidebarPointer", NAPI_AUTO_LENGTH, SidebarPointer, nullptr, &sidebarPointer);
  napi_set_named_property(env, function, "sidebarPointer", sidebarPointer);
  return function;
}
