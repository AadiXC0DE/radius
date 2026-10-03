#import <AppKit/AppKit.h>
#import <QuartzCore/QuartzCore.h>
#import <mach/mach_time.h>
#include <node_api.h>
#include <cstring>

// Test-only, process-local AppKit access. No global events or physical pointer.
static NSView* Find(NSView* view, NSString* identifier) {
  if (getenv("RADIUS_SPACES_STABLE_HOST") && view.isHidden) return nil;
  if ([view.accessibilityIdentifier isEqualToString:identifier] || [view.identifier isEqualToString:identifier]) return view;
  for (NSView* child in view.subviews) {
    if (NSView* found = Find(child, identifier)) return found;
  }
  return nil;
}

static NSView* FindFavicon(NSView* view) {
  if ([NSStringFromClass(view.class) hasSuffix:@"RadiusNativeTabFaviconView"]) return view;
  for (NSView* child in view.subviews) {
    if (NSView* found = FindFavicon(child)) return found;
  }
  return nil;
}

static napi_value Probe(napi_env env, napi_callback_info info) {
  size_t argc = 3;
  napi_value args[3], result;
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  void* data = nullptr;
  size_t length = 0;
  if (argc != 3 || napi_get_buffer_info(env, args[0], &data, &length) != napi_ok || length != sizeof(void*)) {
    napi_throw_error(env, nullptr, "Expected owned native window handle, command and identifier/path");
    return nullptr;
  }
  char command[32] = {}, value[4096] = {};
  napi_get_value_string_utf8(env, args[1], command, sizeof(command), nullptr);
  napi_get_value_string_utf8(env, args[2], value, sizeof(value), nullptr);
  void* pointer = nullptr;
  std::memcpy(&pointer, data, sizeof(pointer));
  NSWindow* window = [(__bridge NSView*)pointer window];
  if (!window || !getenv("RADIUS_SPACES_TEST_DIR")) {
    napi_throw_error(env, nullptr, "Probe is restricted to the owned Spaces fixture");
    return nullptr;
  }
  [window.contentView layoutSubtreeIfNeeded];
  NSView* control = Find(window.contentView, [NSString stringWithUTF8String:value]);
  if (!strcmp(command, "favicon")) control = FindFavicon(control);
  if (!strcmp(command, "order-behind")) {
    NSInteger number = [[NSString stringWithUTF8String:value] integerValue];
    NSWindow* sibling = nil;
    for (NSWindow* candidate in NSApp.windows) if (candidate.windowNumber == number) sibling = candidate;
    if (!sibling || sibling == window) { napi_throw_error(env, nullptr, "Expected another owned fixture window"); return nullptr; }
    [window orderWindow:NSWindowBelow relativeTo:sibling.windowNumber];
    napi_get_boolean(env, true, &result);
  } else if (!strcmp(command, "geometry")) {
    NSView* sidebar = Find(window.contentView, @"radius.native-shell.sidebar");
    if (!sidebar) { napi_throw_error(env, nullptr, "No authoritative native sidebar"); return nullptr; }
    NSRect local = [sidebar convertRect:sidebar.bounds toView:nil];
    NSRect screen = [window convertRectToScreen:local];
    mach_timebase_info_data_t timebase;
    mach_timebase_info(&timebase);
    uint64_t nanos = (uint64_t)((long double)mach_continuous_time() * timebase.numer / timebase.denom);
    NSDictionary* geometry = @{ @"revision": @1, @"receivedWallUnixNs": [NSString stringWithFormat:@"%.0f", NSDate.date.timeIntervalSince1970 * 1e9],
      @"receivedMonotonicNs": [NSString stringWithFormat:@"%llu", nanos],
      @"rect": @{ @"x": @(screen.origin.x - window.frame.origin.x), @"y": @(NSMaxY(window.frame) - NSMaxY(screen)),
        @"width": @(screen.size.width), @"height": @(screen.size.height) },
      @"devicePixelRatio": @(window.backingScaleFactor), @"innerWidth": @(window.frame.size.width), @"innerHeight": @(window.frame.size.height),
      @"reason": @"native-sidebar-window-filter", @"windowID": @(window.windowNumber) };
    NSString* json = [[NSString alloc] initWithData:[NSJSONSerialization dataWithJSONObject:geometry options:0 error:nil] encoding:NSUTF8StringEncoding];
    napi_create_string_utf8(env, json.UTF8String, NAPI_AUTO_LENGTH, &result);
  } else if (!strncmp(command, "profile-", 8)) {
    Class controllerClass = NSClassFromString(@"PreferencesWindowController");
    id controller = [controllerClass performSelector:NSSelectorFromString(@"sharedController")];
    NSPanel* sheet = [controller valueForKey:@"profileSheet"];
    NSTextField* input = [controller valueForKey:@"profileSheetInput"];
    if (!strcmp(command, "profile-capture") && sheet) {
      NSView* view = sheet.contentView;
      NSBitmapImageRep* rep = [view bitmapImageRepForCachingDisplayInRect:view.bounds];
      [view cacheDisplayInRect:view.bounds toBitmapImageRep:rep];
      [[rep representationUsingType:NSBitmapImageFileTypePNG properties:@{}] writeToFile:[NSString stringWithUTF8String:value] atomically:YES];
    }
    if (!strcmp(command, "profile-type")) input.stringValue = [NSString stringWithUTF8String:value];
    if (!strcmp(command, "profile-confirm")) [controller performSelector:NSSelectorFromString(@"confirmCreateProfileSheet:") withObject:nil];
    if (!strcmp(command, "profile-cancel")) [controller performSelector:NSSelectorFromString(@"cancelProfileSheet:") withObject:nil];
    sheet = [controller valueForKey:@"profileSheet"];
    NSDictionary* detail = @{ @"open": @(sheet != nil), @"name": input.stringValue ?: @"",
      @"focused": @(sheet && (sheet.firstResponder == input || sheet.firstResponder == input.currentEditor)),
      @"sourceWindowId": [controller valueForKey:@"profileSheetSourceWindowId"] ?: NSNull.null };
    NSString* json = [[NSString alloc] initWithData:[NSJSONSerialization dataWithJSONObject:detail options:0 error:nil] encoding:NSUTF8StringEncoding];
    napi_create_string_utf8(env, json.UTF8String, NAPI_AUTO_LENGTH, &result);
  } else if (!strcmp(command, "resign-key")) {
    [NSNotificationCenter.defaultCenter postNotificationName:NSWindowDidResignKeyNotification object:window];
    napi_get_boolean(env, true, &result);
  } else if (!strcmp(command, "seed-preferences") || !strcmp(command, "seed-floating-preferences")) {
    // Volatile process-local defaults keep the fixture independent of the
    // user's saved UI preferences, without reading or modifying their domain.
    double width = MAX(180, MIN(600, atof(value)));
    [NSUserDefaults.standardUserDefaults setVolatileDomain:@{
      @"radius.native-sidebar.presentation.version": @2,
      @"radius.native-sidebar.presentation.width": @(width),
      @"radius.native-sidebar.presentation.collapsed": @(!strcmp(command, "seed-floating-preferences")),
      @"radius.native-sidebar.presentation.collapsed-section-ids": @[],
    } forName:NSArgumentDomain];
    napi_get_boolean(env, true, &result);
  } else if (!strcmp(command, "hover") || !strcmp(command, "leave")) {
    if (!control) { napi_throw_error(env, nullptr, "Missing owned hover control"); return nullptr; }
    NSPoint location = [control convertPoint:NSMakePoint(NSMidX(control.bounds), NSMidY(control.bounds)) toView:nil];
    NSEvent* event = [NSEvent enterExitEventWithType:!strcmp(command, "hover") ? NSEventTypeMouseEntered : NSEventTypeMouseExited
      location:location modifierFlags:0 timestamp:0 windowNumber:window.windowNumber context:nil
      eventNumber:0 trackingNumber:0 userData:nil];
    if (!strcmp(command, "hover")) [control mouseEntered:event]; else [control mouseExited:event];
    napi_get_boolean(env, true, &result);
  } else if (!strcmp(command, "click")) {
    if (![control isKindOfClass:NSButton.class]) {
      napi_throw_error(env, nullptr, "No native Space button with that identifier");
      return nullptr;
    }
    // performClick animates a synthetic press and spins a nested run loop.
    // Dispatch the real target/action directly so timing excludes that delay.
    [(NSButton*)control sendAction:[(NSButton*)control action] to:[(NSButton*)control target]];
    napi_get_boolean(env, true, &result);
  } else if (!strcmp(command, "capture")) {
    NSView* view = Find(window.contentView, @"radius.native-shell.sidebar");
    if (!view) { napi_throw_error(env, nullptr, "No authoritative native sidebar"); return nullptr; }
    NSBitmapImageRep* rep = [view bitmapImageRepForCachingDisplayInRect:view.bounds];
    [view cacheDisplayInRect:view.bounds toBitmapImageRep:rep];
    BOOL saved = [[rep representationUsingType:NSBitmapImageFileTypePNG properties:@{}]
      writeToFile:[NSString stringWithUTF8String:value] atomically:YES];
    napi_get_boolean(env, saved, &result);
  } else {
    NSString* json = @"null";
    if (control) {
      NSRect rect = [control convertRect:control.bounds toView:window.contentView];
      NSMutableDictionary* details = [@{ @"label": control.accessibilityLabel ?: @"",
        @"hidden": @(control.isHiddenOrHasHiddenAncestor),
        @"alpha": @(control.alphaValue),
        @"x": @(rect.origin.x), @"y": @(rect.origin.y),
        @"interactive": @([control hitTest:NSMakePoint(1, 1)] != nil),
        @"width": @(rect.size.width), @"height": @(rect.size.height) } mutableCopy];
      if ([control.identifier isEqualToString:@"radius.space.transition"]) {
        NSMutableArray* layers = [NSMutableArray array];
        for (CALayer* child in control.layer.sublayers) {
          [layers addObject:@{ @"opacity": @(child.opacity),
            @"presentationOpacity": child.presentationLayer ? @(child.presentationLayer.opacity) : NSNull.null,
            @"animations": child.animationKeys ?: @[] }];
        }
        details[@"layers"] = layers;
        NSView* track = control.subviews.firstObject;
        NSMutableArray* pages = [NSMutableArray array];
        for (NSView* page in track.subviews) {
          [pages addObject:@{ @"x": @(page.frame.origin.x), @"width": @(page.frame.size.width),
            @"alpha": @(page.alphaValue), @"subviews": @(page.subviews.count) }];
        }
        details[@"trackX"] = @(track.frame.origin.x);
        details[@"pages"] = pages;
        details[@"windowVisible"] = @(window.isVisible);
        details[@"occluded"] = @(!(window.occlusionState & NSWindowOcclusionStateVisible));
      }
      if ([control.accessibilityIdentifier hasPrefix:@"radius.native-shell.space."]) {
        CALayer* dot = control.layer.sublayers.firstObject;
        NSColor* fill = [[NSColor colorWithCGColor:dot.backgroundColor] colorUsingColorSpace:NSColorSpace.deviceRGBColorSpace];
        details[@"dot"] = @{ @"diameter": @(dot.bounds.size.width), @"border": @(dot.borderWidth),
          @"layers": @(control.layer.sublayers.count), @"backgroundAlpha": @(control.layer.backgroundColor ? CGColorGetAlpha(control.layer.backgroundColor) : 0),
          @"rgb": @[@(fill.redComponent), @(fill.greenComponent), @(fill.blueComponent)] };
      }
      json = [[NSString alloc] initWithData:[NSJSONSerialization dataWithJSONObject:details options:0 error:nil]
        encoding:NSUTF8StringEncoding];
    }
    napi_create_string_utf8(env, json.UTF8String, NAPI_AUTO_LENGTH, &result);
  }
  return result;
}

static napi_value Init(napi_env env, napi_value exports) {
  napi_value function;
  napi_create_function(env, "probe", NAPI_AUTO_LENGTH, Probe, nullptr, &function);
  napi_set_named_property(env, exports, "probe", function);
  return exports;
}
NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
