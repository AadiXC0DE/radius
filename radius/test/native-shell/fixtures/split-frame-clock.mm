#import <AppKit/AppKit.h>
#import <QuartzCore/QuartzCore.h>
#include <node_api.h>
#include <cstring>

static NSRunningApplication* previousApplication;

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
  napi_value function, restore;
  napi_create_function(env, "install", NAPI_AUTO_LENGTH, Install, nullptr, &function);
  napi_create_function(env, "restoreFocus", NAPI_AUTO_LENGTH, RestoreFocus, nullptr, &restore);
  napi_set_named_property(env, function, "restoreFocus", restore);
  return function;
}
