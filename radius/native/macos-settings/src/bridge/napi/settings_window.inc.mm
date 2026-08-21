#pragma mark - N-API Bridge

static napi_value BoolResult(napi_env env, bool value) {
  napi_value result;
  napi_get_boolean(env, value, &result);
  return result;
}

static NSString* GetStringArgument(napi_env env, napi_value value) {
  size_t length = 0;
  napi_get_value_string_utf8(env, value, nullptr, 0, &length);
  char* buffer = (char*)malloc(length + 1);
  napi_get_value_string_utf8(env, value, buffer, length + 1, &length);
  NSString* str = [NSString stringWithUTF8String:buffer];
  free(buffer);
  return str;
}

static void StoreCallbackReferences(napi_env env, size_t argc, napi_value* argv) {
  gCallbackEnv = env;
  if (argc <= 1) return;

  napi_value onActionValue;
  if (napi_get_named_property(env, argv[1], "onAction", &onActionValue) == napi_ok && ValueIsFunction(env, onActionValue)) {
    if (gOnActionRef) napi_delete_reference(env, gOnActionRef);
    napi_create_reference(env, onActionValue, 1, &gOnActionRef);
  }

  napi_value onCloseValue;
  if (napi_get_named_property(env, argv[1], "onClose", &onCloseValue) == napi_ok && ValueIsFunction(env, onCloseValue)) {
    if (gOnCloseRef) napi_delete_reference(env, gOnCloseRef);
    napi_create_reference(env, onCloseValue, 1, &gOnCloseRef);
  }
}

static napi_value ShowSettingsWindow(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value argv[2];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  NSString* snapshotJson = GetStringArgument(env, argv[0]);
  StoreCallbackReferences(env, argc, argv);

  __block BOOL opened = NO;
  if ([NSThread isMainThread]) {
    opened = [[PreferencesWindowController sharedController] showWithSnapshotJson:snapshotJson];
  } else {
    dispatch_sync(dispatch_get_main_queue(), ^{
      opened = [[PreferencesWindowController sharedController] showWithSnapshotJson:snapshotJson];
    });
  }
  return BoolResult(env, opened);
}

static napi_value UpdateSettingsWindow(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  NSString* snapshotJson = GetStringArgument(env, argv[0]);

  __block BOOL updated = NO;
  if ([NSThread isMainThread]) {
    updated = [[PreferencesWindowController sharedController] updateWithSnapshotJson:snapshotJson];
  } else {
    dispatch_sync(dispatch_get_main_queue(), ^{
      updated = [[PreferencesWindowController sharedController] updateWithSnapshotJson:snapshotJson];
    });
  }
  return BoolResult(env, updated);
}

static napi_value UpdateSettingsAppearance(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  NSString* appearanceJson = GetStringArgument(env, argv[0]);

  __block BOOL updated = NO;
  if ([NSThread isMainThread]) {
    updated = [[PreferencesWindowController sharedController] updateAppearanceWithJson:appearanceJson];
  } else {
    dispatch_sync(dispatch_get_main_queue(), ^{
      updated = [[PreferencesWindowController sharedController] updateAppearanceWithJson:appearanceJson];
    });
  }
  return BoolResult(env, updated);
}

static napi_value FocusSettingsWindow(napi_env env, napi_callback_info info) {
  __block BOOL focused = NO;
  if ([NSThread isMainThread]) {
    focused = [[PreferencesWindowController sharedController] focus];
  } else {
    dispatch_sync(dispatch_get_main_queue(), ^{
      focused = [[PreferencesWindowController sharedController] focus];
    });
  }
  return BoolResult(env, focused);
}

static napi_value CloseSettingsWindow(napi_env env, napi_callback_info info) {
  __block BOOL closed = NO;
  if ([NSThread isMainThread]) {
    closed = [[PreferencesWindowController sharedController] closeWindowController];
  } else {
    dispatch_sync(dispatch_get_main_queue(), ^{
      closed = [[PreferencesWindowController sharedController] closeWindowController];
    });
  }
  return BoolResult(env, closed);
}
