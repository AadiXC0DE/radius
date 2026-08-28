#pragma mark - NUX N-API Callbacks

static void InvokeNuxCloseCallback() {
  if (!gNuxCallbackEnv || !gNuxOnCloseRef) return;
  napi_handle_scope scope;
  napi_open_handle_scope(gNuxCallbackEnv, &scope);
  napi_value callback, global, result;
  napi_get_reference_value(gNuxCallbackEnv, gNuxOnCloseRef, &callback);
  napi_get_global(gNuxCallbackEnv, &global);
  napi_call_function(gNuxCallbackEnv, global, callback, 0, nullptr, &result);
  napi_close_handle_scope(gNuxCallbackEnv, scope);
}

static void InvokeNuxActionCallback(NSString* actionJson) {
  if (!gNuxCallbackEnv || !gNuxOnActionRef || !actionJson) return;
  napi_handle_scope scope;
  napi_open_handle_scope(gNuxCallbackEnv, &scope);
  napi_value callback, global, argv[1], result;
  napi_get_reference_value(gNuxCallbackEnv, gNuxOnActionRef, &callback);
  napi_get_global(gNuxCallbackEnv, &global);
  napi_create_string_utf8(gNuxCallbackEnv, actionJson.UTF8String, NAPI_AUTO_LENGTH, &argv[0]);
  napi_call_function(gNuxCallbackEnv, global, callback, 1, argv, &result);
  napi_close_handle_scope(gNuxCallbackEnv, scope);
}

static void EmitNuxActionPayload(NSDictionary* payload) {
  NSString* json = JsonString(payload);
  if (json) InvokeNuxActionCallback(json);
}

static void EmitNuxAnalyticsInteraction(NSString* action, NSDictionary* dimensions) {
  if (action.length == 0) return;
  NSMutableDictionary* payload = [NSMutableDictionary dictionaryWithDictionary:dimensions ?: @{}];
  payload[@"type"] = @"analytics-interaction";
  payload[@"action"] = action;
  EmitNuxActionPayload(payload);
}

static void StoreNuxCallbackReferences(napi_env env, size_t argc, napi_value* argv) {
  gNuxCallbackEnv = env;
  if (argc <= 1) return;

  napi_value onActionValue;
  if (napi_get_named_property(env, argv[1], "onAction", &onActionValue) == napi_ok && ValueIsFunction(env, onActionValue)) {
    if (gNuxOnActionRef) napi_delete_reference(env, gNuxOnActionRef);
    napi_create_reference(env, onActionValue, 1, &gNuxOnActionRef);
  }

  napi_value onCloseValue;
  if (napi_get_named_property(env, argv[1], "onClose", &onCloseValue) == napi_ok && ValueIsFunction(env, onCloseValue)) {
    if (gNuxOnCloseRef) napi_delete_reference(env, gNuxOnCloseRef);
    napi_create_reference(env, onCloseValue, 1, &gNuxOnCloseRef);
  }
}
