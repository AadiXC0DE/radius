#pragma mark - N-API Callbacks

static void InvokeCloseCallback() {
  if (!gCallbackEnv || !gOnCloseRef) return;
  napi_handle_scope scope;
  napi_open_handle_scope(gCallbackEnv, &scope);
  napi_value callback, global, result;
  napi_get_reference_value(gCallbackEnv, gOnCloseRef, &callback);
  napi_get_global(gCallbackEnv, &global);
  napi_call_function(gCallbackEnv, global, callback, 0, nullptr, &result);
  napi_close_handle_scope(gCallbackEnv, scope);
}

static void InvokeActionCallback(NSString* actionJson) {
#ifdef RADIUS_SETTINGS_STUB_ACTION
  // Only the standalone developer executable defines this sink. The shipping
  // addon continues through its N-API callback below.
  RADIUS_SETTINGS_STUB_ACTION(actionJson);
  return;
#endif
  if (!gCallbackEnv || !gOnActionRef || !actionJson) return;
  napi_handle_scope scope;
  napi_open_handle_scope(gCallbackEnv, &scope);
  napi_value callback, global, argv[1], result;
  napi_get_reference_value(gCallbackEnv, gOnActionRef, &callback);
  napi_get_global(gCallbackEnv, &global);
  napi_create_string_utf8(gCallbackEnv, actionJson.UTF8String, NAPI_AUTO_LENGTH, &argv[0]);
  napi_call_function(gCallbackEnv, global, callback, 1, argv, &result);
  napi_close_handle_scope(gCallbackEnv, scope);
}

static void EmitActionPayload(NSDictionary* payload) {
  NSString* json = JsonString(payload);
  if (json) InvokeActionCallback(json);
}
