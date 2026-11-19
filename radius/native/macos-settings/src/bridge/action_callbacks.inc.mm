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

// Returns what the handler answers synchronously: a JSON string, or nil.
static NSString* InvokeActionCallback(NSString* actionJson) {
#ifdef RADIUS_SETTINGS_STUB_ACTION
  // Only the standalone developer executable defines this sink. The shipping
  // addon continues through its N-API callback below.
  RADIUS_SETTINGS_STUB_ACTION(actionJson);
#ifdef RADIUS_SETTINGS_STUB_ACTION_REPLY
  return RADIUS_SETTINGS_STUB_ACTION_REPLY(actionJson);
#else
  return nil;
#endif
#endif
  if (!gCallbackEnv || !gOnActionRef || !actionJson) return nil;
  napi_handle_scope scope;
  napi_open_handle_scope(gCallbackEnv, &scope);
  napi_value callback, global, argv[1], result;
  napi_get_reference_value(gCallbackEnv, gOnActionRef, &callback);
  napi_get_global(gCallbackEnv, &global);
  napi_create_string_utf8(gCallbackEnv, actionJson.UTF8String, NAPI_AUTO_LENGTH, &argv[0]);
  NSString* reply = nil;
  napi_valuetype type = napi_undefined;
  size_t length = 0;
  if (napi_call_function(gCallbackEnv, global, callback, 1, argv, &result) == napi_ok &&
      napi_typeof(gCallbackEnv, result, &type) == napi_ok && type == napi_string &&
      napi_get_value_string_utf8(gCallbackEnv, result, nullptr, 0, &length) == napi_ok) {
    NSMutableData* utf8 = [NSMutableData dataWithLength:length + 1];
    napi_get_value_string_utf8(gCallbackEnv, result, (char*)utf8.mutableBytes, length + 1, &length);
    reply = [NSString stringWithUTF8String:(const char*)utf8.bytes];
  }
  napi_close_handle_scope(gCallbackEnv, scope);
  return reply;
}

static NSString* EmitActionPayload(NSDictionary* payload) {
  NSString* json = JsonString(payload);
  return json ? InvokeActionCallback(json) : nil;
}
