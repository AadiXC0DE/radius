// Browser-shell native module: macOS permission popover.
//
// Exposes an NSPopover-based prompt that mirrors Safari's permission UX:
// a small popover with an icon, "Allow {host} to access your <kind>?",
// and "Not Now" / "Allow" buttons. The popover anchors to a rect inside
// the host BrowserWindow (typically a small indicator icon in the
// address bar) supplied by the renderer.
//
// JavaScript surface (consumed by
// browser-shell/src/main/lib/native-permission-popover-bridge.ts):
//
//   showPermissionPopover(promptId, sourceWindowHandle, payloadJson, onResolve)
//     promptId            string  unique per-prompt id (used by hide())
//     sourceWindowHandle  Buffer  raw NSView* from BrowserWindow.getNativeWindowHandle()
//     payloadJson         string  { host: string,
//                                   kind: 'geolocation' | 'notifications' | ...,
//                                   anchorRect: { x, y, width, height }   // local to source view
//                                 }
//     onResolve           fn      (decision: 'allow' | 'not-now' | 'dismiss') => void
//                                 'dismiss' fires when the popover closes without a button click.
//   hidePermissionPopover(promptId) -> bool
//                         Programmatic dismissal (e.g. on tab navigation cancel).

#import <AppKit/AppKit.h>

#include <node_api.h>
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
  // The buffer holds raw NSView* bits from BrowserWindow.getNativeWindowHandle().
  // CRITICAL: read into an __unsafe_unretained slot so ARC does NOT treat the
  // memcpy'd value as a +1 strong reference. If we read into a __strong NSView*
  // and `return view`, ARC's strong-return convention would balance one retain
  // on return with one release on scope exit, but the eventual release at the
  // call site has nothing to balance against — every call would silently
  // over-release the underlying view (typically Chromium's BridgedContentView).
  // After a handful of permission prompts that drives the refcount to zero
  // while the view is still the NSWindow's contentView, AppKit aborts with:
  //   "BridgedContentView … has reached dealloc but still has a super view".
  // Returning via __bridge from a void* keeps the lifetime accounting honest.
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

NSString* TitleForPermissionKind(NSString* host, NSString* kind) {
  // Mirror Safari's copy. `kind` is the `cv.permissions` kebab-case
  // discriminator from CONTENTVIEW-EMBEDDER-PROMPTS.md §2 (without the
  // `permission-` prefix).
  NSString* hostLabel =
      host.length > 0 ? host : NSLocalizedString(@"This site", nil);
  if ([kind isEqualToString:@"geolocation"]) {
    return [NSString stringWithFormat:@"Allow %@ to access your location?",
                                      hostLabel];
  }
  if ([kind isEqualToString:@"notifications"]) {
    return [NSString
        stringWithFormat:@"Allow %@ to send notifications?", hostLabel];
  }
  if ([kind isEqualToString:@"camera"]) {
    return [NSString stringWithFormat:@"Allow %@ to use your camera?",
                                      hostLabel];
  }
  if ([kind isEqualToString:@"microphone"]) {
    return [NSString stringWithFormat:@"Allow %@ to use your microphone?",
                                      hostLabel];
  }
  if ([kind isEqualToString:@"display-capture"]) {
    return [NSString stringWithFormat:@"Allow %@ to share your screen?",
                                      hostLabel];
  }
  if ([kind isEqualToString:@"clipboard-read"]) {
    return [NSString stringWithFormat:@"Allow %@ to read your clipboard?",
                                      hostLabel];
  }
  if ([kind isEqualToString:@"local-fonts"]) {
    return [NSString stringWithFormat:@"Allow %@ to use your local fonts?",
                                      hostLabel];
  }
  if ([kind isEqualToString:@"window-management"]) {
    return [NSString
        stringWithFormat:@"Allow %@ to see information about your screens?",
                         hostLabel];
  }
  if ([kind isEqualToString:@"persistent-storage"]) {
    return [NSString
        stringWithFormat:@"Allow %@ to store data on this device?",
                         hostLabel];
  }
  if ([kind isEqualToString:@"storage-access"]) {
    return [NSString
        stringWithFormat:@"Allow %@ to access its cookies and site data?",
                         hostLabel];
  }
  if ([kind isEqualToString:@"automatic-fullscreen"]) {
    return [NSString
        stringWithFormat:@"Allow %@ to enter full screen automatically?",
                         hostLabel];
  }
  if ([kind isEqualToString:@"keyboard-lock"]) {
    return [NSString
        stringWithFormat:@"Allow %@ to lock your keyboard?", hostLabel];
  }
  if ([kind isEqualToString:@"protocol-handler"]) {
    return [NSString
        stringWithFormat:@"Allow %@ to open supported links?", hostLabel];
  }
  if ([kind isEqualToString:@"midi-sysex"]) {
    return [NSString
        stringWithFormat:@"Allow %@ to access MIDI devices?", hostLabel];
  }
  if ([kind isEqualToString:@"idle-detection"]) {
    return [NSString
        stringWithFormat:@"Allow %@ to know when you are active or idle?",
                         hostLabel];
  }
  if ([kind isEqualToString:@"wake-lock-screen"]) {
    return [NSString
        stringWithFormat:@"Allow %@ to keep your screen awake?", hostLabel];
  }
  if ([kind isEqualToString:@"sensors"]) {
    return [NSString
        stringWithFormat:@"Allow %@ to access motion and light sensors?",
                         hostLabel];
  }
  if ([kind isEqualToString:@"background-sync"]) {
    return [NSString
        stringWithFormat:@"Allow %@ to finish syncing in the background?",
                         hostLabel];
  }
  if ([kind isEqualToString:@"background-fetch"]) {
    return [NSString
        stringWithFormat:@"Allow %@ to finish downloads in the background?",
                         hostLabel];
  }
  return [NSString stringWithFormat:@"Allow %@?", hostLabel];
}

NSString* SymbolForPermissionKind(NSString* kind) {
  if ([kind isEqualToString:@"geolocation"]) return @"location.fill";
  if ([kind isEqualToString:@"notifications"]) return @"bell.fill";
  if ([kind isEqualToString:@"camera"]) return @"camera.fill";
  if ([kind isEqualToString:@"microphone"]) return @"mic.fill";
  if ([kind isEqualToString:@"display-capture"]) return @"rectangle.on.rectangle";
  if ([kind isEqualToString:@"clipboard-read"]) return @"doc.on.clipboard";
  if ([kind isEqualToString:@"local-fonts"]) return @"textformat";
  if ([kind isEqualToString:@"window-management"]) return @"macwindow.on.rectangle";
  if ([kind isEqualToString:@"persistent-storage"]) return @"internaldrive.fill";
  if ([kind isEqualToString:@"storage-access"]) return @"lock.shield.fill";
  if ([kind isEqualToString:@"automatic-fullscreen"]) return @"arrow.up.left.and.arrow.down.right";
  if ([kind isEqualToString:@"keyboard-lock"]) return @"keyboard.fill";
  if ([kind isEqualToString:@"protocol-handler"]) return @"link";
  if ([kind isEqualToString:@"midi-sysex"]) return @"music.note";
  if ([kind isEqualToString:@"idle-detection"]) return @"moon.zzz.fill";
  if ([kind isEqualToString:@"wake-lock-screen"]) return @"sun.max.fill";
  if ([kind isEqualToString:@"sensors"]) return @"dot.radiowaves.left.and.right";
  if ([kind isEqualToString:@"background-sync"]) return @"arrow.triangle.2.circlepath";
  if ([kind isEqualToString:@"background-fetch"]) return @"tray.and.arrow.down.fill";
  return @"questionmark.circle.fill";
}

CGFloat SymbolSizeForPermissionKind(NSString* kind) {
  return 20.0;
}

}  // namespace

// Forward declaration so the controller's delegate-callback block (defined
// inside the @implementation below) can clear its session entry on close.
@class BSPermissionPopoverSession;
NSMutableDictionary<NSString*, BSPermissionPopoverSession*>* PopoverSessions();

// MARK: - Popover content view

@interface BSPermissionPopoverViewController : NSViewController
@property(nonatomic, copy) NSString* host;
@property(nonatomic, copy) NSString* kind;
@property(nonatomic, copy) void (^onDecision)(NSString* decision);
@end

@implementation BSPermissionPopoverViewController

- (void)loadView {
  // Container sized to fit the icon, multi-line label, and the button row.
  // Width is fixed at ~280pt to mirror the Safari permission popover; the
  // height is computed in viewDidLoad after the label measures itself.
  NSView* container = [[NSView alloc] initWithFrame:NSMakeRect(0, 0, 280, 110)];
  self.view = container;
}

- (void)viewDidLoad {
  [super viewDidLoad];

  // Layout constants tuned to match Safari's permission popover:
  // narrower card with tight padding, an icon-in-circle that sits inline
  // with the first line of text, and two equal-width pill buttons that
  // fill the bottom row. Vertical rhythm is intentionally tight — Safari's
  // card is compact; previous iterations had ~14pt of whitespace around
  // every region that visually dominated the actual content.
  // `kSidePadding` defines the popover's content gutter and is shared by
  // BOTH the top row (icon + label) AND the button row, so the left and
  // right edges of every element align in coherent vertical lines —
  // icon's left edge sits directly over the Not Now button's left edge,
  // label's right edge sits directly over the Allow button's right edge.
  // `kPadding` is vertical-only (top inset of the icon/label block).
  const CGFloat kSidePadding = 14.0;
  const CGFloat kPadding = 10.0;
  const CGFloat kBottomPadding = 10.0;
  const CGFloat kIconCircleSize = 32.0;
  const CGFloat kIconLabelGap = 10.0;
  const CGFloat kLabelButtonGap = 12.0;
  const CGFloat kButtonHeight = 36.0;
  const CGFloat kButtonGap = 8.0;
  const CGFloat kPopoverWidth = 250.0;

  // ---- Icon-in-circle (top-leading) -----------------------------------
  // The circle is a CALayer-backed NSView with a translucent grey fill;
  // the icon sits centered inside. Mirrors Safari's "tinted circular
  // chip" container for the permission glyph — without this the bare
  // icon reads as floating chrome rather than a focal element.
  NSView* iconCircle =
      [[NSView alloc] initWithFrame:NSMakeRect(kSidePadding, kPadding,
                                                kIconCircleSize,
                                                kIconCircleSize)];
  iconCircle.wantsLayer = YES;
  iconCircle.layer.cornerRadius = kIconCircleSize / 2.0;
  iconCircle.layer.backgroundColor =
      [[NSColor.labelColor colorWithAlphaComponent:0.10] CGColor];
  iconCircle.layer.masksToBounds = YES;

  const CGFloat iconSymbolSize = SymbolSizeForPermissionKind(self.kind);
  NSImageView* iconView = [[NSImageView alloc]
      initWithFrame:NSMakeRect((kIconCircleSize - iconSymbolSize) / 2.0,
                                (kIconCircleSize - iconSymbolSize) / 2.0,
                                iconSymbolSize, iconSymbolSize)];
  iconView.imageScaling = NSImageScaleProportionallyUpOrDown;
  if (@available(macOS 11.0, *)) {
    NSImage* image = [NSImage
        imageWithSystemSymbolName:SymbolForPermissionKind(self.kind)
         accessibilityDescription:nil];
    NSImageSymbolConfiguration* config =
        [NSImageSymbolConfiguration
            configurationWithPointSize:(iconSymbolSize - 2.0)
                                weight:NSFontWeightSemibold];
    iconView.image = [image imageWithSymbolConfiguration:config];
  }
  iconView.contentTintColor = NSColor.labelColor;
  [iconCircle addSubview:iconView];
  [self.view addSubview:iconCircle];

  // ---- Multi-line label (top-trailing) --------------------------------
  // The label wraps inside `labelWidth` (computed below) and the height
  // is measured explicitly with `boundingRectWithSize:` because
  // `[label sizeToFit]` doesn't reliably honor `preferredMaxLayoutWidth`
  // — it tends to grow to a single-line natural width that clips past
  // the popover edge.
  const CGFloat labelWidth =
      kPopoverWidth - (kSidePadding * 2) - kIconCircleSize - kIconLabelGap;
  NSFont* labelFont = [NSFont systemFontOfSize:14 weight:NSFontWeightRegular];
  NSString* labelText = TitleForPermissionKind(self.host, self.kind);
  NSRect labelTextBounds = [labelText
      boundingRectWithSize:NSMakeSize(labelWidth, CGFLOAT_MAX)
                   options:NSStringDrawingUsesLineFragmentOrigin |
                           NSStringDrawingUsesFontLeading
                attributes:@{NSFontAttributeName : labelFont}];
  const CGFloat labelHeight = ceil(labelTextBounds.size.height);

  NSTextField* label = [[NSTextField alloc]
      initWithFrame:NSMakeRect(kSidePadding + kIconCircleSize + kIconLabelGap,
                               kPadding, labelWidth, labelHeight)];
  label.editable = NO;
  label.bezeled = NO;
  label.drawsBackground = NO;
  label.selectable = NO;
  label.font = labelFont;
  label.textColor = NSColor.labelColor;
  label.stringValue = labelText;
  label.lineBreakMode = NSLineBreakByWordWrapping;
  label.maximumNumberOfLines = 0;
  label.preferredMaxLayoutWidth = labelWidth;
  [self.view addSubview:label];

  // Center the icon circle vertically against the label's first line so
  // the chip doesn't float in the middle of multi-line wrapped text.
  // Single-line labels still get a centered circle.
  const CGFloat firstLineHeight = ceil(labelFont.ascender - labelFont.descender);
  NSRect circleFrame = iconCircle.frame;
  circleFrame.origin.y = kPadding + (firstLineHeight - kIconCircleSize) / 2.0;
  if (circleFrame.origin.y < kPadding) circleFrame.origin.y = kPadding;
  iconCircle.frame = circleFrame;

  const CGFloat contentBlockBottom =
      kPadding + MAX(kIconCircleSize, labelHeight);

  // ---- Buttons row (bottom, equal-width pair) -------------------------
  // Safari uses two equal-width buttons that fill the row with a small
  // inter-button gap. `NSControlSizeLarge` gives the taller pill style
  // shown in the reference screenshot. "Allow" is the default key
  // equivalent ("\r") so Enter accepts and macOS auto-styles it as the
  // primary blue button; "Not Now" is bound to Esc.
  const CGFloat kButtonRowWidth = kPopoverWidth - (kSidePadding * 2);
  const CGFloat kButtonWidth = (kButtonRowWidth - kButtonGap) / 2.0;
  const CGFloat kButtonY = contentBlockBottom + kLabelButtonGap;

  // Both buttons are custom-painted (bordered = NO + layer-drawn fill /
  // border / corner radius) so they're guaranteed visually identical
  // dimensions — the system pill bezels (`NSBezelStyleFlexiblePush`,
  // `NSBezelStyleRounded`) draw shadow + outer chrome that extends
  // slightly past the button frame and would make a system-bezel
  // sibling look bigger than the custom-painted one. Painting both via
  // CALayer gives us pixel-exact parity.
  //
  // CRITICAL: do NOT set `keyEquivalent = "\r"` on the visible Allow
  // button — that triggers macOS's "default action" auto-styling which
  // paints the button with the system accent color (the bold blue look
  // Safari deliberately avoids for this prompt). Instead, we install a
  // hidden off-screen duplicate that owns the Enter key equivalent and
  // forwards to `-allowClicked:`. Esc on Not Now is fine — it doesn't
  // trigger any auto-styling.
  const CGFloat kButtonCornerRadius = 6.0;
  const CGFloat kButtonBorderWidth = 0.5;
  NSFont* buttonFont =
      [NSFont systemFontOfSize:14 weight:NSFontWeightSemibold];
  NSColor* notNowFill =
      [NSColor.labelColor colorWithAlphaComponent:0.10];
  NSColor* allowFill = NSColor.whiteColor;
  NSColor* allowBorder =
      [NSColor.blackColor colorWithAlphaComponent:0.32];

  NSButton* notNowButton =
      [NSButton buttonWithTitle:@"Not Now"
                         target:self
                         action:@selector(notNowClicked:)];
  notNowButton.bordered = NO;
  notNowButton.wantsLayer = YES;
  notNowButton.layer.backgroundColor = notNowFill.CGColor;
  notNowButton.layer.cornerRadius = kButtonCornerRadius;
  notNowButton.keyEquivalent = @"\e";  // Esc
  notNowButton.attributedTitle = [[NSAttributedString alloc]
      initWithString:@"Not Now"
          attributes:@{
            NSForegroundColorAttributeName : NSColor.labelColor,
            NSFontAttributeName : buttonFont,
          }];
  notNowButton.frame =
      NSMakeRect(kSidePadding, kButtonY, kButtonWidth, kButtonHeight);
  [self.view addSubview:notNowButton];

  NSButton* allowButton =
      [NSButton buttonWithTitle:@"Allow"
                         target:self
                         action:@selector(allowClicked:)];
  // No keyEquivalent — Enter is handled by the hidden button below.
  allowButton.bordered = NO;
  allowButton.wantsLayer = YES;
  allowButton.layer.backgroundColor = allowFill.CGColor;
  allowButton.layer.cornerRadius = kButtonCornerRadius;
  allowButton.layer.borderWidth = kButtonBorderWidth;
  allowButton.layer.borderColor = allowBorder.CGColor;
  allowButton.attributedTitle = [[NSAttributedString alloc]
      initWithString:@"Allow"
          attributes:@{
            NSForegroundColorAttributeName : NSColor.blackColor,
            NSFontAttributeName : buttonFont,
          }];
  allowButton.frame =
      NSMakeRect(kSidePadding + kButtonWidth + kButtonGap, kButtonY,
                 kButtonWidth, kButtonHeight);
  [self.view addSubview:allowButton];
  notNowButton.nextKeyView = allowButton;
  allowButton.nextKeyView = notNowButton;

  // Off-screen duplicate that catches Enter and fires `-allowClicked:`.
  // Its `keyEquivalent = "\r"` triggers default-button auto-accent
  // styling that we want to keep AWAY from the visible Allow button —
  // it never paints because it's off-screen.
  NSButton* hiddenEnterCatcher =
      [NSButton buttonWithTitle:@""
                         target:self
                         action:@selector(allowClicked:)];
  hiddenEnterCatcher.keyEquivalent = @"\r";
  hiddenEnterCatcher.frame = NSMakeRect(-200, -200, 1, 1);
  [self.view addSubview:hiddenEnterCatcher];

  // Resize the container to fit content + bottom padding.
  const CGFloat totalHeight = kButtonY + kButtonHeight + kBottomPadding;
  self.view.frame = NSMakeRect(0, 0, kPopoverWidth, totalHeight);

  // Layout above is in DOM-style top-down coordinates. NSView is
  // bottom-up by default, so flip every subview's y-origin in one pass
  // (cheaper than overriding `isFlipped` and reasoning about it for
  // every NSButton/NSImageView child).
  for (NSView* subview in self.view.subviews) {
    NSRect frame = subview.frame;
    frame.origin.y = totalHeight - frame.origin.y - frame.size.height;
    subview.frame = frame;
  }
}

- (void)allowClicked:(id)sender {
  NSLog(@"[permission-site-trace][radius.native.permission-popover] allow clicked kind=%@ host=%@",
        self.kind, self.host);
  if (self.onDecision) self.onDecision(@"allow");
}

- (void)notNowClicked:(id)sender {
  NSLog(@"[permission-site-trace][radius.native.permission-popover] not-now clicked kind=%@ host=%@",
        self.kind, self.host);
  if (self.onDecision) self.onDecision(@"not-now");
}

@end

// MARK: - Session bookkeeping

@interface BSPermissionPopoverSession : NSObject <NSPopoverDelegate>
@property(nonatomic, strong) NSPopover* popover;
@property(nonatomic, strong) BSPermissionPopoverViewController* controller;
@property(nonatomic, copy) NSString* promptId;
// Set to YES once a button click resolves the prompt. The popoverDidClose
// delegate uses this flag to decide whether to fire a synthetic 'dismiss'
// (popover closed without an explicit decision — e.g. user clicked outside).
@property(nonatomic, assign) BOOL resolved;
@end

@implementation BSPermissionPopoverSession

- (void)popoverDidClose:(NSNotification*)notification {
  if (!self.resolved && self.controller.onDecision) {
    NSLog(@"[permission-site-trace][radius.native.permission-popover] popover dismissed promptId=%@ kind=%@",
          self.promptId, self.controller.kind);
    self.controller.onDecision(@"dismiss");
  }
  // Drop the strong session reference so the popover deallocs.
  [PopoverSessions() removeObjectForKey:self.promptId];
}

@end

NSMutableDictionary<NSString*, BSPermissionPopoverSession*>* PopoverSessions() {
  static NSMutableDictionary<NSString*, BSPermissionPopoverSession*>* sessions;
  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{
    sessions = [[NSMutableDictionary alloc] init];
  });
  return sessions;
}

// MARK: - napi entry points

namespace {

struct DecisionPayload {
  std::string decision;
};

void TsfnInvokeJsCallback(napi_env env, napi_value js_callback, void* /*ctx*/,
                          void* data) {
  std::unique_ptr<DecisionPayload> payload(
      static_cast<DecisionPayload*>(data));
  if (!env || !js_callback) return;
  napi_value undefined;
  napi_get_undefined(env, &undefined);
  napi_value arg;
  if (napi_create_string_utf8(env, payload->decision.c_str(),
                              payload->decision.size(), &arg) != napi_ok) {
    return;
  }
  napi_call_function(env, undefined, js_callback, 1, &arg, nullptr);
}

bool ShowPopoverImpl(NSString* promptId, NSView* sourceView,
                     NSDictionary* payload,
                     napi_threadsafe_function tsfn) {
  if (!promptId || !sourceView || !payload) {
    NSLog(@"[permission-site-trace][radius.native.permission-popover] show failed missing input promptId=%@ hasSource=%d hasPayload=%d",
          promptId, sourceView != nil, payload != nil);
    return false;
  }
  NSWindow* window = sourceView.window;
  if (!window) {
    NSLog(@"[permission-site-trace][radius.native.permission-popover] show failed missing window promptId=%@",
          promptId);
    return false;
  }

  // Hide any existing popover with the same id (defensive — JS bridge
  // should call hide() first, but races are possible).
  BSPermissionPopoverSession* existing = PopoverSessions()[promptId];
  if (existing) {
    NSLog(@"[permission-site-trace][radius.native.permission-popover] replacing existing popover promptId=%@",
          promptId);
    [existing.popover close];
    [PopoverSessions() removeObjectForKey:promptId];
  }

  NSString* host = payload[@"host"];
  NSString* kind = payload[@"kind"];
  NSRect anchorRect = AnchorRectFromPayload(payload);
  NSLog(@"[permission-site-trace][radius.native.permission-popover] show promptId=%@ kind=%@ host=%@ anchor=%@ sourceBounds=%@",
        promptId, kind, host, NSStringFromRect(anchorRect),
        NSStringFromRect(sourceView.bounds));
  if (NSIsEmptyRect(anchorRect)) {
    // Fall back to centering on the source view if no anchor was supplied;
    // pages without a discoverable indicator still get a usable prompt.
    NSRect bounds = sourceView.bounds;
    anchorRect = NSMakeRect(NSMidX(bounds) - 1, NSMidY(bounds) - 1, 2, 2);
  }

  BSPermissionPopoverViewController* controller =
      [[BSPermissionPopoverViewController alloc] init];
  controller.host = host ?: @"";
  controller.kind = kind ?: @"";

  NSPopover* popover = [[NSPopover alloc] init];
  popover.contentViewController = controller;
  popover.behavior = NSPopoverBehaviorTransient;
  popover.animates = YES;

  BSPermissionPopoverSession* session =
      [[BSPermissionPopoverSession alloc] init];
  session.promptId = promptId;
  session.popover = popover;
  session.controller = controller;
  popover.delegate = session;
  PopoverSessions()[promptId] = session;

  __weak BSPermissionPopoverSession* weakSession = session;
  controller.onDecision = ^(NSString* decision) {
    BSPermissionPopoverSession* strongSession = weakSession;
    if (!strongSession) return;
    if (strongSession.resolved) return;
    strongSession.resolved = YES;
    NSLog(@"[permission-site-trace][radius.native.permission-popover] resolving promptId=%@ kind=%@ decision=%@",
          strongSession.promptId, strongSession.controller.kind, decision);

    auto* payloadOut = new DecisionPayload{};
    payloadOut->decision = std::string([decision UTF8String]);
    napi_acquire_threadsafe_function(tsfn);
    napi_call_threadsafe_function(tsfn, payloadOut, napi_tsfn_blocking);
    napi_release_threadsafe_function(tsfn, napi_tsfn_release);

    [strongSession.popover close];
  };

  // Convert the renderer-supplied anchorRect (already in the source view's
  // local coordinate space, with origin at top-left to match DOM coords)
  // into the source view's natural Cocoa coords (origin bottom-left when
  // the view isn't flipped). For a flipped view the conversion is a no-op.
  NSRect cocoaAnchor = anchorRect;
  if (!sourceView.isFlipped) {
    cocoaAnchor.origin.y =
        sourceView.bounds.size.height - anchorRect.origin.y -
        anchorRect.size.height;
  }

  // Anchor at the bottom edge of the icon so the popover opens DOWNWARD
  // (arrow points up at the icon). In Cocoa's non-flipped coords MinY is
  // the visual bottom of the rect; the y-flip above already converted the
  // renderer-supplied (DOM-coords, top-left origin) anchor into Cocoa
  // space, so MinY corresponds to the visual bottom of the icon.
  [popover showRelativeToRect:cocoaAnchor
                       ofView:sourceView
                preferredEdge:NSRectEdgeMinY];
  NSLog(@"[permission-site-trace][radius.native.permission-popover] shown promptId=%@ kind=%@ cocoaAnchor=%@",
        promptId, kind, NSStringFromRect(cocoaAnchor));
  return true;
}

bool HidePopoverImpl(NSString* promptId) {
  BSPermissionPopoverSession* session = PopoverSessions()[promptId];
  if (!session) {
    NSLog(@"[permission-site-trace][radius.native.permission-popover] hide missed promptId=%@",
          promptId);
    return false;
  }
  NSLog(@"[permission-site-trace][radius.native.permission-popover] hide promptId=%@ kind=%@",
        promptId, session.controller.kind);
  session.resolved = YES;  // Suppress synthetic 'dismiss' from delegate.
  [session.popover close];
  [PopoverSessions() removeObjectForKey:promptId];
  return true;
}

napi_value ShowPermissionPopover(napi_env env, napi_callback_info info) {
  size_t argc = 4;
  napi_value args[4];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 4) {
    NSLog(@"[permission-site-trace][radius.native.permission-popover] show napi failed argc=%zu",
          argc);
    return CreateBoolean(env, false);
  }

  NSString* promptId = GetStringArgument(env, args[0]);
  NSView* sourceView = SourceViewFromHandleBuffer(env, args[1]);
  NSString* payloadJson = GetStringArgument(env, args[2]);
  NSDictionary* payload = ParseJsonPayload(payloadJson);

  napi_value resourceName;
  napi_create_string_utf8(env, "PermissionPopoverDecision", NAPI_AUTO_LENGTH,
                          &resourceName);
  napi_threadsafe_function tsfn = nullptr;
  if (napi_create_threadsafe_function(env, args[3], nullptr, resourceName, 0, 1,
                                      nullptr, nullptr, nullptr,
                                      &TsfnInvokeJsCallback, &tsfn) != napi_ok) {
    NSLog(@"[permission-site-trace][radius.native.permission-popover] show napi failed to create tsfn promptId=%@",
          promptId);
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
  NSLog(@"[permission-site-trace][radius.native.permission-popover] show napi returned promptId=%@ result=%d",
        promptId, result);
  return CreateBoolean(env, result);
}

napi_value HidePermissionPopover(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 1) {
    NSLog(@"[permission-site-trace][radius.native.permission-popover] hide napi failed argc=%zu",
          argc);
    return CreateBoolean(env, false);
  }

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
  NSLog(@"[permission-site-trace][radius.native.permission-popover] hide napi returned promptId=%@ result=%d",
        promptId, result);
  return CreateBoolean(env, result);
}

napi_value Init(napi_env env, napi_value exports) {
  napi_property_descriptor properties[] = {
      {"showPermissionPopover", nullptr, ShowPermissionPopover, nullptr,
       nullptr, nullptr, napi_default, nullptr},
      {"hidePermissionPopover", nullptr, HidePermissionPopover, nullptr,
       nullptr, nullptr, napi_default, nullptr},
  };
  napi_define_properties(env, exports,
                         sizeof(properties) / sizeof(properties[0]),
                         properties);
  return exports;
}

}  // namespace

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
