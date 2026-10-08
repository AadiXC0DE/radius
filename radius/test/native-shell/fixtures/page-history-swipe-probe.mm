#import <AppKit/AppKit.h>
#import <objc/runtime.h>
#include <node_api.h>
#include <cstring>

// Process-local input for an owned fixture; never posts global input, changes
// preferences, activates a window, or moves the physical pointer.
static __weak NSWindow* ownedWindow;
static Class keyClass;
static IMP originalKey;
static IMP originalSwipeSetting;

@interface NSObject (HistorySwipeProbe)
- (BOOL)shouldAllowHistorySwiping;
@end

@interface HistoryProbeTouch : NSTouch
@property NSPoint point;
@end
@implementation HistoryProbeTouch
- (NSPoint)normalizedPosition { return _point; }
@end

@interface HistoryProbeEvent : NSEvent
@property(strong) NSEvent* base;
@property(weak) NSWindow* owner;
@property NSPoint point;
@property NSEventPhase samplePhase;
@property NSEventPhase sampleMomentum;
@property NSPoint finger;
@property BOOL touchEvent;
@property BOOL inverted;
@end
@implementation HistoryProbeEvent
- (NSEventType)type { return _touchEvent ? NSEventTypeGesture : NSEventTypeScrollWheel; }
- (NSWindow*)window { return _owner; }
- (NSInteger)windowNumber { return _owner.windowNumber; }
- (NSPoint)locationInWindow { return _point; }
- (NSEventPhase)phase { return _samplePhase; }
- (NSEventPhase)momentumPhase { return _sampleMomentum; }
- (NSEventModifierFlags)modifierFlags { return 0; }
- (NSTimeInterval)timestamp { return NSProcessInfo.processInfo.systemUptime; }
- (BOOL)hasPreciseScrollingDeltas { return YES; }
- (BOOL)isDirectionInvertedFromDevice { return _inverted; }
- (CGFloat)scrollingDeltaX { return _base.scrollingDeltaX; }
- (CGFloat)scrollingDeltaY { return _base.scrollingDeltaY; }
- (CGFloat)deltaX { return _base.deltaX; }
- (CGFloat)deltaY { return _base.deltaY; }
- (CGEventRef)CGEvent { return _base.CGEvent; }
- (NSSet<NSTouch*>*)touchesMatchingPhase:(NSTouchPhase)phase inView:(NSView*)view {
  HistoryProbeTouch* a = [HistoryProbeTouch new]; a.point = _finger;
  HistoryProbeTouch* b = [HistoryProbeTouch new]; b.point = NSMakePoint(_finger.x + 0.02, _finger.y);
  return [NSSet setWithObjects:a, b, nil];
}
@end

static NSView* Page(NSView* view) {
  if (view.isHiddenOrHasHiddenAncestor) return nil;
  if ([NSStringFromClass(view.class) isEqualToString:@"RenderWidgetHostViewCocoa"]) {
    id delegate = [view valueForKey:@"responderDelegate"];
    if ([delegate respondsToSelector:@selector(shouldAllowHistorySwiping)] &&
        [delegate shouldAllowHistorySwiping]) return view;
  }
  for (NSView* child in view.subviews) if (NSView* found = Page(child)) return found;
  return nil;
}

static napi_value Probe(napi_env env, napi_callback_info info) {
  size_t argc = 3; napi_value args[3], result;
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  void* data = nullptr; size_t size = 0;
  if (!getenv("RADIUS_HISTORY_TEST_DIR") || argc != 3 ||
      napi_get_buffer_info(env, args[0], &data, &size) != napi_ok || size != sizeof(void*)) {
    napi_throw_error(env, nullptr, "Only owned history fixture window handles are allowed"); return nullptr;
  }
  void* pointer = nullptr; std::memcpy(&pointer, data, size);
  NSWindow* window = [(__bridge NSView*)pointer window];
  if (!window) { napi_throw_error(env, nullptr, "No owned window"); return nullptr; }
  char command[32] = {}, raw[4096] = {};
  napi_get_value_string_utf8(env, args[1], command, sizeof(command), nullptr);
  napi_get_value_string_utf8(env, args[2], raw, sizeof(raw), nullptr);
  if (!strcmp(command, "prepare")) {
    // Give only the owned window input eligibility without making it key in
    // WindowServer. Model an enabled system gesture without writing defaults.
    // Preserve AppKit's KVO-generated class; replacing the object's isa breaks
    // NSWindow observer teardown even if the gesture checks themselves pass.
    ownedWindow = window;
    keyClass = object_getClass(window);
    Method keyMethod = class_getInstanceMethod(keyClass, @selector(isKeyWindow));
    originalKey = method_getImplementation(keyMethod);
    class_replaceMethod(keyClass, @selector(isKeyWindow), imp_implementationWithBlock(^BOOL(id self) {
      return self == ownedWindow ? YES : ((BOOL (*)(id, SEL))originalKey)(self, @selector(isKeyWindow));
    }), method_getTypeEncoding(keyMethod));
    const BOOL systemEnabled = NSEvent.swipeTrackingFromScrollEventsEnabled;
    Method method = class_getClassMethod(NSEvent.class, @selector(isSwipeTrackingFromScrollEventsEnabled));
    originalSwipeSetting = method_getImplementation(method);
    method_setImplementation(method, imp_implementationWithBlock(^BOOL(id self) { return YES; }));
    napi_get_boolean(env, systemEnabled, &result); return result;
  }
  if (!strcmp(command, "cleanup")) {
    if (originalKey) class_replaceMethod(keyClass, @selector(isKeyWindow), originalKey, "B@:");
    if (originalSwipeSetting) method_setImplementation(
      class_getClassMethod(NSEvent.class, @selector(isSwipeTrackingFromScrollEventsEnabled)), originalSwipeSetting);
    ownedWindow = nil;
    napi_get_boolean(env, true, &result); return result;
  }
  if (!strcmp(command, "foreground")) {
    napi_create_int32(env, NSWorkspace.sharedWorkspace.frontmostApplication.processIdentifier, &result); return result;
  }
  NSView* page = Page(window.contentView);
  if (!page) { napi_throw_error(env, nullptr, "No visible browser page with a history-swipe delegate"); return nullptr; }
  if (!strcmp(command, "inspect")) {
    NSUInteger overlays = 0;
    for (NSView* child in page.subviews) if ([NSStringFromClass(child.class) isEqualToString:@"HistoryOverlayView"]) overlays++;
    NSDictionary* value = @{ @"class": NSStringFromClass(page.class), @"clipped": @(page.clipsToBounds), @"overlays": @(overlays) };
    NSString* json = [[NSString alloc] initWithData:[NSJSONSerialization dataWithJSONObject:value options:0 error:nil] encoding:NSUTF8StringEncoding];
    napi_create_string_utf8(env, json.UTF8String, NAPI_AUTO_LENGTH, &result); return result;
  }
  NSDictionary* input = [NSJSONSerialization JSONObjectWithData:[[NSString stringWithUTF8String:raw] dataUsingEncoding:NSUTF8StringEncoding] options:0 error:nil];
  if (!input) { napi_throw_error(env, nullptr, "Expected gesture input JSON"); return nullptr; }
  CGEventRef cg = CGEventCreateScrollWheelEvent(nullptr, kCGScrollEventUnitPixel, 2,
    [input[@"dy"] intValue], [input[@"dx"] intValue]);
  CGEventSetIntegerValueField(cg, kCGScrollWheelEventScrollPhase, [input[@"cgPhase"] longLongValue]);
  CGEventSetIntegerValueField(cg, kCGScrollWheelEventMomentumPhase, [input[@"cgMomentum"] longLongValue]);
  HistoryProbeEvent* event = [HistoryProbeEvent new];
  event.base = [NSEvent eventWithCGEvent:cg]; CFRelease(cg);
  event.owner = window;
  event.point = [page convertPoint:NSMakePoint(NSMidX(page.bounds), NSMidY(page.bounds)) toView:nil];
  event.samplePhase = [input[@"phase"] unsignedLongValue];
  event.sampleMomentum = [input[@"momentum"] unsignedLongValue];
  event.finger = NSMakePoint([input[@"x"] doubleValue], [input[@"y"] doubleValue]);
  event.inverted = input[@"inverted"] ? [input[@"inverted"] boolValue] : YES;
  event.touchEvent = strncmp(command, "touch-", 6) == 0;
  if (!strcmp(command, "touch-began")) [page touchesBeganWithEvent:event];
  else if (!strcmp(command, "touch-moved")) [page touchesMovedWithEvent:event];
  else if (!strcmp(command, "touch-ended")) [page touchesEndedWithEvent:event];
  else if (!strcmp(command, "touch-cancelled")) [page touchesCancelledWithEvent:event];
  else if (!strcmp(command, "wheel")) [page scrollWheel:event];
  else { napi_throw_error(env, nullptr, "Unknown gesture command"); return nullptr; }
  napi_get_boolean(env, true, &result); return result;
}

static napi_value Init(napi_env env, napi_value exports) {
  napi_value function;
  napi_create_function(env, "probe", NAPI_AUTO_LENGTH, Probe, nullptr, &function);
  napi_set_named_property(env, exports, "probe", function); return exports;
}
NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
