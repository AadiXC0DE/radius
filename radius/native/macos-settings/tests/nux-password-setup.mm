// Headless contract checks against the actual addon translation unit.
// Never creates NSApplication, a window, a provider, or a credential service.
#import "../src/macos_settings_bridge.mm"
#include <stdio.h>

static NSUInteger checked = 0;
static void Check(BOOL condition, const char* message) {
  if (!condition) {
    fprintf(stderr, "FAIL: %s\n", message);
    exit(1);
  }
  checked++;
}

int main(void) {
  @autoreleasepool {
    RadiusNuxWindowController* controller = [RadiusNuxWindowController new];
    Check(controller.panel == nil, "Constructing the controller must not open a window");
    Check([controller respondsToSelector:@selector(renderPasswordSetupScene)], "Password setup renderer is compiled into the host");
    Check([controller respondsToSelector:@selector(performPasswordSetupAction:)], "Semantic action target exists");
    Check([[controller passwordSetupText:@"abcdef" limit:3] isEqual:@"abc"], "Dynamic native strings are bounded");
    Check([[controller passwordSetupText:@42 limit:32] isEqual:@""], "Non-string metadata fails closed");
    Check([[controller passwordSetupText:nil limit:32] isEqual:@""], "Missing metadata is safe");
    Check([[controller passwordSetupText:@"fixture" limit:0] isEqual:@""], "Zero text bound is respected");
    [controller performPasswordSetupAction:nil];
    Check(controller.panel == nil, "An action outside password setup cannot open UI");
    Check(RadiusInteractionDuration == 0.08, "Password setup uses the shared 80ms token");
    controller.configuration = @{@"firstName" : @"Fixture",
      @"passwordSetup" : @{@"sessionId" : @"before-import", @"obsolete" : @YES}};
    NSDictionary* next = @{@"sessionId" : @"after-import",
      @"view" : @"choices",
      @"canContinue" : @NO};
    [controller mergeConfigurationWithData:@{@"passwordSetup" : next}];
    Check([controller.configuration[@"passwordSetup"] isEqual:next], "After-import update replaces the complete password snapshot and session");
    Check([controller.configuration[@"firstName"] isEqual:@"Fixture"], "Password updates preserve unrelated configuration");
    [controller mergeConfigurationWithData:@{@"phase" : @"subscription"}];
    Check([controller.configuration[@"passwordSetup"] isEqual:next], "Unrelated updates retain the password session for Back");
    for (id invalid in @[ [NSNull null], @[], @"invalid", @42 ]) {
      [controller mergeConfigurationWithData:@{@"passwordSetup" : invalid}];
      Check([controller.configuration[@"passwordSetup"] isEqual:next], "Invalid snapshot types cannot corrupt password configuration");
    }
    NSDictionary* back = @{@"sessionId" : @"after-import",
      @"view" : @"import-summary",
      @"canContinue" : @NO};
    [controller mergeConfigurationWithData:@{@"passwordSetup" : back}];
    Check([controller.configuration[@"passwordSetup"] isEqual:back], "Same-session Back updates reach the native snapshot");
    Check(controller.panel == nil, "Snapshot regression checks never create a window");
    fprintf(stdout, "NUX native contract checks passed: %lu\n", (unsigned long)checked);
  }
  return 0;
}
