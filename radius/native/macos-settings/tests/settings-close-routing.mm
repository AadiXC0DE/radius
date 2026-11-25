// Real controller + local NSEvent monitor, with hidden test windows only.
// No user profile, app activation, global keyboard input, or external auth.
#import <AppKit/AppKit.h>
static NSString* recordedAction;
#define RADIUS_SETTINGS_STUB_ACTION(json) recordedAction = [json copy]
#import "../src/macos_settings_bridge.mm"

static NSUInteger checks;
static void Check(BOOL condition, NSString* message) {
  checks++;
  if (!condition) {
    NSLog(@"FAIL: %@", message);
    exit(1);
  }
}

@interface CloseRoutingWindow : NSWindow
@property(nonatomic) NSUInteger closeRequests;
@property(nonatomic, strong) NSWindow* fixtureSheet;
@end
@implementation CloseRoutingWindow
- (NSWindow*)attachedSheet {
  return self.fixtureSheet ?: [super attachedSheet];
}
- (void)performClose:(id)sender {
  self.closeRequests++;
  [super performClose:sender];
}
@end

@interface CloseRoutingController : PreferencesWindowController
@property(nonatomic) BOOL vetoClose;
@property(nonatomic) NSUInteger closeNotifications;
@end
@implementation CloseRoutingController
- (BOOL)windowShouldClose:(NSWindow*)sender {
  return !self.vetoClose;
}
- (void)windowWillClose:(NSNotification*)notification {
  self.closeNotifications++;
  [super windowWillClose:notification];
}
@end

static NSWindow* HiddenWindow(Class type) {
  NSWindow* window = [[type alloc] initWithContentRect:NSMakeRect(0, 0, 320, 200)
                                             styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable
                                               backing:NSBackingStoreBuffered
                                                 defer:NO];
  window.releasedWhenClosed = NO;
  return window;
}
static NSEvent* Key(NSWindow* window, NSString* key = @"w", NSEventModifierFlags modifiers = NSEventModifierFlagCommand,
  NSEventType type = NSEventTypeKeyDown) {
  return [NSEvent keyEventWithType:type
                          location:NSZeroPoint
                     modifierFlags:modifiers
                         timestamp:0
                      windowNumber:window ? window.windowNumber : 0
                           context:nil
                        characters:key
       charactersIgnoringModifiers:key
                         isARepeat:NO
                           keyCode:13];
}
static void Dispatch(NSWindow* window) { [NSApp sendEvent:Key(window)]; }

int main() {
  @autoreleasepool {
    [NSApplication sharedApplication];
    [NSApp setActivationPolicy:NSApplicationActivationPolicyProhibited];
    CloseRoutingController* controller = [[CloseRoutingController alloc] init];
    // Replace only the test window, retaining the real controller/monitor.
    CloseRoutingWindow* window = (CloseRoutingWindow*)HiddenWindow(CloseRoutingWindow.class);
    controller.window = window;
    window.delegate = controller;
    NSWindow* browser = HiddenWindow(NSWindow.class);

    Check(![controller handleSettingsNavigationKeyEvent:Key(browser)], @"Other windows retain Cmd+W");
    Check(![controller handleSettingsNavigationKeyEvent:Key(nil)], @"Missing event ownership never closes Settings");
    Check(![controller handleSettingsNavigationKeyEvent:Key(window, @"w", 0)], @"Plain W remains input");
    for (NSNumber* extra in @[ @(NSEventModifierFlagShift), @(NSEventModifierFlagOption), @(NSEventModifierFlagControl) ])
      Check(![controller handleSettingsNavigationKeyEvent:Key(window, @"w", NSEventModifierFlagCommand | extra.unsignedIntegerValue)], @"Modified close chords remain untouched");
    Check(![controller handleSettingsNavigationKeyEvent:Key(window, @"w", NSEventModifierFlagCommand, NSEventTypeKeyUp)], @"Key-up is not another close");
    Check(window.closeRequests == 0, @"Unowned/other input cannot close Settings");

    ShortcutRecorderControl* recorder = [[ShortcutRecorderControl alloc] initWithFrame:NSMakeRect(0, 0, 160, 24)];
    recorder.commandId = @"tabs.close";
    [window.contentView addSubview:recorder];
    Check([window makeFirstResponder:recorder] && recorder.recordingShortcut, @"Real recorder has focus");
    Dispatch(window);
    NSDictionary* action = [NSJSONSerialization JSONObjectWithData:[recordedAction dataUsingEncoding:NSUTF8StringEncoding] options:0 error:nil];
    Check([action[@"accelerator"] isEqual:@"Command+W"], @"Recorder captures Cmd+W");
    Check(!recorder.recordingShortcut && window.closeRequests == 0, @"Recording does not close Settings");
    [window makeFirstResponder:nil];
    [recorder removeFromSuperview];

    NSPanel* modal = (NSPanel*)HiddenWindow(NSPanel.class);
    [window addChildWindow:modal ordered:NSWindowAbove];
    Dispatch(modal);
    Dispatch(window);
    Check(window.closeRequests == 0, @"Modal child and parent chords do not close behind confirmation UI");
    [window removeChildWindow:modal];
    [modal orderOut:nil];
    window.fixtureSheet = modal;
    Dispatch(window);
    Check(window.closeRequests == 0, @"Attached sheet blocks closing its Settings parent");
    window.fixtureSheet = nil;

    controller.vetoClose = YES;
    Dispatch(window);
    Check(window.closeRequests == 1 && controller.closeNotifications == 0, @"Normal close validation can veto");
    controller.vetoClose = NO;
    NSTextField* field = [[NSTextField alloc] initWithFrame:NSMakeRect(0, 0, 160, 24)];
    [window.contentView addSubview:field];
    [window makeFirstResponder:field];
    Dispatch(window);
    Check(window.closeRequests == 2 && controller.closeNotifications == 1, @"Text-field Cmd+W takes the normal close callback exactly once");
    [window makeFirstResponder:nil];

    // Same owned routing for transient Settings descendants; no browser routing.
    for (Class panelClass in @[ RadiusSettingsMenuPanel.class, RadiusSettingsPopoverWindow.class ]) {
      CloseRoutingWindow* parent = (CloseRoutingWindow*)HiddenWindow(CloseRoutingWindow.class);
      controller.window = parent;
      parent.delegate = controller;
      NSWindow* popup = HiddenWindow(panelClass);
      [parent addChildWindow:popup ordered:NSWindowAbove];
      NSUInteger notifications = controller.closeNotifications;
      Dispatch(popup);
      Check(parent.closeRequests == 1 && controller.closeNotifications == notifications + 1, @"Transient descendant closes its Settings owner");
      [parent removeChildWindow:popup];
      [popup orderOut:nil];
      [parent orderOut:nil];
    }
    CloseRoutingWindow* reopened = (CloseRoutingWindow*)HiddenWindow(CloseRoutingWindow.class);
    controller.window = reopened;
    reopened.delegate = controller;
    Check([controller handleSettingsNavigationKeyEvent:Key(reopened, @"W", NSEventModifierFlagCommand | NSEventModifierFlagCapsLock)], @"Caps Lock still means Cmd+W");
    Check(reopened.closeRequests == 1, @"Reopened Settings retains the handler");
    Check(!NSApp.active, @"Test never activated the app");
    NSLog(@"PASS: %lu Settings close routing checks", (unsigned long)checks);
  }
}
