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

static void CheckButtonLabelFits(BSWorktreeDialogButton* button) {
  NSFont* font = [NSFont systemFontOfSize:button.labelFontSize weight:button.labelWeight];
  CGFloat labelWidth = ceil([button.labelText sizeWithAttributes:@{
    NSFontAttributeName : font
  }].width) + 2.0;
  CGFloat availableWidth = button.bounds.size.width - 24.0;
  if (button.shortcutText.length > 0) {
    NSFont* shortcutFont = [NSFont systemFontOfSize:button.shortcutBadge ? 10.0 : 14.0
                                          weight:NSFontWeightMedium];
    CGFloat shortcutWidth = ceil([button.shortcutText sizeWithAttributes:@{
      NSFontAttributeName : shortcutFont
    }].width);
    if (button.shortcutBadge) shortcutWidth = MAX(26.0, shortcutWidth + 10.0);
    availableWidth -= shortcutWidth + (button.shortcutBadge ? 8.0 : 6.0);
  }
  Check(labelWidth <= availableWidth, "the full button label fits beside its keyboard shortcuts");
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

    NSDictionary* deleteSpace = @{
      @"fields" : @[], @"title" : @"Delete “Work”?",
      @"detail" : @"Its tabs will close and its settings will be removed. The Profile and its sign-ins will stay.",
      @"primaryLabel" : @"Delete", @"primaryKind" : @"danger",
      @"cancelLabel" : @"Cancel", @"defaultAction" : @"cancel",
      @"dismissesOnOutsideClick" : @NO, @"dialogStyle" : @"settings-modal",
    };
    for (NSString* appearance in @[@"light", @"dark"]) {
      NSMutableDictionary* payload = [deleteSpace mutableCopy];
      payload[@"appearance"] = appearance;
      session = show(payload);
      Check(window.contentView.subviews.lastObject == session.overlayView, "space confirmation sits above native content");
      Check(session.defaultButton != session.primaryButton, "space deletion defaults to Cancel");
      for (NSButton* button in session.actionButtons) {
        CheckButtonLabelFits((BSWorktreeDialogButton*)button);
        Check(NSContainsRect(session.dialogCard.bounds, button.frame), "space deletion actions fit the card");
      }
      Capture(session.dialogCard, [NSString stringWithFormat:@"delete-space-%@.png", appearance]);
      NSPoint backdrop = [session.overlayView convertPoint:NSMakePoint(5, 5) toView:nil];
      [session.overlayView mouseDown:[NSEvent mouseEventWithType:NSEventTypeLeftMouseDown location:backdrop modifierFlags:0 timestamp:0 windowNumber:window.windowNumber context:nil eventNumber:1 clickCount:1 pressure:1]];
      Check(!session.resolved, "space deletion ignores backdrop clicks");
      Key(window, 36, @"\r");
      Check([Result()[@"decision"] isEqual:@"cancel"], "Return cancels space deletion");
      Check(!WorktreeDialogSessions()[@"test"], "space cancellation removes its overlay");
    }
    session = show(deleteSpace);
    Key(window, 53, @"\e");
    Check([Result()[@"decision"] isEqual:@"cancel"], "Escape cancels space deletion");
    session = show(deleteSpace);
    [session.primaryButton performClick:nil];
    Check([Result()[@"decision"] isEqual:@"accept"], "explicit Delete confirms space deletion");

    // A download can finish navigating just after its warning is presented.
    // Reproduce the resulting native browser focus handoff after initial focus.
    NSTextView* page = [[NSTextView alloc] initWithFrame:NSMakeRect(20, 20, 400, 220)];
    [window.contentView addSubview:page];
    NSDictionary* download = @{
      @"fields" : @[], @"title" : @"Radian 27.3 (1).dmg may be dangerous",
      @"detail" : @"Chromium flagged this download before completion.\nDanger type: dangerous-file",
      @"primaryLabel" : @"Keep", @"cancelLabel" : @"Discard",
      @"defaultAction" : @"cancel", @"dismissesOnOutsideClick" : @NO,
    };
    for (NSNumber* code in @[@53, @36, @76]) {
      [window makeFirstResponder:page];
      session = show(download);
      Check([session ownsFirstResponder], "download initially focuses Discard");
      [window makeFirstResponder:page];
      Check(![session ownsFirstResponder], "reproduced browser reclaiming focus behind warning");
      Capture(window.contentView, @"download-warning-focus-race.png");
      Key(window, code.unsignedShortValue, code.intValue == 53 ? @"\e" : @"\r");
      Check([Result()[@"decision"] isEqual:@"cancel"], "download shortcut discards even after browser reclaims focus");
      Check(window.firstResponder == page, "download dismissal restores browser focus");
    }
    session = show(download);
    [window makeFirstResponder:page];
    Key(window, 48, @"\t");
    Check(window.firstResponder == session.primaryButton, "Tab recovers dialog focus and advances to Keep");
    Key(window, 48, @"\t", NSEventModifierFlagShift);
    Check(window.firstResponder == session.defaultButton, "Shift Tab returns to Discard");
    Key(window, 48, @"\t");
    Key(window, 49, @" ");
    Check([Result()[@"decision"] isEqual:@"accept"], "explicit keyboard selection still keeps the download");

    for (NSString* scope in @[@"page", @"inactive", @"hidden", @"nonmodal"]) {
      session = show(download);
      if ([scope isEqual:@"page"]) session.pageScoped = YES;
      if ([scope isEqual:@"inactive"]) SetDialogKeyboardActiveImpl(@"test", false);
      if ([scope isEqual:@"hidden"]) SetDialogVisibleImpl(@"test", false);
      if ([scope isEqual:@"nonmodal"]) session.trapsFocus = NO;
      [window makeFirstResponder:page];
      Key(window, 53, @"\e");
      Check(!session.resolved && window.firstResponder == page, "non-owning prompts do not reclaim keyboard focus");
      HideDialogImpl(@"test");
    }
    session = show(download);
    [window makeFirstResponder:page];
    Key(window, 36, @"\r", NSEventModifierFlagCommand);
    Check(!session.resolved && window.firstResponder == page, "modified Return is not a dialog shortcut");
    NSWindow* otherWindow = [[NSWindow alloc] initWithContentRect:frame styleMask:NSWindowStyleMaskTitled backing:NSBackingStoreBuffered defer:NO];
    otherWindow.releasedWhenClosed = NO;
    Key(otherWindow, 53, @"\e");
    Check(!session.resolved, "warning does not consume another window's Escape");
    [otherWindow close];
    NSMutableDictionary* upperPayload = [download mutableCopy];
    upperPayload[@"dialogKind"] = @"form";
    upperPayload[@"resultFormat"] = @"json";
    Check(ShowDialogImpl(@"upper", window.contentView, upperPayload, reinterpret_cast<napi_threadsafe_function>(1), nullptr), "second warning attaches");
    BSWorktreeDeleteDialogSession* upper = WorktreeDialogSessions()[@"upper"];
    [window makeFirstResponder:page];
    Key(window, 53, @"\e");
    Check(upper.resolved && !session.resolved, "only the frontmost warning recovers Escape");
    Key(window, 53, @"\e");
    Check(session.resolved, "underlying warning recovers after the top warning closes");
    [page removeFromSuperview];

    NSDictionary* discard = @{
      @"fields" : @[],
      @"title" : @"Discard changes?",
      @"detail" : @"Your unsaved changes to this file will be lost.",
      @"primaryLabel" : @"Discard changes",
      @"primaryKind" : @"danger",
      @"cancelLabel" : @"Keep editing",
      @"defaultAction" : @"primary",
      @"dismissesOnOutsideClick" : @NO,
    };
    for (NSString* appearance in @[@"light", @"dark"]) {
      NSMutableDictionary* payload = [discard mutableCopy];
      payload[@"appearance"] = appearance;
      session = show(payload);
      BSWorktreeDialogButton* keepEditing = (BSWorktreeDialogButton*)session.actionButtons.firstObject;
      Check([keepEditing.labelText isEqualToString:@"Keep editing"], "keep editing is not abbreviated");
      Check([keepEditing.shortcutText isEqualToString:@"esc"], "keeping edits advertises Escape only");
      Check(session.defaultButton == session.primaryButton, "discard is the keyboard default");
      Check([((BSWorktreeDialogButton*)session.primaryButton).shortcutText isEqualToString:@"↵"], "discard advertises Return");
      for (NSButton* button in session.actionButtons) {
        CheckButtonLabelFits((BSWorktreeDialogButton*)button);
        Check(NSContainsRect(session.dialogCard.bounds, button.frame), "discard actions fit inside the card");
      }
      Check(!NSIntersectsRect(keepEditing.frame, session.primaryButton.frame), "discard buttons do not overlap");
      Capture(session.dialogCard, [NSString stringWithFormat:@"file-discard-%@.png", appearance]);
      Key(window, 36, @"\r");
      Check([Result()[@"decision"] isEqual:@"accept"], "Return discards the unsaved edits");
    }
    session = show(discard);
    Key(window, 53, @"\e");
    Check([Result()[@"decision"] isEqual:@"cancel"], "Escape keeps the unsaved edits");
    session = show(discard);
    [session.primaryButton performClick:nil];
    Check([Result()[@"decision"] isEqual:@"accept"], "explicit discard still accepts");

    NSTextView* fileEditor = [[NSTextView alloc] initWithFrame:NSMakeRect(20, 20, 400, 220)];
    fileEditor.string = @"Original text with unsaved changes";
    [window.contentView addSubview:fileEditor];
    [window makeFirstResponder:fileEditor];
    fileEditor.selectedRange = NSMakeRange(14, 4);
    session = show(discard);
    Key(window, 53, @"\e");
    Check(window.firstResponder == fileEditor, "Escape returns native focus to the file editor");
    Check(NSEqualRanges(fileEditor.selectedRange, NSMakeRange(14, 4)), "Escape preserves the file selection");
    [(NSTextView*)window.firstResponder insertText:@"x" replacementRange:NSMakeRange(NSNotFound, 0)];
    Check([fileEditor.string isEqualToString:@"Original text x unsaved changes"], "typing resumes at the previous file selection");

    session = show(discard);
    [session.actionButtons.firstObject performClick:nil];
    Check(window.firstResponder == fileEditor, "Keep editing returns focus to the file editor");
    NSTextView* otherEditor = [[NSTextView alloc] initWithFrame:NSMakeRect(440, 20, 300, 220)];
    [window.contentView addSubview:otherEditor];
    session = show(discard);
    [window makeFirstResponder:otherEditor];
    HideDialogImpl(@"test");
    Check(window.firstResponder == otherEditor, "closing a dialog does not steal focus from another responder");
    [window makeFirstResponder:fileEditor];
    session = show(discard);
    SetDialogKeyboardActiveImpl(@"test", false);
    [window makeFirstResponder:otherEditor];
    HideDialogImpl(@"test");
    Check(window.firstResponder == otherEditor, "closing an inactive dialog does not restore stale focus");
    [window makeFirstResponder:fileEditor];
    [otherEditor removeFromSuperview];

    session = show(discard);
    [fileEditor removeFromSuperview];
    Key(window, 53, @"\e");
    Check(window.firstResponder != fileEditor, "dismissal never restores a detached file editor");

    NSTextField* originalField = [[NSTextField alloc] initWithFrame:NSMakeRect(20, 20, 400, 32)];
    originalField.stringValue = @"Keep this selection";
    [window.contentView addSubview:originalField];
    [window makeFirstResponder:originalField];
    originalField.currentEditor.selectedRange = NSMakeRange(5, 4);
    session = show(nil);
    Key(window, 53, @"\e");
    Check(window.firstResponder == originalField.currentEditor, "a shared field editor returns to its original field");
    Check(NSEqualRanges(originalField.currentEditor.selectedRange, NSMakeRange(5, 4)), "the original field selection survives dialog inputs");
    [window makeFirstResponder:nil];
    [originalField removeFromSuperview];

    session = show(@{@"fields" : @[], @"secondaryLabel" : @"Use local state", @"defaultAction" : @"secondary"});
    Check([((BSWorktreeDialogButton*)session.defaultButton).shortcutText isEqualToString:@"↵"], "a secondary default also advertises Return");
    Key(window, 36, @"\r");
    Check([Result()[@"decision"] isEqual:@"secondary"], "Return activates the advertised secondary default");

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

    // Footer geometry must depend on the final card height, not only on the
    // message height: the minimum-height empty-permission card has spare space.
    for (NSString* appearance in @[@"light", @"dark"]) {
      for (NSNumber* count in @[@0, @1, @4, @12]) {
        NSMutableArray<NSString*>* permissions = [NSMutableArray array];
        for (NSUInteger i = 0; i < count.unsignedIntegerValue; i++) {
          [permissions addObject:i % 2 == 0
            ? @"Read and change your data on example.invalid and its subdomains"
            : @"Read browsing history"];
        }
        session = show(@{
          @"fields" : @[], @"dialogKind" : @"extension-install",
          @"appearance" : appearance,
          @"title" : count.intValue > 1
            ? @"Add this extension with a longer, wrapping display name to Radius?"
            : @"Add \"Ultimate Car Driving Game\" to Radius?",
          @"detail" : @"This extension did not request special permissions.",
          @"primaryLabel" : @"Add to Radius", @"permissions" : permissions,
        });
        NSView* card = session.primaryButton.superview;
        NSButton* primary = session.primaryButton;
        NSButton* cancel = session.actionButtons.firstObject;
        Capture(card, [NSString stringWithFormat:@"extension-%@-%@-permissions.png", appearance, count]);
        Check(card.isFlipped, "extension card uses top-down layout coordinates");
        Check(fabs(NSMaxY(card.bounds) - NSMaxY(primary.frame) - RadiusDialogStyle::bottomPadding) < 0.01,
          "extension footer keeps the shared 32-point bottom inset even at minimum card height");
        Check(fabs(NSMinY(primary.frame) - NSMinY(cancel.frame)) < 0.01,
          "extension actions share a top edge and baseline");
        Check(fabs(NSMaxX(card.bounds) - NSMaxX(primary.frame) - RadiusDialogStyle::padding) < 0.01,
          "extension primary action aligns with the content's right inset");
        Check(fabs(NSMinX(primary.frame) - NSMaxX(cancel.frame) - 8.0) < 0.01,
          "extension actions retain an 8-point horizontal gap");
        CGFloat contentBottom = 0;
        for (NSView* child in card.subviews) {
          if (![child isKindOfClass:NSButton.class]) contentBottom = MAX(contentBottom, NSMaxY(child.frame));
        }
        Check(NSMinY(primary.frame) - contentBottom >= 24.0,
          "extension footer never overlaps wrapped content or scrollable permissions");
        for (NSButton* button in session.actionButtons) {
          CheckButtonLabelFits((BSWorktreeDialogButton*)button);
          Check(NSContainsRect(card.bounds, button.frame), "extension actions stay inside the card");
          Check(NSHeight(button.frame) == RadiusDialogStyle::buttonHeight,
            "extension controls use the shared button height");
          NSRect beforeHover = button.frame;
          [button mouseEntered:[NSEvent new]];
          [button mouseExited:[NSEvent new]];
          Check(NSEqualRects(beforeHover, button.frame), "hover does not change footer geometry");
        }
        if (count.intValue == 0) {
          Check(NSHeight(card.frame) == 240.0, "short extension prompts retain their compact minimum height");
          Check(NSMinY(primary.frame) == 174.0, "empty-permission buttons are lowered into the footer");
        }
        NSPoint outside = [session.overlayView convertPoint:NSMakePoint(5, 5) toView:nil];
        NSEvent* click = [NSEvent mouseEventWithType:NSEventTypeLeftMouseDown location:outside modifierFlags:0
          timestamp:0 windowNumber:window.windowNumber context:nil eventNumber:1 clickCount:1 pressure:1];
        [session.overlayView mouseDown:click];
        Check(!session.resolved, "extension permissions cannot be dismissed by an outside click");
        Key(window, 53, @"\e");
        Check([Result()[@"decision"] isEqual:@"cancel"], "Escape still cancels the repositioned footer");
      }
    }

    session = show(@{@"fields" : @[],
      @"keyboardActive" : @NO});
    Key(window, 53, @"\e");
    Check(!session.resolved, "inactive split dialog does not consume Escape");
    HideDialogImpl(@"test");
    [window close];
    std::cout << "PASS: native authentication, cancellation, focus, safe defaults, selection and shared style" << std::endl;
  }
}
