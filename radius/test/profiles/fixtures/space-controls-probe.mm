#import <AppKit/AppKit.h>
#import <QuartzCore/QuartzCore.h>
#import <mach/mach_time.h>
#include <node_api.h>
#include <cstring>

@interface SpaceSwipeEvent : NSEvent
@property(nonatomic, weak) NSWindow* targetWindow;
@property(nonatomic) NSPoint point;
@property(nonatomic) CGFloat dx;
@property(nonatomic) NSEventPhase scrollPhase;
@end
@implementation SpaceSwipeEvent
- (NSEventType)type { return NSEventTypeScrollWheel; }
- (NSWindow*)window { return self.targetWindow; }
- (NSInteger)windowNumber { return self.targetWindow.windowNumber; }
- (NSPoint)locationInWindow { return self.point; }
- (CGFloat)scrollingDeltaX { return self.dx; }
- (CGFloat)scrollingDeltaY { return 0; }
- (BOOL)hasPreciseScrollingDeltas { return YES; }
- (NSEventPhase)phase { return self.scrollPhase; }
- (NSEventPhase)momentumPhase { return NSEventPhaseNone; }
- (NSEventModifierFlags)modifierFlags { return 0; }
- (NSTimeInterval)timestamp { return NSProcessInfo.processInfo.systemUptime; }
@end

// Test-only, process-local AppKit access. No global events or physical pointer.
static NSView* Find(NSView* view, NSString* identifier) {
  if (getenv("RADIUS_SPACES_STABLE_HOST") && view.isHidden) return nil;
  if ([view.accessibilityIdentifier isEqualToString:identifier] || [view.identifier isEqualToString:identifier]) return view;
  for (NSView* child in view.subviews) {
    if (NSView* found = Find(child, identifier)) return found;
  }
  return nil;
}

static NSView* FindNative(NSView* root, NSString* identifier) {
  // Native shell roots are direct siblings of Chromium's content view. Do not
  // traverse webpage accessibility providers when measuring a native gesture.
  for(NSView* child in root.subviews) {
    if([child.identifier isEqualToString:identifier]) return child;
  }
  for(NSView* child in root.subviews) {
    if([NSStringFromClass(child.class) containsString:@"RadiusNativeTabs"]) {
      if(NSView* found=Find(child,identifier)) return found;
    }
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

static NSView* FindSidebarResizeHandle(NSView* view) {
  if ([NSStringFromClass(view.class) hasSuffix:@"RadiusNativeSidebarResizeHandle"] && !view.isHiddenOrHasHiddenAncestor) return view;
  for (NSView* child in view.subviews) if (NSView* found = FindSidebarResizeHandle(child)) return found;
  return nil;
}

static bool ContainsHoverCard(NSView* view) {
  if ([NSStringFromClass(view.class) hasSuffix:@"RadiusNativeTabHoverCardContentView"]) return true;
  for (NSView* child in view.subviews) if (ContainsHoverCard(child)) return true;
  return false;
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
  if (!strcmp(command, "isolate-sidebar")) {
    NSMutableDictionary* arguments=[[NSUserDefaults.standardUserDefaults volatileDomainForName:NSArgumentDomain] mutableCopy];
    arguments[@"radius.native-sidebar.presentation.version"]=@2;
    arguments[@"radius.native-sidebar.presentation.collapsed"]=@NO;
    arguments[@"radius.native-sidebar.presentation.width"]=@260;
    [NSUserDefaults.standardUserDefaults setVolatileDomain:arguments forName:NSArgumentDomain];
    napi_get_boolean(env, true, &result); return result;
  }
  const bool swipeCommand = !strcmp(command, "swipe") || !strcmp(command, "swipe-state");
  if(!swipeCommand) [window.contentView layoutSubtreeIfNeeded];
  NSView* control = swipeCommand ? nil : Find(window.contentView, [NSString stringWithUTF8String:value]);
  if (!strcmp(command, "favicon")) control = FindFavicon(control);
  if (!strcmp(command, "resize-sidebar-minimum")) {
    NSView* handle = FindSidebarResizeHandle(window.contentView);
    if (!handle || handle.window != window) { napi_throw_error(env, nullptr, "Missing owned native sidebar resize handle"); return nullptr; }
    NSPoint start = [handle convertPoint:NSMakePoint(NSMidX(handle.bounds), NSMidY(handle.bounds)) toView:nil];
    // Same mouse methods as AppKit: overshoot left and let the product clamp
    // to its platform minimum. Never set model state or a resize callback.
    for (NSUInteger phase = 0; phase < 3; phase++) {
      NSEventType type = phase == 0 ? NSEventTypeLeftMouseDown : phase == 1 ? NSEventTypeLeftMouseDragged : NSEventTypeLeftMouseUp;
      NSPoint location = phase == 0 ? start : NSMakePoint(start.x - 1000, start.y);
      NSEvent* event = [NSEvent mouseEventWithType:type location:location modifierFlags:0
        timestamp:NSProcessInfo.processInfo.systemUptime windowNumber:window.windowNumber
        context:nil eventNumber:1 clickCount:1 pressure:phase == 2 ? 0 : 1];
      if (phase == 0) [handle mouseDown:event];
      else if (phase == 1) [handle mouseDragged:event];
      else [handle mouseUp:event];
    }
    [window.contentView layoutSubtreeIfNeeded];
    napi_get_boolean(env, true, &result);
  } else if (swipeCommand) {
    double eventMilliseconds = 0;
    static __weak NSView* swipeSidebar;
    static __weak NSView* swipeFooter;
    static __weak NSView* swipeSurface;
    if(!swipeSidebar || swipeSidebar.window!=window || swipeSidebar.isHiddenOrHasHiddenAncestor) {
      swipeSidebar=FindNative(window.contentView,@"radius.native-shell.sidebar");
      swipeFooter=FindNative(window.contentView,@"radius.native-shell.spaces");
    }
    if(!swipeSurface || swipeSurface.window!=window) {
      swipeSurface=FindNative(window.contentView,@"radius.space.page-host");
      if(!swipeSurface) swipeSurface=FindNative(window.contentView,@"radius.space.transition");
    }
    if (!strcmp(command, "swipe")) {
      NSDictionary* input = [NSJSONSerialization JSONObjectWithData:
        [[NSString stringWithUTF8String:value] dataUsingEncoding:NSUTF8StringEncoding] options:0 error:nil];
      NSView* sidebar = swipeSidebar;
      SpaceSwipeEvent* event = [SpaceSwipeEvent new];
      event.targetWindow = window;
      event.point = [sidebar convertPoint:NSMakePoint(100, 300) toView:nil];
      event.dx = [input[@"dx"] doubleValue];
      event.scrollPhase = (NSEventPhase)[input[@"phase"] unsignedIntegerValue];
      double start=NSProcessInfo.processInfo.systemUptime;
      [NSApp sendEvent:event];
      eventMilliseconds=(NSProcessInfo.processInfo.systemUptime-start)*1000;
    }
    NSView* surface = swipeSurface;
    NSView* track = surface.subviews.firstObject;
    NSView* footer = swipeFooter;
    NSMutableDictionary* dots = [NSMutableDictionary dictionary];
    for (NSView* button in footer.accessibilityChildren) {
      CALayer* dot = button.layer.sublayers.firstObject;
      if (dot && button.accessibilityIdentifier) dots[button.accessibilityIdentifier] = @(dot.bounds.size.width);
    }
    NSDictionary* state = @{ @"eventMilliseconds": @(eventMilliseconds), @"offset": @(track.frame.origin.x + track.layer.sublayerTransform.m41),
      @"width": @(surface.bounds.size.width), @"actuallyKey": @(window.isKeyWindow),
      @"windowID": @(window.windowNumber), @"dots": dots };
    NSString* json = [[NSString alloc] initWithData:[NSJSONSerialization dataWithJSONObject:state options:0 error:nil]
      encoding:NSUTF8StringEncoding];
    napi_create_string_utf8(env, json.UTF8String, NAPI_AUTO_LENGTH, &result);
  } else if (!strcmp(command, "foreground")) {
    napi_create_int32(env, NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier, &result);
  } else if (!strcmp(command, "hover-focus")) {
    NSUInteger visibleCards = 0;
    for (NSWindow* candidate in NSApp.windows) {
      if (candidate.isVisible && ContainsHoverCard(candidate.contentView)) visibleCards++;
    }
    NSDictionary* state = @{ @"appActive": @(NSApp.isActive), @"windowKey": @(window.isKeyWindow),
      @"visibleCards": @(visibleCards) };
    NSString* json = [[NSString alloc] initWithData:[NSJSONSerialization dataWithJSONObject:state options:0 error:nil]
      encoding:NSUTF8StringEncoding];
    napi_create_string_utf8(env, json.UTF8String, NAPI_AUTO_LENGTH, &result);
  } else if (!strcmp(command, "press-page")) {
    NSDictionary* point = [NSJSONSerialization JSONObjectWithData:
      [[NSString stringWithUTF8String:value] dataUsingEncoding:NSUTF8StringEncoding] options:0 error:nil];
    NSPoint location = [window.contentView convertPoint:NSMakePoint([point[@"x"] doubleValue], [point[@"y"] doubleValue]) toView:nil];
    NSView* hit = [window.contentView hitTest:[window.contentView.superview convertPoint:location fromView:nil]];
    if (![NSStringFromClass(hit.class) isEqualToString:@"RenderWidgetHostViewCocoa"]) {
      NSMutableArray* chain = [NSMutableArray array];
      for (NSView* view = hit; view && view != window.contentView.superview; view = view.superview) {
        [chain addObject:[NSString stringWithFormat:@"%@ %@", NSStringFromClass(view.class), NSStringFromRect(view.frame)]];
      }
      NSString* message = [NSString stringWithFormat:@"Native page did not regain pointer ownership: %@",
        [chain componentsJoinedByString:@" < "]];
      napi_throw_error(env, nullptr, message.UTF8String); return nullptr;
    }
    for (NSNumber* type in @[@(NSEventTypeLeftMouseDown), @(NSEventTypeLeftMouseUp)]) {
      NSEvent* event = [NSEvent mouseEventWithType:(NSEventType)type.unsignedIntegerValue location:location modifierFlags:0
        timestamp:NSProcessInfo.processInfo.systemUptime windowNumber:window.windowNumber context:nil
        eventNumber:1 clickCount:1 pressure:0];
      if (type.unsignedIntegerValue == NSEventTypeLeftMouseDown) [hit mouseDown:event]; else [hit mouseUp:event];
    }
    napi_get_boolean(env, true, &result);
  } else if (!strcmp(command, "order-behind")) {
    NSInteger number = [[NSString stringWithUTF8String:value] integerValue];
    NSWindow* sibling = nil;
    for (NSWindow* candidate in NSApp.windows) if (candidate.windowNumber == number) sibling = candidate;
    if (!sibling || sibling == window) { napi_throw_error(env, nullptr, "Expected another owned fixture window"); return nullptr; }
    [window orderWindow:NSWindowBelow relativeTo:sibling.windowNumber];
    napi_get_boolean(env, true, &result);
  } else if (!strcmp(command, "sample-layout") || !strcmp(command, "scroll-bottom") || !strcmp(command, "scroll-top-row")) {
    NSScrollView* scroll = control.enclosingScrollView;
    if (!control || !scroll) { napi_throw_error(env, nullptr, "Expected an owned scrolling tab row"); return nullptr; }
    if (!strcmp(command, "scroll-bottom")) {
      [scroll.contentView scrollToPoint:NSMakePoint(0, MAX(0, scroll.documentView.frame.size.height - scroll.contentView.bounds.size.height))];
      [scroll reflectScrolledClipView:scroll.contentView];
    }
    if (!strcmp(command, "scroll-top-row")) {
      [scroll.contentView scrollToPoint:NSMakePoint(0, control.frame.origin.y)];
      [scroll reflectScrolledClipView:scroll.contentView];
    }
    NSRect frame = [control convertRect:control.bounds toView:window.contentView];
    mach_timebase_info_data_t timebase; mach_timebase_info(&timebase);
    // ScreenCaptureKit display timestamps use the absolute host clock, which
    // differs from the continuous clock after sleep. Bracket a paired anchor.
    uint64_t start = mach_continuous_time();
    uint64_t absolute = mach_absolute_time();
    uint64_t end = mach_continuous_time();
    uint64_t nanos = (uint64_t)((long double)(start + (end - start) / 2) * timebase.numer / timebase.denom);
    uint64_t absoluteNanos = (uint64_t)((long double)absolute * timebase.numer / timebase.denom);
    uint64_t uncertainty = (uint64_t)((long double)(end - start) * timebase.numer / timebase.denom);
    NSDictionary* sample = @{ @"hostContinuousNs": [NSString stringWithFormat:@"%llu", nanos],
      @"hostAbsoluteNs": [NSString stringWithFormat:@"%llu", absoluteNanos],
      @"clockAnchorUncertaintyNs": [NSString stringWithFormat:@"%llu", uncertainty],
      @"x": @(frame.origin.x), @"y": @(frame.origin.y), @"width": @(frame.size.width), @"height": @(frame.size.height),
      @"scrollY": @(scroll.contentView.bounds.origin.y), @"documentHeight": @(scroll.documentView.frame.size.height),
      @"viewportY": @(scroll.frame.origin.y), @"viewportHeight": @(scroll.frame.size.height),
      @"scale": @(window.backingScaleFactor) };
    NSString* json = [[NSString alloc] initWithData:[NSJSONSerialization dataWithJSONObject:sample options:0 error:nil] encoding:NSUTF8StringEncoding];
    napi_create_string_utf8(env, json.UTF8String, NAPI_AUTO_LENGTH, &result);
  } else if (!strcmp(command, "geometry")) {
    NSView* sidebar = Find(window.contentView, @"radius.native-shell.sidebar");
    if (!sidebar) { napi_throw_error(env, nullptr, "No authoritative native sidebar"); return nullptr; }
    NSRect local = [sidebar convertRect:sidebar.bounds toView:nil];
    NSRect screen = [window convertRectToScreen:local];
    mach_timebase_info_data_t timebase;
    mach_timebase_info(&timebase);
    uint64_t nanos = (uint64_t)((long double)mach_continuous_time() * timebase.numer / timebase.denom);
    uint64_t absoluteNanos = (uint64_t)((long double)mach_absolute_time() * timebase.numer / timebase.denom);
    NSDictionary* geometry = @{ @"revision": @1, @"receivedWallUnixNs": [NSString stringWithFormat:@"%.0f", NSDate.date.timeIntervalSince1970 * 1e9],
      @"receivedMonotonicNs": [NSString stringWithFormat:@"%llu", nanos],
      @"receivedAbsoluteNs": [NSString stringWithFormat:@"%llu", absoluteNanos],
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
  } else if (!strcmp(command, "verify-hover") || !strcmp(command, "verify-popup-hover")) {
    if (![control isKindOfClass:NSButton.class] || control.isHiddenOrHasHiddenAncestor) {
      napi_throw_error(env, nullptr, "Expected a visible owned hover button"); return nullptr;
    }
    [control scrollRectToVisible:control.bounds];
    [window.contentView layoutSubtreeIfNeeded];
    [control updateTrackingAreas];
    NSPoint center = NSMakePoint(NSMidX(control.bounds), NSMidY(control.bounds));
    NSPoint location = [control convertPoint:center toView:nil];
    NSView* hit = [window.contentView hitTest:[window.contentView.superview convertPoint:location fromView:nil]];
    BOOL tracked = NO;
    for (NSTrackingArea* area in control.trackingAreas) {
      if (area.owner == control && (area.options & NSTrackingMouseEnteredAndExited)) {
        const bool visibleRect = area.options & NSTrackingInVisibleRect;
        if ((visibleRect && strcmp(command, "verify-popup-hover")) ||
            (!visibleRect && !NSContainsRect(control.bounds, area.rect))) {
          napi_throw_error(env, nullptr, "Hover tracking escaped the control bounds"); return nullptr;
        }
        tracked |= visibleRect || NSPointInRect(center, area.rect);
      }
    }
    if (!tracked || hit != control) {
      napi_throw_error(env, nullptr, "Hover must have both a visible tracking area and a window-level hit"); return nullptr;
    }
    auto paint = ^NSDictionary* {
      NSColor* background = control.layer.backgroundColor ? [NSColor colorWithCGColor:control.layer.backgroundColor] : nil;
      return @{ @"background": background.description ?: @"none",
        @"title": [(NSButton*)control attributedTitle].description ?: @"" };
    };
    // Process-local delivery deliberately avoids moving the user's pointer.
    // The checks above independently verify AppKit's real tracking geometry.
    auto event = ^NSEvent*(NSEventType type) {
      return [NSEvent enterExitEventWithType:type location:location modifierFlags:0 timestamp:0
        windowNumber:window.windowNumber context:nil eventNumber:0 trackingNumber:0 userData:nil];
    };
    [control mouseExited:event(NSEventTypeMouseExited)];
    NSDictionary* rest = paint();
    [control mouseEntered:event(NSEventTypeMouseEntered)];
    NSDictionary* hovered = paint();
    [control mouseExited:event(NSEventTypeMouseExited)];
    NSDictionary* detail = @{ @"tracked": @(tracked), @"hit": @(hit == control),
      @"enabled": @([(NSButton*)control isEnabled]), @"changed": @(![rest isEqual:hovered]),
      @"restored": @([rest isEqual:paint()]) };
    NSString* json = [[NSString alloc] initWithData:[NSJSONSerialization dataWithJSONObject:detail options:0 error:nil]
      encoding:NSUTF8StringEncoding];
    napi_create_string_utf8(env, json.UTF8String, NAPI_AUTO_LENGTH, &result);
  } else if (!strcmp(command, "hover") || !strcmp(command, "leave")) {
    if (!control) { napi_throw_error(env, nullptr, "Missing owned hover control"); return nullptr; }
    NSPoint location = [control convertPoint:NSMakePoint(NSMidX(control.bounds), NSMidY(control.bounds)) toView:nil];
    NSEvent* event = [NSEvent enterExitEventWithType:!strcmp(command, "hover") ? NSEventTypeMouseEntered : NSEventTypeMouseExited
      location:location modifierFlags:0 timestamp:0 windowNumber:window.windowNumber context:nil
      eventNumber:0 trackingNumber:0 userData:nil];
    if (!strcmp(command, "hover")) [control mouseEntered:event]; else [control mouseExited:event];
    napi_get_boolean(env, true, &result);
  } else if (!strcmp(command, "space-name")) {
    NSTextField* field = (NSTextField*)Find(window.contentView, @"radius.native-shell.space-name");
    if (![field isKindOfClass:NSTextField.class]) {
      napi_throw_error(env, nullptr, "No owned Space name field"); return nullptr;
    }
    field.stringValue = [NSString stringWithUTF8String:value];
    [field.delegate controlTextDidChange:[NSNotification notificationWithName:NSControlTextDidChangeNotification object:field]];
    napi_get_boolean(env, true, &result);
  } else if (!strcmp(command, "info-status")) {
    NSView* help = nil;
    for (NSWindow* candidate in NSApp.windows) {
      if (candidate.isVisible) {
        help = Find(candidate.contentView, @"radius.native-shell.space-profile-info-popover");
        if (help) break;
      }
    }
    NSMutableArray* text = [NSMutableArray array];
    for (NSView* child in help.subviews) {
      if ([child isKindOfClass:NSTextField.class]) [text addObject:[(NSTextField*)child stringValue]];
    }
    NSDictionary* detail = @{ @"open": @(help != nil), @"text": text };
    NSString* json = [[NSString alloc] initWithData:[NSJSONSerialization dataWithJSONObject:detail options:0 error:nil]
      encoding:NSUTF8StringEncoding];
    napi_create_string_utf8(env, json.UTF8String, NAPI_AUTO_LENGTH, &result);
  } else if (!strcmp(command, "info-escape")) {
    [NSApp sendEvent:[NSEvent keyEventWithType:NSEventTypeKeyDown location:NSZeroPoint modifierFlags:0
      timestamp:NSProcessInfo.processInfo.systemUptime windowNumber:window.windowNumber context:nil
      characters:@"\x1b" charactersIgnoringModifiers:@"\x1b" isARepeat:NO keyCode:53]];
    napi_get_boolean(env, true, &result);
  } else if (!strcmp(command, "info-outside")) {
    NSView* canvas = Find(window.contentView, @"radius.native-shell.space-creation-canvas");
    if (!canvas) { napi_throw_error(env, nullptr, "Missing owned draft canvas"); return nullptr; }
    NSPoint location = [canvas convertPoint:NSMakePoint(NSMidX(canvas.bounds), NSMidY(canvas.bounds)) toView:nil];
    for (NSNumber* type in @[@(NSEventTypeLeftMouseDown), @(NSEventTypeLeftMouseUp)]) {
      [NSApp sendEvent:[NSEvent mouseEventWithType:(NSEventType)type.unsignedIntegerValue location:location
        modifierFlags:0 timestamp:NSProcessInfo.processInfo.systemUptime windowNumber:window.windowNumber
        context:nil eventNumber:1 clickCount:1 pressure:0]];
    }
    napi_get_boolean(env, true, &result);
  } else if (!strcmp(command, "hit-test")) {
    if (!control) { napi_throw_error(env, nullptr, "Missing owned pointer target"); return nullptr; }
    NSPoint location = [control convertPoint:NSMakePoint(NSMidX(control.bounds), NSMidY(control.bounds)) toView:nil];
    NSView* hit = [window.contentView hitTest:[window.contentView.superview convertPoint:location fromView:nil]];
    NSView* selection = Find(window.contentView, @"radius.tab.selection-glide.document");
    NSRect selectionRect = [selection convertRect:selection.bounds toView:control];
    NSPoint center = NSMakePoint(NSMidX(control.bounds), NSMidY(control.bounds));
    BOOL tracked = NO;
    for (NSTrackingArea* area in control.trackingAreas) {
      if (area.owner == control && (area.options & NSTrackingMouseEnteredAndExited)) {
        tracked |= NSPointInRect(center, area.rect);
      }
    }
    NSMutableArray* siblings = [NSMutableArray array];
    for (NSView* view in window.contentView.subviews) {
      NSView* candidate = [view hitTest:[window.contentView convertPoint:location fromView:nil]];
      [siblings addObject:@{ @"class": NSStringFromClass(view.class), @"id": view.accessibilityIdentifier ?: @"",
        @"frame": NSStringFromRect(view.frame), @"z": @(view.layer.zPosition), @"hidden": @(view.hidden),
        @"hit": candidate ? NSStringFromClass(candidate.class) : @"nil" }];
    }
    NSDictionary* detail = @{ @"reached": @(hit == control), @"hit": hit ? NSStringFromClass(hit.class) : @"nil",
      @"point": NSStringFromPoint(location), @"siblings": siblings, @"tracked": @(tracked),
      @"selectionContainsCenter": @(selection != nil && NSPointInRect(center, selectionRect)) };
    NSString* json = [[NSString alloc] initWithData:[NSJSONSerialization dataWithJSONObject:detail options:0 error:nil]
      encoding:NSUTF8StringEncoding];
    napi_create_string_utf8(env, json.UTF8String, NAPI_AUTO_LENGTH, &result);
  } else if (!strcmp(command, "select-chooser-item")) {
    // Fixture setup only. Pointer-routing assertions still go through the
    // window hit test and native mouse tracking for the confirmation button.
    NSScrollView* scroll = (NSScrollView*)Find(window.contentView, @"radius.chooser-dialog.items");
    NSTableView* table = [scroll isKindOfClass:NSScrollView.class] ? (NSTableView*)scroll.documentView : nil;
    NSInteger row = [[NSString stringWithUTF8String:value] integerValue];
    if (![table isKindOfClass:NSTableView.class] || row < 0 || row >= table.numberOfRows) {
      napi_throw_error(env, nullptr, "Expected an owned chooser row"); return nullptr;
    }
    [table selectRowIndexes:[NSIndexSet indexSetWithIndex:row] byExtendingSelection:NO];
    napi_get_boolean(env, table.selectedRow == row, &result);
  } else if (!strcmp(command, "press-tab")) {
    if (!control || ![NSStringFromClass(control.class) hasSuffix:@"RadiusNativeTabRowView"] || control.isHiddenOrHasHiddenAncestor) {
      napi_throw_error(env, nullptr, "Expected a visible owned tab row"); return nullptr;
    }
    NSPoint location = [control convertPoint:NSMakePoint(NSMidX(control.bounds), NSMidY(control.bounds)) toView:nil];
    NSView* hit = [window.contentView hitTest:[window.contentView.superview convertPoint:location fromView:nil]];
    if (hit != control) { napi_throw_error(env, nullptr, "Tab row was not reached by window hit testing"); return nullptr; }
    for (NSNumber* type in @[@(NSEventTypeLeftMouseDown), @(NSEventTypeLeftMouseUp)]) {
      NSEvent* event = [NSEvent mouseEventWithType:(NSEventType)type.unsignedIntegerValue location:location modifierFlags:0
        timestamp:NSProcessInfo.processInfo.systemUptime windowNumber:window.windowNumber context:nil
        eventNumber:1 clickCount:1 pressure:0];
      if (type.unsignedIntegerValue == NSEventTypeLeftMouseDown) [hit mouseDown:event]; else [hit mouseUp:event];
    }
    napi_get_boolean(env, true, &result);
  } else if (!strcmp(command, "press")) {
    if (![control isKindOfClass:NSButton.class] || ![(NSButton*)control isEnabled] || control.isHiddenOrHasHiddenAncestor) {
      napi_throw_error(env, nullptr, "Expected an enabled owned button"); return nullptr;
    }
    [control scrollRectToVisible:control.bounds];
    [window.contentView layoutSubtreeIfNeeded];
    NSPoint location = [control convertPoint:NSMakePoint(NSMidX(control.bounds), NSMidY(control.bounds)) toView:nil];
    NSView* hit = [window.contentView hitTest:[window.contentView.superview convertPoint:location fromView:nil]];
    if (hit != control) { napi_throw_error(env, nullptr, "Button was not reached by window hit testing"); return nullptr; }
    NSEvent* up = [NSEvent mouseEventWithType:NSEventTypeLeftMouseUp location:location modifierFlags:0
      timestamp:NSProcessInfo.processInfo.systemUptime windowNumber:window.windowNumber context:nil
      eventNumber:1 clickCount:1 pressure:0];
    [NSApp postEvent:up atStart:YES];
    NSEvent* down = [NSEvent mouseEventWithType:NSEventTypeLeftMouseDown location:location modifierFlags:0
      timestamp:NSProcessInfo.processInfo.systemUptime windowNumber:window.windowNumber context:nil
      eventNumber:1 clickCount:1 pressure:1];
    [hit mouseDown:down];
    napi_get_boolean(env, true, &result);
  } else if (!strcmp(command, "pick-menu")) {
    NSDictionary* request = [NSJSONSerialization JSONObjectWithData:
      [[NSString stringWithUTF8String:value] dataUsingEncoding:NSUTF8StringEncoding] options:0 error:nil];
    NSPopUpButton* picker = (NSPopUpButton*)Find(window.contentView, request[@"identifier"]);
    NSInteger index = [request[@"index"] integerValue];
    if (![picker isKindOfClass:NSPopUpButton.class] || !picker.enabled || picker.isHiddenOrHasHiddenAncestor
      || index < 0 || index >= picker.numberOfItems) {
      napi_throw_error(env, nullptr, "Expected an enabled owned picker and valid menu index"); return nullptr;
    }
    [picker scrollRectToVisible:picker.bounds];
    [window.contentView layoutSubtreeIfNeeded];
    NSPoint location = [picker convertPoint:NSMakePoint(NSMidX(picker.bounds), NSMidY(picker.bounds)) toView:nil];
    NSView* receiver = [window.contentView hitTest:[window.contentView convertPoint:location fromView:nil]];
    if (receiver != picker) {
      napi_throw_error(env, nullptr, "Window hit testing did not reach the Space picker"); return nullptr;
    }
    NSMenu* menu = picker.menu;
    __block NSArray* openedItems = nil;
    __block NSTimer* selection = nil;
    id observer = [NSNotificationCenter.defaultCenter addObserverForName:NSMenuDidBeginTrackingNotification
      object:menu queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification* notification) {
        openedItems = [menu.itemArray valueForKey:@"title"];
        selection = [NSTimer timerWithTimeInterval:0.03 repeats:NO block:^(NSTimer* timer) {
          [menu performActionForItemAtIndex:index];
          [menu cancelTrackingWithoutAnimation];
        }];
        [NSRunLoop.mainRunLoop addTimer:selection forMode:NSEventTrackingRunLoopMode];
        [NSRunLoop.mainRunLoop addTimer:selection forMode:NSDefaultRunLoopMode];
      }];
    NSTimer* watchdog = [NSTimer timerWithTimeInterval:1 repeats:NO block:^(NSTimer* timer) {
      [menu cancelTrackingWithoutAnimation];
    }];
    [NSRunLoop.mainRunLoop addTimer:watchdog forMode:NSEventTrackingRunLoopMode];
    [NSRunLoop.mainRunLoop addTimer:watchdog forMode:NSDefaultRunLoopMode];
    // Real mouse tracking after a window-level hit test. No selectItem or
    // closed-picker sendAction, global event posting, or physical pointer.
    NSEvent* down = [NSEvent mouseEventWithType:NSEventTypeLeftMouseDown location:location modifierFlags:0
      timestamp:NSProcessInfo.processInfo.systemUptime windowNumber:window.windowNumber context:nil
      eventNumber:1 clickCount:1 pressure:1];
    [receiver mouseDown:down];
    [selection invalidate]; [watchdog invalidate];
    [NSNotificationCenter.defaultCenter removeObserver:observer];
    NSDictionary* detail = @{ @"opened": @(openedItems != nil), @"items": openedItems ?: @[],
      @"selectedIndex": @(picker.indexOfSelectedItem), @"title": picker.title,
      @"selectedId": picker.selectedItem.representedObject ?: NSNull.null };
    NSString* json = [[NSString alloc] initWithData:[NSJSONSerialization dataWithJSONObject:detail options:0 error:nil]
      encoding:NSUTF8StringEncoding];
    napi_create_string_utf8(env, json.UTF8String, NAPI_AUTO_LENGTH, &result);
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
        @"translationX": @(control.layer.transform.m41),
        @"x": @(rect.origin.x), @"y": @(rect.origin.y),
        @"interactive": @([control hitTest:NSMakePoint(1, 1)] != nil),
        @"width": @(rect.size.width), @"height": @(rect.size.height) } mutableCopy];
      if ([control isKindOfClass:NSButton.class]) {
        details[@"title"] = [(NSButton*)control title];
        details[@"enabled"] = @([(NSButton*)control isEnabled]);
      }
      if ([control isKindOfClass:NSTextField.class]) details[@"text"] = [(NSTextField*)control stringValue];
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
          [pages addObject:@{ @"x": @(page.frame.origin.x), @"visualX": @(page.frame.origin.x + page.layer.sublayerTransform.m41), @"width": @(page.frame.size.width),
            @"alpha": @(page.alphaValue), @"subviews": @(page.subviews.count) }];
        }
        details[@"trackX"] = @(track.frame.origin.x);
        details[@"trackVisualX"] = @(track.frame.origin.x + track.layer.sublayerTransform.m41);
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
