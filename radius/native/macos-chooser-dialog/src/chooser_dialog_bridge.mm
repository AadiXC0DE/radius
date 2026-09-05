// Browser-shell native module: Radius-styled macOS chooser dialogs.
//
// Presents USB/HID/Serial/Bluetooth/client-certificate chooser prompts as a
// small AppKit card above Electron's native contentview surface. The card is
// inserted into the host NSWindow content view, not rendered in React, so it
// stays above active web content.

#import <AppKit/AppKit.h>
#import <QuartzCore/QuartzCore.h>
#define RADIUS_DIALOG_BUTTON_CLASS BSChooserDialogButtonBase
#include "../../dialog-button.inc.h"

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

@interface BSChooserButton : BSChooserDialogButtonBase
@property(nonatomic, assign) BOOL chooserPrimary;
@property(nonatomic, assign) BOOL dark;
- (void)refreshChooserStyle;
@end

// Keep native selection/accessibility behavior; only customize row painting.
@interface BSChooserTableRowView : NSTableRowView
@property(nonatomic, assign) BOOL dark;
@end

@implementation BSChooserTableRowView
- (void)drawSelectionInRect:(NSRect)dirtyRect {
  (void)dirtyRect;
  if (self.selectionHighlightStyle == NSTableViewSelectionHighlightStyleNone) return;
  [[RadiusDialogStyle::title(self.dark) colorWithAlphaComponent:self.dark ? 0.14 : 0.10] setFill];
  [[NSBezierPath bezierPathWithRoundedRect:NSInsetRect(self.bounds, 4, 2) xRadius:6 yRadius:6] fill];
}
- (NSBackgroundStyle)interiorBackgroundStyle {
  return NSBackgroundStyleNormal;
}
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
@property(nonatomic, assign) BOOL dark;
@property(nonatomic, strong) NSButton* cancelButton;
@property(nonatomic, strong) id keyMonitor;
@property(nonatomic, strong) id closeObserver;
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
  self.layer.cornerRadius = RadiusDialogStyle::buttonRadius;
  self.font = RadiusDialogStyle::bodyFont();
  [self refreshChooserStyle];
  return self;
}

- (void)setEnabled:(BOOL)enabled {
  [super setEnabled:enabled];
  [self refreshChooserStyle];
}

- (void)refreshChooserStyle {
  BOOL primary = self.chooserPrimary && self.enabled;
  self.normalFill = primary ? RadiusDialogStyle::primary(self.dark) : RadiusDialogStyle::secondary(self.dark);
  self.normalTextColor = primary ? RadiusDialogStyle::primaryText(self.dark) : RadiusDialogStyle::title(self.dark);
  self.hoverFill = self.enabled ? [self.normalFill blendedColorWithFraction:0.10 ofColor:self.normalTextColor] : self.normalFill;
  self.hoverTextColor = self.normalTextColor;
  self.labelWeight = self.chooserPrimary ? NSFontWeightSemibold : NSFontWeightMedium;
  self.darkAppearance = self.dark;
  self.shortcutText = self.chooserPrimary ? @"↵" : @"esc";
  self.shortcutBadge = !self.chooserPrimary;
  [self updateAppearance];
  // The shared button leaves disabled fills to its presenter. Clear the
  // previously enabled fill when discovery leaves the chooser unselected.
  if (!self.enabled) {
    self.layer.backgroundColor = self.normalFill.CGColor;
    [self setNeedsDisplay:YES];
  }
}

@end

@implementation BSChooserRootView

- (void)drawRect:(NSRect)dirtyRect {
  (void)dirtyRect;
  [RadiusDialogStyle::scrim(self.session.dark) setFill];
  NSRectFill(self.bounds);
}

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
    label.font = RadiusDialogStyle::bodyFont();
    label.textColor = RadiusDialogStyle::title(self.dark);
    label.lineBreakMode = NSLineBreakByTruncatingTail;
    label.maximumNumberOfLines = 1;
  }
  NSDictionary* item = self.items[(NSUInteger)row];
  label.stringValue = self.isCertificate ? LabelForCertificate(item, row)
                                         : LabelForDevice(item);
  label.toolTip = label.stringValue;
  return label;
}

- (NSTableRowView*)tableView:(NSTableView*)tableView rowViewForRow:(NSInteger)row {
  BSChooserTableRowView* rowView = [[BSChooserTableRowView alloc] initWithFrame:NSZeroRect];
  rowView.dark = self.dark;
  return rowView;
}

- (CGFloat)tableView:(NSTableView*)tableView heightOfRow:(NSInteger)row {
  return 34.0;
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
  const CGFloat cardWidth = self.cardView.frame.size.width;
  const CGFloat cardHeight = self.cardView.frame.size.height;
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
  self.dark = [[window.effectiveAppearance bestMatchFromAppearancesWithNames:@[ NSAppearanceNameDarkAqua, NSAppearanceNameAqua ]] isEqualToString:NSAppearanceNameDarkAqua];
  const CGFloat padding = RadiusDialogStyle::padding;
  const CGFloat contentWidth = RadiusDialogStyle::width - padding * 2;
  NSString* titleText = TitleForKind(self.kind, self.origin);
  const CGFloat titleHeight = MIN(60.0, MAX(20.0, ceil([titleText boundingRectWithSize:NSMakeSize(contentWidth, CGFLOAT_MAX)
                                                                               options:NSStringDrawingUsesLineFragmentOrigin
                                                                            attributes:@{NSFontAttributeName : RadiusDialogStyle::titleFont()}]
                                                      .size.height)));
  const CGFloat listY = RadiusDialogStyle::topPadding + titleHeight + 22;
  const CGFloat listHeight = 170;
  const CGFloat statusY = listY + listHeight + 14;
  const CGFloat actionY = statusY + 20 + 16;
  const CGFloat buttonHeight = RadiusDialogStyle::buttonHeight;
  const CGFloat cardHeight = actionY + buttonHeight + RadiusDialogStyle::bottomPadding;

  self.overlayView =
    [[BSChooserRootView alloc] initWithFrame:self.containerView.bounds];
  self.overlayView.session = self;
  self.overlayView.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;

  BSChooserFlippedView* card =
    [[BSChooserFlippedView alloc] initWithFrame:NSMakeRect(0, 0, RadiusDialogStyle::width, cardHeight)];
  RadiusDialogStyle::card(card, self.dark);
  card.autoresizingMask = NSViewMinXMargin | NSViewMaxXMargin |
                          NSViewMinYMargin | NSViewMaxYMargin;
  self.cardView = card;
  self.overlayView.cardView = card;
  [self.overlayView addSubview:card];

  NSTextField* title =
    [NSTextField wrappingLabelWithString:titleText];
  title.font = RadiusDialogStyle::titleFont();
  title.textColor = RadiusDialogStyle::title(self.dark);
  title.lineBreakMode = NSLineBreakByWordWrapping;
  title.cell.usesSingleLineMode = NO;
  title.maximumNumberOfLines = 3;
  title.toolTip = titleText;
  title.frame = NSMakeRect(padding, RadiusDialogStyle::topPadding, contentWidth, titleHeight);
  [card addSubview:title];

  NSScrollView* scrollView =
    [[NSScrollView alloc] initWithFrame:NSMakeRect(padding, listY, contentWidth, listHeight)];
  scrollView.borderType = NSNoBorder;
  scrollView.wantsLayer = YES;
  scrollView.layer.cornerRadius = RadiusDialogStyle::buttonRadius;
  scrollView.layer.masksToBounds = YES;
  scrollView.hasVerticalScroller = YES;
  scrollView.autohidesScrollers = YES;
  scrollView.drawsBackground = YES;
  scrollView.backgroundColor = RadiusDialogStyle::input(self.dark);

  self.tableView =
    [[NSTableView alloc] initWithFrame:NSMakeRect(0, 0, contentWidth, listHeight)];
  self.tableView.backgroundColor = RadiusDialogStyle::input(self.dark);
  self.tableView.focusRingType = NSFocusRingTypeNone;
  self.tableView.headerView = nil;
  self.tableView.dataSource = self;
  self.tableView.delegate = self;
  self.tableView.allowsEmptySelection = YES;
  self.tableView.usesAlternatingRowBackgroundColors = NO;
  self.tableView.intercellSpacing = NSMakeSize(0, 0);
  NSTableColumn* column =
    [[NSTableColumn alloc] initWithIdentifier:@"device"];
  column.width = contentWidth;
  [self.tableView addTableColumn:column];
  scrollView.documentView = self.tableView;
  [card addSubview:scrollView];

  NSImageView* helpIcon =
    [[NSImageView alloc] initWithFrame:NSMakeRect(padding, statusY + 3, 14, 14)];
  if (@available(macOS 11.0, *)) {
    helpIcon.image = [NSImage imageWithSystemSymbolName:@"questionmark.circle"
                               accessibilityDescription:@"Help"];
  }
  helpIcon.contentTintColor = RadiusDialogStyle::detail(self.dark);
  [card addSubview:helpIcon];

  self.progressIndicator =
    [[NSProgressIndicator alloc] initWithFrame:NSMakeRect(padding + 24, statusY + 3, 14, 14)];
  self.progressIndicator.style = NSProgressIndicatorStyleSpinning;
  self.progressIndicator.controlSize = NSControlSizeSmall;
  self.progressIndicator.displayedWhenStopped = NO;
  [card addSubview:self.progressIndicator];

  self.statusLabel = [NSTextField labelWithString:@""];
  self.statusLabel.font = RadiusDialogStyle::bodyFont();
  self.statusLabel.textColor = RadiusDialogStyle::detail(self.dark);
  self.statusLabel.frame = NSMakeRect(padding + 46, statusY, contentWidth - 46, 20);
  [card addSubview:self.statusLabel];

  BSChooserButton* cancel =
    [[BSChooserButton alloc] initWithFrame:NSMakeRect(RadiusDialogStyle::width - padding - 232, actionY, 110, buttonHeight)];
  cancel.dark = self.dark;
  cancel.labelText = @"Cancel";
  cancel.chooserPrimary = NO;
  [cancel refreshChooserStyle];
  cancel.target = self;
  cancel.action = @selector(cancelClicked:);
  [card addSubview:cancel];
  self.cancelButton = cancel;

  self.primaryButton =
    [[BSChooserButton alloc] initWithFrame:NSMakeRect(RadiusDialogStyle::width - padding - 110, actionY, 110, buttonHeight)];
  self.primaryButton.dark = self.dark;
  self.primaryButton.labelText = PrimaryLabelForKind(self.kind);
  self.primaryButton.chooserPrimary = YES;
  self.primaryButton.target = self;
  self.primaryButton.action = @selector(primaryClicked:);
  [card addSubview:self.primaryButton];

  [self updateWithPayload:payload];
  [self layoutCard];
  [self.containerView addSubview:self.overlayView positioned:NSWindowAbove relativeTo:nil];
  [window makeFirstResponder:self.overlayView];
  __weak BSChooserDialogSession* weakSession = self;
  self.closeObserver = [NSNotificationCenter.defaultCenter addObserverForName:NSWindowWillCloseNotification object:window queue:nil usingBlock:^(__unused NSNotification* note) { [weakSession cancel]; }];
  self.keyMonitor = [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskKeyDown
                                                          handler:^NSEvent*(NSEvent* event) {
                                                            BSChooserDialogSession* session = weakSession;
                                                            if (!session || session.resolved || event.window != session.overlayView.window) return event;
                                                            NSResponder* responder = event.window.firstResponder;
                                                            if (![responder isKindOfClass:NSView.class] || ![(NSView*)responder isDescendantOf:session.overlayView]) return event;
                                                            if (event.modifierFlags & (NSEventModifierFlagCommand | NSEventModifierFlagControl | NSEventModifierFlagOption)) return event;
                                                            if (event.keyCode == 53) {
                                                              [session cancel];
                                                              return nil;
                                                            }
                                                            if (event.keyCode == 36 || event.keyCode == 76) {
                                                              if (responder == session.cancelButton) [session cancel];
                                                              else [session primaryClicked:nil];
                                                              return nil;
                                                            }
                                                            if (event.keyCode == 48) {
                                                              NSArray<NSView*>* controls = session.primaryButton.enabled ? @[ session.tableView, session.cancelButton, session.primaryButton ] : @[ session.tableView, session.cancelButton ];
                                                              NSUInteger index = [controls indexOfObject:(NSView*)responder];
                                                              BOOL backwards = (event.modifierFlags & NSEventModifierFlagShift) != 0;
                                                              NSUInteger next = index == NSNotFound ? (backwards ? controls.count - 1 : 0) : (index + (backwards ? controls.count - 1 : 1)) % controls.count;
                                                              [event.window makeFirstResponder:controls[next]];
                                                              return nil;
                                                            }
                                                            return event;
                                                          }];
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
    self.statusLabel.stringValue = self.items.count ? @"" : @"No devices available";
    [self.progressIndicator stopAnimation:nil];
  }
  [self refreshPrimaryEnabled];
}

- (void)settleWithJson:(NSString*)json {
  if (self.resolved) return;
  self.resolved = YES;
  if (self.keyMonitor) {
    [NSEvent removeMonitor:self.keyMonitor];
    self.keyMonitor = nil;
  }
  if (self.closeObserver) {
    [NSNotificationCenter.defaultCenter removeObserver:self.closeObserver];
    self.closeObserver = nil;
  }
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
