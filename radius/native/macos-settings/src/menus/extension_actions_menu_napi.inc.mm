#pragma mark - Show Extension Actions Menu (N-API)

// Native NSMenu for extension toolbar affordances. The menu is anchored to
// browser chrome but must draw above compositor-native page content, so it uses
// AppKit directly instead of a renderer DOM dropdown.
static NSString* ExtensionActionMenuTitle(NSDictionary* action) {
  NSString* title = NativeString(action[@"title"], @"");
  if (title.length == 0) title = NativeString(action[@"extensionName"], @"");
  if (title.length == 0) title = @"Extension";
  if (title.length > 80) {
    title = [[title substringToIndex:77] stringByAppendingString:@"..."];
  }
  return title;
}

static void SetExtensionActionMenuPayload(NSMenuItem* item,
  NSString* action,
  NSString* extensionId) {
  if (!item || action.length == 0 || extensionId.length == 0) return;
  NSDictionary* payload = @{
    @"action" : action,
    @"extensionId" : extensionId,
  };
  objc_setAssociatedObject(item, kActionPayloadKey, payload, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
}

static napi_value ShowExtensionActionsMenu(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);

  NSString* dataJson = GetStringArgument(env, argv[0]);
  NSDictionary* data = ParseSnapshotJson(dataJson);
  if (!data) {
    napi_value result;
    napi_create_object(env, &result);
    napi_value nullVal;
    napi_get_null(env, &nullVal);
    napi_set_named_property(env, result, "action", nullVal);
    napi_set_named_property(env, result, "extensionId", nullVal);
    return result;
  }

  __block NSString* resultAction = nil;
  __block NSString* resultExtensionId = nil;

  void (^showMenu)(void) = ^{
    ExtensionActionsMenuHelper* helper = [[ExtensionActionsMenuHelper alloc] init];
    NSArray* actions = NativeArray(data[@"actions"]) ?: @[];
    NSString* kind = NativeString(data[@"kind"], @"actions");
    BOOL pinningOnly = [kind isEqualToString:@"pinning"];

    NSMenu* menu = [[NSMenu alloc] init];
    menu.autoenablesItems = NO;
    menu.minimumWidth = 220.0;
    menu.allowsContextMenuPlugIns = NO;
    DisableWritingToolsMenuItems(menu);

    if (actions.count == 0) {
      NSMenuItem* emptyItem = [[NSMenuItem alloc] initWithTitle:@"No Extensions"
                                                         action:nil
                                                  keyEquivalent:@""];
      emptyItem.enabled = NO;
      [menu addItem:emptyItem];
    } else {
      if (!pinningOnly) {
        for (id rawAction in actions) {
          NSDictionary* action = NativeDictionary(rawAction);
          if (!action) continue;
          NSString* extensionId = NativeString(action[@"extensionId"], @"");
          if (extensionId.length == 0) continue;

          NSString* title = ExtensionActionMenuTitle(action);
          BOOL enabled = ![action[@"enabled"] respondsToSelector:@selector(boolValue)] ||
                         [action[@"enabled"] boolValue];
          NSMenuItem* item = [[NSMenuItem alloc]
            initWithTitle:title
                   action:enabled ? @selector(pickExtensionAction:) : nil
            keyEquivalent:@""];
          item.target = enabled ? helper : nil;
          item.enabled = enabled;
          SetExtensionActionMenuPayload(item, @"execute", extensionId);
          if (@available(macOS 11.0, *)) {
            item.image = [NSImage imageWithSystemSymbolName:@"puzzlepiece.extension"
                                   accessibilityDescription:title];
          }
          [menu addItem:item];
        }

        [menu addItem:[NSMenuItem separatorItem]];
      }

      NSMenu* pinSubmenu = [[NSMenu alloc] init];
      pinSubmenu.autoenablesItems = NO;
      pinSubmenu.minimumWidth = 180.0;
      pinSubmenu.allowsContextMenuPlugIns = NO;
      DisableWritingToolsMenuItems(pinSubmenu);

      for (id rawAction in actions) {
        NSDictionary* action = NativeDictionary(rawAction);
        if (!action) continue;
        NSString* extensionId = NativeString(action[@"extensionId"], @"");
        if (extensionId.length == 0) continue;

        NSString* title = ExtensionActionMenuTitle(action);
        BOOL pinned = [action[@"pinned"] boolValue];
        NSMenuItem* item = [[NSMenuItem alloc]
          initWithTitle:title
                 action:@selector(pickExtensionAction:)
          keyEquivalent:@""];
        item.target = helper;
        item.state = pinned ? NSControlStateValueOn : NSControlStateValueOff;
        SetExtensionActionMenuPayload(item, pinned ? @"unpin" : @"pin", extensionId);
        [pinSubmenu addItem:item];
      }

      NSString* pinTitle = pinningOnly ? @"Extensions" : @"Pin to Toolbar";
      NSMenuItem* pinItem = [[NSMenuItem alloc] initWithTitle:pinTitle
                                                       action:nil
                                                keyEquivalent:@""];
      pinItem.submenu = pinSubmenu;
      pinItem.enabled = YES;
      if (@available(macOS 11.0, *)) {
        pinItem.image = [NSImage imageWithSystemSymbolName:@"pin"
                                  accessibilityDescription:@"Pin to Toolbar"];
      }
      [menu addItem:pinItem];
    }

    double electronX = [data[@"screenX"] doubleValue];
    double electronY = [data[@"screenY"] doubleValue];
    CGFloat screenHeight = NSScreen.screens.firstObject.frame.size.height;
    NSPoint screenPoint = NSMakePoint(electronX, screenHeight - electronY);

    NSWindow* targetWindow = [NSApp keyWindow];
    NSView* contentView = targetWindow.contentView;
    if (targetWindow && contentView) {
      NSRect windowRect =
        [targetWindow convertRectFromScreen:NSMakeRect(screenPoint.x, screenPoint.y, 1, 1)];
      NSPoint windowPoint = windowRect.origin;
      NSPoint contentPoint = [contentView convertPoint:windowPoint fromView:nil];
      [menu popUpMenuPositioningItem:nil atLocation:contentPoint inView:contentView];
    } else {
      [menu popUpMenuPositioningItem:nil atLocation:screenPoint inView:nil];
    }

    resultAction = helper.selectedAction;
    resultExtensionId = helper.selectedExtensionId;
  };

  if ([NSThread isMainThread]) {
    showMenu();
  } else {
    dispatch_sync(dispatch_get_main_queue(), showMenu);
  }

  napi_value result;
  napi_create_object(env, &result);

  napi_value actionVal;
  if (resultAction) {
    napi_create_string_utf8(env, resultAction.UTF8String, NAPI_AUTO_LENGTH, &actionVal);
  } else {
    napi_get_null(env, &actionVal);
  }
  napi_set_named_property(env, result, "action", actionVal);

  napi_value extensionIdVal;
  if (resultExtensionId) {
    napi_create_string_utf8(env, resultExtensionId.UTF8String, NAPI_AUTO_LENGTH, &extensionIdVal);
  } else {
    napi_get_null(env, &extensionIdVal);
  }
  napi_set_named_property(env, result, "extensionId", extensionIdVal);

  return result;
}
