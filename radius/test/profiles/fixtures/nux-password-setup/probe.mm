#import <AppKit/AppKit.h>
#import <objc/runtime.h>
#include <node_api.h>

// Fixture-only process-local controls. Never sends global input or reads other
// applications. The ordering guard observes, but never repairs, host placement.
static NSRect lease;
static NSMutableArray* orders;
static void (*originalOrder)(id, SEL, NSWindowOrderingMode, NSInteger);
static NSWindow* Panel() {
  for (NSWindow* window in NSApp.windows)
    if ([NSStringFromClass(window.class) isEqual:@"RadiusNuxPanel"] && window.delegate && [(id)window.delegate valueForKey:@"panel"] == window) return window;
  return nil;
}
static void GuardOrder(id object, SEL selector, NSWindowOrderingMode mode, NSInteger relative) {
  NSWindow* window = object;
  if (mode != NSWindowOut && window.frame.size.width >= 100 && window.frame.size.height >= 100) {
    BOOL contained = NSContainsRect(lease, window.frame);
    [orders addObject:@{@"frame" : NSStringFromRect(window.frame),
      @"contained" : @(contained),
      @"class" : NSStringFromClass(window.class)}];
    if (!contained) {
      fprintf(stderr, "REFUSED off-lease window before order: %s\n", NSStringFromRect(window.frame).UTF8String);
      _Exit(91);
    }
  }
  originalOrder(object, selector, mode, relative);
}
static NSView* Find(NSView* root, NSString* identifier) {
  if (root.isHiddenOrHasHiddenAncestor) return nil;
  if ([root.identifier isEqual:identifier]) return root;
  for (NSView* child in root.subviews.reverseObjectEnumerator) {
    NSView* found = Find(child, identifier);
    if (found) return found;
  }
  return nil;
}
static void ReadViews(NSView* root, NSMutableArray* values) {
  if (root.isHiddenOrHasHiddenAncestor) return;
  if ([root isKindOfClass:NSButton.class]) {
    NSButton* button = (NSButton*)root;
    [values addObject:@{@"id" : button.identifier ?: @"",
      @"title" : button.title ?: @"",
      @"enabled" : @(button.enabled),
      @"state" : @(button.state),
      @"accessibilityLabel" : button.accessibilityLabel ?: @""}];
  } else if ([root isKindOfClass:NSTextField.class]) {
    [values addObject:@{@"text" : [(NSTextField*)root stringValue] ?: @""}];
  } else if ([root isKindOfClass:NSTextView.class]) {
    [values addObject:@{@"text" : [(NSTextView*)root string] ?: @"",
      @"editable" : @([(NSTextView*)root isEditable])}];
  }
  for (NSView* child in root.subviews) ReadViews(child, values);
}
static napi_value Probe(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value args[2], result;
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (!getenv("NUX_FIXTURE_DIR") || !getenv("CODEX_VIRTUAL_DISPLAY_ID") || !NSThread.isMainThread) {
    napi_throw_error(env, nullptr, "Isolated fixture main thread required");
    return nullptr;
  }
  char command[64] = {}, value[2048] = {};
  if (argc) napi_get_value_string_utf8(env, args[0], command, sizeof(command), nullptr);
  if (argc > 1) napi_get_value_string_utf8(env, args[1], value, sizeof(value), nullptr);
  id output = @YES;
  if (!strcmp(command, "install")) {
    if (orders) {
      napi_throw_error(env, nullptr, "Guard already installed");
      return nullptr;
    }
    uint32_t display = (uint32_t)strtoul(getenv("CODEX_VIRTUAL_DISPLAY_ID"), nullptr, 10);
    NSScreen* target = nil;
    for (NSScreen* screen in NSScreen.screens)
      if ([screen.deviceDescription[@"NSScreenNumber"] unsignedIntValue] == display) target = screen;
    if (!target) {
      napi_throw_error(env, nullptr, "Lease display missing");
      return nullptr;
    }
    lease = target.frame;
    NSRect published = NSMakeRect(atof(getenv("CODEX_VIRTUAL_DISPLAY_POINT_BOUNDS_X")), atof(getenv("CODEX_VIRTUAL_DISPLAY_POINT_BOUNDS_Y")), atof(getenv("CODEX_VIRTUAL_DISPLAY_POINT_BOUNDS_WIDTH")), atof(getenv("CODEX_VIRTUAL_DISPLAY_POINT_BOUNDS_HEIGHT")));
    if (!NSEqualRects(lease, published) || NSWidth(lease) < 1220 || NSHeight(lease) < 800) {
      napi_throw_error(env, nullptr, "Fresh AppKit lease observation does not match published bounds");
      return nullptr;
    }
    orders = [NSMutableArray array];
    Method method = class_getInstanceMethod(NSWindow.class, @selector(orderWindow:relativeTo:));
    originalOrder = (void (*)(id, SEL, NSWindowOrderingMode, NSInteger))method_setImplementation(method, (IMP)GuardOrder);
    output = @{@"lease" : NSStringFromRect(lease),
      @"displayId" : @(display),
      @"foregroundPid" : @(NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier)};
  } else if (!orders) {
    napi_throw_error(env, nullptr, "Install pre-show guard first");
    return nullptr;
  } else if (!strcmp(command, "unhide")) {
    [NSApp unhideWithoutActivation];
  } else if (!strcmp(command, "click")) {
    NSView* control = Find(Panel().contentView, [NSString stringWithUTF8String:value]);
    if (![control isKindOfClass:NSButton.class] || ![(NSButton*)control isEnabled]) {
      napi_throw_error(env, nullptr, "Enabled fixture control not found");
      return nullptr;
    }
    [(NSButton*)control performClick:nil];
  } else if (!strcmp(command, "back")) {
    id controller = Panel().delegate;
    if (![controller respondsToSelector:@selector(navigateBackward:)]) {
      napi_throw_error(env, nullptr, "No native Back target");
      return nullptr;
    }
    [controller performSelector:@selector(navigateBackward:) withObject:nil];
  } else if (!strcmp(command, "close")) {
    [Panel() performClose:nil];
  } else if (!strcmp(command, "snapshot")) {
    NSWindow* panel = Panel();
    NSMutableArray* views = [NSMutableArray array];
    if (panel) ReadViews(panel.contentView, views);
    NSString* phase = panel ? [(id)panel.delegate valueForKey:@"phase"] : @"closed";
    NSDictionary* configuration = panel ? [(id)panel.delegate valueForKey:@"configuration"] : @{};
    NSDictionary* passwordSetup = [configuration[@"passwordSetup"] isKindOfClass:NSDictionary.class] ? configuration[@"passwordSetup"] : @{};
    output = @{@"phase" : phase ?: @"unknown",
      @"windowId" : @(panel ? panel.windowNumber : 0),
      @"frame" : panel ? NSStringFromRect(panel.frame) : @"",
      @"contained" : @(!panel || NSContainsRect(lease, panel.frame)),
      @"views" : views,
      @"orders" : orders,
      @"foregroundPid" : @(NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier),
      @"foregroundBundle" : NSWorkspace.sharedWorkspace.frontmostApplication.bundleIdentifier ?: @"",
      @"foregroundPath" : NSWorkspace.sharedWorkspace.frontmostApplication.executableURL.path ?: @"",
      @"active" : @(NSApp.isActive),
      @"applicationHidden" : @(NSApp.isHidden),
      @"visible" : @(panel.isVisible),
      @"passwordSessionId" : passwordSetup[@"sessionId"] ?: @"",
      @"passwordView" : passwordSetup[@"view"] ?: @""};
  } else {
    napi_throw_error(env, nullptr, "Unknown fixture command");
    return nullptr;
  }
  NSData* json = [NSJSONSerialization dataWithJSONObject:output options:NSJSONWritingFragmentsAllowed error:nil];
  napi_create_string_utf8(env, (const char*)json.bytes, json.length, &result);
  return result;
}
static napi_value Init(napi_env env, napi_value exports) {
  napi_property_descriptor descriptor = {"probe", nullptr, Probe, nullptr, nullptr, nullptr, napi_default, nullptr};
  napi_define_properties(env, exports, 1, &descriptor);
  return exports;
}
NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
