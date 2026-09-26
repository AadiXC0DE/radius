// Browser-shell native module: collapsed-sidebar hover overlay.
//
// Shows a native AppKit sidebar card as a child NSPanel over the host
// BrowserWindow when the renderer detects pointer hover at the left
// margin while vertical tabs are collapsed.

#import <AppKit/AppKit.h>
#import <QuartzCore/QuartzCore.h>

#include <node_api.h>
#include <cmath>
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
  return [object isKindOfClass:[NSDictionary class]] ? (NSDictionary*)object : nil;
}

napi_value CreateBoolean(napi_env env, bool value) {
  napi_value result;
  napi_get_boolean(env, value, &result);
  return result;
}

NSString* SerializeIntent(NSString* action,
                          NSNumber* tabId,
                          NSNumber* screenX = nil,
                          NSNumber* screenY = nil,
                          NSNumber* width = nil,
                          NSNumber* height = nil,
                          NSDictionary* extra = nil) {
  NSMutableDictionary* dict = [NSMutableDictionary dictionary];
  dict[@"action"] = action ?: @"dismiss";
  dict[@"tabId"] = tabId ?: [NSNull null];
  dict[@"screenX"] = screenX ?: [NSNull null];
  dict[@"screenY"] = screenY ?: [NSNull null];
  dict[@"width"] = width ?: [NSNull null];
  dict[@"height"] = height ?: [NSNull null];
  for (NSString* key in extra) {
    id value = extra[key];
    dict[key] = value ?: [NSNull null];
  }
  NSData* data = [NSJSONSerialization dataWithJSONObject:dict options:0 error:nil];
  if (!data) return @"{\"action\":\"dismiss\",\"tabId\":null,\"screenX\":null,\"screenY\":null,\"width\":null,\"height\":null}";
  return [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
}

NSDictionary* PointForIntent(NSPoint point) {
  CGFloat screenHeight = NSScreen.screens.firstObject.frame.size.height;
  return @{@"x": @(llround(point.x)), @"y": @(llround(screenHeight - point.y))};
}

NSDictionary* RectForIntent(NSRect rect) {
  CGFloat screenHeight = NSScreen.screens.firstObject.frame.size.height;
  return @{
    @"x": @(llround(rect.origin.x)),
    @"y": @(llround(screenHeight - NSMaxY(rect))),
    @"width": @(llround(rect.size.width)),
    @"height": @(llround(rect.size.height)),
  };
}

NSImage* DecodeFaviconDataUri(NSString* dataUri) {
  if (dataUri.length == 0 || ![dataUri hasPrefix:@"data:"]) return nil;
  NSRange comma = [dataUri rangeOfString:@","];
  if (comma.location == NSNotFound) return nil;
  NSString* payload = [dataUri substringFromIndex:NSMaxRange(comma)];
  NSData* bytes = [[NSData alloc] initWithBase64EncodedString:payload
                                                      options:NSDataBase64DecodingIgnoreUnknownCharacters];
  if (!bytes) return nil;
  NSImage* image = [[NSImage alloc] initWithData:bytes];
  if (image) image.size = NSMakeSize(16, 16);
  return image;
}

NSImage* FallbackImage() {
  if (@available(macOS 11.0, *)) {
    NSImage* image = [NSImage imageWithSystemSymbolName:@"globe"
                                accessibilityDescription:nil];
    if (image) {
      image.size = NSMakeSize(16, 16);
      return image;
    }
  }
  return nil;
}

// Returns YES when the active appearance resolves to a dark variant.
BOOL IsAppearanceDark(NSAppearance* appearance) {
  if (!appearance) appearance = [NSApp effectiveAppearance];
  if (!appearance) return NO;
  if (@available(macOS 10.14, *)) {
    NSAppearanceName match = [appearance bestMatchFromAppearancesWithNames:@[
      NSAppearanceNameAqua,
      NSAppearanceNameDarkAqua,
    ]];
    return [match isEqualToString:NSAppearanceNameDarkAqua];
  }
  return NO;
}

CGFloat MeasureProfilePillTextWidth(NSString* text) {
  NSString* value = text.length > 0 ? text : @"Profile";
  NSTextField* label = [NSTextField labelWithString:value];
  label.font = [NSFont systemFontOfSize:12 weight:NSFontWeightMedium];
  label.lineBreakMode = NSLineBreakByClipping;
  // Same sizing trick used by the native tooltip: start from a very
  // generous frame before sizeToFit so AppKit doesn't preserve a prior
  // constrained width and report a value that still ellipsizes.
  label.frame = NSMakeRect(0, 0, 4096, 100);
  [label sizeToFit];
  return ceil(label.frame.size.width) + 2.0;
}

void DragParentWindowWithEvent(NSWindow* window, NSEvent* event) {
  NSWindow* parent = window.parentWindow ?: window;
  if (!parent || !event) return;
  [parent performWindowDragWithEvent:event];
}

}  // namespace

// MARK: - Palette
//
// Mirrors the CSS tokens the React `.tabs-sidebar` reads from
// `browser-shell.css`. Held as a real Objective-C object so ARC keeps
// the underlying `NSColor` instances alive — accessing `.CGColor` on a
// dangling autoreleased NSColor was crashing in CALayer.setBackgroundColor
// when the autorelease pool drained between show and the first hover
// event, surfacing as a `CFEqual` pointer-auth trap. Each owner holds
// a strong reference to a single palette so the bridged CGColors stay
// valid for the panel's lifetime.
@interface BSSidebarPalette : NSObject
@property(nonatomic, strong) NSColor* tabHoverBg;             // --window-c-tab-hover-bg
@property(nonatomic, strong) NSColor* tabActiveBg;            // .tabs-sidebar__tab[data-active]
@property(nonatomic, strong) NSColor* faviconTileBg;          // --window-c-tab-favicon-bg
@property(nonatomic, strong) NSColor* activeFaviconTileBg;    // --window-c-tab-active-favicon-bg
@property(nonatomic, strong) NSColor* profilePillBorder;      // --theme-border-default
@property(nonatomic, strong) NSColor* textInactive;           // --window-c-tab-inactive-text
@property(nonatomic, strong) NSColor* textActive;             // --window-c-tab-active-text
@property(nonatomic, strong) NSColor* textMuted;              // --theme-fg-muted
@property(nonatomic, strong) NSColor* textSecondary;          // --theme-fg-secondary
@property(nonatomic, strong) NSColor* textPrimary;            // --theme-fg-primary
@property(nonatomic, strong) NSColor* iconChrome;             // --browser-chrome-icon
@property(nonatomic, strong) NSColor* closeHoverBg;           // --window-c-control-hover
+ (instancetype)paletteForAppearance:(NSAppearance*)appearance;
@end

@implementation BSSidebarPalette
+ (instancetype)paletteForAppearance:(NSAppearance*)appearance {
  BSSidebarPalette* p = [[BSSidebarPalette alloc] init];
  BOOL dark = IsAppearanceDark(appearance);
  if (dark) {
    p.tabHoverBg = [NSColor colorWithSRGBRed:1 green:1 blue:1 alpha:0.08];
    p.tabActiveBg = [NSColor colorWithSRGBRed:24.0 / 255 green:24.0 / 255 blue:27.0 / 255 alpha:0.94];
    p.faviconTileBg = [NSColor colorWithSRGBRed:1 green:1 blue:1 alpha:0.08];
    p.activeFaviconTileBg = [NSColor colorWithSRGBRed:1 green:1 blue:1 alpha:0.10];
    p.profilePillBorder = [NSColor colorWithSRGBRed:1 green:1 blue:1 alpha:0.12];
    p.textInactive = [NSColor colorWithSRGBRed:1 green:1 blue:1 alpha:0.70];
    p.textActive = [NSColor whiteColor];
    p.textMuted = [NSColor colorWithSRGBRed:163.0 / 255 green:163.0 / 255 blue:163.0 / 255 alpha:1.0];
    p.textSecondary = [NSColor colorWithSRGBRed:212.0 / 255 green:212.0 / 255 blue:212.0 / 255 alpha:1.0];
    p.textPrimary = [NSColor colorWithSRGBRed:245.0 / 255 green:245.0 / 255 blue:245.0 / 255 alpha:1.0];
    p.iconChrome = p.textMuted;
    p.closeHoverBg = [NSColor colorWithSRGBRed:1 green:1 blue:1 alpha:0.10];
  } else {
    p.tabHoverBg = [NSColor colorWithSRGBRed:1 green:1 blue:1 alpha:0.50];
    p.tabActiveBg = [NSColor whiteColor];
    p.faviconTileBg = [NSColor colorWithSRGBRed:0 green:0 blue:0 alpha:0.06];
    p.activeFaviconTileBg = [NSColor colorWithSRGBRed:0 green:0 blue:0 alpha:0.08];
    p.profilePillBorder = [NSColor colorWithSRGBRed:15.0 / 255 green:23.0 / 255 blue:42.0 / 255 alpha:0.12];
    p.textInactive = [NSColor blackColor];
    p.textActive = [NSColor blackColor];
    p.textMuted = [NSColor colorWithSRGBRed:115.0 / 255 green:115.0 / 255 blue:115.0 / 255 alpha:1.0];
    p.textSecondary = [NSColor colorWithSRGBRed:64.0 / 255 green:64.0 / 255 blue:64.0 / 255 alpha:1.0];
    p.textPrimary = [NSColor colorWithSRGBRed:23.0 / 255 green:23.0 / 255 blue:23.0 / 255 alpha:1.0];
    p.iconChrome = p.textMuted;
    p.closeHoverBg = [NSColor colorWithSRGBRed:0 green:0 blue:0 alpha:0.08];
  }
  return p;
}
@end

@interface BSSidebarOverlayTab : NSObject
@property(nonatomic, assign) NSInteger tabId;
@property(nonatomic, copy) NSString* title;
@property(nonatomic, strong, nullable) NSImage* favicon;
@property(nonatomic, assign) BOOL active;
@property(nonatomic, strong, nullable) NSArray<BSSidebarOverlayTab*>* leaves;
@end

@implementation BSSidebarOverlayTab
@end

@interface BSSidebarOverlayView : NSView
@property(nonatomic, copy) void (^onMouseEntered)(void);
@property(nonatomic, copy) void (^onMouseExited)(void);
@end

@implementation BSSidebarOverlayView {
  NSTrackingArea* _trackingArea;
}
- (BOOL)isFlipped {
  return YES;
}
- (void)updateTrackingAreas {
  if (_trackingArea) {
    [self removeTrackingArea:_trackingArea];
  }
  _trackingArea = [[NSTrackingArea alloc]
      initWithRect:self.bounds
           options:NSTrackingMouseEnteredAndExited | NSTrackingActiveAlways |
                   NSTrackingInVisibleRect
             owner:self
          userInfo:nil];
  [self addTrackingArea:_trackingArea];
  [super updateTrackingAreas];
}
- (void)mouseEntered:(NSEvent*)event {
  if (self.onMouseEntered) self.onMouseEntered();
}
- (void)mouseExited:(NSEvent*)event {
  if (self.onMouseExited) self.onMouseExited();
}
- (void)mouseDragged:(NSEvent*)event {
  DragParentWindowWithEvent(self.window, event);
}
@end

@interface BSSidebarOverlayCardView : NSVisualEffectView
@end

@implementation BSSidebarOverlayCardView
- (BOOL)isFlipped {
  return YES;
}
- (void)mouseDragged:(NSEvent*)event {
  DragParentWindowWithEvent(self.window, event);
}
@end

@interface BSSidebarOverlayScrollView : NSScrollView
@end

@implementation BSSidebarOverlayScrollView
- (void)mouseDragged:(NSEvent*)event {
  DragParentWindowWithEvent(self.window, event);
}
@end

// Tab-list document view. Lives inside the NSScrollView and hosts the
// individual `BSSidebarOverlayRow` instances. Must be flipped so that
// `y = 0` is at the TOP of the document — without this, the rows are
// laid out starting at y=0 (the bottom in the default AppKit coordinate
// system) and the visible viewport ends up showing the tabs piled up
// against the bottom edge of an over-tall document, leaving a large
// empty band above them. See `.cursor/rules/macos-coordinate-systems.mdc`
// in the repo root for the broader rule.
@interface BSSidebarOverlayDocumentView : NSView
@end

@implementation BSSidebarOverlayDocumentView
- (BOOL)isFlipped {
  return YES;
}
- (void)mouseDragged:(NSEvent*)event {
  DragParentWindowWithEvent(self.window, event);
}
@end

// MARK: - Close button
//
// 22×22 circular button shown to the right of a hovered tab row, mirroring
// `.tabs-sidebar__close` styling: 4pt radius, opacity 0.7 baseline that
// brightens to 1.0 on hover with a subtle background tint pulled from
// `--window-c-control-hover`.
@interface BSSidebarOverlayCloseButton : NSView
@property(nonatomic, copy, nullable) void (^onClick)(void);
- (instancetype)initWithFrame:(NSRect)frame
                      palette:(BSSidebarPalette*)palette
                    iconColor:(NSColor*)iconColor;
- (void)setIconColor:(NSColor*)color;
- (void)setHovered:(BOOL)hovered;
@end

@implementation BSSidebarOverlayCloseButton {
  NSTrackingArea* _trackingArea;
  BOOL _hovered;
  BSSidebarPalette* _palette;
  NSImageView* _icon;
}
- (BOOL)isFlipped {
  return YES;
}
- (instancetype)initWithFrame:(NSRect)frame
                      palette:(BSSidebarPalette*)palette
                    iconColor:(NSColor*)iconColor {
  self = [super initWithFrame:frame];
  if (!self) return nil;
  _palette = palette;
  self.wantsLayer = YES;
  self.layer.cornerRadius = 4;
  self.layer.masksToBounds = YES;
  self.alphaValue = 0.7;
  if (@available(macOS 11.0, *)) {
    NSImageSymbolConfiguration* config =
        [NSImageSymbolConfiguration configurationWithPointSize:13
                                                        weight:NSFontWeightSemibold];
    NSImage* image = [NSImage imageWithSystemSymbolName:@"xmark"
                                accessibilityDescription:@"Close tab"];
    image = [image imageWithSymbolConfiguration:config];
    _icon = [[NSImageView alloc] initWithFrame:NSMakeRect((NSWidth(frame) - 14) / 2.0,
                                                          (NSHeight(frame) - 14) / 2.0,
                                                          14, 14)];
    _icon.image = image;
    _icon.contentTintColor = iconColor;
    [self addSubview:_icon];
  }
  return self;
}
- (void)setIconColor:(NSColor*)color {
  _icon.contentTintColor = color;
}
- (void)setHovered:(BOOL)hovered {
  if (_hovered == hovered) return;
  _hovered = hovered;
  self.alphaValue = hovered ? 1.0 : 0.7;
  self.layer.backgroundColor = hovered ? _palette.closeHoverBg.CGColor : NSColor.clearColor.CGColor;
}
- (void)updateTrackingAreas {
  if (_trackingArea) {
    [self removeTrackingArea:_trackingArea];
  }
  _trackingArea = [[NSTrackingArea alloc]
      initWithRect:self.bounds
           options:NSTrackingMouseEnteredAndExited | NSTrackingActiveInActiveApp |
                   NSTrackingInVisibleRect
             owner:self
          userInfo:nil];
  [self addTrackingArea:_trackingArea];
  [super updateTrackingAreas];
}
- (void)mouseEntered:(NSEvent*)event {
  [self setHovered:YES];
}
- (void)mouseExited:(NSEvent*)event {
  [self setHovered:NO];
}
- (BOOL)acceptsFirstMouse:(NSEvent*)event {
  return YES;
}
- (NSView*)hitTest:(NSPoint)point {
  NSPoint localPoint = [self convertPoint:point fromView:self.superview];
  return NSPointInRect(localPoint, self.bounds) ? self : nil;
}
- (void)mouseDown:(NSEvent*)event {
  if (self.onClick) self.onClick();
}
- (void)resetCursorRects {
  [self addCursorRect:self.bounds cursor:[NSCursor pointingHandCursor]];
}
@end

// MARK: - Tab row
//
// Matches `.tabs-sidebar__tab` from `browser-shell.css`:
//   * 34px tall, 8px horizontal padding, 8px gap between favicon and title
//   * 8px corner radius, transparent base background
//   * Hover surface = `--window-c-tab-hover-bg`
//   * Active surface = solid white (light) / `--theme-surface-panel` (dark),
//     two-layer drop shadow (approximated with a single CALayer shadow)
//   * Favicon tile = 18×18 with a 4px radius and the matching background
//     token. Image is 16×16 with a 3px radius.
//   * Title = 12pt regular, ellipsised at the trailing edge.
//   * Close affordance: 18×18 X button reveals on hover, mirrors the React
//     `.tabs-sidebar__close` element.
@interface BSSidebarOverlayRow : NSView
@property(nonatomic, assign) NSInteger tabId;
@property(nonatomic, assign) BOOL active;
@property(nonatomic, copy, nullable) void (^onClick)(NSInteger tabId);
@property(nonatomic, copy, nullable) void (^onClose)(NSInteger tabId);
@property(nonatomic, copy, nullable) void (^onTabMouseDown)(NSInteger tabId, NSEvent* event, NSRect rowScreenRect);
@property(nonatomic, copy, nullable) void (^onTabMouseDragged)(NSInteger tabId, NSEvent* event, NSRect rowScreenRect);
@property(nonatomic, copy, nullable) void (^onTabMouseUp)(NSInteger tabId, NSInteger selectedTabId, NSEvent* event, NSRect rowScreenRect);
- (instancetype)initWithFrame:(NSRect)frame
                        title:(NSString*)title
                      favicon:(nullable NSImage*)favicon
                       active:(BOOL)active
                  splitLeaves:(nullable NSArray<BSSidebarOverlayTab*>*)splitLeaves
                      palette:(BSSidebarPalette*)palette;
- (NSInteger)selectedTabIdForEvent:(NSEvent*)event;
@end

@implementation BSSidebarOverlayRow {
  NSTrackingArea* _trackingArea;
  NSImageView* _faviconImageView;
  NSView* _faviconTile;
  NSTextField* _titleLabel;
  BSSidebarOverlayCloseButton* _closeButton;
  NSArray<BSSidebarOverlayTab*>* _splitLeaves;
  NSMutableArray<NSView*>* _splitSegmentViews;
  NSMutableArray<BSSidebarOverlayCloseButton*>* _splitCloseButtons;
  BOOL _hovered;
  BSSidebarPalette* _palette;
}

- (BOOL)isFlipped {
  return YES;
}

- (instancetype)initWithFrame:(NSRect)frame
                        title:(NSString*)title
                      favicon:(NSImage*)favicon
                       active:(BOOL)active
                  splitLeaves:(NSArray<BSSidebarOverlayTab*>*)splitLeaves
                      palette:(BSSidebarPalette*)palette {
  self = [super initWithFrame:frame];
  if (!self) return nil;
  _palette = palette;
  _active = active;
  _splitLeaves = splitLeaves.count > 1 ? [splitLeaves copy] : nil;
  _splitSegmentViews = [NSMutableArray array];
  _splitCloseButtons = [NSMutableArray array];
  self.wantsLayer = YES;
  self.layer.cornerRadius = 8;
  self.layer.cornerCurve = kCACornerCurveContinuous;
  self.layer.masksToBounds = NO;
  self.layer.zPosition = active ? 1 : 0;

  if (_splitLeaves.count > 1) {
    [self buildSplitSegmentsForFrame:frame];
    [self applyBackgroundForState];
    return self;
  }

  // Favicon tile (18×18, 4px radius). Background token comes from the
  // palette and matches `--window-c-tab-favicon-bg`. The image, when
  // present, is 16×16 with a 3px radius so it sits visually inside the
  // tile rather than filling it.
  _faviconTile = [[NSView alloc] initWithFrame:NSMakeRect(8, (NSHeight(frame) - 18) / 2.0, 18, 18)];
  _faviconTile.wantsLayer = YES;
  _faviconTile.layer.cornerRadius = 4;
  _faviconTile.layer.masksToBounds = YES;
  _faviconImageView = [[NSImageView alloc] initWithFrame:NSMakeRect(1, 1, 16, 16)];
  _faviconImageView.imageScaling = NSImageScaleProportionallyUpOrDown;
  _faviconImageView.wantsLayer = YES;
  _faviconImageView.layer.cornerRadius = 3;
  _faviconImageView.layer.masksToBounds = YES;
  _faviconImageView.image = favicon;
  [_faviconTile addSubview:_faviconImageView];
  [self addSubview:_faviconTile];

  // Title label sits 8 + 18 + 8 from the leading edge (icon + gap), and
  // truncates with the same trailing ellipsis behaviour as the React
  // sidebar's `.tabs-sidebar__title`. We reserve room for the close
  // affordance on the right (`closeReserve`) so a long title visually
  // fades into the close button rather than under it.
  CGFloat titleX = 8 + 18 + 8;
  CGFloat closeReserve = 8 + 22 + 4;
  _titleLabel = [NSTextField labelWithString:title.length > 0 ? title : @"New Tab"];
  _titleLabel.font = [NSFont systemFontOfSize:12 weight:NSFontWeightRegular];
  _titleLabel.textColor = active ? palette.textActive : palette.textInactive;
  _titleLabel.lineBreakMode = NSLineBreakByTruncatingTail;
  _titleLabel.maximumNumberOfLines = 1;
  _titleLabel.frame = NSMakeRect(titleX,
                                 (NSHeight(frame) - 16) / 2.0,
                                 NSWidth(frame) - titleX - closeReserve,
                                 16);
  [self addSubview:_titleLabel];

  // Close button — initially hidden, revealed on row hover.
  NSColor* closeIconColor = active ? palette.textActive : palette.textInactive;
  _closeButton = [[BSSidebarOverlayCloseButton alloc]
      initWithFrame:NSMakeRect(NSWidth(frame) - 8 - 22,
                               (NSHeight(frame) - 22) / 2.0,
                               22, 22)
            palette:palette
          iconColor:closeIconColor];
  _closeButton.hidden = YES;
  __weak BSSidebarOverlayRow* weakRow = self;
  _closeButton.onClick = ^{
    if (weakRow.onClose) weakRow.onClose(weakRow.tabId);
  };
  [self addSubview:_closeButton];

  [self applyBackgroundForState];
  return self;
}

- (void)updateCloseHoverForPoint:(NSPoint)point {
  BOOL closeHovered = _closeButton && !_closeButton.hidden && NSPointInRect(point, _closeButton.frame);
  [_closeButton setHovered:closeHovered];
  for (BSSidebarOverlayCloseButton* closeButton in _splitCloseButtons) {
    BOOL splitCloseHovered = !closeButton.hidden && NSPointInRect(point, closeButton.frame);
    [closeButton setHovered:splitCloseHovered];
  }
}

- (void)setActive:(BOOL)active {
  if (_active == active) return;
  _active = active;
  self.layer.zPosition = active ? 1 : 0;
  _titleLabel.textColor = active ? _palette.textActive : _palette.textInactive;
  [_closeButton setIconColor:active ? _palette.textActive : _palette.textInactive];
  [self applyBackgroundForState];
}

- (void)buildSplitSegmentsForFrame:(NSRect)frame {
  CGFloat groupX = 8;
  CGFloat groupWidth = MAX(1, NSWidth(frame) - groupX * 2);
  CGFloat gap = 2;
  CGFloat segmentCount = MAX(1, (CGFloat)_splitLeaves.count);
  CGFloat segmentWidth = (groupWidth - gap * (segmentCount - 1)) / segmentCount;
  CGFloat segmentHeight = NSHeight(frame);

  [_splitLeaves enumerateObjectsUsingBlock:^(BSSidebarOverlayTab* leaf, NSUInteger index, BOOL* stop) {
    CGFloat x = groupX + index * (segmentWidth + gap);
    NSView* segment = [[NSView alloc] initWithFrame:NSMakeRect(x, 0, segmentWidth, segmentHeight)];
    segment.wantsLayer = YES;
    segment.layer.cornerRadius = 6;
    segment.layer.masksToBounds = YES;

    CGFloat contentInsetLeft = index == 0 ? 0 : 4;
    NSView* faviconTile = [[NSView alloc] initWithFrame:NSMakeRect(contentInsetLeft,
                                                                    (segmentHeight - 18) / 2.0,
                                                                    18,
                                                                    18)];
    faviconTile.wantsLayer = YES;
    faviconTile.layer.cornerRadius = 3;
    faviconTile.layer.masksToBounds = YES;
    faviconTile.layer.backgroundColor = (leaf.active ? _palette.activeFaviconTileBg : _palette.faviconTileBg).CGColor;

    NSImageView* faviconView = [[NSImageView alloc] initWithFrame:NSMakeRect(1, 1, 16, 16)];
    faviconView.imageScaling = NSImageScaleProportionallyUpOrDown;
    faviconView.wantsLayer = YES;
    faviconView.layer.cornerRadius = 3;
    faviconView.layer.masksToBounds = YES;
    faviconView.image = leaf.favicon;
    if (leaf.favicon) {
      faviconTile.layer.backgroundColor = NSColor.clearColor.CGColor;
    }
    [faviconTile addSubview:faviconView];
    [segment addSubview:faviconTile];

    CGFloat titleX = contentInsetLeft + 18 + 4;
    CGFloat closeReserve = 22;
    NSTextField* titleLabel = [NSTextField labelWithString:leaf.title.length > 0 ? leaf.title : @"New Tab"];
    titleLabel.font = [NSFont systemFontOfSize:12 weight:NSFontWeightRegular];
    titleLabel.textColor = _active ? _palette.textActive : _palette.textInactive;
    titleLabel.lineBreakMode = NSLineBreakByTruncatingTail;
    titleLabel.maximumNumberOfLines = 1;
    titleLabel.frame = NSMakeRect(titleX,
                                  (segmentHeight - 16) / 2.0,
                                  MAX(1, segmentWidth - titleX - closeReserve),
                                  16);
    [segment addSubview:titleLabel];
    [self addSubview:segment];
    [_splitSegmentViews addObject:segment];

    BSSidebarOverlayCloseButton* closeButton =
        [[BSSidebarOverlayCloseButton alloc] initWithFrame:NSMakeRect(NSMaxX(segment.frame) - 22,
                                                                      (segmentHeight - 22) / 2.0,
                                                                      22,
                                                                      22)
                                                  palette:_palette
                                                iconColor:_active ? _palette.textActive : _palette.textInactive];
    closeButton.hidden = YES;
    __weak BSSidebarOverlayRow* weakRow = self;
    closeButton.onClick = ^{
      if (weakRow.onClose) weakRow.onClose(leaf.tabId);
    };
    [self addSubview:closeButton];
    [_splitCloseButtons addObject:closeButton];
  }];
}

- (void)updateTrackingAreas {
  if (_trackingArea) {
    [self removeTrackingArea:_trackingArea];
  }
  _trackingArea = [[NSTrackingArea alloc]
      initWithRect:self.bounds
           options:NSTrackingMouseEnteredAndExited | NSTrackingActiveInActiveApp |
                   NSTrackingMouseMoved | NSTrackingInVisibleRect
             owner:self
          userInfo:nil];
  [self addTrackingArea:_trackingArea];
  [super updateTrackingAreas];
}

- (void)mouseEntered:(NSEvent*)event {
  _hovered = YES;
  _closeButton.hidden = NO;
  for (BSSidebarOverlayCloseButton* closeButton in _splitCloseButtons) {
    closeButton.hidden = NO;
  }
  [self updateCloseHoverForPoint:[self convertPoint:event.locationInWindow fromView:nil]];
  [self applyBackgroundForState];
}

- (void)mouseMoved:(NSEvent*)event {
  [self updateCloseHoverForPoint:[self convertPoint:event.locationInWindow fromView:nil]];
}

- (void)mouseExited:(NSEvent*)event {
  _hovered = NO;
  [_closeButton setHovered:NO];
  _closeButton.hidden = YES;
  for (BSSidebarOverlayCloseButton* closeButton in _splitCloseButtons) {
    [closeButton setHovered:NO];
    closeButton.hidden = YES;
  }
  [self applyBackgroundForState];
}

- (BOOL)acceptsFirstMouse:(NSEvent*)event {
  return YES;
}

- (NSView*)hitTest:(NSPoint)point {
  NSPoint localPoint = [self convertPoint:point fromView:self.superview];
  if (!NSPointInRect(localPoint, self.bounds)) return nil;
  if (_closeButton && !_closeButton.hidden && NSPointInRect(localPoint, _closeButton.frame)) {
    return _closeButton;
  }
  for (BSSidebarOverlayCloseButton* closeButton in _splitCloseButtons) {
    if (!closeButton.hidden && NSPointInRect(localPoint, closeButton.frame)) {
      return closeButton;
    }
  }
  // Decorative labels / favicon views should never become the first
  // responder target. Returning the row keeps `acceptsFirstMouse:` and
  // `mouseDown:` on the same object, so one click selects the tab even
  // when the cursor is over the title or favicon.
  return self;
}

- (void)mouseDown:(NSEvent*)event {
  if (self.onTabMouseDown && self.window) {
    NSRect windowRect = [self convertRect:self.bounds toView:nil];
    self.onTabMouseDown(self.tabId, event, [self.window convertRectToScreen:windowRect]);
  }
}
- (void)mouseDragged:(NSEvent*)event {
  if (self.onTabMouseDragged && self.window) {
    NSRect windowRect = [self convertRect:self.bounds toView:nil];
    self.onTabMouseDragged(self.tabId, event, [self.window convertRectToScreen:windowRect]);
  }
}
- (void)mouseUp:(NSEvent*)event {
  NSInteger selectedTabId = [self selectedTabIdForEvent:event];
  if (self.onTabMouseUp && self.window) {
    NSRect windowRect = [self convertRect:self.bounds toView:nil];
    self.onTabMouseUp(self.tabId, selectedTabId, event, [self.window convertRectToScreen:windowRect]);
    return;
  }
  if (self.onClick) self.onClick(selectedTabId);
}

- (NSInteger)selectedTabIdForEvent:(NSEvent*)event {
  NSInteger selectedTabId = self.tabId;
  if (_splitLeaves.count > 1) {
    NSPoint localPoint = [self convertPoint:event.locationInWindow fromView:nil];
    for (NSUInteger i = 0; i < _splitSegmentViews.count && i < _splitLeaves.count; i++) {
      NSView* segment = _splitSegmentViews[i];
      if (NSPointInRect(localPoint, segment.frame)) {
        selectedTabId = _splitLeaves[i].tabId;
        break;
      }
    }
  }
  return selectedTabId;
}

- (void)resetCursorRects {
  [self addCursorRect:self.bounds cursor:[NSCursor pointingHandCursor]];
}

- (void)applyBackgroundForState {
  CALayer* layer = self.layer;
  if (_active) {
    layer.backgroundColor = _palette.tabActiveBg.CGColor;
    layer.shadowColor = nil;
    layer.shadowOpacity = 0;
    layer.shadowRadius = 0;
    layer.shadowPath = nil;
    _faviconTile.layer.backgroundColor = _palette.activeFaviconTileBg.CGColor;
  } else {
    layer.backgroundColor = _hovered ? _palette.tabHoverBg.CGColor : NSColor.clearColor.CGColor;
    layer.shadowColor = nil;
    layer.shadowOpacity = 0;
    layer.shadowRadius = 0;
    layer.shadowPath = nil;
    _faviconTile.layer.backgroundColor = _palette.faviconTileBg.CGColor;
  }
  if (_faviconImageView.image) {
    _faviconTile.layer.backgroundColor = NSColor.clearColor.CGColor;
  }
}

@end

// MARK: - "+ New Tab" row
//
// Mirrors `.tabs-sidebar__footer-item` — same 34px row geometry as a tab
// but with a transparent favicon tile and muted-text styling that
// brightens to `--theme-fg-secondary` on hover.
@interface BSSidebarOverlayNewTabRow : NSView
@property(nonatomic, copy, nullable) void (^onClick)(void);
- (instancetype)initWithFrame:(NSRect)frame palette:(BSSidebarPalette*)palette;
@end

@implementation BSSidebarOverlayNewTabRow {
  NSTrackingArea* _trackingArea;
  NSTextField* _titleLabel;
  NSTextField* _glyphLabel;
  BOOL _hovered;
  BSSidebarPalette* _palette;
}

- (BOOL)isFlipped {
  return YES;
}

- (instancetype)initWithFrame:(NSRect)frame palette:(BSSidebarPalette*)palette {
  self = [super initWithFrame:frame];
  if (!self) return nil;
  _palette = palette;
  self.wantsLayer = YES;
  self.layer.cornerRadius = 8;

  // Plus glyph centred in the favicon column so the row visually aligns
  // with tab favicons above it.
  _glyphLabel = [NSTextField labelWithString:@"+"];
  _glyphLabel.font = [NSFont systemFontOfSize:17 weight:NSFontWeightMedium];
  _glyphLabel.textColor = palette.textMuted;
  _glyphLabel.alignment = NSTextAlignmentCenter;
  _glyphLabel.frame = NSMakeRect(8, floor((NSHeight(frame) - 18) / 2.0) - 4, 18, 18);
  [self addSubview:_glyphLabel];

  CGFloat titleX = 8 + 18 + 8;
  _titleLabel = [NSTextField labelWithString:@"New Tab"];
  _titleLabel.font = [NSFont systemFontOfSize:12 weight:NSFontWeightRegular];
  _titleLabel.textColor = palette.textMuted;
  _titleLabel.lineBreakMode = NSLineBreakByTruncatingTail;
  _titleLabel.frame = NSMakeRect(titleX, (NSHeight(frame) - 16) / 2.0, NSWidth(frame) - titleX - 8, 16);
  [self addSubview:_titleLabel];

  return self;
}

- (void)updateTrackingAreas {
  if (_trackingArea) {
    [self removeTrackingArea:_trackingArea];
  }
  _trackingArea = [[NSTrackingArea alloc]
      initWithRect:self.bounds
           options:NSTrackingMouseEnteredAndExited | NSTrackingActiveInActiveApp |
                   NSTrackingInVisibleRect
             owner:self
          userInfo:nil];
  [self addTrackingArea:_trackingArea];
  [super updateTrackingAreas];
}

- (void)mouseEntered:(NSEvent*)event {
  _hovered = YES;
  self.layer.backgroundColor = _palette.tabHoverBg.CGColor;
  _titleLabel.textColor = _palette.textSecondary;
  _glyphLabel.textColor = _palette.textSecondary;
}

- (void)mouseExited:(NSEvent*)event {
  _hovered = NO;
  self.layer.backgroundColor = NSColor.clearColor.CGColor;
  _titleLabel.textColor = _palette.textMuted;
  _glyphLabel.textColor = _palette.textMuted;
}

- (BOOL)acceptsFirstMouse:(NSEvent*)event {
  return YES;
}

- (NSView*)hitTest:(NSPoint)point {
  NSPoint localPoint = [self convertPoint:point fromView:self.superview];
  return NSPointInRect(localPoint, self.bounds) ? self : nil;
}

- (void)mouseDown:(NSEvent*)event {
  if (self.onClick) self.onClick();
}
- (void)mouseDragged:(NSEvent*)event {
  DragParentWindowWithEvent(self.window, event);
}

- (void)resetCursorRects {
  [self addCursorRect:self.bounds cursor:[NSCursor pointingHandCursor]];
}

@end

// MARK: - Profile pill
//
// Mirrors the React `<ProfileSwitcherButton variant="pill" />` rendering
// inside the sidebar header: a ~30px-tall bordered pill with a 12pt
// medium label, 8px x-padding, 10px corner radius, primary text
// colour, and the `--theme-border-default` border token.
@interface BSSidebarOverlayProfilePill : NSView
@property(nonatomic, copy, nullable) void (^onClick)(NSRect pillScreenRect);
- (instancetype)initWithFrame:(NSRect)frame
                         text:(NSString*)text
                      palette:(BSSidebarPalette*)palette;
- (CGFloat)preferredWidthForText:(NSString*)text;
- (void)setText:(NSString*)text;
@end

@implementation BSSidebarOverlayProfilePill {
  BSSidebarPalette* _palette;
  NSTrackingArea* _trackingArea;
  NSTextField* _label;
  BOOL _hovered;
  BOOL _pressed;
}
- (BOOL)isFlipped {
  return YES;
}
- (instancetype)initWithFrame:(NSRect)frame
                         text:(NSString*)text
                      palette:(BSSidebarPalette*)palette {
  self = [super initWithFrame:frame];
  if (!self) return nil;
  _palette = palette;
  self.wantsLayer = YES;
  self.layer.cornerRadius = 10;
  self.layer.borderWidth = 1.4;
  self.layer.borderColor = palette.profilePillBorder.CGColor;
  self.layer.backgroundColor = NSColor.clearColor.CGColor;

  _label = [NSTextField labelWithString:text.length > 0 ? text : @"Profile"];
  _label.font = [NSFont systemFontOfSize:12 weight:NSFontWeightMedium];
  _label.textColor = palette.textPrimary;
  _label.lineBreakMode = NSLineBreakByTruncatingTail;
  _label.frame = NSMakeRect(8, (NSHeight(frame) - 16) / 2.0, NSWidth(frame) - 16, 16);
  [self addSubview:_label];
  [self applyBackgroundForState];
  return self;
}
- (CGFloat)preferredWidthForText:(NSString*)text {
  return MeasureProfilePillTextWidth(text) + 16;
}
- (void)setText:(NSString*)text {
  _label.stringValue = text.length > 0 ? text : @"Profile";
  NSRect frame = self.frame;
  frame.size.width = [self preferredWidthForText:text];
  self.frame = frame;
  _label.frame = NSMakeRect(8, (NSHeight(frame) - 16) / 2.0, NSWidth(frame) - 16, 16);
}
- (void)updateTrackingAreas {
  if (_trackingArea) {
    [self removeTrackingArea:_trackingArea];
  }
  _trackingArea = [[NSTrackingArea alloc]
      initWithRect:self.bounds
           options:NSTrackingMouseEnteredAndExited | NSTrackingActiveInActiveApp |
                   NSTrackingInVisibleRect
             owner:self
          userInfo:nil];
  [self addTrackingArea:_trackingArea];
  [super updateTrackingAreas];
}
- (void)mouseEntered:(NSEvent*)event {
  _hovered = YES;
  [self applyBackgroundForState];
}
- (void)mouseExited:(NSEvent*)event {
  _hovered = NO;
  _pressed = NO;
  [self applyBackgroundForState];
}
- (BOOL)acceptsFirstMouse:(NSEvent*)event {
  return YES;
}
- (NSView*)hitTest:(NSPoint)point {
  NSPoint localPoint = [self convertPoint:point fromView:self.superview];
  return NSPointInRect(localPoint, self.bounds) ? self : nil;
}
- (void)mouseDown:(NSEvent*)event {
  _pressed = YES;
  [self applyBackgroundForState];
}
- (void)mouseDragged:(NSEvent*)event {
  _pressed = NO;
  [self applyBackgroundForState];
  DragParentWindowWithEvent(self.window, event);
}
- (void)mouseUp:(NSEvent*)event {
  BOOL shouldOpen = _pressed && NSPointInRect([self convertPoint:event.locationInWindow fromView:nil], self.bounds);
  _pressed = NO;
  [self applyBackgroundForState];
  if (!shouldOpen || !self.onClick || !self.window) return;
  NSRect windowRect = [self convertRect:self.bounds toView:nil];
  NSRect screenRect = [self.window convertRectToScreen:windowRect];
  self.onClick(screenRect);
}
- (void)resetCursorRects {
  [self addCursorRect:self.bounds cursor:[NSCursor pointingHandCursor]];
}
- (void)applyBackgroundForState {
  if (_pressed) {
    self.layer.backgroundColor = [NSColor colorWithSRGBRed:0 green:0 blue:0 alpha:0.16].CGColor;
  } else if (_hovered) {
    self.layer.backgroundColor = [NSColor colorWithSRGBRed:0 green:0 blue:0 alpha:0.08].CGColor;
  } else {
    self.layer.backgroundColor = NSColor.clearColor.CGColor;
  }
}
@end

// MARK: - Search trigger
//
// Mirrors `.tab-search-trigger` (the chevron-down button pinned to the
// right of the sidebar header): 42×32 transparent button, 10px corner
// radius, chevron icon at ~18pt with stroke 2.
@interface BSSidebarOverlaySearchTrigger : NSView
@property(nonatomic, copy, nullable) void (^onClick)(NSRect triggerScreenRect);
- (instancetype)initWithFrame:(NSRect)frame palette:(BSSidebarPalette*)palette;
@end

@implementation BSSidebarOverlaySearchTrigger {
  NSTrackingArea* _trackingArea;
  NSImageView* _icon;
  BSSidebarPalette* _palette;
  BOOL _hovered;
  BOOL _pressed;
}
- (BOOL)isFlipped {
  return YES;
}
- (instancetype)initWithFrame:(NSRect)frame palette:(BSSidebarPalette*)palette {
  self = [super initWithFrame:frame];
  if (!self) return nil;
  _palette = palette;
  self.wantsLayer = YES;
  self.layer.cornerRadius = 10;
  self.layer.backgroundColor = NSColor.clearColor.CGColor;

  if (@available(macOS 11.0, *)) {
    _icon = [[NSImageView alloc] initWithFrame:NSMakeRect((NSWidth(frame) - 16) / 2.0,
                                                          (NSHeight(frame) - 16) / 2.0,
                                                          16, 16)];
    NSImage* image = [NSImage imageWithSystemSymbolName:@"chevron.down"
                                accessibilityDescription:@"Search tabs"];
    NSImageSymbolConfiguration* config =
        [NSImageSymbolConfiguration configurationWithPointSize:14
                                                        weight:NSFontWeightMedium];
    image = [image imageWithSymbolConfiguration:config];
    _icon.image = image;
    _icon.contentTintColor = palette.iconChrome;
    [self addSubview:_icon];
  }
  return self;
}
- (void)updateTrackingAreas {
  if (_trackingArea) {
    [self removeTrackingArea:_trackingArea];
  }
  _trackingArea = [[NSTrackingArea alloc]
      initWithRect:self.bounds
           options:NSTrackingMouseEnteredAndExited | NSTrackingActiveInActiveApp |
                   NSTrackingInVisibleRect
             owner:self
          userInfo:nil];
  [self addTrackingArea:_trackingArea];
  [super updateTrackingAreas];
}
- (void)mouseEntered:(NSEvent*)event {
  _hovered = YES;
  [self applyBackgroundForState];
}
- (void)mouseExited:(NSEvent*)event {
  _hovered = NO;
  _pressed = NO;
  [self applyBackgroundForState];
}
- (BOOL)acceptsFirstMouse:(NSEvent*)event {
  return YES;
}
- (NSView*)hitTest:(NSPoint)point {
  NSPoint localPoint = [self convertPoint:point fromView:self.superview];
  return NSPointInRect(localPoint, self.bounds) ? self : nil;
}
- (void)mouseDown:(NSEvent*)event {
  _pressed = YES;
  [self applyBackgroundForState];
}
- (void)mouseDragged:(NSEvent*)event {
  _pressed = NO;
  [self applyBackgroundForState];
  DragParentWindowWithEvent(self.window, event);
}
- (void)mouseUp:(NSEvent*)event {
  BOOL shouldOpen = _pressed && NSPointInRect([self convertPoint:event.locationInWindow fromView:nil], self.bounds);
  _pressed = NO;
  [self applyBackgroundForState];
  if (!shouldOpen || !self.onClick || !self.window) return;
  NSRect windowRect = [self convertRect:self.bounds toView:nil];
  NSRect screenRect = [self.window convertRectToScreen:windowRect];
  self.onClick(screenRect);
}
- (void)resetCursorRects {
  [self addCursorRect:self.bounds cursor:[NSCursor pointingHandCursor]];
}
- (void)applyBackgroundForState {
  if (_pressed) {
    self.layer.backgroundColor = [NSColor colorWithSRGBRed:0 green:0 blue:0 alpha:0.16].CGColor;
    _icon.contentTintColor = _palette.textPrimary;
  } else if (_hovered) {
    self.layer.backgroundColor = _palette.tabHoverBg.CGColor;
    _icon.contentTintColor = _palette.textPrimary;
  } else {
    self.layer.backgroundColor = NSColor.clearColor.CGColor;
    _icon.contentTintColor = _palette.iconChrome;
  }
}
@end

@interface BSSidebarOverlay : NSObject
@property(nonatomic, strong, nullable) NSPanel* panel;
@property(nonatomic, strong, nullable) NSString* activePromptId;
@property(nonatomic, weak, nullable) NSWindow* parentWindow;
@property(nonatomic) napi_threadsafe_function intentTsfn;
@property(nonatomic, assign) BOOL animatingIn;

// Subview references retained so we can rebuild the panel's contents in
// place when `showWithPromptId` is called again with the same prompt id
// (e.g. after the React state updates the active tab or the tab list).
// Without these, every state change would tear the panel down and
// recreate it — visibly flickering the user's hover-peek session.
@property(nonatomic, strong, nullable) BSSidebarOverlayCardView* card;
@property(nonatomic, strong, nullable) NSView* cardShadow;
@property(nonatomic, strong, nullable) NSScrollView* scrollView;
@property(nonatomic, strong, nullable) NSView* documentView;
@property(nonatomic, strong, nullable) BSSidebarOverlayNewTabRow* addTabRow;
@property(nonatomic, strong, nullable) BSSidebarOverlayProfilePill* profilePill;
@property(nonatomic, strong, nullable) BSSidebarOverlaySearchTrigger* searchTrigger;
@property(nonatomic, strong, nullable) BSSidebarPalette* palette;
@property(nonatomic, strong) NSMutableDictionary<NSNumber*, BSSidebarOverlayRow*>* tabRowsById;
@property(nonatomic, strong) NSArray<NSNumber*>* orderedTabIds;
@property(nonatomic, assign) BOOL dragActive;
@property(nonatomic, assign) BOOL suppressHideForTabGesture;
@property(nonatomic, assign) NSInteger dragTabId;
@property(nonatomic, assign) BOOL dragSourceRowDimmed;
@property(nonatomic, copy) NSString* dragStage;
@property(nonatomic, strong, nullable) id dragEventMonitor;
@property(nonatomic, assign) NSPoint dragStartWindowPoint;
@property(nonatomic, assign) NSPoint dragLatestScreenPoint;
@property(nonatomic, assign) NSRect dragStartScreenRect;
@property(nonatomic, assign) NSInteger lastReorderTargetIndex;
@property(nonatomic, assign) BOOL dragSourceRowCollapsed;
@property(nonatomic, assign) CGFloat panelContentWidth;
@property(nonatomic, assign) CGFloat panelContentHeight;
@property(nonatomic, assign) BOOL nativeTargetSuppressed;

+ (instancetype)sharedInstance;
- (BOOL)showWithPromptId:(NSString*)promptId
              sourceView:(NSView*)sourceView
                 payload:(NSDictionary*)payload
              intentTsfn:(napi_threadsafe_function)intentTsfn;
- (BOOL)hideForPromptId:(NSString*)promptId;
- (BOOL)hideForPromptId:(NSString*)promptId notifyDismiss:(BOOL)notifyDismiss;
- (BOOL)applyNativeTargetSuppression:(BOOL)suppressed;
@end

@implementation BSSidebarOverlay

+ (instancetype)sharedInstance {
  static BSSidebarOverlay* instance;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    instance = [[BSSidebarOverlay alloc] init];
  });
  return instance;
}

- (NSArray<BSSidebarOverlayTab*>*)tabsFromPayload:(NSDictionary*)payload {
  NSArray* rawTabs = payload[@"tabs"];
  if (![rawTabs isKindOfClass:[NSArray class]]) return @[];
  NSMutableArray<BSSidebarOverlayTab*>* tabs = [NSMutableArray array];
  for (id raw in rawTabs) {
    if (![raw isKindOfClass:[NSDictionary class]]) continue;
    NSDictionary* dict = (NSDictionary*)raw;
    BSSidebarOverlayTab* tab = [[BSSidebarOverlayTab alloc] init];
    tab.tabId = [dict[@"tabId"] integerValue];
    tab.title = [dict[@"title"] isKindOfClass:[NSString class]] ? dict[@"title"] : @"New Tab";
    tab.active = [dict[@"active"] respondsToSelector:@selector(boolValue)] && [dict[@"active"] boolValue];
    NSString* favicon = [dict[@"faviconDataUri"] isKindOfClass:[NSString class]]
        ? dict[@"faviconDataUri"]
        : @"";
    tab.favicon = DecodeFaviconDataUri(favicon) ?: FallbackImage();
    NSArray* rawLeaves = dict[@"leaves"];
    if ([rawLeaves isKindOfClass:[NSArray class]] && rawLeaves.count > 1) {
      NSMutableArray<BSSidebarOverlayTab*>* leaves = [NSMutableArray arrayWithCapacity:rawLeaves.count];
      BOOL anyLeafActive = NO;
      for (id rawLeaf in rawLeaves) {
        if (![rawLeaf isKindOfClass:[NSDictionary class]]) continue;
        NSDictionary* leafDict = (NSDictionary*)rawLeaf;
        BSSidebarOverlayTab* leaf = [[BSSidebarOverlayTab alloc] init];
        leaf.tabId = [leafDict[@"tabId"] integerValue];
        leaf.title = [leafDict[@"title"] isKindOfClass:[NSString class]] ? leafDict[@"title"] : @"New Tab";
        leaf.active = [leafDict[@"active"] respondsToSelector:@selector(boolValue)] && [leafDict[@"active"] boolValue];
        NSString* leafFavicon = [leafDict[@"faviconDataUri"] isKindOfClass:[NSString class]]
            ? leafDict[@"faviconDataUri"]
            : @"";
        leaf.favicon = DecodeFaviconDataUri(leafFavicon) ?: FallbackImage();
        anyLeafActive = anyLeafActive || leaf.active;
        [leaves addObject:leaf];
      }
      if (leaves.count > 1) {
        tab.leaves = leaves;
        tab.active = anyLeafActive;
      }
    }
    [tabs addObject:tab];
  }
  return tabs;
}

// Action handlers used to close the panel after every interaction
// (`hideForPromptId:notifyDismiss:NO`). That made the overlay feel like
// a one-shot menu rather than a persistent peek-style sidebar — the
// user couldn't click a tab, glance at the page, and click another tab
// without re-triggering the hover hot zone.
//
// They now dispatch only the JS intent. The renderer responds by
// updating its React state and re-invoking `showSidebarOverlay` with
// the same `promptId`; `showWithPromptId` rebuilds the tab rows in
// place (see the same-prompt branch), so the panel reflects the new
// active tab / closed tab / inserted tab without any teardown flicker.
// The panel still auto-hides on mouse exit via `scheduleHideAfterMouseExit`.
- (void)handleSelectTab:(NSInteger)tabId {
  [self dispatchAction:@"select" tabId:@(tabId)];
}

- (void)handleCloseTab:(NSInteger)tabId {
  [self dispatchAction:@"close-tab" tabId:@(tabId)];
}

- (void)handleNewTab {
  [self dispatchAction:@"new-tab" tabId:nil];
}

- (void)handleTabMouseDown:(NSInteger)tabId event:(NSEvent*)event rowScreenRect:(NSRect)rowScreenRect {
  self.suppressHideForTabGesture = YES;
  self.dragActive = YES;
  self.dragTabId = tabId;
  self.dragStage = @"pressed";
  self.dragStartWindowPoint = event.locationInWindow;
  self.dragLatestScreenPoint = [self screenPointForEvent:event];
  self.dragStartScreenRect = rowScreenRect;
  self.lastReorderTargetIndex = NSNotFound;
  self.dragSourceRowCollapsed = NO;
  if (self.dragEventMonitor) {
    [NSEvent removeMonitor:self.dragEventMonitor];
    self.dragEventMonitor = nil;
  }
  __weak BSSidebarOverlay* weakSelf = self;
  self.dragEventMonitor = [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskLeftMouseDragged | NSEventMaskLeftMouseUp
                                                                handler:^NSEvent* _Nullable(NSEvent* monitorEvent) {
    BSSidebarOverlay* strongSelf = weakSelf;
    if (!strongSelf || !strongSelf.dragActive) return monitorEvent;
    NSInteger activeTabId = strongSelf.dragTabId;
    BSSidebarOverlayRow* activeRow = strongSelf.tabRowsById[@(activeTabId)];
    NSRect activeRowRect = activeRow ? [strongSelf screenRectForView:activeRow] : strongSelf.dragStartScreenRect;
    if (monitorEvent.type == NSEventTypeLeftMouseDragged) {
      [strongSelf handleTabMouseDragged:activeTabId event:monitorEvent rowScreenRect:activeRowRect];
      return nil;
    }
    if (monitorEvent.type == NSEventTypeLeftMouseUp) {
      [strongSelf handleTabMouseUp:activeTabId selectedTabId:activeTabId event:monitorEvent rowScreenRect:activeRowRect];
      return nil;
    }
    return monitorEvent;
  }];
  [self dispatchAction:@"drag-prime"
                 tabId:@(tabId)
               screenX:nil
               screenY:nil
                 width:nil
                height:nil
                 extra:@{
                   @"pointer": PointForIntent(self.dragLatestScreenPoint),
                   @"tabRect": RectForIntent(rowScreenRect),
                   @"stripRect": RectForIntent([self tabStripScreenRect]),
                 }];
}

- (void)handleTabMouseDragged:(NSInteger)tabId event:(NSEvent*)event rowScreenRect:(NSRect)rowScreenRect {
  if (!self.dragActive || self.dragTabId != tabId) return;
  NSPoint screenPoint = [self screenPointForEvent:event];
  self.dragLatestScreenPoint = screenPoint;

  CGFloat deltaY = event.locationInWindow.y - self.dragStartWindowPoint.y;
  NSRect stripRect = [self tabStripScreenRect];
  BOOL outsideStripBand = screenPoint.x < NSMinX(stripRect) - kSidebarOverlayTabTearOutDistance ||
                          screenPoint.x > NSMaxX(stripRect) + kSidebarOverlayTabTearOutDistance;

  if ([self.dragStage isEqualToString:@"pressed"]) {
    BOOL intendsLift = outsideStripBand;
    BOOL intendsReorder = !outsideStripBand && fabs(deltaY) >= kSidebarOverlayTabReorderDistance;
    if (!intendsLift && !intendsReorder) return;
    self.dragStage = intendsLift ? @"lifting" : @"reordering";
    [self setDragSourceRowDimmed:YES];
    [self setDragSourceRowCollapsed:intendsLift animated:YES];
    [self dispatchAction:@"drag-begin-preview"
                   tabId:@(tabId)
                 screenX:nil
                 screenY:nil
                   width:nil
                  height:nil
                   extra:@{
                     @"phase": self.dragStage,
                     @"pointer": PointForIntent(screenPoint),
                     @"tabRect": RectForIntent(self.dragStartScreenRect),
                     @"stripRect": RectForIntent(stripRect),
                   }];
    if (intendsLift) {
      [self dispatchAction:@"drag-lift" tabId:@(tabId)];
    }
  }

  if ([self.dragStage isEqualToString:@"lifting"]) {
    if (!outsideStripBand) {
      self.dragStage = @"reordering";
      [self setDragSourceRowCollapsed:NO animated:YES];
      [self dispatchAction:@"drag-return"
                     tabId:@(tabId)
                   screenX:nil
                   screenY:nil
                     width:nil
                    height:nil
                     extra:@{@"pointer": PointForIntent(screenPoint)}];
    } else {
      [self dispatchAction:@"drag-update"
                     tabId:@(tabId)
                   screenX:nil
                   screenY:nil
                     width:nil
                    height:nil
                     extra:@{
                       @"phase": @"lifting",
                       @"pointer": PointForIntent(screenPoint),
                     }];
      return;
    }
  }

  if ([self.dragStage isEqualToString:@"reordering"]) {
    if (outsideStripBand) {
      self.dragStage = @"lifting";
      [self setDragSourceRowCollapsed:YES animated:YES];
      [self dispatchAction:@"drag-lift" tabId:@(tabId)];
      [self dispatchAction:@"drag-update"
                     tabId:@(tabId)
                   screenX:nil
                   screenY:nil
                     width:nil
                    height:nil
                     extra:@{
                       @"phase": @"lifting",
                       @"pointer": PointForIntent(screenPoint),
                     }];
      return;
    }

    NSInteger targetIndex = [self reorderTargetIndexForScreenY:screenPoint.y draggedTabId:tabId];
    if (targetIndex != self.lastReorderTargetIndex) {
      self.lastReorderTargetIndex = targetIndex;
      [self applyNativeReorderForTabId:tabId targetIndex:targetIndex];
      [self dispatchAction:@"drag-reorder"
                     tabId:@(tabId)
                   screenX:nil
                   screenY:nil
                     width:nil
                    height:nil
                     extra:@{@"targetIndex": @(targetIndex)}];
    }
    BSSidebarOverlayRow* currentRow = self.tabRowsById[@(tabId)];
    NSRect currentRowScreenRect = currentRow ? [self screenRectForView:currentRow] : rowScreenRect;
    [self dispatchAction:@"drag-update"
                   tabId:@(tabId)
                 screenX:nil
                 screenY:nil
                   width:nil
                  height:nil
                   extra:@{
                     @"phase": @"reordering",
                     @"pointer": PointForIntent(screenPoint),
                     @"tabRect": RectForIntent(currentRowScreenRect),
                     @"stripRect": RectForIntent(stripRect),
                   }];
  }
}

- (void)handleTabMouseUp:(NSInteger)tabId selectedTabId:(NSInteger)selectedTabId event:(NSEvent*)event rowScreenRect:(NSRect)rowScreenRect {
  if (!self.dragActive || self.dragTabId != tabId) {
    [self handleSelectTab:selectedTabId];
    return;
  }
  NSPoint screenPoint = [self screenPointForEvent:event];
  NSString* stage = self.dragStage ?: @"pressed";
  if ([stage isEqualToString:@"pressed"]) {
    [self resetDragSession];
    [self dispatchAction:@"drag-cancel" tabId:@(tabId)];
    [self handleSelectTab:selectedTabId];
    return;
  }
  NSRect stripRect = [self tabStripScreenRect];
  BOOL outsideStripBand = screenPoint.x < NSMinX(stripRect) - kSidebarOverlayTabTearOutDistance ||
                          screenPoint.x > NSMaxX(stripRect) + kSidebarOverlayTabTearOutDistance;
  [self dispatchAction:@"drag-end"
                 tabId:@(tabId)
               screenX:nil
               screenY:nil
                 width:nil
                height:nil
                 extra:@{
                   @"phase": stage,
                   @"pointer": PointForIntent(screenPoint),
                   @"tabRect": RectForIntent(rowScreenRect),
                   @"stripRect": RectForIntent(stripRect),
                   @"releasedOutside": @(outsideStripBand),
                 }];
  [self resetDragSession];
}

- (void)publishTargetLayout {
  if (!self.scrollView || self.orderedTabIds.count == 0) return;
  NSMutableArray<NSDictionary*>* slots = [NSMutableArray arrayWithCapacity:self.orderedTabIds.count];
  for (NSNumber* tabIdNumber in self.orderedTabIds) {
    BSSidebarOverlayRow* row = self.tabRowsById[tabIdNumber];
    if (!row) continue;
    [slots addObject:@{
      @"tabId": tabIdNumber,
      @"rect": RectForIntent([self screenRectForView:row]),
    }];
  }
  [self dispatchAction:@"target-layout"
                 tabId:nil
               screenX:nil
               screenY:nil
                 width:nil
                height:nil
                 extra:@{
                   @"tabBarRect": RectForIntent([self tabStripScreenRect]),
                   @"slots": slots,
                 }];
}

- (void)handleProfileMenuAtScreenRect:(NSRect)screenRect {
  // `showProfileSwitcherMenu` expects Electron-style screen coordinates
  // (origin at the top-left of the primary screen), then the shared
  // settings bridge converts them back into Cocoa coordinates. This
  // overlay starts with a native Cocoa screen rect (origin bottom-left),
  // so convert to the same contract the React profile button uses:
  // x = left edge, y = bottom edge + gap in top-left-origin space.
  CGFloat screenHeight = NSScreen.screens.firstObject.frame.size.height;
  [self dispatchAction:@"profile-menu"
                 tabId:nil
               screenX:@(llround(NSMinX(screenRect)))
               screenY:@(llround(screenHeight - NSMinY(screenRect) + 4))];
}

- (void)handleTabSearchAtScreenRect:(NSRect)screenRect {
  CGFloat screenHeight = NSScreen.screens.firstObject.frame.size.height;
  [self dispatchAction:@"tab-search"
                 tabId:nil
               screenX:@(llround(NSMinX(screenRect)))
               screenY:@(llround(screenHeight - NSMaxY(screenRect)))
                 width:@(llround(NSWidth(screenRect)))
                height:@(llround(NSHeight(screenRect)))];
}

- (void)openTabSearchFromSearchTriggerIfRequested:(NSDictionary*)payload {
  if (![payload[@"openTabSearch"] respondsToSelector:@selector(boolValue)] ||
      ![payload[@"openTabSearch"] boolValue]) {
    return;
  }
  BSSidebarOverlaySearchTrigger* searchTrigger = self.searchTrigger;
  if (!searchTrigger.window) return;
  NSRect windowRect = [searchTrigger convertRect:searchTrigger.bounds toView:nil];
  [self handleTabSearchAtScreenRect:[searchTrigger.window convertRectToScreen:windowRect]];
}

- (void)dispatchAction:(NSString*)action tabId:(NSNumber*)tabId {
  [self dispatchAction:action tabId:tabId screenX:nil screenY:nil width:nil height:nil];
}

- (void)dispatchAction:(NSString*)action
                 tabId:(NSNumber*)tabId
               screenX:(NSNumber*)screenX
               screenY:(NSNumber*)screenY {
  [self dispatchAction:action tabId:tabId screenX:screenX screenY:screenY width:nil height:nil];
}

- (void)dispatchAction:(NSString*)action
                 tabId:(NSNumber*)tabId
               screenX:(NSNumber*)screenX
               screenY:(NSNumber*)screenY
                 width:(NSNumber*)width
                height:(NSNumber*)height {
  [self dispatchAction:action
                 tabId:tabId
               screenX:screenX
               screenY:screenY
                 width:width
                height:height
                 extra:nil];
}

- (void)dispatchAction:(NSString*)action
                 tabId:(NSNumber*)tabId
               screenX:(NSNumber*)screenX
               screenY:(NSNumber*)screenY
                 width:(NSNumber*)width
                height:(NSNumber*)height
                 extra:(NSDictionary*)extra {
  if (!self.intentTsfn) return;
  NSString* json = SerializeIntent(action, tabId, screenX, screenY, width, height, extra);
  auto* payload = new std::string([json UTF8String]);
  napi_acquire_threadsafe_function(self.intentTsfn);
  napi_call_threadsafe_function(self.intentTsfn, payload, napi_tsfn_blocking);
  napi_release_threadsafe_function(self.intentTsfn, napi_tsfn_release);
}

- (void)replaceIntentTsfn:(napi_threadsafe_function)intentTsfn {
  if (self.intentTsfn && self.intentTsfn != intentTsfn) {
    napi_release_threadsafe_function(self.intentTsfn, napi_tsfn_release);
  }
  self.intentTsfn = intentTsfn;
}

- (NSPoint)screenPointForEvent:(NSEvent*)event {
  NSRect windowRect = NSMakeRect(event.locationInWindow.x, event.locationInWindow.y, 1, 1);
  NSRect screenRect = [event.window convertRectToScreen:windowRect];
  return screenRect.origin;
}

- (NSRect)screenRectForView:(NSView*)view {
  if (!view.window) return NSZeroRect;
  NSRect windowRect = [view convertRect:view.bounds toView:nil];
  return [view.window convertRectToScreen:windowRect];
}

- (NSRect)tabStripScreenRect {
  return [self screenRectForView:self.scrollView ?: self.card];
}

- (NSInteger)reorderTargetIndexForScreenY:(CGFloat)screenY draggedTabId:(NSInteger)draggedTabId {
  NSInteger targetIndex = 0;
  for (NSNumber* tabIdNumber in self.orderedTabIds) {
    if (tabIdNumber.integerValue == draggedTabId) continue;
    BSSidebarOverlayRow* row = self.tabRowsById[tabIdNumber];
    if (!row) continue;
    NSRect rowRect = [self screenRectForView:row];
    CGFloat midpoint = NSMidY(rowRect);
    if (screenY < midpoint) {
      targetIndex += 1;
    }
  }
  return targetIndex;
}

- (void)layoutRowsForCurrentOrderAnimated:(BOOL)animated {
  CGFloat rowHeight = 34;
  CGFloat rowSpacing = 4;
  CGFloat y = 0;
  NSMutableArray<NSDictionary*>* rowTargets = [NSMutableArray arrayWithCapacity:self.orderedTabIds.count];
  for (NSNumber* tabIdNumber in self.orderedTabIds) {
    BSSidebarOverlayRow* row = self.tabRowsById[tabIdNumber];
    if (!row) continue;
    if (self.dragSourceRowCollapsed && tabIdNumber.integerValue == self.dragTabId) {
      row.hidden = YES;
      continue;
    }
    row.hidden = NO;
    NSRect frame = row.frame;
    frame.origin.y = y;
    [rowTargets addObject:@{@"row": row, @"frame": [NSValue valueWithRect:frame]}];
    y += rowHeight + rowSpacing;
  }
  void (^applyFrames)(void) = ^{
    for (NSDictionary* target in rowTargets) {
      BSSidebarOverlayRow* row = target[@"row"];
      NSValue* value = target[@"frame"];
      if (![row isKindOfClass:[BSSidebarOverlayRow class]] || ![value isKindOfClass:[NSValue class]]) {
        continue;
      }
      if (animated) {
        row.animator.frame = value.rectValue;
      } else {
        row.frame = value.rectValue;
      }
    }
  };
  if (animated) {
    [NSAnimationContext runAnimationGroup:^(NSAnimationContext* context) {
      context.duration = 0.18;
      context.timingFunction = [CAMediaTimingFunction functionWithControlPoints:0.22 :1.0 :0.36 :1.0];
      applyFrames();
    }];
  } else {
    applyFrames();
  }
  NSView* document = self.documentView;
  if (document) {
    NSRect docFrame = document.frame;
    docFrame.size.height = MAX(0, y - rowSpacing);
    document.frame = docFrame;
  }
}

- (void)applyNativeReorderForTabId:(NSInteger)tabId targetIndex:(NSInteger)targetIndex {
  NSMutableArray<NSNumber*>* nextOrder = [NSMutableArray arrayWithCapacity:self.orderedTabIds.count];
  NSNumber* dragged = @(tabId);
  for (NSNumber* candidate in self.orderedTabIds) {
    if (candidate.integerValue != tabId) {
      [nextOrder addObject:candidate];
    }
  }
  NSInteger insertionIndex = MAX(0, MIN(targetIndex, (NSInteger)nextOrder.count));
  [nextOrder insertObject:dragged atIndex:(NSUInteger)insertionIndex];
  self.orderedTabIds = nextOrder;
  [self layoutRowsForCurrentOrderAnimated:YES];
  [self layoutNewTabRowWithPayload:nil animated:YES];
}

- (void)resetDragSession {
  if (self.dragEventMonitor) {
    [NSEvent removeMonitor:self.dragEventMonitor];
    self.dragEventMonitor = nil;
  }
  [self setDragSourceRowCollapsed:NO animated:YES];
  [self setDragSourceRowDimmed:NO];
  self.suppressHideForTabGesture = NO;
  self.dragActive = NO;
  self.dragTabId = 0;
  self.dragStage = nil;
  self.dragStartWindowPoint = NSZeroPoint;
  self.dragLatestScreenPoint = NSZeroPoint;
  self.dragStartScreenRect = NSZeroRect;
  self.lastReorderTargetIndex = NSNotFound;
  self.dragSourceRowCollapsed = NO;
}

- (void)setDragSourceRowDimmed:(BOOL)dimmed {
  if (_dragSourceRowDimmed == dimmed) return;
  _dragSourceRowDimmed = dimmed;
  if (self.dragTabId == 0) return;
  BSSidebarOverlayRow* row = self.tabRowsById[@(self.dragTabId)];
  if (!row) return;
  row.alphaValue = dimmed ? 0.0 : 1.0;
}

- (void)setDragSourceRowCollapsed:(BOOL)collapsed animated:(BOOL)animated {
  if (_dragSourceRowCollapsed == collapsed) return;
  _dragSourceRowCollapsed = collapsed;
  [self layoutRowsForCurrentOrderAnimated:animated];
  [self layoutNewTabRowWithPayload:nil animated:animated];
}

- (BOOL)isMouseInsidePanel {
  if (!self.panel) return NO;
  return NSPointInRect([NSEvent mouseLocation], NSInsetRect(self.panel.frame, -2, -2));
}

- (BOOL)isMouseInsideParentWindow {
  if (!self.parentWindow) return NO;
  return NSPointInRect([NSEvent mouseLocation], self.parentWindow.frame);
}

- (void)scheduleHideAfterMouseExit {
  if (self.animatingIn) return;
  if (self.dragActive || self.suppressHideForTabGesture) return;
  NSString* promptId = [self.activePromptId copy] ?: @"";
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(120 * NSEC_PER_MSEC)),
                 dispatch_get_main_queue(), ^{
    BOOL promptMatches = [promptId isEqualToString:self.activePromptId ?: @""];
    BOOL mouseInside = [self isMouseInsidePanel];
    BOOL insideParentWindow = [self isMouseInsideParentWindow];
    if (!promptMatches) return;
    if (self.dragActive || self.suppressHideForTabGesture) return;
    if (mouseInside) return;
    if (!insideParentWindow) return;
    [self hideForPromptId:promptId];
  });
}

- (void)handleOverlayTrafficLightClose:(id)sender {
  [self.parentWindow performClose:nil];
}

- (void)handleOverlayTrafficLightMiniaturize:(id)sender {
  [self.parentWindow miniaturize:nil];
}

- (void)handleOverlayTrafficLightFullscreen:(id)sender {
  [self.parentWindow toggleFullScreen:nil];
}

- (void)layoutOverlayTrafficLightsForPanel:(NSPanel*)panel
                                    origin:(NSPoint)origin {
  if (!panel) return;
  NSArray<NSNumber*>* buttonKinds = @[
    @(NSWindowCloseButton),
    @(NSWindowMiniaturizeButton),
    @(NSWindowZoomButton),
  ];
  for (NSUInteger i = 0; i < buttonKinds.count; i++) {
    NSWindowButton buttonKind = (NSWindowButton)[buttonKinds[i] integerValue];
    NSButton* button = [panel standardWindowButton:buttonKind];
    if (!button) continue;
    NSRect frame = button.frame;
    frame.origin.x = origin.x + i * 20;
    frame.origin.y = origin.y;
    button.frame = frame;
  }
}

- (void)configureOverlayTrafficLightsForPanel:(NSPanel*)panel
                                       origin:(NSPoint)origin {
  panel.titleVisibility = NSWindowTitleHidden;
  panel.titlebarAppearsTransparent = YES;
  panel.movableByWindowBackground = NO;

  NSArray<NSNumber*>* buttonKinds = @[
    @(NSWindowCloseButton),
    @(NSWindowMiniaturizeButton),
    @(NSWindowZoomButton),
  ];
  SEL actions[] = {
    @selector(handleOverlayTrafficLightClose:),
    @selector(handleOverlayTrafficLightMiniaturize:),
    @selector(handleOverlayTrafficLightFullscreen:),
  };

  for (NSUInteger i = 0; i < buttonKinds.count; i++) {
    NSWindowButton buttonKind = (NSWindowButton)[buttonKinds[i] integerValue];
    NSButton* button = [panel standardWindowButton:buttonKind];
    if (!button) continue;
    button.hidden = NO;
    button.enabled = YES;
    button.target = self;
    button.action = actions[i];

    // Keep these controls in the panel's native titlebar container. Moving
    // BrowserWindow-owned private button objects between windows caused
    // AppKit to re-layout them after clicks. Panel-owned standard buttons
    // keep color, hover, and position stable while delegating actions to
    // the parent BrowserWindow.
  }
  [self layoutOverlayTrafficLightsForPanel:panel origin:origin];
}

// Opinionated default width for the hover-peek sidebar overlay. The
// React sidebar persists its own preferred width (180–360 px) in
// localStorage; the user explicitly does not want this overlay to
// follow that — they want a roomy, fixed peek surface that doesn't
// inherit a previous narrow drag-resize. Any payload-supplied `width`
// is intentionally ignored. If you want to change this, change the
// constant; the React side no longer participates in width sizing.
static const CGFloat kSidebarOverlayContentWidth = 280.0;
static const CGFloat kSidebarOverlayTrafficLightX = 19.0;
static const CGFloat kSidebarOverlayTrafficLightY = -6.0;
static const CGFloat kSidebarOverlayTrafficLightClusterWidth = 52.0;
static const CGFloat kSidebarOverlayProfileAfterTrafficGap = 14.0;
static const CGFloat kSidebarOverlayTabReorderDistance = 6.0;
static const CGFloat kSidebarOverlayTabTearOutDistance = 12.0;

- (BOOL)showWithPromptId:(NSString*)promptId
              sourceView:(NSView*)sourceView
                 payload:(NSDictionary*)payload
              intentTsfn:(napi_threadsafe_function)intentTsfn {
  if (!promptId.length || !sourceView.window || !payload) return NO;

  BOOL samePrompt = self.panel && [promptId isEqualToString:self.activePromptId ?: @""];

  // Same-prompt re-show: the React side calls `showSidebarOverlay`
  // again whenever its tabs / activeTabId / profileName change while
  // the overlay is visible. We keep the existing panel and reuse its
  // header / footer / scroll view so the user sees the new state
  // appear in place rather than the panel tearing down and animating
  // back in. Without this, the no-dismiss behavior on click would
  // leave the overlay showing stale data after a tab select.
  if (samePrompt) {
    [self replaceIntentTsfn:intentTsfn];
    [self refreshContentsWithPayload:payload];
    [self openTabSearchFromSearchTriggerIfRequested:payload];
    return YES;
  }

  [self hideForPromptId:self.activePromptId ?: @""];
  self.activePromptId = promptId;
  self.parentWindow = sourceView.window;
  [self replaceIntentTsfn:intentTsfn];

  // Geometry. Keep a small transparent cushion around the visible card
  // on every side. Without a real cushion inside the panel, the card's
  // rounded layer sits flush against the NSPanel/content-view bounds and
  // the antialiased corner pixels get clipped, most visibly on the left
  // edge where the panel itself is flush with the BrowserWindow.
  CGFloat width = kSidebarOverlayContentWidth;
  CGFloat contentInset = 3;
  CGFloat panelWidth = width + contentInset * 2;
  CGFloat margin = 0;
  CGFloat top = 0;
  CGFloat bottom = 0;
  CGFloat height = MAX(280, sourceView.bounds.size.height - top - bottom);
  CGFloat cardHeight = MAX(1, height - contentInset * 2);
  BSSidebarPalette* palette =
      [BSSidebarPalette paletteForAppearance:sourceView.window.effectiveAppearance];
  self.palette = palette;
  self.panelContentWidth = width;
  self.panelContentHeight = height;

  BSSidebarOverlayView* root = [[BSSidebarOverlayView alloc] initWithFrame:NSMakeRect(0, 0, panelWidth, height)];
  root.wantsLayer = YES;
  __weak BSSidebarOverlay* weakSelf = self;
  root.onMouseEntered = ^{
    weakSelf.animatingIn = NO;
  };
  root.onMouseExited = ^{
    [weakSelf scheduleHideAfterMouseExit];
  };

  NSView* cardShadow = [[NSView alloc] initWithFrame:NSMakeRect(contentInset, contentInset, width, cardHeight)];
  cardShadow.wantsLayer = YES;
  cardShadow.layer.shadowColor = [NSColor colorWithSRGBRed:0 green:0 blue:0 alpha:1].CGColor;
  cardShadow.layer.shadowOpacity = 0.18;
  cardShadow.layer.shadowRadius = 18;
  cardShadow.layer.shadowOffset = CGSizeMake(0, -4);
  CGPathRef shadowPath =
      CGPathCreateWithRoundedRect(NSRectToCGRect(cardShadow.bounds), 8, 8, nullptr);
  cardShadow.layer.shadowPath = shadowPath;
  CGPathRelease(shadowPath);
  [root addSubview:cardShadow];
  self.cardShadow = cardShadow;

  BSSidebarOverlayCardView* card = [[BSSidebarOverlayCardView alloc] initWithFrame:cardShadow.bounds];
  card.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
  card.material = NSVisualEffectMaterialPopover;
  card.blendingMode = NSVisualEffectBlendingModeBehindWindow;
  card.state = NSVisualEffectStateActive;
  card.wantsLayer = YES;
  card.layer.cornerRadius = 8;
  card.layer.cornerCurve = kCACornerCurveContinuous;
  card.layer.maskedCorners = kCALayerMinXMinYCorner |
                             kCALayerMinXMaxYCorner |
                             kCALayerMaxXMinYCorner |
                             kCALayerMaxXMaxYCorner;
  card.layer.masksToBounds = YES;
  [cardShadow addSubview:card];
  self.card = card;

  // ── Header (mirrors the left side of a native macOS titlebar) ─────
  // The overlay panel owns real AppKit traffic lights in its titlebar
  // container. They are targeted at the parent BrowserWindow so their
  // actions match the app-level controls (including fullscreen).
  CGFloat headerHeight = 46;
  CGFloat headerPaddingLeft =
      kSidebarOverlayTrafficLightX + kSidebarOverlayTrafficLightClusterWidth +
      kSidebarOverlayProfileAfterTrafficGap;
  CGFloat headerPaddingRight = 8;
  CGFloat searchSize = 32;
  CGFloat pillHeight = 32;
  CGFloat pillTrailingGap = 6;
  CGFloat pillX = headerPaddingLeft - 7;
  CGFloat pillY = (headerHeight - pillHeight) / 2.0 + 2;

  NSString* profileName = [payload[@"profileName"] isKindOfClass:[NSString class]]
      ? payload[@"profileName"]
      : @"Profile";
  CGFloat maxPillWidth = width - pillX - headerPaddingRight -
      searchSize - pillTrailingGap;
  CGFloat pillTextWidth = MeasureProfilePillTextWidth(profileName) + 16;
  CGFloat pillWidth = MIN(maxPillWidth, pillTextWidth);
  NSRect pillFrame = NSMakeRect(pillX, pillY, pillWidth, pillHeight);
  BSSidebarOverlayProfilePill* pill =
      [[BSSidebarOverlayProfilePill alloc] initWithFrame:pillFrame
                                                    text:profileName
                                                 palette:palette];
  __weak BSSidebarOverlay* weakOverlayProfile = self;
  pill.onClick = ^(NSRect pillScreenRect) {
    [weakOverlayProfile handleProfileMenuAtScreenRect:pillScreenRect];
  };
  [card addSubview:pill];
  self.profilePill = pill;

  NSRect searchFrame = NSMakeRect(width - headerPaddingRight - searchSize,
                                  (headerHeight - searchSize) / 2.0,
                                  searchSize, searchSize);
  BSSidebarOverlaySearchTrigger* search =
      [[BSSidebarOverlaySearchTrigger alloc] initWithFrame:searchFrame
                                                   palette:palette];
  __weak BSSidebarOverlay* weakOverlaySearch = self;
  search.onClick = ^(NSRect triggerScreenRect) {
    [weakOverlaySearch handleTabSearchAtScreenRect:triggerScreenRect];
  };
  [card addSubview:search];
  self.searchTrigger = search;

  // ── Tab list (`.tabs-sidebar__list` + `.tabs-sidebar__item`) ─────
  // 8px horizontal padding, 8px top inset, 4px gap between rows. The
  // React sidebar sets `padding: 8px 8px 4px 8px`; we match here.
  CGFloat listX = 8;
  CGFloat listTopInset = 8;
  CGFloat listBottomInset = 4;
  CGFloat rowHeight = 34;
  CGFloat rowSpacing = 4;
  CGFloat newTabRowHeight = 34;
  CGFloat footerBottomInset = 8;
  CGFloat listOriginY = headerHeight + listTopInset;
  CGFloat listAvailableHeight =
      MAX(rowHeight + rowSpacing,
          cardHeight - listOriginY - listBottomInset);

  BSSidebarOverlayScrollView* scroll = [[BSSidebarOverlayScrollView alloc]
      initWithFrame:NSMakeRect(listX, listOriginY, width - listX * 2, listAvailableHeight)];
  scroll.drawsBackground = NO;
  scroll.hasVerticalScroller = NO;
  scroll.hasHorizontalScroller = NO;
  scroll.autohidesScrollers = YES;
  scroll.scrollerStyle = NSScrollerStyleOverlay;
  scroll.borderType = NSNoBorder;

  // Document is created empty; `populateTabRowsInDocument:withTabs:`
  // will add rows to it. The flipped subclass + a snug height (set in
  // populate) lay rows out from the top of the scroll viewport so any
  // empty space sits *below* the last tab where the user expects it.
  NSView* document = [[BSSidebarOverlayDocumentView alloc]
      initWithFrame:NSMakeRect(0, 0, NSWidth(scroll.frame), 0)];
  document.wantsLayer = YES;
  scroll.documentView = document;
  [card addSubview:scroll];
  self.scrollView = scroll;
  self.documentView = document;

  // ── Footer (`.tabs-sidebar__footer-item`) ────────────────────────
  // React's sidebar keeps the New Tab row immediately below the final
  // tab while the list is shorter than the sidebar. Mirror that by
  // placing the row after the natural tab stack, clamped so it never
  // runs into the card's bottom inset if there are many tabs.
  NSArray<BSSidebarOverlayTab*>* initialTabs = [self tabsFromPayload:payload];
  CGFloat naturalTabsHeight =
      initialTabs.count * rowHeight + MAX(0, (NSInteger)initialTabs.count - 1) * rowSpacing;
  CGFloat newTabY = MIN(listOriginY + naturalTabsHeight + rowSpacing,
                       cardHeight - footerBottomInset - newTabRowHeight);
  NSRect newTabFrame = NSMakeRect(listX,
                                  newTabY,
                                  width - listX * 2,
                                  newTabRowHeight);
  BSSidebarOverlayNewTabRow* newTab =
      [[BSSidebarOverlayNewTabRow alloc] initWithFrame:newTabFrame
                                               palette:palette];
  __weak BSSidebarOverlay* weakOverlayNewTab = self;
  newTab.onClick = ^{
    [weakOverlayNewTab handleNewTab];
  };
  [card addSubview:newTab];
  self.addTabRow = newTab;

  // Initial population. From here on, refresh-in-place reuses the
  // already-allocated card / scrollview / document via
  // `refreshContentsWithPayload:`.
  [self populateTabRowsWithPayload:payload];

  NSPanel* panel = [[NSPanel alloc]
      initWithContentRect:NSMakeRect(0, 0, panelWidth, height)
                styleMask:NSWindowStyleMaskTitled |
                          NSWindowStyleMaskClosable |
                          NSWindowStyleMaskMiniaturizable |
                          NSWindowStyleMaskResizable |
                          NSWindowStyleMaskFullSizeContentView |
                          NSWindowStyleMaskNonactivatingPanel
                  backing:NSBackingStoreBuffered
                    defer:NO];
  panel.opaque = NO;
  panel.backgroundColor = NSColor.clearColor;
  // The panel rect is intentionally a little larger than the visible
  // card so the card's antialiased rounded corners have breathing room.
  // A native panel shadow is drawn around that rectangular panel rect,
  // which makes the left corners read as clipped/squared. Keep the
  // visible shape owned by the rounded card instead.
  panel.hasShadow = NO;
  panel.contentView = root;
  self.panel = panel;
  panel.level = NSFloatingWindowLevel;
  panel.collectionBehavior = NSWindowCollectionBehaviorFullScreenAuxiliary |
                             NSWindowCollectionBehaviorMoveToActiveSpace;
  panel.ignoresMouseEvents = NO;

  NSRect sourceWindowRect = [sourceView convertRect:sourceView.bounds toView:nil];
  NSRect sourceScreen = [sourceView.window convertRectToScreen:sourceWindowRect];
  NSRect finalFrame = NSMakeRect(sourceScreen.origin.x + margin,
                                 sourceScreen.origin.y + sourceScreen.size.height - top - height,
                                 panelWidth,
                                 height);
  panel.alphaValue = 0.0;
  [panel setFrame:finalFrame display:NO];
  NSRect finalCardShadowFrame = cardShadow.frame;
  NSRect startCardShadowFrame = finalCardShadowFrame;
  startCardShadowFrame.size.width = 1;
  cardShadow.frame = startCardShadowFrame;
  [sourceView.window addChildWindow:panel ordered:NSWindowAbove];
  if (self.nativeTargetSuppressed) {
    [panel orderOut:nil];
  } else {
    [panel orderFront:nil];
  }
  [self configureOverlayTrafficLightsForPanel:panel
                                       origin:NSMakePoint(kSidebarOverlayTrafficLightX,
                                                          kSidebarOverlayTrafficLightY)];
  [self publishTargetLayout];
  [self openTabSearchFromSearchTriggerIfRequested:payload];
  self.animatingIn = YES;

  [NSAnimationContext runAnimationGroup:^(NSAnimationContext* context) {
    context.duration = 0.18;
    context.timingFunction = [CAMediaTimingFunction functionWithControlPoints:0.32 :0.72 :0 :1];
    panel.animator.alphaValue = 1.0;
    cardShadow.animator.frame = finalCardShadowFrame;
  } completionHandler:^{
    self.animatingIn = NO;
  }];
  return YES;
}

// Refresh the visible panel with a new payload — used when the React
// renderer re-invokes `showSidebarOverlay` with the same `promptId`.
// Updates the profile name in the header and rebuilds the tab rows;
// the panel frame, search button, and footer stay put.
- (void)refreshContentsWithPayload:(NSDictionary*)payload {
  if (!self.documentView || !self.palette) return;
  NSString* profileName = [payload[@"profileName"] isKindOfClass:[NSString class]]
      ? payload[@"profileName"]
      : @"Profile";
  [self.profilePill setText:profileName];
  if (self.dragActive) {
    return;
  }
  [self populateTabRowsWithPayload:payload];
  [self layoutNewTabRowWithPayload:payload animated:NO];
  [self publishTargetLayout];
}

- (void)layoutNewTabRowWithPayload:(NSDictionary*)payload animated:(BOOL)animated {
  BSSidebarOverlayNewTabRow* newTab = self.addTabRow;
  NSScrollView* scroll = self.scrollView;
  BSSidebarOverlayCardView* card = self.card;
  if (!newTab || !scroll || !card) return;

  NSArray<BSSidebarOverlayTab*>* tabs = payload ? [self tabsFromPayload:payload] : @[];
  CGFloat rowHeight = 34;
  CGFloat rowSpacing = 4;
  CGFloat footerBottomInset = 8;
  CGFloat newTabRowHeight = NSHeight(newTab.frame);
  NSInteger tabCount = payload ? tabs.count : self.orderedTabIds.count;
  if (!payload && self.dragSourceRowCollapsed && self.dragTabId != 0) {
    tabCount = MAX(0, tabCount - 1);
  }
  CGFloat naturalTabsHeight =
      payload
        ? tabs.count * rowHeight + MAX(0, (NSInteger)tabs.count - 1) * rowSpacing
        : tabCount * rowHeight + MAX(0, tabCount - 1) * rowSpacing;

  NSRect frame = newTab.frame;
  frame.origin.y = MIN(NSMinY(scroll.frame) + naturalTabsHeight + rowSpacing,
                       NSHeight(card.bounds) - footerBottomInset - newTabRowHeight);
  if (animated) {
    [NSAnimationContext runAnimationGroup:^(NSAnimationContext* context) {
      context.duration = 0.18;
      context.timingFunction = [CAMediaTimingFunction functionWithControlPoints:0.22 :1.0 :0.36 :1.0];
      newTab.animator.frame = frame;
    }];
  } else {
    newTab.frame = frame;
  }
}

// Rebuild the rows inside the scroll view's document. Removes any
// existing row subviews and lays out fresh ones from the payload's
// `tabs` array, top-down (the document view is flipped). Also resizes
// the document so the scroll view's content size matches the row stack.
- (void)populateTabRowsWithPayload:(NSDictionary*)payload {
  NSView* document = self.documentView;
  BSSidebarPalette* palette = self.palette;
  if (!document || !palette) return;

  for (NSView* subview in [document.subviews copy]) {
    [subview removeFromSuperview];
  }

  NSArray<BSSidebarOverlayTab*>* tabs = [self tabsFromPayload:payload];
  NSMutableArray<NSNumber*>* ordered = [NSMutableArray arrayWithCapacity:tabs.count];
  self.tabRowsById = [NSMutableDictionary dictionaryWithCapacity:tabs.count];
  CGFloat rowHeight = 34;
  CGFloat rowSpacing = 4;
  CGFloat docWidth = NSWidth(document.frame);
  CGFloat documentHeight =
      tabs.count * rowHeight + MAX(0, (NSInteger)tabs.count - 1) * rowSpacing;
  document.frame = NSMakeRect(0, 0, docWidth, documentHeight);

  CGFloat y = 0;
  for (BSSidebarOverlayTab* tab in tabs) {
    BSSidebarOverlayRow* row = [[BSSidebarOverlayRow alloc]
        initWithFrame:NSMakeRect(0, y, docWidth, rowHeight)
                title:tab.title
              favicon:tab.favicon
               active:tab.active
          splitLeaves:tab.leaves
              palette:palette];
    row.tabId = tab.tabId;
    __weak BSSidebarOverlay* weakOverlay = self;
    row.onClick = ^(NSInteger tabId) {
      [weakOverlay handleSelectTab:tabId];
    };
    row.onClose = ^(NSInteger tabId) {
      [weakOverlay handleCloseTab:tabId];
    };
    row.onTabMouseDown = ^(NSInteger tabId, NSEvent* event, NSRect rowScreenRect) {
      [weakOverlay handleTabMouseDown:tabId event:event rowScreenRect:rowScreenRect];
    };
    row.onTabMouseDragged = ^(NSInteger tabId, NSEvent* event, NSRect rowScreenRect) {
      [weakOverlay handleTabMouseDragged:tabId event:event rowScreenRect:rowScreenRect];
    };
    row.onTabMouseUp = ^(NSInteger tabId, NSInteger selectedTabId, NSEvent* event, NSRect rowScreenRect) {
      [weakOverlay handleTabMouseUp:tabId selectedTabId:selectedTabId event:event rowScreenRect:rowScreenRect];
    };
    [document addSubview:row];
    NSNumber* tabIdNumber = @(tab.tabId);
    [ordered addObject:tabIdNumber];
    self.tabRowsById[tabIdNumber] = row;
    y += rowHeight + rowSpacing;
  }
  self.orderedTabIds = ordered;
}

- (BOOL)hideForPromptId:(NSString*)promptId {
  return [self hideForPromptId:promptId notifyDismiss:YES];
}

- (BOOL)hideForPromptId:(NSString*)promptId notifyDismiss:(BOOL)notifyDismiss {
  if (!self.panel) return NO;
  if (self.dragActive || self.suppressHideForTabGesture) return NO;
  if (promptId.length > 0 && self.activePromptId.length > 0 &&
      ![promptId isEqualToString:self.activePromptId]) {
    return NO;
  }
  if (notifyDismiss) {
    [self dispatchAction:@"dismiss" tabId:nil];
  }
  NSPanel* panel = self.panel;
  NSView* cardShadow = self.cardShadow;
  NSRect targetCardShadowFrame = cardShadow ? cardShadow.frame : NSZeroRect;
  targetCardShadowFrame.size.width = 1;
  [NSAnimationContext runAnimationGroup:^(NSAnimationContext* context) {
    context.duration = 0.18;
    context.timingFunction = [CAMediaTimingFunction functionWithControlPoints:0.32 :0.72 :0 :1];
    panel.animator.alphaValue = 0.0;
    if (cardShadow) {
      cardShadow.animator.frame = targetCardShadowFrame;
    }
  } completionHandler:^{
    [panel.parentWindow removeChildWindow:panel];
    [panel orderOut:nil];
  }];
  self.panel = nil;
  self.activePromptId = nil;
  self.parentWindow = nil;
  self.animatingIn = NO;
  // Drop subview refs so the next show rebuilds from scratch and we
  // do not retain a dead view tree past the panel's lifetime.
  self.card = nil;
  self.cardShadow = nil;
  self.scrollView = nil;
  self.documentView = nil;
  self.addTabRow = nil;
  self.profilePill = nil;
  self.searchTrigger = nil;
  self.palette = nil;
  self.tabRowsById = nil;
  self.orderedTabIds = nil;
  [self resetDragSession];
  if (self.intentTsfn) {
    napi_release_threadsafe_function(self.intentTsfn, napi_tsfn_release);
    self.intentTsfn = nullptr;
  }
  return YES;
}

- (BOOL)applyNativeTargetSuppression:(BOOL)suppressed {
  self.nativeTargetSuppressed = suppressed;
  NSPanel* panel = self.panel;
  if (!panel) return YES;
  if (suppressed) {
    [panel orderOut:nil];
    return YES;
  }
  if (self.parentWindow && panel.parentWindow != self.parentWindow) {
    [self.parentWindow addChildWindow:panel ordered:NSWindowAbove];
  }
  [panel orderFront:nil];
  return YES;
}

@end

namespace {

struct IntentPayload {
  std::string json;
};

void InvokeIntentCallback(napi_env env, napi_value js_callback, void* /*ctx*/, void* data) {
  std::unique_ptr<std::string> json(static_cast<std::string*>(data));
  if (!env || !js_callback) return;
  napi_value undefined;
  napi_get_undefined(env, &undefined);
  napi_value arg;
  if (napi_create_string_utf8(env, json->c_str(), json->size(), &arg) != napi_ok) {
    return;
  }
  napi_call_function(env, undefined, js_callback, 1, &arg, nullptr);
}

napi_value ShowSidebarOverlay(napi_env env, napi_callback_info info) {
  size_t argc = 4;
  napi_value args[4];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 4) return CreateBoolean(env, false);

  NSString* promptId = GetStringArgument(env, args[0]);
  NSView* sourceView = SourceViewFromHandleBuffer(env, args[1]);
  NSString* payloadJson = GetStringArgument(env, args[2]);
  NSDictionary* payload = ParseJsonPayload(payloadJson);

  napi_value resourceName;
  napi_create_string_utf8(env, "SidebarOverlayIntent", NAPI_AUTO_LENGTH, &resourceName);
  napi_threadsafe_function tsfn = nullptr;
  if (napi_create_threadsafe_function(env, args[3], nullptr, resourceName, 0, 1,
                                      nullptr, nullptr, nullptr,
                                      &InvokeIntentCallback, &tsfn) != napi_ok) {
    return CreateBoolean(env, false);
  }
  napi_unref_threadsafe_function(env, tsfn);

  dispatch_async(dispatch_get_main_queue(), ^{
    @autoreleasepool {
      BOOL ok = [[BSSidebarOverlay sharedInstance] showWithPromptId:promptId
                                                         sourceView:sourceView
                                                            payload:payload
                                                         intentTsfn:tsfn];
      if (!ok) {
        auto* json = new std::string("{\"action\":\"dismiss\",\"tabId\":null}");
        napi_acquire_threadsafe_function(tsfn);
        napi_call_threadsafe_function(tsfn, json, napi_tsfn_blocking);
        napi_release_threadsafe_function(tsfn, napi_tsfn_release);
      }
    }
  });

  return CreateBoolean(env, true);
}

napi_value HideSidebarOverlay(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 1) return CreateBoolean(env, false);
  NSString* promptId = GetStringArgument(env, args[0]);
  __block BOOL result = NO;
  if ([NSThread isMainThread]) {
    result = [[BSSidebarOverlay sharedInstance] hideForPromptId:promptId];
  } else {
    dispatch_sync(dispatch_get_main_queue(), ^{
      result = [[BSSidebarOverlay sharedInstance] hideForPromptId:promptId];
    });
  }
  return CreateBoolean(env, result);
}

napi_value SetSidebarOverlaySuppressedForNativeTarget(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 1) return CreateBoolean(env, false);
  bool suppressed = false;
  if (napi_get_value_bool(env, args[0], &suppressed) != napi_ok) {
    return CreateBoolean(env, false);
  }
  __block BOOL result = NO;
  if ([NSThread isMainThread]) {
    result = [[BSSidebarOverlay sharedInstance]
        applyNativeTargetSuppression:suppressed ? YES : NO];
  } else {
    dispatch_sync(dispatch_get_main_queue(), ^{
      result = [[BSSidebarOverlay sharedInstance]
          applyNativeTargetSuppression:suppressed ? YES : NO];
    });
  }
  return CreateBoolean(env, result);
}

napi_value Init(napi_env env, napi_value exports) {
  napi_property_descriptor descriptors[] = {
      {"showSidebarOverlay", nullptr, ShowSidebarOverlay, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"hideSidebarOverlay", nullptr, HideSidebarOverlay, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"setSidebarOverlaySuppressedForNativeTarget", nullptr, SetSidebarOverlaySuppressedForNativeTarget, nullptr, nullptr, nullptr, napi_default, nullptr},
  };
  napi_define_properties(env, exports, 3, descriptors);
  return exports;
}

}  // namespace

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
