#import "content/app_shim_remote_cocoa/otp_autofill_geometry_mac.h"
#include <cassert>
#include <limits>

int main() {
  using content::CorrectInsetOtpAutoFillRect;
  const NSRect caret = NSMakeRect(379, 493, 1, 18);
  const NSPoint inset = NSMakePoint(326, 6);
  const NSRect bad = NSOffsetRect(caret, -652, -12);
  assert(NSEqualRects(CorrectInsetOtpAutoFillRect(bad, caret, inset), caret));
  // Already-fixed OS conversion and unrelated caller rectangles are unchanged.
  assert(NSEqualRects(CorrectInsetOtpAutoFillRect(caret, caret, inset), caret));
  NSRect view_local = NSOffsetRect(caret, -326, -6);
  assert(NSEqualRects(CorrectInsetOtpAutoFillRect(view_local, caret, inset), view_local));
  NSRect unrelated = NSMakeRect(20, 30, 280, 48);
  assert(NSEqualRects(CorrectInsetOtpAutoFillRect(unrelated, caret, inset), unrelated));
  assert(NSEqualRects(CorrectInsetOtpAutoFillRect(caret, caret, NSZeroPoint), caret));
  // Window movement and a different display do not alter window-space math.
  const NSPoint nested = NSMakePoint(451, 137);
  assert(NSEqualRects(CorrectInsetOtpAutoFillRect(NSOffsetRect(caret, -902, -274), caret, nested), caret));
  const NSRect zero = NSMakeRect(379, 493, 0, 0);
  const NSRect zero_bad = NSOffsetRect(zero, -652, -12);
  assert(NSEqualRects(CorrectInsetOtpAutoFillRect(zero_bad, zero, inset), zero_bad));
  NSRect nonfinite = caret;
  nonfinite.origin.x = std::numeric_limits<double>::infinity();
  assert(NSEqualRects(CorrectInsetOtpAutoFillRect(bad, nonfinite, inset), bad));
  puts("8 production AutoFill geometry checks passed");
}
