static napi_value ShowNuxWindow(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value argv[2];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);

  NSString* dataJson = argc > 0 ? GetStringArgument(env, argv[0]) : @"{}";
  NSDictionary* data = ParseSnapshotJson(dataJson) ?: @{};
  StoreNuxCallbackReferences(env, argc, argv);

  __block BOOL shown = NO;
  void (^showNux)(void) = ^{
    shown = [[RadiusNuxWindowController sharedController] showWithData:data];
  };

  if ([NSThread isMainThread]) {
    showNux();
  } else {
    dispatch_sync(dispatch_get_main_queue(), showNux);
  }

  return BoolResult(env, shown);
}

static napi_value UpdateNuxWindow(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);

  NSString* dataJson = argc > 0 ? GetStringArgument(env, argv[0]) : @"{}";
  NSDictionary* data = ParseSnapshotJson(dataJson) ?: @{};

  __block BOOL updated = NO;
  void (^updateNux)(void) = ^{
    updated = [[RadiusNuxWindowController sharedController] updateWithData:data];
  };

  if ([NSThread isMainThread]) {
    updateNux();
  } else {
    dispatch_sync(dispatch_get_main_queue(), updateNux);
  }

  return BoolResult(env, updated);
}

static napi_value FocusNuxWindow(napi_env env, napi_callback_info info) {
  __block BOOL focused = NO;
  void (^focusNux)(void) = ^{
    focused = [[RadiusNuxWindowController sharedController] focus];
  };

  if ([NSThread isMainThread]) {
    focusNux();
  } else {
    dispatch_sync(dispatch_get_main_queue(), focusNux);
  }

  return BoolResult(env, focused);
}

static napi_value CloseNuxWindow(napi_env env, napi_callback_info info) {
  __block BOOL closed = NO;
  void (^closeNux)(void) = ^{
    closed = [[RadiusNuxWindowController sharedController] close];
  };

  if ([NSThread isMainThread]) {
    closeNux();
  } else {
    dispatch_sync(dispatch_get_main_queue(), closeNux);
  }

  return BoolResult(env, closed);
}
