#pragma once

#import <AppKit/AppKit.h>
#include <cmath>

struct RadiusPageDragPointerState {
  NSPoint location;
  NSUInteger buttons;
  NSEventModifierFlags modifiers;
};

// System pointer state is supplied at the N-API boundary. Keeping the gate and
// handoff together lets native tests substitute a never-shown NSWindow whose
// performWindowDragWithEvent implementation only records the original event.
inline bool RadiusBeginPageWindowDrag(NSView* sourceView,
                                     NSEvent* __strong& pendingDown,
                                     NSRect allowed,
                                     RadiusPageDragPointerState pointer) {
  NSWindow* window = sourceView.window;
  NSEvent* down = pendingDown;
  const NSEventModifierFlags modifiers = NSEventModifierFlagCommand | NSEventModifierFlagControl |
      NSEventModifierFlagOption | NSEventModifierFlagShift;
  if (!window || !down || down.window != window || down.type != NSEventTypeLeftMouseDown ||
      !window.visible || !window.movable || window.miniaturized || window.attachedSheet ||
      (window.styleMask & NSWindowStyleMaskFullScreen) || down.clickCount != 1 ||
      (down.modifierFlags & modifiers) || (pointer.modifiers & modifiers) || (pointer.buttons & 7) != 1 ||
      !std::isfinite(allowed.origin.x) || !std::isfinite(allowed.origin.y) ||
      !std::isfinite(allowed.size.width) || !std::isfinite(allowed.size.height) ||
      !std::isfinite(pointer.location.x) || !std::isfinite(pointer.location.y) ||
      allowed.size.width <= 0 || allowed.size.height <= 0) return false;
  NSPoint origin = [window convertPointToScreen:down.locationInWindow];
  if (!NSPointInRect(origin, allowed) ||
      std::hypot(pointer.location.x - origin.x, pointer.location.y - origin.y) < 6) return false;
  pendingDown = nil; // consume before AppKit's nested event loop
  [window performWindowDragWithEvent:down];
  return true;
}
