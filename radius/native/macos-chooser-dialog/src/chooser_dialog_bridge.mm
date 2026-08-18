// Browser-shell native module: Chrome-like macOS chooser dialogs.
//
// Presents USB/HID/Serial/Bluetooth/client-certificate chooser prompts as a
// small AppKit card above Electron's native contentview surface. The card is
// inserted into the host NSWindow content view, not rendered in React, so it
// stays above active web content.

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

NSString* StringFromDictionary(NSDictionary* dictionary,
  NSString* key,
  NSString* fallback = @"") {
  id value = dictionary[key];
  return [value isKindOfClass:[NSString class]] ? (NSString*)value : fallback;
}

NSArray<NSDictionary*>* DictionaryArrayFromPayload(NSDictionary* payload,
  NSString* key) {
  id raw = payload[key];
  if (![raw isKindOfClass:[NSArray class]]) return @[];
  NSMutableArray<NSDictionary*>* out = [[NSMutableArray alloc] init];
  for (id item in (NSArray*)raw) {
    if ([item isKindOfClass:[NSDictionary class]]) {
      [out addObject:(NSDictionary*)item];
    }
  }
  return out;
}

NSString* DisplayHost(NSString* origin) {
  if (origin.length == 0) return @"this site";
  NSURL* url = [NSURL URLWithString:origin];
  if (url.host.length > 0) return url.host;
  return origin;
}

NSString* TitleForKind(NSString* kind, NSString* origin) {
  NSString* host = DisplayHost(origin);
  if ([kind isEqualToString:@"bluetooth-device"]) {
    return [NSString stringWithFormat:@"%@ wants to pair", host];
  }
  if ([kind isEqualToString:@"serial-port"]) {
    return [NSString stringWithFormat:@"%@ wants to connect to a serial port",
      host];
  }
  if ([kind isEqualToString:@"hid-device"]) {
    return [NSString stringWithFormat:@"%@ wants to connect to a HID device",
      host];
  }
  if ([kind isEqualToString:@"client-certificate"]) {
    return [NSString stringWithFormat:@"%@ wants to use a certificate", host];
  }
  return [NSString stringWithFormat:@"%@ wants to connect", host];
}

NSString* PrimaryLabelForKind(NSString* kind) {
  if ([kind isEqualToString:@"bluetooth-device"]) return @"Pair";
  if ([kind isEqualToString:@"client-certificate"]) return @"Select";
  return @"Connect";
}

NSColor* ColorRGB(int red, int green, int blue, CGFloat alpha = 1.0) {
  return [NSColor colorWithSRGBRed:red / 255.0
                             green:green / 255.0
                              blue:blue / 255.0
                             alpha:alpha];
}

NSFont* ChromeFont(CGFloat size, NSFontWeight weight = NSFontWeightRegular) {
  return [NSFont systemFontOfSize:size weight:weight];
}

NSString* HexId(NSDictionary* item, NSString* key) {
  id value = item[key];
  if (![value respondsToSelector:@selector(integerValue)]) return @"0000";
  return [NSString stringWithFormat:@"%04lx", (long)[value integerValue] & 0xffff];
}

NSString* LabelForDevice(NSDictionary* item) {
  NSString* name = StringFromDictionary(item, @"name");
  if (name.length == 0) {
    name = StringFromDictionary(item, @"deviceName");
  }
  if (name.length > 0) return name;

  NSString* vendor = HexId(item, @"vendorId");
  NSString* product = HexId(item, @"productId");
  if (![vendor isEqualToString:@"0000"] || ![product isEqualToString:@"0000"]) {
    return [NSString stringWithFormat:@"Unknown Device (%@:%@)", vendor, product];
  }

  NSString* deviceId = StringFromDictionary(item, @"deviceId");
  return deviceId.length > 0 ? deviceId : @"Unknown Device";
}

NSString* LabelForCertificate(NSDictionary* item, NSInteger row) {
  NSString* subject = StringFromDictionary(item, @"subject");
  if (subject.length > 0) return subject;
  NSString* issuer = StringFromDictionary(item, @"issuer");
  if (issuer.length > 0) return issuer;
  return [NSString stringWithFormat:@"Certificate %ld", (long)row + 1];
}

NSString* JsonString(NSDictionary* dictionary) {
  NSData* data = [NSJSONSerialization dataWithJSONObject:dictionary
                                                 options:0
                                                   error:nil];
  if (!data) return @"{\"action\":\"cancel\"}";
  return [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding]
           ?: @"{\"action\":\"cancel\"}";
}

napi_value CreateString(napi_env env, const std::string& value) {
  napi_value result;
  napi_create_string_utf8(env, value.c_str(), value.size(), &result);
  return result;
}

} // namespace

@class BSChooserDialogSession;
NSMutableDictionary<NSString*, BSChooserDialogSession*>* ChooserSessions();

@interface BSChooserFlippedView : NSView
@end

@implementation BSChooserFlippedView
- (BOOL)isFlipped {
  return YES;
}
@end

@interface BSChooserRootView : BSChooserFlippedView
@property(nonatomic, weak) BSChooserDialogSession* session;
@property(nonatomic, weak) NSView* cardView;
@end

@interface BSChooserButton : NSButton
@property(nonatomic, assign) BOOL chooserPrimary;
- (void)refreshChooserStyle;
@end

@interface BSChooserDialogSession
    : NSObject <NSTableViewDataSource, NSTableViewDelegate>
@property(nonatomic, copy) NSString* promptId;
@property(nonatomic, copy) NSString* kind;
@property(nonatomic, copy) NSString* origin;
@property(nonatomic, strong) NSArray<NSDictionary*>* items;
@property(nonatomic, strong) NSView* containerView;
@property(nonatomic, strong) BSChooserRootView* overlayView;
@property(nonatomic, strong) NSView* cardView;
@property(nonatomic, strong) NSTableView* tableView;
@property(nonatomic, strong) BSChooserButton* primaryButton;
@property(nonatomic, strong) NSTextField* statusLabel;
@property(nonatomic, strong) NSProgressIndicator* progressIndicator;
@property(nonatomic, assign) BOOL resolved;
@property(nonatomic, assign) BOOL isCertificate;
@property(nonatomic, assign) napi_threadsafe_function tsfn;
- (instancetype)initWithPromptId:(NSString*)promptId
                            kind:(NSString*)kind
                          origin:(NSString*)origin
                            tsfn:(napi_threadsafe_function)tsfn;
- (void)showInSourceView:(NSView*)sourceView payload:(NSDictionary*)payload;
- (void)updateWithPayload:(NSDictionary*)payload;
- (void)settleWithJson:(NSString*)json;
- (void)cancel;
@end

@implementation BSChooserButton

- (instancetype)initWithFrame:(NSRect)frameRect {
  self = [super initWithFrame:frameRect];
  if (!self) return nil;
  self.bordered = NO;
  self.wantsLayer = YES;
  self.layer.cornerRadius = frameRect.size.height / 2.0;
  self.font = ChromeFont(12.0, NSFontWeightMedium);
  [self refreshChooserStyle];
  return self;
}

- (void)setEnabled:(BOOL)enabled {
  [super setEnabled:enabled];
  [self refreshChooserStyle];
}

- (void)refreshChooserStyle {
  NSColor* background = nil;
  NSColor* text = nil;
  if (!self.enabled) {
    background = ColorRGB(232, 232, 232);
    text = ColorRGB(155, 155, 155);
  } else if (self.chooserPrimary) {
    background = ColorRGB(26, 115, 232);
    text = NSColor.whiteColor;
  } else {
    background = ColorRGB(218, 232, 255);
    text = ColorRGB(46, 72, 122);
  }
  self.layer.backgroundColor = background.CGColor;
  self.attributedTitle = [[NSAttributedString alloc]
    initWithString:self.title ?: @""
        attributes:@{
          NSForegroundColorAttributeName : text,
          NSFontAttributeName : ChromeFont(12.0, NSFontWeightMedium),
        }];
}

@end

@implementation BSChooserRootView

- (BOOL)acceptsFirstResponder {
  return YES;
}

- (void)mouseDown:(NSEvent*)event {
  NSPoint point = [self convertPoint:event.locationInWindow fromView:nil];
  if (self.cardView && !NSPointInRect(point, self.cardView.frame)) {
    [self.session cancel];
    return;
  }
  [super mouseDown:event];
}

- (void)keyDown:(NSEvent*)event {
  if (event.keyCode == 53) {
    [self.session cancel];
    return;
  }
  [super keyDown:event];
}

@end

@implementation BSChooserDialogSession

- (instancetype)initWithPromptId:(NSString*)promptId
                            kind:(NSString*)kind
                          origin:(NSString*)origin
                            tsfn:(napi_threadsafe_function)tsfn {
  self = [super init];
  if (!self) return nil;
  self.promptId = promptId ?: @"";
  self.kind = kind ?: @"";
  self.origin = origin ?: @"";
  self.items = @[];
  self.isCertificate = [self.kind isEqualToString:@"client-certificate"];
  self.tsfn = tsfn;
  return self;
}

- (NSInteger)numberOfRowsInTableView:(NSTableView*)tableView {
  return (NSInteger)self.items.count;
}

- (NSView*)tableView:(NSTableView*)tableView
  viewForTableColumn:(NSTableColumn*)tableColumn
                 row:(NSInteger)row {
  NSTextField* label =
    [tableView makeViewWithIdentifier:@"device-cell"
                                owner:self];
  if (!label) {
    label = [NSTextField labelWithString:@""];
    label.identifier = @"device-cell";
    label.font = ChromeFont(11.0);
    label.textColor = ColorRGB(36, 36, 36);
    label.lineBreakMode = NSLineBreakByTruncatingTail;
    label.maximumNumberOfLines = 1;
  }
  NSDictionary* item = self.items[(NSUInteger)row];
  label.stringValue = self.isCertificate ? LabelForCertificate(item, row)
                                         : LabelForDevice(item);
  return label;
}

- (CGFloat)tableView:(NSTableView*)tableView heightOfRow:(NSInteger)row {
  return 30.0;
}

- (void)tableViewSelectionDidChange:(NSNotification*)notification {
  [self refreshPrimaryEnabled];
}

- (void)refreshPrimaryEnabled {
  self.primaryButton.enabled =
    self.tableView.selectedRow >= 0 &&
    self.tableView.selectedRow < (NSInteger)self.items.count;
}

- (void)layoutCard {
  const CGFloat cardWidth = 340.0;
  const CGFloat cardHeight = 286.0;
  NSRect bounds = self.containerView.bounds;
  self.overlayView.frame = bounds;
  self.cardView.frame =
    NSMakeRect(floor((bounds.size.width - cardWidth) / 2.0),
      floor((bounds.size.height - cardHeight) / 2.0),
      cardWidth, cardHeight);
}

- (void)showInSourceView:(NSView*)sourceView payload:(NSDictionary*)payload {
  NSWindow* window = sourceView.window;
  self.containerView = window.contentView;

  self.overlayView =
    [[BSChooserRootView alloc] initWithFrame:self.containerView.bounds];
  self.overlayView.session = self;
  self.overlayView.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;

  BSChooserFlippedView* card =
    [[BSChooserFlippedView alloc] initWithFrame:NSMakeRect(0, 0, 340, 286)];
  card.wantsLayer = YES;
  card.layer.backgroundColor = NSColor.whiteColor.CGColor;
  card.layer.cornerRadius = 8.0;
  card.layer.shadowColor = NSColor.blackColor.CGColor;
  card.layer.shadowOpacity = 0.22;
  card.layer.shadowRadius = 18.0;
  card.layer.shadowOffset = NSMakeSize(0, -2);
  card.autoresizingMask = NSViewMinXMargin | NSViewMaxXMargin |
                          NSViewMinYMargin | NSViewMaxYMargin;
  self.cardView = card;
  self.overlayView.cardView = card;
  [self.overlayView addSubview:card];

  NSTextField* title =
    [NSTextField labelWithString:TitleForKind(self.kind, self.origin)];
  title.font = ChromeFont(13.0, NSFontWeightSemibold);
  title.textColor = ColorRGB(48, 48, 48);
  title.lineBreakMode = NSLineBreakByTruncatingTail;
  title.maximumNumberOfLines = 1;
  title.frame = NSMakeRect(16, 14, 308, 18);
  [card addSubview:title];

  NSScrollView* scrollView =
    [[NSScrollView alloc] initWithFrame:NSMakeRect(16, 43, 308, 170)];
  scrollView.borderType = NSLineBorder;
  scrollView.hasVerticalScroller = YES;
  scrollView.autohidesScrollers = YES;
  scrollView.drawsBackground = YES;
  scrollView.backgroundColor = NSColor.whiteColor;

  self.tableView =
    [[NSTableView alloc] initWithFrame:NSMakeRect(0, 0, 308, 170)];
  self.tableView.headerView = nil;
  self.tableView.dataSource = self;
  self.tableView.delegate = self;
  self.tableView.allowsEmptySelection = YES;
  self.tableView.usesAlternatingRowBackgroundColors = YES;
  self.tableView.intercellSpacing = NSMakeSize(0, 0);
  NSTableColumn* column =
    [[NSTableColumn alloc] initWithIdentifier:@"device"];
  column.width = 300.0;
  [self.tableView addTableColumn:column];
  scrollView.documentView = self.tableView;
  [card addSubview:scrollView];

  NSImageView* helpIcon =
    [[NSImageView alloc] initWithFrame:NSMakeRect(17, 237, 14, 14)];
  if (@available(macOS 11.0, *)) {
    helpIcon.image = [NSImage imageWithSystemSymbolName:@"questionmark.circle"
                               accessibilityDescription:@"Help"];
  }
  helpIcon.contentTintColor = ColorRGB(85, 85, 85);
  [card addSubview:helpIcon];

  self.progressIndicator =
    [[NSProgressIndicator alloc] initWithFrame:NSMakeRect(45, 236, 14, 14)];
  self.progressIndicator.style = NSProgressIndicatorStyleSpinning;
  self.progressIndicator.controlSize = NSControlSizeSmall;
  self.progressIndicator.displayedWhenStopped = NO;
  [card addSubview:self.progressIndicator];

  self.statusLabel = [NSTextField labelWithString:@""];
  self.statusLabel.font = ChromeFont(11.0);
  self.statusLabel.textColor = ColorRGB(90, 90, 90);
  self.statusLabel.frame = NSMakeRect(63, 236, 105, 16);
  [card addSubview:self.statusLabel];

  BSChooserButton* cancel =
    [[BSChooserButton alloc] initWithFrame:NSMakeRect(217, 231, 58, 28)];
  cancel.title = @"Cancel";
  cancel.chooserPrimary = NO;
  [cancel refreshChooserStyle];
  cancel.target = self;
  cancel.action = @selector(cancelClicked:);
  [card addSubview:cancel];

  self.primaryButton =
    [[BSChooserButton alloc] initWithFrame:NSMakeRect(282, 231, 50, 28)];
  self.primaryButton.title = PrimaryLabelForKind(self.kind);
  self.primaryButton.chooserPrimary = YES;
  self.primaryButton.target = self;
  self.primaryButton.action = @selector(primaryClicked:);
  [card addSubview:self.primaryButton];

  [self updateWithPayload:payload];
  [self layoutCard];
  [self.containerView addSubview:self.overlayView positioned:NSWindowAbove relativeTo:nil];
  [window makeFirstResponder:self.overlayView];
}

- (void)updateWithPayload:(NSDictionary*)payload {
  NSArray<NSDictionary*>* nextItems = self.isCertificate
                                        ? DictionaryArrayFromPayload(payload, @"certificates")
                                        : DictionaryArrayFromPayload(payload, @"devices");
  NSString* selectedId = nil;
  NSInteger selectedRow = self.tableView.selectedRow;
  if (!self.isCertificate && selectedRow >= 0 &&
      selectedRow < (NSInteger)self.items.count) {
    selectedId = StringFromDictionary(self.items[(NSUInteger)selectedRow],
      @"deviceId");
  }
  self.items = nextItems ?: @[];
  [self.tableView reloadData];
  if (selectedId.length > 0) {
    NSUInteger row = [self.items indexOfObjectPassingTest:^BOOL(
      NSDictionary* item, NSUInteger idx, BOOL* stop) {
      return [StringFromDictionary(item, @"deviceId") isEqualToString:selectedId];
    }];
    if (row != NSNotFound) {
      [self.tableView selectRowIndexes:[NSIndexSet indexSetWithIndex:row]
                  byExtendingSelection:NO];
    }
  }

  if ([self.kind isEqualToString:@"bluetooth-device"]) {
    self.statusLabel.stringValue = @"Scanning...";
    [self.progressIndicator startAnimation:nil];
  } else {
    self.statusLabel.stringValue = @"";
    [self.progressIndicator stopAnimation:nil];
  }
  [self refreshPrimaryEnabled];
}

- (void)settleWithJson:(NSString*)json {
  if (self.resolved) return;
  self.resolved = YES;
  NSLog(@"[permission-site-trace][radius.native.chooser-dialog] resolving promptId=%@ kind=%@ result=%@",
    self.promptId, self.kind, json);

  if (self.tsfn) {
    auto* payload = new std::string([json UTF8String]);
    napi_acquire_threadsafe_function(self.tsfn);
    napi_call_threadsafe_function(self.tsfn, payload, napi_tsfn_blocking);
    napi_release_threadsafe_function(self.tsfn, napi_tsfn_release);
  }

  [self.overlayView removeFromSuperview];
  [ChooserSessions() removeObjectForKey:self.promptId];
}

- (void)cancel {
  [self settleWithJson:@"{\"action\":\"cancel\"}"];
}

- (void)cancelClicked:(id)sender {
  [self cancel];
}

- (void)primaryClicked:(id)sender {
  NSInteger row = self.tableView.selectedRow;
  if (row < 0 || row >= (NSInteger)self.items.count) return;
  NSDictionary* item = self.items[(NSUInteger)row];
  if (self.isCertificate) {
    NSInteger certIndex = [item[@"certIndex"] respondsToSelector:@selector(integerValue)]
                            ? [item[@"certIndex"] integerValue]
                            : row;
    [self settleWithJson:JsonString(@{
      @"action" : @"select-certificate",
      @"certIndex" : @(certIndex),
    })];
    return;
  }

  NSString* deviceId = StringFromDictionary(item, @"deviceId");
  if (deviceId.length == 0) {
    [self cancel];
    return;
  }
  [self settleWithJson:JsonString(@{
    @"action" : @"select-device",
    @"deviceId" : deviceId,
  })];
}

@end

NSMutableDictionary<NSString*, BSChooserDialogSession*>* ChooserSessions() {
  static NSMutableDictionary<NSString*, BSChooserDialogSession*>* sessions;
  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{
    sessions = [[NSMutableDictionary alloc] init];
  });
  return sessions;
}

namespace {

void TsfnInvokeJsCallback(napi_env env, napi_value js_callback, void* /*ctx*/,
  void* data) {
  std::unique_ptr<std::string> payload(static_cast<std::string*>(data));
  if (!env || !js_callback) return;
  napi_value undefined;
  napi_get_undefined(env, &undefined);
  napi_value arg = CreateString(env, *payload);
  napi_call_function(env, undefined, js_callback, 1, &arg, nullptr);
}

bool ShowChooserImpl(NSString* promptId,
  NSView* sourceView,
  NSDictionary* payload,
  napi_threadsafe_function tsfn) {
  if (!promptId || !sourceView || !payload) {
    NSLog(@"[permission-site-trace][radius.native.chooser-dialog] show failed missing input promptId=%@ hasSource=%d hasPayload=%d",
      promptId, sourceView != nil, payload != nil);
    return false;
  }
  if (!sourceView.window || !sourceView.window.contentView) {
    NSLog(@"[permission-site-trace][radius.native.chooser-dialog] show failed missing window promptId=%@",
      promptId);
    return false;
  }

  BSChooserDialogSession* existing = ChooserSessions()[promptId];
  if (existing) {
    [existing cancel];
  }

  NSString* kind = StringFromDictionary(payload, @"kind", @"");
  NSString* origin = StringFromDictionary(payload, @"origin", @"");
  BSChooserDialogSession* session =
    [[BSChooserDialogSession alloc] initWithPromptId:promptId
                                                kind:kind
                                              origin:origin
                                                tsfn:tsfn];
  ChooserSessions()[promptId] = session;
  NSLog(@"[permission-site-trace][radius.native.chooser-dialog] show promptId=%@ kind=%@ origin=%@",
    promptId, kind, origin);
  [session showInSourceView:sourceView payload:payload];
  return true;
}

bool UpdateChooserImpl(NSString* promptId, NSDictionary* payload) {
  BSChooserDialogSession* session = ChooserSessions()[promptId];
  if (!session || !payload) {
    NSLog(@"[permission-site-trace][radius.native.chooser-dialog] update missed promptId=%@ hasPayload=%d",
      promptId, payload != nil);
    return false;
  }
  [session updateWithPayload:payload];
  NSLog(@"[permission-site-trace][radius.native.chooser-dialog] update promptId=%@ kind=%@ count=%lu",
    promptId, session.kind, (unsigned long)session.items.count);
  return true;
}

bool HideChooserImpl(NSString* promptId) {
  BSChooserDialogSession* session = ChooserSessions()[promptId];
  if (!session) {
    NSLog(@"[permission-site-trace][radius.native.chooser-dialog] hide missed promptId=%@",
      promptId);
    return false;
  }
  NSLog(@"[permission-site-trace][radius.native.chooser-dialog] hide promptId=%@ kind=%@",
    promptId, session.kind);
  [session cancel];
  return true;
}

napi_value ShowChooserDialog(napi_env env, napi_callback_info info) {
  size_t argc = 4;
  napi_value args[4];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 4) return CreateBoolean(env, false);

  NSString* promptId = GetStringArgument(env, args[0]);
  NSView* sourceView = SourceViewFromHandleBuffer(env, args[1]);
  NSString* payloadJson = GetStringArgument(env, args[2]);
  NSDictionary* payload = ParseJsonPayload(payloadJson);

  napi_value resourceName;
  napi_create_string_utf8(env, "ChooserDialogResult", NAPI_AUTO_LENGTH,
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
      result = ShowChooserImpl(promptId, sourceView, payload, tsfn);
    }
  } else {
    dispatch_sync(dispatch_get_main_queue(), ^{
      @autoreleasepool {
        result = ShowChooserImpl(promptId, sourceView, payload, tsfn);
      }
    });
  }
  if (!result) {
    napi_release_threadsafe_function(tsfn, napi_tsfn_release);
  }
  return CreateBoolean(env, result);
}

napi_value UpdateChooserDialog(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value args[2];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 2) return CreateBoolean(env, false);

  NSString* promptId = GetStringArgument(env, args[0]);
  NSDictionary* payload = ParseJsonPayload(GetStringArgument(env, args[1]));
  __block bool result = false;
  if ([NSThread isMainThread]) {
    @autoreleasepool {
      result = UpdateChooserImpl(promptId, payload);
    }
  } else {
    dispatch_sync(dispatch_get_main_queue(), ^{
      @autoreleasepool {
        result = UpdateChooserImpl(promptId, payload);
      }
    });
  }
  return CreateBoolean(env, result);
}

napi_value HideChooserDialog(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 1) return CreateBoolean(env, false);

  NSString* promptId = GetStringArgument(env, args[0]);
  __block bool result = false;
  if ([NSThread isMainThread]) {
    @autoreleasepool {
      result = HideChooserImpl(promptId);
    }
  } else {
    dispatch_sync(dispatch_get_main_queue(), ^{
      @autoreleasepool {
        result = HideChooserImpl(promptId);
      }
    });
  }
  return CreateBoolean(env, result);
}

napi_value Init(napi_env env, napi_value exports) {
  napi_property_descriptor properties[] = {
    {"showChooserDialog", nullptr, ShowChooserDialog, nullptr, nullptr,
      nullptr, napi_default, nullptr},
    {"updateChooserDialog", nullptr, UpdateChooserDialog, nullptr, nullptr,
      nullptr, napi_default, nullptr},
    {"hideChooserDialog", nullptr, HideChooserDialog, nullptr, nullptr,
      nullptr, napi_default, nullptr},
  };
  napi_define_properties(env, exports,
    sizeof(properties) / sizeof(properties[0]),
    properties);
  return exports;
}

} // namespace

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
