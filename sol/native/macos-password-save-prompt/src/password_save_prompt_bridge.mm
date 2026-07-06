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

#include <node_api.h>
#include <memory>
#include <string>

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

NSColor* ColorRGB(int red, int green, int blue, CGFloat alpha = 1.0) {
  return [NSColor colorWithSRGBRed:red / 255.0
                             green:green / 255.0
                              blue:blue / 255.0
                             alpha:alpha];
}

NSColor* CardBackground(BOOL dark) {
  return dark ? ColorRGB(28, 29, 32, 0.98) : ColorRGB(255, 255, 255, 0.98);
}

NSColor* TitleColor(BOOL dark) {
  return dark ? ColorRGB(248, 250, 252) : ColorRGB(32, 33, 36);
}

NSColor* BodyColor(BOOL dark) {
  return dark ? ColorRGB(215, 218, 224) : ColorRGB(60, 64, 67);
}

NSColor* MutedColor(BOOL dark) {
  return dark ? ColorRGB(168, 173, 182) : ColorRGB(107, 112, 120);
}

NSColor* SecondaryButtonBackground(BOOL dark) {
  return dark ? [NSColor.whiteColor colorWithAlphaComponent:0.10]
              : ColorRGB(241, 243, 244);
}

NSColor* SecondaryButtonText(BOOL dark) {
  return dark ? ColorRGB(243, 244, 246) : ColorRGB(48, 49, 52);
}

NSColor* PrimaryButtonBackground(BOOL dark) {
  return dark ? ColorRGB(248, 250, 252) : ColorRGB(32, 33, 36);
}

NSColor* PrimaryButtonText(BOOL dark) {
  return dark ? ColorRGB(17, 24, 39) : NSColor.whiteColor;
}

NSString* SettingsAssetPath(NSString* relativePath) {
  NSArray<NSString*>* roots = @[
    [[[NSFileManager defaultManager] currentDirectoryPath]
        stringByAppendingPathComponent:@"assets"],
    [[NSBundle.mainBundle resourcePath] stringByAppendingPathComponent:@"assets"],
  ];

  for (NSString* root in roots) {
    NSString* path = [root stringByAppendingPathComponent:relativePath];
    if ([[NSFileManager defaultManager] fileExistsAtPath:path]) return path;
  }

  return nil;
}

NSImage* SettingsAssetImage(NSString* relativePath) {
  NSString* path = SettingsAssetPath(relativePath);
  return path ? [[NSImage alloc] initWithContentsOfFile:path] : nil;
}

NSImage* ReturnArrowImage() {
  NSImage* image = SettingsAssetImage(@"settings/buttons/return-arrow.svg");
  if (!image) return nil;
  [image setTemplate:YES];
  image.size = NSMakeSize(15.0, 15.0);
  return image;
}

NSAttributedString* ButtonTitle(NSString* title,
                                NSColor* color,
                                CGFloat fontSize,
                                NSFontWeight fontWeight) {
  return [[NSAttributedString alloc]
      initWithString:title ?: @""
          attributes:@{
            NSForegroundColorAttributeName : color,
            NSFontAttributeName :
                [NSFont systemFontOfSize:fontSize weight:fontWeight],
          }];
}

}  // namespace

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
@property(nonatomic, assign) napi_threadsafe_function tsfn;
@property(nonatomic, strong) id eventMonitor;
- (void)resolveWithDecision:(NSString*)decision;
- (void)closeWithoutCallback;
- (void)saveClicked:(id)sender;
- (void)declineClicked:(id)sender;
- (void)neverClicked:(id)sender;
@end

@implementation BSPasswordSavePromptOverlayView

- (void)drawRect:(NSRect)dirtyRect {
  [ColorRGB(0, 0, 0, 0.36) setFill];
  NSRectFill(self.bounds);
}

- (void)mouseDown:(NSEvent*)event {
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
    napi_acquire_threadsafe_function(self.tsfn);
    napi_call_threadsafe_function(self.tsfn, payload, napi_tsfn_blocking);
    napi_release_threadsafe_function(self.tsfn, napi_tsfn_release);
    self.tsfn = nullptr;
  }

  [self closeWithoutCallback];
}

- (void)closeWithoutCallback {
  [self removeEventMonitor];
  if (self.parentWindow && self.panel) {
    [self.parentWindow removeChildWindow:self.panel];
  }
  [self.panel orderOut:nil];
  self.parentWindow = nil;
  [PromptSessions() removeObjectForKey:self.promptId];
}

- (void)saveClicked:(id)sender {
  [self resolveWithDecision:@"save"];
}

- (void)declineClicked:(id)sender {
  [self resolveWithDecision:@"decline"];
}

- (void)neverClicked:(id)sender {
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

NSButton* Button(NSString* title,
                 id target,
                 SEL action,
                 NSRect frame,
                 NSColor* fill,
                 NSColor* textColor,
                 BOOL primary) {
  NSButton* button = [NSButton buttonWithTitle:title target:target action:action];
  button.bordered = NO;
  button.focusRingType = NSFocusRingTypeNone;
  button.font = [NSFont systemFontOfSize:(primary ? 15.0 : 13.5)
                                  weight:(primary ? NSFontWeightSemibold
                                                  : NSFontWeightMedium)];
  button.wantsLayer = YES;
  button.layer.backgroundColor = fill.CGColor;
  button.layer.cornerRadius = 10.0;
  button.layer.masksToBounds = YES;
  if (@available(macOS 10.15, *)) {
    button.layer.cornerCurve = kCACornerCurveContinuous;
  }
  button.contentTintColor = textColor;
  button.attributedTitle = ButtonTitle(title, textColor,
                                       primary ? 15.0 : 13.5,
                                       primary ? NSFontWeightSemibold
                                               : NSFontWeightMedium);
  if (primary) {
    NSImage* returnArrow = ReturnArrowImage();
    if (returnArrow) {
      button.image = returnArrow;
      button.imagePosition = NSImageRight;
      button.imageScaling = NSImageScaleProportionallyDown;
      if ([button respondsToSelector:@selector(setImageHugsTitle:)]) {
        button.imageHugsTitle = YES;
      }
    }
  }
  button.frame = frame;
  if ([button.cell respondsToSelector:@selector(setLineBreakMode:)]) {
    button.cell.lineBreakMode = NSLineBreakByTruncatingTail;
  }
  return button;
}

NSView* BuildCard(BSPasswordSavePromptSession* session, NSDictionary* payload) {
  const BOOL dark = IsDarkPayload(payload);
  const BOOL isUpdate = [payload[@"isUpdate"] boolValue];
  const CGFloat cardWidth = 455.0;
  const CGFloat cardHeight = 206.0;
  BSFlippedView* card =
      [[BSFlippedView alloc] initWithFrame:NSMakeRect(0, 0, cardWidth, cardHeight)];
  card.wantsLayer = YES;
  card.layer.backgroundColor = CardBackground(dark).CGColor;
  card.layer.cornerRadius = 12.0;
  card.layer.borderColor =
      (dark ? [[NSColor whiteColor] colorWithAlphaComponent:0.10]
            : ColorRGB(220, 219, 226))
          .CGColor;
  card.layer.borderWidth = 0.5;
  if (@available(macOS 10.15, *)) {
    card.layer.cornerCurve = kCACornerCurveContinuous;
  }
  card.layer.shadowColor = NSColor.blackColor.CGColor;
  card.layer.shadowOpacity = dark ? 0.48 : 0.20;
  card.layer.shadowRadius = 30.0;
  card.layer.shadowOffset = NSMakeSize(0, -12);

  NSView* iconCircle = [[NSView alloc] initWithFrame:NSMakeRect(28, 28, 36, 36)];
  iconCircle.wantsLayer = YES;
  iconCircle.layer.cornerRadius = 9.0;
  iconCircle.layer.backgroundColor =
      (dark ? [NSColor.whiteColor colorWithAlphaComponent:0.10]
            : ColorRGB(238, 240, 243))
          .CGColor;
  iconCircle.layer.masksToBounds = YES;

  NSImageView* icon = [[NSImageView alloc] initWithFrame:NSMakeRect(9, 9, 18, 18)];
  icon.imageScaling = NSImageScaleProportionallyUpOrDown;
  if (@available(macOS 11.0, *)) {
    NSImage* image = [NSImage imageWithSystemSymbolName:@"key.fill"
                               accessibilityDescription:nil];
    icon.image = [image imageWithSymbolConfiguration:
                            [NSImageSymbolConfiguration
                                configurationWithPointSize:16
                                                    weight:NSFontWeightSemibold]];
  }
  icon.contentTintColor = dark ? ColorRGB(243, 244, 246) : ColorRGB(52, 54, 58);
  [iconCircle addSubview:icon];
  [card addSubview:iconCircle];

  NSString* title = isUpdate ? @"Update this password?" : @"Save this password?";
  NSTextField* titleLabel =
      Label(title, [NSFont systemFontOfSize:15.5 weight:NSFontWeightBold],
            TitleColor(dark));
  titleLabel.frame = NSMakeRect(82, 28, 345, 22);
  [card addSubview:titleLabel];

  NSTextField* subtitle =
      Label(@"That way, it'll be auto-filled next time",
            [NSFont systemFontOfSize:13.5 weight:NSFontWeightSemibold],
            BodyColor(dark));
  subtitle.frame = NSMakeRect(82, 56, 345, 18);
  [card addSubview:subtitle];

  NSString* host = StringFromPayload(payload, @"host", @"");
  NSTextField* origin =
      Label(host, [NSFont systemFontOfSize:13 weight:NSFontWeightMedium],
            MutedColor(dark));
  origin.frame = NSMakeRect(82, 80, 345, 18);
  [card addSubview:origin];

  const CGFloat buttonY = 148.0;
  NSButton* neverButton =
      Button(@"Never on this site", session, @selector(neverClicked:),
             NSMakeRect(65, buttonY, 166, 34), SecondaryButtonBackground(dark),
             SecondaryButtonText(dark), NO);
  [card addSubview:neverButton];

  NSButton* noButton = Button(@"No", session, @selector(declineClicked:),
                              NSMakeRect(241, buttonY, 64, 34),
                              SecondaryButtonBackground(dark),
                              SecondaryButtonText(dark), NO);
  noButton.keyEquivalent = @"\e";
  [card addSubview:noButton];

  NSString* primaryTitle = isUpdate ? @"Update" : @"Save";
  NSButton* saveButton =
      Button(primaryTitle, session, @selector(saveClicked:),
             NSMakeRect(315, buttonY, 112, 34), PrimaryButtonBackground(dark),
             PrimaryButtonText(dark), YES);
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
  if (!parentWindow) return false;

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
  panel.hidesOnDeactivate = NO;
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

  InstallKeyMonitor(session);
  [parentWindow addChildWindow:panel ordered:NSWindowAbove];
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

}  // namespace

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
