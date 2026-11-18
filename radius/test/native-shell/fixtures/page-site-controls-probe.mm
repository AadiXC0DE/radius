#import <AppKit/AppKit.h>
#import <QuartzCore/QuartzCore.h>
#include <node_api.h>
#include <cstring>

// Process-local actions in a disposable Electron fixture; no global events.
static NSView* Find(NSView* root, NSString* identifier) {
  if ([root.accessibilityIdentifier isEqualToString:identifier]) return root;
  for (NSView* child in root.subviews) if (NSView* found = Find(child, identifier)) return found;
  return nil;
}

static NSButton* SiteButton(NSView* root) {
  if (root.hidden) return nil;
  if ([root isKindOfClass:NSButton.class] && [root.accessibilityLabel isEqualToString:@"Site settings"]) return (NSButton*)root;
  for (NSView* child in root.subviews) if (NSButton* button = SiteButton(child)) return button;
  return nil;
}

static napi_value Probe(napi_env env, napi_callback_info info) {
  size_t count = 3;
  napi_value args[3], result;
  napi_get_cb_info(env, info, &count, args, nullptr, nullptr);
  void* bytes = nullptr; size_t length = 0;
  if (!getenv("CODEX_VIRTUAL_DISPLAY_ID") || count != 3 ||
      napi_get_buffer_info(env, args[0], &bytes, &length) != napi_ok || length != sizeof(void*)) {
    napi_throw_error(env, nullptr, "Owned virtual-display window required"); return nullptr;
  }
  char operation[40] = {}, identifier[256] = {};
  napi_get_value_string_utf8(env, args[1], operation, sizeof(operation), nullptr);
  napi_get_value_string_utf8(env, args[2], identifier, sizeof(identifier), nullptr);
  void* pointer = nullptr; std::memcpy(&pointer, bytes, sizeof(pointer));
  NSWindow* browser = [(__bridge NSView*)pointer window];
  if (!browser) { napi_throw_error(env, nullptr, "Missing owned window"); return nullptr; }
  NSWindow* panel = nil;
  for (NSWindow* window in NSApp.windows) {
    if (window.visible && Find(window.contentView, @"radius.page-actions.quick")) { panel = window; break; }
  }
  NSString* name = [NSString stringWithUTF8String:identifier];
  NSView* view = Find(panel.contentView, name);
  if (!strcmp(operation, "source")) view = SiteButton(browser.contentView);
  if (!strcmp(operation, "press") || !strcmp(operation, "source")) {
    if (![view isKindOfClass:NSButton.class] || ![(NSButton*)view isEnabled]) {
      napi_throw_error(env, nullptr, "Enabled native button not found"); return nullptr;
    }
    [(NSButton*)view performClick:nil];
  } else if ((!strcmp(operation, "hover") || !strcmp(operation, "unhover")) && view) {
    NSEvent* event = [NSEvent enterExitEventWithType:!strcmp(operation, "hover") ? NSEventTypeMouseEntered : NSEventTypeMouseExited
      location:NSZeroPoint modifierFlags:0 timestamp:NSProcessInfo.processInfo.systemUptime
      windowNumber:panel.windowNumber context:nil eventNumber:0 trackingNumber:0 userData:nullptr];
    if (!strcmp(operation, "hover")) [view mouseEntered:event]; else [view mouseExited:event];
  } else if (!strcmp(operation, "escape") && panel) {
    [panel sendEvent:[NSEvent keyEventWithType:NSEventTypeKeyDown location:NSZeroPoint
      modifierFlags:0 timestamp:NSProcessInfo.processInfo.systemUptime windowNumber:panel.windowNumber
      context:nil characters:@"\033" charactersIgnoringModifiers:@"\033" isARepeat:NO keyCode:53]];
  }
  NSMutableDictionary* data = [@{@"open": @(panel != nil), @"present": @(view != nil)} mutableCopy];
  if (view) {
    data[@"label"] = view.accessibilityLabel ?: @"";
    data[@"value"] = view.accessibilityValue ?: @"";
    data[@"enabled"] = @([view isKindOfClass:NSButton.class] && [(NSButton*)view isEnabled]);
    NSColor* background = view.layer.backgroundColor
      ? [[NSColor colorWithCGColor:view.layer.backgroundColor] colorUsingColorSpace:NSColorSpace.sRGBColorSpace]
      : NSColor.clearColor;
    data[@"background"] = @[@(background.redComponent), @(background.greenComponent),
      @(background.blueComponent), @(background.alphaComponent)];
    data[@"backgroundAnimation"] = @([view.layer animationForKey:@"toolbar-hover"] != nil);
    NSMutableArray* icons = [NSMutableArray array];
    for (CALayer* icon in view.layer.sublayers) {
      if (![icon.name hasPrefix:@"radius.site-control."]) continue;
      CAAnimation* animation = [icon animationForKey:@"radius.site-control.icon-opacity"];
      [icons addObject:@{@"name": icon.name, @"opacity": @(icon.opacity),
        @"presentedOpacity": @(icon.presentationLayer ? icon.presentationLayer.opacity : icon.opacity),
        @"duration": @(animation ? animation.duration : 0)}];
    }
    data[@"icons"] = icons;
    data[@"reducedMotion"] = @(NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion);
  }
  if (panel) {
    data[@"windowNumber"] = @(panel.windowNumber);
    NSRect r = panel.frame;
    data[@"frame"] = @[@(r.origin.x), @(NSMaxY(NSScreen.screens.firstObject.frame) - NSMaxY(r)), @(r.size.width), @(r.size.height)];
  }
  NSData* json = [NSJSONSerialization dataWithJSONObject:data options:0 error:nil];
  napi_create_string_utf8(env, (const char*)json.bytes, json.length, &result);
  return result;
}
static napi_value Init(napi_env env, napi_value exports) {
  napi_value function; napi_create_function(env, "probe", NAPI_AUTO_LENGTH, Probe, nullptr, &function);
  napi_set_named_property(env, exports, "probe", function); return exports;
}
NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
