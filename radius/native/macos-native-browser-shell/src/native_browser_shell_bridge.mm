#import <AppKit/AppKit.h>

#include <node_api.h>

#include <cstring>
#include <memory>
#include <string>
#include <unordered_map>

extern "C" {
using RadiusNativeTabsIntentCallback = void (*)(const char*, void*);

void* RadiusNativeTabsCreate(void* source_view,
  const char* state_json,
  RadiusNativeTabsIntentCallback callback,
  void* callback_context);
bool RadiusNativeTabsUpdate(void* controller, const char* state_json);
void RadiusNativeTabsDestroy(void* controller);
bool RadiusNativeTabsFocusAddress(void* controller);
}

struct IntentPayload {
  std::string json;
};

struct ShellHandle {
  std::string shell_id;
  napi_threadsafe_function intent_tsfn = nullptr;
  void* swift_controller = nullptr;
};

std::unordered_map<std::string, std::unique_ptr<ShellHandle>>& Shells() {
  static std::unordered_map<std::string, std::unique_ptr<ShellHandle>> shells;
  return shells;
}

void* SourceViewFromHandleBuffer(napi_env env, napi_value value) {
  void* data = nullptr;
  size_t length = 0;
  if (napi_get_buffer_info(env, value, &data, &length) != napi_ok ||
      length < sizeof(void*)) {
    return nullptr;
  }
  void* raw = nullptr;
  memcpy(&raw, data, sizeof(raw));
  return raw;
}

std::string StringArgument(napi_env env, napi_value value) {
  size_t length = 0;
  if (napi_get_value_string_utf8(env, value, nullptr, 0, &length) != napi_ok) {
    return {};
  }
  std::string buffer(length + 1, '\0');
  if (napi_get_value_string_utf8(
        env, value, buffer.data(), buffer.size(), &length) != napi_ok) {
    return {};
  }
  buffer.resize(length);
  return buffer;
}

napi_value BooleanValue(napi_env env, bool value) {
  napi_value result;
  napi_get_boolean(env, value, &result);
  return result;
}

void InvokeIntentCallback(napi_env env,
  napi_value js_callback,
  void* /*context*/,
  void* data) {
  std::unique_ptr<IntentPayload> payload(static_cast<IntentPayload*>(data));
  if (!env || !js_callback || !payload) return;
  napi_value undefined;
  napi_get_undefined(env, &undefined);
  napi_value value;
  if (napi_create_string_utf8(env, payload->json.c_str(), payload->json.size(),
        &value) != napi_ok) {
    return;
  }
  napi_call_function(env, undefined, js_callback, 1, &value, nullptr);
}

void EmitSwiftIntent(const char* json, void* context) {
  auto* shell = static_cast<ShellHandle*>(context);
  if (!shell || !shell->intent_tsfn || !json) return;
  auto* payload = new IntentPayload{json};
  if (napi_acquire_threadsafe_function(shell->intent_tsfn) != napi_ok) {
    delete payload;
    return;
  }
  napi_status status = napi_call_threadsafe_function(
    shell->intent_tsfn, payload, napi_tsfn_nonblocking);
  napi_release_threadsafe_function(shell->intent_tsfn, napi_tsfn_release);
  if (status != napi_ok) delete payload;
}

void DestroyShell(std::unique_ptr<ShellHandle> shell) {
  if (!shell) return;
  if (shell->swift_controller) {
    RadiusNativeTabsDestroy(shell->swift_controller);
    shell->swift_controller = nullptr;
  }
  if (shell->intent_tsfn) {
    napi_release_threadsafe_function(shell->intent_tsfn, napi_tsfn_release);
    shell->intent_tsfn = nullptr;
  }
}

napi_value ShowNativeBrowserShell(napi_env env, napi_callback_info info) {
  size_t argc = 4;
  napi_value args[4];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 4) return BooleanValue(env, false);

  std::string shell_id = StringArgument(env, args[0]);
  void* source_view = SourceViewFromHandleBuffer(env, args[1]);
  std::string payload_json = StringArgument(env, args[2]);
  if (shell_id.empty() || !source_view || payload_json.empty()) {
    return BooleanValue(env, false);
  }

  napi_value resource_name;
  napi_create_string_utf8(env, "RadiusNativeBrowserShellIntent",
    NAPI_AUTO_LENGTH, &resource_name);
  napi_threadsafe_function tsfn = nullptr;
  if (napi_create_threadsafe_function(
        env, args[3], nullptr, resource_name, 0, 1, nullptr, nullptr, nullptr,
        &InvokeIntentCallback, &tsfn) != napi_ok) {
    return BooleanValue(env, false);
  }
  napi_unref_threadsafe_function(env, tsfn);

  if (auto existing = Shells().find(shell_id); existing != Shells().end()) {
    auto old_shell = std::move(existing->second);
    Shells().erase(existing);
    DestroyShell(std::move(old_shell));
  }

  auto shell = std::make_unique<ShellHandle>();
  shell->shell_id = shell_id;
  shell->intent_tsfn = tsfn;
  shell->swift_controller = RadiusNativeTabsCreate(
    source_view, payload_json.c_str(), &EmitSwiftIntent, shell.get());
  if (!shell->swift_controller) {
    DestroyShell(std::move(shell));
    return BooleanValue(env, false);
  }
  Shells()[shell_id] = std::move(shell);
  return BooleanValue(env, true);
}

napi_value UpdateNativeBrowserShell(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value args[2];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 2) return BooleanValue(env, false);
  std::string shell_id = StringArgument(env, args[0]);
  std::string payload_json = StringArgument(env, args[1]);
  auto found = Shells().find(shell_id);
  if (found == Shells().end() || !found->second->swift_controller) {
    return BooleanValue(env, false);
  }
  return BooleanValue(env, RadiusNativeTabsUpdate(
                             found->second->swift_controller,
                             payload_json.c_str()));
}

napi_value HideNativeBrowserShell(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 1) return BooleanValue(env, false);
  std::string shell_id = StringArgument(env, args[0]);
  auto found = Shells().find(shell_id);
  if (found == Shells().end()) return BooleanValue(env, false);
  auto shell = std::move(found->second);
  Shells().erase(found);
  DestroyShell(std::move(shell));
  return BooleanValue(env, true);
}

napi_value FocusNativeBrowserShellAddress(napi_env env,
  napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 1) return BooleanValue(env, false);
  std::string shell_id = StringArgument(env, args[0]);
  auto found = Shells().find(shell_id);
  if (found == Shells().end() || !found->second->swift_controller) {
    return BooleanValue(env, false);
  }
  return BooleanValue(
    env, RadiusNativeTabsFocusAddress(found->second->swift_controller));
}

napi_value Init(napi_env env, napi_value exports) {
  napi_property_descriptor descriptors[] = {
    {"showNativeBrowserShell", nullptr, ShowNativeBrowserShell, nullptr,
      nullptr, nullptr, napi_default, nullptr},
    {"updateNativeBrowserShell", nullptr, UpdateNativeBrowserShell, nullptr,
      nullptr, nullptr, napi_default, nullptr},
    {"hideNativeBrowserShell", nullptr, HideNativeBrowserShell, nullptr,
      nullptr, nullptr, napi_default, nullptr},
    {"focusNativeBrowserShellAddress", nullptr,
      FocusNativeBrowserShellAddress, nullptr, nullptr, nullptr, napi_default,
      nullptr},
  };
  napi_define_properties(env, exports, 4, descriptors);
  return exports;
}

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
