#import <AppKit/AppKit.h>
#import <QuartzCore/QuartzCore.h>
#import <objc/runtime.h>
#include <node_api.h>
#include <cstring>

// Test-only introspection and process-local input in an owned Electron window.
NSView* FindCursor(NSView* root) {
  if ([NSStringFromClass(root.class) isEqualToString:@"BSBrowserHarnessCursorView"]) return root;
  for (NSView* child in root.subviews) { NSView* found = FindCursor(child); if (found) return found; }
  return nil;
}

NSArray* Hierarchy(NSView* root, int depth = 0) {
  NSMutableArray* result = [NSMutableArray arrayWithObject:@{@"class": NSStringFromClass(root.class),
    @"frame": NSStringFromRect(root.frame), @"hidden": @(root.hidden), @"alpha": @(root.alphaValue),
    @"depth": @(depth), @"z": @(root.layer.zPosition)}];
  if (depth < 8) for (NSView* child in root.subviews) [result addObjectsFromArray:Hierarchy(child, depth + 1)];
  return result;
}

// Observe actual label drawing in the owned test process. Neither the layout
// formula nor the cursor implementation is replaced by this instrumentation.
static NSMutableArray* CursorDrawTrace;
static NSView* DrawingCursor;
static void StartDrawTrace(NSView* cursor) {
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    Method draw = class_getInstanceMethod(cursor.class, @selector(drawRect:));
    auto originalDraw = (void (*)(id, SEL, NSRect))method_getImplementation(draw);
    method_setImplementation(draw, imp_implementationWithBlock(^(NSView* view, NSRect rect) {
      DrawingCursor = view;
      originalDraw(view, @selector(drawRect:), rect);
      DrawingCursor = nil;
    }));
    SEL roundedSelector = @selector(bezierPathWithRoundedRect:xRadius:yRadius:);
    Method rounded = class_getClassMethod(NSBezierPath.class, roundedSelector);
    auto originalRounded = (id (*)(id, SEL, NSRect, CGFloat, CGFloat))method_getImplementation(rounded);
    method_setImplementation(rounded, imp_implementationWithBlock(^id(id cls, NSRect rect, CGFloat x, CGFloat y) {
      if (CursorDrawTrace && DrawingCursor && x == 6 && y == 6 && CursorDrawTrace.count < 10000) {
        double now = CACurrentMediaTime();
        double elapsed = (now - [[DrawingCursor valueForKey:@"startedAt"] doubleValue]) * 1000;
        SEL sample = NSSelectorFromString(@"sampleAt:");
        auto sampleAt = (id (*)(id, SEL, double))[DrawingCursor methodForSelector:sample];
        NSDictionary* point = sampleAt(DrawingCursor, sample, elapsed);
        [CursorDrawTrace addObject:@{@"time": @(now * 1000), @"elapsed": @(elapsed),
          @"x": point[@"x"], @"y": point[@"y"],
          @"tagX": @(rect.origin.x), @"tagY": @(rect.origin.y), @"tagWidth": @(rect.size.width),
          @"label": [DrawingCursor valueForKey:@"label"],
          @"duration": [[[DrawingCursor valueForKey:@"points"] lastObject] objectForKey:@"t"] ?: @0,
          @"motionId": [DrawingCursor valueForKey:@"motionId"] ?: @0,
          @"pressed": [DrawingCursor valueForKey:@"pressed"]}];
      }
      return originalRounded(cls, roundedSelector, rect, x, y);
    }));
  });
  CursorDrawTrace = [NSMutableArray array];
}

static napi_value Probe(napi_env env, napi_callback_info info) {
  napi_value args[2], result; size_t argc = 2;
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  void* bytes = nullptr; size_t length = 0;
  napi_get_buffer_info(env, args[0], &bytes, &length);
  if (length != sizeof(void*)) return nullptr;
  void* pointer = nullptr; memcpy(&pointer, bytes, sizeof(pointer));
  id native = (__bridge id)pointer;
  NSWindow* window = [native isKindOfClass:NSWindow.class] ? native : [native window];
  char command[40] = {}; napi_get_value_string_utf8(env, args[1], command, sizeof(command), &length);
  NSView* cursor = FindCursor(window.contentView);
  if (!strcmp(command, "trace-start") && cursor) StartDrawTrace(cursor);
  if (!strcmp(command, "trace-read")) {
    NSData* data = [NSJSONSerialization dataWithJSONObject:CursorDrawTrace ?: @[] options:0 error:nil];
    NSString* json = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
    napi_create_string_utf8(env, json.UTF8String, NAPI_AUTO_LENGTH, &result); return result;
  }
  if (!strcmp(command, "reduce-motion")) {
    Method method = class_getInstanceMethod(NSWorkspace.class, @selector(accessibilityDisplayShouldReduceMotion));
    method_setImplementation(method, imp_implementationWithBlock(^BOOL(id self) { return YES; }));
  }
  if (!strcmp(command, "click") && cursor) {
    NSArray* points = [cursor valueForKey:@"points"];
    NSDictionary* q = points.lastObject;
    NSPoint p = NSMakePoint([q[@"x"] doubleValue] + 10, [q[@"y"] doubleValue] + 10);
    NSPoint local = [cursor convertPoint:p toView:nil];
    NSView* hit = [window.contentView hitTest:[window.contentView.superview convertPoint:local fromView:nil]];
    for (NSNumber* type in @[@(NSEventTypeLeftMouseDown), @(NSEventTypeLeftMouseUp)]) {
      NSEvent* event = [NSEvent mouseEventWithType:(NSEventType)type.unsignedIntegerValue location:local modifierFlags:0
        timestamp:NSProcessInfo.processInfo.systemUptime windowNumber:window.windowNumber context:nil eventNumber:1 clickCount:1 pressure:1];
      if (type.unsignedIntegerValue == NSEventTypeLeftMouseDown) [hit mouseDown:event]; else [hit mouseUp:event];
    }
  }
  NSColor* color = cursor ? [[cursor valueForKey:@"accent"] colorUsingColorSpace:NSColorSpace.sRGBColorSpace] : nil;
  NSString* hex = color ? [NSString stringWithFormat:@"#%02X%02X%02X", (int)round(color.redComponent * 255),
    (int)round(color.greenComponent * 255), (int)round(color.blueComponent * 255)] : @"";
  NSColor* textColor = cursor ? [[cursor valueForKey:@"textColor"] colorUsingColorSpace:NSColorSpace.sRGBColorSpace] : nil;
  NSString* textHex = textColor ? [NSString stringWithFormat:@"#%02X%02X%02X", (int)round(textColor.redComponent * 255),
    (int)round(textColor.greenComponent * 255), (int)round(textColor.blueComponent * 255)] : @"";
  NSFont* font = cursor ? [cursor valueForKey:@"labelFont"] : nil;
  NSDictionary* state = @{@"windowID": @(window.windowNumber), @"cursorPresent": @(cursor != nil),
    @"hierarchy": Hierarchy(window.contentView),
    @"clickThrough": @(!cursor || [cursor hitTest:NSMakePoint(10, 10)] == nil), @"accent": hex,
    @"textColor": textHex, @"fontSize": @(font.pointSize),
    @"regularSystemFont": @([font isEqual:[NSFont systemFontOfSize:11 weight:NSFontWeightRegular]]),
    @"label": cursor ? [cursor valueForKey:@"label"] : @"",
    @"points": cursor ? [cursor valueForKey:@"points"] : @[],
    @"motionStartedAt": cursor ? [cursor valueForKey:@"startedAt"] : @0,
    @"motionId": cursor ? ([cursor valueForKey:@"motionId"] ?: @0) : @0,
    @"reducedMotion": cursor ? [cursor valueForKey:@"reducedMotion"] : @NO,
    @"pressed": cursor ? [cursor valueForKey:@"pressed"] : @NO,
    // A pending paint or label resize timer does not mean the pointer is moving.
    @"animating": @(cursor && (CACurrentMediaTime() - [[cursor valueForKey:@"startedAt"] doubleValue]) * 1000 <
      [[[[cursor valueForKey:@"points"] lastObject] objectForKey:@"t"] doubleValue]),
    @"displayTimerActive": @(cursor && [cursor valueForKey:@"timer"] != nil),
    @"foregroundPID": @(NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier)};
  NSData* data = [NSJSONSerialization dataWithJSONObject:state options:0 error:nil];
  NSString* json = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
  napi_create_string_utf8(env, json.UTF8String, NAPI_AUTO_LENGTH, &result); return result;
}
static napi_value Init(napi_env env, napi_value exports) {
  napi_value fn; napi_create_function(env, "probe", NAPI_AUTO_LENGTH, Probe, nullptr, &fn);
  napi_set_named_property(env, exports, "probe", fn); return exports;
}
NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
