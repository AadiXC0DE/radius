#import <AppKit/AppKit.h>
#import <QuartzCore/QuartzCore.h>
#import <mach/mach_time.h>
#include <node_api.h>
#include <cstring>

static NSRunningApplication* previousApplication;
static __weak NSWindow* fixtureWindow;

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
  napi_value function, restore, clock, tree;
  napi_create_function(env, "install", NAPI_AUTO_LENGTH, Install, nullptr, &function);
  napi_create_function(env, "restoreFocus", NAPI_AUTO_LENGTH, RestoreFocus, nullptr, &restore);
  napi_set_named_property(env, function, "restoreFocus", restore);
  napi_create_function(env, "clock", NAPI_AUTO_LENGTH, Clock, nullptr, &clock);
  napi_set_named_property(env, function, "clock", clock);
  napi_create_function(env, "tree", NAPI_AUTO_LENGTH, Tree, nullptr, &tree);
  napi_set_named_property(env, function, "tree", tree);
  return function;
}
