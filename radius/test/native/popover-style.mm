// Check each presenter's intended style without opening a popover, ordering a
// window on screen, or accessing credentials. Each presenter is compiled alone.
#define NODE_GYP_MODULE_NAME popover_style_test
#if defined(TEST_PERMISSION_POPOVER)
#include "../../native/macos-permission-popover/src/permission_popover_bridge.mm"
#elif defined(TEST_DEVICE_CHOOSER)
#include "../../native/macos-chooser-dialog/src/chooser_dialog_bridge.mm"
#else
#include "../../native/macos-password-save-prompt/src/password_save_prompt_bridge.mm"
#endif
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

static NSButton* FindButton(NSView* view, NSString* title) {
  for (NSView* child in view.subviews) {
#if !defined(TEST_PERMISSION_POPOVER) && !defined(TEST_DEVICE_CHOOSER)
    if ([child isKindOfClass:BSPasswordDialogButton.class] && [((BSPasswordDialogButton*)child).labelText isEqual:title]) return (NSButton*)child;
#elif defined(TEST_DEVICE_CHOOSER)
    if ([child isKindOfClass:BSChooserButton.class] && [((BSChooserButton*)child).labelText isEqual:title]) return (NSButton*)child;
#endif
    if ([child isKindOfClass:NSButton.class] && [((NSButton*)child).title isEqual:title]) return (NSButton*)child;
  }
  return nil;
}

static void Capture(NSView* view, NSString* name) {
  NSString* directory = NSProcessInfo.processInfo.environment[@"DIALOG_TEST_OUTPUT"];
  if (!directory) return;
  [view layoutSubtreeIfNeeded];
  NSBitmapImageRep* bitmap = [view bitmapImageRepForCachingDisplayInRect:view.bounds];
  [view cacheDisplayInRect:view.bounds toBitmapImageRep:bitmap];
  NSData* png = [bitmap representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
  Check([png writeToFile:[directory stringByAppendingPathComponent:name] atomically:YES], "popover screenshot written");
}

int main() {
  @autoreleasepool {
    [NSApplication sharedApplication];
    [NSApp setActivationPolicy:NSApplicationActivationPolicyAccessory];
    for (NSString* theme in @[ @"light", @"dark" ]) {
      NSAppearance* appearance = [NSAppearance appearanceNamed:[theme isEqual:@"dark"] ? NSAppearanceNameDarkAqua : NSAppearanceNameAqua];
      NSApp.appearance = appearance;
      [appearance performAsCurrentDrawingAppearance:^{
#if !defined(TEST_PERMISSION_POPOVER) && !defined(TEST_DEVICE_CHOOSER)
        // Match the password presenter's non-activating host. Hover must not
        // depend on making this panel key or stealing the page's focus.
        NSWindow* window = [[NSPanel alloc] initWithContentRect:NSMakeRect(0, 0, 540, 500) styleMask:NSWindowStyleMaskBorderless | NSWindowStyleMaskNonactivatingPanel backing:NSBackingStoreBuffered defer:NO];
#else
          NSWindow* window = [[NSWindow alloc] initWithContentRect:NSMakeRect(0, 0, 540, 500) styleMask:NSWindowStyleMaskBorderless backing:NSBackingStoreBuffered defer:NO];
#endif
        window.releasedWhenClosed = NO;
        window.appearance = appearance;
#if defined(TEST_PERMISSION_POPOVER)
        BSPermissionPopoverViewController* controller = [[BSPermissionPopoverViewController alloc] init];
        controller.host = @"example.invalid";
        controller.kind = @"camera";
        __block NSString* decision = nil;
        controller.onDecision = ^(NSString* value) { decision = value; };
        NSView* view = controller.view;
        [window setContentSize:view.frame.size];
        // NSPopover normally supplies the backdrop. Use a solid test canvas so
        // the detached content's transparent pixels remain legible in PNGs.
        NSView* canvas = [[NSView alloc] initWithFrame:view.bounds];
        canvas.wantsLayer = YES;
        canvas.layer.backgroundColor = NSColor.windowBackgroundColor.CGColor;
        [canvas addSubview:view];
        window.contentView = canvas;
        Check(view.frame.size.width == 250, "permission popover retains compact width");
        NSButton* notNow = FindButton(view, @"Not Now");
        NSButton* allow = FindButton(view, @"Allow");
        Check(notNow && allow, "original permission actions exist");
        Check(notNow.frame.origin.x == 14 && notNow.frame.size.height == 36, "original permission gutters and button height");
        Check(allow.frame.size.width == notNow.frame.size.width, "permission buttons retain equal widths");
        Check(notNow.nextKeyView == allow && allow.nextKeyView == notNow, "permission focus loop retained");
        Capture(canvas, [NSString stringWithFormat:@"permission-%@.png", theme]);
        [notNow performClick:nil];
        Check([decision isEqual:@"not-now"], "Not Now resolves");
        [allow performClick:nil];
        Check([decision isEqual:@"allow"], "Allow resolves");
#elif defined(TEST_DEVICE_CHOOSER)
          for (NSString* kind in @[ @"usb-device", @"hid-device", @"serial-port", @"bluetooth-device", @"client-certificate" ]) {
            BSChooserDialogSession* session = [[BSChooserDialogSession alloc] initWithPromptId:@"chooser-preview" kind:kind origin:@"https://example.invalid" tsfn:reinterpret_cast<napi_threadsafe_function>(1)];
            NSDictionary* payload = @{
              @"devices" : @[ @{@"deviceId" : @"fixture-one", @"name" : @"Preview device"}, @{@"deviceId" : @"fixture-two", @"name" : @"Second device"} ],
              @"certificates" : @[ @{@"certIndex" : @0,
                @"subject" : @"Preview certificate",
                @"issuer" : @"Example authority"} ],
            };
            [session showInSourceView:window.contentView payload:payload];
            Check(session.cardView.frame.size.width == RadiusDialogStyle::width, "chooser uses shared dialog width");
            Check(session.cardView.layer.cornerRadius == RadiusDialogStyle::cornerRadius, "chooser uses shared corner radius");
            Check(CGColorEqualToColor(session.cardView.layer.backgroundColor, RadiusDialogStyle::background([theme isEqual:@"dark"]).CGColor), "chooser uses shared light/dark palette");
            Check(session.primaryButton.frame.size.height == RadiusDialogStyle::buttonHeight, "chooser uses shared button size");
            Check([session.primaryButton.shortcutText isEqual:@"↵"] && [((BSChooserButton*)session.cancelButton).shortcutText isEqual:@"esc"], "chooser uses dialog keyboard hints");
            for (NSView* child in session.cardView.subviews) Check(NSContainsRect(session.cardView.bounds, child.frame), "chooser content stays within card");
            Check(FindButton(session.cardView, @"Cancel") == session.cancelButton, "chooser retains Cancel action");
            Check(!session.primaryButton.enabled, "chooser requires selection");
            Check(CGColorEqualToColor(session.primaryButton.layer.backgroundColor, RadiusDialogStyle::secondary([theme isEqual:@"dark"]).CGColor), "unselected chooser has a visibly disabled primary button");
            [session.tableView selectRowIndexes:[NSIndexSet indexSetWithIndex:0] byExtendingSelection:NO];
            Check(session.primaryButton.enabled, "chooser enables selection action");
            Check(CGColorEqualToColor(session.primaryButton.layer.backgroundColor, RadiusDialogStyle::primary([theme isEqual:@"dark"]).CGColor), "chooser uses monochrome primary button");
            BSChooserTableRowView* rowView = (BSChooserTableRowView*)[session.tableView rowViewAtRow:0 makeIfNecessary:YES];
            Check([rowView isKindOfClass:BSChooserTableRowView.class] && rowView.selected, "chooser shows native selection with shared row styling");
            Capture(session.cardView, [NSString stringWithFormat:@"chooser-%@-%@.png", kind, theme]);
            [window makeFirstResponder:session.tableView];
            NSEvent* tabKey = [NSEvent keyEventWithType:NSEventTypeKeyDown location:NSZeroPoint modifierFlags:0 timestamp:0 windowNumber:window.windowNumber context:nil characters:@"\t" charactersIgnoringModifiers:@"\t" isARepeat:NO keyCode:48];
            [NSApp sendEvent:tabKey];
            Check(window.firstResponder == session.cancelButton, "chooser keyboard traversal is retained");
            NSEvent* escape = [NSEvent keyEventWithType:NSEventTypeKeyDown location:NSZeroPoint modifierFlags:0 timestamp:0 windowNumber:window.windowNumber context:nil characters:@"\e" charactersIgnoringModifiers:@"\e" isARepeat:NO keyCode:53];
            [NSApp sendEvent:escape];
            Check(session.resolved && !session.keyMonitor && !session.closeObserver, "chooser Escape cancels and cleans up");
            Check(lastResult.find("cancel") != std::string::npos, "chooser returns cancellation");

            for (NSNumber* count in @[ @0, @24 ]) {
              NSMutableArray<NSDictionary*>* items = [NSMutableArray array];
              for (NSInteger index = 0; index < count.integerValue; ++index) {
                NSString* label = [NSString stringWithFormat:@"Preview item %ld — %@", (long)index, [@"long device label " stringByPaddingToLength:220 withString:@"long " startingAtIndex:0]];
                [items addObject:@{@"deviceId" : [NSString stringWithFormat:@"fixture-%ld", (long)index],
                  @"name" : label,
                  @"certIndex" : @(index),
                  @"subject" : label}];
              }
              NSString* origin = @"https://a-very-long-hostname-for-dialog-layout.example.invalid";
              session = [[BSChooserDialogSession alloc] initWithPromptId:@"chooser-preview" kind:kind origin:origin tsfn:reinterpret_cast<napi_threadsafe_function>(1)];
              NSString* itemsKey = session.isCertificate ? @"certificates" : @"devices";
              [session showInSourceView:window.contentView payload:@{itemsKey : items}];
              for (NSView* child in session.cardView.subviews) Check(NSContainsRect(session.cardView.bounds, child.frame), "long titles and lists stay in the chooser");
              Check(session.tableView.numberOfRows == count.integerValue, "chooser preserves the entire live list");
              Check(!session.primaryButton.enabled, "empty and unselected choosers cannot submit");
              Check(CGColorEqualToColor(session.primaryButton.layer.backgroundColor, RadiusDialogStyle::secondary([theme isEqual:@"dark"]).CGColor), "empty chooser retains readable disabled colors");
              [session primaryClicked:nil];
              Check(!session.resolved, "disabled Connect does not resolve the chooser");
              if (count.integerValue > 0) {
                [session.tableView selectRowIndexes:[NSIndexSet indexSetWithIndex:0] byExtendingSelection:NO];
                if (!session.isCertificate) {
                  [session updateWithPayload:@{itemsKey : items.reverseObjectEnumerator.allObjects}];
                  Check(session.tableView.selectedRow == count.integerValue - 1, "live updates retain selected device identity");
                }
                [session.tableView scrollRowToVisible:session.tableView.selectedRow];
              }
              Capture(session.cardView, [NSString stringWithFormat:@"chooser-%@-%@-%@.png", kind, count.integerValue ? @"stress" : @"empty", theme]);
              if (count.integerValue > 0) {
                [session.primaryButton performClick:nil];
                NSDictionary* result = ParseJsonPayload([NSString stringWithUTF8String:lastResult.c_str()]);
                Check([result[@"action"] isEqual:session.isCertificate ? @"select-certificate" : @"select-device"], "chooser keeps selection result type");
                Check(session.isCertificate ? [result[@"certIndex"] integerValue] == 0 : [result[@"deviceId"] isEqual:@"fixture-0"], "chooser returns selected identity");
              } else {
                [session.cancelButton performClick:nil];
              }
              Check(session.resolved && !session.keyMonitor && !session.closeObserver, "chooser settles and cleans up across variants");
            }
          }
#else
          for (NSNumber* update in @[ @NO, @YES ]) {
            BSPasswordSavePromptSession* session = [[BSPasswordSavePromptSession alloc] init];
            session.promptId = @"preview-only";
            NSView* view = BuildCard(session, @{@"host" : @"example.invalid", @"appearance" : theme, @"isUpdate" : update});
            [window setContentSize:view.frame.size];
            window.contentView = view;
            Check(view.frame.size.width == RadiusDialogStyle::width, "password card uses shared width");
            Check(view.layer.cornerRadius == RadiusDialogStyle::cornerRadius, "password card uses shared corner radius");
            Check(CGColorEqualToColor(view.layer.backgroundColor, RadiusDialogStyle::background([theme isEqual:@"dark"]).CGColor), "password card uses shared palette");
            for (NSView* child in view.subviews) {
              Check(NSContainsRect(view.bounds, child.frame), "password content stays within the card");
              if ([child isKindOfClass:NSTextField.class]) Check(child.frame.origin.x == RadiusDialogStyle::padding, "password text uses dialog gutter");
            }
            BSPasswordDialogButton* primary = (BSPasswordDialogButton*)FindButton(view, update.boolValue ? @"Update" : @"Save");
            BSPasswordDialogButton* decline = (BSPasswordDialogButton*)FindButton(view, @"No");
            BSPasswordDialogButton* never = (BSPasswordDialogButton*)FindButton(view, @"Never on this site");
            Check(never != nil && decline != nil && primary != nil, "password actions are preserved");
            Check([decline.shortcutText isEqual:@"esc"] && [primary.shortcutText isEqual:@"↵"], "password actions share dialog shortcut hints");
            Capture(view, [NSString stringWithFormat:@"password-%@-%@.png", update.boolValue ? @"update" : @"save", theme]);
            NSResponder* originalResponder = window.firstResponder;
            for (BSPasswordDialogButton* button in @[ never, decline, primary ]) {
              [button updateTrackingAreas];
              Check((button.hoverTrackingArea.options & NSTrackingActiveInActiveApp) != 0, "password hover tracks the active app without requiring a key panel");
              Check((button.hoverTrackingArea.options & NSTrackingActiveInKeyWindow) == 0, "password hover is not disabled by its non-key panel");
              Check((button.hoverTrackingArea.options & NSTrackingMouseEnteredAndExited) != 0, "password buttons track pointer entry and exit");
              Check((button.hoverTrackingArea.options & NSTrackingInVisibleRect) != 0, "password hover follows the visible button bounds");
              Check(button.hoverTrackingArea.owner == button, "password button receives its tracking events");
              Check([button.trackingAreas containsObject:button.hoverTrackingArea], "password hover tracking area is installed");
              NSUInteger trackingAreaCount = button.trackingAreas.count;
              [button updateTrackingAreas];
              Check(button.trackingAreas.count == trackingAreaCount, "password hover tracking does not accumulate after layout");
              NSRect frame = button.frame;
              Check(!button.hovering && CGColorEqualToColor(button.layer.backgroundColor, button.normalFill.CGColor), "password buttons start with their normal fill");
              NSEvent* entered = [NSEvent enterExitEventWithType:NSEventTypeMouseEntered location:NSZeroPoint modifierFlags:0 timestamp:0 windowNumber:window.windowNumber context:nil eventNumber:1 trackingNumber:0 userData:nullptr];
              [button mouseEntered:entered];
              Check(button.hovering && CGColorEqualToColor(button.layer.backgroundColor, button.hoverFill.CGColor), "password pointer entry paints the hover fill");
              Check(!CGColorEqualToColor(button.layer.backgroundColor, button.normalFill.CGColor), "password hover is visually distinct from the normal fill");
              Check(NSEqualRects(frame, button.frame), "password hover does not move or resize buttons");
              Check(!window.keyWindow && window.firstResponder == originalResponder && !session.resolved, "password hover preserves focus and does not resolve the prompt");
              Capture(view, [NSString stringWithFormat:@"password-%@-%@-hover-%@.png", update.boolValue ? @"update" : @"save", theme, button == primary ? @"primary" : button == decline ? @"no"
                                                                                                                                                                                         : @"never"]);
              NSEvent* exited = [NSEvent enterExitEventWithType:NSEventTypeMouseExited location:NSZeroPoint modifierFlags:0 timestamp:0 windowNumber:window.windowNumber context:nil eventNumber:2 trackingNumber:0 userData:nullptr];
              [button mouseExited:exited];
              Check(!button.hovering && CGColorEqualToColor(button.layer.backgroundColor, button.normalFill.CGColor), "password pointer exit restores the normal fill");
            }
            session.tsfn = reinterpret_cast<napi_threadsafe_function>(1);
            [primary performClick:nil];
            Check(lastResult == "save", "Save and Update retain their existing decision");
          }
#endif
        Check(!window.visible, "popover tests never show a window");
        [window close];
      }];
    }
    std::cout << "PASS: presenter styling and interactions" << std::endl;
  }
}
