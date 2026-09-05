// Runs the production AppKit card and event monitor without an Electron profile.
// The N-API callback shim captures synthetic test results only.
#define NODE_GYP_MODULE_NAME browser_dialog_test
#include "../../native/macos-worktree-delete-dialog/src/worktree_delete_dialog_bridge.mm"
#include <cassert>
#include <iostream>

static std::string lastResult;
extern "C" napi_status napi_acquire_threadsafe_function(napi_threadsafe_function) { return napi_ok; }
extern "C" napi_status napi_release_threadsafe_function(napi_threadsafe_function, napi_threadsafe_function_release_mode) { return napi_ok; }
extern "C" napi_status napi_call_threadsafe_function(napi_threadsafe_function, void* data, napi_threadsafe_function_call_mode) {
  if (data) {
    auto* value = static_cast<std::string*>(data);
    lastResult = *value;
    delete value;
  }
  return napi_ok;
}

static void Check(BOOL condition, const char* message) {
  if (!condition) {
    std::cerr << "FAIL: " << message << std::endl;
    exit(1);
  }
}

static NSDictionary* Result() { return ParseJsonPayload([NSString stringWithUTF8String:lastResult.c_str()]); }

static void Key(NSWindow* window, unsigned short code, NSString* chars, NSEventModifierFlags flags = 0) {
  NSEvent* event = [NSEvent keyEventWithType:NSEventTypeKeyDown location:NSZeroPoint modifierFlags:flags timestamp:0 windowNumber:window.windowNumber context:nil characters:chars charactersIgnoringModifiers:chars isARepeat:NO keyCode:code];
  [NSApp sendEvent:event];
}

static void Capture(NSView* view, NSString* name) {
  NSString* directory = NSProcessInfo.processInfo.environment[@"DIALOG_TEST_OUTPUT"];
  if (!directory) return;
  [view layoutSubtreeIfNeeded];
  NSBitmapImageRep* bitmap = [view bitmapImageRepForCachingDisplayInRect:view.bounds];
  [view cacheDisplayInRect:view.bounds toBitmapImageRep:bitmap];
  NSData* png = [bitmap representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
  [png writeToFile:[directory stringByAppendingPathComponent:name] atomically:YES];
}

int main() {
  @autoreleasepool {
    [NSApplication sharedApplication];
    [NSApp setActivationPolicy:NSApplicationActivationPolicyAccessory];
    NSDictionary* env = NSProcessInfo.processInfo.environment;
    const BOOL hidden = [env[@"DIALOG_TEST_HEADLESS"] isEqualToString:@"1"];
    Check(hidden || env[@"CODEX_VIRTUAL_DISPLAY_ID"] != nil, "requires the virtual display runner or explicit hidden-window mode");
    CGFloat x = [env[@"CODEX_VIRTUAL_DISPLAY_BOUNDS_X"] doubleValue];
    CGFloat y = [env[@"CODEX_VIRTUAL_DISPLAY_BOUNDS_Y"] doubleValue];
    NSScreen* screen = nil;
    for (NSScreen* candidate in NSScreen.screens) {
      if ([candidate.deviceDescription[@"NSScreenNumber"] unsignedIntValue] == [env[@"CODEX_VIRTUAL_DISPLAY_ID"] intValue]) screen = candidate;
    }
    Check(hidden || screen != nil, "isolated screen is available");
    NSRect frame = NSMakeRect(x + 30, y + 30, 1000, 700);
    if (screen) frame.origin = NSMakePoint(screen.frame.origin.x + 30, screen.frame.origin.y + 30);
    NSWindow* window = [[NSWindow alloc] initWithContentRect:frame styleMask:NSWindowStyleMaskTitled backing:NSBackingStoreBuffered defer:NO];
    window.releasedWhenClosed = NO;
    window.title = @"Radius dialog regression tests";
    if (!hidden) [window orderFront:nil];
    NSDictionary* auth = @{
      @"dialogKind" : @"form",
      @"resultFormat" : @"json",
      @"title" : @"Sign in required",
      @"detail" : @"dialog-playground.example.invalid is requesting credentials for Playground. Enter dummy credentials only.",
      @"primaryLabel" : @"Sign In",
      @"cancelLabel" : @"Cancel",
      @"dismissesOnOutsideClick" : @YES,
      @"fields" : @[ @{@"id" : @"username", @"label" : @"Username"}, @{@"id" : @"password",
                      @"label" : @"Password",
                      @"secure" : @YES} ],
    };
    auto show = [&](NSDictionary* overrides) -> BSWorktreeDeleteDialogSession* {
      NSMutableDictionary* payload = [auth mutableCopy];
      [payload addEntriesFromDictionary:overrides ?: @{}];
      lastResult.clear();
      Check(ShowDialogImpl(@"test", window.contentView, payload, reinterpret_cast<napi_threadsafe_function>(1), nullptr), "overlay attaches");
      return WorktreeDialogSessions()[@"test"];
    };

    BSWorktreeDeleteDialogSession* session = show(nil);
    Check([session.formFields[@"password"] isKindOfClass:NSSecureTextField.class], "password uses the secure native field");
    Check(session.formFields[@"username"].focusRingType == NSFocusRingTypeNone, "username has no square native focus ring");
    Check(session.formFields[@"password"].focusRingType == NSFocusRingTypeNone, "password has no square native focus ring");
    Check(session.focusableControls.count == 4, "two fields and two actions participate in focus");
    Check([session ownsFirstResponder], "initial focus belongs to the auth overlay");
    Capture(window.contentView, @"auth-light.png");
    Key(window, 48, @"\t");
    Check(window.firstResponder == session.formFields[@"password"].currentEditor, "Tab advances to password");
    Key(window, 48, @"\t", NSEventModifierFlagShift);
    Check(window.firstResponder == session.formFields[@"username"].currentEditor, "Shift Tab returns to username");
    Key(window, 53, @"\e");
    Check([Result()[@"decision"] isEqual:@"cancel"], "Escape cancels from the text field");
    Check(!WorktreeDialogSessions()[@"test"], "Escape removes the overlay session");

    session = show(nil);
    session.formFields[@"password"].stringValue = @"dummy-password";
    [session.actionButtons.firstObject performClick:nil];
    Check([Result()[@"decision"] isEqual:@"cancel"], "Cancel button resolves");
    Check(Result()[@"values"] == nil, "cancellation returns no field values");

    session = show(nil);
    NSPoint outside = [session.overlayView convertPoint:NSMakePoint(5, 5) toView:nil];
    NSEvent* click = [NSEvent mouseEventWithType:NSEventTypeLeftMouseDown location:outside modifierFlags:0 timestamp:0 windowNumber:window.windowNumber context:nil eventNumber:1 clickCount:1 pressure:1];
    [session.overlayView mouseDown:click];
    Check([Result()[@"decision"] isEqual:@"cancel"], "clicking out of auth cancels");

    session = show(@{@"appearance" : @"dark"});
    session.formFields[@"username"].stringValue = @"dummy-user";
    session.formFields[@"password"].stringValue = @"dummy-password";
    Capture(window.contentView, @"auth-dark.png");
    Key(window, 36, @"\r");
    Check([Result()[@"decision"] isEqual:@"accept"], "Return submits authentication");
    Check([Result()[@"values"][@"username"] isEqual:@"dummy-user"], "submit returns username");
    Check([Result()[@"values"][@"password"] isEqual:@"dummy-password"], "submit returns protected field value");

    session = show(@{@"fields" : @[],
      @"title" : @"Your connection is not private",
      @"primaryLabel" : @"Continue",
      @"cancelLabel" : @"Back",
      @"defaultAction" : @"cancel"});
    Key(window, 36, @"\r");
    Check([Result()[@"decision"] isEqual:@"cancel"], "Return preserves a warning's safe default");

    session = show(@{@"fields" : @[],
      @"choices" : @[],
      @"title" : @"Choose protocol handler"});
    Check(!session.primaryButton.enabled, "empty choices cannot be accepted");
    [session primaryClicked:nil];
    Check(!session.resolved, "disabled primary cannot resolve");
    [session cancelClicked:nil];

    session = show(@{@"fields" : @[],
      @"choices" : @[ @{@"id" : @"one", @"label" : @"Same name"}, @{@"id" : @"two", @"label" : @"Same name"} ],
      @"checkboxLabel" : @"Remember this choice",
      @"checkboxChecked" : @YES});
    [session.choiceField selectItemAtIndex:1];
    [session.primaryButton performClick:nil];
    Check([Result()[@"selectedId"] isEqual:@"two"], "duplicate labels retain distinct selection IDs");
    Check([Result()[@"checkboxChecked"] boolValue], "checkbox value is preserved");

    session = show(@{@"fields" : @[],
      @"secondaryLabel" : @"Use local state",
      @"primaryLabel" : @"Retry",
      @"title" : @"Recover remote connection?"});
    for (NSButton* button in session.actionButtons) Check(NSContainsRect(session.dialogCard.bounds, button.frame), "three actions fit inside the card");
    Capture(window.contentView, @"recovery.png");
    [session cancelClicked:nil];

    session = show(@{@"fields" : @[],
      @"dialogKind" : @"extension-install",
      @"title" : @"Add Playground to Radius?",
      @"primaryLabel" : @"Add to Radius",
      @"permissions" : @[ @"Read and change data on example.invalid", @"Read browsing history" ]});
    Check(session.trapsFocus && session.focusableControls.count == 2, "extension actions share focus handling");
    Capture(window.contentView, @"extension.png");
    Key(window, 53, @"\e");
    Check([Result()[@"decision"] isEqual:@"cancel"], "extension Escape cancels");

    session = show(@{@"fields" : @[],
      @"keyboardActive" : @NO});
    Key(window, 53, @"\e");
    Check(!session.resolved, "inactive split dialog does not consume Escape");
    HideDialogImpl(@"test");
    [window close];
    std::cout << "PASS: native authentication, cancellation, focus, safe defaults, selection and shared style" << std::endl;
  }
}
