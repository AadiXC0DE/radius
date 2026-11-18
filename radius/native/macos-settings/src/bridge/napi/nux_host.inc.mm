static napi_value ShowNuxInBrowserWindow(napi_env env, napi_callback_info info) {
  size_t argc = 3; napi_value argv[3];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  void* bytes = nullptr; size_t length = 0; void* raw = nullptr;
  if (!NSThread.isMainThread || argc < 2 ||
      napi_get_buffer_info(env, argv[0], &bytes, &length) != napi_ok || length != sizeof(raw)) return BoolResult(env, false);
  memcpy(&raw, bytes, sizeof(raw));
  if (!raw) return BoolResult(env, false);
  RadiusNuxWindowController* controller = [RadiusNuxWindowController sharedController];
  if (controller.panel) return BoolResult(env, false);
  NSView* source = (__bridge NSView*)raw;
  if (!source.window) return BoolResult(env, false);
  NSDictionary* data = ParseSnapshotJson(GetStringArgument(env, argv[1])) ?: @{};
  StoreNuxCallbackReferences(env, argc - 1, argv + 1);
  BOOL shown = [controller showInBrowserView:source data:data];
  if (!shown) ClearNuxCallbackReferences();
  return BoolResult(env, shown);
}

static void NuxHostCleanup(void* data) {
  [RadiusNuxHandoffCover.shared close];
  ClearNuxCallbackReferences();
  [[RadiusNuxWindowController sharedController] close];
}

static napi_value BeginNuxBrowserHandoff(napi_env env, napi_callback_info info) {
  size_t argc = 1; napi_value argv[1];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  void* bytes = nullptr; size_t length = 0; void* raw = nullptr;
  if (!NSThread.isMainThread || !argc ||
      napi_get_buffer_info(env, argv[0], &bytes, &length) != napi_ok || length != sizeof(raw)) return BoolResult(env, false);
  memcpy(&raw, bytes, sizeof(raw));
  if (!raw) return BoolResult(env, false);
  NSWindow* source = [RadiusNuxWindowController sharedController].browserHost.window;
  NSWindow* destination = ((__bridge NSView*)raw).window;
  NSView* frame = source.contentView.superview ?: source.contentView;
  return BoolResult(env, [RadiusNuxHandoffCover.shared beginFromView:frame toWindow:destination]);
}

static napi_value EndNuxBrowserHandoff(napi_env env, napi_callback_info info) {
  if (!NSThread.isMainThread) return BoolResult(env, false);
  size_t argc = 1; napi_value argv[1]; bool cancelled = false;
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  if (argc) napi_get_value_bool(env, argv[0], &cancelled);
  if (cancelled) [RadiusNuxHandoffCover.shared close];
  else [RadiusNuxHandoffCover.shared finish];
  return BoolResult(env, true);
}

static napi_value CompleteNuxInBrowserWindow(napi_env env, napi_callback_info info) {
  if (!NSThread.isMainThread) return BoolResult(env, false);
  return BoolResult(env, [[RadiusNuxWindowController sharedController] completeInBrowserWindow]);
}

static napi_value ShowNuxConfirmation(napi_env env, napi_callback_info info) {
  size_t argc = 1; napi_value argv[1], result;
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  NSInteger response = -1;
  if (NSThread.isMainThread && argc && !NSApp.modalWindow) {
    NSDictionary* data = ParseSnapshotJson(GetStringArgument(env, argv[0])) ?: @{};
    RadiusNuxWindowController* controller = [RadiusNuxWindowController sharedController];
    SEL selector = NSSelectorFromString(@"showNuxConfirmation:");
    if ([controller respondsToSelector:selector])
      response = ((NSInteger (*)(id,SEL,id))objc_msgSend)(controller,selector,data);
  }
  napi_create_int32(env,(int32_t)response,&result); return result;
}

static napi_value ShowNuxWindow(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value argv[2];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);

  NSString* dataJson = argc > 0 ? GetStringArgument(env, argv[0]) : @"{}";
  NSDictionary* data = ParseSnapshotJson(dataJson) ?: @{};
  if ([RadiusNuxWindowController sharedController].browserHost) return BoolResult(env, false);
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
