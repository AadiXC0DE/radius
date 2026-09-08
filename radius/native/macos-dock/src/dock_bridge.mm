#include <node_api.h>
#include <memory>
#include <mutex>
#include <string>

#import "dock_repair.inc.mm"

static std::mutex dockMutex;

struct DockRequest {
  napi_async_work work = nullptr;
  napi_deferred deferred = nullptr;
  std::string path;
  bool allowCreate = false;
  std::string result = "failed";
};

static void Reconcile(napi_env env, void* data) {
  auto* request = static_cast<DockRequest*>(data);
  std::lock_guard<std::mutex> guard(dockMutex);
  @autoreleasepool {
    @try {
      NSString* path = [[NSString alloc] initWithBytes:request->path.data() length:request->path.size() encoding:NSUTF8StringEncoding];
      if (path.isAbsolutePath) request->result = RadiusDockReconcile(path, request->allowCreate, @"com.apple.dock").UTF8String;
    } @catch (NSException* exception) {
      request->result = "failed";
    }
  }
}

static void Complete(napi_env env, napi_status status, void* data) {
  std::unique_ptr<DockRequest> request(static_cast<DockRequest*>(data));
  napi_value result;
  napi_create_string_utf8(env, status == napi_ok ? request->result.c_str() : "failed", NAPI_AUTO_LENGTH, &result);
  napi_resolve_deferred(env, request->deferred, result);
  napi_delete_async_work(env, request->work);
}

static napi_value RepairDock(napi_env env, napi_callback_info info) {
  auto request = std::make_unique<DockRequest>();
  napi_value promise;
  if (napi_create_promise(env, &request->deferred, &promise) != napi_ok) return nullptr;
  napi_value failure;
  napi_create_string_utf8(env, "failed", NAPI_AUTO_LENGTH, &failure);
  size_t argc = 2;
  napi_value arguments[2];
  size_t length = 0;
  if (napi_get_cb_info(env, info, &argc, arguments, nullptr, nullptr) != napi_ok || argc != 2 ||
      napi_get_value_string_utf8(env, arguments[0], nullptr, 0, &length) != napi_ok || length == 0 || length > 4096 ||
      napi_get_value_bool(env, arguments[1], &request->allowCreate) != napi_ok) {
    napi_resolve_deferred(env, request->deferred, failure);
    return promise;
  }
  request->path.resize(length + 1);
  if (napi_get_value_string_utf8(env, arguments[0], request->path.data(), request->path.size(), &length) != napi_ok) {
    napi_resolve_deferred(env, request->deferred, failure);
    return promise;
  }
  request->path.resize(length);
  if (request->path.find('\0') != std::string::npos) {
    napi_resolve_deferred(env, request->deferred, failure);
    return promise;
  }
  napi_value resourceName;
  napi_create_string_utf8(env, "RadiusDockRepair", NAPI_AUTO_LENGTH, &resourceName);
  if (napi_create_async_work(env, nullptr, resourceName, Reconcile, Complete, request.get(), &request->work) != napi_ok ||
      napi_queue_async_work(env, request->work) != napi_ok) {
    if (request->work) napi_delete_async_work(env, request->work);
    napi_resolve_deferred(env, request->deferred, failure);
    return promise;
  }
  request.release();
  return promise;
}

static napi_value Init(napi_env env, napi_value exports) {
  napi_value function;
  napi_create_function(env, "reconcile", NAPI_AUTO_LENGTH, RepairDock, nullptr, &function);
  napi_set_named_property(env, exports, "reconcile", function);
  return exports;
}

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
