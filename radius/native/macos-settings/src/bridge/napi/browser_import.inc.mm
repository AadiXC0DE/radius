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

static napi_value RestoreChromeImportAccess(napi_env env, napi_callback_info info) {
  __block BOOL granted = NO;
  void (^restoreAccess)(void) = ^{
    NSData* bookmarkData = [[NSUserDefaults standardUserDefaults] dataForKey:kChromeImportBookmarkDefaultsKey];
    granted = StartChromeImportAccessWithBookmark(bookmarkData);
  };
  if ([NSThread isMainThread]) restoreAccess();
  else dispatch_sync(dispatch_get_main_queue(), restoreAccess);
  return BoolResult(env, granted);
}

static napi_value RequestChromeImportAccess(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  NSString* defaultPath = argc > 0 ? GetStringArgument(env, argv[0]) : @"";
  __block BOOL granted = NO;
  void (^requestAccess)(void) = ^{
    NSURL* directoryURL = defaultPath.length > 0
      ? [NSURL fileURLWithPath:defaultPath isDirectory:YES]
      : ChromeImportDirectoryURL();
    NSOpenPanel* panel = ChromeImportAccessPanel(directoryURL);
    if ([panel runModal] == NSModalResponseOK) {
      granted = SaveChromeImportAccess(panel.URL, directoryURL) == nil;
    }
  };
  if ([NSThread isMainThread]) requestAccess();
  else dispatch_sync(dispatch_get_main_queue(), requestAccess);
  return BoolResult(env, granted);
}

static napi_value ShowBrowserImportDialog(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value argv[2];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);

  NSString* dataJson = GetStringArgument(env, argv[0]);
  NSDictionary* data = ParseSnapshotJson(dataJson);
  if (!data) return BoolResult(env, false);

  napi_ref eventCallback = nullptr;
  if (argc > 1 && ValueIsFunction(env, argv[1])) napi_create_reference(env, argv[1], 1, &eventCallback);
  void (^previousEventCallback)(NSString*, double) = gBrowserImportEventCallback;
  gBrowserImportEventCallback = ^(NSString* outcome, double elapsedMs) {
    if (!eventCallback) return;
    napi_handle_scope scope;
    if (napi_open_handle_scope(env, &scope) != napi_ok) return;
    napi_value callback, global, args[2], ignored;
    napi_get_reference_value(env, eventCallback, &callback);
    napi_get_global(env, &global);
    napi_create_string_utf8(env, outcome.UTF8String, NAPI_AUTO_LENGTH, &args[0]);
    napi_create_double(env, elapsedMs, &args[1]);
    napi_call_function(env, global, callback, 2, args, &ignored);
    napi_close_handle_scope(env, scope);
  };

  __block NSDictionary* resultData = nil;
  void (^showDialog)(void) = ^{
    resultData = [[PreferencesWindowController sharedController]
      showBrowserImportDialogWithData:data];
  };

  @try {
    if ([NSThread isMainThread]) showDialog();
    else dispatch_sync(dispatch_get_main_queue(), showDialog);
  } @finally {
    gBrowserImportEventCallback = previousEventCallback;
    if (eventCallback) napi_delete_reference(env, eventCallback);
  }

  napi_value result;
  napi_create_object(env, &result);

  napi_value confirmedVal;
  napi_get_boolean(env, [resultData[@"confirmed"] boolValue], &confirmedVal);
  napi_set_named_property(env, result, "confirmed", confirmedVal);

  napi_value rediscoverVal;
  napi_get_boolean(env, [resultData[@"rediscover"] boolValue], &rediscoverVal);
  napi_set_named_property(env, result, "rediscover", rediscoverVal);

  napi_value chromeAccessGrantedVal;
  napi_get_boolean(env, [resultData[@"chromeAccessGranted"] boolValue], &chromeAccessGrantedVal);
  napi_set_named_property(env, result, "chromeAccessGranted", chromeAccessGrantedVal);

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

static napi_value ShowBrowserImportPrompt(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  NSDictionary* data = argc ? ParseSnapshotJson(GetStringArgument(env, argv[0])) : nil;
  NSInteger cancelId = [data[@"cancelId"] integerValue];
  __block NSInteger response = cancelId;
  void (^show)(void) = ^{
    BrowserImportDialogHelper* helper = PreferencesWindowController.sharedController.browserImportDialogHelper;
    NSString* owner = NativeString(data[@"importOwnerId"], @"");
    if (!owner.length || ![helper.importOwnerId isEqualToString:owner] || helper.cancellationRequested) return;
    NSAlert* alert = [[NSAlert alloc] init];
    alert.messageText = NativeString(data[@"message"], @"");
    alert.informativeText = NativeString(data[@"detail"], @"");
    NSArray* buttons = NativeArray(data[@"buttons"]);
    for (NSString* title in buttons) [alert addButtonWithTitle:title];
    if (cancelId >= 0 && cancelId < (NSInteger)alert.buttons.count) {
      for (NSButton* button in alert.buttons) button.keyEquivalent = @"";
      alert.buttons[cancelId].keyEquivalent = @"\r";
    }
    NSWindow* host = PreferencesWindowController.sharedController.browserImportPanel;
    if (!host) return;
    helper.importPromptPanel = alert.window;
    [alert beginSheetModalForWindow:host completionHandler:^(NSModalResponse result) {
      helper.importPromptPanel = nil;
      if (helper.cancellationRequested) return;
      if (result >= NSAlertFirstButtonReturn) response = result - NSAlertFirstButtonReturn;
      [helper finishWithResponse:NSModalResponseOK panel:host closePanel:NO importPasswords:NO];
    }];
    [helper runModalForImportWindow:host];
  };
  if (NSThread.isMainThread) show(); else dispatch_sync(dispatch_get_main_queue(), show);
  napi_value result, value;
  napi_create_object(env, &result);
  napi_create_int32(env, (int)response, &value);
  napi_set_named_property(env, result, "response", value);
  return result;
}

static napi_value CancelBrowserImportDialog(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  NSString* owner = argc ? GetStringArgument(env, argv[0]) : @"";
  napi_deferred deferred;
  napi_value promise;
  napi_create_promise(env, &deferred, &promise);
  void (^cancel)(void) = ^{
    [[PreferencesWindowController sharedController] cancelBrowserImportDialogForOwner:owner completion:^(BOOL cancelled) {
      napi_handle_scope scope;
      if (napi_open_handle_scope(env, &scope) != napi_ok) return;
      napi_value result;
      napi_get_boolean(env, cancelled, &result);
      napi_resolve_deferred(env, deferred, result);
      napi_close_handle_scope(env, scope);
    }];
  };
  if (NSThread.isMainThread) cancel();
  else dispatch_async(dispatch_get_main_queue(), cancel);
  return promise;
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
