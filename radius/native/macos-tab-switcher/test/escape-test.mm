#import "../src/tab_switcher_bridge.mm"

int main() {
  @autoreleasepool {
    BSTabSwitcherSession* session = [BSTabSwitcherSession new];
    SwitcherSessions()[@"escape-test"] = session;
    NSEvent* escape = [NSEvent keyEventWithType:NSEventTypeKeyDown
                                       location:NSZeroPoint
                                  modifierFlags:NSEventModifierFlagControl
                                      timestamp:0
                                   windowNumber:0
                                        context:nil
                                     characters:@"\x1b"
                    charactersIgnoringModifiers:@"\x1b"
                                      isARepeat:NO
                                        keyCode:53];
    NSEvent* tab = [NSEvent keyEventWithType:NSEventTypeKeyDown
                                    location:NSZeroPoint
                               modifierFlags:NSEventModifierFlagControl
                                   timestamp:0
                                windowNumber:0
                                     context:nil
                                  characters:@"\t"
                 charactersIgnoringModifiers:@"\t"
                                   isARepeat:NO
                                     keyCode:48];
    NSCAssert(!MarkEscapeForSession(@"missing", escape), @"Unknown session must not swallow keys");
    NSCAssert(!MarkEscapeForSession(@"escape-test", tab), @"Tab must retain its existing behavior");
    NSCAssert(!ConsumeCancellation(@"escape-test"), @"No cancellation before Escape");
    NSCAssert(MarkEscapeForSession(@"escape-test", escape), @"Native Escape must be consumed");
    NSCAssert(ConsumeCancellation(@"escape-test"), @"Poll must observe Escape");
    NSCAssert(!ConsumeCancellation(@"escape-test"), @"Cancellation is one-shot");
    NSCAssert(!ConsumeControlModifierRelease(@"escape-test"), @"Escape is not Control release/commit");
    NSCAssert(EndSwitcherSession(@"escape-test"), @"Session cleanup");
    NSCAssert(!MarkEscapeForSession(@"escape-test", escape), @"Ended session must not swallow keys");
    puts("tab-switcher native Escape: 9 checks passed; no windows or global input");
  }
}
