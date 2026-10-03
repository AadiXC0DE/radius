#import <AppKit/AppKit.h>
#include <cassert>
#include <iostream>
#include "../../native/macos-window-drag/src/page_window_drag.h"

@interface PageDragTestWindow : NSWindow
@property BOOL reportsVisible;
@property BOOL reportsMiniaturized;
@property BOOL reportsFullscreen;
@property NSWindow* testSheet;
@property NSEvent* handedOffEvent;
- (BOOL)actuallyVisible;
@end
@implementation PageDragTestWindow
- (BOOL)isVisible { return self.reportsVisible; }
- (BOOL)isMiniaturized { return self.reportsMiniaturized; }
- (NSWindowStyleMask)styleMask { return self.reportsFullscreen ? NSWindowStyleMaskFullScreen : [super styleMask]; }
- (NSWindow*)attachedSheet { return self.testSheet; }
- (BOOL)actuallyVisible { return [super isVisible]; }
- (void)performWindowDragWithEvent:(NSEvent*)event { self.handedOffEvent = event; }
@end

int main() {
  @autoreleasepool {
    [NSApplication sharedApplication];
    PageDragTestWindow* window = [[PageDragTestWindow alloc]
        initWithContentRect:NSMakeRect(0, 0, 900, 700)
        styleMask:NSWindowStyleMaskBorderless backing:NSBackingStoreBuffered defer:NO];
    window.releasedWhenClosed = NO;
    window.reportsVisible = YES;
    auto down = [&](NSPoint at, NSEventType type = NSEventTypeLeftMouseDown,
                    NSEventModifierFlags flags = 0, NSInteger clicks = 1, NSInteger number = -1) {
      return [NSEvent mouseEventWithType:type location:at modifierFlags:flags timestamp:1
        windowNumber:number == -1 ? window.windowNumber : number context:nil eventNumber:1 clickCount:clicks pressure:1];
    };
    NSEvent* original = down(NSMakePoint(400, 688));
    const NSPoint origin = [window convertPointToScreen:original.locationInWindow];
    const NSRect allowed = NSMakeRect(origin.x - 100, origin.y - 16, 600, 32);
    const RadiusPageDragPointerState pointer = { NSMakePoint(origin.x + 12, origin.y), 1, 0 };
    NSEvent* pending = original;
    assert(RadiusBeginPageWindowDrag(window.contentView, pending, allowed, pointer));
    assert(window.handedOffEvent == original && pending == nil);
    window.handedOffEvent = nil;
    int rejected = 0;
    auto reject = [&](NSEvent* event, NSRect rect, RadiusPageDragPointerState input) {
      pending = event;
      assert(!RadiusBeginPageWindowDrag(window.contentView, pending, rect, input));
      assert(window.handedOffEvent == nil && pending == event);
      ++rejected;
    };
    reject(nil, allowed, pointer);
    reject(original, allowed, {pointer.location, 0, 0});
    reject(original, allowed, {pointer.location, 3, 0});
    reject(original, allowed, {origin, 1, 0});
    reject(original, allowed, {NSMakePoint(NAN, 0), 1, 0});
    reject(original, NSZeroRect, pointer);
    reject(original, NSMakeRect(NAN, 0, 100, 32), pointer);
    reject(original, NSOffsetRect(allowed, 1000, 0), pointer);
    reject(down(NSMakePoint(400, 600)), allowed, pointer);
    reject(down(NSMakePoint(400, 688), NSEventTypeLeftMouseUp), allowed, pointer);
    reject(down(NSMakePoint(400, 688), NSEventTypeRightMouseDown), allowed, pointer);
    reject(down(NSMakePoint(400, 688), NSEventTypeLeftMouseDown, 0, 2), allowed, pointer);
    reject(down(NSMakePoint(400, 688), NSEventTypeLeftMouseDown, 0, 1, 0), allowed, pointer);
    for (const auto flags : { NSEventModifierFlagControl, NSEventModifierFlagShift,
                             NSEventModifierFlagOption, NSEventModifierFlagCommand }) {
      reject(down(NSMakePoint(400, 688), NSEventTypeLeftMouseDown, flags), allowed, pointer);
      reject(original, allowed, {pointer.location, 1, flags});
    }
    window.reportsVisible = NO; reject(original, allowed, pointer); window.reportsVisible = YES;
    window.movable = NO; reject(original, allowed, pointer); window.movable = YES;
    window.reportsMiniaturized = YES; reject(original, allowed, pointer); window.reportsMiniaturized = NO;
    window.reportsFullscreen = YES; reject(original, allowed, pointer); window.reportsFullscreen = NO;
    window.testSheet = window; reject(original, allowed, pointer); window.testSheet = nil;
    pending = original;
    assert(!RadiusBeginPageWindowDrag([[NSView alloc] initWithFrame:NSZeroRect], pending, allowed, pointer));
    assert(!window.actuallyVisible);
    window.reportsVisible = NO;
    [window close];
    std::cout << "Original AppKit handoff + " << rejected + 1 << " rejection cases passed; no visible window or real pointer input\n";
  }
}
