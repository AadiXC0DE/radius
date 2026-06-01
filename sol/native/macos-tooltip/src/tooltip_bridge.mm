// Browser-shell native module: macOS chrome tooltip.
//
// Generic IPC-driven native tooltip used by every tooltip in the
// browser chrome (back/forward/reload, new-tab, tab-search,
// bookmark, site-settings, devtools, ...). Visual style is a twin
// of `BSHoverCardTooltip` inside
// `native/macos-tab-hover-card/src/tab_hover_card_bridge.mm` —
// black pill, white 11pt Medium text, 5pt continuous corners —
// extended here with an optional dimmed shortcut segment that
// renders on the same line to the right of the title.
//
// Keep the two implementations visually in lock-step: if the hover-
// card sub-tooltip changes look, this module should change too.
//
// The panel is a borderless non-activating NSPanel attached as a
// child window of the renderer's BrowserWindow so it floats above
// the embedded Chromium contentview (an HTML tooltip cannot). A
// singleton controller enforces a single visible tooltip at a time.
//
// JavaScript surface (consumed by
// browser-shell/src/main/lib/native-tooltip-bridge.ts):
//
//   showTooltip(promptId, sourceWindowHandle, payloadJson) -> bool
//     promptId            string  unique per-call id
//     sourceWindowHandle  Buffer  raw NSView* from BrowserWindow.getNativeWindowHandle()
//     payloadJson         string  { anchorRect: { x, y, width, height },
//                                   title: string,
//                                   shortcut?: string | null,
//                                   placement?: "below" | "above",
//                                   delayMs?: number }
//   hideTooltip(promptId) -> bool

#import <AppKit/AppKit.h>
#import <QuartzCore/QuartzCore.h>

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

typedef NS_ENUM(NSInteger, BSNativeTooltipPlacement) {
  BSNativeTooltipPlacementBelow = 0,
  BSNativeTooltipPlacementAbove = 1,
};

BSNativeTooltipPlacement PlacementFromPayload(NSDictionary* payload) {
  id raw = payload[@"placement"];
  if ([raw isKindOfClass:[NSString class]] &&
      [(NSString*)raw isEqualToString:@"above"]) {
    return BSNativeTooltipPlacementAbove;
  }
  return BSNativeTooltipPlacementBelow;
}

// Split a shortcut string ("⌘S", "⇧⌘A", "Esc", "⌘[") into individual
// key tokens that each render as their own keycap box. Modifier
// glyphs (⌘ ⌥ ⇧ ⌃ etc.), arrow keys, and stand-alone symbols each
// become their own token; runs of letters/digits group together so
// "Esc" / "Tab" / "F11" stay as one cap.
NSArray<NSString*>* TokenizeShortcut(NSString* shortcut) {
  NSMutableArray<NSString*>* tokens = [NSMutableArray array];
  if (shortcut.length == 0) return tokens;

  // Cocoa modifier / function-key glyphs that should always be their
  // own keycap, even when adjacent to letters.
  static NSCharacterSet* singleGlyphSet;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    NSString* glyphs = @"⌘⌥⇧⌃⏎⎋⌫⌦⇥⇪⏏↑↓←→⌽⏯⏸⏵⌅⌤⇞⇟↖↘";
    singleGlyphSet = [NSCharacterSet characterSetWithCharactersInString:glyphs];
  });
  NSCharacterSet* alnum = [NSCharacterSet alphanumericCharacterSet];
  NSCharacterSet* whitespace = [NSCharacterSet whitespaceAndNewlineCharacterSet];

  NSMutableString* buffer = [NSMutableString string];
  void (^flush)(void) = ^{
    if (buffer.length > 0) {
      [tokens addObject:[buffer copy]];
      [buffer setString:@""];
    }
  };

  // Iterate by composed character so multi-codepoint glyphs (some
  // arrow / modifier symbols are 2 UTF-16 units) survive intact.
  NSUInteger length = shortcut.length;
  NSUInteger index = 0;
  while (index < length) {
    NSRange range = [shortcut rangeOfComposedCharacterSequenceAtIndex:index];
    NSString* ch = [shortcut substringWithRange:range];
    index = NSMaxRange(range);

    if ([ch rangeOfCharacterFromSet:whitespace].location != NSNotFound) {
      flush();
      continue;
    }
    if ([ch rangeOfCharacterFromSet:singleGlyphSet].location != NSNotFound) {
      flush();
      [tokens addObject:ch];
      continue;
    }
    if ([ch rangeOfCharacterFromSet:alnum].location != NSNotFound) {
      [buffer appendString:ch];
      continue;
    }
    // Punctuation / unknown glyph — its own cap.
    flush();
    [tokens addObject:ch];
  }
  flush();
  return tokens;
}

// Single source of truth for the tooltip palette. All four colors
// are flat sRGB — we deliberately don't use system semantic colors
// here so the tooltip looks identical in light + dark mode (matches
// the BSHoverCardTooltip twin which is also a fixed dark pill).
NSColor* TooltipBackgroundColor() {
  return [NSColor colorWithSRGBRed:0x32 / 255.0
                              green:0x32 / 255.0
                               blue:0x32 / 255.0
                              alpha:1.0];
}
NSColor* TooltipTitleColor() {
  return [NSColor colorWithSRGBRed:0xE0 / 255.0
                              green:0xE0 / 255.0
                               blue:0xE0 / 255.0
                              alpha:1.0];
}
NSColor* TooltipKeyCapBackgroundColor() {
  return [NSColor colorWithSRGBRed:0x44 / 255.0
                              green:0x44 / 255.0
                               blue:0x44 / 255.0
                              alpha:1.0];
}
NSColor* TooltipKeyCapTextColor() {
  return [NSColor colorWithSRGBRed:0xB4 / 255.0
                              green:0xB4 / 255.0
                               blue:0xB4 / 255.0
                              alpha:1.0];
}

}  // namespace

// MARK: - Singleton panel
//
// One NSPanel, one title label, one shortcut label. Re-used across
// every show:withTitle:shortcut: call so we never have more than
// one visible tooltip at a time — which is what macOS does with its
// own NSToolTipManager and what the user expects from native
// chrome.

@interface BSNativeTooltip : NSObject
@property(nonatomic, strong, nullable) NSPanel* panel;
@property(nonatomic, strong, nullable) NSView* container;
@property(nonatomic, strong, nullable) NSTextField* titleLabel;
@property(nonatomic, strong) NSMutableArray<NSView*>* keyCapViews;
@property(nonatomic, weak, nullable) NSWindow* parentWindow;
@property(nonatomic, strong, nullable) NSString* activePromptId;
@property(nonatomic, strong, nullable) NSTimer* showTimer;
+ (instancetype)sharedInstance;
- (void)scheduleShowWithPromptId:(NSString*)promptId
                      sourceView:(NSView*)sourceView
                      anchorRect:(NSRect)anchorRect
                           title:(NSString*)title
                        shortcut:(nullable NSString*)shortcut
                       placement:(BSNativeTooltipPlacement)placement
                         delayMs:(NSInteger)delayMs;
- (void)hideForPromptId:(NSString*)promptId;
- (void)forceHide;
@end

@implementation BSNativeTooltip

+ (instancetype)sharedInstance {
  static BSNativeTooltip* instance;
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
  // Never steal the pointer: the panel should not receive clicks —
  // clicks belong to the embedder beneath it. Without this, moving
  // the cursor over the freshly-shown tooltip immediately fires
  // mouseExited on the anchor and hides it.
  panel.ignoresMouseEvents = YES;

  NSView* container = [[NSView alloc] initWithFrame:panel.contentLayoutRect];
  container.wantsLayer = YES;
  container.layer.backgroundColor = TooltipBackgroundColor().CGColor;
  container.layer.cornerRadius = 5.0;
  if (@available(macOS 10.15, *)) {
    container.layer.cornerCurve = kCACornerCurveContinuous;
  }
  container.layer.masksToBounds = YES;

  NSTextField* title = [[NSTextField alloc] initWithFrame:NSZeroRect];
  title.editable = NO;
  title.bezeled = NO;
  title.drawsBackground = NO;
  title.selectable = NO;
  title.font = [NSFont systemFontOfSize:12 weight:NSFontWeightMedium];
  title.textColor = TooltipTitleColor();
  title.lineBreakMode = NSLineBreakByTruncatingTail;
  title.cell.usesSingleLineMode = YES;
  title.alignment = NSTextAlignmentLeft;
  [container addSubview:title];

  panel.contentView = container;
  self.panel = panel;
  self.container = container;
  self.titleLabel = title;
  self.keyCapViews = [NSMutableArray array];
}

// Build (or recycle) one keycap view per token. The cap is a small
// rounded rect filled with a low-alpha white wash so it stands out
// from the tooltip background while still reading as part of the
// pill — matches the macOS Spotlight / DockKit "press this key"
// affordance.
- (NSView*)makeKeyCapWithText:(NSString*)text
                      maxHeight:(CGFloat)maxHeight {
  NSView* cap = [[NSView alloc] initWithFrame:NSZeroRect];
  cap.wantsLayer = YES;
  cap.layer.backgroundColor = TooltipKeyCapBackgroundColor().CGColor;
  cap.layer.cornerRadius = 3.0;
  if (@available(macOS 10.15, *)) {
    cap.layer.cornerCurve = kCACornerCurveContinuous;
  }
  cap.layer.masksToBounds = YES;

  NSTextField* label = [[NSTextField alloc] initWithFrame:NSZeroRect];
  label.editable = NO;
  label.bezeled = NO;
  label.drawsBackground = NO;
  label.selectable = NO;
  label.font = [NSFont systemFontOfSize:12 weight:NSFontWeightMedium];
  label.textColor = TooltipKeyCapTextColor();
  label.lineBreakMode = NSLineBreakByClipping;
  label.cell.usesSingleLineMode = YES;
  label.alignment = NSTextAlignmentCenter;
  label.stringValue = text;
  label.frame = NSMakeRect(0, 0, 4096, 100);
  [label sizeToFit];

  // Hug the glyph: the cap reads as a tight badge around each
  // character, not a generous square. 1pt of horizontal breathing
  // room is enough to keep the rounded corner from clipping the
  // glyph's anti-aliased edges.
  const CGFloat kCapPaddingH = 1.0;
  CGFloat labelW = ceil(label.frame.size.width);
  CGFloat labelH = ceil(label.frame.size.height);
  CGFloat capH = maxHeight > 0 ? maxHeight : labelH;
  CGFloat capW = labelW + kCapPaddingH * 2;
  cap.frame = NSMakeRect(0, 0, capW, capH);

  CGFloat labelX = floor((capW - labelW) / 2.0);
  CGFloat labelY = floor((capH - labelH) / 2.0);
  label.frame = NSMakeRect(labelX, labelY, labelW, labelH);
  [cap addSubview:label];
  return cap;
}

- (NSSize)rebuildKeyCapsForShortcut:(NSString*)shortcut
                          maxHeight:(CGFloat)maxHeight {
  for (NSView* existing in self.keyCapViews) {
    [existing removeFromSuperview]; }
  [self.keyCapViews removeAllObjects];

  if (shortcut.length == 0) return NSZeroSize;

  NSArray<NSString*>* tokens = TokenizeShortcut(shortcut);
  if (tokens.count == 0) return NSZeroSize;

  const CGFloat kCapGap = 3.0;
  CGFloat totalWidth = 0;
  CGFloat tallest = 0;
  for (NSUInteger i = 0; i < tokens.count; i++) {
    NSView* cap = [self makeKeyCapWithText:tokens[i] maxHeight:maxHeight];
    [self.container addSubview:cap];
    [self.keyCapViews addObject:cap];
    if (i > 0) totalWidth += kCapGap;
    totalWidth += cap.frame.size.width;
    if (cap.frame.size.height > tallest) tallest = cap.frame.size.height;
  }
  return NSMakeSize(totalWidth, tallest);
}

- (NSSize)sizeForLabel:(NSTextField*)label text:(NSString*)text {
  label.stringValue = text;
  // Generous starting frame so `sizeToFit` isn't constrained by a
  // smaller previous frame. Matches the BSHoverCardTooltip trick
  // for avoiding spurious trailing-ellipsis truncation.
  label.frame = NSMakeRect(0, 0, 4096, 100);
  [label sizeToFit];
  NSSize size = label.frame.size;
  // +2pt safety for sub-pixel rounding; matches the hover-card twin.
  return NSMakeSize(ceil(size.width) + 2.0, ceil(size.height));
}

- (void)presentWithPromptId:(NSString*)promptId
                 sourceView:(NSView*)sourceView
                 anchorRect:(NSRect)anchorRect
                      title:(NSString*)title
                   shortcut:(nullable NSString*)shortcut
                  placement:(BSNativeTooltipPlacement)placement {
  if (!promptId || title.length == 0 || !sourceView) {
    [self forceHide];
    return;
  }
  NSWindow* anchorWindow = sourceView.window;
  if (!anchorWindow) {
    [self forceHide];
    return;
  }
  [self ensurePanel];

  NSSize titleSize = [self sizeForLabel:self.titleLabel text:title];

  const CGFloat kPaddingH = 6.0;
  const CGFloat kPaddingV = 4.0;
  const CGFloat kShortcutGap = 6.0;

  // Cap height matches the title's cap-height as closely as possible
  // so the row of keycaps reads as the same line as the title text
  // — no extra padding above/below the glyph.
  CGFloat capHeight = ceil(titleSize.height);

  BOOL hasShortcut = shortcut.length > 0;
  NSSize shortcutRowSize = NSZeroSize;
  if (hasShortcut) {
    shortcutRowSize = [self rebuildKeyCapsForShortcut:shortcut
                                            maxHeight:capHeight];
    if (shortcutRowSize.width <= 0) hasShortcut = NO;
  } else {
    [self rebuildKeyCapsForShortcut:nil maxHeight:0];
  }

  CGFloat contentWidth = titleSize.width;
  CGFloat contentHeight = titleSize.height;
  if (hasShortcut) {
    contentWidth += kShortcutGap + shortcutRowSize.width;
    if (shortcutRowSize.height > contentHeight) {
      contentHeight = shortcutRowSize.height;
    }
  }

  CGFloat width = contentWidth + kPaddingH * 2;
  CGFloat height = contentHeight + kPaddingV * 2;

  // Anchor in source-view-local Cocoa coords (bottom-left origin),
  // then convert to screen via the source view's window — matches the
  // hover-card bridge's y-flip handling.
  NSRect cocoaAnchor = anchorRect;
  if (!sourceView.isFlipped) {
    cocoaAnchor.origin.y = sourceView.bounds.size.height -
                           anchorRect.origin.y - anchorRect.size.height;
  }
  NSRect anchorWindowRect = [sourceView convertRect:cocoaAnchor toView:nil];
  NSRect anchorScreenRect = [anchorWindow convertRectToScreen:anchorWindowRect];

  const CGFloat kAnchorGap = 6.0;
  CGFloat originX = ceil(NSMidX(anchorScreenRect) - width / 2.0);
  CGFloat originY;
  if (placement == BSNativeTooltipPlacementAbove) {
    originY = ceil(NSMaxY(anchorScreenRect) + kAnchorGap);
  } else {
    originY = floor(NSMinY(anchorScreenRect) - height - kAnchorGap);
  }

  NSView* container = self.container;
  container.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
  container.frame = NSMakeRect(0, 0, width, height);

  CGFloat titleOriginX = kPaddingH;
  CGFloat titleOriginY = floor((height - titleSize.height) / 2.0);
  self.titleLabel.frame = NSMakeRect(titleOriginX, titleOriginY,
                                     titleSize.width, titleSize.height);

  CGFloat capRowOriginX = titleOriginX + titleSize.width + kShortcutGap;
  if (hasShortcut) {
    CGFloat cursorX = capRowOriginX;
    const CGFloat kCapGap = 3.0;
    for (NSUInteger i = 0; i < self.keyCapViews.count; i++) {
      NSView* cap = self.keyCapViews[i];
      NSRect frame = cap.frame;
      frame.origin.x = floor(cursorX);
      frame.origin.y = floor((height - frame.size.height) / 2.0);
      cap.frame = frame;
      cursorX += frame.size.width + kCapGap;
    }
  }

  [self.panel setFrame:NSMakeRect(originX, originY, width, height)
               display:YES];
  // Re-pin after AppKit's autoresize pass so the children are always
  // in the post-resize container bounds (the same dance the hover-
  // card tooltip performs to dodge 1-pixel jitter between calls).
  NSRect contentBounds = container.bounds;
  CGFloat boundsH = contentBounds.size.height;
  CGFloat titleY2 = floor((boundsH - titleSize.height) / 2.0);
  self.titleLabel.frame = NSMakeRect(titleOriginX, titleY2,
                                     titleSize.width, titleSize.height);
  if (hasShortcut) {
    CGFloat cursorX = capRowOriginX;
    const CGFloat kCapGap = 3.0;
    for (NSUInteger i = 0; i < self.keyCapViews.count; i++) {
      NSView* cap = self.keyCapViews[i];
      NSRect frame = cap.frame;
      frame.origin.x = floor(cursorX);
      frame.origin.y = floor((boundsH - frame.size.height) / 2.0);
      cap.frame = frame;
      cursorX += frame.size.width + kCapGap;
    }
  }

  if (self.parentWindow != anchorWindow) {
    if (self.parentWindow) {
      [self.parentWindow removeChildWindow:self.panel];
    }
    [anchorWindow addChildWindow:self.panel ordered:NSWindowAbove];
    self.parentWindow = anchorWindow;
  }
  [self.panel orderFront:nil];
  [self.panel invalidateShadow];
  self.activePromptId = promptId;
}

- (void)cancelTimer {
  [self.showTimer invalidate];
  self.showTimer = nil;
}

- (void)scheduleShowWithPromptId:(NSString*)promptId
                      sourceView:(NSView*)sourceView
                      anchorRect:(NSRect)anchorRect
                           title:(NSString*)title
                        shortcut:(nullable NSString*)shortcut
                       placement:(BSNativeTooltipPlacement)placement
                         delayMs:(NSInteger)delayMs {
  BOOL wasActiveCaller =
      [self.activePromptId isEqualToString:promptId] && self.panel.isVisible;
  [self cancelTimer];
  // Claim ownership immediately so a subsequent hideForPromptId:
  // that arrives during the delay window still matches this caller.
  self.activePromptId = [promptId copy];
  // If this caller is already the visible tooltip, just re-present
  // immediately so prop updates (e.g. bookmark button changing from
  // "Bookmark this page" to "Edit bookmark") don't re-arm the delay.
  if (wasActiveCaller) {
    [self presentWithPromptId:promptId
                   sourceView:sourceView
                   anchorRect:anchorRect
                        title:title
                     shortcut:shortcut
                    placement:placement];
    return;
  }
  NSTimeInterval delay = delayMs > 0 ? (NSTimeInterval)delayMs / 1000.0 : 0.0;
  if (delay <= 0.0) {
    [self presentWithPromptId:promptId
                   sourceView:sourceView
                   anchorRect:anchorRect
                        title:title
                     shortcut:shortcut
                    placement:placement];
    return;
  }
  __weak BSNativeTooltip* weakSelf = self;
  NSString* capturedPromptId = [promptId copy];
  __weak NSView* weakSourceView = sourceView;
  NSString* capturedTitle = [title copy];
  NSString* capturedShortcut = [shortcut copy];
  NSRect capturedAnchor = anchorRect;
  BSNativeTooltipPlacement capturedPlacement = placement;
  self.showTimer = [NSTimer
      scheduledTimerWithTimeInterval:delay
                             repeats:NO
                               block:^(NSTimer* _Nonnull) {
    BSNativeTooltip* strongSelf = weakSelf;
    if (!strongSelf) return;
    NSView* strongSourceView = weakSourceView;
    if (!strongSourceView) return;
    [strongSelf presentWithPromptId:capturedPromptId
                         sourceView:strongSourceView
                         anchorRect:capturedAnchor
                              title:capturedTitle
                           shortcut:capturedShortcut
                          placement:capturedPlacement];
  }];
}

- (void)hideForPromptId:(NSString*)promptId {
  // Only hide when the request matches the currently-showing (or
  // currently-scheduled) tooltip. Rapid traversal between two
  // neighbouring buttons fires: enter(A) -> enter(B) -> leave(A).
  // The leave(A) must not hide B's newly-scheduled tooltip — by
  // the time leave(A) arrives, activePromptId is already B.
  if (!promptId) return;
  if (![self.activePromptId isEqualToString:promptId]) return;
  [self forceHide];
}

- (void)forceHide {
  [self cancelTimer];
  self.activePromptId = nil;
  if (!self.panel) return;
  if (self.parentWindow) {
    [self.parentWindow removeChildWindow:self.panel];
    self.parentWindow = nil;
  }
  [self.panel orderOut:nil];
}

@end

namespace {

bool ShowTooltipImpl(NSString* promptId, NSView* sourceView,
                     NSDictionary* payload) {
  if (!promptId || !sourceView || !payload) return false;
  NSString* title =
      [payload[@"title"] isKindOfClass:[NSString class]] ? payload[@"title"]
                                                          : @"";
  if (title.length == 0) return false;
  NSString* shortcut =
      [payload[@"shortcut"] isKindOfClass:[NSString class]]
          ? payload[@"shortcut"]
          : nil;
  NSRect anchor = AnchorRectFromPayload(payload);
  BSNativeTooltipPlacement placement = PlacementFromPayload(payload);
  NSInteger delayMs = 500;
  id rawDelay = payload[@"delayMs"];
  if ([rawDelay isKindOfClass:[NSNumber class]]) {
    delayMs = [(NSNumber*)rawDelay integerValue];
  }
  [[BSNativeTooltip sharedInstance] scheduleShowWithPromptId:promptId
                                                  sourceView:sourceView
                                                  anchorRect:anchor
                                                       title:title
                                                    shortcut:shortcut
                                                   placement:placement
                                                     delayMs:delayMs];
  return true;
}

bool HideTooltipImpl(NSString* promptId) {
  if (!promptId) return false;
  [[BSNativeTooltip sharedInstance] hideForPromptId:promptId];
  return true;
}

napi_value ShowTooltip(napi_env env, napi_callback_info info) {
  size_t argc = 3;
  napi_value args[3];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 3) return CreateBoolean(env, false);

  NSString* promptId = GetStringArgument(env, args[0]);
  NSView* sourceView = SourceViewFromHandleBuffer(env, args[1]);
  NSString* payloadJson = GetStringArgument(env, args[2]);
  NSDictionary* payload = ParseJsonPayload(payloadJson);

  __block bool result = false;
  if ([NSThread isMainThread]) {
    @autoreleasepool {
      result = ShowTooltipImpl(promptId, sourceView, payload);
    }
  } else {
    dispatch_sync(dispatch_get_main_queue(), ^{
      @autoreleasepool {
        result = ShowTooltipImpl(promptId, sourceView, payload);
      }
    });
  }
  return CreateBoolean(env, result);
}

napi_value HideTooltip(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 1) return CreateBoolean(env, false);

  NSString* promptId = GetStringArgument(env, args[0]);
  __block bool result = false;
  if ([NSThread isMainThread]) {
    @autoreleasepool {
      result = HideTooltipImpl(promptId);
    }
  } else {
    dispatch_sync(dispatch_get_main_queue(), ^{
      @autoreleasepool {
        result = HideTooltipImpl(promptId);
      }
    });
  }
  return CreateBoolean(env, result);
}

napi_value Init(napi_env env, napi_value exports) {
  napi_property_descriptor properties[] = {
      {"showTooltip", nullptr, ShowTooltip, nullptr, nullptr,
       nullptr, napi_default, nullptr},
      {"hideTooltip", nullptr, HideTooltip, nullptr, nullptr,
       nullptr, napi_default, nullptr},
  };
  napi_define_properties(env, exports,
                         sizeof(properties) / sizeof(properties[0]),
                         properties);
  return exports;
}

}  // namespace

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
