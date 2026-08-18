#pragma mark - Show Profile Menu (N-API)

static napi_value ShowProfileMenu(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value argv[1];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);

  NSString* dataJson = GetStringArgument(env, argv[0]);
  NSDictionary* data = ParseSnapshotJson(dataJson);
  if (!data) return BoolResult(env, false);

  __block NSString* resultAction = nil;
  __block NSString* resultProfileId = nil;

  void (^showMenu)(void) = ^{
    ProfileMenuHelper* helper = [[ProfileMenuHelper alloc] init];
    NSMenu* menu = [[NSMenu alloc] init];
    menu.autoenablesItems = NO;
    menu.minimumWidth = 192.0;
    menu.allowsContextMenuPlugIns = NO;
    DisableWritingToolsMenuItems(menu);

    NSMenuItem* headerItem = [[NSMenuItem alloc] initWithTitle:@"Profiles" action:nil keyEquivalent:@""];
    headerItem.enabled = NO;
    NSMutableAttributedString* headerAttr = [[NSMutableAttributedString alloc]
      initWithString:@"Profiles"
          attributes:@{
            NSFontAttributeName : [NSFont systemFontOfSize:11 weight:NSFontWeightMedium],
            NSForegroundColorAttributeName : [NSColor secondaryLabelColor],
          }];
    headerItem.attributedTitle = headerAttr;
    [menu addItem:headerItem];

    NSArray* profiles = [data[@"profiles"] isKindOfClass:[NSArray class]] ? data[@"profiles"] : @[];
    for (NSUInteger profileIndex = 0; profileIndex < profiles.count; profileIndex++) {
      NSDictionary* profile = profiles[profileIndex];
      NSString* profileId = NativeString(profile[@"id"], @"");
      NSString* profileName = NativeString(profile[@"name"], @"Profile");
      BOOL isActive = [profile[@"isActive"] boolValue];
      NSString* colorHex = NativeString(profile[@"colorHex"], @"");
      NSColor* dotColor = colorHex.length > 0
                            ? HexStringColor(colorHex, [NSColor controlAccentColor])
                            : [NSColor controlAccentColor];

      // Use ⌃ + digit (1..9) as the system-rendered shortcut hint and the
      // actual key equivalent. This both displays "⌃ N" on the right of the
      // menu item and lets the user trigger the same action via keyboard
      // even while the menu is open.
      NSString* keyEq = profileIndex < 9
                          ? [NSString stringWithFormat:@"%lu", (unsigned long)(profileIndex + 1)]
                          : @"";

      NSMenuItem* item = [[NSMenuItem alloc] initWithTitle:profileName action:@selector(selectProfile:) keyEquivalent:keyEq];
      item.target = helper;
      item.keyEquivalentModifierMask = keyEq.length > 0 ? NSEventModifierFlagControl : 0;
      objc_setAssociatedObject(item, kActionPayloadKey, profileId, OBJC_ASSOCIATION_RETAIN_NONATOMIC);

      if (isActive) {
        item.state = NSControlStateValueOn;
      }

      // Profile colour dot drawn as the menu item's image (16×16, fully
      // opaque circle in the profile's hex). Sits on the leading edge of
      // the row alongside the standard checkmark indicator.
      const CGFloat dotImgSize = 12.0;
      NSImage* dotImg = [NSImage imageWithSize:NSMakeSize(dotImgSize, dotImgSize)
                                       flipped:NO
                                drawingHandler:^BOOL(NSRect rect) {
                                  [dotColor setFill];
                                  [[NSBezierPath bezierPathWithOvalInRect:rect] fill];
                                  return YES;
                                }];
      [dotImg setTemplate:NO];
      item.image = dotImg;

      [menu addItem:item];
    }

    [menu addItem:[NSMenuItem separatorItem]];

    NSMenuItem* privateItem = [[NSMenuItem alloc] initWithTitle:@"Incognito" action:@selector(openPrivateWindow:) keyEquivalent:@""];
    privateItem.target = helper;
    if (@available(macOS 11.0, *)) {
      privateItem.image = [NSImage imageWithSystemSymbolName:@"eyeglasses" accessibilityDescription:@"Incognito"];
    }
    [menu addItem:privateItem];

    [menu addItem:[NSMenuItem separatorItem]];

    NSMenuItem* editItem = [[NSMenuItem alloc] initWithTitle:@"Edit Profiles\u2026" action:@selector(editProfiles:) keyEquivalent:@""];
    editItem.target = helper;
    if (@available(macOS 11.0, *)) {
      editItem.image = [NSImage imageWithSystemSymbolName:@"gearshape" accessibilityDescription:@"Edit Profiles"];
    }
    [menu addItem:editItem];

    double electronX = [data[@"screenX"] doubleValue];
    double electronY = [data[@"screenY"] doubleValue];
    CGFloat screenHeight = NSScreen.screens.firstObject.frame.size.height;
    NSPoint screenPoint = NSMakePoint(electronX, screenHeight - electronY);

    NSWindow* targetWindow = [NSApp keyWindow];
    NSView* contentView = targetWindow.contentView;
    if (targetWindow && contentView) {
      NSRect windowRect = [targetWindow convertRectFromScreen:NSMakeRect(screenPoint.x, screenPoint.y, 1, 1)];
      NSPoint windowPoint = windowRect.origin;
      NSPoint contentPoint = [contentView convertPoint:windowPoint fromView:nil];
      [menu popUpMenuPositioningItem:nil atLocation:contentPoint inView:contentView];
    } else {
      [menu popUpMenuPositioningItem:nil atLocation:screenPoint inView:nil];
    }

    resultAction = helper.selectedAction;
    resultProfileId = helper.selectedProfileId;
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

  napi_value profileIdVal;
  if (resultProfileId) {
    napi_create_string_utf8(env, resultProfileId.UTF8String, NAPI_AUTO_LENGTH, &profileIdVal);
  } else {
    napi_get_null(env, &profileIdVal);
  }
  napi_set_named_property(env, result, "profileId", profileIdVal);

  return result;
}
