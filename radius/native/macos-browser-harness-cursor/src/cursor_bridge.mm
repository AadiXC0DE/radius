// Browser harness native cursor. The main process supplies native viewport
// geometry, the owning window accent, and Cua motion samples. An AppKit view
// paints above the native webpage without taking focus or intercepting input.

#import <AppKit/AppKit.h>
#import <QuartzCore/QuartzCore.h>

#include <node_api.h>
#include <cmath>
#include <cstring>
#include <string>

namespace {

napi_threadsafe_function arrivalCallback = nullptr;
struct CursorArrival {
  std::string promptId;
  double motionId;
  bool visible;
};

void DeliverCursorArrival(napi_env env, napi_value callback, void*, void* raw) {
  auto* arrival = static_cast<CursorArrival*>(raw);
  if (env && callback) {
    napi_value args[3], receiver;
    napi_create_string_utf8(env, arrival->promptId.c_str(), NAPI_AUTO_LENGTH, &args[0]);
    napi_create_double(env, arrival->motionId, &args[1]);
    napi_get_boolean(env, arrival->visible, &args[2]);
    napi_get_undefined(env, &receiver);
    napi_call_function(env, receiver, callback, 3, args, nullptr);
  }
  delete arrival;
}

void NotifyCursorArrival(NSString* promptId, NSNumber* motionId, bool visible = true) {
  if (!arrivalCallback || !promptId || !motionId) return;
  auto* arrival = new CursorArrival{std::string(promptId.UTF8String), motionId.doubleValue, visible};
  if (napi_call_threadsafe_function(arrivalCallback, arrival, napi_tsfn_nonblocking) != napi_ok) delete arrival;
}

void ClearArrivalCallback(void*) {
  if (arrivalCallback) napi_release_threadsafe_function(arrivalCallback, napi_tsfn_abort);
  arrivalCallback = nullptr;
}

napi_value SetArrivalCallback(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value callback, name, result;
  napi_get_cb_info(env, info, &argc, &callback, nullptr, nullptr);
  napi_get_undefined(env, &result);
  napi_valuetype type;
  if (argc != 1 || napi_typeof(env, callback, &type) != napi_ok || type != napi_function) return result;
  ClearArrivalCallback(nullptr);
  napi_create_string_utf8(env, "browser-cursor-arrival", NAPI_AUTO_LENGTH, &name);
  if (napi_create_threadsafe_function(env, callback, nullptr, name, 0, 1, nullptr, nullptr,
                                      nullptr, DeliverCursorArrival, &arrivalCallback) == napi_ok) {
    napi_unref_threadsafe_function(env, arrivalCallback);
  }
  return result;
}

NSString* GetStringArgument(napi_env env, napi_value value) {
  size_t length = 0;
  if (napi_get_value_string_utf8(env, value, nullptr, 0, &length) != napi_ok) {
    return nil;
  }
  std::string buffer(length + 1, '\0');
  if (napi_get_value_string_utf8(env, value, buffer.data(), buffer.size(),
                                 &length) != napi_ok) {
    return nil;
  }
  return [[NSString alloc] initWithUTF8String:buffer.c_str()];
}

id NativeObjectFromHandleBuffer(napi_env env, napi_value value) {
  void* data = nullptr;
  size_t length = 0;
  if (napi_get_buffer_info(env, value, &data, &length) != napi_ok ||
      length < sizeof(void*)) {
    return nil;
  }
  void* raw = nullptr;
  memcpy(&raw, data, sizeof(raw));
  if (!raw) return nil;

  return (__bridge id)raw;
}

NSWindow* ParentWindowForNativeObject(id object) {
  if (!object) return nil;
  if ([object isKindOfClass:[NSWindow class]]) {
    return (NSWindow*)object;
  }
  if ([object isKindOfClass:[NSView class]]) {
    return [(NSView*)object window];
  }
  return nil;
}

NSDictionary* ParseJsonPayload(NSString* json) {
  if (json.length == 0) return nil;
  NSData* data = [json dataUsingEncoding:NSUTF8StringEncoding];
  if (!data) return nil;
  id object = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
  return [object isKindOfClass:[NSDictionary class]] ? (NSDictionary*)object
                                                     : nil;
}

napi_value CreateBoolean(napi_env env, bool value) {
  napi_value result;
  napi_get_boolean(env, value, &result);
  return result;
}

CGFloat NumberFromPayload(NSDictionary* payload, NSString* key, CGFloat fallback) {
  id raw = payload[key];
  return [raw respondsToSelector:@selector(doubleValue)] ? [raw doubleValue] : fallback;
}

}  // namespace

#include "cursor_overlay.inc.mm"

namespace {

bool MoveCursorImpl(NSString* promptId, id nativeObject, NSDictionary* payload) {
  NSWindow* parentWindow = ParentWindowForNativeObject(nativeObject);
  return [[BSBrowserHarnessCursor sharedInstance] movePromptId:promptId
                                                parentWindow:parentWindow
                                                      payload:payload];
}

bool HideCursorImpl(NSString* promptId) {
  return [[BSBrowserHarnessCursor sharedInstance] hidePromptId:promptId];
}

napi_value MoveCursor(napi_env env, napi_callback_info info) {
  size_t argc = 3;
  napi_value args[3];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 3) return CreateBoolean(env, false);

  NSString* promptId = GetStringArgument(env, args[0]);
  id nativeObject = NativeObjectFromHandleBuffer(env, args[1]);
  NSString* payloadJson = GetStringArgument(env, args[2]);
  NSDictionary* payload = ParseJsonPayload(payloadJson);

  __block bool result = false;
  if ([NSThread isMainThread]) {
    @autoreleasepool {
      result = MoveCursorImpl(promptId, nativeObject, payload);
    }
  } else {
    dispatch_sync(dispatch_get_main_queue(), ^{
      @autoreleasepool {
        result = MoveCursorImpl(promptId, nativeObject, payload);
      }
    });
  }
  return CreateBoolean(env, result);
}

napi_value HideCursor(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 1) return CreateBoolean(env, false);

  NSString* promptId = GetStringArgument(env, args[0]);
  __block bool result = false;
  if ([NSThread isMainThread]) {
    @autoreleasepool {
      result = HideCursorImpl(promptId);
    }
  } else {
    dispatch_sync(dispatch_get_main_queue(), ^{
      @autoreleasepool {
        result = HideCursorImpl(promptId);
      }
    });
  }
  return CreateBoolean(env, result);
}

napi_value PrefersReducedMotion(napi_env env, napi_callback_info info) {
  // Use the same accessibility setting as the native cursor playback.
  return CreateBoolean(env, NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion);
}

napi_value Init(napi_env env, napi_value exports) {
  napi_property_descriptor properties[] = {
      {"prefersReducedMotion", nullptr, PrefersReducedMotion, nullptr, nullptr,
       nullptr, napi_default, nullptr},
      {"setArrivalCallback", nullptr, SetArrivalCallback, nullptr, nullptr,
       nullptr, napi_default, nullptr},
      {"moveCursor", nullptr, MoveCursor, nullptr, nullptr,
       nullptr, napi_default, nullptr},
      {"hideCursor", nullptr, HideCursor, nullptr, nullptr,
       nullptr, napi_default, nullptr},
  };
  napi_define_properties(env, exports,
                         sizeof(properties) / sizeof(properties[0]),
                         properties);
  napi_add_env_cleanup_hook(env, ClearArrivalCallback, nullptr);
  return exports;
}

}  // namespace

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
