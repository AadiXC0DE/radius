static napi_value ShowDeviceCodeDialog(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value argv[2];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);

  NSString* code = GetStringArgument(env, argv[0]);
  NSString* url = argc > 1 ? GetStringArgument(env, argv[1]) : @"";

  __block BOOL shown = NO;
  if ([NSThread isMainThread]) {
    shown = [[PreferencesWindowController sharedController] showDeviceCodeDialog:code url:url];
  } else {
    dispatch_sync(dispatch_get_main_queue(), ^{
      shown = [[PreferencesWindowController sharedController] showDeviceCodeDialog:code url:url];
    });
  }
  return BoolResult(env, shown);
}

static napi_value ShowBrowserImportDialog(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);

  NSString* dataJson = GetStringArgument(env, argv[0]);
  NSDictionary* data = ParseSnapshotJson(dataJson);
  if (!data) return BoolResult(env, false);

  __block NSDictionary* resultData = nil;
  void (^showDialog)(void) = ^{
    resultData = [[PreferencesWindowController sharedController]
      showBrowserImportDialogWithData:data];
  };

  if ([NSThread isMainThread]) {
    showDialog();
  } else {
    dispatch_sync(dispatch_get_main_queue(), showDialog);
  }

  napi_value result;
  napi_create_object(env, &result);

  napi_value confirmedVal;
  napi_get_boolean(env, [resultData[@"confirmed"] boolValue], &confirmedVal);
  napi_set_named_property(env, result, "confirmed", confirmedVal);

  napi_value importPasswordsVal;
  napi_get_boolean(env, [resultData[@"importPasswords"] boolValue], &importPasswordsVal);
  napi_set_named_property(env, result, "importPasswords", importPasswordsVal);

  NSArray* selectedBrowsers = NativeArray(resultData[@"selectedBrowsers"]);
  napi_value selectedBrowsersVal;
  napi_create_array_with_length(env, selectedBrowsers.count, &selectedBrowsersVal);
  for (NSUInteger index = 0; index < selectedBrowsers.count; index++) {
    NSString* browser = NativeString(selectedBrowsers[index], @"");
    napi_value browserVal;
    napi_create_string_utf8(env, browser.UTF8String, NAPI_AUTO_LENGTH, &browserVal);
    napi_set_element(env, selectedBrowsersVal, (uint32_t)index, browserVal);
  }
  napi_set_named_property(env, result, "selectedBrowsers", selectedBrowsersVal);

  NSArray* selectedProfileIds = NativeArray(resultData[@"selectedProfileIds"]);
  napi_value selectedProfileIdsVal;
  napi_create_array_with_length(env, selectedProfileIds.count, &selectedProfileIdsVal);
  for (NSUInteger index = 0; index < selectedProfileIds.count; index++) {
    NSString* profileId = NativeString(selectedProfileIds[index], @"");
    napi_value profileIdVal;
    napi_create_string_utf8(env, profileId.UTF8String, NAPI_AUTO_LENGTH, &profileIdVal);
    napi_set_element(env, selectedProfileIdsVal, (uint32_t)index, profileIdVal);
  }
  napi_set_named_property(env, result, "selectedProfileIds", selectedProfileIdsVal);

  NSString* safariArchivePath = NativeString(resultData[@"safariArchivePath"], @"");
  napi_value safariArchivePathVal;
  napi_create_string_utf8(env, safariArchivePath.UTF8String, NAPI_AUTO_LENGTH, &safariArchivePathVal);
  napi_set_named_property(env, result, "safariArchivePath", safariArchivePathVal);

  return result;
}

static napi_value ShowBrowserImportProgress(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);

  NSString* dataJson = argc > 0 ? GetStringArgument(env, argv[0]) : @"{}";
  NSDictionary* data = ParseSnapshotJson(dataJson) ?: @{};

  __block BOOL shown = NO;
  void (^showProgress)(void) = ^{
    shown = [[PreferencesWindowController sharedController] showBrowserImportProgressWithData:data];
  };

  if ([NSThread isMainThread]) {
    showProgress();
  } else {
    dispatch_sync(dispatch_get_main_queue(), showProgress);
  }

  return BoolResult(env, shown);
}

static napi_value ShowBrowserImportOverwriteConfirmation(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);

  NSString* dataJson = argc > 0 ? GetStringArgument(env, argv[0]) : @"{}";
  NSDictionary* data = ParseSnapshotJson(dataJson) ?: @{};

  __block BOOL confirmed = NO;
  void (^showConfirmation)(void) = ^{
    confirmed = [[PreferencesWindowController sharedController] showBrowserImportOverwriteConfirmationWithData:data];
  };

  if ([NSThread isMainThread]) {
    showConfirmation();
  } else {
    dispatch_sync(dispatch_get_main_queue(), showConfirmation);
  }

  return BoolResult(env, confirmed);
}

static napi_value CloseBrowserImportDialog(napi_env env, napi_callback_info info) {
  __block BOOL closed = NO;
  void (^closeDialog)(void) = ^{
    closed = [[PreferencesWindowController sharedController] closeBrowserImportDialog];
  };

  if ([NSThread isMainThread]) {
    closeDialog();
  } else {
    dispatch_sync(dispatch_get_main_queue(), closeDialog);
  }

  return BoolResult(env, closed);
}
