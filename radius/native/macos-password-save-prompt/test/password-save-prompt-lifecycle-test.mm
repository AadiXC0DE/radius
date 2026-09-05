// Exercises production observer/input logic with NSObject stand-ins. No
// NSApplication is started, no NSWindow is created and no panel is displayed.
#import "../src/password_save_prompt_lifecycle.h"

@interface TestWindow : NSObject
@property BOOL isVisible;
@property BOOL isMiniaturized;
@property BOOL isKeyWindow;
@end
@implementation TestWindow
@end

@interface TestApplication : NSObject
@property BOOL isActive;
@property BOOL isHidden;
@property NSWindow* keyWindow;
@end
@implementation TestApplication
@end

@interface TestEvent : NSObject
@property NSEventType type;
@property NSEventModifierFlags modifierFlags;
@property NSWindow* window;
@end
@implementation TestEvent
@end

static int failures = 0;
static void Expect(BOOL condition, const char* message) {
  fprintf(condition ? stdout : stderr, "%s: %s\n", condition ? "ok" : "FAIL", message);
  if (!condition) failures++;
}

int main() {
  @autoreleasepool {
    TestWindow* parent = [TestWindow new];
    parent.isVisible = YES;
    parent.isKeyWindow = YES;
    TestWindow* panel = [TestWindow new];
    panel.isVisible = YES;
    TestWindow* other = [TestWindow new];
    TestApplication* app = [TestApplication new];
    app.isActive = YES;
    app.keyWindow = (NSWindow*)parent;
    TestEvent* event = [TestEvent new];
    event.type = NSEventTypeKeyDown;
    event.window = (NSWindow*)parent;
    auto eligible = [&] {
      return BSPasswordPromptOwnerIsEligible((NSApplication*)app, (NSWindow*)parent);
    };
    auto accepts = [&] {
      return BSPasswordPromptAcceptsKeyEvent((NSApplication*)app, (NSWindow*)parent,
          (NSPanel*)panel, (NSEvent*)event);
    };
    Expect(eligible() && accepts(), "active key owner accepts its unmodified keys");
    event.window = (NSWindow*)panel;
    Expect(accepts(), "panel event is accepted while the parent remains key");
    event.window = (NSWindow*)other;
    Expect(!accepts(), "another window's Enter/Escape is untouched");
    event.window = nil;
    Expect(!accepts(), "unowned event is untouched");
    event.window = (NSWindow*)parent;
    for (NSNumber* modifier in @[@(NSEventModifierFlagCommand), @(NSEventModifierFlagControl),
          @(NSEventModifierFlagOption), @(NSEventModifierFlagShift)]) {
      event.modifierFlags = modifier.unsignedIntegerValue;
      Expect(!accepts(), "shortcut-modified Enter/Escape cannot decide a password request");
      event.modifierFlags |= NSEventModifierFlagCapsLock | NSEventModifierFlagFunction |
          NSEventModifierFlagNumericPad;
      Expect(!accepts(), "ordinary key flags do not override a shortcut modifier");
    }
    for (NSNumber* flags in @[@(NSEventModifierFlagCapsLock), @(NSEventModifierFlagFunction),
          @(NSEventModifierFlagNumericPad), @(NSEventModifierFlagCapsLock |
          NSEventModifierFlagFunction | NSEventModifierFlagNumericPad)]) {
      event.modifierFlags = flags.unsignedIntegerValue;
      Expect(accepts(), "CapsLock/Function/NumericPad preserve ordinary Enter/Escape eligibility");
    }
    event.modifierFlags = 0;
    panel.isVisible = NO;
    Expect(!accepts(), "hidden panel cannot consume keys");
    panel.isVisible = YES;
    app.isActive = NO;
    Expect(!eligible() && !accepts(), "inactive app cannot show or accept");
    app.isActive = YES;
    app.isHidden = YES;
    Expect(!eligible() && !accepts(), "hidden app cannot show or accept");
    app.isHidden = NO;
    parent.isVisible = NO;
    Expect(!eligible() && !accepts(), "hidden parent cannot show or accept");
    parent.isVisible = YES;
    parent.isMiniaturized = YES;
    Expect(!eligible() && !accepts(), "minimized parent cannot show or accept");
    parent.isMiniaturized = NO;
    parent.isKeyWindow = NO;
    Expect(!eligible() && !accepts(), "non-key parent cannot show or accept");
    parent.isKeyWindow = YES;
    app.keyWindow = (NSWindow*)other;
    Expect(!eligible() && !accepts(), "current app key window must be the owner");
    app.keyWindow = (NSWindow*)parent;

    NSNotificationCenter* center = [NSNotificationCenter new];
    NSArray* windowNames = @[NSWindowDidResignKeyNotification,
        NSWindowWillMiniaturizeNotification, NSWindowDidMiniaturizeNotification,
        NSWindowWillCloseNotification, NSWindowDidChangeOcclusionStateNotification];
    NSArray* appNames = @[NSApplicationWillResignActiveNotification,
        NSApplicationDidResignActiveNotification, NSApplicationWillHideNotification,
        NSApplicationDidHideNotification];
    for (NSNotificationName name in [windowNames arrayByAddingObjectsFromArray:appNames]) {
      __block int departures = 0;
      BSPasswordPromptOwnerObservation* observation = [[BSPasswordPromptOwnerObservation alloc]
          initWithParent:(NSWindow*)parent application:(NSApplication*)app center:center
          onDeparture:^{ departures++; }];
      id owner = [windowNames containsObject:name] ? (id)parent : (id)app;
      [center postNotificationName:name object:other];
      Expect(departures == 0, "unrelated owner notification is ignored");
      if ([name isEqualToString:NSWindowDidChangeOcclusionStateNotification]) {
        [center postNotificationName:name object:parent];
        Expect(departures == 0, "occlusion while still visible is not departure");
        parent.isVisible = NO;
      }
      [center postNotificationName:name object:owner];
      [center postNotificationName:name object:owner];
      [center postNotificationName:NSApplicationDidBecomeActiveNotification object:app];
      [center postNotificationName:NSWindowDidBecomeKeyNotification object:parent];
      Expect(departures == 1, "departure is terminal, once only, and never restored");
      [observation invalidate];
      parent.isVisible = YES;
    }
    __block int afterDisposal = 0;
    @autoreleasepool {
      BSPasswordPromptOwnerObservation* observation = [[BSPasswordPromptOwnerObservation alloc]
          initWithParent:(NSWindow*)parent application:(NSApplication*)app center:center
          onDeparture:^{ afterDisposal++; }];
      [observation invalidate];
      [center postNotificationName:NSWindowWillCloseNotification object:parent];
    }
    Expect(afterDisposal == 0, "disposed observers do not invoke callbacks");
  }
  return failures ? 1 : 0;
}
