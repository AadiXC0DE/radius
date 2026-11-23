#pragma mark - NUX N-API Callbacks

static void ClearNuxCallbackReferences() {
  if (gNuxCallbackEnv) {
    if (gNuxOnActionRef) napi_delete_reference(gNuxCallbackEnv, gNuxOnActionRef);
    if (gNuxOnCloseRef) napi_delete_reference(gNuxCallbackEnv, gNuxOnCloseRef);
  }
  gNuxCallbackEnv = nullptr; gNuxOnActionRef = nullptr; gNuxOnCloseRef = nullptr;
}

static void InvokeNuxCloseCallback(BOOL completed = NO) {
  if (!gNuxCallbackEnv) return;
  napi_env env = gNuxCallbackEnv;
  napi_ref closeRef = gNuxOnCloseRef;
  napi_ref actionRef = gNuxOnActionRef;
  // Close owns one callback generation. Clear before calling JavaScript so a
  // reentrant replay cannot be cleared by the old host's completion.
  gNuxCallbackEnv = nullptr; gNuxOnCloseRef = nullptr; gNuxOnActionRef = nullptr;
  if (actionRef) napi_delete_reference(env, actionRef);
  if (!closeRef) return;
  napi_handle_scope scope;
  napi_open_handle_scope(env, &scope);
  napi_value callback, global, result;
  napi_get_reference_value(env, closeRef, &callback);
  napi_delete_reference(env, closeRef);
  napi_get_global(env, &global);
  napi_value value;
  napi_get_boolean(env, completed, &value);
  napi_call_function(env, global, callback, 1, &value, &result);
  napi_close_handle_scope(env, scope);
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
  ClearNuxCallbackReferences();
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
