// Browser-shell native module: macOS bookmark add/edit popover.
//
// Exposes an NSPopover-based form that mirrors Dia/Safari's bookmark
// editor: a small popover with "Bookmark added" / "Edit bookmark" title,
// a globe glyph in the upper right, a Name text field, a Folder picker
// (with inline "New Folder..." text-input state), and a Remove / Done
// footer. The popover anchors to a rect inside the host BrowserWindow
// (the bookmark icon in the address bar) supplied by the renderer.
//
// One-shot intent model — the form collects all user input internally
// and resolves once at close time with a structured intent payload.
// The renderer applies the cv.bookmarks mutations after dismissal.
// Done, outside-click, and window focus-loss all commit (Dia behavior);
// Esc cancels; Remove deletes regardless of name/folder edits.
//
// JavaScript surface (consumed by
// browser-shell/src/main/lib/native-bookmark-popover-bridge.ts):
//
//   showBookmarkPopover(promptId, sourceWindowHandle, payloadJson, onResolve)
//     promptId            string  unique per-prompt id (used by hide())
//     sourceWindowHandle  Buffer  raw NSView* from BrowserWindow.getNativeWindowHandle()
//     payloadJson         string  { anchorRect: { x, y, width, height },
//                                   title: string,
//                                   name: string,
//                                   folders: [{ id: string, title: string }],
//                                   currentFolderId: string }
//     onResolve           fn      (resultJson: string) => void
//                                 resultJson = { action: 'done' | 'remove' | 'dismiss' | 'cancel',
//                                                name: string,
//                                                folderId: string | null,
//                                                newFolderName: string | null }
//   hideBookmarkPopover(promptId) -> bool
//   showBookmarkOverflowMenu(promptId, sourceWindowHandle, payloadJson, onResolve)
//     payloadJson         string  { anchorRect: { x, y, width, height },
//                                   appearance: 'light' | 'dark',
//                                   items: [{ id, title, url, faviconUrl }] }
//     onResolve           fn      (resultJson: string) => void
//                                 resultJson = { action: 'open' | 'rename' |
//                                                'edit-address' | 'delete' |
//                                                'dismiss',
//                                                id: string | null }
//   hideBookmarkOverflowMenu(promptId) -> bool

#import <AppKit/AppKit.h>
#import <objc/runtime.h>
#import <objc/message.h>

#include <node_api.h>
#include <memory>
#include <string>

static const void* kBookmarkMenuPayloadKey = &kBookmarkMenuPayloadKey;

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
  // See permission_popover_bridge.mm for the over-release rationale: we
  // read into a void* and bridge-cast so ARC doesn't treat the memcpy'd
  // value as a +1 strong reference.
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

NSString* SerializeIntent(NSString* action,
  NSString* name,
  NSString* folderId,
  NSString* newFolderName) {
  NSMutableDictionary* dict = [NSMutableDictionary dictionary];
  dict[@"action"] = action ?: @"dismiss";
  dict[@"name"] = name ?: @"";
  dict[@"folderId"] = folderId.length > 0 ? folderId : [NSNull null];
  dict[@"newFolderName"] =
    newFolderName.length > 0 ? newFolderName : [NSNull null];
  NSData* data = [NSJSONSerialization dataWithJSONObject:dict
                                                 options:0
                                                   error:nil];
  if (!data) return @"{\"action\":\"dismiss\"}";
  return [[NSString alloc] initWithData:data
                               encoding:NSUTF8StringEncoding];
}

NSString* SerializeOverflowIntent(NSString* action, NSString* itemId) {
  NSMutableDictionary* dict = [NSMutableDictionary dictionary];
  dict[@"action"] = action ?: @"dismiss";
  dict[@"id"] = itemId.length > 0 ? itemId : [NSNull null];
  NSData* data = [NSJSONSerialization dataWithJSONObject:dict
                                                 options:0
                                                   error:nil];
  if (!data) return @"{\"action\":\"dismiss\",\"id\":null}";
  return [[NSString alloc] initWithData:data
                               encoding:NSUTF8StringEncoding];
}

} // namespace

// Forward declaration so the controller's onResolve block (defined inside
// the @implementation below) can clear its session entry on close.
@class BSBookmarkPopoverSession;
NSMutableDictionary<NSString*, BSBookmarkPopoverSession*>* BookmarkPopoverSessions();

@class BSBookmarkOverflowSession;
NSMutableDictionary<NSString*, BSBookmarkOverflowSession*>*
BookmarkOverflowSessions();

// Shared visual tokens for the form field bezels (Name, Folder, inline
// new-folder) and the popover card itself. Centralized so the two-row
// form, the Done/Remove buttons, the popover body, and the popover
// window's arrow-notch chrome all stay visually consistent.
//
// `kBSPopoverFillColor` matches the target Dia bookmark popover's
// `#F3F3F3` warm-light card. The popover's window background is set
// to the same color in `popoverDidShow:` so the arrow notch reads as
// part of the card instead of inheriting the system's vibrancy gray.
//
// `kBSFieldFillColor` is a slightly darker low-alpha black so the
// input bezels read as a muted gray on top of the card.
static NSColor* kBSPopoverFillColor() {
  return [NSColor colorWithCalibratedWhite:(243.0 / 255.0) alpha:1.0];
}
static NSColor* kBSFieldFillColor() {
  return [NSColor.labelColor colorWithAlphaComponent:0.05];
}
static const CGFloat kBSFieldCornerRadius = 8.0;

// MARK: - Popover chrome tinting
//
// NSPopover's chrome (the rounded card outer shape + the arrow notch)
// is drawn by a private `_NSPopoverWindowFrame` view that runs its own
// `drawRect:`. Setting the chrome view's `layer.backgroundColor` does
// not work because the view's `drawRect:` paints over the layer with a
// hardcoded system color.
//
// To override this without refactoring the whole popover into a
// borderless NSWindow with custom chrome, we install a single one-time
// method swizzle that replaces `_NSPopoverWindowFrame -drawRect:` with
// a wrapper that:
//   1. Calls the original drawRect: so the chrome's exact shape +
//      shadow are still computed and rendered correctly (we get the
//      arrow geometry "for free" from Apple).
//   2. After the original draw, fills the SAME bounds with our tint
//      using `NSCompositingOperationSourceIn`, which only paints
//      pixels where the chrome view already drew opaquely. The arrow
//      shape is preserved; only its color changes.
//
// Tagging is done via an associated object on the chrome view so the
// swizzle is a no-op for permission popovers and any other NSPopover
// in the same process — we only retint chrome views that opt in via
// `BookmarkChromeTintToken`.
//
// This is private-API-tolerant code: the swizzle installation is
// guarded by a NSClassFromString lookup; if Apple ever removes
// `_NSPopoverWindowFrame` the swizzle becomes a no-op and the popover
// renders with the default chrome color (acceptable degradation).

static const void* kBookmarkChromeTintTokenKey = &kBookmarkChromeTintTokenKey;

static void InstallBookmarkPopoverChromeSwizzleOnce() {
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    // The chrome view class on modern macOS (verified at runtime via
    // the diagnostic dump in `LogPopoverHierarchyOnce`) is the
    // public-ish `NSPopoverFrame` — not the older
    // `_NSPopoverWindowFrame` that some Stack Overflow posts assume.
    // We look up by name with NSClassFromString so a future macOS
    // rename gracefully no-ops the swizzle.
    Class chromeClass = NSClassFromString(@"NSPopoverFrame");
    if (!chromeClass) return;

    SEL drawSel = @selector(drawRect:);
    Method orig = class_getInstanceMethod(chromeClass, drawSel);
    if (!orig) return;

    IMP origImp = method_getImplementation(orig);
    typedef void (*DrawRectFn)(id, SEL, NSRect);
    DrawRectFn origFn = (DrawRectFn)origImp;

    IMP newImp = imp_implementationWithBlock(^(NSView* selfView, NSRect dirtyRect) {
      origFn(selfView, drawSel, dirtyRect);

      // Only retint chrome views that have opted in. This keeps the
      // permission popover (and any other NSPopover) untouched.
      NSColor* tint =
        objc_getAssociatedObject(selfView, kBookmarkChromeTintTokenKey);
      if (!tint) return;

      [NSGraphicsContext saveGraphicsState];
      // SourceIn composites the tint only where the chrome already
      // drew opaque pixels — the arrow + rounded body share the
      // chrome's drawn shape, so the tint inherits the geometry
      // without us having to recompute the path.
      [tint set];
      NSRectFillUsingOperation(selfView.bounds, NSCompositingOperationSourceIn);
      [NSGraphicsContext restoreGraphicsState];
    });

    method_setImplementation(orig, newImp);
  });
}

// Recursively neutralizes every `NSVisualEffectView` in `view`'s tree
// so it stops drawing the system vibrancy material. That material
// (`NSVisualEffectMaterialPopover` on modern macOS) is what paints
// the arrow notch + outer card with the off-white tint we're trying
// to override.
//
// We change `material` to `.windowBackground` (a flat solid color
// that respects the appearance), `state` to `.inactive` (don't run
// the behind-blur), and layer-back the view with `kBSPopoverFillColor`
// directly. The form contentView is a subview of the visual-effect
// view, so it renders on top of the new tinted background — visible
// and unmodified.
//
// IMPORTANT: do NOT add a sibling sublayer that covers the visual-
// effect view's full mask. The mask includes the entire chrome inner
// area (notch + body), so an overlay with that mask hides the
// contentView's form. Subview rendering preserves the form; layer
// background does the recolor.
static void NeutralizeVisualEffectsInView(NSView* view, NSColor* tint) {
  if ([view isKindOfClass:[NSVisualEffectView class]]) {
    NSVisualEffectView* vfx = (NSVisualEffectView*)view;
    vfx.state = NSVisualEffectStateInactive;
    if (@available(macOS 10.14, *)) {
      vfx.material = NSVisualEffectMaterialWindowBackground;
    }
    vfx.wantsLayer = YES;
    vfx.layer.backgroundColor = tint.CGColor;
  }
  for (NSView* subview in [view.subviews copy]) {
    NeutralizeVisualEffectsInView(subview, tint);
  }
}

// One-time stderr dump of the popover's view + layer hierarchy so we
// can see what's actually present on this macOS version. Logs once
// per process — guarded by a static so repeated popover opens don't
// flood the terminal.
static void LogPopoverHierarchyOnce(NSView* root) {
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    NSMutableString* report = [NSMutableString string];
    [report appendString:@"\n[bookmark-popover] CHROME VIEW HIERARCHY:\n"];
    void (^walkView)(NSView*, int) = nil;
    __block __weak void (^walkViewWeak)(NSView*, int) = nil;
    walkView = ^(NSView* view, int depth) {
      NSString* indent =
        [@"" stringByPaddingToLength:depth * 2
                          withString:@" "
                     startingAtIndex:0];
      [report appendFormat:@"%@%@ frame=%@ wantsLayer=%@ layerClass=%@\n",
        indent, NSStringFromClass(view.class),
        NSStringFromRect(view.frame),
        view.wantsLayer ? @"YES" : @"NO",
        view.layer ? NSStringFromClass(view.layer.class)
                   : @"(nil)"];
      for (NSView* sub in view.subviews) walkViewWeak(sub, depth + 1);
    };
    walkViewWeak = walkView;
    walkView(root, 0);
    fputs([report UTF8String], stderr);
    fflush(stderr);
  });
}

// Tags the popover's chrome view so the swizzled `drawRect:` knows to
// retint this specific popover, AND walks the chrome view tree to
// neutralize any `NSVisualEffectView` (which is how modern macOS draws
// the popover material including the arrow). Idempotent and safe to
// call from every `viewDidAppear`.
static void TintBookmarkPopoverChromeIfNeeded(NSWindow* window) {
  InstallBookmarkPopoverChromeSwizzleOnce();
  if (!window) return;

  // Match the popover's window background to our card. This catches
  // the area outside the chrome's visible mask + any pixels Apple's
  // drawRect leaves transparent.
  window.backgroundColor = kBSPopoverFillColor();

  NSView* contentView = window.contentView;
  NSView* chromeView = contentView.superview ?: contentView;
  if (!chromeView) return;

  // Path 1: legacy `drawRect:` based chrome (macOS < 10.14). The
  // associated-object opt-in lets the swizzled `drawRect:` know to
  // retint this specific chrome view and skip every other NSPopover.
  objc_setAssociatedObject(chromeView, kBookmarkChromeTintTokenKey,
    kBSPopoverFillColor(),
    OBJC_ASSOCIATION_RETAIN_NONATOMIC);

  // Path 2: modern Core-Animation chrome (macOS 10.14+) drawn by an
  // `NSVisualEffectView` inside the chrome tree. We crawl the WHOLE
  // window subtree (chrome view AND its children AND its siblings) so
  // we catch the visual-effect view regardless of its exact position.
  NSView* topMostView = chromeView;
  while (topMostView.superview) topMostView = topMostView.superview;
  LogPopoverHierarchyOnce(topMostView);
  NeutralizeVisualEffectsInView(topMostView, kBSPopoverFillColor());

  [chromeView setNeedsDisplay:YES];
}

// MARK: - Vertically-centered text-field cell
//
// NSTextField (and its NSTextFieldCell) renders text top-aligned by
// default — there is no public toggle for vertical centering. Without
// this subclass the Name input's caret + glyphs sit at the top edge of
// the field's bezel, which reads as "the text isn't centered" in the
// target Dia screenshot. Same thing for the bold "Name" / "Folder"
// captions in the left column when they share their row's nominal
// height with the field bezel.
//
// Override `drawingRectForBounds:` to return a sub-rect that is
// vertically centered against the cell's intrinsic glyph height. We
// must override `editWithFrame:...` and `selectWithFrame:...` too so
// the field-editor uses the same centered rect during typing /
// selection — otherwise a click-to-edit would jump the caret back to
// the top while the resting render is centered.
@interface BSVerticallyCenteredTextFieldCell : NSTextFieldCell
// Optional horizontal padding inset on each side. Used by the input
// bezels (Name field, inline new-folder field) so glyphs don't hug the
// rounded border. Defaults to 0 for the captions which need to remain
// flush with the field column.
@property(nonatomic, assign) CGFloat horizontalPadding;
@end

@implementation BSVerticallyCenteredTextFieldCell

- (NSRect)drawingRectForBounds:(NSRect)bounds {
  NSRect originalRect = [super drawingRectForBounds:bounds];

  // Horizontal inset so the text doesn't crowd the rounded bezel edge.
  // Applied symmetrically; consumers leave the property at 0 for
  // bezel-less captions where flush alignment is desired.
  if (self.horizontalPadding > 0 &&
      originalRect.size.width > self.horizontalPadding * 2) {
    originalRect.origin.x += self.horizontalPadding;
    originalRect.size.width -= self.horizontalPadding * 2;
  }

  NSSize glyphSize =
    [self.attributedStringValue.length > 0
        ? self.attributedStringValue
        : [[NSAttributedString alloc]
            initWithString:self.placeholderString.length > 0
                             ? self.placeholderString
                             : @"Mg"
                attributes:@{NSFontAttributeName : self.font ?: [NSFont systemFontOfSize:13]}]
      size];
  CGFloat heightDelta = originalRect.size.height - ceil(glyphSize.height);
  if (heightDelta > 0) {
    originalRect.origin.y += floor(heightDelta / 2.0);
    originalRect.size.height = ceil(glyphSize.height);
  }
  return originalRect;
}

- (void)editWithFrame:(NSRect)rect
               inView:(NSView*)controlView
               editor:(NSText*)textObj
             delegate:(id)delegate
                event:(NSEvent*)event {
  [super editWithFrame:[self drawingRectForBounds:rect]
                inView:controlView
                editor:textObj
              delegate:delegate
                 event:event];
}

- (void)selectWithFrame:(NSRect)rect
                 inView:(NSView*)controlView
                 editor:(NSText*)textObj
               delegate:(id)delegate
                  start:(NSInteger)selStart
                 length:(NSInteger)selLength {
  [super selectWithFrame:[self drawingRectForBounds:rect]
                  inView:controlView
                  editor:textObj
                delegate:delegate
                   start:selStart
                  length:selLength];
}

@end

// MARK: - Bookmark overflow AppKit overlay

namespace {

struct OverflowResultPayload {
  std::string json;
};

void OverflowTsfnInvokeJsCallback(napi_env env,
  napi_value js_callback,
  void* /*ctx*/,
  void* data) {
  std::unique_ptr<OverflowResultPayload> payload(
    static_cast<OverflowResultPayload*>(data));
  if (!env || !js_callback) return;
  napi_value undefined;
  napi_get_undefined(env, &undefined);
  napi_value arg;
  if (napi_create_string_utf8(env, payload->json.c_str(),
        payload->json.size(), &arg) != napi_ok) {
    return;
  }
  napi_call_function(env, undefined, js_callback, 1, &arg, nullptr);
}

NSColor* OverflowColorRGB(int red, int green, int blue, CGFloat alpha = 1.0) {
  return [NSColor colorWithSRGBRed:red / 255.0
                             green:green / 255.0
                              blue:blue / 255.0
                             alpha:alpha];
}

NSString* OverflowStringFromDictionary(NSDictionary* dict,
  NSString* key,
  NSString* fallback = @"") {
  id value = dict[key];
  return [value isKindOfClass:[NSString class]] ? (NSString*)value : fallback;
}

BOOL OverflowPayloadIsDark(NSDictionary* payload) {
  return [OverflowStringFromDictionary(payload, @"appearance", @"light")
    isEqualToString:@"dark"];
}

NSColor* OverflowMenuBackground(BOOL dark) {
  return dark ? OverflowColorRGB(35, 35, 38) : NSColor.whiteColor;
}

NSColor* OverflowMenuBorder(BOOL dark) {
  return dark ? [NSColor.whiteColor colorWithAlphaComponent:0.12]
              : OverflowColorRGB(17, 24, 39, 0.12);
}

NSColor* OverflowMenuText(BOOL dark) {
  return dark ? OverflowColorRGB(245, 245, 245) : OverflowColorRGB(17, 24, 39);
}

NSColor* OverflowMenuMuted(BOOL dark) {
  return dark ? [NSColor.whiteColor colorWithAlphaComponent:0.62]
              : OverflowColorRGB(17, 24, 39, 0.52);
}

NSColor* OverflowMenuHover(BOOL dark) {
  return dark ? [NSColor.whiteColor colorWithAlphaComponent:0.09]
              : OverflowColorRGB(17, 24, 39, 0.06);
}

static const NSUInteger kBSBookmarkOverflowMaxIconDataBytes = 128 * 1024;
static const NSUInteger kBSBookmarkOverflowMaxItems = 80;
static const CGFloat kBSBookmarkOverflowDefaultWidth = 260.0;
static const CGFloat kBSBookmarkOverflowMinWidth = 220.0;
static const CGFloat kBSBookmarkOverflowMaxHeight = 360.0;
static const CGFloat kBSBookmarkOverflowMinHeight = 40.0;
static const CGFloat kBSBookmarkOverflowRowHeight = 31.0;
static const CGFloat kBSBookmarkOverflowPadding = 6.0;
static const CGFloat kBSBookmarkOverflowAnchorGap = 5.0;

NSImage* OverflowImageFromDataUrl(NSString* dataUrl) {
  if (![dataUrl isKindOfClass:[NSString class]]) return nil;
  NSRange commaRange = [dataUrl rangeOfString:@","];
  if (commaRange.location == NSNotFound) return nil;

  NSString* metadata =
    [[dataUrl substringToIndex:commaRange.location] lowercaseString];
  if (![metadata hasPrefix:@"data:image/"]) return nil;

  NSString* payload = [dataUrl substringFromIndex:commaRange.location + 1];
  NSData* data = nil;
  if ([metadata containsString:@";base64"]) {
    NSUInteger estimatedBytes = (payload.length * 3) / 4;
    if (estimatedBytes > kBSBookmarkOverflowMaxIconDataBytes) return nil;
    data = [[NSData alloc]
      initWithBase64EncodedString:payload
                          options:NSDataBase64DecodingIgnoreUnknownCharacters];
  } else {
    if ([payload lengthOfBytesUsingEncoding:NSUTF8StringEncoding] >
        kBSBookmarkOverflowMaxIconDataBytes) {
      return nil;
    }
    NSString* decoded = [payload stringByRemovingPercentEncoding];
    data = [decoded dataUsingEncoding:NSUTF8StringEncoding];
  }
  if (data.length == 0 ||
      data.length > kBSBookmarkOverflowMaxIconDataBytes) {
    return nil;
  }

  NSImage* image = [[NSImage alloc] initWithData:data];
  return image.isValid ? image : nil;
}

NSArray<NSDictionary*>* OverflowItemsFromPayload(NSDictionary* payload) {
  id rawItems = payload[@"items"];
  if (![rawItems isKindOfClass:[NSArray class]]) return @[];

  NSMutableArray<NSDictionary*>* items = [[NSMutableArray alloc] init];
  for (id rawItem in (NSArray*)rawItems) {
    if (items.count >= kBSBookmarkOverflowMaxItems) break;
    if (![rawItem isKindOfClass:[NSDictionary class]]) continue;
    NSDictionary* item = (NSDictionary*)rawItem;
    NSString* itemId = OverflowStringFromDictionary(item, @"id");
    NSString* url = OverflowStringFromDictionary(item, @"url");
    if (itemId.length == 0 || url.length == 0) continue;
    NSString* title = OverflowStringFromDictionary(item, @"title", url);
    NSString* faviconUrl = OverflowStringFromDictionary(item, @"faviconUrl");
    NSMutableDictionary* normalized = [@{
      @"id" : itemId,
      @"title" : title.length > 0 ? title : url,
      @"url" : url,
    } mutableCopy];
    if (faviconUrl.length > 0) normalized[@"faviconUrl"] = faviconUrl;
    [items addObject:normalized];
  }
  return items;
}

} // namespace

@class BSBookmarkOverflowRootView;
@class BSBookmarkOverflowMenuView;
@class BSBookmarkOverflowRowView;

@interface BSBookmarkOverflowSession : NSObject
@property(nonatomic, copy) NSString* promptId;
@property(nonatomic, weak) NSWindow* parentWindow;
@property(nonatomic, weak) NSView* sourceView;
@property(nonatomic, weak) NSView* containerView;
@property(nonatomic, strong) BSBookmarkOverflowRootView* rootView;
@property(nonatomic, strong) BSBookmarkOverflowMenuView* menuView;
@property(nonatomic, assign) BOOL resolved;
@property(nonatomic, assign) napi_threadsafe_function tsfn;
@property(nonatomic, strong) id keyMonitor;
@property(nonatomic, strong) id parentCloseObserver;
@property(nonatomic, strong) id sourceFrameObserver;
@property(nonatomic, strong) id containerFrameObserver;
@property(nonatomic, strong) id scrollBoundsObserver;
- (void)resolveWithAction:(NSString*)action itemId:(NSString*)itemId;
- (void)dismiss;
- (void)closeWithoutCallback;
- (void)parentFrameChanged;
@end

@interface BSBookmarkOverflowFlippedView : NSView
@end

@implementation BSBookmarkOverflowFlippedView
- (BOOL)isFlipped {
  return YES;
}
@end

@interface BSBookmarkOverflowFallbackIconView : NSView
@property(nonatomic, assign) BOOL dark;
@end

@implementation BSBookmarkOverflowFallbackIconView
- (void)drawRect:(NSRect)dirtyRect {
  (void)dirtyRect;
  [OverflowMenuMuted(self.dark) setStroke];
  NSBezierPath* path =
    [NSBezierPath bezierPathWithOvalInRect:NSInsetRect(self.bounds, 2.0, 2.0)];
  path.lineWidth = 1.5;
  [path stroke];
}
@end

@interface BSBookmarkOverflowMenuView : NSView
@property(nonatomic, strong) NSMutableArray<BSBookmarkOverflowRowView*>* rows;
@property(nonatomic, weak) BSBookmarkOverflowRowView* hoveredRow;
- (void)setHoveredRowView:(BSBookmarkOverflowRowView*)row;
- (void)updateHoveredRowForWindowPoint:(NSPoint)windowPoint;
@end

@interface BSBookmarkOverflowRootView : NSView
@property(nonatomic, weak) BSBookmarkOverflowSession* session;
@property(nonatomic, weak) NSView* menuView;
@end

@implementation BSBookmarkOverflowRootView
- (BOOL)isFlipped {
  return YES;
}

- (BOOL)acceptsFirstResponder {
  return YES;
}

- (void)mouseDown:(NSEvent*)event {
  NSPoint point = [self convertPoint:event.locationInWindow fromView:nil];
  if (self.menuView && NSPointInRect(point, self.menuView.frame)) return;
  [self.session dismiss];
}

- (void)rightMouseDown:(NSEvent*)event {
  [self mouseDown:event];
}
@end

@interface BSBookmarkOverflowRowView : NSView
@property(nonatomic, weak) BSBookmarkOverflowSession* session;
@property(nonatomic, copy) NSString* itemId;
@property(nonatomic, assign) BOOL dark;
@property(nonatomic, assign) BOOL hovered;
@property(nonatomic, strong) NSTrackingArea* hoverTrackingArea;
- (instancetype)initWithFrame:(NSRect)frame
                         item:(NSDictionary*)item
                         dark:(BOOL)dark
                      session:(BSBookmarkOverflowSession*)session;
@end

@implementation BSBookmarkOverflowRowView

- (instancetype)initWithFrame:(NSRect)frame
                         item:(NSDictionary*)item
                         dark:(BOOL)dark
                      session:(BSBookmarkOverflowSession*)session {
  self = [super initWithFrame:frame];
  if (!self) return nil;
  self.session = session;
  self.itemId = OverflowStringFromDictionary(item, @"id");
  self.dark = dark;
  self.wantsLayer = YES;
  self.layer.cornerRadius = 6.0;
  self.layer.masksToBounds = YES;

  const CGFloat iconSize = 16.0;
  const CGFloat iconX = 8.0;
  const CGFloat iconY = floor((frame.size.height - iconSize) / 2.0);
  NSString* faviconUrl = OverflowStringFromDictionary(item, @"faviconUrl");
  NSImage* favicon = OverflowImageFromDataUrl(faviconUrl);
  if (favicon) {
    NSImageView* iconView = [[NSImageView alloc]
      initWithFrame:NSMakeRect(iconX, iconY, iconSize, iconSize)];
    iconView.image = favicon;
    iconView.imageScaling = NSImageScaleProportionallyUpOrDown;
    [self addSubview:iconView];
  } else {
    BSBookmarkOverflowFallbackIconView* fallback =
      [[BSBookmarkOverflowFallbackIconView alloc]
        initWithFrame:NSMakeRect(iconX, iconY, iconSize, iconSize)];
    fallback.dark = dark;
    fallback.wantsLayer = YES;
    fallback.layer.backgroundColor = NSColor.clearColor.CGColor;
    [self addSubview:fallback];
  }

  const CGFloat labelX = iconX + iconSize + 8.0;
  NSTextField* label = [[NSTextField alloc]
    initWithFrame:NSMakeRect(labelX, 0, frame.size.width - labelX - 8.0,
                    frame.size.height)];
  [label setCell:[[BSVerticallyCenteredTextFieldCell alloc] init]];
  label.editable = NO;
  label.bezeled = NO;
  label.drawsBackground = NO;
  label.selectable = NO;
  label.font = [NSFont systemFontOfSize:13 weight:NSFontWeightRegular];
  label.textColor = OverflowMenuText(dark);
  label.stringValue = OverflowStringFromDictionary(item, @"title");
  label.lineBreakMode = NSLineBreakByTruncatingTail;
  if ([label.cell isKindOfClass:[NSTextFieldCell class]]) {
    NSTextFieldCell* cell = (NSTextFieldCell*)label.cell;
    cell.usesSingleLineMode = YES;
    cell.lineBreakMode = NSLineBreakByTruncatingTail;
  }
  [self addSubview:label];

  return self;
}

- (void)setHovered:(BOOL)hovered {
  _hovered = hovered;
  self.layer.backgroundColor =
    (hovered ? OverflowMenuHover(self.dark) : NSColor.clearColor).CGColor;
}

- (void)updateTrackingAreas {
  [super updateTrackingAreas];
  if (self.hoverTrackingArea) {
    [self removeTrackingArea:self.hoverTrackingArea];
  }
  self.hoverTrackingArea = [[NSTrackingArea alloc]
    initWithRect:self.bounds
         options:NSTrackingMouseEnteredAndExited |
                 NSTrackingMouseMoved | NSTrackingActiveAlways |
                 NSTrackingInVisibleRect
           owner:self
        userInfo:nil];
  [self addTrackingArea:self.hoverTrackingArea];
}

- (void)mouseEntered:(NSEvent*)event {
  (void)event;
  [self.session.menuView setHoveredRowView:self];
}

- (void)mouseMoved:(NSEvent*)event {
  (void)event;
  [self.session.menuView setHoveredRowView:self];
}

- (void)mouseExited:(NSEvent*)event {
  [self.session.menuView updateHoveredRowForWindowPoint:event.locationInWindow];
}

- (void)mouseDown:(NSEvent*)event {
  (void)event;
  [self.session resolveWithAction:@"open" itemId:self.itemId];
}

- (void)rightMouseDown:(NSEvent*)event {
  NSMenu* menu = [[NSMenu alloc] initWithTitle:@""];
  menu.autoenablesItems = NO;

  NSMenuItem* rename = [[NSMenuItem alloc] initWithTitle:@"Rename..."
                                                  action:@selector(renameClicked:)
                                           keyEquivalent:@""];
  rename.target = self;
  [menu addItem:rename];

  NSMenuItem* editAddress =
    [[NSMenuItem alloc] initWithTitle:@"Edit Address..."
                               action:@selector(editAddressClicked:)
                        keyEquivalent:@""];
  editAddress.target = self;
  [menu addItem:editAddress];
  [menu addItem:[NSMenuItem separatorItem]];

  NSMenuItem* deleteItem =
    [[NSMenuItem alloc] initWithTitle:@"Delete"
                               action:@selector(deleteClicked:)
                        keyEquivalent:@""];
  deleteItem.target = self;
  [menu addItem:deleteItem];

  NSPoint point = [self convertPoint:event.locationInWindow fromView:nil];
  [menu popUpMenuPositioningItem:nil atLocation:point inView:self];
}

- (void)renameClicked:(id)sender {
  (void)sender;
  [self.session resolveWithAction:@"rename" itemId:self.itemId];
}

- (void)editAddressClicked:(id)sender {
  (void)sender;
  [self.session resolveWithAction:@"edit-address" itemId:self.itemId];
}

- (void)deleteClicked:(id)sender {
  (void)sender;
  [self.session resolveWithAction:@"delete" itemId:self.itemId];
}

@end

@implementation BSBookmarkOverflowMenuView

- (instancetype)initWithFrame:(NSRect)frame {
  self = [super initWithFrame:frame];
  if (!self) return nil;
  self.rows = [[NSMutableArray alloc] init];
  return self;
}

- (BOOL)acceptsFirstResponder {
  return YES;
}

- (void)setHoveredRowView:(BSBookmarkOverflowRowView*)row {
  if (self.hoveredRow == row) return;
  self.hoveredRow.hovered = NO;
  self.hoveredRow = row;
  self.hoveredRow.hovered = YES;
}

- (BSBookmarkOverflowRowView*)rowAtWindowPoint:(NSPoint)windowPoint {
  for (BSBookmarkOverflowRowView* row in self.rows) {
    if (row.hidden || !row.window) continue;
    NSRect visibleRect = row.visibleRect;
    if (NSIsEmptyRect(visibleRect)) continue;
    NSPoint rowPoint = [row convertPoint:windowPoint fromView:nil];
    if (NSPointInRect(rowPoint, visibleRect)) return row;
  }
  return nil;
}

- (void)updateHoveredRowForWindowPoint:(NSPoint)windowPoint {
  [self setHoveredRowView:[self rowAtWindowPoint:windowPoint]];
}

@end

@implementation BSBookmarkOverflowSession

- (void)dealloc {
  [self removeObservers];
}

- (void)removeObservers {
  NSNotificationCenter* center = NSNotificationCenter.defaultCenter;
  if (self.parentCloseObserver) {
    [center removeObserver:self.parentCloseObserver];
    self.parentCloseObserver = nil;
  }
  if (self.sourceFrameObserver) {
    [center removeObserver:self.sourceFrameObserver];
    self.sourceFrameObserver = nil;
  }
  if (self.containerFrameObserver) {
    [center removeObserver:self.containerFrameObserver];
    self.containerFrameObserver = nil;
  }
  if (self.scrollBoundsObserver) {
    [center removeObserver:self.scrollBoundsObserver];
    self.scrollBoundsObserver = nil;
  }
  if (self.keyMonitor) {
    [NSEvent removeMonitor:self.keyMonitor];
    self.keyMonitor = nil;
  }
}

- (void)resolveWithAction:(NSString*)action itemId:(NSString*)itemId {
  if (self.resolved) return;
  self.resolved = YES;

  if (self.tsfn) {
    napi_threadsafe_function tsfn = self.tsfn;
    self.tsfn = nullptr;
    NSString* json = SerializeOverflowIntent(action ?: @"dismiss", itemId);
    auto* payload = new OverflowResultPayload{
      std::string([json UTF8String] ?: "{\"action\":\"dismiss\",\"id\":null}")};
    if (napi_acquire_threadsafe_function(tsfn) == napi_ok) {
      napi_status callStatus =
        napi_call_threadsafe_function(tsfn, payload, napi_tsfn_blocking);
      napi_release_threadsafe_function(tsfn, napi_tsfn_release);
      if (callStatus != napi_ok) {
        delete payload;
      }
    } else {
      delete payload;
    }
    napi_release_threadsafe_function(tsfn, napi_tsfn_release);
  }

  [self closeWithoutCallback];
}

- (void)dismiss {
  [self resolveWithAction:@"dismiss" itemId:nil];
}

- (void)closeWithoutCallback {
  [self removeObservers];
  [self.rootView removeFromSuperview];
  self.rootView = nil;
  self.menuView = nil;
  self.parentWindow = nil;
  self.sourceView = nil;
  self.containerView = nil;
  [BookmarkOverflowSessions() removeObjectForKey:self.promptId];
}

- (void)parentFrameChanged {
  [self dismiss];
}

@end

NSView* BookmarkOverflowOverlayContainerForSourceView(NSView* sourceView) {
  NSWindow* window = sourceView.window;
  return window.contentView ?: sourceView.superview;
}

NSRect BookmarkOverflowOverlayRectInContainer(NSView* sourceView,
  NSView* containerView) {
  if (!sourceView || !containerView ||
      sourceView.window != containerView.window) {
    return NSZeroRect;
  }
  NSRect overlay = sourceView.bounds;
  if (NSIsEmptyRect(overlay)) return NSZeroRect;
  return [sourceView convertRect:overlay toView:containerView];
}

NSRect BookmarkOverflowMenuFrame(NSRect anchorRect, NSRect bounds) {
  CGFloat menuWidth =
    MIN(kBSBookmarkOverflowDefaultWidth, MAX(kBSBookmarkOverflowMinWidth,
                                           bounds.size.width));
  CGFloat menuHeight =
    MIN(kBSBookmarkOverflowMaxHeight,
      MAX(kBSBookmarkOverflowMinHeight, kBSBookmarkOverflowPadding * 2.0));
  CGFloat x = floor(NSMaxX(anchorRect) - menuWidth);
  x = MAX(0.0, MIN(x, bounds.size.width - menuWidth));

  CGFloat belowY = NSMaxY(anchorRect) + kBSBookmarkOverflowAnchorGap;
  CGFloat aboveY = anchorRect.origin.y - menuHeight - kBSBookmarkOverflowAnchorGap;
  CGFloat y =
    belowY + menuHeight <= bounds.size.height ? belowY : MAX(0.0, aboveY);
  return NSMakeRect(x, y, menuWidth, menuHeight);
}

NSRect BookmarkOverflowMenuFrameForItems(NSRect anchorRect,
  NSRect bounds,
  NSUInteger itemCount) {
  CGFloat contentHeight =
    MAX(1, itemCount) * kBSBookmarkOverflowRowHeight +
    (kBSBookmarkOverflowPadding * 2.0);
  NSRect frame = BookmarkOverflowMenuFrame(anchorRect, bounds);
  frame.size.height =
    MIN(kBSBookmarkOverflowMaxHeight,
      MAX(kBSBookmarkOverflowMinHeight, contentHeight));
  CGFloat belowY = NSMaxY(anchorRect) + kBSBookmarkOverflowAnchorGap;
  CGFloat aboveY = anchorRect.origin.y - frame.size.height -
                   kBSBookmarkOverflowAnchorGap;
  frame.origin.y =
    belowY + frame.size.height <= bounds.size.height ? belowY
                                                     : MAX(0.0, aboveY);
  return frame;
}

BSBookmarkOverflowMenuView* BuildBookmarkOverflowMenu(
  BSBookmarkOverflowSession* session,
  NSDictionary* payload,
  NSRect rootBounds) {
  NSArray<NSDictionary*>* items = OverflowItemsFromPayload(payload);
  if (items.count == 0) return nil;

  BOOL dark = OverflowPayloadIsDark(payload);
  NSRect anchorRect = AnchorRectFromPayload(payload);
  if (NSIsEmptyRect(anchorRect)) {
    anchorRect = NSMakeRect(rootBounds.size.width - 32.0, 0.0, 28.0, 28.0);
  }

  NSRect menuFrame =
    BookmarkOverflowMenuFrameForItems(anchorRect, rootBounds, items.count);
  BSBookmarkOverflowMenuView* menu =
    [[BSBookmarkOverflowMenuView alloc] initWithFrame:menuFrame];
  menu.wantsLayer = YES;
  menu.layer.backgroundColor = OverflowMenuBackground(dark).CGColor;
  menu.layer.cornerRadius = 8.0;
  menu.layer.borderColor = OverflowMenuBorder(dark).CGColor;
  menu.layer.borderWidth = 1.0;
  menu.layer.shadowColor = NSColor.blackColor.CGColor;
  menu.layer.shadowOpacity = dark ? 0.32 : 0.14;
  menu.layer.shadowRadius = 22.0;
  menu.layer.shadowOffset = NSMakeSize(0, -12);

  CGFloat viewportWidth = menuFrame.size.width - kBSBookmarkOverflowPadding * 2.0;
  CGFloat viewportHeight =
    menuFrame.size.height - kBSBookmarkOverflowPadding * 2.0;
  CGFloat documentHeight = items.count * kBSBookmarkOverflowRowHeight;
  BSBookmarkOverflowFlippedView* document =
    [[BSBookmarkOverflowFlippedView alloc]
      initWithFrame:NSMakeRect(0, 0, viewportWidth, documentHeight)];

  for (NSUInteger index = 0; index < items.count; index++) {
    BSBookmarkOverflowRowView* row = [[BSBookmarkOverflowRowView alloc]
      initWithFrame:NSMakeRect(0, index * kBSBookmarkOverflowRowHeight,
                      viewportWidth, kBSBookmarkOverflowRowHeight)
               item:items[index]
               dark:dark
            session:session];
    [document addSubview:row];
    [menu.rows addObject:row];
  }

  NSScrollView* scroll = [[NSScrollView alloc]
    initWithFrame:NSMakeRect(kBSBookmarkOverflowPadding,
                    kBSBookmarkOverflowPadding, viewportWidth,
                    viewportHeight)];
  scroll.drawsBackground = NO;
  scroll.borderType = NSNoBorder;
  scroll.hasVerticalScroller = documentHeight > viewportHeight + 0.5;
  scroll.autohidesScrollers = YES;
  if (@available(macOS 10.7, *)) {
    scroll.scrollerStyle = NSScrollerStyleOverlay;
  }
  scroll.documentView = document;
  [menu addSubview:scroll];
  scroll.contentView.postsBoundsChangedNotifications = YES;
  __weak BSBookmarkOverflowSession* weakSession = session;
  session.scrollBoundsObserver = [NSNotificationCenter.defaultCenter
    addObserverForName:NSViewBoundsDidChangeNotification
                object:scroll.contentView
                 queue:nil
            usingBlock:^(__unused NSNotification* note) {
              BSBookmarkOverflowSession* strongSession = weakSession;
              if (!strongSession || strongSession.resolved) return;
              NSWindow* parentWindow = strongSession.parentWindow;
              if (!parentWindow) return;
              [strongSession.menuView
                updateHoveredRowForWindowPoint:parentWindow.mouseLocationOutsideOfEventStream];
            }];
  [scroll.contentView scrollToPoint:NSMakePoint(0, 0)];
  [scroll reflectScrolledClipView:scroll.contentView];

  return menu;
}

void InstallBookmarkOverflowKeyMonitor(BSBookmarkOverflowSession* session) {
  __weak BSBookmarkOverflowSession* weakSession = session;
  session.keyMonitor = [NSEvent
    addLocalMonitorForEventsMatchingMask:NSEventMaskKeyDown
                                 handler:^NSEvent* _Nullable(NSEvent* event) {
                                   BSBookmarkOverflowSession* strongSession =
                                     weakSession;
                                   if (!strongSession ||
                                       strongSession.resolved) {
                                     return event;
                                   }
                                   if (event.window !=
                                       strongSession.parentWindow) {
                                     return event;
                                   }
                                   NSString* chars =
                                     event.charactersIgnoringModifiers ?: @"";
                                   if (event.keyCode == 53 ||
                                       [chars isEqualToString:@"\e"]) {
                                     [strongSession dismiss];
                                     return nil;
                                   }
                                   return event;
                                 }];
}

void InstallBookmarkOverflowParentObservers(
  BSBookmarkOverflowSession* session) {
  NSNotificationCenter* center = NSNotificationCenter.defaultCenter;
  __weak BSBookmarkOverflowSession* weakSession = session;
  session.sourceView.postsFrameChangedNotifications = YES;
  session.containerView.postsFrameChangedNotifications = YES;
  session.parentCloseObserver = [center
    addObserverForName:NSWindowWillCloseNotification
                object:session.parentWindow
                 queue:nil
            usingBlock:^(__unused NSNotification* note) {
              [weakSession dismiss];
            }];
  void (^frameChanged)(NSNotification*) = ^(NSNotification* note) {
    (void)note;
    [weakSession parentFrameChanged];
  };
  session.sourceFrameObserver =
    [center addObserverForName:NSViewFrameDidChangeNotification
                        object:session.sourceView
                         queue:nil
                    usingBlock:frameChanged];
  session.containerFrameObserver =
    [center addObserverForName:NSViewFrameDidChangeNotification
                        object:session.containerView
                         queue:nil
                    usingBlock:frameChanged];
}

NSMutableDictionary<NSString*, BSBookmarkOverflowSession*>*
BookmarkOverflowSessions() {
  static NSMutableDictionary<NSString*, BSBookmarkOverflowSession*>* sessions;
  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{
    sessions = [[NSMutableDictionary alloc] init];
  });
  return sessions;
}

// MARK: - Popover content view

@interface BSBookmarkPopoverViewController
    : NSViewController <NSTextFieldDelegate>
// Inputs from the open payload.
@property(nonatomic, copy) NSString* titleText;
@property(nonatomic, copy) NSString* initialName;
@property(nonatomic, strong) NSArray<NSDictionary*>* folders;
@property(nonatomic, copy) NSString* initialFolderId;

// Output sink. Called exactly once per session — Done, Remove, dismiss
// (outside click), or cancel (Esc) all flow through here.
@property(nonatomic, copy) void (^onResolve)(NSString* action,
  NSString* name,
  NSString* folderId,
  NSString* newFolderName);

// Live form state.
@property(nonatomic, strong) NSTextField* nameField;
@property(nonatomic, strong) NSButton* folderPickerButton;
// Property names intentionally avoid the `new*` prefix because ARC
// treats it as the Cocoa "owned-object returner" convention and refuses
// to compile a strong-typed getter that doesn't return a +1 retain.
@property(nonatomic, strong) NSTextField* inlineFolderField;
@property(nonatomic, strong) NSButton* inlineFolderCancelButton;
@property(nonatomic, copy) NSString* selectedFolderId;
// Tracks whether the user picked "New Folder..." this session. While
// truthy the folder picker is replaced by the inline new-folder input.
@property(nonatomic, assign) BOOL isCreatingNewFolder;

// Internal helper for building the bold left-column form captions
// ("Name", "Folder"). Defined in the @implementation; declared here so
// the @implementation methods can call it without forward-decl noise.
- (NSTextField*)makeFormCaption:(NSString*)text font:(NSFont*)font;
@end

@implementation BSBookmarkPopoverViewController

- (void)loadView {
  // Width tuned to the screenshots (~320pt). Height is computed in
  // viewDidLoad after the form sections lay themselves out.
  //
  // The view is layer-backed and painted with the warm-light card
  // color (`kBSPopoverFillColor`) so the popover chrome (system
  // vibrancy material from NSPopover) is fully covered. The popover-
  // level appearance is forced to light Aqua at show time (see
  // ShowPopoverImpl) so the arrow/shadow chrome stays in light mode
  // even in dark-mode systems. The popover's window background is
  // recolored in popoverDidShow so the arrow notch matches the card.
  NSView* container =
    [[NSView alloc] initWithFrame:NSMakeRect(0, 0, 320, 220)];
  container.wantsLayer = YES;
  container.layer.backgroundColor = kBSPopoverFillColor().CGColor;
  self.view = container;
}

- (void)viewDidLoad {
  [super viewDidLoad];

  // Layout constants tuned to match the target Dia screenshot:
  //   - header row with a slightly larger semibold title flush-left
  //     and a small globe glyph flush-right
  //   - two FORM ROWS, each laid out as label (left) + field (right):
  //     the label is bold, baseline-aligned to the field, and right-edge
  //     aligned at `kLabelColumnRight` so Name/Folder vertically align
  //   - footer row with intrinsic-width Remove + Done pills (Remove
  //     flush-left, Done flush-right) — they wrap their text instead of
  //     splitting the row.
  const CGFloat kSidePadding = 18.0;
  const CGFloat kPadding = 16.0;
  const CGFloat kBottomPadding = 18.0;
  const CGFloat kFormRowGap = 16.0;
  const CGFloat kHeaderToFormGap = 20.0;
  const CGFloat kFormToButtonsGap = 22.0;
  const CGFloat kHeaderHeight = 22.0;
  const CGFloat kFieldHeight = 30.0;
  const CGFloat kButtonHeight = 32.0;
  const CGFloat kButtonCornerRadius = 9.0;
  const CGFloat kPopoverWidth = 320.0;
  const CGFloat kGlobeSize = 14.0;
  const CGFloat kLabelColumnWidth = 60.0;
  const CGFloat kLabelFieldGap = 12.0;
  const CGFloat kButtonHorizontalPadding = 18.0;
  const CGFloat kDoneTrailingExtra = 4.0;

  self.selectedFolderId = self.initialFolderId ?: @"";
  self.isCreatingNewFolder = NO;

  const CGFloat fieldX = kSidePadding + kLabelColumnWidth + kLabelFieldGap;
  const CGFloat fieldWidth = kPopoverWidth - fieldX - kSidePadding;

  CGFloat cursorY = kPadding;

  // ---- Header row: title (left, slightly larger semibold) + globe ----
  NSFont* titleFont = [NSFont systemFontOfSize:15 weight:NSFontWeightSemibold];
  NSTextField* titleLabel = [[NSTextField alloc]
    initWithFrame:NSMakeRect(kSidePadding, cursorY,
                    kPopoverWidth - (kSidePadding * 2) - kGlobeSize -
                      8.0,
                    kHeaderHeight)];
  titleLabel.editable = NO;
  titleLabel.bezeled = NO;
  titleLabel.drawsBackground = NO;
  titleLabel.selectable = NO;
  titleLabel.font = titleFont;
  titleLabel.textColor = NSColor.labelColor;
  titleLabel.stringValue = self.titleText ?: @"";
  titleLabel.accessibilityIdentifier = @"radius.bookmark-popover.title";
  [self.view addSubview:titleLabel];

  NSImageView* globeView = [[NSImageView alloc]
    initWithFrame:NSMakeRect(kPopoverWidth - kSidePadding - kGlobeSize,
                    cursorY + (kHeaderHeight - kGlobeSize) / 2.0,
                    kGlobeSize, kGlobeSize)];
  globeView.imageScaling = NSImageScaleProportionallyUpOrDown;
  if (@available(macOS 11.0, *)) {
    NSImage* globe = [NSImage imageWithSystemSymbolName:@"globe"
                               accessibilityDescription:nil];
    NSImageSymbolConfiguration* config = [NSImageSymbolConfiguration
      configurationWithPointSize:12
                          weight:NSFontWeightRegular];
    globeView.image = [globe imageWithSymbolConfiguration:config];
  }
  globeView.contentTintColor =
    [NSColor.labelColor colorWithAlphaComponent:0.55];
  [self.view addSubview:globeView];

  cursorY += kHeaderHeight + kHeaderToFormGap;

  // ---- Form rows (Name + Folder), each label on the left ------------
  // Bold caption font, sized for visual parity with the field text but
  // with semibold weight so the label reads as the row's affordance.
  NSFont* captionFont =
    [NSFont systemFontOfSize:13
                      weight:NSFontWeightSemibold];

  // ---- Name row ------------------------------------------------------
  // Caption sits in a fixed-width left column. Same height as the field
  // so vertical-centering keeps the bold label visually aligned with
  // the field's baseline.
  NSTextField* nameCaption =
    [self makeFormCaption:@"Name"
                     font:captionFont];
  nameCaption.frame =
    NSMakeRect(kSidePadding, cursorY, kLabelColumnWidth, kFieldHeight);
  [self.view addSubview:nameCaption];

  // The Name field is a custom-bezeled NSTextField — we draw a 1pt
  // rounded accent border + light-gray fill so it matches the target
  // screenshot's input look without macOS' default sunken bezel.
  // Backed by `BSVerticallyCenteredTextFieldCell` so glyphs render
  // centered against the field's bezel height.
  NSTextField* nameField = [[NSTextField alloc]
    initWithFrame:NSMakeRect(fieldX, cursorY, fieldWidth, kFieldHeight)];
  {
    BSVerticallyCenteredTextFieldCell* nameCell =
      [[BSVerticallyCenteredTextFieldCell alloc] init];
    nameCell.horizontalPadding = 8.0;
    [nameField setCell:nameCell];
  }
  nameField.bezeled = NO;
  nameField.drawsBackground = NO;
  nameField.editable = YES;
  nameField.selectable = YES;
  nameField.usesSingleLineMode = YES;
  nameField.font = [NSFont systemFontOfSize:13 weight:NSFontWeightRegular];
  nameField.textColor = NSColor.labelColor;
  nameField.stringValue = self.initialName ?: @"";
  nameField.accessibilityIdentifier = @"radius.bookmark-popover.name";
  nameField.accessibilityLabel = @"Bookmark name";
  nameField.delegate = self;
  nameField.wantsLayer = YES;
  nameField.layer.borderWidth = 1.0;
  nameField.layer.borderColor =
    [[NSColor.controlAccentColor colorWithAlphaComponent:0.55] CGColor];
  nameField.layer.backgroundColor = kBSFieldFillColor().CGColor;
  nameField.layer.cornerRadius = kBSFieldCornerRadius;
  if ([nameField.cell isKindOfClass:[NSTextFieldCell class]]) {
    NSTextFieldCell* cell = (NSTextFieldCell*)nameField.cell;
    cell.focusRingType = NSFocusRingTypeNone;
  }
  [self.view addSubview:nameField];
  self.nameField = nameField;

  cursorY += kFieldHeight + kFormRowGap;

  // ---- Folder row ----------------------------------------------------
  NSTextField* folderCaption =
    [self makeFormCaption:@"Folder"
                     font:captionFont];
  folderCaption.frame =
    NSMakeRect(kSidePadding, cursorY, kLabelColumnWidth, kFieldHeight);
  [self.view addSubview:folderCaption];

  // Custom folder picker button. We render it ourselves (bordered = NO
  // + CALayer fill/border) so the disclosure chevron sits flush at the
  // right and matches the target's pill-with-chevron look. Click pops
  // an NSMenu anchored to the button's bottom edge.
  NSButton* folderPicker =
    [NSButton buttonWithTitle:@""
                       target:self
                       action:@selector(folderPickerClicked:)];
  folderPicker.bordered = NO;
  folderPicker.wantsLayer = YES;
  folderPicker.layer.borderWidth = 1.0;
  folderPicker.layer.borderColor =
    [[NSColor.labelColor colorWithAlphaComponent:0.12] CGColor];
  folderPicker.layer.backgroundColor = kBSFieldFillColor().CGColor;
  folderPicker.layer.cornerRadius = kBSFieldCornerRadius;
  folderPicker.frame =
    NSMakeRect(fieldX, cursorY, fieldWidth, kFieldHeight);
  folderPicker.accessibilityIdentifier = @"radius.bookmark-popover.folder";
  folderPicker.accessibilityLabel = @"Bookmark folder";
  [self.view addSubview:folderPicker];
  self.folderPickerButton = folderPicker;

  // Inline new-folder field — same frame as the folder picker, hidden
  // by default, toggled in when the user picks "New Folder...". Same
  // centered cell + visual treatment as the Name field so the inline
  // state reads as a continuation of the folder row, not a new chrome.
  NSTextField* newFolderField = [[NSTextField alloc]
    initWithFrame:NSMakeRect(fieldX, cursorY, fieldWidth - 28.0,
                    kFieldHeight)];
  {
    BSVerticallyCenteredTextFieldCell* inlineCell =
      [[BSVerticallyCenteredTextFieldCell alloc] init];
    inlineCell.horizontalPadding = 8.0;
    [newFolderField setCell:inlineCell];
  }
  newFolderField.bezeled = NO;
  newFolderField.drawsBackground = NO;
  newFolderField.editable = YES;
  newFolderField.selectable = YES;
  newFolderField.usesSingleLineMode = YES;
  newFolderField.font = [NSFont systemFontOfSize:13 weight:NSFontWeightRegular];
  newFolderField.textColor = NSColor.labelColor;
  newFolderField.placeholderString = @"New folder name...";
  newFolderField.accessibilityIdentifier = @"radius.bookmark-popover.new-folder";
  newFolderField.accessibilityLabel = @"New bookmark folder name";
  newFolderField.wantsLayer = YES;
  newFolderField.layer.borderWidth = 1.0;
  newFolderField.layer.borderColor =
    [[NSColor.controlAccentColor colorWithAlphaComponent:0.55] CGColor];
  newFolderField.layer.backgroundColor = kBSFieldFillColor().CGColor;
  newFolderField.layer.cornerRadius = kBSFieldCornerRadius;
  if ([newFolderField.cell isKindOfClass:[NSTextFieldCell class]]) {
    ((NSTextFieldCell*)newFolderField.cell).focusRingType =
      NSFocusRingTypeNone;
  }
  newFolderField.hidden = YES;
  [self.view addSubview:newFolderField];
  self.inlineFolderField = newFolderField;

  NSButton* newFolderCancel =
    [NSButton buttonWithTitle:@""
                       target:self
                       action:@selector(cancelNewFolderClicked:)];
  newFolderCancel.bordered = NO;
  newFolderCancel.frame =
    NSMakeRect(kPopoverWidth - kSidePadding - 22.0,
      cursorY + (kFieldHeight - 22.0) / 2.0, 22.0, 22.0);
  if (@available(macOS 11.0, *)) {
    NSImage* xmark = [NSImage imageWithSystemSymbolName:@"xmark"
                               accessibilityDescription:@"Cancel new folder"];
    NSImageSymbolConfiguration* config = [NSImageSymbolConfiguration
      configurationWithPointSize:11
                          weight:NSFontWeightSemibold];
    newFolderCancel.image = [xmark imageWithSymbolConfiguration:config];
  }
  newFolderCancel.contentTintColor =
    [NSColor.labelColor colorWithAlphaComponent:0.55];
  newFolderCancel.imagePosition = NSImageOnly;
  newFolderCancel.hidden = YES;
  [self.view addSubview:newFolderCancel];
  self.inlineFolderCancelButton = newFolderCancel;

  [self refreshFolderPickerLabel];

  cursorY += kFieldHeight + kFormToButtonsGap;

  // ---- Buttons row: Remove (left, ghost) + Done (right, dark) -------
  // Both buttons size to their text + a fixed horizontal padding, so
  // the row has Remove flush-left and Done flush-right with breathing
  // room in the middle (matches target). Done gets a tiny extra pad on
  // the right because the ⏎ glyph would otherwise crowd the edge.
  NSFont* buttonFont =
    [NSFont systemFontOfSize:13
                      weight:NSFontWeightSemibold];
  NSColor* removeFill =
    [NSColor.labelColor colorWithAlphaComponent:0.08];

  NSAttributedString* removeTitle = [[NSAttributedString alloc]
    initWithString:@"Remove"
        attributes:@{
          NSForegroundColorAttributeName : NSColor.labelColor,
          NSFontAttributeName : buttonFont,
        }];
  CGFloat removeWidth = ceil(removeTitle.size.width) +
                        (kButtonHorizontalPadding * 2);

  NSButton* removeButton =
    [NSButton buttonWithTitle:@"Remove"
                       target:self
                       action:@selector(removeClicked:)];
  removeButton.bordered = NO;
  removeButton.wantsLayer = YES;
  removeButton.layer.backgroundColor = removeFill.CGColor;
  removeButton.layer.cornerRadius = kButtonCornerRadius;
  removeButton.attributedTitle = removeTitle;
  removeButton.frame = NSMakeRect(kSidePadding, cursorY, removeWidth,
    kButtonHeight);
  removeButton.accessibilityIdentifier = @"radius.bookmark-popover.remove";
  removeButton.accessibilityLabel = @"Remove bookmark";
  [self.view addSubview:removeButton];

  // Done (right) — dark filled, with the ⏎ glyph trailing the text.
  // Painted manually for the same reason as the permission popover's
  // Allow button (see permission_popover_bridge.mm lines 274-289): we
  // want a custom dark fill, not the system accent-blue auto-styling
  // that kicks in if we set keyEquivalent = "\r" on the visible button.
  NSAttributedString* doneTitle = [[NSAttributedString alloc]
    initWithString:@"Done  ⏎"
        attributes:@{
          NSForegroundColorAttributeName : NSColor.textBackgroundColor,
          NSFontAttributeName : buttonFont,
        }];
  CGFloat doneWidth = ceil(doneTitle.size.width) +
                      (kButtonHorizontalPadding * 2) + kDoneTrailingExtra;

  NSButton* doneButton =
    [NSButton buttonWithTitle:@""
                       target:self
                       action:@selector(doneClicked:)];
  doneButton.bordered = NO;
  doneButton.wantsLayer = YES;
  doneButton.layer.backgroundColor = NSColor.labelColor.CGColor;
  doneButton.layer.cornerRadius = kButtonCornerRadius;
  doneButton.attributedTitle = doneTitle;
  doneButton.frame = NSMakeRect(kPopoverWidth - kSidePadding - doneWidth,
    cursorY, doneWidth, kButtonHeight);
  doneButton.accessibilityIdentifier = @"radius.bookmark-popover.done";
  doneButton.accessibilityLabel = @"Save bookmark";
  [self.view addSubview:doneButton];

  // Hidden Enter catcher so Enter triggers Done without the visible Done
  // button picking up macOS's auto-blue default-button styling.
  NSButton* hiddenEnterCatcher =
    [NSButton buttonWithTitle:@""
                       target:self
                       action:@selector(doneClicked:)];
  hiddenEnterCatcher.keyEquivalent = @"\r";
  hiddenEnterCatcher.frame = NSMakeRect(-200, -200, 1, 1);
  [self.view addSubview:hiddenEnterCatcher];

  // Esc -> cancel (no-op intent — renderer treats 'cancel' as no-op).
  NSButton* hiddenEscCatcher =
    [NSButton buttonWithTitle:@""
                       target:self
                       action:@selector(cancelClicked:)];
  hiddenEscCatcher.keyEquivalent = @"\e";
  hiddenEscCatcher.frame = NSMakeRect(-200, -200, 1, 1);
  [self.view addSubview:hiddenEscCatcher];

  cursorY += kButtonHeight + kBottomPadding;

  const CGFloat totalHeight = cursorY;
  self.view.frame = NSMakeRect(0, 0, kPopoverWidth, totalHeight);

  // The layout above is in DOM-style top-down coordinates. NSView is
  // bottom-up by default, so flip every subview's y-origin in one pass
  // (same trick as permission_popover_bridge.mm).
  for (NSView* subview in self.view.subviews) {
    NSRect frame = subview.frame;
    frame.origin.y = totalHeight - frame.origin.y - frame.size.height;
    subview.frame = frame;
  }
}

- (void)viewDidAppear {
  [super viewDidAppear];
  // First-responder + select-all on open so the user can immediately
  // type to replace the page title (matches screenshot 1's pre-selected
  // "Home / X" state).
  [self.view.window makeFirstResponder:self.nameField];
  [self.nameField selectText:nil];

  // Tint the popover's WINDOW chrome — the arrow notch + outer rounded
  // rect — so it reads as part of the F3F3F3 card. NSPopover's chrome
  // is drawn by a private `_NSPopoverWindowFrame` view that owns its
  // own `drawRect:`; setting `backgroundColor` via KVC overrides the
  // ivar that view consults when filling the chrome (works on macOS
  // 11+). Combined with the swizzle installed at +load time, this
  // covers BOTH the typical "fill from ivar" path AND the older
  // "fill from system color" path.
  TintBookmarkPopoverChromeIfNeeded(self.view.window);
}

// MARK: - Form caption helper

// Builds a non-editable bold-style left-column caption ("Name" /
// "Folder") backed by a vertically-centering cell. Caller positions
// the field; we just construct + style.
- (NSTextField*)makeFormCaption:(NSString*)text font:(NSFont*)font {
  NSTextField* label = [[NSTextField alloc] initWithFrame:NSZeroRect];
  // Replace the default cell BEFORE configuring so all subsequent
  // property sets (font / stringValue / etc.) go through our centered
  // cell. The captions stay flush with the field column (no horizontal
  // inset) so visually we get a clean two-column form.
  [label setCell:[[BSVerticallyCenteredTextFieldCell alloc] init]];
  label.editable = NO;
  label.bezeled = NO;
  label.drawsBackground = NO;
  label.selectable = NO;
  label.font = font;
  // Translucent label color so the bold caption reads as a muted gray
  // — matches the Dia target where Name/Folder are clearly secondary
  // labels rather than primary content.
  label.textColor = [NSColor.labelColor colorWithAlphaComponent:0.55];
  label.stringValue = text;
  label.alignment = NSTextAlignmentLeft;
  if ([label.cell isKindOfClass:[NSTextFieldCell class]]) {
    NSTextFieldCell* cell = (NSTextFieldCell*)label.cell;
    cell.usesSingleLineMode = YES;
    cell.lineBreakMode = NSLineBreakByClipping;
  }
  return label;
}

// MARK: - Folder picker rendering

- (void)refreshFolderPickerLabel {
  NSButton* button = self.folderPickerButton;
  if (!button) return;
  // Strip any previously-rendered subviews; we re-render label + chevron
  // every time the selection changes.
  for (NSView* subview in [button.subviews copy]) {
    [subview removeFromSuperview];
  }

  NSString* label = [self labelForFolderId:self.selectedFolderId];

  const CGFloat kInsetLeft = 10.0;
  const CGFloat kInsetRight = 8.0;
  const CGFloat kChevronWidth = 12.0;

  NSTextField* labelField = [[NSTextField alloc]
    initWithFrame:NSMakeRect(kInsetLeft, 0,
                    button.bounds.size.width - kInsetLeft -
                      kChevronWidth - kInsetRight,
                    button.bounds.size.height)];
  labelField.editable = NO;
  labelField.bezeled = NO;
  labelField.drawsBackground = NO;
  labelField.selectable = NO;
  labelField.font = [NSFont systemFontOfSize:13 weight:NSFontWeightRegular];
  labelField.textColor = NSColor.labelColor;
  labelField.stringValue = label;
  labelField.lineBreakMode = NSLineBreakByTruncatingTail;
  // Vertically center: NSTextField's intrinsic baseline differs from the
  // button's bounds; adjust via a centering inset.
  NSRect labelFrame = labelField.frame;
  labelFrame.origin.y = (button.bounds.size.height - 18.0) / 2.0;
  labelFrame.size.height = 18.0;
  labelField.frame = labelFrame;
  [button addSubview:labelField];

  NSImageView* chevronView = [[NSImageView alloc]
    initWithFrame:NSMakeRect(button.bounds.size.width - kChevronWidth -
                               kInsetRight,
                    (button.bounds.size.height - kChevronWidth) /
                      2.0,
                    kChevronWidth, kChevronWidth)];
  if (@available(macOS 11.0, *)) {
    NSImage* chevron =
      [NSImage imageWithSystemSymbolName:@"chevron.down"
                accessibilityDescription:nil];
    NSImageSymbolConfiguration* config = [NSImageSymbolConfiguration
      configurationWithPointSize:10
                          weight:NSFontWeightMedium];
    chevronView.image = [chevron imageWithSymbolConfiguration:config];
  }
  chevronView.contentTintColor =
    [NSColor.labelColor colorWithAlphaComponent:0.55];
  [button addSubview:chevronView];
}

- (NSString*)labelForFolderId:(NSString*)folderId {
  if (folderId.length == 0) return @"Bookmarks Bar";
  for (NSDictionary* folder in self.folders) {
    if ([folder[@"id"] isEqualToString:folderId]) {
      NSString* title = folder[@"title"];
      if ([title isKindOfClass:[NSString class]] && title.length > 0) {
        return title;
      }
    }
  }
  return @"Bookmarks Bar";
}

// MARK: - Folder picker actions

- (void)folderPickerClicked:(id)sender {
  NSMenu* menu = [[NSMenu alloc] initWithTitle:@""];
  menu.autoenablesItems = NO;

  // Each known folder gets a row. Currently-selected one carries a check.
  // We dedupe by id so callers can pass the permanent "2" Other Bookmarks
  // node alongside whatever already lives in the folders array without
  // worrying about double-rendering. SF Symbols ship the folder glyph
  // for each row to match the screenshots.
  NSMutableSet* seenIds = [NSMutableSet set];
  for (NSDictionary* folder in self.folders) {
    NSString* fid = folder[@"id"];
    NSString* title = folder[@"title"];
    if (![fid isKindOfClass:[NSString class]] || fid.length == 0) continue;
    if (![title isKindOfClass:[NSString class]]) title = @"Untitled";
    if ([seenIds containsObject:fid]) continue;
    [seenIds addObject:fid];

    NSMenuItem* item = [[NSMenuItem alloc]
      initWithTitle:title
             action:@selector(folderMenuItemClicked:)
      keyEquivalent:@""];
    item.target = self;
    objc_setAssociatedObject(item, kBookmarkMenuPayloadKey, fid, OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    if (@available(macOS 11.0, *)) {
      // Plain folder glyph for every row — matches the target dropdown
      // where Bookmarks Bar and Other Bookmarks share the same icon
      // and rely on the title to discriminate.
      item.image = [NSImage imageWithSystemSymbolName:@"folder"
                             accessibilityDescription:nil];
    }
    if ([fid isEqualToString:self.selectedFolderId] &&
        !self.isCreatingNewFolder) {
      item.state = NSControlStateValueOn;
    }
    [menu addItem:item];
  }

  [menu addItem:[NSMenuItem separatorItem]];

  NSMenuItem* newFolderItem = [[NSMenuItem alloc]
    initWithTitle:@"New Folder…"
           action:@selector(newFolderMenuItemClicked:)
    keyEquivalent:@""];
  newFolderItem.target = self;
  if (@available(macOS 11.0, *)) {
    newFolderItem.image =
      [NSImage imageWithSystemSymbolName:@"folder.badge.plus"
                accessibilityDescription:nil];
  }
  [menu addItem:newFolderItem];

  // Anchor the menu to the bottom-leading edge of the picker so it
  // unfolds downward, matching screenshot 2.
  NSButton* button = (NSButton*)sender;
  NSPoint origin = NSMakePoint(0, button.bounds.size.height);
  [menu popUpMenuPositioningItem:nil
                      atLocation:origin
                          inView:button];
}

- (void)folderMenuItemClicked:(NSMenuItem*)item {
  NSString* fid = objc_getAssociatedObject(item, kBookmarkMenuPayloadKey);
  if (![fid isKindOfClass:[NSString class]]) return;
  self.selectedFolderId = fid;
  self.isCreatingNewFolder = NO;
  [self exitNewFolderMode];
  [self refreshFolderPickerLabel];
}

- (void)newFolderMenuItemClicked:(NSMenuItem*)item {
  self.isCreatingNewFolder = YES;
  [self enterNewFolderMode];
}

- (void)enterNewFolderMode {
  self.folderPickerButton.hidden = YES;
  self.inlineFolderField.hidden = NO;
  self.inlineFolderCancelButton.hidden = NO;
  self.inlineFolderField.stringValue = @"";
  [self.view.window makeFirstResponder:self.inlineFolderField];
}

- (void)exitNewFolderMode {
  self.folderPickerButton.hidden = NO;
  self.inlineFolderField.hidden = YES;
  self.inlineFolderCancelButton.hidden = YES;
}

- (void)cancelNewFolderClicked:(id)sender {
  self.isCreatingNewFolder = NO;
  [self exitNewFolderMode];
  [self refreshFolderPickerLabel];
  [self.view.window makeFirstResponder:self.nameField];
}

// MARK: - Footer button actions

- (void)doneClicked:(id)sender {
  if (!self.onResolve) return;
  NSString* name = self.nameField.stringValue ?: @"";
  if (self.isCreatingNewFolder) {
    NSString* newFolderName =
      [self.inlineFolderField.stringValue
        stringByTrimmingCharactersInSet:[NSCharacterSet
                                          whitespaceAndNewlineCharacterSet]];
    if (newFolderName.length == 0) {
      // Empty new-folder name on Done falls back to the previous folder
      // selection — feels less hostile than blocking the click silently.
      self.isCreatingNewFolder = NO;
      [self exitNewFolderMode];
      self.onResolve(@"done", name, self.selectedFolderId, nil);
    } else {
      self.onResolve(@"done", name, nil, newFolderName);
    }
    return;
  }
  self.onResolve(@"done", name, self.selectedFolderId, nil);
}

- (void)removeClicked:(id)sender {
  if (!self.onResolve) return;
  self.onResolve(@"remove", @"", nil, nil);
}

- (void)cancelClicked:(id)sender {
  if (!self.onResolve) return;
  self.onResolve(@"cancel", @"", nil, nil);
}

// MARK: - NSTextFieldDelegate

- (void)controlTextDidEndEditing:(NSNotification*)notification {
  // No live commits — final values are read off the controls when the
  // popover resolves. The delegate hookup exists so future hooks (e.g.
  // disable Done while the new-folder name is empty) have a place to
  // live without restructuring the controller.
}

@end

// MARK: - Session bookkeeping

@interface BSBookmarkPopoverSession : NSObject <NSPopoverDelegate>
@property(nonatomic, strong) NSPopover* popover;
@property(nonatomic, strong) BSBookmarkPopoverViewController* controller;
@property(nonatomic, copy) NSString* promptId;
// Set to YES once a footer button click resolves the prompt. The
// popoverDidClose delegate uses this flag to decide whether to fire a
// synthetic 'dismiss' (popover closed without an explicit decision —
// e.g. user clicked outside or focus moved to another window).
@property(nonatomic, assign) BOOL resolved;
// Cached snapshot of the controller's current form values, captured on
// every form mutation. The popoverDidClose path needs these because the
// controller's view may already be torn down by the time we inspect it.
@property(nonatomic, copy) void (^captureSnapshot)(NSString** outName,
  NSString** outFolderId,
  NSString** outNewFolderName,
  BOOL* outIsCreatingNewFolder);
@end

@implementation BSBookmarkPopoverSession

- (void)popoverDidClose:(NSNotification*)notification {
  if (!self.resolved && self.controller.onResolve) {
    // Outside-click / focus-loss dismissal — Dia/Safari behavior is to
    // commit current edits as if Done were clicked, except in the
    // new-folder inline state where we cancel back (an unconfirmed new
    // folder name shouldn't materialize on dismiss).
    NSString* name = self.controller.nameField.stringValue ?: @"";
    if (self.controller.isCreatingNewFolder) {
      self.controller.onResolve(@"dismiss", name, self.controller.selectedFolderId,
        nil);
    } else {
      self.controller.onResolve(@"dismiss", name, self.controller.selectedFolderId,
        nil);
    }
  }
  // Drop the strong session reference so the popover deallocs.
  [BookmarkPopoverSessions() removeObjectForKey:self.promptId];
}

@end

NSMutableDictionary<NSString*, BSBookmarkPopoverSession*>* BookmarkPopoverSessions() {
  static NSMutableDictionary<NSString*, BSBookmarkPopoverSession*>* sessions;
  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{
    sessions = [[NSMutableDictionary alloc] init];
  });
  return sessions;
}

// MARK: - napi entry points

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

  // Hide any existing popover with the same id (defensive — JS bridge
  // should call hide() first, but races are possible).
  BSBookmarkPopoverSession* existing = BookmarkPopoverSessions()[promptId];
  if (existing) {
    [existing.popover close];
    [BookmarkPopoverSessions() removeObjectForKey:promptId];
  }

  NSRect anchorRect = AnchorRectFromPayload(payload);
  if (NSIsEmptyRect(anchorRect)) {
    NSRect bounds = sourceView.bounds;
    anchorRect = NSMakeRect(NSMidX(bounds) - 1, NSMidY(bounds) - 1, 2, 2);
  }

  NSString* title = payload[@"title"];
  NSString* name = payload[@"name"];
  NSString* currentFolderId = payload[@"currentFolderId"];
  NSArray* foldersRaw = payload[@"folders"];
  NSMutableArray<NSDictionary*>* folders = [NSMutableArray array];
  if ([foldersRaw isKindOfClass:[NSArray class]]) {
    for (id entry in foldersRaw) {
      if ([entry isKindOfClass:[NSDictionary class]]) {
        [folders addObject:(NSDictionary*)entry];
      }
    }
  }

  BSBookmarkPopoverViewController* controller =
    [[BSBookmarkPopoverViewController alloc] init];
  controller.titleText = [title isKindOfClass:[NSString class]] ? title : @"";
  controller.initialName = [name isKindOfClass:[NSString class]] ? name : @"";
  controller.folders = folders;
  controller.initialFolderId = [currentFolderId isKindOfClass:[NSString class]]
                                 ? currentFolderId
                                 : @"";

  NSPopover* popover = [[NSPopover alloc] init];
  popover.contentViewController = controller;
  popover.behavior = NSPopoverBehaviorTransient;
  popover.animates = YES;
  // Force light Aqua so the popover chrome (arrow + outer shadow)
  // matches the white card body even when the host system is in dark
  // mode. The card body itself is painted opaque white in -loadView.
  if (@available(macOS 10.14, *)) {
    popover.appearance =
      [NSAppearance appearanceNamed:NSAppearanceNameAqua];
  }

  BSBookmarkPopoverSession* session =
    [[BSBookmarkPopoverSession alloc] init];
  session.promptId = promptId;
  session.popover = popover;
  session.controller = controller;
  popover.delegate = session;
  BookmarkPopoverSessions()[promptId] = session;

  __weak BSBookmarkPopoverSession* weakSession = session;
  controller.onResolve = ^(NSString* action, NSString* nameOut,
    NSString* folderIdOut, NSString* newFolderNameOut) {
    BSBookmarkPopoverSession* strongSession = weakSession;
    if (!strongSession) return;
    if (strongSession.resolved) return;
    strongSession.resolved = YES;

    auto* payloadOut = new ResultPayload{};
    NSString* json = SerializeIntent(action, nameOut, folderIdOut,
      newFolderNameOut);
    payloadOut->json = std::string([json UTF8String]);
    napi_acquire_threadsafe_function(tsfn);
    napi_call_threadsafe_function(tsfn, payloadOut, napi_tsfn_blocking);
    napi_release_threadsafe_function(tsfn, napi_tsfn_release);

    [strongSession.popover close];
  };

  // See permission_popover_bridge.mm for the y-flip rationale.
  NSRect cocoaAnchor = anchorRect;
  if (!sourceView.isFlipped) {
    cocoaAnchor.origin.y = sourceView.bounds.size.height -
                           anchorRect.origin.y - anchorRect.size.height;
  }

  [popover showRelativeToRect:cocoaAnchor
                       ofView:sourceView
                preferredEdge:NSRectEdgeMinY];
  return true;
}

bool HidePopoverImpl(NSString* promptId) {
  BSBookmarkPopoverSession* session = BookmarkPopoverSessions()[promptId];
  if (!session) return false;
  session.resolved = YES; // Suppress synthetic 'dismiss' from delegate.
  [session.popover close];
  [BookmarkPopoverSessions() removeObjectForKey:promptId];
  return true;
}

bool ShowBookmarkOverflowImpl(NSString* promptId,
  NSView* sourceView,
  NSDictionary* payload,
  napi_threadsafe_function tsfn) {
  if (!promptId || !sourceView || !payload) return false;
  NSWindow* parentWindow = sourceView.window;
  if (!parentWindow) return false;
  NSView* containerView = BookmarkOverflowOverlayContainerForSourceView(sourceView);
  if (!containerView) return false;

  for (BSBookmarkOverflowSession* existing in
    [BookmarkOverflowSessions().allValues copy]) {
    [existing dismiss];
  }

  NSRect overlayRect =
    BookmarkOverflowOverlayRectInContainer(sourceView, containerView);
  if (NSIsEmptyRect(overlayRect)) return false;

  BSBookmarkOverflowSession* session =
    [[BSBookmarkOverflowSession alloc] init];
  session.promptId = promptId;
  session.parentWindow = parentWindow;
  session.sourceView = sourceView;
  session.containerView = containerView;

  BSBookmarkOverflowRootView* root =
    [[BSBookmarkOverflowRootView alloc] initWithFrame:overlayRect];
  root.session = session;
  root.wantsLayer = YES;
  root.layer.backgroundColor = NSColor.clearColor.CGColor;
  root.layer.opaque = NO;
  root.layer.zPosition = 1000000.0;

  BSBookmarkOverflowMenuView* menu =
    BuildBookmarkOverflowMenu(session, payload, root.bounds);
  if (!menu) return false;

  root.menuView = menu;
  session.rootView = root;
  session.menuView = menu;
  session.tsfn = tsfn;
  [root addSubview:menu];
  BookmarkOverflowSessions()[promptId] = session;

  InstallBookmarkOverflowKeyMonitor(session);
  InstallBookmarkOverflowParentObservers(session);
  [containerView addSubview:root positioned:NSWindowAbove relativeTo:nil];
  dispatch_async(dispatch_get_main_queue(), ^{
    if (!session.resolved && session.rootView && session.containerView) {
      [session.containerView addSubview:session.rootView
                             positioned:NSWindowAbove
                             relativeTo:nil];
    }
  });
  return true;
}

bool HideBookmarkOverflowImpl(NSString* promptId) {
  BSBookmarkOverflowSession* session = BookmarkOverflowSessions()[promptId];
  if (!session) return false;
  [session dismiss];
  return true;
}

napi_value ShowBookmarkPopover(napi_env env, napi_callback_info info) {
  size_t argc = 4;
  napi_value args[4];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 4) return CreateBoolean(env, false);

  NSString* promptId = GetStringArgument(env, args[0]);
  NSView* sourceView = SourceViewFromHandleBuffer(env, args[1]);
  NSString* payloadJson = GetStringArgument(env, args[2]);
  NSDictionary* payload = ParseJsonPayload(payloadJson);

  napi_value resourceName;
  napi_create_string_utf8(env, "BookmarkPopoverResult", NAPI_AUTO_LENGTH,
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

napi_value HideBookmarkPopover(napi_env env, napi_callback_info info) {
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

napi_value ShowBookmarkOverflowMenu(napi_env env, napi_callback_info info) {
  size_t argc = 4;
  napi_value args[4];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 4) return CreateBoolean(env, false);

  NSString* promptId = GetStringArgument(env, args[0]);
  NSView* sourceView = SourceViewFromHandleBuffer(env, args[1]);
  NSString* payloadJson = GetStringArgument(env, args[2]);
  NSDictionary* payload = ParseJsonPayload(payloadJson);

  napi_value resourceName;
  napi_create_string_utf8(env, "BookmarkOverflowMenuResult", NAPI_AUTO_LENGTH,
    &resourceName);
  napi_threadsafe_function tsfn = nullptr;
  if (napi_create_threadsafe_function(env, args[3], nullptr, resourceName, 0, 1,
        nullptr, nullptr, nullptr,
        &OverflowTsfnInvokeJsCallback,
        &tsfn) != napi_ok) {
    return CreateBoolean(env, false);
  }
  napi_unref_threadsafe_function(env, tsfn);

  __block bool result = false;
  if ([NSThread isMainThread]) {
    @autoreleasepool {
      result = ShowBookmarkOverflowImpl(promptId, sourceView, payload, tsfn);
    }
  } else {
    dispatch_sync(dispatch_get_main_queue(), ^{
      @autoreleasepool {
        result = ShowBookmarkOverflowImpl(promptId, sourceView, payload, tsfn);
      }
    });
  }
  if (!result) {
    napi_release_threadsafe_function(tsfn, napi_tsfn_release);
  }
  return CreateBoolean(env, result);
}

napi_value HideBookmarkOverflowMenu(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 1) return CreateBoolean(env, false);

  NSString* promptId = GetStringArgument(env, args[0]);
  __block bool result = false;
  if ([NSThread isMainThread]) {
    @autoreleasepool {
      result = HideBookmarkOverflowImpl(promptId);
    }
  } else {
    dispatch_sync(dispatch_get_main_queue(), ^{
      @autoreleasepool {
        result = HideBookmarkOverflowImpl(promptId);
      }
    });
  }
  return CreateBoolean(env, result);
}

napi_value Init(napi_env env, napi_value exports) {
  napi_property_descriptor properties[] = {
    {"showBookmarkPopover", nullptr, ShowBookmarkPopover, nullptr, nullptr,
      nullptr, napi_default, nullptr},
    {"hideBookmarkPopover", nullptr, HideBookmarkPopover, nullptr, nullptr,
      nullptr, napi_default, nullptr},
    {"showBookmarkOverflowMenu", nullptr, ShowBookmarkOverflowMenu, nullptr,
      nullptr, nullptr, napi_default, nullptr},
    {"hideBookmarkOverflowMenu", nullptr, HideBookmarkOverflowMenu, nullptr,
      nullptr, nullptr, napi_default, nullptr},
  };
  napi_define_properties(env, exports,
    sizeof(properties) / sizeof(properties[0]),
    properties);
  return exports;
}

} // namespace

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
