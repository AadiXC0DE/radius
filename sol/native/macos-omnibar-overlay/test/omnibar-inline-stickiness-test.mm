// Deterministic test for the exact native inline-autocomplete stickiness
// decision used by omnibar_overlay_bridge.mm.

#import <Foundation/Foundation.h>

#import "../src/omnibar_inline_stickiness.h"

static int failures = 0;

static void Expect(BOOL condition, const char* message) {
  if (condition) {
    fprintf(stdout, "ok: %s\n", message);
  } else {
    fprintf(stderr, "FAIL: %s\n", message);
    failures++;
  }
}

int main() {
  @autoreleasepool {
    Expect(BSShouldPreserveInlineAutocompletion(NO, YES, @"re",
             @"release-kit.dev"),
      "no-op default batch preserves an active completion");
    Expect(!BSShouldPreserveInlineAutocompletion(YES, YES, @"re",
             @"release-kit.dev"),
      "real default change re-derives completion");
    Expect(!BSShouldPreserveInlineAutocompletion(NO, NO, @"re",
             @"release-kit.dev"),
      "inactive completion is not preserved");
    Expect(!BSShouldPreserveInlineAutocompletion(NO, YES, @"", @""),
      "empty typed input is not preserved");
    Expect(!BSShouldPreserveInlineAutocompletion(NO, YES, @"xy",
             @"release-kit.dev"),
      "non-prefix typed input rejects stale completion");
    Expect(!BSShouldPreserveInlineAutocompletion(NO, YES, @"release-kit.dev",
             @"release-kit.dev"),
      "equal values contain no completion tail");
    Expect(!BSShouldPreserveInlineAutocompletion(NO, YES, nil, @"release"),
      "nil typed input is safe");
    Expect(!BSShouldPreserveInlineAutocompletion(NO, YES, @"re", nil),
      "nil inline display is safe");
    Expect(BSOmnibarScopeStateMatches(@"", @"", @"", @"", @"", @""),
      "repeated empty scope metadata is unchanged");
    Expect(BSOmnibarScopeStateMatches(@"@history", @"History", @"Search history",
             @"@history", @"History", @"Search history"),
      "repeated active scope metadata is unchanged");
    Expect(!BSOmnibarScopeStateMatches(@"", @"", @"", @"@history", @"History",
             @"Search history"),
      "entering a scope requires input relayout");
    Expect(!BSOmnibarScopeStateMatches(@"@history", @"History", @"Search history",
             @"@history", @"History", @"Updated placeholder"),
      "scope metadata changes require input relayout");
  }
  if (failures == 0)
    fprintf(stdout, "omnibar-inline-stickiness: ALL PASSED\n");
  return failures == 0 ? 0 : 1;
}
