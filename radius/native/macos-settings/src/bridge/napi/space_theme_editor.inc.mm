// Standalone host for the Look and icon editors used by Settings. Its callbacks are
// independent of the Settings window, so opening it never changes that route.
static RadiusSettingsPopover* gSpaceThemePopover = nil;
static napi_env gSpaceThemeEnv = nullptr;
static napi_ref gSpaceThemeAction = nullptr;
static id gSpaceThemeWindowObserver = nil;
static id gSpaceThemeSidebarObserver = nil;

static void SpaceEditorEmit(NSDictionary* action) {
  if (!gSpaceThemeEnv || !gSpaceThemeAction) return;
  // A callback may synchronously close the popup and clear the global ref.
  napi_env env = gSpaceThemeEnv;
  napi_handle_scope scope; napi_open_handle_scope(env, &scope);
  napi_value callback, global, value, result;
  napi_get_reference_value(env, gSpaceThemeAction, &callback);
  napi_get_global(env, &global);
  NSString* json = JsonString(action);
  napi_create_string_utf8(env, json.UTF8String, NAPI_AUTO_LENGTH, &value);
  napi_call_function(env, global, callback, 1, &value, &result);
  napi_close_handle_scope(env, scope);
}
static void SpaceThemeReleaseCallback() {
  if (gSpaceThemeWindowObserver) [NSNotificationCenter.defaultCenter removeObserver:gSpaceThemeWindowObserver];
  gSpaceThemeWindowObserver = nil;
  if (gSpaceThemeSidebarObserver) [NSNotificationCenter.defaultCenter removeObserver:gSpaceThemeSidebarObserver];
  gSpaceThemeSidebarObserver = nil;
  if (gSpaceThemeEnv && gSpaceThemeAction) napi_delete_reference(gSpaceThemeEnv, gSpaceThemeAction);
  gSpaceThemeAction = nullptr; gSpaceThemeEnv = nullptr;
}
static NSView* SpaceThemeSidebar(NSView* view) {
  if (view.hiddenOrHasHiddenAncestor) return nil;
  if ([view.accessibilityIdentifier isEqualToString:@"radius.native-shell.sidebar"]) return view;
  for (NSView* child in view.subviews) { NSView* found = SpaceThemeSidebar(child); if (found) return found; }
  return nil;
}
static void SpaceThemeCleanup(void* data) {
  SpaceThemeReleaseCallback();
  [gSpaceThemePopover performClose:nil]; gSpaceThemePopover = nil;
}
static napi_value CloseSpaceThemeEditor(napi_env env, napi_callback_info info) {
  [gSpaceThemePopover performClose:nil];
  return BoolResult(env, true);
}
static NSRect SpaceAppearanceAnchor(NSView* sidebar, NSSize size) {
  NSRect rect = sidebar.bounds;
  // Side popovers align their tops to the anchor. Use a picker-height rect
  // above the footer so both appearance editors rest at the sidebar bottom.
  rect.origin.y = sidebar.isFlipped ? NSMaxY(rect)-size.height-8 : NSMinY(rect)+8;
  rect.size.height = size.height;
  return rect;
}
static napi_value ShowSpaceAppearanceEditor(napi_env env, napi_callback_info info, BOOL iconMode) {
  size_t argc = 3; napi_value argv[3];
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  void* data = nullptr; size_t length = 0; void* raw = nullptr;
  if (argc != 3 || !NSThread.isMainThread || !ValueIsFunction(env, argv[2])
      || napi_get_buffer_info(env, argv[0], &data, &length) != napi_ok || length != sizeof(raw)) return BoolResult(env, false);
  memcpy(&raw, data, sizeof(raw));
  NSView* source = (__bridge NSView*)raw;
  NSView* sidebar = source.window ? SpaceThemeSidebar(source.window.contentView) : nil;
  if (!sidebar || NSIsEmptyRect(sidebar.bounds)) return BoolResult(env, false);
  NSString* json = GetStringArgument(env, argv[1]);
  NSDictionary* payload = NativeDictionary([NSJSONSerialization JSONObjectWithData:[json dataUsingEncoding:NSUTF8StringEncoding] options:0 error:nil]);
  NSDictionary* look = NativeDictionary(payload[@"look"]);
  NSString* icon = NativeString(payload[@"icon"], @"");
  if (iconMode) {
    if (![payload[@"icon"] isKindOfClass:NSString.class] || icon.length > 64) return BoolResult(env, false);
  } else if (!look || ![look[@"colors"] isKindOfClass:NSArray.class] || ![look[@"colors"] count]) return BoolResult(env, false);
  [gSpaceThemePopover performClose:nil];
  SpaceThemeReleaseCallback();
  gSpaceThemeEnv = env; napi_create_reference(env, argv[2], 1, &gSpaceThemeAction);
  RadiusSettingsPopover* popover = [[RadiusSettingsPopover alloc] init]; gSpaceThemePopover = popover;
  __weak RadiusSettingsPopover* weakPopover = popover;
  NSView* editor = nil;
  NSTextField* search = nil;
  if (iconMode) {
    RadiusSettingsSpaceIconPicker* picker = [[RadiusSettingsSpaceIconPicker alloc] initWithFrame:NSZeroRect];
    picker.selectedIcon = icon;
    picker.tabs.selectedSegment = [icon hasPrefix:@"symbol:"] ? 1 : 0;
    [picker rebuildGrid];
    picker.onChoose = ^(NSString* value) {
      if (weakPopover != gSpaceThemePopover) return;
      SpaceEditorEmit(@{@"icon":value});
      [weakPopover performClose:nil];
    };
    editor = picker; search = picker.search;
  } else {
    RadiusSettingsColorEditor* colors = [[RadiusSettingsColorEditor alloc] initWithFrame:NSZeroRect];
    [colors configureLook:look];
    colors.onLookPreview = ^(NSDictionary* value) { if (weakPopover == gSpaceThemePopover) SpaceEditorEmit(@{@"type":@"preview",@"look":value}); };
    colors.onLookCommit = ^(NSDictionary* value) { if (weakPopover == gSpaceThemePopover) SpaceEditorEmit(@{@"type":@"commit",@"look":value}); };
    colors.onSizeChange = ^(NSSize size) {
      RadiusSettingsPopover* active = weakPopover;
      active.contentSize = size;
      if (active.anchor) active.positioningRect = SpaceAppearanceAnchor(active.anchor,size);
    };
    editor = colors;
  }
  NSViewController* content = [[NSViewController alloc] init]; content.view = editor;
  popover.contentViewController = content; popover.contentSize = editor.frame.size;
  popover.onClose = ^{ if (weakPopover == gSpaceThemePopover) {
    if (!iconMode) SpaceEditorEmit(@{@"type":@"preview",@"look":NSNull.null});
    SpaceThemeReleaseCallback();
  } };
  [popover showRelativeToRect:SpaceAppearanceAnchor(sidebar,popover.contentSize) ofView:sidebar preferredEdge:NSMaxXEdge];
  if (!popover.isShown) { SpaceThemeReleaseCallback(); return BoolResult(env, false); }
  popover.panel.accessibilityLabel = iconMode ? @"Space icon" : @"Space theme color";
  if (search) [popover.panel makeFirstResponder:search];
  void (^reposition)(NSNotification*) = ^(NSNotification* note) {
    RadiusSettingsPopover* active = weakPopover;
    if (!active.isShown) return;
    if (!active.anchor.window || active.anchor.hiddenOrHasHiddenAncestor) [active performClose:nil];
    else {
      NSRect rect = SpaceAppearanceAnchor(active.anchor,active.contentSize);
      if (!NSEqualRects(active.positioningRect,rect)) active.positioningRect = rect;
    }
  };
  gSpaceThemeWindowObserver = [NSNotificationCenter.defaultCenter addObserverForName:NSWindowDidUpdateNotification object:source.window queue:NSOperationQueue.mainQueue usingBlock:reposition];
  // Resizing may update the sidebar without redrawing the parent window.
  sidebar.postsFrameChangedNotifications = YES;
  gSpaceThemeSidebarObserver = [NSNotificationCenter.defaultCenter addObserverForName:NSViewFrameDidChangeNotification object:sidebar queue:NSOperationQueue.mainQueue usingBlock:reposition];
  return BoolResult(env, popover.isShown);
}
static napi_value ShowSpaceThemeEditor(napi_env env, napi_callback_info info) {
  return ShowSpaceAppearanceEditor(env, info, NO);
}
static napi_value ShowSpaceIconEditor(napi_env env, napi_callback_info info) {
  return ShowSpaceAppearanceEditor(env, info, YES);
}
