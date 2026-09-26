// Browser-shell native module: macOS tab hover card.
//
// A small borderless NSPanel-based card that appears under a tab in
// the tab strip after a brief hover. Replaces the React-rendered HTML
// tooltip (`renderer/shared/ui/tooltip.tsx`) so the card can float
// over the embedded Chromium contentview — an HTML tooltip can't
// because the contentview is its own native NSView that paints above
// the renderer.
//
// We use a borderless NSPanel (not NSPopover) so the card has four
// fully-rounded corners and no arrow notch — matching the design
// target. The panel is attached as a child window of the host
// BrowserWindow so it stays z-anchored above the contentview and
// follows the host window through moves/minimizes.
//
// Visual surface:
//   - 16pt favicon + bold 13pt title (one line, truncated)
//   - Secondary 12pt host line
//   - Row of SF Symbol action buttons (pin / bookmark / split, plus
//     bubble.left when the hovered tab is not already a chat page).
//     Clicks and button hover transitions flow back through the resolve
//     callback so the renderer can wire action behavior.
//
// Lifecycle:
//   The renderer drives show/hide based on its existing tab-hover
//   state. We use NSPopoverBehaviorApplicationDefined and never
//   self-dismiss — the renderer calls hideTabHoverCard() on
//   mouseLeave, on tab unmount, on window blur, etc.
//
// JavaScript surface (consumed by
// browser-shell/src/main/lib/native-tab-hover-card-bridge.ts):
//
//   showTabHoverCard(promptId, sourceWindowHandle, payloadJson, onResolve)
//     promptId            string  unique per-card id
//     sourceWindowHandle  Buffer  raw NSView* from BrowserWindow.getNativeWindowHandle()
//     payloadJson         string  { anchorRect: { x, y, width, height },
//                                   title: string,
//                                   url: string,
//                                   host: string,
//                                   faviconDataUri?: string,
//                                   items?: Array<{ title: string,
//                                                   host?: string,
//                                                   symbolName?: string,
//                                                   hostIconName?: string }>,
//                                   showChatAction?: bool,
//                                   showBookmarkAction?: bool,
//                                   pinned?: bool,
//                                   bookmarkFilled?: bool }
//     onResolve           fn      (resultJson: string) => void
//                                 resultJson = { action: 'button-click' |
//                                                          'button-hover-enter' |
//                                                          'button-hover-leave' |
//                                                          'dismiss',
//                                                buttonId: string | null }
//   hideTabHoverCard(promptId) -> bool
//   updateTabHoverCard(promptId, payloadJson) -> bool   (re-content while open)

#import <AppKit/AppKit.h>
#import <objc/runtime.h>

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
  // memcpy + bridge-cast so ARC doesn't treat the handle as a +1
  // strong reference (matches the other popover bridges).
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

NSRect AnchorRectFromPayload(NSDictionary* payload) {
  NSDictionary* anchor = payload[@"anchorRect"];
  if (![anchor isKindOfClass:[NSDictionary class]]) return NSZeroRect;
  return NSMakeRect([anchor[@"x"] doubleValue], [anchor[@"y"] doubleValue],
                    [anchor[@"width"] doubleValue],
                    [anchor[@"height"] doubleValue]);
}

// Renderer-supplied placement hint. `below` (default) drops the card
// underneath the anchor with horizontal centerlines aligned. `right`
// puts the card to the right of the anchor (top-aligned). The sidebar
// layout passes `right` because the chevron / tab strip lives in the
// top-left of the window and dropping below would land the card on
// the next tab in the strip.
typedef NS_ENUM(NSInteger, BSTabHoverCardPlacement) {
  BSTabHoverCardPlacementBelow = 0,
  BSTabHoverCardPlacementRight = 1,
};

BSTabHoverCardPlacement PlacementFromPayload(NSDictionary* payload) {
  id raw = payload[@"placement"];
  if ([raw isKindOfClass:[NSString class]] &&
      [(NSString*)raw isEqualToString:@"right"]) {
    return BSTabHoverCardPlacementRight;
  }
  return BSTabHoverCardPlacementBelow;
}

BOOL AnchorRectUsesScreenCoordinates(NSDictionary* payload) {
  id raw = payload[@"coordinateSpace"];
  return [raw isKindOfClass:[NSString class]] &&
         [(NSString*)raw isEqualToString:@"screen"];
}

BOOL ShowChatActionFromPayload(NSDictionary* payload) {
  id raw = payload[@"showChatAction"];
  if ([raw isKindOfClass:[NSNumber class]]) return [(NSNumber*)raw boolValue];
  return YES;
}

BOOL ShowBookmarkActionFromPayload(NSDictionary* payload) {
  id raw = payload[@"showBookmarkAction"];
  if ([raw isKindOfClass:[NSNumber class]]) return [(NSNumber*)raw boolValue];
  return YES;
}

BOOL PayloadHasBookmarkFilled(NSDictionary* payload) {
  return [payload[@"bookmarkFilled"] isKindOfClass:[NSNumber class]];
}

BOOL BookmarkFilledFromPayload(NSDictionary* payload) {
  id raw = payload[@"bookmarkFilled"];
  if ([raw isKindOfClass:[NSNumber class]]) return [(NSNumber*)raw boolValue];
  return NO;
}

BOOL PayloadHasPinned(NSDictionary* payload) {
  return [payload[@"pinned"] isKindOfClass:[NSNumber class]];
}

BOOL PinnedFromPayload(NSDictionary* payload) {
  id raw = payload[@"pinned"];
  if ([raw isKindOfClass:[NSNumber class]]) return [(NSNumber*)raw boolValue];
  return NO;
}

BOOL PayloadHasPreviewItems(NSDictionary* payload) {
  return [payload[@"items"] isKindOfClass:[NSArray class]];
}

NSArray<NSDictionary*>* PreviewItemsFromPayload(NSDictionary* payload,
                                                NSString* fallbackTitle,
                                                NSString* fallbackHost) {
  NSMutableArray<NSDictionary*>* items = [NSMutableArray array];
  id rawItems = payload[@"items"];
  if ([rawItems isKindOfClass:[NSArray class]]) {
    for (id rawItem in (NSArray*)rawItems) {
      if (![rawItem isKindOfClass:[NSDictionary class]]) continue;
      NSDictionary* item = (NSDictionary*)rawItem;
      NSString* title =
          [item[@"title"] isKindOfClass:[NSString class]] ? item[@"title"] : @"";
      NSString* host =
          [item[@"host"] isKindOfClass:[NSString class]] ? item[@"host"] : @"";
      NSString* symbolName =
          [item[@"symbolName"] isKindOfClass:[NSString class]] ? item[@"symbolName"] : @"";
      NSString* hostIconName =
          [item[@"hostIconName"] isKindOfClass:[NSString class]]
              ? item[@"hostIconName"]
              : @"";
      NSDictionary* diffStats =
          [item[@"diffStats"] isKindOfClass:[NSDictionary class]]
              ? item[@"diffStats"]
              : nil;
      NSNumber* additionsNumber =
          [diffStats[@"additions"] isKindOfClass:[NSNumber class]]
              ? diffStats[@"additions"]
              : nil;
      NSNumber* deletionsNumber =
          [diffStats[@"deletions"] isKindOfClass:[NSNumber class]]
              ? diffStats[@"deletions"]
              : nil;
      NSInteger additions = MAX(0, additionsNumber ? [additionsNumber integerValue] : 0);
      NSInteger deletions = MAX(0, deletionsNumber ? [deletionsNumber integerValue] : 0);
      BOOL hasDiffStats = additions > 0 || deletions > 0;
      if (title.length == 0 && host.length == 0 && symbolName.length == 0 &&
          hostIconName.length == 0 &&
          !hasDiffStats) continue;
      NSMutableDictionary* normalizedItem = [@{
        @"title" : hasDiffStats ? title : (title.length > 0 ? title : @"New Tab"),
        @"host" : host ?: @"",
      } mutableCopy];
      if (symbolName.length > 0) {
        normalizedItem[@"symbolName"] = symbolName;
      }
      if (hostIconName.length > 0) {
        normalizedItem[@"hostIconName"] = hostIconName;
      }
      if (hasDiffStats) {
        normalizedItem[@"diffStats"] = @{
          @"additions" : @(additions),
          @"deletions" : @(deletions),
        };
      }
      [items addObject:normalizedItem];
    }
  }
  if (items.count == 0) {
    [items addObject:@{
      @"title" : fallbackTitle.length > 0 ? fallbackTitle : @"New Tab",
      @"host" : fallbackHost ?: @"",
    }];
  }
  return items;
}

NSImage* DecodeFaviconDataUri(NSString* dataUri) {
  if (dataUri.length == 0) return nil;
  if (![dataUri hasPrefix:@"data:"]) return nil;
  NSRange comma = [dataUri rangeOfString:@","];
  if (comma.location == NSNotFound) return nil;
  NSString* payload = [dataUri substringFromIndex:NSMaxRange(comma)];
  NSData* bytes = [[NSData alloc]
      initWithBase64EncodedString:payload
                          options:NSDataBase64DecodingIgnoreUnknownCharacters];
  if (!bytes) return nil;
  NSImage* image = [[NSImage alloc] initWithData:bytes];
  if (image) image.size = NSMakeSize(16, 16);
  return image;
}

NSDictionary* ElectronScreenRectForView(NSView* view) {
  if (!view.window) return nil;
  NSRect windowRect = [view convertRect:view.bounds toView:nil];
  NSRect screenRect = [view.window convertRectToScreen:windowRect];
  CGFloat screenHeight = NSScreen.screens.firstObject.frame.size.height;
  return @{
    @"x" : @(NSMinX(screenRect)),
    @"y" : @(screenHeight - NSMaxY(screenRect)),
    @"width" : @(NSWidth(screenRect)),
    @"height" : @(NSHeight(screenRect)),
  };
}

NSString* SerializeIntent(NSString* action, NSString* buttonId,
                          NSDictionary* anchorRect = nil) {
  NSMutableDictionary* dict = [NSMutableDictionary dictionary];
  dict[@"action"] = action ?: @"dismiss";
  dict[@"buttonId"] = buttonId.length > 0 ? buttonId : [NSNull null];
  if ([anchorRect isKindOfClass:[NSDictionary class]]) {
    dict[@"anchorRect"] = anchorRect;
  }
  NSData* data = [NSJSONSerialization dataWithJSONObject:dict
                                                 options:0
                                                   error:nil];
  if (!data) return @"{\"action\":\"dismiss\",\"buttonId\":null}";
  return [[NSString alloc] initWithData:data
                               encoding:NSUTF8StringEncoding];
}

}  // namespace

// MARK: - Shared visual tokens

static const CGFloat kCardCornerRadius = 9.0;

static BOOL AppearanceIsDark(NSAppearance* appearance) {
  if (!appearance) return NO;
  if (@available(macOS 10.14, *)) {
    NSAppearanceName bestMatch = [appearance bestMatchFromAppearancesWithNames:@[
      NSAppearanceNameAqua,
      NSAppearanceNameDarkAqua,
    ]];
    return [bestMatch isEqualToString:NSAppearanceNameDarkAqua];
  }
  return NO;
}

static NSColor* kHostTextColor(NSView* view) {
  return AppearanceIsDark(view.effectiveAppearance)
      ? NSColor.labelColor
      : [NSColor.labelColor colorWithAlphaComponent:0.55];
}

static NSColor* kDiffAdditionsTextColor(NSView* view) {
  return AppearanceIsDark(view.effectiveAppearance)
      ? NSColor.systemGreenColor
      : [NSColor.systemGreenColor colorWithAlphaComponent:0.95];
}

static NSColor* kDiffDeletionsTextColor(NSView* view) {
  return AppearanceIsDark(view.effectiveAppearance)
      ? NSColor.systemRedColor
      : [NSColor.systemRedColor colorWithAlphaComponent:0.95];
}

static NSColor* kButtonHoverFill(NSView* view) {
  return AppearanceIsDark(view.effectiveAppearance)
      ? [NSColor.whiteColor colorWithAlphaComponent:0.14]
      : [NSColor.labelColor colorWithAlphaComponent:0.08];
}

static NSColor* kButtonPressedFill(NSView* view) {
  return AppearanceIsDark(view.effectiveAppearance)
      ? [NSColor.whiteColor colorWithAlphaComponent:0.20]
      : [NSColor.labelColor colorWithAlphaComponent:0.14];
}

static NSColor* kButtonIconColor(NSView* view, BOOL active) {
  if (AppearanceIsDark(view.effectiveAppearance)) {
    return [NSColor.whiteColor colorWithAlphaComponent:(active ? 0.95 : 0.76)];
  }
  return [NSColor.labelColor colorWithAlphaComponent:(active ? 0.82 : 0.62)];
}

// Build a 9-slice resizable rounded-rect image suitable for use as
// `NSVisualEffectView.maskImage`. Apple recommends `maskImage` (not
// `layer.cornerRadius`) for clipping an NSVisualEffectView so the
// vibrancy machinery clips cleanly without leaving square artifacts
// from its internal subviews — and so the host NSWindow's shadow,
// when computed from the alpha channel, traces the rounded shape
// rather than the panel's rectangular frame.
static NSImage* RoundedRectMaskImage(CGFloat radius) {
  const CGFloat edge = radius * 2.0 + 1.0;
  NSImage* image = [NSImage imageWithSize:NSMakeSize(edge, edge)
                                  flipped:NO
                           drawingHandler:^BOOL(NSRect dstRect) {
    NSBezierPath* path = [NSBezierPath
        bezierPathWithRoundedRect:dstRect
                          xRadius:radius
                          yRadius:radius];
    [NSColor.blackColor set];
    [path fill];
    return YES;
  }];
  // Cap insets keep the corners pixel-perfect at any size; the 1pt
  // center stretches to fill the card body.
  image.capInsets = NSEdgeInsetsMake(radius, radius, radius, radius);
  image.resizingMode = NSImageResizingModeStretch;
  return image;
}

// Native rendering of Lucide's `GitBranch` icon, which Radius uses for branch
// labels in its React surfaces. Keeping the same 24-unit geometry here makes
// the native hover card visually match those controls instead of substituting
// the forked-arrow shape from SF Symbols.
static NSImage* GitBranchTemplateImage() {
  NSImage* image = [NSImage
      imageWithSize:NSMakeSize(12.0, 12.0)
             flipped:NO
      drawingHandler:^BOOL(NSRect dstRect) {
        const CGFloat scale = MIN(NSWidth(dstRect), NSHeight(dstRect)) / 24.0;
        const CGFloat originX = NSMinX(dstRect) +
                                (NSWidth(dstRect) - 24.0 * scale) / 2.0;
        const CGFloat originY = NSMinY(dstRect) +
                                (NSHeight(dstRect) - 24.0 * scale) / 2.0;
        auto point = [&](CGFloat x, CGFloat y) {
          return NSMakePoint(originX + x * scale,
                             originY + (24.0 - y) * scale);
        };

        NSBezierPath* strokes = [NSBezierPath bezierPath];
        strokes.lineWidth = 1.8 * scale;
        strokes.lineCapStyle = NSLineCapStyleRound;
        strokes.lineJoinStyle = NSLineJoinStyleRound;

        [strokes moveToPoint:point(6.0, 3.0)];
        [strokes lineToPoint:point(6.0, 15.0)];
        [strokes appendBezierPathWithOvalInRect:NSMakeRect(
            originX + 15.0 * scale, originY + 15.0 * scale,
            6.0 * scale, 6.0 * scale)];
        [strokes appendBezierPathWithOvalInRect:NSMakeRect(
            originX + 3.0 * scale, originY + 3.0 * scale,
            6.0 * scale, 6.0 * scale)];
        [strokes moveToPoint:point(18.0, 9.0)];
        [strokes curveToPoint:point(9.0, 18.0)
                controlPoint1:point(18.0, 13.9706)
                controlPoint2:point(13.9706, 18.0)];

        [NSColor.blackColor setStroke];
        [strokes stroke];
        return YES;
      }];
  [image setTemplate:YES];
  return image;
}

// MARK: - Tooltip bubble
//
// Small native badge — black pill with white text — that appears
// below an action button after a short hover delay. We render it as
// a borderless NSPanel (parented to the hover card's panel via
// addChildWindow:) so it floats above everything else, just like
// the hover card itself floats above the embedded contentview. A
// shared singleton keeps lookup cheap and guarantees only one
// tooltip is visible at a time across all hover-card buttons.

@interface BSHoverCardTooltip : NSObject
@property(nonatomic, strong, nullable) NSPanel* panel;
@property(nonatomic, strong, nullable) NSTextField* label;
@property(nonatomic, weak, nullable) NSWindow* parentWindow;
+ (instancetype)sharedInstance;
- (void)showText:(NSString*)text belowView:(NSView*)anchorView;
- (void)hide;
@end

@implementation BSHoverCardTooltip

+ (instancetype)sharedInstance {
  static BSHoverCardTooltip* instance;
  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{
    instance = [[self alloc] init];
  });
  return instance;
}

- (void)ensurePanel {
  if (self.panel) return;
  NSPanel* panel = [[NSPanel alloc]
      initWithContentRect:NSMakeRect(0, 0, 80, 22)
                styleMask:NSWindowStyleMaskBorderless | NSWindowStyleMaskNonactivatingPanel
                  backing:NSBackingStoreBuffered
                    defer:NO];
  panel.opaque = NO;
  panel.backgroundColor = NSColor.clearColor;
  panel.hasShadow = YES;
  panel.movable = NO;
  panel.becomesKeyOnlyIfNeeded = YES;
  panel.hidesOnDeactivate = NO;
  panel.releasedWhenClosed = NO;
  panel.level = NSPopUpMenuWindowLevel;
  panel.collectionBehavior =
      NSWindowCollectionBehaviorTransient |
      NSWindowCollectionBehaviorIgnoresCycle |
      NSWindowCollectionBehaviorFullScreenAuxiliary;
  // Tooltip body: black layer-backed view with the white-text label.
  NSView* container = [[NSView alloc] initWithFrame:panel.contentLayoutRect];
  container.wantsLayer = YES;
  container.layer.backgroundColor =
      [NSColor.blackColor colorWithAlphaComponent:0.92].CGColor;
  container.layer.cornerRadius = 5.0;
  if (@available(macOS 10.15, *)) {
    container.layer.cornerCurve = kCACornerCurveContinuous;
  }
  container.layer.masksToBounds = YES;

  NSTextField* label = [[NSTextField alloc] initWithFrame:NSZeroRect];
  label.editable = NO;
  label.bezeled = NO;
  label.drawsBackground = NO;
  label.selectable = NO;
  label.font = [NSFont systemFontOfSize:11 weight:NSFontWeightMedium];
  label.textColor = NSColor.whiteColor;
  label.lineBreakMode = NSLineBreakByTruncatingTail;
  label.cell.usesSingleLineMode = YES;
  label.alignment = NSTextAlignmentCenter;
  [container addSubview:label];

  panel.contentView = container;
  self.panel = panel;
  self.label = label;
}

- (void)showText:(NSString*)text belowView:(NSView*)anchorView {
  if (!text || text.length == 0 || !anchorView) {
    [self hide];
    return;
  }
  NSWindow* anchorWindow = anchorView.window;
  if (!anchorWindow) {
    [self hide];
    return;
  }
  [self ensurePanel];

  // Measure via NSTextField's own `sizeToFit`. Both
  // `sizeWithAttributes:` and `intrinsicContentSize` return the raw
  // glyph-advance width — but NSTextFieldCell adds ~2pt of INTERNAL
  // horizontal padding inside its drawing rect that neither measurement
  // includes. If we use the raw glyph width the label's frame is then
  // ~2pt narrower than the cell needs, and the trailing 1-2 characters
  // get truncated to "...". `sizeToFit` is the only AppKit API that
  // accounts for the cell's internal padding — its returned frame
  // size is the true minimum width the label needs to render the
  // string without truncation.
  self.label.stringValue = text;
  // Reset frame to a generous size so sizeToFit isn't constrained by
  // a previous (small) frame from an earlier tooltip invocation.
  self.label.frame = NSMakeRect(0, 0, 4096, 100);
  [self.label sizeToFit];
  NSSize labelSize = self.label.frame.size;
  const CGFloat kPaddingH = 5.0;
  const CGFloat kPaddingV = 4.0;
  // +2pt extra safety for sub-pixel rounding. Cheap insurance.
  CGFloat labelWidth = ceil(labelSize.width) + 2.0;
  CGFloat labelHeight = ceil(labelSize.height);
  CGFloat width = labelWidth + kPaddingH * 2;
  CGFloat height = labelHeight + kPaddingV * 2;

  // Position the panel centered horizontally on the anchor view's
  // mid-x, with its top edge `kAnchorGap` below the anchor's bottom.
  NSRect anchorWindowRect =
      [anchorView convertRect:anchorView.bounds toView:nil];
  NSRect anchorScreenRect =
      [anchorWindow convertRectToScreen:anchorWindowRect];
  const CGFloat kAnchorGap = 6.0;
  CGFloat originX = ceil(NSMidX(anchorScreenRect) - width / 2.0);
  CGFloat originY = floor(NSMinY(anchorScreenRect) - height - kAnchorGap);

  // Explicitly resize EVERYTHING in sync: panel frame, container
  // frame, AND label frame. AppKit does not auto-resize a window's
  // contentView when the window frame changes (the contentView is
  // pinned to its initial frame), so without an explicit container
  // resize the label's frame ends up against the OLD container size.
  // We also force the container's autoresizing mask so subsequent
  // resizes track correctly.
  NSView* container = self.panel.contentView;
  container.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
  container.frame = NSMakeRect(0, 0, width, height);
  self.label.frame = NSMakeRect(kPaddingH, kPaddingV, labelWidth, labelHeight);
  [self.panel setFrame:NSMakeRect(originX, originY, width, height)
               display:YES];
  // After the panel resize, AppKit may have re-laid out the
  // contentView via the autoresizing mask. Re-pin the label to the
  // post-resize container bounds to be 100% certain.
  NSRect contentBounds = container.bounds;
  self.label.frame = NSMakeRect(kPaddingH, kPaddingV,
                                 contentBounds.size.width - kPaddingH * 2,
                                 contentBounds.size.height - kPaddingV * 2);

  // Re-parent to the new anchor's window if needed (keeps the tooltip
  // floating above the right host card and following moves correctly).
  if (self.parentWindow != anchorWindow) {
    if (self.parentWindow) {
      [self.parentWindow removeChildWindow:self.panel];
    }
    [anchorWindow addChildWindow:self.panel ordered:NSWindowAbove];
    self.parentWindow = anchorWindow;
  }
  [self.panel orderFront:nil];
  [self.panel invalidateShadow];
}

- (void)hide {
  if (!self.panel) return;
  if (self.parentWindow) {
    [self.parentWindow removeChildWindow:self.panel];
    self.parentWindow = nil;
  }
  [self.panel orderOut:nil];
}

@end

// MARK: - Single hover button view
//
// Borderless square that paints a subtle hover wash (matches the
// embedder's `.tab-add:hover` rgba treatment) and dispatches a click
// to a target/action when the cursor is still inside on mouseUp. We
// own the layer so the wash respects the card's appearance without
// inheriting NSButton's stock highlight chrome.

@interface BSHoverCardActionButton : NSView
@property(nonatomic, copy) NSString* buttonId;
@property(nonatomic, copy) NSString* symbolName;
@property(nonatomic, copy, nullable) NSString* tooltipText;
@property(nonatomic, weak) id target;
@property(nonatomic, assign) SEL action;
@property(nonatomic, copy) void (^onHoverChange)(NSString* buttonId,
                                                 BOOL hovered,
                                                 NSDictionary* anchorRect);
@property(nonatomic, strong) NSImageView* iconView;
@property(nonatomic, strong) CALayer* hoverLayer;
@property(nonatomic, strong, nullable) NSTrackingArea* trackingArea;
@property(nonatomic, strong, nullable) NSTimer* tooltipShowTimer;
@property(nonatomic, assign) BOOL hovered;
@property(nonatomic, assign) BOOL pressed;
+ (instancetype)buttonWithId:(NSString*)buttonId
                  symbolName:(NSString*)symbolName
                 tooltipText:(NSString*)tooltipText
                      target:(id)target
                      action:(SEL)action;
- (void)applySymbolName:(NSString*)symbolName;
- (void)refreshIconTint;
@end

@implementation BSHoverCardActionButton

+ (instancetype)buttonWithId:(NSString*)buttonId
                  symbolName:(NSString*)symbolName
                 tooltipText:(NSString*)tooltipText
                      target:(id)target
                      action:(SEL)action {
  // Wide squircle pills sized so the four buttons collectively reach
  // near the card edges (the buttons row uses a tighter side inset
  // than the title/host rows). The icon stays small — most of the
  // pill is empty squircle that fills on hover.
  const CGFloat kSize = 44.0;
  BSHoverCardActionButton* view =
      [[self alloc] initWithFrame:NSMakeRect(0, 0, kSize, kSize)];
  view.wantsLayer = YES;
  view.buttonId = buttonId;
  view.symbolName = symbolName;
  view.tooltipText = tooltipText;
  view.target = target;
  view.action = action;

  CALayer* hover = [CALayer layer];
  // Continuous-curvature ("squircle") rounded square — matches the
  // system Apple-style corner used by the menu-bar status items and
  // the tab-strip "+" button. Radius is ~28% of the side length so
  // the squircle reads as a clearly-curved pill rather than a soft
  // square.
  hover.cornerRadius = 8.0;
  if (@available(macOS 10.15, *)) {
    hover.cornerCurve = kCACornerCurveContinuous;
  }
  hover.backgroundColor = NSColor.clearColor.CGColor;
  hover.frame = view.bounds;
  hover.autoresizingMask = kCALayerWidthSizable | kCALayerHeightSizable;
  [view.layer addSublayer:hover];
  view.hoverLayer = hover;

  // Render the SF Symbol at its NATURAL size (no scaling). The
  // image view fills the whole button so the icon centers itself
  // inside the bounds, but `NSImageScaleNone` means the glyph keeps
  // the point size from its symbol configuration — without this the
  // image scales up to fill the 39pt button and the "small icon"
  // sizing has no effect.
  NSImageView* icon = [[NSImageView alloc] initWithFrame:view.bounds];
  icon.imageScaling = NSImageScaleNone;
  icon.imageAlignment = NSImageAlignCenter;
  icon.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
  [view addSubview:icon];
  view.iconView = icon;
  [view applySymbolName:symbolName];
  [view refreshIconTint];
  return view;
}

- (void)applySymbolName:(NSString*)symbolName {
  self.symbolName = symbolName ?: @"";
  if (@available(macOS 11.0, *)) {
    NSImage* glyph = [NSImage imageWithSystemSymbolName:self.symbolName
                                accessibilityDescription:nil];
    NSImageSymbolConfiguration* config = [NSImageSymbolConfiguration
        configurationWithPointSize:13
                            weight:NSFontWeightRegular];
    self.iconView.image = [glyph imageWithSymbolConfiguration:config];
  } else {
    self.iconView.image = nil;
  }
}

- (void)updateTrackingAreas {
  [super updateTrackingAreas];
  if (self.trackingArea) {
    [self removeTrackingArea:self.trackingArea];
    self.trackingArea = nil;
  }
  NSTrackingAreaOptions options = NSTrackingActiveAlways |
                                  NSTrackingMouseEnteredAndExited |
                                  NSTrackingInVisibleRect;
  self.trackingArea = [[NSTrackingArea alloc] initWithRect:NSZeroRect
                                                   options:options
                                                     owner:self
                                                  userInfo:nil];
  [self addTrackingArea:self.trackingArea];
}

- (void)resetCursorRects {
  [self addCursorRect:self.bounds cursor:[NSCursor pointingHandCursor]];
}

- (void)mouseEntered:(NSEvent*)event {
  [[NSCursor pointingHandCursor] set];
  self.hovered = YES;
  [self refreshHover];
  if (self.onHoverChange) {
    self.onHoverChange(self.buttonId ?: @"", YES, ElectronScreenRectForView(self));
  }
  if (![self.buttonId isEqualToString:@"split"]) {
    [self scheduleTooltipShow];
  }
}

- (void)mouseExited:(NSEvent*)event {
  [[NSCursor arrowCursor] set];
  self.hovered = NO;
  [self refreshHover];
  if (self.onHoverChange) {
    self.onHoverChange(self.buttonId ?: @"", NO, ElectronScreenRectForView(self));
  }
  [self cancelTooltip];
}

- (void)mouseDown:(NSEvent*)event {
  self.pressed = YES;
  [self refreshHover];
  // A click should dismiss the tooltip immediately — leaving it up
  // while the user is interacting feels stale.
  [self cancelTooltip];
}

- (void)mouseUp:(NSEvent*)event {
  BOOL wasPressed = self.pressed;
  self.pressed = NO;
  [self refreshHover];
  if (!wasPressed) return;
  NSPoint local = [self convertPoint:event.locationInWindow fromView:nil];
  if (!NSPointInRect(local, self.bounds)) return;
  if (!self.target || !self.action) return;
  #pragma clang diagnostic push
  #pragma clang diagnostic ignored "-Warc-performSelector-leaks"
  [self.target performSelector:self.action withObject:self];
  #pragma clang diagnostic pop
}

// Tooltip lifecycle. We delay the show by ~400ms so a quick sweep
// across the row doesn't pop a tooltip on every button.
- (void)scheduleTooltipShow {
  if (self.tooltipText.length == 0) return;
  [self cancelTooltipTimer];
  __weak BSHoverCardActionButton* weakSelf = self;
  self.tooltipShowTimer =
      [NSTimer scheduledTimerWithTimeInterval:0.35
                                       repeats:NO
                                         block:^(NSTimer* _Nonnull t) {
        BSHoverCardActionButton* strongSelf = weakSelf;
        if (!strongSelf) return;
        if (!strongSelf.hovered) return;
        [[BSHoverCardTooltip sharedInstance]
            showText:strongSelf.tooltipText
            belowView:strongSelf];
      }];
}

- (void)cancelTooltipTimer {
  [self.tooltipShowTimer invalidate];
  self.tooltipShowTimer = nil;
}

- (void)cancelTooltip {
  [self cancelTooltipTimer];
  [[BSHoverCardTooltip sharedInstance] hide];
}

- (void)refreshIconTint {
  self.iconView.contentTintColor =
      kButtonIconColor(self, self.hovered || self.pressed);
}

- (void)refreshHover {
  if (self.pressed) {
    self.hoverLayer.backgroundColor = kButtonPressedFill(self).CGColor;
  } else if (self.hovered) {
    self.hoverLayer.backgroundColor = kButtonHoverFill(self).CGColor;
  } else {
    self.hoverLayer.backgroundColor = NSColor.clearColor.CGColor;
  }
  [self refreshIconTint];
}

@end

// MARK: - Card content view
//
// `NSVisualEffectView` subclass that lays out favicon / title / host /
// four action buttons. Subclassing the visual-effect view rather than
// hosting one as a sublayer means the frosty material is naturally
// clipped by our layer's rounded corners (the visual-effect view's
// own backing CALayer carries the radius), and labels render at full
// opacity on top of the blurred backdrop.

@interface BSTabHoverCardContentView : NSVisualEffectView
@property(nonatomic, copy) NSString* titleText;
@property(nonatomic, copy) NSString* hostText;
@property(nonatomic, copy) NSArray<NSDictionary*>* previewItems;
@property(nonatomic, strong, nullable) NSImage* favicon;
@property(nonatomic, assign) BOOL showChatAction;
@property(nonatomic, assign) BOOL showBookmarkAction;
@property(nonatomic, assign) BOOL pinned;
@property(nonatomic, assign) BOOL bookmarkFilled;
@property(nonatomic, copy) void (^onButtonClick)(NSString* buttonId,
                                                 NSDictionary* anchorRect);
@property(nonatomic, copy) void (^onButtonHoverChanged)(NSString* buttonId,
                                                       BOOL hovered,
                                                       NSDictionary* anchorRect);
/**
 * Fires when the cursor enters / exits the card itself. Used by the
 * renderer to keep the card open while the user moves the cursor
 * from the tab onto the card (so they can click the action buttons),
 * and to dismiss it when the cursor leaves the card without landing
 * back on the tab.
 */
@property(nonatomic, copy) void (^onCardHoverChanged)(BOOL hovered);

@property(nonatomic, strong) NSImageView* faviconView;
@property(nonatomic, strong) NSTextField* titleLabel;
@property(nonatomic, strong) NSTextField* hostLabel;
@property(nonatomic, strong) NSMutableArray<NSTextField*>* titleLabels;
@property(nonatomic, strong) NSMutableArray<NSTextField*>* hostLabels;
@property(nonatomic, strong) NSMutableDictionary<NSString*, BSHoverCardActionButton*>* actionButtonsById;
@property(nonatomic, strong, nullable) NSTrackingArea* cardTrackingArea;

+ (NSSize)cardSize;
- (void)buildSubviews;
- (void)applyPayload:(NSString*)title
                host:(NSString*)host
             favicon:(NSImage*)favicon
        previewItems:(NSArray<NSDictionary*>*)previewItems
              pinned:(BOOL)pinned
      bookmarkFilled:(BOOL)bookmarkFilled;
@end

@implementation BSTabHoverCardContentView

+ (NSSize)cardSize {
  // Narrower than the original two-line popover so the card hugs the
  // tab — roughly the width of one tab plus a little padding. Height
  // is the laid-out content height computed in -buildSubviews.
  return NSMakeSize(186.0, 96.0);
}

- (instancetype)initWithFrame:(NSRect)frameRect {
  self = [super initWithFrame:frameRect];
  if (self) {
    // `popover` material gives the soft frosty look that matches
    // system popovers (Notification Center, share sheet) without the
    // heavier vibrancy of `.hudWindow`. `behindWindow` blends with
    // whatever sits behind the host window — so the card truly
    // tracks the desktop / contentview underneath.
    if (@available(macOS 10.14, *)) {
      self.material = NSVisualEffectMaterialPopover;
    }
    self.blendingMode = NSVisualEffectBlendingModeBehindWindow;
    self.state = NSVisualEffectStateActive;
    self.showChatAction = YES;
    self.showBookmarkAction = YES;
    self.pinned = NO;
    self.bookmarkFilled = NO;
    self.previewItems = @[];
    // Apple's documented way to clip an NSVisualEffectView. Doing
    // this via `layer.cornerRadius + masksToBounds` works for the
    // visible pixels, but the visual-effect view's internal vibrancy
    // subviews and the parent NSWindow's shadow both still see the
    // square frame — which leaks as faint square artifacts at the
    // card's corners. `maskImage` propagates the rounded shape
    // through the whole chain so the shadow follows it correctly
    // (combined with `[panel invalidateShadow]` after orderFront).
    self.maskImage = RoundedRectMaskImage(kCardCornerRadius);
    self.wantsLayer = YES;
  }
  return self;
}

- (BOOL)isFlipped {
  // Top-down layout matches the DOM-style layout below — keeps the
  // origin math intuitive (favicon row at y=top, buttons at y=bottom).
  return YES;
}

- (void)buildSubviews {
  for (NSView* subview in [self.subviews copy]) {
    [subview removeFromSuperview];
  }
  self.titleLabels = [NSMutableArray array];
  self.hostLabels = [NSMutableArray array];
  self.titleLabel = nil;
  self.hostLabel = nil;
  self.actionButtonsById = [NSMutableDictionary dictionary];

  const CGFloat kCardWidth = self.bounds.size.width;
  const CGFloat kSidePadding = 12.0;
  const CGFloat kTopPadding = 11.0;
  // Mirrors the buttons-row side inset (2pt) so the bottom edge of
  // the squircle pills sits the same hairline distance from the
  // card's bottom edge as they do from its left/right edges.
  const CGFloat kBottomPadding = 2.0;
  // Title may render on one OR two lines depending on length. We
  // measure the natural wrapped height after setting the string so
  // single-line titles ("Google") couple tightly to the host line
  // below them — only long titles like "Elon Musk – ..." use the
  // full two-line slot. The card height is dynamic anyway, so the
  // host + buttons rows shift up for the single-line case.
  const CGFloat kTitleLineHeight = 15.0;
  const CGFloat kTitleMaxHeight = kTitleLineHeight * 2;
  const CGFloat kTitleHostGap = 1.0;
  const CGFloat kHostHeight = 14.0;
  const CGFloat kDiffStatsHeight = 16.0;
  const CGFloat kItemToSeparatorGap = 7.0;
  const CGFloat kSeparatorToNextItemGap = 6.0;
  const CGFloat kRowToButtonsGap = 12.0;
  // Buttons row uses equal-width hover zones. With three visible
  // buttons (chat hidden on chat/newtab pages), each zone owns a full
  // third of the row and centers its icon inside that hover rectangle.
  const CGFloat kButtonsSidePadding = 2.0;
  // Squircles are wider than they are tall, with a shorter vertical
  // hit area so the bottom row reads as a thin strip across the card
  // rather than a square button grid.
  const CGFloat kButtonHeight = 30.0;

  CGFloat cursorY = kTopPadding;

  // ---- Preview rows -------------------------------------------------
  // Normal tabs render one row. Split-tab rows render one title/host
  // pair per visible split leaf, separated by hairlines.
  const CGFloat titleWidth = kCardWidth - kSidePadding * 2;
  NSString* fallbackTitle = self.titleText.length > 0 ? self.titleText : @"New Tab";
  NSString* fallbackHost = self.hostText ?: @"";
  NSArray<NSDictionary*>* previewItems = self.previewItems.count > 0
      ? self.previewItems
      : @[ @{ @"title" : fallbackTitle, @"host" : fallbackHost } ];
  for (NSUInteger itemIndex = 0; itemIndex < previewItems.count; itemIndex++) {
    NSDictionary* item = previewItems[itemIndex];
    NSString* itemTitle =
        [item[@"title"] isKindOfClass:[NSString class]] ? item[@"title"] : fallbackTitle;
    NSString* itemHost =
        [item[@"host"] isKindOfClass:[NSString class]] ? item[@"host"] : @"";

    NSString* itemSymbolName =
        [item[@"symbolName"] isKindOfClass:[NSString class]] ? item[@"symbolName"] : @"";
    NSString* itemHostIconName =
        [item[@"hostIconName"] isKindOfClass:[NSString class]]
            ? item[@"hostIconName"]
            : @"";
    NSDictionary* itemDiffStats =
        [item[@"diffStats"] isKindOfClass:[NSDictionary class]]
            ? item[@"diffStats"]
            : nil;
    NSNumber* additionsNumber =
        [itemDiffStats[@"additions"] isKindOfClass:[NSNumber class]]
            ? itemDiffStats[@"additions"]
            : nil;
    NSNumber* deletionsNumber =
        [itemDiffStats[@"deletions"] isKindOfClass:[NSNumber class]]
            ? itemDiffStats[@"deletions"]
            : nil;
    NSInteger additions = MAX(0, additionsNumber ? [additionsNumber integerValue] : 0);
    NSInteger deletions = MAX(0, deletionsNumber ? [deletionsNumber integerValue] : 0);
    BOOL hasDiffStats = additions > 0 || deletions > 0;
    CGFloat rowTextX = kSidePadding;
    CGFloat rowTextWidth = titleWidth;

    if (hasDiffStats) {
      const CGFloat kDiffStatsGap = 7.0;
      CGFloat nextStatX = rowTextX;
      if (additions > 0) {
        NSTextField* additionsLabel = [[NSTextField alloc]
            initWithFrame:NSMakeRect(nextStatX, cursorY, rowTextWidth, kDiffStatsHeight)];
        additionsLabel.editable = NO;
        additionsLabel.bezeled = NO;
        additionsLabel.drawsBackground = NO;
        additionsLabel.selectable = NO;
        additionsLabel.font = [NSFont systemFontOfSize:12 weight:NSFontWeightSemibold];
        additionsLabel.textColor = kDiffAdditionsTextColor(self);
        additionsLabel.lineBreakMode = NSLineBreakByTruncatingTail;
        additionsLabel.cell.usesSingleLineMode = YES;
        additionsLabel.stringValue = [NSString stringWithFormat:@"+%ld", (long)additions];
        // NSTextField's intrinsic width omits the cell's horizontal text
        // insets. Using it as the frame width makes even short values render
        // with a trailing ellipsis. fittingSize includes those insets.
        CGFloat additionsWidth = ceil(additionsLabel.fittingSize.width);
        additionsLabel.frame = NSMakeRect(nextStatX, cursorY,
                                          MIN(rowTextWidth, additionsWidth),
                                          kDiffStatsHeight);
        [self addSubview:additionsLabel];
        nextStatX += additionsLabel.frame.size.width + kDiffStatsGap;
      }
      CGFloat deletionsX = nextStatX;
      CGFloat deletionsWidth = MAX(0.0, rowTextX + rowTextWidth - deletionsX);
      if (deletions > 0) {
        NSTextField* deletionsLabel = [[NSTextField alloc]
            initWithFrame:NSMakeRect(deletionsX, cursorY,
                                      deletionsWidth, kDiffStatsHeight)];
        deletionsLabel.editable = NO;
        deletionsLabel.bezeled = NO;
        deletionsLabel.drawsBackground = NO;
        deletionsLabel.selectable = NO;
        deletionsLabel.font = [NSFont systemFontOfSize:12 weight:NSFontWeightSemibold];
        deletionsLabel.textColor = kDiffDeletionsTextColor(self);
        deletionsLabel.lineBreakMode = NSLineBreakByTruncatingTail;
        deletionsLabel.cell.usesSingleLineMode = YES;
        deletionsLabel.stringValue = [NSString stringWithFormat:@"-%ld", (long)deletions];
        CGFloat naturalDeletionsWidth = ceil(deletionsLabel.fittingSize.width);
        deletionsLabel.frame = NSMakeRect(deletionsX, cursorY,
                                          MIN(deletionsWidth, naturalDeletionsWidth),
                                          kDiffStatsHeight);
        [self addSubview:deletionsLabel];
      }

      cursorY += kDiffStatsHeight;
      if (itemIndex + 1 < previewItems.count) {
        cursorY += kItemToSeparatorGap;
        NSView* separator = [[NSView alloc]
            initWithFrame:NSMakeRect(kSidePadding, cursorY,
                                      kCardWidth - kSidePadding * 2,
                                      1.0)];
        separator.wantsLayer = YES;
        separator.layer.backgroundColor =
            [NSColor.separatorColor colorWithAlphaComponent:0.08].CGColor;
        [self addSubview:separator];
        cursorY += 1.0 + kSeparatorToNextItemGap;
      } else {
        cursorY += kRowToButtonsGap;
      }
      continue;
    }

    if (itemSymbolName.length > 0) {
      if (@available(macOS 11.0, *)) {
        NSImage* symbol = [NSImage imageWithSystemSymbolName:itemSymbolName
                                    accessibilityDescription:nil];
        NSImageSymbolConfiguration* config = [NSImageSymbolConfiguration
            configurationWithPointSize:12
                                weight:NSFontWeightMedium];
        symbol = [symbol imageWithSymbolConfiguration:config];
        if (symbol) {
          const CGFloat kItemIconSize = 14.0;
          const CGFloat kItemIconGap = 6.0;
          NSImageView* icon = [[NSImageView alloc]
              initWithFrame:NSMakeRect(kSidePadding, cursorY + 1.0,
                                        kItemIconSize, kItemIconSize)];
          icon.imageScaling = NSImageScaleNone;
          icon.imageAlignment = NSImageAlignCenter;
          icon.image = symbol;
          icon.contentTintColor = kButtonIconColor(self, NO);
          [self addSubview:icon];
          rowTextX += kItemIconSize + kItemIconGap;
          rowTextWidth = MAX(0.0, titleWidth - kItemIconSize - kItemIconGap);
        }
      }
    }

    NSTextField* title = [[NSTextField alloc]
        initWithFrame:NSMakeRect(rowTextX, cursorY,
                                  rowTextWidth, kTitleMaxHeight)];
    title.editable = NO;
    title.bezeled = NO;
    title.drawsBackground = NO;
    title.selectable = NO;
    title.font = [NSFont systemFontOfSize:12 weight:NSFontWeightSemibold];
    title.textColor = NSColor.labelColor;
    title.lineBreakMode = NSLineBreakByTruncatingTail;
    title.cell.usesSingleLineMode = NO;
    title.cell.wraps = YES;
    if (@available(macOS 10.11, *)) {
      title.maximumNumberOfLines = 2;
    }
    title.preferredMaxLayoutWidth = rowTextWidth;
    title.stringValue = itemTitle.length > 0 ? itemTitle : @"New Tab";
    CGFloat naturalTitleHeight =
        MIN(kTitleMaxHeight, ceil(title.intrinsicContentSize.height));
    if (naturalTitleHeight <= 0) naturalTitleHeight = kTitleLineHeight;
    title.frame = NSMakeRect(rowTextX, cursorY, rowTextWidth,
                             naturalTitleHeight);
    [self addSubview:title];
    [self.titleLabels addObject:title];
    if (itemIndex == 0) self.titleLabel = title;

    cursorY += naturalTitleHeight + kTitleHostGap;

    CGFloat hostTextX = rowTextX;
    CGFloat hostTextWidth = rowTextWidth;
    if ([itemHostIconName isEqualToString:@"git-branch"]) {
      NSImage* hostIconImage = GitBranchTemplateImage();
      if (hostIconImage) {
        const CGFloat kHostIconSize = 12.0;
        const CGFloat kHostIconGap = 4.0;
        NSImageView* hostIcon = [[NSImageView alloc]
            initWithFrame:NSMakeRect(hostTextX, cursorY + 1.0,
                                      kHostIconSize, kHostIconSize)];
        hostIcon.imageScaling = NSImageScaleNone;
        hostIcon.imageAlignment = NSImageAlignCenter;
        hostIcon.image = hostIconImage;
        hostIcon.contentTintColor = kHostTextColor(self);
        [self addSubview:hostIcon];
        hostTextX += kHostIconSize + kHostIconGap;
        hostTextWidth = MAX(0.0, rowTextWidth - kHostIconSize - kHostIconGap);
      }
    }

    NSTextField* host = [[NSTextField alloc]
        initWithFrame:NSMakeRect(hostTextX, cursorY,
                                  hostTextWidth,
                                  kHostHeight)];
    host.editable = NO;
    host.bezeled = NO;
    host.drawsBackground = NO;
    host.selectable = NO;
    host.font = [NSFont systemFontOfSize:11 weight:NSFontWeightRegular];
    host.textColor = kHostTextColor(self);
    host.lineBreakMode = NSLineBreakByTruncatingTail;
    host.cell.usesSingleLineMode = YES;
    host.stringValue = itemHost ?: @"";
    [self addSubview:host];
    [self.hostLabels addObject:host];
    if (itemIndex == 0) self.hostLabel = host;

    cursorY += kHostHeight;
    if (itemIndex + 1 < previewItems.count) {
      cursorY += kItemToSeparatorGap;
      NSView* separator = [[NSView alloc]
          initWithFrame:NSMakeRect(kSidePadding, cursorY,
                                    kCardWidth - kSidePadding * 2,
                                    1.0)];
      separator.wantsLayer = YES;
      separator.layer.backgroundColor =
          [NSColor.separatorColor colorWithAlphaComponent:0.08].CGColor;
      [self addSubview:separator];
      cursorY += 1.0 + kSeparatorToNextItemGap;
    } else {
      cursorY += kRowToButtonsGap;
    }
  }

  // ---- Action buttons row -------------------------------------------
  // SF Symbol pills, evenly spaced left-to-right inside the card
  // padding. Identifiers map to the button-click events fired back
  // through onResolve so the renderer can wire actions later without
  // a native rebuild.
  NSString* pinSymbol = self.pinned ? @"pin.slash" : @"pin";
  NSString* pinTooltip = self.pinned ? @"Unpin tab" : @"Pin tab";
  NSString* bookmarkSymbol = self.bookmarkFilled ? @"bookmark.fill" : @"bookmark";
  NSString* bookmarkTooltip = self.bookmarkFilled ? @"Bookmarked" : @"Bookmark this page";
  NSMutableArray<NSDictionary*>* buttons = [@[
    @{ @"id": @"pin",      @"symbol": pinSymbol,               @"tooltip": pinTooltip },
  ] mutableCopy];
  if (self.showBookmarkAction) {
    [buttons addObject:@{ @"id": @"bookmark", @"symbol": bookmarkSymbol, @"tooltip": bookmarkTooltip }];
  }
  [buttons addObject:@{ @"id": @"split", @"symbol": @"rectangle.split.2x1", @"tooltip": @"Split tab" }];
  if (self.showChatAction) {
    [buttons addObject:@{ @"id": @"comment", @"symbol": @"bubble.left", @"tooltip": @"Chat with this tab" }];
  }
  const CGFloat kButtonsAvailable = kCardWidth - kButtonsSidePadding * 2;
  const CGFloat kButtonWidth = kButtonsAvailable / MAX(1.0, (CGFloat)buttons.count);
  for (NSUInteger i = 0; i < buttons.count; i++) {
    NSDictionary* spec = buttons[i];
    BSHoverCardActionButton* button =
        [BSHoverCardActionButton buttonWithId:spec[@"id"]
                                   symbolName:spec[@"symbol"]
                                  tooltipText:spec[@"tooltip"]
                                       target:self
                                       action:@selector(actionButtonClicked:)];
    __weak BSTabHoverCardContentView* weakSelf = self;
    button.onHoverChange = ^(NSString* buttonId, BOOL hovered, NSDictionary* anchorRect) {
      BSTabHoverCardContentView* strongSelf = weakSelf;
      if (!strongSelf || !strongSelf.onButtonHoverChanged) return;
      strongSelf.onButtonHoverChanged(buttonId ?: @"", hovered, anchorRect);
    };
    button.frame =
        NSMakeRect(kButtonsSidePadding + i * kButtonWidth,
                   cursorY, kButtonWidth, kButtonHeight);
    [self addSubview:button];
    if (button.buttonId.length > 0) {
      self.actionButtonsById[button.buttonId] = button;
    }
  }

  cursorY += kButtonHeight + kBottomPadding;

  // Snap the view's height to the natural content height so the
  // hosting NSPanel can size to fit.
  NSRect frame = self.frame;
  frame.size.height = cursorY;
  self.frame = frame;
}

- (void)refreshPinButton {
  BSHoverCardActionButton* button = self.actionButtonsById[@"pin"];
  if (!button) return;
  [button applySymbolName:self.pinned ? @"pin.slash" : @"pin"];
  button.tooltipText = self.pinned ? @"Unpin tab" : @"Pin tab";
}

- (void)refreshBookmarkButton {
  BSHoverCardActionButton* button = self.actionButtonsById[@"bookmark"];
  if (!button) return;
  [button applySymbolName:self.bookmarkFilled ? @"bookmark.fill" : @"bookmark"];
  button.tooltipText = self.bookmarkFilled ? @"Bookmarked" : @"Bookmark this page";
}

- (void)applyPayload:(NSString*)title
                host:(NSString*)host
             favicon:(NSImage*)favicon
        previewItems:(NSArray<NSDictionary*>*)previewItems
              pinned:(BOOL)pinned
      bookmarkFilled:(BOOL)bookmarkFilled {
  self.titleText = title ?: @"";
  self.hostText = host ?: @"";
  self.previewItems = previewItems ?: @[];
  self.pinned = pinned;
  self.bookmarkFilled = bookmarkFilled;
  // Favicon is intentionally ignored — the tab itself already shows
  // it, and the card design no longer renders one inline.
  (void)favicon;
  [self buildSubviews];
}

- (void)actionButtonClicked:(id)sender {
  if (![sender isKindOfClass:[BSHoverCardActionButton class]]) return;
  BSHoverCardActionButton* button = (BSHoverCardActionButton*)sender;
  if (!self.onButtonClick) return;
  self.onButtonClick(button.buttonId ?: @"", ElectronScreenRectForView(button));
}

// Whole-card tracking area so the bridge can tell the renderer when
// the cursor enters / exits the card. The renderer uses this to keep
// the card visible while the user crosses the small gap between the
// tab and the card body, and to dismiss it once they leave the card
// without landing on a tab.
- (void)updateTrackingAreas {
  [super updateTrackingAreas];
  if (self.cardTrackingArea) {
    [self removeTrackingArea:self.cardTrackingArea];
    self.cardTrackingArea = nil;
  }
  NSTrackingAreaOptions options = NSTrackingActiveAlways |
                                  NSTrackingMouseEnteredAndExited |
                                  NSTrackingInVisibleRect;
  self.cardTrackingArea = [[NSTrackingArea alloc] initWithRect:NSZeroRect
                                                       options:options
                                                         owner:self
                                                      userInfo:nil];
  [self addTrackingArea:self.cardTrackingArea];
}

- (void)resetCursorRects {
  [self addCursorRect:self.bounds cursor:[NSCursor arrowCursor]];
}

- (void)mouseEntered:(NSEvent*)event {
  [[NSCursor arrowCursor] set];
  if (self.onCardHoverChanged) self.onCardHoverChanged(YES);
}

- (void)mouseExited:(NSEvent*)event {
  if (self.onCardHoverChanged) self.onCardHoverChanged(NO);
  // Belt-and-suspenders: cursor left the card altogether — kill any
  // visible tooltip even if the per-button mouseExited didn't fire
  // (rare race when the cursor exits via a corner gap).
  [[BSHoverCardTooltip sharedInstance] hide];
}

@end

// MARK: - Session bookkeeping

@interface BSTabHoverCardSession : NSObject
@property(nonatomic, strong) NSPanel* panel;
@property(nonatomic, strong) BSTabHoverCardContentView* contentView;
@property(nonatomic, weak) NSWindow* parentWindow;
@property(nonatomic, copy) NSString* promptId;
@end

@implementation BSTabHoverCardSession
@end

static NSMutableDictionary<NSString*, BSTabHoverCardSession*>* HoverCardSessions() {
  static NSMutableDictionary<NSString*, BSTabHoverCardSession*>* sessions;
  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{
    sessions = [[NSMutableDictionary alloc] init];
  });
  return sessions;
}

namespace {

struct ResultPayload {
  std::string json;
};

void TsfnInvokeJsCallback(napi_env env, napi_value js_callback, void* /*ctx*/,
                          void* data) {
  std::unique_ptr<ResultPayload> payload(static_cast<ResultPayload*>(data));
  if (!env || !js_callback) return;
  napi_value undefined;
  napi_get_undefined(env, &undefined);
  napi_value arg;
  if (napi_create_string_utf8(env, payload->json.c_str(), payload->json.size(),
                              &arg) != napi_ok) {
    return;
  }
  napi_call_function(env, undefined, js_callback, 1, &arg, nullptr);
}

bool ShowPopoverImpl(NSString* promptId, NSView* sourceView,
                     NSDictionary* payload,
                     napi_threadsafe_function tsfn) {
  if (!promptId || !sourceView || !payload) return false;
  NSWindow* window = sourceView.window;
  if (!window) return false;

  // Replace any pre-existing session with the same id (defensive —
  // the JS bridge should call hide() first, but races happen).
  BSTabHoverCardSession* existing = HoverCardSessions()[promptId];

  NSRect anchorRect = AnchorRectFromPayload(payload);
  if (NSIsEmptyRect(anchorRect)) {
    NSRect bounds = sourceView.bounds;
    anchorRect = NSMakeRect(NSMidX(bounds) - 1, NSMidY(bounds) - 1, 2, 2);
  }

  NSString* title =
      [payload[@"title"] isKindOfClass:[NSString class]] ? payload[@"title"]
                                                          : @"";
  NSString* host =
      [payload[@"host"] isKindOfClass:[NSString class]] ? payload[@"host"]
                                                         : @"";
  NSString* faviconUri =
      [payload[@"faviconDataUri"] isKindOfClass:[NSString class]]
          ? payload[@"faviconDataUri"]
          : nil;
  NSImage* favicon = DecodeFaviconDataUri(faviconUri);
  BOOL showChatAction = ShowChatActionFromPayload(payload);
  BOOL showBookmarkAction = ShowBookmarkActionFromPayload(payload);
  BOOL pinned = PinnedFromPayload(payload);
  BOOL bookmarkFilled = BookmarkFilledFromPayload(payload);
  NSArray<NSDictionary*>* previewItems =
      PreviewItemsFromPayload(payload, title, host);

  if (existing &&
      (existing.contentView.showChatAction != showChatAction ||
       existing.contentView.showBookmarkAction != showBookmarkAction)) {
    [[BSHoverCardTooltip sharedInstance] hide];
    if (existing.parentWindow && existing.panel) {
      [existing.parentWindow removeChildWindow:existing.panel];
    }
    [existing.panel orderOut:nil];
    [existing.panel close];
    [HoverCardSessions() removeObjectForKey:promptId];
    existing = nil;
  }

  // Compute the screen-space frame for the panel from the renderer-
  // supplied anchor (DOM coords inside the source NSView, origin
  // top-left). The card's top edge sits a few points below the
  // anchor's bottom edge; horizontal centering pins the card
  // centerline to the anchor centerline.
  NSSize cardSize = [BSTabHoverCardContentView cardSize];
  // Recompute the height after layout — `buildSubviews` snaps to
  // content height — by building once and reading the result back.
  BSTabHoverCardContentView* contentView =
      existing ? existing.contentView : nil;
  if (!contentView) {
    contentView = [[BSTabHoverCardContentView alloc]
        initWithFrame:NSMakeRect(0, 0, cardSize.width, cardSize.height)];
    contentView.titleText = title;
    contentView.hostText = host;
    contentView.previewItems = previewItems;
    contentView.favicon = favicon;
    contentView.showChatAction = showChatAction;
    contentView.showBookmarkAction = showBookmarkAction;
    contentView.pinned = pinned;
    contentView.bookmarkFilled = bookmarkFilled;
    [contentView buildSubviews];
  } else {
    [contentView applyPayload:title
                          host:host
                       favicon:favicon
                  previewItems:previewItems
                        pinned:pinned
                bookmarkFilled:bookmarkFilled];
  }
  cardSize.height = contentView.frame.size.height;

  NSRect anchorScreen = NSZeroRect;
  if (AnchorRectUsesScreenCoordinates(payload)) {
    // Renderer screen coords use Electron's top-left origin. Convert to
    // AppKit's bottom-left screen coords so panel placement uses the
    // tab's actual rendered geometry without source-view drift.
    CGFloat screenHeight = NSScreen.screens.firstObject.frame.size.height;
    anchorScreen = NSMakeRect(anchorRect.origin.x,
                              screenHeight - anchorRect.origin.y - anchorRect.size.height,
                              anchorRect.size.width,
                              anchorRect.size.height);
  } else {
    // Anchor in source-view-local Cocoa coords (bottom-left origin),
    // then convert to screen via the source view's window.
    NSRect cocoaAnchor = anchorRect;
    if (!sourceView.isFlipped) {
      cocoaAnchor.origin.y = sourceView.bounds.size.height -
                             anchorRect.origin.y - anchorRect.size.height;
    }
    NSRect anchorWindow = [sourceView convertRect:cocoaAnchor toView:nil];
    anchorScreen = [window convertRectToScreen:anchorWindow];
  }

  const CGFloat kAnchorGap = 6.0;
  const BSTabHoverCardPlacement placement = PlacementFromPayload(payload);
  CGFloat panelX;
  CGFloat panelY;
  if (placement == BSTabHoverCardPlacementRight) {
    // Sidebar layout: card sits to the right of the anchor,
    // top-aligned with it. NSMaxY of a rect in flipped Cocoa coords
    // is the visual top edge, so anchoring the panel's top edge there
    // places the card vertically lined up with the tab.
    panelX = NSMaxX(anchorScreen) + kAnchorGap;
    panelY = NSMaxY(anchorScreen) - cardSize.height;
  } else {
    panelX = NSMidX(anchorScreen) - cardSize.width / 2.0;
    panelY = NSMinY(anchorScreen) - cardSize.height - kAnchorGap;
  }
  // Clamp horizontally to the host window so the card never spills
  // off-screen even when the anchor is near the right edge.
  NSRect hostFrame = window.frame;
  CGFloat minX = NSMinX(hostFrame) + 4.0;
  CGFloat maxX = NSMaxX(hostFrame) - cardSize.width - 4.0;
  if (panelX < minX) panelX = minX;
  if (panelX > maxX) panelX = maxX;
  NSRect panelFrame =
      NSMakeRect(panelX, panelY, cardSize.width, cardSize.height);

  if (existing) {
    [existing.panel setFrame:panelFrame display:YES];
    return true;
  }

  NSPanel* panel = [[NSPanel alloc]
      initWithContentRect:panelFrame
                styleMask:NSWindowStyleMaskBorderless | NSWindowStyleMaskNonactivatingPanel
                  backing:NSBackingStoreBuffered
                    defer:NO];
  panel.opaque = NO;
  panel.backgroundColor = NSColor.clearColor;
  panel.hasShadow = YES;
  panel.movable = NO;
  panel.movableByWindowBackground = NO;
  panel.becomesKeyOnlyIfNeeded = YES;
  panel.hidesOnDeactivate = NO;
  panel.releasedWhenClosed = NO;
  panel.level = NSPopUpMenuWindowLevel;
  panel.collectionBehavior =
      NSWindowCollectionBehaviorTransient |
      NSWindowCollectionBehaviorIgnoresCycle |
      NSWindowCollectionBehaviorFullScreenAuxiliary;
  panel.contentView = contentView;

  BSTabHoverCardSession* session = [[BSTabHoverCardSession alloc] init];
  session.promptId = promptId;
  session.panel = panel;
  session.contentView = contentView;
  session.parentWindow = window;
  HoverCardSessions()[promptId] = session;

  __weak BSTabHoverCardSession* weakSession = session;
  contentView.onButtonClick = ^(NSString* buttonId, NSDictionary* anchorRect) {
    BSTabHoverCardSession* strongSession = weakSession;
    if (!strongSession) return;
    auto* payloadOut = new ResultPayload{};
    NSString* json = SerializeIntent(@"button-click", buttonId, anchorRect);
    payloadOut->json = std::string([json UTF8String]);
    napi_acquire_threadsafe_function(tsfn);
    napi_call_threadsafe_function(tsfn, payloadOut, napi_tsfn_blocking);
    napi_release_threadsafe_function(tsfn, napi_tsfn_release);
  };
  contentView.onButtonHoverChanged = ^(NSString* buttonId, BOOL hovered, NSDictionary* anchorRect) {
    BSTabHoverCardSession* strongSession = weakSession;
    if (!strongSession) return;
    auto* payloadOut = new ResultPayload{};
    NSString* json =
        SerializeIntent(hovered ? @"button-hover-enter" : @"button-hover-leave",
                        buttonId,
                        anchorRect);
    payloadOut->json = std::string([json UTF8String]);
    napi_acquire_threadsafe_function(tsfn);
    napi_call_threadsafe_function(tsfn, payloadOut, napi_tsfn_blocking);
    napi_release_threadsafe_function(tsfn, napi_tsfn_release);
  };
  contentView.onCardHoverChanged = ^(BOOL hovered) {
    BSTabHoverCardSession* strongSession = weakSession;
    if (!strongSession) return;
    auto* payloadOut = new ResultPayload{};
    NSString* json =
        SerializeIntent(hovered ? @"card-hover-enter" : @"card-hover-leave",
                        nil);
    payloadOut->json = std::string([json UTF8String]);
    napi_acquire_threadsafe_function(tsfn);
    napi_call_threadsafe_function(tsfn, payloadOut, napi_tsfn_blocking);
    napi_release_threadsafe_function(tsfn, napi_tsfn_release);
  };

  // Attach as a child window so the card stays z-anchored above the
  // host window's content (including the embedded contentview NSView)
  // and follows the host through moves / minimizes.
  [window addChildWindow:panel ordered:NSWindowAbove];
  [panel orderFront:nil];
  // After the first display, force AppKit to recompute the drop
  // shadow from the contentView's rounded alpha mask. Without this,
  // the shadow traces the panel's rectangular frame and a faint
  // square peeks out from behind the rounded corners.
  [panel invalidateShadow];
  return true;
}

bool UpdatePopoverImpl(NSString* promptId, NSDictionary* payload) {
  BSTabHoverCardSession* session = HoverCardSessions()[promptId];
  if (!session || !payload) return false;
  NSString* title =
      [payload[@"title"] isKindOfClass:[NSString class]] ? payload[@"title"]
                                                          : @"";
  NSString* host =
      [payload[@"host"] isKindOfClass:[NSString class]] ? payload[@"host"]
                                                         : @"";
  NSString* faviconUri =
      [payload[@"faviconDataUri"] isKindOfClass:[NSString class]]
          ? payload[@"faviconDataUri"]
          : nil;
  NSImage* favicon = DecodeFaviconDataUri(faviconUri);
  BOOL bookmarkFilled = PayloadHasBookmarkFilled(payload)
      ? BookmarkFilledFromPayload(payload)
      : session.contentView.bookmarkFilled;
  BOOL pinned = PayloadHasPinned(payload)
      ? PinnedFromPayload(payload)
      : session.contentView.pinned;
  NSArray<NSDictionary*>* previewItems = PayloadHasPreviewItems(payload)
      ? PreviewItemsFromPayload(payload, title, host)
      : session.contentView.previewItems;
  [session.contentView applyPayload:title
                                host:host
                             favicon:favicon
                       previewItems:previewItems
                              pinned:pinned
                      bookmarkFilled:bookmarkFilled];
  // `buildSubviews` changes the content view's natural height. Keep the
  // card's anchored top edge stable while resizing the hosting panel so a
  // one-row card can become a split/multi-row card without clipping.
  NSRect panelFrame = session.panel.frame;
  const CGFloat anchoredTop = NSMaxY(panelFrame);
  panelFrame.size = session.contentView.frame.size;
  panelFrame.origin.y = anchoredTop - panelFrame.size.height;
  [session.panel setFrame:panelFrame display:YES];
  [session.panel invalidateShadow];
  return true;
}

bool HidePopoverImpl(NSString* promptId) {
  BSTabHoverCardSession* session = HoverCardSessions()[promptId];
  if (!session) return false;
  // Drop any visible tooltip first so it can't outlive its host
  // card window (the tooltip is parented to the card's NSPanel).
  [[BSHoverCardTooltip sharedInstance] hide];
  NSWindow* parent = session.parentWindow;
  if (parent && session.panel) {
    [parent removeChildWindow:session.panel];
  }
  [session.panel orderOut:nil];
  [session.panel close];
  [HoverCardSessions() removeObjectForKey:promptId];
  return true;
}

napi_value ShowTabHoverCard(napi_env env, napi_callback_info info) {
  size_t argc = 4;
  napi_value args[4];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 4) return CreateBoolean(env, false);

  NSString* promptId = GetStringArgument(env, args[0]);
  NSView* sourceView = SourceViewFromHandleBuffer(env, args[1]);
  NSString* payloadJson = GetStringArgument(env, args[2]);
  NSDictionary* payload = ParseJsonPayload(payloadJson);

  napi_value resourceName;
  napi_create_string_utf8(env, "TabHoverCardResolve", NAPI_AUTO_LENGTH,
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
      result = ShowPopoverImpl(promptId, sourceView, payload, tsfn);
    }
  } else {
    dispatch_sync(dispatch_get_main_queue(), ^{
      @autoreleasepool {
        result = ShowPopoverImpl(promptId, sourceView, payload, tsfn);
      }
    });
  }
  return CreateBoolean(env, result);
}

napi_value UpdateTabHoverCard(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value args[2];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 2) return CreateBoolean(env, false);

  NSString* promptId = GetStringArgument(env, args[0]);
  NSString* payloadJson = GetStringArgument(env, args[1]);
  NSDictionary* payload = ParseJsonPayload(payloadJson);

  __block bool result = false;
  if ([NSThread isMainThread]) {
    @autoreleasepool {
      result = UpdatePopoverImpl(promptId, payload);
    }
  } else {
    dispatch_sync(dispatch_get_main_queue(), ^{
      @autoreleasepool {
        result = UpdatePopoverImpl(promptId, payload);
      }
    });
  }
  return CreateBoolean(env, result);
}

napi_value HideTabHoverCard(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 1) return CreateBoolean(env, false);

  NSString* promptId = GetStringArgument(env, args[0]);
  __block bool result = false;
  if ([NSThread isMainThread]) {
    @autoreleasepool {
      result = HidePopoverImpl(promptId);
    }
  } else {
    dispatch_sync(dispatch_get_main_queue(), ^{
      @autoreleasepool {
        result = HidePopoverImpl(promptId);
      }
    });
  }
  return CreateBoolean(env, result);
}

napi_value Init(napi_env env, napi_value exports) {
  napi_property_descriptor properties[] = {
      {"showTabHoverCard", nullptr, ShowTabHoverCard, nullptr, nullptr,
       nullptr, napi_default, nullptr},
      {"updateTabHoverCard", nullptr, UpdateTabHoverCard, nullptr, nullptr,
       nullptr, napi_default, nullptr},
      {"hideTabHoverCard", nullptr, HideTabHoverCard, nullptr, nullptr,
       nullptr, napi_default, nullptr},
  };
  napi_define_properties(env, exports,
                         sizeof(properties) / sizeof(properties[0]),
                         properties);
  return exports;
}

}  // namespace

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
