#import <AppKit/AppKit.h>
#import <QuartzCore/QuartzCore.h>

#include <node_api.h>

#include <cstring>
#include <memory>
#include <string>

constexpr CGFloat kSidebarWidth = 248.0;
constexpr CGFloat kToolbarHeight = 52.0;
constexpr CGFloat kSidebarHeaderHeight = 62.0;
constexpr CGFloat kSidebarInset = 8.0;
constexpr CGFloat kTabRowHeight = 34.0;
constexpr CGFloat kTabRowSpacing = 4.0;

@class RadiusNativeBrowserShellController;

NSMutableDictionary<NSString*, RadiusNativeBrowserShellController*>* Shells() {
  static NSMutableDictionary<NSString*, RadiusNativeBrowserShellController*>* shells;
  static dispatch_once_t once_token;
  dispatch_once(&once_token, ^{
    shells = [NSMutableDictionary dictionary];
  });
  return shells;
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

NSString* StringArgument(napi_env env, napi_value value) {
  size_t length = 0;
  if (napi_get_value_string_utf8(env, value, nullptr, 0, &length) != napi_ok) {
    return @"";
  }
  std::string buffer(length + 1, '\0');
  if (napi_get_value_string_utf8(env, value, buffer.data(), buffer.size(),
        &length) != napi_ok) {
    return @"";
  }
  return [[NSString alloc] initWithBytes:buffer.data()
                                  length:length
                                encoding:NSUTF8StringEncoding]
           ?: @"";
}

napi_value BooleanValue(napi_env env, bool value) {
  napi_value result;
  napi_get_boolean(env, value, &result);
  return result;
}

NSDictionary* ParsePayload(NSString* json) {
  NSData* data = [json dataUsingEncoding:NSUTF8StringEncoding];
  if (!data) return @{};
  id value = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
  return [value isKindOfClass:[NSDictionary class]] ? value : @{};
}

NSColor* ColorFromHex(NSString* value, NSColor* fallback) {
  NSString* hex = [[value ?: @"" stringByTrimmingCharactersInSet:
      [NSCharacterSet whitespaceAndNewlineCharacterSet]] uppercaseString];
  if ([hex hasPrefix:@"#"]) hex = [hex substringFromIndex:1];
  if (hex.length != 6) return fallback;
  unsigned int rgb = 0;
  if (![[NSScanner scannerWithString:hex] scanHexInt:&rgb]) return fallback;
  return [NSColor colorWithSRGBRed:((rgb >> 16) & 0xff) / 255.0
                             green:((rgb >> 8) & 0xff) / 255.0
                              blue:(rgb & 0xff) / 255.0
                             alpha:1.0];
}

NSButton* SymbolButton(NSString* symbol, NSString* label) {
  NSButton* button = [NSButton buttonWithImage:
      [NSImage imageWithSystemSymbolName:symbol
                accessibilityDescription:label]
                                        target:nil
                                        action:nil];
  button.bordered = NO;
  button.imagePosition = NSImageOnly;
  button.toolTip = label;
  button.accessibilityLabel = label;
  button.translatesAutoresizingMaskIntoConstraints = NO;
  [button.widthAnchor constraintEqualToConstant:30.0].active = YES;
  [button.heightAnchor constraintEqualToConstant:30.0].active = YES;
  return button;
}

@interface RadiusNativeShellMaterialView : NSVisualEffectView
@end

@implementation RadiusNativeShellMaterialView
- (BOOL)isFlipped {
  return YES;
}

- (BOOL)mouseDownCanMoveWindow {
  return YES;
}
@end

@interface RadiusNativeShellRootView : NSView
@end

@implementation RadiusNativeShellRootView
- (NSView*)hitTest:(NSPoint)point {
  NSView* hit = [super hitTest:point];
  return hit == self ? nil : hit;
}
@end

@interface RadiusNativeShellDocumentView : NSView
@end

@implementation RadiusNativeShellDocumentView
- (BOOL)isFlipped {
  return YES;
}
@end

@interface RadiusNativeShellTabRow : NSView
@property(nonatomic, assign) NSInteger tabId;
@property(nonatomic, strong) NSButton* titleButton;
@property(nonatomic, strong) NSButton* closeButton;
@property(nonatomic, assign) BOOL active;
@end

@implementation RadiusNativeShellTabRow {
  NSTrackingArea* tracking_area_;
}

- (BOOL)isFlipped {
  return YES;
}

- (void)updateTrackingAreas {
  if (tracking_area_) [self removeTrackingArea:tracking_area_];
  tracking_area_ = [[NSTrackingArea alloc]
    initWithRect:self.bounds
         options:NSTrackingMouseEnteredAndExited | NSTrackingActiveInKeyWindow |
                 NSTrackingInVisibleRect
           owner:self
        userInfo:nil];
  [self addTrackingArea:tracking_area_];
  [super updateTrackingAreas];
}

- (void)mouseEntered:(NSEvent*)event {
  self.closeButton.hidden = NO;
}

- (void)mouseExited:(NSEvent*)event {
  self.closeButton.hidden = !self.active;
}

@end

struct IntentPayload {
  std::string json;
};

void InvokeIntentCallback(napi_env env,
  napi_value js_callback,
  void* /*context*/,
  void* data) {
  std::unique_ptr<IntentPayload> payload(static_cast<IntentPayload*>(data));
  if (!env || !js_callback || !payload) return;
  napi_value undefined;
  napi_get_undefined(env, &undefined);
  napi_value value;
  if (napi_create_string_utf8(env, payload->json.c_str(), payload->json.size(),
        &value) != napi_ok) {
    return;
  }
  napi_call_function(env, undefined, js_callback, 1, &value, nullptr);
}

@interface RadiusNativeBrowserShellController : NSObject <NSSearchFieldDelegate>
@property(nonatomic, copy) NSString* shellId;
@property(nonatomic, weak) NSWindow* parentWindow;
@property(nonatomic, strong) NSView* rootView;
@property(nonatomic, strong) RadiusNativeShellMaterialView* sidebarView;
@property(nonatomic, strong) RadiusNativeShellMaterialView* toolbarView;
@property(nonatomic, strong) NSTextField* profileLabel;
@property(nonatomic, strong) NSScrollView* tabScrollView;
@property(nonatomic, strong) NSView* tabDocumentView;
@property(nonatomic, strong) NSSearchField* addressField;
@property(nonatomic, strong) NSButton* backButton;
@property(nonatomic, strong) NSButton* forwardButton;
@property(nonatomic, strong) NSButton* reloadButton;
@property(nonatomic, strong) NSButton* addTabButton;
@property(nonatomic, assign) BOOL loading;
@property(nonatomic, assign) napi_threadsafe_function intentTsfn;
- (void)dispatchAction:(NSString*)action
                 tabId:(NSNumber*)tabId
                 value:(NSString*)value;
- (BOOL)attachToSourceView:(NSView*)sourceView
                   payload:(NSDictionary*)payload
                intentTsfn:(napi_threadsafe_function)intentTsfn;
- (void)updateWithPayload:(NSDictionary*)payload;
- (void)detach;
@end

@implementation RadiusNativeBrowserShellController

- (void)dispatchAction:(NSString*)action
                 tabId:(NSNumber*)tabId
                 value:(NSString*)value {
  if (!self.intentTsfn || !self.shellId.length || !action.length) return;
  NSMutableDictionary* payload = [@{
    @"shellId" : self.shellId,
    @"action" : action,
  } mutableCopy];
  if (tabId) payload[@"tabId"] = tabId;
  if (value) payload[@"value"] = value;
  NSData* data = [NSJSONSerialization dataWithJSONObject:payload options:0 error:nil];
  if (!data) return;
  NSString* json = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
  if (!json) return;
  auto* intent = new IntentPayload{std::string(json.UTF8String ?: "")};
  if (napi_acquire_threadsafe_function(self.intentTsfn) != napi_ok) {
    delete intent;
    return;
  }
  napi_status status = napi_call_threadsafe_function(
    self.intentTsfn, intent, napi_tsfn_nonblocking);
  napi_release_threadsafe_function(self.intentTsfn, napi_tsfn_release);
  if (status != napi_ok) delete intent;
}

- (void)activateTab:(NSButton*)sender {
  [self dispatchAction:@"activate-tab" tabId:@(sender.tag) value:nil];
}

- (void)closeTab:(NSButton*)sender {
  [self dispatchAction:@"close-tab" tabId:@(sender.tag) value:nil];
}

- (void)newTab:(id)sender {
  [self dispatchAction:@"new-tab" tabId:nil value:nil];
  [self.parentWindow makeFirstResponder:self.addressField];
  [self.addressField selectText:nil];
}

- (void)goBack:(id)sender {
  [self dispatchAction:@"go-back" tabId:nil value:nil];
}

- (void)goForward:(id)sender {
  [self dispatchAction:@"go-forward" tabId:nil value:nil];
}

- (void)reload:(id)sender {
  [self dispatchAction:self.loading ? @"stop" : @"reload"
                 tabId:nil
                 value:nil];
}

- (void)navigate:(id)sender {
  [self dispatchAction:@"navigate"
                 tabId:nil
                 value:self.addressField.stringValue ?: @""];
}

- (BOOL)control:(NSControl*)control
             textView:(NSTextView*)textView
  doCommandBySelector:(SEL)commandSelector {
  if (control == self.addressField && commandSelector == @selector(cancelOperation:)) {
    [self.parentWindow makeFirstResponder:nil];
    return YES;
  }
  return NO;
}

- (void)parentWindowWillClose:(NSNotification*)notification {
  [self detach];
  if (self.shellId.length && Shells()[self.shellId] == self) {
    [Shells() removeObjectForKey:self.shellId];
  }
}

- (BOOL)attachToSourceView:(NSView*)sourceView
                   payload:(NSDictionary*)payload
                intentTsfn:(napi_threadsafe_function)intentTsfn {
  NSWindow* window = sourceView.window;
  NSView* container = window.contentView;
  if (!window || !container || NSIsEmptyRect(container.bounds)) return NO;

  self.parentWindow = window;
  self.intentTsfn = intentTsfn;

  RadiusNativeShellRootView* root =
    [[RadiusNativeShellRootView alloc] initWithFrame:container.bounds];
  root.wantsLayer = YES;
  root.layer.backgroundColor = NSColor.clearColor.CGColor;
  root.layer.zPosition = 2000;
  root.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
  root.accessibilityElement = YES;
  root.accessibilityRole = NSAccessibilityGroupRole;
  root.accessibilityLabel = @"Radius browser chrome";
  root.accessibilityParent = window;
  [container addSubview:root positioned:NSWindowAbove relativeTo:nil];
  NSMutableArray* windowAccessibilityChildren =
    [window.accessibilityChildren mutableCopy] ?: [NSMutableArray array];
  if (![windowAccessibilityChildren containsObject:root]) {
    [windowAccessibilityChildren insertObject:root atIndex:0];
    window.accessibilityChildren = windowAccessibilityChildren;
  }
  self.rootView = root;

  RadiusNativeShellMaterialView* sidebar = [[RadiusNativeShellMaterialView alloc] initWithFrame:NSZeroRect];
  sidebar.material = NSVisualEffectMaterialSidebar;
  sidebar.blendingMode = NSVisualEffectBlendingModeBehindWindow;
  sidebar.state = NSVisualEffectStateFollowsWindowActiveState;
  sidebar.accessibilityElement = YES;
  sidebar.accessibilityRole = NSAccessibilityGroupRole;
  sidebar.accessibilityLabel = @"Tabs sidebar";
  sidebar.translatesAutoresizingMaskIntoConstraints = NO;
  [root addSubview:sidebar];
  self.sidebarView = sidebar;

  RadiusNativeShellMaterialView* toolbar = [[RadiusNativeShellMaterialView alloc] initWithFrame:NSZeroRect];
  toolbar.material = NSVisualEffectMaterialHeaderView;
  toolbar.blendingMode = NSVisualEffectBlendingModeBehindWindow;
  toolbar.state = NSVisualEffectStateFollowsWindowActiveState;
  toolbar.accessibilityElement = YES;
  toolbar.accessibilityRole = NSAccessibilityToolbarRole;
  toolbar.accessibilityLabel = @"Browser toolbar";
  toolbar.translatesAutoresizingMaskIntoConstraints = NO;
  [root addSubview:toolbar];
  self.toolbarView = toolbar;

  [NSLayoutConstraint activateConstraints:@[
    [sidebar.leadingAnchor constraintEqualToAnchor:root.leadingAnchor],
    [sidebar.topAnchor constraintEqualToAnchor:root.topAnchor],
    [sidebar.bottomAnchor constraintEqualToAnchor:root.bottomAnchor],
    [sidebar.widthAnchor constraintEqualToConstant:kSidebarWidth],
    [toolbar.leadingAnchor constraintEqualToAnchor:sidebar.trailingAnchor],
    [toolbar.trailingAnchor constraintEqualToAnchor:root.trailingAnchor],
    [toolbar.topAnchor constraintEqualToAnchor:root.topAnchor],
    [toolbar.heightAnchor constraintEqualToConstant:kToolbarHeight],
  ]];

  NSTextField* profile = [NSTextField labelWithString:@"Profile"];
  profile.font = [NSFont systemFontOfSize:13.0 weight:NSFontWeightSemibold];
  profile.lineBreakMode = NSLineBreakByTruncatingTail;
  profile.translatesAutoresizingMaskIntoConstraints = NO;
  [sidebar addSubview:profile];
  self.profileLabel = profile;

  NSButton* newTab = SymbolButton(@"plus", @"New Tab");
  newTab.target = self;
  newTab.action = @selector(newTab:);
  [sidebar addSubview:newTab];
  self.addTabButton = newTab;

  NSScrollView* scroll = [[NSScrollView alloc] initWithFrame:NSZeroRect];
  scroll.drawsBackground = NO;
  scroll.borderType = NSNoBorder;
  scroll.hasVerticalScroller = YES;
  scroll.autohidesScrollers = YES;
  scroll.scrollerStyle = NSScrollerStyleOverlay;
  scroll.translatesAutoresizingMaskIntoConstraints = NO;
  RadiusNativeShellDocumentView* document = [[RadiusNativeShellDocumentView alloc]
    initWithFrame:NSMakeRect(0, 0, kSidebarWidth - kSidebarInset * 2, 1)];
  scroll.documentView = document;
  [sidebar addSubview:scroll];
  self.tabScrollView = scroll;
  self.tabDocumentView = document;

  [NSLayoutConstraint activateConstraints:@[
    [profile.leadingAnchor constraintEqualToAnchor:sidebar.leadingAnchor
                                          constant:72.0],
    [profile.centerYAnchor constraintEqualToAnchor:sidebar.topAnchor
                                          constant:34.0],
    [profile.trailingAnchor constraintLessThanOrEqualToAnchor:newTab.leadingAnchor
                                                     constant:-8.0],
    [newTab.trailingAnchor constraintEqualToAnchor:sidebar.trailingAnchor
                                          constant:-10.0],
    [newTab.centerYAnchor constraintEqualToAnchor:profile.centerYAnchor],
    [scroll.leadingAnchor constraintEqualToAnchor:sidebar.leadingAnchor
                                         constant:kSidebarInset],
    [scroll.trailingAnchor constraintEqualToAnchor:sidebar.trailingAnchor
                                          constant:-kSidebarInset],
    [scroll.topAnchor constraintEqualToAnchor:sidebar.topAnchor
                                     constant:kSidebarHeaderHeight],
    [scroll.bottomAnchor constraintEqualToAnchor:sidebar.bottomAnchor
                                        constant:-kSidebarInset],
  ]];

  self.backButton = SymbolButton(@"chevron.left", @"Back");
  self.forwardButton = SymbolButton(@"chevron.right", @"Forward");
  self.reloadButton = SymbolButton(@"arrow.clockwise", @"Reload");
  self.backButton.target = self;
  self.backButton.action = @selector(goBack:);
  self.forwardButton.target = self;
  self.forwardButton.action = @selector(goForward:);
  self.reloadButton.target = self;
  self.reloadButton.action = @selector(reload:);

  NSSearchField* address = [[NSSearchField alloc] initWithFrame:NSZeroRect];
  address.placeholderString = @"Search or enter address";
  address.font = [NSFont systemFontOfSize:13.0];
  address.focusRingType = NSFocusRingTypeDefault;
  address.target = self;
  address.action = @selector(navigate:);
  address.delegate = self;
  address.translatesAutoresizingMaskIntoConstraints = NO;
  self.addressField = address;

  for (NSView* view in @[ self.backButton, self.forwardButton,
         self.reloadButton, address ]) {
    [toolbar addSubview:view];
  }
  [NSLayoutConstraint activateConstraints:@[
    [self.backButton.leadingAnchor constraintEqualToAnchor:toolbar.leadingAnchor
                                                  constant:12.0],
    [self.backButton.centerYAnchor constraintEqualToAnchor:toolbar.centerYAnchor
                                                  constant:4.0],
    [self.forwardButton.leadingAnchor constraintEqualToAnchor:self.backButton.trailingAnchor
                                                     constant:2.0],
    [self.forwardButton.centerYAnchor constraintEqualToAnchor:self.backButton.centerYAnchor],
    [self.reloadButton.leadingAnchor constraintEqualToAnchor:self.forwardButton.trailingAnchor
                                                    constant:2.0],
    [self.reloadButton.centerYAnchor constraintEqualToAnchor:self.backButton.centerYAnchor],
    [address.leadingAnchor constraintEqualToAnchor:self.reloadButton.trailingAnchor
                                          constant:10.0],
    [address.trailingAnchor constraintEqualToAnchor:toolbar.trailingAnchor
                                           constant:-14.0],
    [address.centerYAnchor constraintEqualToAnchor:self.backButton.centerYAnchor],
    [address.heightAnchor constraintEqualToConstant:30.0],
  ]];

  root.accessibilityChildren = @[ sidebar, toolbar ];
  sidebar.accessibilityParent = root;
  sidebar.accessibilityChildren = @[ profile, newTab, scroll ];
  toolbar.accessibilityParent = root;
  toolbar.accessibilityChildren = @[
    self.backButton, self.forwardButton, self.reloadButton, address
  ];

  [[NSNotificationCenter defaultCenter] addObserver:self
                                           selector:@selector(parentWindowWillClose:)
                                               name:NSWindowWillCloseNotification
                                             object:window];
  [self updateWithPayload:payload];
  return YES;
}

- (void)rebuildTabs:(NSArray*)tabs accentColor:(NSColor*)accentColor dark:(BOOL)dark {
  for (NSView* view in [self.tabDocumentView.subviews copy]) {
    [view removeFromSuperview];
  }
  CGFloat width = kSidebarWidth - kSidebarInset * 2;
  CGFloat y = 0.0;
  NSMutableArray* accessibilityRows = [NSMutableArray array];
  for (id rawTab in tabs) {
    if (![rawTab isKindOfClass:[NSDictionary class]]) continue;
    NSDictionary* tab = rawTab;
    NSInteger tabId = [tab[@"tabId"] integerValue];
    if (tabId <= 0) continue;
    BOOL active = [tab[@"active"] boolValue];
    BOOL pinned = [tab[@"pinned"] boolValue];
    NSString* title = [tab[@"title"] isKindOfClass:[NSString class]] &&
                          [tab[@"title"] length] > 0
                        ? tab[@"title"]
                        : @"New Tab";

    RadiusNativeShellTabRow* row = [[RadiusNativeShellTabRow alloc]
      initWithFrame:NSMakeRect(0, y, width, kTabRowHeight)];
    row.tabId = tabId;
    row.active = active;
    row.wantsLayer = YES;
    row.accessibilityElement = YES;
    row.accessibilityRole = NSAccessibilityGroupRole;
    row.accessibilityLabel = title;
    row.layer.cornerRadius = 8.0;
    row.layer.backgroundColor = active
                                  ? [accentColor colorWithAlphaComponent:dark ? 0.28 : 0.18].CGColor
                                  : NSColor.clearColor.CGColor;

    NSButton* titleButton = [NSButton buttonWithTitle:title
                                               target:self
                                               action:@selector(activateTab:)];
    titleButton.tag = tabId;
    titleButton.bordered = NO;
    titleButton.alignment = NSTextAlignmentLeft;
    titleButton.font = [NSFont systemFontOfSize:13.0
                                         weight:active ? NSFontWeightMedium : NSFontWeightRegular];
    titleButton.image = [NSImage imageWithSystemSymbolName:pinned ? @"pin.fill" : @"globe"
                                  accessibilityDescription:nil];
    titleButton.imagePosition = NSImageLeading;
    titleButton.imageHugsTitle = YES;
    titleButton.contentTintColor = active ? NSColor.labelColor : NSColor.secondaryLabelColor;
    titleButton.toolTip = title;
    titleButton.accessibilityLabel = title;
    titleButton.translatesAutoresizingMaskIntoConstraints = NO;
    titleButton.cell.lineBreakMode = NSLineBreakByTruncatingTail;
    [row addSubview:titleButton];
    row.titleButton = titleButton;

    NSButton* close = SymbolButton(@"xmark", @"Close Tab");
    close.tag = tabId;
    close.target = self;
    close.action = @selector(closeTab:);
    close.hidden = !active;
    [row addSubview:close];
    row.closeButton = close;

    [NSLayoutConstraint activateConstraints:@[
      [titleButton.leadingAnchor constraintEqualToAnchor:row.leadingAnchor
                                                constant:8.0],
      [titleButton.trailingAnchor constraintEqualToAnchor:close.leadingAnchor
                                                 constant:-2.0],
      [titleButton.topAnchor constraintEqualToAnchor:row.topAnchor],
      [titleButton.bottomAnchor constraintEqualToAnchor:row.bottomAnchor],
      [close.trailingAnchor constraintEqualToAnchor:row.trailingAnchor
                                           constant:-2.0],
      [close.centerYAnchor constraintEqualToAnchor:row.centerYAnchor],
    ]];
    [self.tabDocumentView addSubview:row];
    row.accessibilityParent = self.tabDocumentView;
    row.accessibilityChildren = @[ titleButton, close ];
    [accessibilityRows addObject:row];
    y += kTabRowHeight + kTabRowSpacing;
  }
  self.tabDocumentView.frame = NSMakeRect(
    0, 0, width, MAX(1.0, y > 0 ? y - kTabRowSpacing : 1.0));
  self.tabDocumentView.accessibilityElement = YES;
  self.tabDocumentView.accessibilityRole = NSAccessibilityListRole;
  self.tabDocumentView.accessibilityLabel = @"Open tabs";
  self.tabDocumentView.accessibilityChildren = accessibilityRows;
  NSAccessibilityPostNotification(
    self.rootView, NSAccessibilityLayoutChangedNotification);
}

- (void)updateWithPayload:(NSDictionary*)payload {
  BOOL dark = [payload[@"dark"] boolValue];
  self.rootView.appearance = [NSAppearance appearanceNamed:
      dark ? NSAppearanceNameDarkAqua : NSAppearanceNameAqua];
  NSString* profileName = [payload[@"profileName"] isKindOfClass:[NSString class]]
                            ? payload[@"profileName"]
                            : @"Profile";
  self.profileLabel.stringValue = profileName;
  self.backButton.enabled = [payload[@"canGoBack"] boolValue];
  self.forwardButton.enabled = [payload[@"canGoForward"] boolValue];
  BOOL loading = [payload[@"loading"] boolValue];
  self.loading = loading;
  self.reloadButton.image = [NSImage imageWithSystemSymbolName:
      loading ? @"xmark" : @"arrow.clockwise"
                                      accessibilityDescription:loading ? @"Stop" : @"Reload"];
  NSString* activeUrl = [payload[@"activeUrl"] isKindOfClass:[NSString class]]
                          ? payload[@"activeUrl"]
                          : @"";
  if (self.parentWindow.firstResponder != self.addressField.currentEditor) {
    self.addressField.stringValue = activeUrl;
  }
  NSArray* tabs = [payload[@"tabs"] isKindOfClass:[NSArray class]]
                    ? payload[@"tabs"]
                    : @[];
  NSColor* accent = ColorFromHex(payload[@"accentColor"], NSColor.controlAccentColor);
  [self rebuildTabs:tabs accentColor:accent dark:dark];
}

- (void)detach {
  [[NSNotificationCenter defaultCenter] removeObserver:self];
  NSWindow* window = self.parentWindow;
  if (window && self.rootView) {
    NSMutableArray* children = [window.accessibilityChildren mutableCopy];
    [children removeObject:self.rootView];
    window.accessibilityChildren = children;
    NSAccessibilityPostNotification(window, NSAccessibilityLayoutChangedNotification);
  }
  [self.rootView removeFromSuperview];
  self.rootView = nil;
  self.sidebarView = nil;
  self.toolbarView = nil;
  self.profileLabel = nil;
  self.tabScrollView = nil;
  self.tabDocumentView = nil;
  self.addressField = nil;
  self.backButton = nil;
  self.forwardButton = nil;
  self.reloadButton = nil;
  self.addTabButton = nil;
  self.parentWindow = nil;
  if (self.intentTsfn) {
    napi_release_threadsafe_function(self.intentTsfn, napi_tsfn_release);
    self.intentTsfn = nullptr;
  }
}

@end

napi_value ShowNativeBrowserShell(napi_env env, napi_callback_info info) {
  size_t argc = 4;
  napi_value args[4];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 4) return BooleanValue(env, false);

  NSString* shellId = StringArgument(env, args[0]);
  NSView* sourceView = SourceViewFromHandleBuffer(env, args[1]);
  NSDictionary* payload = ParsePayload(StringArgument(env, args[2]));
  if (!shellId.length || !sourceView) return BooleanValue(env, false);

  napi_value resourceName;
  napi_create_string_utf8(env, "RadiusNativeBrowserShellIntent",
    NAPI_AUTO_LENGTH, &resourceName);
  napi_threadsafe_function tsfn = nullptr;
  if (napi_create_threadsafe_function(
        env, args[3], nullptr, resourceName, 0, 1, nullptr, nullptr, nullptr,
        &InvokeIntentCallback, &tsfn) != napi_ok) {
    return BooleanValue(env, false);
  }
  napi_unref_threadsafe_function(env, tsfn);

  __block BOOL result = NO;
  void (^install)(void) = ^{
    RadiusNativeBrowserShellController* existing = Shells()[shellId];
    if (existing) {
      [existing detach];
      [Shells() removeObjectForKey:shellId];
    }
    RadiusNativeBrowserShellController* controller =
      [[RadiusNativeBrowserShellController alloc] init];
    controller.shellId = shellId;
    result = [controller attachToSourceView:sourceView
                                    payload:payload
                                 intentTsfn:tsfn];
    if (result) {
      Shells()[shellId] = controller;
    } else {
      napi_release_threadsafe_function(tsfn, napi_tsfn_release);
    }
  };
  if ([NSThread isMainThread]) {
    install();
  } else {
    dispatch_sync(dispatch_get_main_queue(), install);
  }
  return BooleanValue(env, result);
}

napi_value UpdateNativeBrowserShell(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value args[2];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 2) return BooleanValue(env, false);
  NSString* shellId = StringArgument(env, args[0]);
  NSDictionary* payload = ParsePayload(StringArgument(env, args[1]));
  __block BOOL result = NO;
  void (^update)(void) = ^{
    RadiusNativeBrowserShellController* controller = Shells()[shellId];
    if (!controller.rootView) return;
    [controller updateWithPayload:payload];
    result = YES;
  };
  if ([NSThread isMainThread]) {
    update();
  } else {
    dispatch_sync(dispatch_get_main_queue(), update);
  }
  return BooleanValue(env, result);
}

napi_value HideNativeBrowserShell(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 1) return BooleanValue(env, false);
  NSString* shellId = StringArgument(env, args[0]);
  __block BOOL result = NO;
  void (^hide)(void) = ^{
    RadiusNativeBrowserShellController* controller = Shells()[shellId];
    if (!controller) return;
    [controller detach];
    [Shells() removeObjectForKey:shellId];
    result = YES;
  };
  if ([NSThread isMainThread]) {
    hide();
  } else {
    dispatch_sync(dispatch_get_main_queue(), hide);
  }
  return BooleanValue(env, result);
}

napi_value FocusNativeBrowserShellAddress(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 1) return BooleanValue(env, false);
  NSString* shellId = StringArgument(env, args[0]);
  __block BOOL result = NO;
  void (^focus)(void) = ^{
    RadiusNativeBrowserShellController* controller = Shells()[shellId];
    if (!controller.addressField || !controller.parentWindow) return;
    [controller.parentWindow makeFirstResponder:controller.addressField];
    [controller.addressField selectText:nil];
    result = YES;
  };
  if ([NSThread isMainThread]) {
    focus();
  } else {
    dispatch_sync(dispatch_get_main_queue(), focus);
  }
  return BooleanValue(env, result);
}

napi_value Init(napi_env env, napi_value exports) {
  napi_property_descriptor descriptors[] = {
    {"showNativeBrowserShell", nullptr, ShowNativeBrowserShell, nullptr,
      nullptr, nullptr, napi_default, nullptr},
    {"updateNativeBrowserShell", nullptr, UpdateNativeBrowserShell, nullptr,
      nullptr, nullptr, napi_default, nullptr},
    {"hideNativeBrowserShell", nullptr, HideNativeBrowserShell, nullptr,
      nullptr, nullptr, napi_default, nullptr},
    {"focusNativeBrowserShellAddress", nullptr,
      FocusNativeBrowserShellAddress, nullptr, nullptr, nullptr, napi_default,
      nullptr},
  };
  napi_define_properties(env, exports, 4, descriptors);
  return exports;
}

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
