#import <AppKit/AppKit.h>
#import <objc/runtime.h>
#include <node_api.h>
#include <cstring>
#include <utility>
#include <initializer_list>

// Only the disposable activation regression loads this addon. Native reveal
// still occurs, but it cannot steal the user's foreground app or key window.
static napi_value Install(napi_env env, napi_callback_info info) {
  if (!getenv("RADIUS_SPACES_TEST_DIR") || !getenv("CODEX_VIRTUAL_DISPLAY_ID")) {
    napi_throw_error(env, nullptr, "Requires the isolated Spaces fixture");
    return nullptr;
  }
  Method activate = class_getInstanceMethod(NSApplication.class, @selector(activateIgnoringOtherApps:));
  method_setImplementation(activate, imp_implementationWithBlock(^(id self, BOOL flag) {}));
  Method key = class_getInstanceMethod(NSWindow.class, @selector(makeKeyAndOrderFront:));
  method_setImplementation(key, imp_implementationWithBlock(^(NSWindow* self, id sender) {
    [self orderFront:nil];
  }));
  napi_value result; napi_get_boolean(env, true, &result); return result;
}

static napi_value WindowNumber(napi_env env, napi_callback_info info) {
  size_t argc = 1, length = 0; napi_value arg, result; void* data = nullptr;
  napi_get_cb_info(env, info, &argc, &arg, nullptr, nullptr);
  if (argc != 1 || napi_get_buffer_info(env, arg, &data, &length) != napi_ok || length != sizeof(void*)) {
    napi_throw_error(env, nullptr, "Expected owned native window handle"); return nullptr;
  }
  void* pointer = nullptr; std::memcpy(&pointer, data, sizeof(pointer));
  NSWindow* window = [(__bridge NSView*)pointer window];
  napi_create_int32(env, (int32_t)window.windowNumber, &result); return result;
}

static napi_value Foreground(napi_env env, napi_callback_info info) {
  napi_value result; napi_create_int32(env, NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier, &result); return result;
}

static napi_value FocusEligibility(napi_env env, napi_callback_info info) {
  size_t argc = 1, length = 0; napi_value arg, result; void* data = nullptr;
  napi_get_cb_info(env, info, &argc, &arg, nullptr, nullptr);
  if (argc != 1 || napi_get_buffer_info(env, arg, &data, &length) != napi_ok || length != sizeof(void*)) {
    napi_throw_error(env, nullptr, "Expected owned native window handle"); return nullptr;
  }
  void* pointer = nullptr; std::memcpy(&pointer, data, sizeof(pointer));
  NSWindow* window = [(__bridge NSView*)pointer window];
  napi_create_int32(env, (window.canBecomeKeyWindow ? 1 : 0) | (window.canBecomeMainWindow ? 2 : 0), &result);
  return result;
}

// Fault injection for close protection: expose only a fixture-owned backing
// window, without changing its native presentation lease or activating the app.
static napi_value Reveal(napi_env env, napi_callback_info info) {
  if (!getenv("RADIUS_SPACES_TEST_DIR") || !getenv("CODEX_VIRTUAL_DISPLAY_ID")) {
    napi_throw_error(env, nullptr, "Requires the isolated Spaces fixture"); return nullptr;
  }
  size_t argc = 2, length = 0; napi_value args[2], result; void* data = nullptr;
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 1 || napi_get_buffer_info(env, args[0], &data, &length) != napi_ok || length != sizeof(void*)) {
    napi_throw_error(env, nullptr, "Expected owned native window handle"); return nullptr;
  }
  void* pointer = nullptr; std::memcpy(&pointer, data, sizeof(pointer));
  NSWindow* window = [(__bridge NSView*)pointer window];
  char mode[32] = "front";
  if (argc > 1) napi_get_value_string_utf8(env, args[1], mode, sizeof(mode), nullptr);
  if (std::strcmp(mode, "force") == 0) {
    // Deliberately bypass Electron's native ordering fence ONLY to exercise
    // Radius's final recovery/close guards. Ordinary ordering regressions
    // must use the normal modes above the fence, never this fault injector.
    using Order = void (*)(id, SEL, NSWindowOrderingMode, NSInteger);
    SEL selector = @selector(orderWindow:relativeTo:);
    auto order = reinterpret_cast<Order>(class_getMethodImplementation(NSWindow.class, selector));
    order(window, selector, NSWindowAbove, 0);
  }
  else if (std::strcmp(mode, "regardless") == 0) [window orderFrontRegardless];
  else if (std::strcmp(mode, "back") == 0) [window orderBack:nil];
  else if (std::strcmp(mode, "restore") == 0) [window deminiaturize:nil];
  else [window orderFront:nil];
  napi_get_boolean(env, window.isVisible, &result); return result;
}

static napi_value Init(napi_env env, napi_value exports) {
  for (auto item : {std::pair<const char*, napi_callback>{"install", &Install}, {"windowNumber", &WindowNumber}, {"foreground", &Foreground}, {"reveal", &Reveal}, {"focusEligibility", &FocusEligibility}}) {
    napi_value function; napi_create_function(env, item.first, NAPI_AUTO_LENGTH, item.second, nullptr, &function);
    napi_set_named_property(env, exports, item.first, function);
  }
  return exports;
}
NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
