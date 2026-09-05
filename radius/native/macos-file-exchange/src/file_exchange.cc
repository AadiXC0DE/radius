#include <node_api.h>
#include <cerrno>
#include <cstdio>
#include <cstring>
#include <string>
#include <vector>

struct ExchangeWork {
  napi_async_work work;
  napi_deferred deferred;
  std::string source;
  std::string target;
  int error = 0;
};

static bool ReadPath(napi_env env, napi_value value, std::string& path) {
  size_t length = 0;
  if (napi_get_value_string_utf8(env, value, nullptr, 0, &length) != napi_ok || length == 0) return false;
  std::vector<char> buffer(length + 1);
  if (napi_get_value_string_utf8(env, value, buffer.data(), buffer.size(), &length) != napi_ok) return false;
  path.assign(buffer.data(), length);
  return path.front() == '/' && path.find('\0') == std::string::npos;
}

static void ExecuteExchange(napi_env, void* data) {
  auto* work = static_cast<ExchangeWork*>(data);
  if (renamex_np(work->source.c_str(), work->target.c_str(), RENAME_SWAP) != 0) work->error = errno;
}

static void CompleteExchange(napi_env env, napi_status status, void* data) {
  auto* work = static_cast<ExchangeWork*>(data);
  napi_value result;
  if (status != napi_ok || work->error != 0) {
    napi_value message;
    const char* description = work->error ? strerror(work->error) : "File exchange was cancelled.";
    napi_create_string_utf8(env, description, NAPI_AUTO_LENGTH, &message);
    napi_create_error(env, nullptr, message, &result);
    napi_reject_deferred(env, work->deferred, result);
  } else {
    napi_get_undefined(env, &result);
    napi_resolve_deferred(env, work->deferred, result);
  }
  napi_delete_async_work(env, work->work);
  delete work;
}

static napi_value ExchangeFiles(napi_env env, napi_callback_info info) {
  size_t count = 2;
  napi_value arguments[2];
  napi_get_cb_info(env, info, &count, arguments, nullptr, nullptr);
  auto* work = new ExchangeWork();
  if (count != 2 || !ReadPath(env, arguments[0], work->source) || !ReadPath(env, arguments[1], work->target)) {
    delete work;
    napi_throw_type_error(env, nullptr, "Two absolute file paths are required.");
    return nullptr;
  }
  napi_value promise;
  napi_value resourceName;
  napi_create_promise(env, &work->deferred, &promise);
  napi_create_string_utf8(env, "radius:file-exchange", NAPI_AUTO_LENGTH, &resourceName);
  if (napi_create_async_work(env, nullptr, resourceName, ExecuteExchange, CompleteExchange, work, &work->work) != napi_ok) {
    delete work;
    napi_throw_error(env, nullptr, "Could not create file exchange work.");
    return nullptr;
  }
  if (napi_queue_async_work(env, work->work) != napi_ok) {
    napi_delete_async_work(env, work->work);
    delete work;
    napi_throw_error(env, nullptr, "Could not queue file exchange work.");
    return nullptr;
  }
  return promise;
}

static napi_value Init(napi_env env, napi_value exports) {
  napi_value exchange;
  napi_create_function(env, "exchangeFiles", NAPI_AUTO_LENGTH, ExchangeFiles, nullptr, &exchange);
  napi_set_named_property(env, exports, "exchangeFiles", exchange);
  return exports;
}

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
