// Browser-shell native module: macOS password-save prompt overlay.
//
// Shows a borderless child NSPanel over the browser surface so the
// password prompt floats above compositor-native <contentview> content.
//
// JavaScript surface:
//   showPasswordSavePrompt(promptId, sourceWindowHandle, payloadJson, onResolve)
//     payloadJson = {
//       origin, host, username, isUpdate,
//       overlayRect: { x, y, width, height }, // source-view local DOM coords
//       appearance: "light" | "dark"
//     }
//     onResolve(decision: "save" | "decline" | "never" | "dismiss")
//   hidePasswordSavePrompt(promptId) -> bool

#import <AppKit/AppKit.h>
#import <QuartzCore/QuartzCore.h>
#define RADIUS_DIALOG_BUTTON_CLASS BSPasswordDialogButton
#include "../../dialog-button.inc.h"

#include <node_api.h>
#include <memory>
#include <string>
#import "password_save_prompt_lifecycle.h"

namespace {

NSString* GetStringArgument(napi_env env, napi_value value) {
  size_t length = 0;
  if (napi_get_value_string_utf8(env, value, nullptr, 0, &length) != napi_ok) {
    return nil;
  }
  std::string buffer(length + 1, '\0');
  if (napi_get_value_string_utf8(env, value, buffer.data(), buffer.size(),
        &length) != napi_ok) {
    return nil;
  }
  return [[NSString alloc] initWithUTF8String:buffer.c_str()];
}

NSView* SourceViewFromHandleBuffer(napi_env env, napi_value value) {
  void* data = nullptr;
  size_t length = 0;
  if (napi_get_buffer_info(env, value, &data, &length) != napi_ok ||
      length < sizeof(NSView*)) {
    return nil;
  }
  void* raw = nullptr;
  memcpy(&raw, data, sizeof(raw));
  return (__bridge NSView*)raw;
}

NSDictionary* ParseJsonPayload(NSString* json) {
  if (json.length == 0) return nil;
  NSData* data = [json dataUsingEncoding:NSUTF8StringEncoding];
  if (!data) return nil;
  id object = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
  return [object isKindOfClass:[NSDictionary class]] ? (NSDictionary*)object
                                                     : nil;
}

napi_value CreateBoolean(napi_env env, bool value) {
  napi_value result;
  napi_get_boolean(env, value, &result);
  return result;
}

NSString* StringFromPayload(NSDictionary* payload,
  NSString* key,
  NSString* fallback) {
  id value = payload[key];
  return [value isKindOfClass:[NSString class]] ? (NSString*)value : fallback;
}

BOOL IsDarkPayload(NSDictionary* payload) {
  return [StringFromPayload(payload, @"appearance", @"light")
    isEqualToString:@"dark"];
}

NSRect RectFromPayload(NSDictionary* payload, NSString* key) {
  NSDictionary* rect = payload[key];
  if (![rect isKindOfClass:[NSDictionary class]]) return NSZeroRect;
  return NSMakeRect([rect[@"x"] doubleValue], [rect[@"y"] doubleValue],
    [rect[@"width"] doubleValue],
    [rect[@"height"] doubleValue]);
}

} // namespace

@class BSPasswordSavePromptSession;
NSMutableDictionary<NSString*, BSPasswordSavePromptSession*>* PromptSessions();

@interface BSFlippedView : NSView
@end

@implementation BSFlippedView
- (BOOL)isFlipped {
  return YES;
}
@end

@interface BSPasswordSavePromptOverlayView : BSFlippedView
@property(nonatomic, weak) BSPasswordSavePromptSession* session;
@property(nonatomic, strong) NSView* cardView;
@end

@interface BSPasswordSavePromptSession : NSObject
@property(nonatomic, copy) NSString* promptId;
@property(nonatomic, strong) NSPanel* panel;
@property(nonatomic, weak) NSWindow* parentWindow;
@property(nonatomic, assign) BOOL resolved;
@property(nonatomic, assign) BOOL dark;
@property(nonatomic, assign) napi_threadsafe_function tsfn;
@property(nonatomic, strong) id eventMonitor;
@property(nonatomic, strong) BSPasswordPromptOwnerObservation* ownerObservation;
- (BOOL)canAcceptInput;
- (void)resolveWithDecision:(NSString*)decision;
- (void)closeWithoutCallback;
- (void)saveClicked:(id)sender;
- (void)declineClicked:(id)sender;
- (void)neverClicked:(id)sender;
@end

@implementation BSPasswordSavePromptOverlayView

- (void)drawRect:(NSRect)dirtyRect {
  [RadiusDialogStyle::scrim(self.session.dark) setFill];
  NSRectFill(self.bounds);
}

- (void)mouseDown:(NSEvent*)event {
  if (![self.session canAcceptInput]) return;
  NSPoint point = [self convertPoint:event.locationInWindow fromView:nil];
  if (self.cardView && NSPointInRect(point, self.cardView.frame)) {
    [super mouseDown:event];
    return;
  }
  [self.session resolveWithDecision:@"decline"];
}

@end

@implementation BSPasswordSavePromptSession

- (void)dealloc {
  [self removeEventMonitor];
  [self.ownerObservation invalidate];
}

- (BOOL)canAcceptInput {
  return !self.resolved && self.panel.isVisible &&
      BSPasswordPromptOwnerIsEligible(NSApp, self.parentWindow);
}

- (void)removeEventMonitor {
  if (!self.eventMonitor) return;
  [NSEvent removeMonitor:self.eventMonitor];
  self.eventMonitor = nil;
}

- (void)resolveWithDecision:(NSString*)decision {
  if (self.resolved) return;
  self.resolved = YES;

  if (self.tsfn) {
    auto* payload = new std::string([decision ?: @"dismiss" UTF8String]);
    if (napi_call_threadsafe_function(self.tsfn, payload, napi_tsfn_blocking) != napi_ok) {
      delete payload;
    }
    // Release the session's initial TSFN ownership after its one decision.
    napi_release_threadsafe_function(self.tsfn, napi_tsfn_release);
    self.tsfn = nullptr;
  }

  [self closeWithoutCallback];
}

- (void)closeWithoutCallback {
  [self removeEventMonitor];
  [self.ownerObservation invalidate];
  self.ownerObservation = nil;
  if (self.parentWindow && self.panel) {
    [self.parentWindow removeChildWindow:self.panel];
  }
  [self.panel orderOut:nil];
  self.parentWindow = nil;
  [PromptSessions() removeObjectForKey:self.promptId];
}

- (void)saveClicked:(id)sender {
  if (![self canAcceptInput]) return;
  [self resolveWithDecision:@"save"];
}

- (void)declineClicked:(id)sender {
  if (![self canAcceptInput]) return;
  [self resolveWithDecision:@"decline"];
}

- (void)neverClicked:(id)sender {
  if (![self canAcceptInput]) return;
  [self resolveWithDecision:@"never"];
}

@end

NSMutableDictionary<NSString*, BSPasswordSavePromptSession*>* PromptSessions() {
  static NSMutableDictionary<NSString*, BSPasswordSavePromptSession*>* sessions;
  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{
    sessions = [[NSMutableDictionary alloc] init];
  });
  return sessions;
}

namespace {

struct DecisionPayload {
  std::string decision;
};

void TsfnInvokeJsCallback(napi_env env, napi_value js_callback, void* /*ctx*/,
  void* data) {
  std::unique_ptr<std::string> decision(static_cast<std::string*>(data));
  if (!env || !js_callback) return;
  napi_value undefined;
  napi_get_undefined(env, &undefined);
  napi_value arg;
  if (napi_create_string_utf8(env, decision->c_str(), decision->size(), &arg) !=
      napi_ok) {
    return;
  }
  napi_call_function(env, undefined, js_callback, 1, &arg, nullptr);
}

NSTextField* Label(NSString* text, NSFont* font, NSColor* color) {
  NSTextField* label = [[NSTextField alloc] initWithFrame:NSZeroRect];
  label.editable = NO;
  label.bezeled = NO;
  label.drawsBackground = NO;
  label.selectable = NO;
  label.font = font;
  label.textColor = color;
  label.stringValue = text ?: @"";
  label.lineBreakMode = NSLineBreakByTruncatingTail;
  label.cell.usesSingleLineMode = YES;
  return label;
}

NSView* BuildCard(BSPasswordSavePromptSession* session, NSDictionary* payload) {
  const BOOL dark = IsDarkPayload(payload);
  const BOOL isUpdate = [payload[@"isUpdate"] boolValue];
  session.dark = dark;
  const CGFloat cardWidth = RadiusDialogStyle::width;
  const CGFloat padding = RadiusDialogStyle::padding;
  const CGFloat contentWidth = cardWidth - padding * 2;
  const CGFloat titleY = RadiusDialogStyle::topPadding;
  const CGFloat detailY = titleY + 20 + 22;
  const CGFloat originY = detailY + 24;
  const CGFloat buttonY = originY + 20 + 24;
  const CGFloat buttonHeight = RadiusDialogStyle::buttonHeight;
  const CGFloat cardHeight = buttonY + buttonHeight + RadiusDialogStyle::bottomPadding;
  BSFlippedView* card =
    [[BSFlippedView alloc] initWithFrame:NSMakeRect(0, 0, cardWidth, cardHeight)];
  RadiusDialogStyle::card(card, dark);

  NSString* title = isUpdate ? @"Update this password?" : @"Save this password?";
  NSTextField* titleLabel =
    Label(title, RadiusDialogStyle::titleFont(), RadiusDialogStyle::title(dark));
  titleLabel.frame = NSMakeRect(padding, titleY, contentWidth, 20);
  [card addSubview:titleLabel];

  NSTextField* subtitle =
    Label(@"That way, it'll be auto-filled next time",
      RadiusDialogStyle::bodyFont(), RadiusDialogStyle::detail(dark));
  subtitle.frame = NSMakeRect(padding, detailY, contentWidth, 20);
  [card addSubview:subtitle];

  NSString* host = StringFromPayload(payload, @"host", @"");
  NSTextField* origin =
    Label(host, RadiusDialogStyle::bodyFont(), RadiusDialogStyle::detail(dark));
  origin.frame = NSMakeRect(padding, originY, contentWidth, 20);
  origin.toolTip = host;
  [card addSubview:origin];

  // Keep the existing three decisions, with the same controls as page dialogs.
  const CGFloat gap = 12;
  const CGFloat primaryWidth = 106;
  const CGFloat cancelWidth = 112;
  const CGFloat neverWidth = contentWidth - primaryWidth - cancelWidth - gap * 2;
  NSButton* neverButton =
    MakeRadiusDialogButton(@"Never on this site", session, @selector(neverClicked:),
      NSMakeRect(padding, buttonY, neverWidth, buttonHeight), dark, NO);
  [card addSubview:neverButton];

  NSButton* noButton = MakeRadiusDialogButton(@"No", session, @selector(declineClicked:),
    NSMakeRect(padding + neverWidth + gap, buttonY, cancelWidth, buttonHeight),
    dark, NO, @"esc");
  noButton.keyEquivalent = @"\e";
  [card addSubview:noButton];

  NSString* primaryTitle = isUpdate ? @"Update" : @"Save";
  NSButton* saveButton =
    MakeRadiusDialogButton(primaryTitle, session, @selector(saveClicked:),
      NSMakeRect(cardWidth - padding - primaryWidth, buttonY, primaryWidth, buttonHeight),
      dark, YES, @"↵");
  saveButton.keyEquivalent = @"\r";
  saveButton.keyEquivalentModifierMask = 0;
  [card addSubview:saveButton];

  return card;
}

NSRect OverlayRectInScreen(NSView* sourceView, NSDictionary* payload) {
  NSWindow* window = sourceView.window;
  if (!window) return NSZeroRect;
  NSRect overlay = RectFromPayload(payload, @"overlayRect");
  if (NSIsEmptyRect(overlay)) overlay = sourceView.bounds;
  if (!sourceView.isFlipped) {
    overlay.origin.y =
      sourceView.bounds.size.height - overlay.origin.y - overlay.size.height;
  }
  NSRect windowRect = [sourceView convertRect:overlay toView:nil];
  return [window convertRectToScreen:windowRect];
}

void InstallKeyMonitor(BSPasswordSavePromptSession* session) {
  __weak BSPasswordSavePromptSession* weakSession = session;
  session.eventMonitor = [NSEvent
    addLocalMonitorForEventsMatchingMask:NSEventMaskKeyDown
                                 handler:^NSEvent* _Nullable(NSEvent* event) {
                                   BSPasswordSavePromptSession* strongSession = weakSession;
                                   if (!strongSession || strongSession.resolved) return event;
                                   if (!BSPasswordPromptAcceptsKeyEvent(NSApp, strongSession.parentWindow,
                                         strongSession.panel, event)) return event;
                                   NSString* chars = event.charactersIgnoringModifiers ?: @"";
                                   if (event.keyCode == 53 || [chars isEqualToString:@"\e"]) {
                                     [strongSession resolveWithDecision:@"decline"];
                                     return nil;
                                   }
                                   if (event.keyCode == 36 || [chars isEqualToString:@"\r"]) {
                                     [strongSession resolveWithDecision:@"save"];
                                     return nil;
                                   }
                                   return event;
                                 }];
}

bool ShowPromptImpl(NSString* promptId,
  NSView* sourceView,
  NSDictionary* payload,
  napi_threadsafe_function tsfn) {
  if (!promptId || !sourceView || !payload) return false;
  NSWindow* parentWindow = sourceView.window;
  if (!BSPasswordPromptOwnerIsEligible(NSApp, parentWindow)) return false;

  BSPasswordSavePromptSession* existing = PromptSessions()[promptId];
  if (existing) {
    [existing resolveWithDecision:@"dismiss"];
  }

  NSRect overlayScreenRect = OverlayRectInScreen(sourceView, payload);
  if (NSIsEmptyRect(overlayScreenRect)) return false;

  BSPasswordSavePromptSession* session =
    [[BSPasswordSavePromptSession alloc] init];
  session.promptId = promptId;
  session.parentWindow = parentWindow;
  session.tsfn = tsfn;

  NSPanel* panel = [[NSPanel alloc]
    initWithContentRect:overlayScreenRect
              styleMask:NSWindowStyleMaskBorderless |
                        NSWindowStyleMaskNonactivatingPanel
                backing:NSBackingStoreBuffered
                  defer:NO];
  panel.opaque = NO;
  panel.backgroundColor = NSColor.clearColor;
  panel.hasShadow = NO;
  panel.movable = NO;
  // Defense in depth; owner observers resolve and dispose rather than resume.
  panel.hidesOnDeactivate = YES;
  panel.releasedWhenClosed = NO;
  panel.level = NSPopUpMenuWindowLevel;
  panel.collectionBehavior =
    NSWindowCollectionBehaviorTransient |
    NSWindowCollectionBehaviorIgnoresCycle |
    NSWindowCollectionBehaviorFullScreenAuxiliary;

  BSPasswordSavePromptOverlayView* root =
    [[BSPasswordSavePromptOverlayView alloc]
      initWithFrame:NSMakeRect(0, 0, overlayScreenRect.size.width,
                      overlayScreenRect.size.height)];
  root.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
  root.session = session;

  NSView* card = BuildCard(session, payload);
  NSRect cardFrame = card.frame;
  cardFrame.origin.x = floor((overlayScreenRect.size.width - cardFrame.size.width) / 2.0);
  cardFrame.origin.y = floor((overlayScreenRect.size.height - cardFrame.size.height) / 2.0);
  card.frame = cardFrame;
  root.cardView = card;
  [root addSubview:card];

  panel.contentView = root;
  session.panel = panel;
  PromptSessions()[promptId] = session;

  __weak BSPasswordSavePromptSession* weakSession = session;
  session.ownerObservation = [[BSPasswordPromptOwnerObservation alloc]
      initWithParent:parentWindow application:NSApp
              center:NSNotificationCenter.defaultCenter
         onDeparture:^{ [weakSession resolveWithDecision:@"dismiss"]; }];
  InstallKeyMonitor(session);
  [parentWindow addChildWindow:panel ordered:NSWindowAbove];
  // AppKit can re-enter owner observers while attaching the child. A resolved
  // session must never be ordered front again after its dismissal callback.
  if (session.resolved || !BSPasswordPromptOwnerIsEligible(NSApp, parentWindow)) {
    [session resolveWithDecision:@"dismiss"];
    return true;  // The session already owns (and releases) the callback.
  }
  [panel orderFront:nil];
  return true;
}

bool HidePromptImpl(NSString* promptId) {
  BSPasswordSavePromptSession* session = PromptSessions()[promptId];
  if (!session) return false;
  [session resolveWithDecision:@"dismiss"];
  return true;
}

napi_value ShowPasswordSavePrompt(napi_env env, napi_callback_info info) {
  size_t argc = 4;
  napi_value args[4];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 4) return CreateBoolean(env, false);

  NSString* promptId = GetStringArgument(env, args[0]);
  NSView* sourceView = SourceViewFromHandleBuffer(env, args[1]);
  NSString* payloadJson = GetStringArgument(env, args[2]);
  NSDictionary* payload = ParseJsonPayload(payloadJson);

  napi_value resourceName;
  napi_create_string_utf8(env, "PasswordSavePromptDecision", NAPI_AUTO_LENGTH,
    &resourceName);
  napi_threadsafe_function tsfn = nullptr;
  if (napi_create_threadsafe_function(env, args[3], nullptr, resourceName, 0, 1,
        nullptr, nullptr, nullptr,
        &TsfnInvokeJsCallback, &tsfn) != napi_ok) {
    return CreateBoolean(env, false);
  }
  napi_unref_threadsafe_function(env, tsfn);

  __block bool result = false;
  if ([NSThread isMainThread]) {
    @autoreleasepool {
      result = ShowPromptImpl(promptId, sourceView, payload, tsfn);
    }
  } else {
    dispatch_sync(dispatch_get_main_queue(), ^{
      @autoreleasepool {
        result = ShowPromptImpl(promptId, sourceView, payload, tsfn);
      }
    });
  }
  if (!result) napi_release_threadsafe_function(tsfn, napi_tsfn_release);
  return CreateBoolean(env, result);
}

napi_value HidePasswordSavePrompt(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 1) return CreateBoolean(env, false);

  NSString* promptId = GetStringArgument(env, args[0]);
  __block bool result = false;
  if ([NSThread isMainThread]) {
    @autoreleasepool {
      result = HidePromptImpl(promptId);
    }
  } else {
    dispatch_sync(dispatch_get_main_queue(), ^{
      @autoreleasepool {
        result = HidePromptImpl(promptId);
      }
    });
  }
  return CreateBoolean(env, result);
}

napi_value Init(napi_env env, napi_value exports) {
  napi_property_descriptor properties[] = {
    {"showPasswordSavePrompt", nullptr, ShowPasswordSavePrompt, nullptr,
      nullptr, nullptr, napi_default, nullptr},
    {"hidePasswordSavePrompt", nullptr, HidePasswordSavePrompt, nullptr,
      nullptr, nullptr, napi_default, nullptr},
  };
  napi_define_properties(env, exports,
    sizeof(properties) / sizeof(properties[0]),
    properties);
  return exports;
}

} // namespace

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
