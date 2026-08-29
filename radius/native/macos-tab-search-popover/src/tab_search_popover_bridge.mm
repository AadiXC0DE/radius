// Browser-shell native module: macOS tab-search dropdown.
//
// Pops a real macOS `NSMenu` anchored to the chevron button pinned to
// the right edge of the tabs bar. Same primitive as the site /
// page-info menu and the profile switcher — chrome (corner radius,
// shadow, vibrancy, hover, item highlight) matches the rest of the
// embedder's native menus 1:1 by construction, since it IS one.
//
// Surface:
//   - normal tab-search menu: Open Tabs, Recently Closed, History,
//     and Bookmarks sections/actions, with a search field for open
//     tabs
//   - split-with-tab menu: compact list of split targets
//   - one NSMenuItem per tab/recent entry (favicon as `image`, title
//     as `title`)
//
// Selection (Enter or click on an actionable item) closes the menu and
// resolves the promise with the chosen intent. Esc / outside-click
// dismisses with no selection.
//
// Live filtering: in the normal tab-search menu, character keystrokes
// flow into the search field via a local NSEvent monitor; on each text
// change we hide non-matching tab items via NSMenuItem.hidden so the
// visible open-tab surface tracks the query without rebuilding the
// menu.
//
// JavaScript surface (consumed by
// browser-shell/src/main/lib/native-tab-search-popover-bridge.ts):
//
//   showTabSearchPopover(promptId, sourceWindowHandle, payloadJson, onResolve)
//     promptId            string  unique per-prompt id (used by hide())
//     sourceWindowHandle  Buffer  raw NSView* from BrowserWindow.getNativeWindowHandle()
//     payloadJson         string  { anchorRect: { x, y, width, height },
//                                   tabs: [{ tabId, title, url,
//                                            faviconDataUri?, active? }],
//                                   recentlyClosedEntries?: [...] }
//     onResolve           fn      (resultJson: string) => void
//                                 resultJson = { action, tabId?,
//                                                recentlyClosedEntryId?,
//                                                recentlyClosedEntryType? }
//   hideTabSearchPopover(promptId) -> bool

#import <AppKit/AppKit.h>
#import <objc/runtime.h>

#include <node_api.h>
#include <memory>

static const void* kTabSearchMenuPayloadKey = &kTabSearchMenuPayloadKey;
static const void* kTabSearchSubmenuItemsKey = &kTabSearchSubmenuItemsKey;
#include <string>

namespace {

constexpr CGFloat kTabSearchHorizontalInset = 5.0;
constexpr CGFloat kTabSearchVerticalInset = 2.0;
constexpr CGFloat kTabSearchFieldHeight = 28.0;
constexpr CGFloat kTabRowHeight = 24.0;
constexpr CGFloat kTabRowLeadingInset = 12.0;
constexpr CGFloat kTabRowTrailingInset = 12.0;
constexpr CGFloat kTabRowIconSize = 16.0;
// NSTextField labels have a small intrinsic leading inset; a 6pt frame gap
// produces an optical 8pt gap and aligns titles with stock NSMenu rows.
constexpr CGFloat kTabRowIconTextGap = 6.0;
constexpr CGFloat kTabRowSelectionHorizontalInset = 5.0;
constexpr CGFloat kTabRowSelectionVerticalInset = 1.5;
constexpr CGFloat kTabSearchSubmenuCornerRadius = 8.0;
constexpr CGFloat kTabSearchSubmenuShadowInset = 16.0;
constexpr NSTimeInterval kTabSearchSubmenuRevealDelay = 0.18;

BOOL TabSearchDebugLoggingEnabled() {
  NSString* value =
      NSProcessInfo.processInfo.environment[@"RADIUS_TAB_SEARCH_DEBUG"];
  if (value.length == 0) return NO;
  NSString* normalized = value.lowercaseString;
  return [normalized isEqualToString:@"1"] ||
         [normalized isEqualToString:@"true"] ||
         [normalized isEqualToString:@"yes"];
}

void TabSearchDebugLog(NSString* message) {
  if (!TabSearchDebugLoggingEnabled()) return;
  NSLog(@"[radius][tab-search] %@", message);
  NSDictionary<NSString*, NSString*>* environment =
      NSProcessInfo.processInfo.environment;
  NSString* path = environment[@"RADIUS_TAB_SEARCH_DEBUG_FILE"];
  if (path.length == 0) path = @"/tmp/radius-tab-search.log";
  NSString* line = [NSString
      stringWithFormat:@"%.3f pid=%d %@\n",
                       NSDate.date.timeIntervalSince1970,
                       NSProcessInfo.processInfo.processIdentifier, message];
  NSData* data = [line dataUsingEncoding:NSUTF8StringEncoding];
  if (!data) return;
  @try {
    NSFileManager* fileManager = NSFileManager.defaultManager;
    if (![fileManager fileExistsAtPath:path]) {
      [fileManager createFileAtPath:path contents:nil attributes:nil];
    }
    NSFileHandle* handle = [NSFileHandle fileHandleForWritingAtPath:path];
    [handle seekToEndOfFile];
    [handle writeData:data];
    [handle closeFile];
  } @catch (NSException* exception) {
    NSLog(@"[radius][tab-search] failed to write debug file: %@",
          exception.reason);
  }
}

NSString* TabSearchDebugItemKind(NSMenuItem* item) {
  if (!item) return @"none";
  NSArray<NSMenuItem*>* submenuItems =
      objc_getAssociatedObject(item, kTabSearchSubmenuItemsKey);
  if (item.submenu || submenuItems.count > 0) return @"submenu";
  id payload = objc_getAssociatedObject(item, kTabSearchMenuPayloadKey);
  if ([payload isKindOfClass:[NSNumber class]]) return @"tab";
  if ([payload isKindOfClass:[NSDictionary class]]) return @"recent";
  return item.action ? @"action" : @"other";
}

NSArray<NSMenuItem*>* TabSearchSubmenuItems(NSMenuItem* item) {
  id value = item
                 ? objc_getAssociatedObject(item, kTabSearchSubmenuItemsKey)
                 : nil;
  return [value isKindOfClass:[NSArray class]] ? (NSArray<NSMenuItem*>*)value
                                               : @[];
}

BOOL TabSearchItemHasManagedSubmenu(NSMenuItem* item) {
  return TabSearchSubmenuItems(item).count > 0;
}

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
  // See permission_popover_bridge.mm for the over-release rationale.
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

BOOL AnchorRectUsesScreenCoordinates(NSDictionary* payload) {
  id raw = payload[@"coordinateSpace"];
  return [raw isKindOfClass:[NSString class]] &&
         [(NSString*)raw isEqualToString:@"screen"];
}

BOOL PayloadUsesDarkAppearance(NSDictionary* payload) {
  id raw = payload[@"appearance"];
  return [raw isKindOfClass:[NSString class]] &&
         [(NSString*)raw isEqualToString:@"dark"];
}

NSAppearance* AppearanceForPayload(NSDictionary* payload) {
  if (@available(macOS 10.14, *)) {
    return [NSAppearance appearanceNamed:PayloadUsesDarkAppearance(payload)
                                         ? NSAppearanceNameDarkAqua
                                         : NSAppearanceNameAqua];
  }
  return nil;
}

// Renderer-supplied placement hint. `below` (default) anchors the menu
// underneath the chevron with right edges aligned; `left` flips the
// anchor so the menu sits to the LEFT of the chevron, vertically
// top-aligned. The sidebar layout passes `left` because the chevron
// lives in the top-left of the window and `below` would push the menu
// straight into the content area.
typedef NS_ENUM(NSInteger, BSTabSearchPlacement) {
  BSTabSearchPlacementBelow = 0,
  BSTabSearchPlacementLeft = 1,
};

BSTabSearchPlacement PlacementFromPayload(NSDictionary* payload) {
  id raw = payload[@"placement"];
  if ([raw isKindOfClass:[NSString class]] &&
      [(NSString*)raw isEqualToString:@"left"]) {
    return BSTabSearchPlacementLeft;
  }
  return BSTabSearchPlacementBelow;
}

BOOL IsSplitWithTabMenu(NSDictionary* payload) {
  id raw = payload[@"menuKind"];
  return [raw isKindOfClass:[NSString class]] &&
         [(NSString*)raw isEqualToString:@"split-with-tab"];
}

NSString* SectionTitleFromPayload(NSDictionary* payload) {
  id raw = payload[@"sectionTitle"];
  if ([raw isKindOfClass:[NSString class]] && [(NSString*)raw length] > 0) {
    return (NSString*)raw;
  }
  return IsSplitWithTabMenu(payload) ? @"SPLIT WITH TAB" : @"Open Tabs";
}

BOOL IncludeNewTabItemFromPayload(NSDictionary* payload) {
  id raw = payload[@"includeNewTabItem"];
  return [raw respondsToSelector:@selector(boolValue)] && [raw boolValue];
}

NSString* SerializeIntent(NSString* action, NSNumber* tabId,
                          NSString* recentlyClosedEntryId,
                          NSString* recentlyClosedEntryType) {
  NSMutableDictionary* dict = [NSMutableDictionary dictionary];
  dict[@"action"] = action ?: @"dismiss";
  dict[@"tabId"] = tabId ?: [NSNull null];
  dict[@"recentlyClosedEntryId"] = recentlyClosedEntryId ?: [NSNull null];
  dict[@"recentlyClosedEntryType"] = recentlyClosedEntryType ?: [NSNull null];
  NSData* data = [NSJSONSerialization dataWithJSONObject:dict
                                                 options:0
                                                   error:nil];
  if (!data) return @"{\"action\":\"dismiss\",\"tabId\":null}";
  return [[NSString alloc] initWithData:data
                               encoding:NSUTF8StringEncoding];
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

NSImage* FallbackFaviconImage() {
  if (@available(macOS 11.0, *)) {
    NSImage* image = [NSImage imageWithSystemSymbolName:@"globe"
                              accessibilityDescription:nil];
    if (image) {
      image.size = NSMakeSize(16, 16);
      [image setTemplate:YES];
      return image;
    }
  }
  return nil;
}

NSImage* SystemSymbolImage(NSString* name) {
  if (@available(macOS 11.0, *)) {
    NSImage* image = [NSImage imageWithSystemSymbolName:name
                               accessibilityDescription:nil];
    if (image) {
      image.size = NSMakeSize(16, 16);
      [image setTemplate:YES];
      return image;
    }
  }
  return nil;
}

// Truncate `title` so that, when rendered in the menu's title font, it
// fits within `maxWidth` points (with a trailing ellipsis when cut).
//
// NSMenu sizes itself to the widest title — without this clamp, a very
// long tab title (e.g. a verbose page <title>) grows the menu past the
// search field header, which is laid out at the menu's minimumWidth
// and does NOT auto-grow. The visible result is title text spilling
// out from under the search field's right edge.
NSString* TruncateTitleToWidth(NSString* title, CGFloat maxWidth) {
  if (title.length == 0 || maxWidth <= 0) return title;
  NSDictionary* attrs = @{
    NSFontAttributeName : [NSFont menuFontOfSize:0],
  };
  NSSize size = [title sizeWithAttributes:attrs];
  if (size.width <= maxWidth) return title;
  NSString* ellipsis = @"\u2026";
  CGFloat ellipsisWidth = [ellipsis sizeWithAttributes:attrs].width;
  CGFloat budget = MAX(0, maxWidth - ellipsisWidth);
  // Binary search for the largest prefix length whose rendered width
  // (without the ellipsis) fits inside the remaining budget.
  NSUInteger lo = 0;
  NSUInteger hi = title.length;
  while (lo < hi) {
    NSUInteger mid = (lo + hi + 1) / 2;
    NSString* candidate = [title substringToIndex:mid];
    CGFloat width = [candidate sizeWithAttributes:attrs].width;
    if (width <= budget) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  if (lo == 0) return ellipsis;
  return [[title substringToIndex:lo] stringByAppendingString:ellipsis];
}

}  // namespace

// MARK: - Tab entry model

@interface BSTabSearchEntry : NSObject
@property(nonatomic, assign) NSInteger tabId;
@property(nonatomic, copy) NSString* title;
@property(nonatomic, copy) NSString* url;
@property(nonatomic, copy) NSString* host;
@property(nonatomic, strong, nullable) NSImage* favicon;
@property(nonatomic, assign) BOOL active;
@end

@implementation BSTabSearchEntry
@end

@interface BSTabSearchRecentlyClosedEntry : NSObject
@property(nonatomic, copy) NSString* entryId;
@property(nonatomic, copy) NSString* type;
@property(nonatomic, copy) NSString* title;
@property(nonatomic, copy) NSString* url;
@property(nonatomic, copy) NSString* host;
@property(nonatomic, strong, nullable) NSImage* favicon;
@property(nonatomic, assign) NSInteger tabCount;
@end

@implementation BSTabSearchRecentlyClosedEntry
@end

@interface BSTabSearchCommandEntry : NSObject
@property(nonatomic, copy) NSString* action;
@property(nonatomic, copy) NSString* label;
@property(nonatomic, assign) BOOL enabled;
@property(nonatomic, assign) BOOL separatorBefore;
@end

@implementation BSTabSearchCommandEntry
@end

@class BSTabSearchHeaderView;
@class BSTabSearchMenuHelper;
@class BSTabSearchTabItemView;

// MARK: - Custom tab row view
//
// Replaces the default NSMenuItem chrome so row selection can be painted
// independently from the menu window's first responder. This lets the search
// field keep its live editor and caret while a tab row stays selected.

@interface BSTabSearchTabItemView : NSView
@property(nonatomic, weak) NSMenuItem* enclosingItem;
@property(nonatomic, weak) BSTabSearchMenuHelper* helper;
@property(nonatomic, strong) NSImageView* iconView;
@property(nonatomic, strong) NSTextField* titleLabel;
@property(nonatomic, strong, nullable) NSImageView* submenuArrowView;
@property(nonatomic, strong) CALayer* highlightLayer;
@property(nonatomic, assign) BOOL highlighted;
@property(nonatomic, assign) BOOL submenuParentHighlighted;
@property(nonatomic, strong, nullable) NSTrackingArea* trackingArea;
+ (instancetype)itemViewWithTitle:(NSString*)title
                            image:(nullable NSImage*)image
                            width:(CGFloat)width
                           helper:(BSTabSearchMenuHelper*)helper;
+ (instancetype)itemViewWithEntry:(BSTabSearchEntry*)entry
                            width:(CGFloat)width
                           helper:(BSTabSearchMenuHelper*)helper;
- (void)installSubmenuArrow;
- (void)updateHighlightAppearance;
@end

@interface BSTabSearchSubmenuRowView : NSView
@property(nonatomic, weak) NSMenuItem* menuItem;
@property(nonatomic, weak) BSTabSearchMenuHelper* helper;
@property(nonatomic, strong) NSImageView* iconView;
@property(nonatomic, strong) NSTextField* titleLabel;
@property(nonatomic, strong) CALayer* highlightLayer;
@property(nonatomic, assign) BOOL highlighted;
@property(nonatomic, strong, nullable) NSTrackingArea* trackingArea;
+ (instancetype)rowWithMenuItem:(NSMenuItem*)item
                          frame:(NSRect)frame
                         helper:(BSTabSearchMenuHelper*)helper;
@end

@interface BSTabSearchFlippedView : NSView
@end

@implementation BSTabSearchFlippedView
- (BOOL)isFlipped {
  return YES;
}
@end

@interface BSTabSearchSubmenuPanelContentView : NSView
@property(nonatomic, assign) NSRect interactiveFrame;
@property(nonatomic, assign) NSRect shadowFrame;
@property(nonatomic, assign) CGFloat shadowCornerRadius;
@end

@implementation BSTabSearchSubmenuPanelContentView
- (BOOL)isOpaque {
  return NO;
}

- (void)drawRect:(NSRect)dirtyRect {
  [super drawRect:dirtyRect];
  if (NSIsEmptyRect(self.shadowFrame)) return;

  [NSGraphicsContext saveGraphicsState];
  NSShadow* shadow = [[NSShadow alloc] init];
  shadow.shadowColor = [NSColor.blackColor colorWithAlphaComponent:0.32];
  shadow.shadowBlurRadius = 12.0;
  shadow.shadowOffset = NSMakeSize(0, -2.0);
  [shadow set];
  [NSColor.windowBackgroundColor setFill];
  [[NSBezierPath bezierPathWithRoundedRect:self.shadowFrame
                                   xRadius:self.shadowCornerRadius
                                   yRadius:self.shadowCornerRadius] fill];
  [NSGraphicsContext restoreGraphicsState];
}

- (NSView*)hitTest:(NSPoint)point {
  // The panel includes transparent padding so the rounded content shadow can
  // render without clipping. Keep that padding out of the interaction region.
  if (!NSPointInRect(point, self.interactiveFrame)) return nil;
  return [super hitTest:point];
}
@end

// MARK: - Helper that owns the menu's target/action lifetime.

@interface BSTabSearchMenuHelper : NSObject <NSSearchFieldDelegate, NSMenuDelegate>
@property(nonatomic, strong, nullable) NSNumber* selectedTabId;
@property(nonatomic, copy, nullable) NSString* selectedAction;
@property(nonatomic, copy, nullable) NSString* selectedRecentlyClosedEntryId;
@property(nonatomic, copy, nullable) NSString* selectedRecentlyClosedEntryType;
@property(nonatomic, strong) NSMutableArray<NSMenuItem*>* tabItems;
@property(nonatomic, strong) NSMutableArray<BSTabSearchEntry*>* tabEntries;
@property(nonatomic, strong) NSMutableArray<NSMenuItem*>* navigableItems;
@property(nonatomic, strong, nullable) NSMenuItem* sectionHeaderItem;
@property(nonatomic, strong, nullable) NSMenuItem* showAllOpenTabsItem;
@property(nonatomic, strong, nullable) NSMenuItem* emptyStateItem;
@property(nonatomic, strong, nullable) BSTabSearchHeaderView* headerView;
@property(nonatomic, strong, nullable) NSTimer* caretBlinkTimer;
@property(nonatomic, weak, nullable) NSTextView* observedFieldEditor;
@property(nonatomic, strong, nullable) NSMenuItem* selectedTabItem;
@property(nonatomic, weak, nullable) NSMenu* rootMenu;
@property(nonatomic, weak, nullable) NSMenuItem* pendingSubmenuItem;
@property(nonatomic, strong, nullable) NSPanel* submenuPreviewPanel;
@property(nonatomic, weak, nullable) NSMenuItem* previewedSubmenuParent;
@property(nonatomic, copy) NSArray<NSMenuItem*>* displayedSubmenuItems;
@property(nonatomic, strong)
    NSMutableArray<BSTabSearchSubmenuRowView*>* submenuRowViews;
@property(nonatomic, strong, nullable) NSMenuItem* selectedSubmenuItem;
@property(nonatomic, weak, nullable) NSMenuItem* hoveredSubmenuItem;
@property(nonatomic, strong, nullable) NSTimer* submenuPointerTrackingTimer;
@property(nonatomic, assign) BOOL submenuEntered;
@property(nonatomic, assign) NSTimeInterval lastHandledArrowTimestamp;
@property(nonatomic, assign) BOOL searchEnabled;
@property(nonatomic, assign) NSUInteger defaultVisibleOpenTabCount;
/**
 * Fired on every selection change (mouse hover, filtering, or arrow-key
 * navigation). `tabId` is the represented tabId of the selected
 * row, or nil when the highlight moves to a non-tab row (search
 * field, section header, empty state) or off the menu entirely. The
 * renderer uses this to mirror the highlight onto its React tab
 * strip.
 */
@property(nonatomic, copy, nullable) void (^previewHandler)(NSNumber* _Nullable tabId);
- (void)didSelectTab:(NSMenuItem*)sender;
- (void)didSelectNewTab:(NSMenuItem*)sender;
- (void)didSelectCommand:(NSMenuItem*)sender;
- (void)didSelectRecentlyClosedEntry:(NSMenuItem*)sender;
- (void)didSelectHistory:(NSMenuItem*)sender;
- (void)didSelectBookmarks:(NSMenuItem*)sender;
- (void)focusSearchField;
- (void)keepSearchFieldActive;
- (void)restoreSearchAfterMenuNavigation;
- (void)observeFieldEditor:(NSTextView*)editor;
- (void)fieldEditorSelectionDidChange:(NSNotification*)notification;
- (void)selectTabItem:(nullable NSMenuItem*)item;
- (void)selectFirstVisibleTabItem;
- (void)moveTabSelectionByDelta:(NSInteger)delta;
- (BOOL)activateSelectedTab;
- (void)selectSubmenuItem:(nullable NSMenuItem*)item;
- (void)hoverSubmenuItem:(nullable NSMenuItem*)item;
- (void)clearHoveredSubmenuItem:(nullable NSMenuItem*)item;
- (nullable NSMenuItem*)submenuItemAtScreenPoint:(NSPoint)screenPoint;
- (void)updateSubmenuHoverAtScreenPoint:(NSPoint)screenPoint;
- (void)startSubmenuPointerTracking;
- (void)stopSubmenuPointerTracking;
- (void)pollSubmenuPointer:(NSTimer*)timer;
- (BOOL)activateSubmenuItemAtScreenPoint:(NSPoint)screenPoint;
- (void)moveSubmenuSelectionByDelta:(NSInteger)delta;
- (BOOL)activateSubmenuItem:(NSMenuItem*)item;
- (BOOL)activateSelectedSubmenuItem;
- (BOOL)openSelectedSubmenu;
- (BOOL)openSubmenuForItem:(NSMenuItem*)item;
- (BOOL)closeKeyboardSubmenu;
- (void)updateRootHighlightAppearance;
- (void)updateSubmenuHighlightAppearance;
- (void)showSubmenuPreviewForItem:(NSMenuItem*)item;
- (void)hideSubmenuPreview;
- (void)scheduleSubmenuRevealForItem:(NSMenuItem*)item;
- (void)cancelPendingSubmenuReveal;
- (void)revealPendingSubmenu;
@end

// MARK: - Header view (search field hosted in an NSMenuItem.view)

@interface BSTabSearchCaretView : NSView
@end

@implementation BSTabSearchCaretView

- (NSView*)hitTest:(NSPoint)point {
  return nil;
}

- (void)drawRect:(NSRect)dirtyRect {
  [NSColor.controlAccentColor setFill];
  [[NSBezierPath bezierPathWithRoundedRect:self.bounds
                                   xRadius:1.0
                                   yRadius:1.0] fill];
}

@end

@interface BSTabSearchHeaderView : NSView
@property(nonatomic, strong) NSSearchField* searchField;
@property(nonatomic, strong, nullable) NSView* insertionIndicator;
@property(nonatomic, assign) NSUInteger insertionLocation;
@property(nonatomic, weak) BSTabSearchMenuHelper* helper;
- (nullable NSTextView*)activeFieldEditor;
- (void)resizeSearchFieldToMenuWindow;
- (void)updateInsertionIndicator;
- (void)hideInsertionIndicator;
@end

@implementation BSTabSearchHeaderView

- (NSTextView*)activeFieldEditor {
  NSSearchField* field = self.searchField;
  NSText* editor = field.currentEditor;
  if (![editor isKindOfClass:[NSTextView class]] ||
      field.window.firstResponder != editor) {
    return nil;
  }
  return (NSTextView*)editor;
}

+ (instancetype)headerWithWidth:(CGFloat)width helper:(BSTabSearchMenuHelper*)helper {
  // Give the search pill a balanced 5pt horizontal / 2pt vertical frame.
  // The menu contributes its own outer chrome, so this keeps the field roomy
  // without making the header feel detached from the results below it.
  const CGFloat kHeight =
      kTabSearchFieldHeight + kTabSearchVerticalInset * 2;
  BSTabSearchHeaderView* header =
      [[self alloc] initWithFrame:NSMakeRect(0, 0, width, kHeight)];
  header.helper = helper;
  header.autoresizingMask = NSViewWidthSizable;

  NSSearchField* field = [[NSSearchField alloc]
      initWithFrame:NSMakeRect(kTabSearchHorizontalInset,
                                kTabSearchVerticalInset,
                                MAX(0, width -
                                           kTabSearchHorizontalInset * 2),
                                kTabSearchFieldHeight)];
  field.font = [NSFont systemFontOfSize:13];
  field.placeholderAttributedString = [[NSAttributedString alloc]
      initWithString:@"Search tabs (⇧⌘A)…"
          attributes:@{
            NSFontAttributeName : field.font,
            NSForegroundColorAttributeName : NSColor.placeholderTextColor,
          }];
  field.bezelStyle = NSTextFieldRoundedBezel;
  field.recentsAutosaveName = nil;
  field.delegate = (id<NSSearchFieldDelegate>)helper;
  // The blue focus ring inside an NSMenu reads as visual noise; the
  // soft pill bezel alone is enough.
  field.focusRingType = NSFocusRingTypeNone;
  if ([field.cell isKindOfClass:[NSSearchFieldCell class]]) {
    NSSearchFieldCell* cell = (NSSearchFieldCell*)field.cell;
    cell.focusRingType = NSFocusRingTypeNone;
    // Strip the magnifier glyph on the leading edge — the placeholder
    // copy already says "Search tabs", and the field reads cleaner
    // without the extra chrome.
    [cell.searchButtonCell setImage:nil];
    [cell.searchButtonCell setAlternateImage:nil];
    [cell setSearchButtonCell:nil];
  }
  field.autoresizingMask = NSViewWidthSizable;
  [header addSubview:field];
  header.searchField = field;

  // NSMenu may keep its window non-key even while routing keystrokes to the
  // search model. A plain view gives us a caret whose visibility is completely
  // independent of AppKit's field-editor and key-window heuristics.
  NSView* indicator = [[BSTabSearchCaretView alloc] initWithFrame:NSZeroRect];
  indicator.hidden = YES;
  header.insertionIndicator = indicator;
  return header;
}

- (void)resizeSearchFieldToMenuWindow {
  NSWindow* window = self.window;
  NSView* contentView = window.contentView;
  if (!window || !contentView || !self.searchField) return;

  NSRect frameInContent = [self convertRect:self.bounds toView:contentView];
  CGFloat availableWidth =
      NSWidth(contentView.bounds) - NSMinX(frameInContent);
  if (availableWidth <= 0) return;

  NSRect headerFrame = self.frame;
  headerFrame.size.width = availableWidth;
  self.frame = headerFrame;

  NSRect fieldFrame = self.searchField.frame;
  fieldFrame.origin.x = kTabSearchHorizontalInset;
  fieldFrame.size.width =
      MAX(0, availableWidth - kTabSearchHorizontalInset * 2);
  self.searchField.frame = fieldFrame;
  [self updateInsertionIndicator];
}

- (void)updateInsertionIndicator {
  NSView* indicator = self.insertionIndicator;
  NSSearchField* field = self.searchField;
  NSTextView* editor = [self activeFieldEditor];
  NSRange selection = editor
                          ? editor.selectedRange
                          : NSMakeRange(MIN(self.insertionLocation,
                                            field.stringValue.length),
                                        0);
  if (!indicator || selection.location == NSNotFound ||
      selection.length > 0 || !field.window) {
    indicator.hidden = YES;
    return;
  }

  NSString* text = editor ? editor.string : field.stringValue;
  NSUInteger textLength = text.length;
  NSUInteger location = MIN(selection.location, textLength);
  self.insertionLocation = location;
  CGFloat caretX = 0;
  CGFloat caretHeight = 16.0;

  if (editor) {
    // The field editor belongs to the menu window rather than the search
    // field. Ask it for the real insertion geometry in screen coordinates,
    // then project that point back into the search field.
    BOOL atEnd = location == textLength;
    NSRange geometryRange = NSMakeRange(location, 0);
    if (textLength > 0) {
      geometryRange = atEnd ? NSMakeRange(textLength - 1, 1)
                            : NSMakeRange(location, 1);
    }
    NSRect screenRect =
        [editor firstRectForCharacterRange:geometryRange actualRange:NULL];
    NSRect windowRect = [field.window convertRectFromScreen:screenRect];
    NSRect localRect = [field convertRect:windowRect fromView:nil];
    caretX = atEnd && textLength > 0 ? NSMaxX(localRect)
                                     : NSMinX(localRect);
    caretHeight = MIN(MAX(NSHeight(localRect), 14.0),
                      MAX(14.0, NSHeight(field.bounds) - 8.0));
    editor.insertionPointColor = NSColor.clearColor;
  } else {
    // NSMenu can retain keyboard ownership and decline to create a field
    // editor. The query still receives keystrokes through our event monitor,
    // so derive the caret position from the field's own text geometry.
    NSRect textRect = [field.cell titleRectForBounds:field.bounds];
    NSString* prefix = [text substringToIndex:location];
    NSFont* font = field.font ?: [NSFont systemFontOfSize:13];
    CGFloat prefixWidth =
        ceil([prefix sizeWithAttributes:@{NSFontAttributeName : font}].width);
    caretX = NSMinX(textRect) + prefixWidth;
    caretHeight = MIN(16.0, MAX(14.0, NSHeight(textRect)));
  }

  CGFloat scale = MAX(1.0, field.window.backingScaleFactor);
  CGFloat minimumX = 6.0;
  CGFloat maximumX = MAX(minimumX, NSWidth(field.bounds) - 22.0);
  caretX = MIN(MAX(caretX, minimumX), maximumX);
  caretX = round(caretX * scale) / scale;
  CGFloat caretY = round(((NSHeight(field.bounds) - caretHeight) / 2.0) *
                         scale) /
                   scale;

  // The field editor is installed as a separate window-level view and can
  // cover subviews of NSSearchField. Put the caret at the top of the menu's
  // content hierarchy so it stays visible over both the cell and editor.
  NSView* overlayContainer = field.window.contentView;
  [indicator removeFromSuperview];
  [overlayContainer addSubview:indicator
                    positioned:NSWindowAbove
                    relativeTo:nil];
  NSRect caretInField = NSMakeRect(caretX, caretY, 2.0, caretHeight);
  indicator.frame = [field convertRect:caretInField toView:overlayContainer];
  indicator.hidden = NO;
}

- (void)hideInsertionIndicator {
  self.insertionIndicator.hidden = YES;
}

@end

@implementation BSTabSearchTabItemView

+ (instancetype)itemViewWithEntry:(BSTabSearchEntry*)entry
                            width:(CGFloat)width
                           helper:(BSTabSearchMenuHelper*)helper {
  NSString* title = entry.title.length > 0
                        ? entry.title
                        : (entry.host.length > 0 ? entry.host : entry.url);
  return [self itemViewWithTitle:title
                           image:entry.favicon ?: FallbackFaviconImage()
                           width:width
                          helper:helper];
}

+ (instancetype)itemViewWithTitle:(NSString*)displayTitle
                            image:(NSImage*)image
                            width:(CGFloat)width
                           helper:(BSTabSearchMenuHelper*)helper {
  BSTabSearchTabItemView* view =
      [[self alloc] initWithFrame:NSMakeRect(0, 0, width, kTabRowHeight)];
  view.helper = helper;
  view.wantsLayer = YES;
  view.autoresizingMask = NSViewWidthSizable;

  // A 21pt selection capsule inside a 24pt row gives the title and icon a
  // true optical center while preserving the compact density of a macOS menu.
  CALayer* hl = [CALayer layer];
  hl.cornerRadius = 5.0;
  if (@available(macOS 10.15, *)) {
    hl.cornerCurve = kCACornerCurveContinuous;
  }
  hl.backgroundColor = [NSColor.clearColor CGColor];
  hl.actions = @{ @"backgroundColor" : [NSNull null] };
  hl.frame = NSInsetRect(view.bounds, kTabRowSelectionHorizontalInset,
                         kTabRowSelectionVerticalInset);
  hl.autoresizingMask = kCALayerWidthSizable | kCALayerHeightSizable;
  [view.layer addSublayer:hl];
  view.highlightLayer = hl;

  // Favicon (16pt, leading).
  NSImageView* iconView = [[NSImageView alloc]
      initWithFrame:NSMakeRect(kTabRowLeadingInset,
                               (kTabRowHeight - kTabRowIconSize) / 2.0,
                               kTabRowIconSize, kTabRowIconSize)];
  iconView.imageScaling = NSImageScaleProportionallyUpOrDown;
  iconView.image = image;
  if (iconView.image.isTemplate) {
    iconView.contentTintColor = NSColor.tertiaryLabelColor;
  }
  [view addSubview:iconView];
  view.iconView = iconView;

  // Title fills middle.
  const CGFloat titleX = kTabRowLeadingInset + kTabRowIconSize +
                         kTabRowIconTextGap;
  NSTextField* title = [NSTextField labelWithString:displayTitle ?: @""];
  title.font = [NSFont menuFontOfSize:0];
  title.textColor = NSColor.labelColor;
  title.lineBreakMode = NSLineBreakByTruncatingTail;
  title.cell.usesSingleLineMode = YES;
  title.alignment = NSTextAlignmentLeft;
  [title sizeToFit];
  CGFloat titleHeight = ceil(NSHeight(title.frame));
  title.frame = NSMakeRect(
      titleX, round((kTabRowHeight - titleHeight) / 2.0),
      MAX(0, width - titleX - kTabRowTrailingInset), titleHeight);
  title.autoresizingMask = NSViewWidthSizable;
  [view addSubview:title];
  view.titleLabel = title;

  return view;
}

- (void)installSubmenuArrow {
  if (self.submenuArrowView) return;
  const CGFloat arrowWidth = 7.0;
  const CGFloat arrowHeight = 11.0;
  const CGFloat arrowX = NSWidth(self.bounds) - kTabRowTrailingInset - arrowWidth;
  NSImageView* arrow = [[NSImageView alloc]
      initWithFrame:NSMakeRect(arrowX,
                               round((kTabRowHeight - arrowHeight) / 2.0),
                               arrowWidth, arrowHeight)];
  arrow.imageScaling = NSImageScaleProportionallyUpOrDown;
  arrow.image = SystemSymbolImage(@"chevron.right");
  arrow.contentTintColor = NSColor.tertiaryLabelColor;
  arrow.autoresizingMask = NSViewMinXMargin;
  [self addSubview:arrow];
  self.submenuArrowView = arrow;

  NSRect titleFrame = self.titleLabel.frame;
  titleFrame.size.width =
      MAX(0, arrowX - kTabRowIconTextGap - NSMinX(titleFrame));
  self.titleLabel.frame = titleFrame;
}

- (void)setHighlighted:(BOOL)highlighted {
  if (_highlighted == highlighted) return;
  _highlighted = highlighted;
  [self updateHighlightAppearance];
}

- (void)setSubmenuParentHighlighted:(BOOL)submenuParentHighlighted {
  if (_submenuParentHighlighted == submenuParentHighlighted) return;
  _submenuParentHighlighted = submenuParentHighlighted;
  [self updateHighlightAppearance];
}

- (void)updateHighlightAppearance {
  if (self.highlighted) {
    self.highlightLayer.backgroundColor = NSColor.controlAccentColor.CGColor;
    self.titleLabel.textColor = NSColor.alternateSelectedControlTextColor;
    self.submenuArrowView.contentTintColor =
        NSColor.alternateSelectedControlTextColor;
  } else if (self.submenuParentHighlighted) {
    self.highlightLayer.backgroundColor =
        [NSColor.controlAccentColor colorWithAlphaComponent:0.24].CGColor;
    self.titleLabel.textColor = NSColor.unemphasizedSelectedTextColor;
    self.submenuArrowView.contentTintColor =
        NSColor.unemphasizedSelectedTextColor;
  } else {
    self.highlightLayer.backgroundColor = [NSColor.clearColor CGColor];
    self.titleLabel.textColor = NSColor.labelColor;
    self.submenuArrowView.contentTintColor = NSColor.tertiaryLabelColor;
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

- (void)mouseEntered:(NSEvent*)event {
  [self.helper selectTabItem:self.enclosingItem];
}

- (void)mouseUp:(NSEvent*)event {
  // Drag-out cancels the click — only commit if the cursor is still
  // inside the row, matching standard menu-item behavior.
  NSPoint local = [self convertPoint:event.locationInWindow fromView:nil];
  if (!NSPointInRect(local, self.bounds)) return;
  NSMenuItem* item = self.enclosingItem;
  NSMenu* menu = item.menu;
  if (TabSearchItemHasManagedSubmenu(item)) {
    [self.helper showSubmenuPreviewForItem:item];
    return;
  }
  if (item.target && item.action) {
    // Fire the action FIRST so the helper records the selectedTabId,
    // then end the menu's tracking session — that way ShowMenuImpl's
    // post-tracking outTabId read sees the value.
    #pragma clang diagnostic push
    #pragma clang diagnostic ignored "-Warc-performSelector-leaks"
    [item.target performSelector:item.action withObject:item];
    #pragma clang diagnostic pop
  }
  [menu cancelTrackingWithoutAnimation];
}

@end

@implementation BSTabSearchSubmenuRowView

+ (instancetype)rowWithMenuItem:(NSMenuItem*)item
                          frame:(NSRect)frame
                         helper:(BSTabSearchMenuHelper*)helper {
  BSTabSearchSubmenuRowView* row =
      [[BSTabSearchSubmenuRowView alloc] initWithFrame:frame];
  row.menuItem = item;
  row.helper = helper;
  row.wantsLayer = YES;
  row.autoresizingMask = NSViewWidthSizable;

  CALayer* highlight = [CALayer layer];
  highlight.cornerRadius = 5.0;
  if (@available(macOS 10.15, *)) {
    highlight.cornerCurve = kCACornerCurveContinuous;
  }
  highlight.backgroundColor = NSColor.clearColor.CGColor;
  highlight.actions = @{ @"backgroundColor" : [NSNull null] };
  highlight.frame = NSInsetRect(row.bounds, kTabRowSelectionHorizontalInset,
                                kTabRowSelectionVerticalInset);
  highlight.autoresizingMask = kCALayerWidthSizable | kCALayerHeightSizable;
  [row.layer addSublayer:highlight];
  row.highlightLayer = highlight;

  NSImageView* icon = [[NSImageView alloc]
      initWithFrame:NSMakeRect(kTabRowLeadingInset,
                               (NSHeight(frame) - kTabRowIconSize) / 2.0,
                               kTabRowIconSize, kTabRowIconSize)];
  icon.imageScaling = NSImageScaleProportionallyUpOrDown;
  icon.image = item.image ?: FallbackFaviconImage();
  if (icon.image.isTemplate) icon.contentTintColor = NSColor.tertiaryLabelColor;
  [row addSubview:icon];
  row.iconView = icon;

  CGFloat titleX =
      kTabRowLeadingInset + kTabRowIconSize + kTabRowIconTextGap;
  NSTextField* title = [NSTextField labelWithString:item.title ?: @""];
  title.font = [NSFont menuFontOfSize:0];
  title.textColor = NSColor.labelColor;
  title.lineBreakMode = NSLineBreakByTruncatingTail;
  title.cell.usesSingleLineMode = YES;
  [title sizeToFit];
  CGFloat titleHeight = ceil(NSHeight(title.frame));
  title.frame = NSMakeRect(
      titleX, round((NSHeight(frame) - titleHeight) / 2.0),
      MAX(0, NSWidth(frame) - titleX - kTabRowTrailingInset), titleHeight);
  title.autoresizingMask = NSViewWidthSizable;
  [row addSubview:title];
  row.titleLabel = title;
  return row;
}

- (void)setHighlighted:(BOOL)highlighted {
  if (_highlighted == highlighted) return;
  _highlighted = highlighted;
  self.highlightLayer.backgroundColor =
      highlighted ? NSColor.controlAccentColor.CGColor
                  : NSColor.clearColor.CGColor;
  self.titleLabel.textColor =
      highlighted ? NSColor.alternateSelectedControlTextColor
                  : NSColor.labelColor;
  if (self.iconView.image.isTemplate) {
    self.iconView.contentTintColor =
        highlighted ? NSColor.alternateSelectedControlTextColor
                    : NSColor.tertiaryLabelColor;
  }
}

- (void)updateTrackingAreas {
  [super updateTrackingAreas];
  if (self.trackingArea) [self removeTrackingArea:self.trackingArea];
  self.trackingArea = [[NSTrackingArea alloc]
      initWithRect:NSZeroRect
           options:NSTrackingActiveAlways | NSTrackingMouseEnteredAndExited |
                   NSTrackingInVisibleRect
             owner:self
          userInfo:nil];
  [self addTrackingArea:self.trackingArea];
}

- (void)mouseEntered:(NSEvent*)event {
  [self.helper hoverSubmenuItem:self.menuItem];
}

- (void)mouseExited:(NSEvent*)event {
  [self.helper clearHoveredSubmenuItem:self.menuItem];
}

- (void)mouseUp:(NSEvent*)event {
  NSPoint local = [self convertPoint:event.locationInWindow fromView:nil];
  if (!NSPointInRect(local, self.bounds)) return;
  [self.helper activateSubmenuItem:self.menuItem];
}

@end

@implementation BSTabSearchMenuHelper

- (void)updateRootHighlightAppearance {
  BOOL previewVisible = self.submenuPreviewPanel.isVisible;
  for (NSMenuItem* candidate in self.navigableItems) {
    BSTabSearchTabItemView* view =
        [candidate.view isKindOfClass:[BSTabSearchTabItemView class]]
            ? (BSTabSearchTabItemView*)candidate.view
            : nil;
    BOOL isSelected = candidate == self.selectedTabItem;
    BOOL isPreviewParent =
        previewVisible && candidate == self.previewedSubmenuParent;
    // A visible child panel is only a preview until Right Arrow transfers
    // keyboard ownership into it. Keep the root row strongly selected during
    // that passive preview; use the secondary parent treatment only while a
    // child row owns the active selection.
    BOOL childOwnsSelection = isPreviewParent && self.submenuEntered;
    view.highlighted = isSelected && !childOwnsSelection;
    view.submenuParentHighlighted = isSelected && childOwnsSelection;
  }
}

- (void)updateSubmenuHighlightAppearance {
  NSMenuItem* highlightedItem =
      self.submenuEntered ? self.selectedSubmenuItem : self.hoveredSubmenuItem;
  for (BSTabSearchSubmenuRowView* row in self.submenuRowViews) {
    row.highlighted = row.menuItem == highlightedItem;
    if (self.submenuEntered && row.highlighted) {
      [row scrollRectToVisible:row.bounds];
    }
  }
}

- (void)selectTabItem:(NSMenuItem*)item {
  BOOL hasHighlightableRowView =
      item && [item.view isKindOfClass:[BSTabSearchTabItemView class]];
  if (item && (item.hidden || !item.enabled ||
               !hasHighlightableRowView)) {
    item = nil;
  }
  if (item != self.previewedSubmenuParent) [self hideSubmenuPreview];
  self.submenuEntered = NO;
  self.selectedSubmenuItem = nil;
  self.hoveredSubmenuItem = nil;
  [self updateSubmenuHighlightAppearance];
  self.selectedTabItem = item;
  [self updateRootHighlightAppearance];
  NSUInteger rootIndexValue =
      item ? [self.navigableItems indexOfObjectIdenticalTo:item] : NSNotFound;
  NSInteger rootIndex =
      rootIndexValue == NSNotFound ? -1 : (NSInteger)rootIndexValue;
  TabSearchDebugLog([NSString
      stringWithFormat:@"select-root kind=%@ rootIndex=%ld preview=%d pending=%d window=%d mode=%@",
                       TabSearchDebugItemKind(item), (long)rootIndex,
                       self.submenuPreviewPanel != nil,
                       self.pendingSubmenuItem != nil, item.view.window != nil,
                       NSRunLoop.currentRunLoop.currentMode ?: @"none"]);
  if (TabSearchItemHasManagedSubmenu(item)) {
    [self scheduleSubmenuRevealForItem:item];
  } else if (item != self.pendingSubmenuItem) {
    [self cancelPendingSubmenuReveal];
  }
  if (!self.previewHandler) return;
  id payload = item
                   ? objc_getAssociatedObject(item, kTabSearchMenuPayloadKey)
                   : nil;
  self.previewHandler([payload isKindOfClass:[NSNumber class]]
                          ? (NSNumber*)payload
                          : nil);
}

- (void)selectFirstVisibleTabItem {
  for (NSMenuItem* item in self.navigableItems) {
    if (!item.hidden && item.enabled) {
      [self selectTabItem:item];
      return;
    }
  }
  [self selectTabItem:nil];
}

- (void)moveTabSelectionByDelta:(NSInteger)delta {
  if (self.submenuEntered) {
    [self moveSubmenuSelectionByDelta:delta];
    return;
  }
  NSMutableArray<NSMenuItem*>* visibleItems = [NSMutableArray array];
  for (NSMenuItem* item in self.navigableItems) {
    if (!item.hidden && item.enabled) [visibleItems addObject:item];
  }
  if (visibleItems.count == 0) {
    [self selectTabItem:nil];
    return;
  }
  NSUInteger current = [visibleItems indexOfObjectIdenticalTo:self.selectedTabItem];
  NSInteger next = 0;
  if (current == NSNotFound) {
    next = delta < 0 ? (NSInteger)visibleItems.count - 1 : 0;
  } else {
    next = ((NSInteger)current + delta + (NSInteger)visibleItems.count) %
           (NSInteger)visibleItems.count;
  }
  TabSearchDebugLog([NSString
      stringWithFormat:@"move-root delta=%ld current=%ld next=%ld count=%lu",
                       (long)delta,
                       current == NSNotFound ? -1 : (long)current, (long)next,
                       (unsigned long)visibleItems.count]);
  [self selectTabItem:visibleItems[(NSUInteger)next]];
}

- (BOOL)activateSelectedTab {
  if (self.submenuEntered) return [self activateSelectedSubmenuItem];
  NSMenuItem* item = self.selectedTabItem;
  if (TabSearchItemHasManagedSubmenu(item)) return NO;
  if (!item || item.hidden || !item.enabled || !item.target || !item.action) {
    return NO;
  }
  #pragma clang diagnostic push
  #pragma clang diagnostic ignored "-Warc-performSelector-leaks"
  [item.target performSelector:item.action withObject:item];
  #pragma clang diagnostic pop
  [item.menu cancelTrackingWithoutAnimation];
  return YES;
}

- (void)selectSubmenuItem:(NSMenuItem*)item {
  if (!item || ![self.displayedSubmenuItems containsObject:item] ||
      !item.enabled) {
    item = nil;
  }
  self.selectedSubmenuItem = item;
  [self updateRootHighlightAppearance];
  [self updateSubmenuHighlightAppearance];
  NSUInteger index = item
                         ? [self.displayedSubmenuItems
                               indexOfObjectIdenticalTo:item]
                         : NSNotFound;
  TabSearchDebugLog([NSString
      stringWithFormat:@"select-child index=%ld entered=%d",
                       index == NSNotFound ? -1 : (long)index,
                       self.submenuEntered]);
  if (!self.previewHandler) return;
  id payload = item
                   ? objc_getAssociatedObject(item, kTabSearchMenuPayloadKey)
                   : nil;
  self.previewHandler([payload isKindOfClass:[NSNumber class]]
                          ? (NSNumber*)payload
                          : nil);
}

- (void)hoverSubmenuItem:(NSMenuItem*)item {
  if (!item || ![self.displayedSubmenuItems containsObject:item] ||
      !item.enabled) {
    return;
  }
  // Pointer movement may change the active child row once keyboard ownership
  // has explicitly entered the submenu. During a passive preview, however,
  // hover is visual-only and must not make Up/Down/Enter target the child.
  if (self.submenuEntered) {
    self.hoveredSubmenuItem = nil;
    if (self.selectedSubmenuItem == item) return;
    [self selectSubmenuItem:item];
    return;
  }
  if (self.hoveredSubmenuItem == item) return;
  self.hoveredSubmenuItem = item;
  [self updateSubmenuHighlightAppearance];
  NSUInteger index =
      [self.displayedSubmenuItems indexOfObjectIdenticalTo:item];
  TabSearchDebugLog([NSString
      stringWithFormat:@"hover-child index=%ld entered=0",
                       index == NSNotFound ? -1 : (long)index]);
  if (!self.previewHandler) return;
  id payload = objc_getAssociatedObject(item, kTabSearchMenuPayloadKey);
  self.previewHandler([payload isKindOfClass:[NSNumber class]]
                          ? (NSNumber*)payload
                          : nil);
}

- (void)clearHoveredSubmenuItem:(NSMenuItem*)item {
  if (self.submenuEntered || !self.hoveredSubmenuItem ||
      (item && self.hoveredSubmenuItem != item)) {
    return;
  }
  self.hoveredSubmenuItem = nil;
  [self updateSubmenuHighlightAppearance];
  if (self.previewHandler) self.previewHandler(nil);
}

- (NSMenuItem*)submenuItemAtScreenPoint:(NSPoint)screenPoint {
  NSPanel* panel = self.submenuPreviewPanel;
  NSView* contentView = panel.contentView;
  if (!panel.isVisible || !contentView) return nil;
  NSPoint windowPoint = [panel convertPointFromScreen:screenPoint];
  if (!NSPointInRect(windowPoint, contentView.bounds)) return nil;
  NSView* hitView = [contentView hitTest:windowPoint];
  while (hitView && hitView != contentView) {
    if ([hitView isKindOfClass:[BSTabSearchSubmenuRowView class]]) {
      return ((BSTabSearchSubmenuRowView*)hitView).menuItem;
    }
    hitView = hitView.superview;
  }
  return nil;
}

- (void)updateSubmenuHoverAtScreenPoint:(NSPoint)screenPoint {
  NSMenuItem* item = [self submenuItemAtScreenPoint:screenPoint];
  if (item) {
    [self hoverSubmenuItem:item];
  } else {
    [self clearHoveredSubmenuItem:nil];
  }
}

- (void)startSubmenuPointerTracking {
  [self stopSubmenuPointerTracking];
  self.submenuPointerTrackingTimer =
      [NSTimer timerWithTimeInterval:(1.0 / 60.0)
                              target:self
                            selector:@selector(pollSubmenuPointer:)
                            userInfo:nil
                             repeats:YES];
  [[NSRunLoop currentRunLoop] addTimer:self.submenuPointerTrackingTimer
                               forMode:NSEventTrackingRunLoopMode];
  [[NSRunLoop currentRunLoop] addTimer:self.submenuPointerTrackingTimer
                               forMode:NSDefaultRunLoopMode];
  [self pollSubmenuPointer:self.submenuPointerTrackingTimer];
  TabSearchDebugLog(@"submenu-pointer-tracking started");
}

- (void)stopSubmenuPointerTracking {
  if (!self.submenuPointerTrackingTimer) return;
  [self.submenuPointerTrackingTimer invalidate];
  self.submenuPointerTrackingTimer = nil;
  TabSearchDebugLog(@"submenu-pointer-tracking stopped");
}

- (void)pollSubmenuPointer:(NSTimer*)timer {
  if (timer != self.submenuPointerTrackingTimer ||
      !self.submenuPreviewPanel.isVisible) {
    return;
  }
  [self updateSubmenuHoverAtScreenPoint:NSEvent.mouseLocation];
}

- (BOOL)activateSubmenuItemAtScreenPoint:(NSPoint)screenPoint {
  NSMenuItem* item = [self submenuItemAtScreenPoint:screenPoint];
  return item ? [self activateSubmenuItem:item] : NO;
}

- (void)moveSubmenuSelectionByDelta:(NSInteger)delta {
  if (!self.submenuEntered || self.displayedSubmenuItems.count == 0) return;
  NSMutableArray<NSMenuItem*>* enabledItems = [NSMutableArray array];
  for (NSMenuItem* item in self.displayedSubmenuItems) {
    if (item.enabled) [enabledItems addObject:item];
  }
  if (enabledItems.count == 0) return;
  NSUInteger current =
      [enabledItems indexOfObjectIdenticalTo:self.selectedSubmenuItem];
  NSInteger next = current == NSNotFound
                       ? (delta < 0 ? (NSInteger)enabledItems.count - 1 : 0)
                       : ((NSInteger)current + delta +
                          (NSInteger)enabledItems.count) %
                             (NSInteger)enabledItems.count;
  TabSearchDebugLog([NSString
      stringWithFormat:@"move-child delta=%ld current=%ld next=%ld count=%lu",
                       (long)delta,
                       current == NSNotFound ? -1 : (long)current, (long)next,
                       (unsigned long)enabledItems.count]);
  [self selectSubmenuItem:enabledItems[(NSUInteger)next]];
}

- (BOOL)activateSubmenuItem:(NSMenuItem*)item {
  if (!item || ![self.displayedSubmenuItems containsObject:item] ||
      !item.enabled || !item.target || !item.action) {
    return NO;
  }
  TabSearchDebugLog([NSString
      stringWithFormat:@"activate-child kind=%@",
                       TabSearchDebugItemKind(item)]);
  #pragma clang diagnostic push
  #pragma clang diagnostic ignored "-Warc-performSelector-leaks"
  [item.target performSelector:item.action withObject:item];
  #pragma clang diagnostic pop
  [self.rootMenu cancelTrackingWithoutAnimation];
  return YES;
}

- (BOOL)activateSelectedSubmenuItem {
  if (!self.submenuEntered) return NO;
  return [self activateSubmenuItem:self.selectedSubmenuItem];
}

- (BOOL)openSelectedSubmenu {
  return [self openSubmenuForItem:self.selectedTabItem];
}

- (void)scheduleSubmenuRevealForItem:(NSMenuItem*)item {
  if (!TabSearchItemHasManagedSubmenu(item) || item.hidden || !item.enabled ||
      self.pendingSubmenuItem == item) {
    return;
  }
  [self cancelPendingSubmenuReveal];
  self.pendingSubmenuItem = item;
  TabSearchDebugLog([NSString
      stringWithFormat:@"schedule-submenu-reveal delayMs=%.0f selected=%@",
                       kTabSearchSubmenuRevealDelay * 1000.0,
                       TabSearchDebugItemKind(self.selectedTabItem)]);
  [self performSelector:@selector(revealPendingSubmenu)
             withObject:nil
             afterDelay:kTabSearchSubmenuRevealDelay
                inModes:@[ NSEventTrackingRunLoopMode,
                            NSDefaultRunLoopMode ]];
}

- (void)cancelPendingSubmenuReveal {
  if (!self.pendingSubmenuItem) return;
  [NSObject cancelPreviousPerformRequestsWithTarget:self
                                           selector:@selector(revealPendingSubmenu)
                                             object:nil];
  self.pendingSubmenuItem = nil;
}

- (void)revealPendingSubmenu {
  NSMenuItem* item = self.pendingSubmenuItem;
  self.pendingSubmenuItem = nil;
  if (!item || item != self.selectedTabItem || self.submenuEntered) return;
  TabSearchDebugLog(@"reveal-pending-submenu");
  [self showSubmenuPreviewForItem:item];
}

- (void)showSubmenuPreviewForItem:(NSMenuItem*)item {
  if (self.previewedSubmenuParent == item &&
      self.submenuPreviewPanel.isVisible) {
    return;
  }
  [self hideSubmenuPreview];

  NSArray<NSMenuItem*>* submenuItems = TabSearchSubmenuItems(item);
  NSView* rowView = item.view;
  NSWindow* rootMenuWindow = rowView.window;
  if (submenuItems.count == 0 || !rootMenuWindow) return;

  NSRect rowWindowRect = [rowView convertRect:rowView.bounds toView:nil];
  NSRect rowScreenRect =
      [rootMenuWindow convertRectToScreen:rowWindowRect];
  NSScreen* screen = rootMenuWindow.screen ?: NSScreen.mainScreen;
  NSRect visibleFrame = screen.visibleFrame;
  const CGFloat rowHeight = kTabRowHeight;
  const CGFloat verticalInset = 5.0;
  CGFloat measuredContentWidth = 0;
  for (NSMenuItem* submenuItem in submenuItems) {
    NSSize titleSize = [(submenuItem.title ?: @"")
        sizeWithAttributes:@{
          NSFontAttributeName : [NSFont menuFontOfSize:0],
        }];
    CGFloat titleWidth = ceil(titleSize.width);
    CGFloat rowWidth = kTabRowLeadingInset + kTabRowIconSize +
                       kTabRowIconTextGap + titleWidth +
                       kTabRowTrailingInset;
    measuredContentWidth = MAX(measuredContentWidth, rowWidth);
  }
  CGFloat menuWidth = MAX(180.0, measuredContentWidth + 12.0);
  CGFloat previewRowHeight = rowHeight;
  CGFloat contentHeight =
      verticalInset * 2 + submenuItems.count * previewRowHeight;
  CGFloat menuHeight =
      MIN(contentHeight, MAX(rowHeight + verticalInset * 2,
                             NSHeight(visibleFrame) -
                                 kTabSearchSubmenuShadowInset * 2 - 16.0));
  CGFloat panelWidth = menuWidth + kTabSearchSubmenuShadowInset * 2;
  CGFloat panelHeight = menuHeight + kTabSearchSubmenuShadowInset * 2;

  NSPanel* panel = [[NSPanel alloc]
      initWithContentRect:NSMakeRect(0, 0, panelWidth, panelHeight)
                styleMask:NSWindowStyleMaskBorderless |
                          NSWindowStyleMaskNonactivatingPanel
                  backing:NSBackingStoreBuffered
                    defer:NO];
  panel.opaque = NO;
  panel.backgroundColor = NSColor.clearColor;
  panel.appearance = rootMenuWindow.appearance;
  // Keep the WindowServer shadow disabled: it follows the rectangular panel
  // surface. The rounded content view below owns an explicit shadow path.
  panel.hasShadow = NO;
  panel.level = NSPopUpMenuWindowLevel;
  panel.ignoresMouseEvents = NO;
  panel.acceptsMouseMovedEvents = YES;
  panel.hidesOnDeactivate = YES;
  panel.releasedWhenClosed = NO;
  panel.collectionBehavior = NSWindowCollectionBehaviorTransient |
                             NSWindowCollectionBehaviorIgnoresCycle |
                             NSWindowCollectionBehaviorFullScreenAuxiliary;

  BSTabSearchSubmenuPanelContentView* panelContent =
      [[BSTabSearchSubmenuPanelContentView alloc]
          initWithFrame:NSMakeRect(0, 0, panelWidth, panelHeight)];
  panelContent.wantsLayer = YES;
  panelContent.layer.backgroundColor = NSColor.clearColor.CGColor;

  NSRect menuFrame = NSMakeRect(kTabSearchSubmenuShadowInset,
                                kTabSearchSubmenuShadowInset, menuWidth,
                                menuHeight);
  panelContent.interactiveFrame = menuFrame;
  panelContent.shadowFrame = menuFrame;
  panelContent.shadowCornerRadius = kTabSearchSubmenuCornerRadius;
  NSView* menuHost = [[NSView alloc] initWithFrame:menuFrame];
  [panelContent addSubview:menuHost];

  NSVisualEffectView* background = [[NSVisualEffectView alloc]
      initWithFrame:menuHost.bounds];
  background.material = NSVisualEffectMaterialMenu;
  background.blendingMode = NSVisualEffectBlendingModeBehindWindow;
  background.state = NSVisualEffectStateActive;
  background.wantsLayer = YES;
  background.layer.cornerRadius = kTabSearchSubmenuCornerRadius;
  if (@available(macOS 10.15, *)) {
    background.layer.cornerCurve = kCACornerCurveContinuous;
  }
  background.layer.masksToBounds = YES;
  [menuHost addSubview:background];

  NSScrollView* scrollView = [[NSScrollView alloc] initWithFrame:background.bounds];
  scrollView.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
  scrollView.borderType = NSNoBorder;
  scrollView.drawsBackground = NO;
  // The transparent panel padding only exists to make room for the shadow.
  // Scrolling is determined by the visible menu viewport inside that padding.
  scrollView.hasVerticalScroller = contentHeight > menuHeight;
  scrollView.autohidesScrollers = YES;
  scrollView.scrollerStyle = NSScrollerStyleOverlay;
  BSTabSearchFlippedView* documentView = [[BSTabSearchFlippedView alloc]
      initWithFrame:NSMakeRect(0, 0, menuWidth, contentHeight)];

  self.submenuRowViews =
      [NSMutableArray arrayWithCapacity:submenuItems.count];
  self.displayedSubmenuItems = submenuItems;
  for (NSUInteger index = 0; index < submenuItems.count; index++) {
    NSMenuItem* submenuItem = submenuItems[index];
    CGFloat rowY = verticalInset + (CGFloat)index * previewRowHeight;
    BSTabSearchSubmenuRowView* row = [BSTabSearchSubmenuRowView
        rowWithMenuItem:submenuItem
                  frame:NSMakeRect(0, rowY, menuWidth, previewRowHeight)
                 helper:self];
    [documentView addSubview:row];
    [self.submenuRowViews addObject:row];
  }
  scrollView.documentView = documentView;
  [background addSubview:scrollView];
  panel.contentView = panelContent;

  CGFloat menuX = NSMaxX(rowScreenRect) - 4.0;
  if (menuX + menuWidth + kTabSearchSubmenuShadowInset >
      NSMaxX(visibleFrame) - 4.0) {
    menuX = NSMinX(rowScreenRect) - menuWidth + 4.0;
  }
  menuX = MAX(NSMinX(visibleFrame) + kTabSearchSubmenuShadowInset + 4.0,
              MIN(menuX, NSMaxX(visibleFrame) - menuWidth -
                             kTabSearchSubmenuShadowInset - 4.0));
  CGFloat menuY = NSMaxY(rowScreenRect) + 5.0 - menuHeight;
  menuY = MAX(NSMinY(visibleFrame) + kTabSearchSubmenuShadowInset + 4.0,
              MIN(menuY, NSMaxY(visibleFrame) - menuHeight -
                             kTabSearchSubmenuShadowInset - 4.0));
  CGFloat panelX = menuX - kTabSearchSubmenuShadowInset;
  CGFloat panelY = menuY - kTabSearchSubmenuShadowInset;
  [panel setFrameOrigin:NSMakePoint(round(panelX), round(panelY))];

  self.previewedSubmenuParent = item;
  self.submenuPreviewPanel = panel;
  [rootMenuWindow addChildWindow:panel ordered:NSWindowAbove];
  [self startSubmenuPointerTracking];
  [self updateRootHighlightAppearance];
  [self updateSubmenuHighlightAppearance];
  TabSearchDebugLog([NSString
      stringWithFormat:@"submenu-preview shown items=%lu visible=%lu menuFrame=(%.0f,%.0f %.0fx%.0f) panelFrame=(%.0f,%.0f %.0fx%.0f)",
                       (unsigned long)submenuItems.count,
                       (unsigned long)self.displayedSubmenuItems.count, menuX,
                       menuY, menuWidth, menuHeight, panelX, panelY, panelWidth,
                       panelHeight]);
}

- (void)hideSubmenuPreview {
  [self stopSubmenuPointerTracking];
  if (!self.submenuPreviewPanel) return;
  TabSearchDebugLog(@"submenu-preview hidden");
  [self.submenuPreviewPanel.parentWindow
      removeChildWindow:self.submenuPreviewPanel];
  [self.submenuPreviewPanel orderOut:nil];
  [self.submenuPreviewPanel close];
  self.submenuEntered = NO;
  self.selectedSubmenuItem = nil;
  self.hoveredSubmenuItem = nil;
  self.displayedSubmenuItems = @[];
  [self.submenuRowViews removeAllObjects];
  self.submenuRowViews = nil;
  self.submenuPreviewPanel = nil;
  self.previewedSubmenuParent = nil;
  [self updateRootHighlightAppearance];
}

- (BOOL)openSubmenuForItem:(NSMenuItem*)item {
  if (!TabSearchItemHasManagedSubmenu(item)) return NO;
  if (self.submenuEntered && self.previewedSubmenuParent == item) return YES;
  [self cancelPendingSubmenuReveal];
  if (self.previewedSubmenuParent != item ||
      !self.submenuPreviewPanel.isVisible) {
    [self showSubmenuPreviewForItem:item];
  }
  NSArray<NSMenuItem*>* submenuItems = self.displayedSubmenuItems;
  NSView* rowView = item.view;
  if (submenuItems.count == 0 || !rowView.window) {
    TabSearchDebugLog([NSString
        stringWithFormat:@"open-submenu rejected kind=%@ items=%lu hasView=%d",
                         TabSearchDebugItemKind(item),
                         (unsigned long)submenuItems.count,
                         rowView.window != nil]);
    return NO;
  }
  TabSearchDebugLog([NSString
      stringWithFormat:@"enter-child items=%lu panelVisible=%d",
                       (unsigned long)submenuItems.count,
                       self.submenuPreviewPanel.isVisible]);
  self.submenuEntered = YES;
  self.hoveredSubmenuItem = nil;
  NSMenuItem* firstEnabled = nil;
  for (NSMenuItem* candidate in submenuItems) {
    if (candidate.enabled) {
      firstEnabled = candidate;
      break;
    }
  }
  [self selectSubmenuItem:firstEnabled];
  [self keepSearchFieldActive];
  return firstEnabled != nil;
}

- (BOOL)closeKeyboardSubmenu {
  if (!self.submenuEntered) return NO;
  TabSearchDebugLog(@"leave-child requested-by-key");
  self.submenuEntered = NO;
  self.selectedSubmenuItem = nil;
  [self updateSubmenuHighlightAppearance];
  [self updateRootHighlightAppearance];
  if (self.previewHandler) self.previewHandler(nil);
  [self keepSearchFieldActive];
  return YES;
}

- (void)didSelectTab:(NSMenuItem*)sender {
  id payload = objc_getAssociatedObject(sender, kTabSearchMenuPayloadKey);
  if ([payload isKindOfClass:[NSNumber class]]) {
    TabSearchDebugLog([NSString
        stringWithFormat:@"activate-tab source=menu-action submenu=%d",
                         sender.menu != self.rootMenu]);
    self.selectedTabId = (NSNumber*)payload;
    self.selectedAction = @"select";
  }
}

- (void)didSelectNewTab:(NSMenuItem*)sender {
  self.selectedTabId = nil;
  self.selectedAction = @"new-tab";
}

- (void)didSelectCommand:(NSMenuItem*)sender {
  id payload = objc_getAssociatedObject(sender, kTabSearchMenuPayloadKey);
  if (![payload isKindOfClass:[NSString class]]) return;
  self.selectedTabId = nil;
  self.selectedAction = (NSString*)payload;
}

- (void)didSelectRecentlyClosedEntry:(NSMenuItem*)sender {
  id payload = objc_getAssociatedObject(sender, kTabSearchMenuPayloadKey);
  if (![payload isKindOfClass:[NSDictionary class]]) return;
  NSDictionary* dict = (NSDictionary*)payload;
  NSString* entryId = [dict[@"id"] isKindOfClass:[NSString class]]
                          ? (NSString*)dict[@"id"]
                          : nil;
  NSString* entryType = [dict[@"type"] isKindOfClass:[NSString class]]
                            ? (NSString*)dict[@"type"]
                            : nil;
  if (entryId.length == 0 || entryType.length == 0) return;
  self.selectedTabId = nil;
  self.selectedRecentlyClosedEntryId = entryId;
  self.selectedRecentlyClosedEntryType = entryType;
  self.selectedAction = @"restore-recently-closed";
}

- (void)didSelectHistory:(NSMenuItem*)sender {
  self.selectedTabId = nil;
  self.selectedAction = @"open-history";
}

- (void)didSelectBookmarks:(NSMenuItem*)sender {
  self.selectedTabId = nil;
  self.selectedAction = @"open-bookmarks";
}

// MARK: NSMenuDelegate

- (void)menuWillOpen:(NSMenu*)menu {
  if (!self.searchEnabled || menu != self.rootMenu) return;
  // The menu is about to begin tracking. Schedule -focusSearchField on
  // the next runloop tick of NSEventTrackingRunLoopMode (the mode that
  // NSMenu's tracking session runs in). dispatch_async to the main
  // queue is unreliable here because NSMenu's tracking loop pumps a
  // private mode for some of its frames; performSelector targeting
  // the tracking mode is the standard AppKit pattern.
  [self performSelector:@selector(focusSearchField)
             withObject:nil
             afterDelay:0
                inModes:@[ NSEventTrackingRunLoopMode,
                            NSDefaultRunLoopMode ]];
}

- (void)focusSearchField {
  NSSearchField* field = self.headerView.searchField;
  if (!field) return;
  NSWindow* menuWindow = field.window;
  if (!menuWindow) {
    // Window not yet attached — try once more on the next tracking
    // tick. Practically only happens when the menu is opened with
    // zero tab items so the layout pass is short-circuited.
    [self performSelector:@selector(focusSearchField)
               withObject:nil
               afterDelay:0.01
                  inModes:@[ NSEventTrackingRunLoopMode,
                              NSDefaultRunLoopMode ]];
    return;
  }
  // CRITICAL: do NOT call -makeKeyWindow on the menu's window. Doing
  // so breaks NSMenu's mouse-hover highlight machinery (NSMenu polls
  // its tracking session expecting its window to be non-key; calling
  // makeKeyWindow flips an internal flag that disables hover-driven
  // item highlighting). The caret-blink keep-alive timer below is
  // sufficient to keep the field editor's insertion point visible.
  [self.headerView resizeSearchFieldToMenuWindow];
  [self keepSearchFieldActive];
  [self selectFirstVisibleTabItem];
  // Move the selection to the end so we have a true insertion point
  // (selectText: selects all, which paints a selection range instead
  // of a blinking caret).
  NSTextView* editor = [self.headerView activeFieldEditor];
  if (editor) {
    NSUInteger length = editor.string.length;
    [editor setSelectedRange:NSMakeRange(length, 0)];
  } else {
    self.headerView.insertionLocation = field.stringValue.length;
  }
  [self.headerView updateInsertionIndicator];
  [self installCaretBlinkKeepAlive];
}

- (void)keepSearchFieldActive {
  NSSearchField* field = self.headerView.searchField;
  NSWindow* menuWindow = field.window;
  if (!field || !menuWindow) return;

  NSText* currentEditor = field.currentEditor;
  NSRange selection = currentEditor
                          ? currentEditor.selectedRange
                          : NSMakeRange(self.headerView.insertionLocation, 0);
  NSTextView* editor = [self.headerView activeFieldEditor];
  if (!editor) {
    [menuWindow makeFirstResponder:field];
    editor = [self.headerView activeFieldEditor];
    if (!editor) {
      [field selectText:nil];
      editor = [self.headerView activeFieldEditor];
    }
  }
  if (!editor) {
    self.headerView.insertionLocation =
        MIN(selection.location, field.stringValue.length);
    [self.headerView updateInsertionIndicator];
    return;
  }

  if ([editor isKindOfClass:[NSTextView class]]) {
    [self observeFieldEditor:(NSTextView*)editor];
  }

  NSUInteger length = editor.string.length;
  NSUInteger location = MIN(selection.location, length);
  NSUInteger rangeLength = MIN(selection.length, length - location);
  [editor setSelectedRange:NSMakeRange(location, rangeLength)];
  [self.headerView updateInsertionIndicator];
}

- (void)restoreSearchAfterMenuNavigation {
  [self keepSearchFieldActive];
  [self.headerView updateInsertionIndicator];
}

- (void)observeFieldEditor:(NSTextView*)editor {
  if (self.observedFieldEditor == editor) return;
  if (self.observedFieldEditor) {
    [[NSNotificationCenter defaultCenter]
        removeObserver:self
                  name:NSTextViewDidChangeSelectionNotification
                object:self.observedFieldEditor];
  }
  self.observedFieldEditor = editor;
  [[NSNotificationCenter defaultCenter]
      addObserver:self
         selector:@selector(fieldEditorSelectionDidChange:)
             name:NSTextViewDidChangeSelectionNotification
           object:editor];
}

- (void)fieldEditorSelectionDidChange:(NSNotification*)notification {
  [self.headerView updateInsertionIndicator];
}

- (void)installCaretBlinkKeepAlive {
  [self.caretBlinkTimer invalidate];
  self.caretBlinkTimer = nil;
  // Drive the blink explicitly in NSEventTrackingRunLoopMode. AppKit's own
  // insertion timer is not reliable while NSMenu owns its modal event loop,
  // and the field editor may not exist at all.
  __block BOOL caretVisible = YES;
  [self.headerView updateInsertionIndicator];
  self.caretBlinkTimer = [NSTimer timerWithTimeInterval:0.5
                                                 repeats:YES
                                                   block:^(NSTimer* _Nonnull t) {
    BSTabSearchHeaderView* header = self.headerView;
    if (!header) {
      [t invalidate];
      return;
    }
    caretVisible = !caretVisible;
    if (caretVisible) {
      [header updateInsertionIndicator];
    } else {
      header.insertionIndicator.hidden = YES;
    }
  }];
  [[NSRunLoop currentRunLoop] addTimer:self.caretBlinkTimer
                               forMode:NSEventTrackingRunLoopMode];
  [[NSRunLoop currentRunLoop] addTimer:self.caretBlinkTimer
                               forMode:NSDefaultRunLoopMode];
}

- (void)menuDidClose:(NSMenu*)menu {
  if (menu != self.rootMenu) return;
  [self cancelPendingSubmenuReveal];
  [self hideSubmenuPreview];
  [self.caretBlinkTimer invalidate];
  self.caretBlinkTimer = nil;
  [self.headerView hideInsertionIndicator];
  if (self.observedFieldEditor) {
    [[NSNotificationCenter defaultCenter]
        removeObserver:self
                  name:NSTextViewDidChangeSelectionNotification
                object:self.observedFieldEditor];
    self.observedFieldEditor = nil;
  }
  // Clear any lingering preview state on the renderer side so the
  // React tab strip doesn't keep showing a hovered tab after the
  // menu's gone.
  if (self.previewHandler) {
    self.previewHandler(nil);
  }
}

- (void)menu:(NSMenu*)menu willHighlightItem:(NSMenuItem*)item {
  if (menu != self.rootMenu) return;
  NSEvent* event = NSApp.currentEvent;
  NSInteger keyCode =
      event.type == NSEventTypeKeyDown ? (NSInteger)event.keyCode : -1;
  TabSearchDebugLog([NSString
      stringWithFormat:@"native-highlight kind=%@ eventType=%ld keyCode=%ld childEntered=%d",
                       TabSearchDebugItemKind(item), (long)event.type,
                       (long)keyCode, self.submenuEntered]);
  BOOL keyboardNavigation =
      event.type == NSEventTypeKeyDown &&
      (event.keyCode == 125 || event.keyCode == 126);
  if (keyboardNavigation) {
    // NSMenu emits this callback twice for one arrow press: once when it
    // applies its native highlight and again while the search field regains
    // first responder. Advance our persistent selection only once per event.
    if (event.timestamp != self.lastHandledArrowTimestamp) {
      self.lastHandledArrowTimestamp = event.timestamp;
      [self moveTabSelectionByDelta:event.keyCode == 125 ? 1 : -1];
    }
    [NSObject cancelPreviousPerformRequestsWithTarget:self
                                             selector:@selector(restoreSearchAfterMenuNavigation)
                                               object:nil];
    [self performSelector:@selector(restoreSearchAfterMenuNavigation)
               withObject:nil
               afterDelay:0
                  inModes:@[ NSEventTrackingRunLoopMode,
                              NSDefaultRunLoopMode ]];
    return;
  }

  // Keep native hover selection and the custom row selection in sync.
  // Standard actionable rows clear the custom selection so two rows never
  // paint as selected at once.
  if ([item.view isKindOfClass:[BSTabSearchTabItemView class]]) {
    [self selectTabItem:item];
  } else if (item.enabled &&
             (item.action || TabSearchItemHasManagedSubmenu(item))) {
    [self selectTabItem:nil];
  }
}

- (BOOL)control:(NSControl*)control
        textView:(NSTextView*)textView
    doCommandBySelector:(SEL)commandSelector {
  if (control != self.headerView.searchField) return NO;
  TabSearchDebugLog([NSString
      stringWithFormat:@"field-command selector=%@ selected=%@ childEntered=%d",
                       NSStringFromSelector(commandSelector),
                       TabSearchDebugItemKind(self.selectedTabItem),
                       self.submenuEntered]);

  // NSMenu's tracking loop can route Return and arrow keys directly through
  // the field editor without passing them through our local event monitor.
  // Own those editing commands here as well so Return always activates the
  // highlighted tab and Up/Down never transfer focus away from search.
  if (commandSelector == @selector(insertNewline:) ||
      commandSelector == @selector(insertNewlineIgnoringFieldEditor:) ||
      commandSelector == @selector(insertLineBreak:)) {
    [self activateSelectedTab];
    return YES;
  }
  if (commandSelector == @selector(moveDown:)) {
    [self moveTabSelectionByDelta:1];
    [self keepSearchFieldActive];
    return YES;
  }
  if (commandSelector == @selector(moveUp:)) {
    [self moveTabSelectionByDelta:-1];
    [self keepSearchFieldActive];
    return YES;
  }
  if (commandSelector == @selector(moveRight:)) {
    return [self openSelectedSubmenu];
  }
  if (commandSelector == @selector(moveLeft:)) {
    return [self closeKeyboardSubmenu];
  }
  return NO;
}

- (void)controlTextDidChange:(NSNotification*)notification {
  NSString* query = [self.headerView.searchField.stringValue
      stringByTrimmingCharactersInSet:[NSCharacterSet
                                          whitespaceAndNewlineCharacterSet]];
  BOOL hasQuery = query.length > 0;
  NSUInteger visibleCount = 0;
  for (NSUInteger i = 0; i < self.tabItems.count; i++) {
    NSMenuItem* item = self.tabItems[i];
    BSTabSearchEntry* entry = self.tabEntries[i];
    BOOL match = i < self.defaultVisibleOpenTabCount;
    if (hasQuery) {
      match =
          ([entry.title rangeOfString:query
                              options:NSCaseInsensitiveSearch].location !=
           NSNotFound) ||
          ([entry.url rangeOfString:query
                            options:NSCaseInsensitiveSearch].location !=
           NSNotFound) ||
          ([entry.host rangeOfString:query
                             options:NSCaseInsensitiveSearch].location !=
           NSNotFound);
    }
    item.hidden = !match;
    if (match) visibleCount++;
  }
  self.sectionHeaderItem.hidden = (visibleCount == 0);
  BOOL showAllHidden =
      hasQuery || self.tabItems.count <= self.defaultVisibleOpenTabCount;
  self.showAllOpenTabsItem.hidden = showAllHidden;
  self.emptyStateItem.hidden = !hasQuery || visibleCount > 0;
  [self selectFirstVisibleTabItem];
  [self.headerView updateInsertionIndicator];
}

@end

// MARK: - Session bookkeeping
//
// Sessions exist only so a programmatic `hideTabSearchPopover(promptId)`
// from JS can find the live NSMenu and cancel its tracking session.

@interface BSTabSearchSession : NSObject
@property(nonatomic, copy) NSString* promptId;
@property(nonatomic, weak) NSMenu* menu;
@end

@implementation BSTabSearchSession
@end

static NSMutableDictionary<NSString*, BSTabSearchSession*>* TabSearchSessions() {
  static NSMutableDictionary<NSString*, BSTabSearchSession*>* sessions;
  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{
    sessions = [[NSMutableDictionary alloc] init];
  });
  return sessions;
}

// MARK: - Build helpers

namespace {

NSArray<BSTabSearchEntry*>* BuildEntriesFromPayload(NSDictionary* payload) {
  NSArray* raw = payload[@"tabs"];
  if (![raw isKindOfClass:[NSArray class]]) return @[];
  NSMutableArray<BSTabSearchEntry*>* entries =
      [NSMutableArray arrayWithCapacity:raw.count];
  for (id rawEntry in raw) {
    if (![rawEntry isKindOfClass:[NSDictionary class]]) continue;
    NSDictionary* dict = (NSDictionary*)rawEntry;
    BSTabSearchEntry* entry = [[BSTabSearchEntry alloc] init];
    id rawId = dict[@"tabId"];
    entry.tabId = [rawId respondsToSelector:@selector(integerValue)]
                      ? [rawId integerValue]
                      : 0;
    entry.title = [dict[@"title"] isKindOfClass:[NSString class]]
                      ? (NSString*)dict[@"title"]
                      : @"";
    entry.url = [dict[@"url"] isKindOfClass:[NSString class]]
                    ? (NSString*)dict[@"url"]
                    : @"";
    entry.active = [dict[@"active"] isKindOfClass:[NSNumber class]]
                       ? [dict[@"active"] boolValue]
                       : NO;
    NSString* host = @"";
    if (entry.url.length > 0) {
      NSURL* parsed = [NSURL URLWithString:entry.url];
      if (parsed.host.length > 0) host = parsed.host;
    }
    entry.host = host;
    NSString* favicon = [dict[@"faviconDataUri"] isKindOfClass:[NSString class]]
                            ? (NSString*)dict[@"faviconDataUri"]
                            : nil;
    entry.favicon = DecodeFaviconDataUri(favicon);
    [entries addObject:entry];
  }
  return entries;
}

NSArray<BSTabSearchRecentlyClosedEntry*>* BuildRecentlyClosedEntriesFromPayload(
    NSDictionary* payload) {
  NSArray* raw = payload[@"recentlyClosedEntries"];
  if (![raw isKindOfClass:[NSArray class]]) return @[];
  NSMutableArray<BSTabSearchRecentlyClosedEntry*>* entries =
      [NSMutableArray arrayWithCapacity:raw.count];
  for (id rawEntry in raw) {
    if (![rawEntry isKindOfClass:[NSDictionary class]]) continue;
    NSDictionary* dict = (NSDictionary*)rawEntry;
    NSString* entryId = [dict[@"id"] isKindOfClass:[NSString class]]
                            ? (NSString*)dict[@"id"]
                            : @"";
    if (entryId.length == 0) continue;
    NSString* type = [dict[@"type"] isKindOfClass:[NSString class]]
                         ? (NSString*)dict[@"type"]
                         : @"tab";
    if (![type isEqualToString:@"tab"] &&
        ![type isEqualToString:@"tabGroup"] &&
        ![type isEqualToString:@"window"]) {
      type = @"tab";
    }

    BSTabSearchRecentlyClosedEntry* entry =
        [[BSTabSearchRecentlyClosedEntry alloc] init];
    entry.entryId = entryId;
    entry.type = type;
    entry.title = [dict[@"title"] isKindOfClass:[NSString class]]
                      ? (NSString*)dict[@"title"]
                      : @"";
    entry.url = [dict[@"url"] isKindOfClass:[NSString class]]
                    ? (NSString*)dict[@"url"]
                    : @"";
    NSString* host = @"";
    if (entry.url.length > 0) {
      NSURL* parsed = [NSURL URLWithString:entry.url];
      if (parsed.host.length > 0) host = parsed.host;
    }
    entry.host = host;
    id rawTabCount = dict[@"tabCount"];
    entry.tabCount = [rawTabCount respondsToSelector:@selector(integerValue)]
                         ? [rawTabCount integerValue]
                         : 0;
    NSString* favicon = [dict[@"faviconDataUri"] isKindOfClass:[NSString class]]
                            ? (NSString*)dict[@"faviconDataUri"]
                            : nil;
    entry.favicon = DecodeFaviconDataUri(favicon);
    [entries addObject:entry];
  }
  return entries;
}

NSArray<BSTabSearchCommandEntry*>* BuildCommandEntriesFromPayload(
    NSDictionary* payload) {
  NSArray* raw = payload[@"commands"];
  if (![raw isKindOfClass:[NSArray class]]) return @[];
  NSMutableArray<BSTabSearchCommandEntry*>* entries =
      [NSMutableArray arrayWithCapacity:raw.count];
  for (id rawEntry in raw) {
    if (![rawEntry isKindOfClass:[NSDictionary class]]) continue;
    NSDictionary* dict = (NSDictionary*)rawEntry;
    NSString* action = [dict[@"action"] isKindOfClass:[NSString class]]
                           ? (NSString*)dict[@"action"]
                           : @"";
    NSString* label = [dict[@"label"] isKindOfClass:[NSString class]]
                          ? (NSString*)dict[@"label"]
                          : @"";
    if (action.length == 0 || label.length == 0) continue;

    BSTabSearchCommandEntry* entry = [[BSTabSearchCommandEntry alloc] init];
    entry.action = action;
    entry.label = label;
    id rawEnabled = dict[@"enabled"];
    entry.enabled = [rawEnabled respondsToSelector:@selector(boolValue)]
                        ? [rawEnabled boolValue]
                        : YES;
    id rawSeparatorBefore = dict[@"separatorBefore"];
    entry.separatorBefore =
        [rawSeparatorBefore respondsToSelector:@selector(boolValue)] &&
        [rawSeparatorBefore boolValue];
    [entries addObject:entry];
  }
  return entries;
}

NSMenuItem* BuildSectionHeaderItem(NSString* title, CGFloat width) {
  // Use a custom view rather than `attributedTitle` so we control the
  // leading indent and font size ourselves. Stock NSMenu items
  // reserve a fixed left-side image column (~22pt) even when no image
  // is set, which pushes the header text further right than we want
  // for a small-caps section label.
  const CGFloat kHeight = 21.0;
  const CGFloat kLeftIndent = kTabRowLeadingInset;
  NSView* container =
      [[NSView alloc] initWithFrame:NSMakeRect(0, 0, width, kHeight)];
  container.autoresizingMask = NSViewWidthSizable;
  NSTextField* label = [NSTextField labelWithString:title];
  label.font = [NSFont systemFontOfSize:10
                                  weight:NSFontWeightSemibold];
  label.textColor = NSColor.tertiaryLabelColor;
  label.lineBreakMode = NSLineBreakByTruncatingTail;
  label.cell.usesSingleLineMode = YES;
  label.alignment = NSTextAlignmentLeft;
  [label sizeToFit];
  CGFloat labelHeight = ceil(NSHeight(label.frame));
  label.frame = NSMakeRect(
      kLeftIndent, round((kHeight - labelHeight) / 2.0) - 1.0,
      MAX(0, width - kLeftIndent - kTabRowTrailingInset), labelHeight);
  label.autoresizingMask = NSViewWidthSizable;
  [container addSubview:label];

  NSMenuItem* item = [[NSMenuItem alloc] initWithTitle:title
                                                 action:nil
                                          keyEquivalent:@""];
  item.enabled = NO;
  item.view = container;
  return item;
}

NSMenuItem* BuildEmptyStateItem() {
  NSMenuItem* item =
      [[NSMenuItem alloc] initWithTitle:@"No matching tabs"
                                  action:nil
                           keyEquivalent:@""];
  item.enabled = NO;
  NSDictionary* attrs = @{
    NSFontAttributeName : [NSFont systemFontOfSize:13],
    NSForegroundColorAttributeName : NSColor.tertiaryLabelColor,
  };
  item.attributedTitle =
      [[NSAttributedString alloc] initWithString:@"No matching tabs"
                                       attributes:attrs];
  return item;
}

void AttachNavigableRowView(NSMenuItem* item,
                            NSString* title,
                            NSImage* image,
                            BSTabSearchMenuHelper* helper,
                            CGFloat width) {
  BSTabSearchTabItemView* view =
      [BSTabSearchTabItemView itemViewWithTitle:title
                                         image:image
                                         width:width
                                        helper:helper];
  view.enclosingItem = item;
  item.view = view;
}

NSMenuItem* BuildNewTabItem(BSTabSearchMenuHelper* helper, CGFloat width) {
  NSMenuItem* item = [[NSMenuItem alloc] initWithTitle:@"New Tab"
                                               action:@selector(didSelectNewTab:)
                                        keyEquivalent:@""];
  item.target = helper;
  AttachNavigableRowView(item, item.title, SystemSymbolImage(@"plus"), helper,
                         width);
  return item;
}

NSMenuItem* BuildCommandItem(BSTabSearchCommandEntry* entry,
                             BSTabSearchMenuHelper* helper,
                             CGFloat width) {
  NSMenuItem* item = [[NSMenuItem alloc] initWithTitle:entry.label
                                               action:@selector(didSelectCommand:)
                                        keyEquivalent:@""];
  item.target = helper;
  item.enabled = entry.enabled;
  objc_setAssociatedObject(item, kTabSearchMenuPayloadKey,
                           entry.action ?: @"",
                           OBJC_ASSOCIATION_COPY_NONATOMIC);
  if (helper.searchEnabled) {
    AttachNavigableRowView(item, item.title, SystemSymbolImage(@"command"),
                           helper, width);
  }
  return item;
}

NSImage* RecentlyClosedFallbackImage(BSTabSearchRecentlyClosedEntry* entry) {
  if ([entry.type isEqualToString:@"window"]) {
    return SystemSymbolImage(@"macwindow");
  }
  if ([entry.type isEqualToString:@"tabGroup"]) {
    return SystemSymbolImage(@"rectangle.stack");
  }
  return entry.favicon ?: FallbackFaviconImage();
}

NSString* RecentlyClosedDisplayTitle(BSTabSearchRecentlyClosedEntry* entry) {
  NSString* title = entry.title.length > 0
                        ? entry.title
                        : (entry.host.length > 0 ? entry.host : entry.url);
  if (title.length == 0) {
    title = [entry.type isEqualToString:@"window"] ? @"Window" : @"Untitled";
  }
  if (![entry.type isEqualToString:@"tab"] && entry.tabCount > 0) {
    return [NSString stringWithFormat:@"%@ (%ld)", title, (long)entry.tabCount];
  }
  return title;
}

NSMenuItem* BuildTabRowItem(BSTabSearchEntry* entry,
                            BSTabSearchMenuHelper* helper,
                            CGFloat width) {
  NSString* title = entry.title.length > 0
                        ? entry.title
                        : (entry.host.length > 0 ? entry.host : entry.url);
  if (title.length == 0) title = @"Untitled";
  // Reserve space for NSMenuItem chrome (state column, image column,
  // trailing padding) so the rendered title never pushes the menu past
  // its minimumWidth — which would leave the search-field header (laid
  // out at minimumWidth and non-resizing) visually narrower than the
  // tab rows. Empirically the chrome takes ~50pt on macOS 13+.
  const CGFloat kMenuChromeReserve = 50.0;
  CGFloat maxTitleWidth = MAX(80.0, width - kMenuChromeReserve);
  title = TruncateTitleToWidth(title, maxTitleWidth);
  NSMenuItem* item = [[NSMenuItem alloc] initWithTitle:title
                                                 action:@selector(didSelectTab:)
                                          keyEquivalent:@""];
  item.target = helper;
  objc_setAssociatedObject(item, kTabSearchMenuPayloadKey, @(entry.tabId), OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  BSTabSearchTabItemView* view =
      [BSTabSearchTabItemView itemViewWithEntry:entry
                                          width:width
                                         helper:helper];
  view.enclosingItem = item;
  view.titleLabel.stringValue = title;
  item.view = view;
  return item;
}

NSMenuItem* BuildNativeTabSubmenuRowItem(BSTabSearchEntry* entry,
                                         BSTabSearchMenuHelper* helper,
                                         CGFloat width) {
  NSString* title = entry.title.length > 0
                        ? entry.title
                        : (entry.host.length > 0 ? entry.host : entry.url);
  if (title.length == 0) title = @"Untitled";
  const CGFloat kMenuChromeReserve = 50.0;
  CGFloat maxTitleWidth = MAX(80.0, width - kMenuChromeReserve);
  title = TruncateTitleToWidth(title, maxTitleWidth);
  NSMenuItem* item = [[NSMenuItem alloc] initWithTitle:title
                                               action:@selector(didSelectTab:)
                                        keyEquivalent:@""];
  item.target = helper;
  item.image = entry.favicon ?: FallbackFaviconImage();
  objc_setAssociatedObject(item, kTabSearchMenuPayloadKey, @(entry.tabId),
                           OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  return item;
}

NSMenuItem* BuildRecentlyClosedRowItem(
    BSTabSearchRecentlyClosedEntry* entry,
    BSTabSearchMenuHelper* helper,
    CGFloat width) {
  NSString* title = RecentlyClosedDisplayTitle(entry);
  const CGFloat kMenuChromeReserve = 50.0;
  CGFloat maxTitleWidth = MAX(80.0, width - kMenuChromeReserve);
  title = TruncateTitleToWidth(title, maxTitleWidth);
  NSMenuItem* item = [[NSMenuItem alloc]
      initWithTitle:title
             action:@selector(didSelectRecentlyClosedEntry:)
      keyEquivalent:@""];
  item.target = helper;
  NSImage* image = RecentlyClosedFallbackImage(entry);
  item.image = image;
  objc_setAssociatedObject(
      item, kTabSearchMenuPayloadKey,
      @{
        @"id" : entry.entryId ?: @"",
        @"type" : entry.type ?: @"tab",
      },
      OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  AttachNavigableRowView(item, title, image, helper, width);
  return item;
}

NSMenuItem* BuildNativeRecentlyClosedSubmenuRowItem(
    BSTabSearchRecentlyClosedEntry* entry,
    BSTabSearchMenuHelper* helper,
    CGFloat width) {
  NSMenuItem* item = BuildRecentlyClosedRowItem(entry, helper, width);
  // Native nested-menu tracking does not invoke Return actions for custom
  // NSMenuItem views. Let AppKit render submenu rows so arrows, Return, and
  // dismissal all use its standard action path.
  item.view = nil;
  return item;
}

NSMenuItem* BuildFooterActionItem(NSString* title,
                                  NSString* symbolName,
                                  SEL action,
                                  BSTabSearchMenuHelper* helper,
                                  CGFloat width) {
  NSMenuItem* item = [[NSMenuItem alloc] initWithTitle:title
                                               action:action
                                        keyEquivalent:@""];
  item.target = helper;
  NSImage* image = SystemSymbolImage(symbolName);
  item.image = image;
  AttachNavigableRowView(item, title, image, helper, width);
  return item;
}

NSMenuItem* BuildTabSubmenuItem(NSString* title,
                                NSString* symbolName,
                                NSArray<BSTabSearchEntry*>* entries,
                                BSTabSearchMenuHelper* helper,
                                CGFloat width) {
  NSMenuItem* item = [[NSMenuItem alloc] initWithTitle:title
                                               action:nil
                                        keyEquivalent:@""];
  item.image = SystemSymbolImage(symbolName);
  NSMenu* submenu = helper.searchEnabled
                        ? nil
                        : [[NSMenu alloc] initWithTitle:title];
  submenu.autoenablesItems = NO;
  NSMutableArray<NSMenuItem*>* submenuItems =
      [NSMutableArray arrayWithCapacity:entries.count];
  for (BSTabSearchEntry* entry in entries) {
    NSMenuItem* submenuItem =
        BuildNativeTabSubmenuRowItem(entry, helper, width);
    if (submenu) [submenu addItem:submenuItem];
    [submenuItems addObject:submenuItem];
  }
  objc_setAssociatedObject(item, kTabSearchSubmenuItemsKey,
                           [submenuItems copy],
                           OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  if (helper.searchEnabled) {
    AttachNavigableRowView(item, title, item.image, helper, width);
    BSTabSearchTabItemView* view =
        [item.view isKindOfClass:[BSTabSearchTabItemView class]]
            ? (BSTabSearchTabItemView*)item.view
            : nil;
    [view installSubmenuArrow];
  } else {
    item.submenu = submenu;
  }
  return item;
}

NSMenuItem* BuildRecentlyClosedSubmenuItem(
    NSString* title,
    NSString* symbolName,
    NSArray<BSTabSearchRecentlyClosedEntry*>* entries,
    BSTabSearchMenuHelper* helper,
    CGFloat width) {
  NSMenuItem* item = [[NSMenuItem alloc] initWithTitle:title
                                               action:nil
                                        keyEquivalent:@""];
  item.image = SystemSymbolImage(symbolName);
  NSMenu* submenu = helper.searchEnabled
                        ? nil
                        : [[NSMenu alloc] initWithTitle:title];
  submenu.autoenablesItems = NO;
  NSMutableArray<NSMenuItem*>* submenuItems =
      [NSMutableArray arrayWithCapacity:entries.count];
  for (BSTabSearchRecentlyClosedEntry* entry in entries) {
    NSMenuItem* submenuItem =
        BuildNativeRecentlyClosedSubmenuRowItem(entry, helper, width);
    if (submenu) [submenu addItem:submenuItem];
    [submenuItems addObject:submenuItem];
  }
  objc_setAssociatedObject(item, kTabSearchSubmenuItemsKey,
                           [submenuItems copy],
                           OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  if (helper.searchEnabled) {
    AttachNavigableRowView(item, title, item.image, helper, width);
    BSTabSearchTabItemView* view =
        [item.view isKindOfClass:[BSTabSearchTabItemView class]]
            ? (BSTabSearchTabItemView*)item.view
            : nil;
    [view installSubmenuArrow];
  } else {
    item.submenu = submenu;
  }
  return item;
}

NSPoint AnchorPointInView(NSView* sourceView, NSRect anchorRect,
                          BOOL usesScreenCoordinates,
                          CGFloat menuWidth, BSTabSearchPlacement placement) {
  // Convert the DOM-coords anchor (top-left origin in source-view-local
  // space) into natural Cocoa coords (bottom-left origin), then return
  // the menu's top-LEFT corner — which is what
  // popUpMenuPositioningItem:atLocation:inView: takes.
  NSRect localCocoa = anchorRect;
  if (usesScreenCoordinates && sourceView.window) {
    CGFloat screenHeight = NSScreen.screens.firstObject.frame.size.height;
    NSRect screenRect = NSMakeRect(anchorRect.origin.x,
                                   screenHeight - anchorRect.origin.y - anchorRect.size.height,
                                   anchorRect.size.width,
                                   anchorRect.size.height);
    NSRect windowRect = [sourceView.window convertRectFromScreen:screenRect];
    localCocoa = [sourceView convertRect:windowRect fromView:nil];
  } else if (!sourceView.isFlipped) {
    localCocoa.origin.y = sourceView.bounds.size.height -
                          anchorRect.origin.y - anchorRect.size.height;
  }

  if (placement == BSTabSearchPlacementLeft) {
    // Sidebar layout: chevron lives in the top-left of the window. We
    // anchor the menu BELOW the chevron with LEFT edges aligned —
    // mirrors the top-of-window placement (right-edge aligned) so the
    // menu opens away from its closest window edge in either layout.
    //   x = NSMinX(anchor)               (menu left edge under chevron
    //                                      left edge — opposite of the
    //                                      `below` placement which
    //                                      aligns right edges)
    //   y = NSMinY(anchor) - 4           (small gap below chevron
    //                                      baseline — same as `below`)
    return NSMakePoint(NSMinX(localCocoa),
                       NSMinY(localCocoa) - 4.0);
  }

  // Default `below` placement (top-of-window tab bar): chevron is
  // right-pinned in the tabs bar, so we want the menu's RIGHT edge
  // aligned to the chevron's right edge:
  //   x = NSMaxX(anchor) - menuWidth   (right edge under chevron right edge)
  //   y = NSMinY(anchor) - 4           (small gap below chevron baseline)
  return NSMakePoint(NSMaxX(localCocoa) - menuWidth,
                     NSMinY(localCocoa) - 4.0);
}

bool ShowMenuImpl(NSString* promptId, NSView* sourceView,
                  NSDictionary* payload,
                  void (^previewBlock)(NSNumber* _Nullable),
                  NSString* __strong* outAction,
                  NSNumber* __strong* outTabId,
                  NSString* __strong* outRecentlyClosedEntryId,
                  NSString* __strong* outRecentlyClosedEntryType) {
  if (!promptId || !sourceView || !payload || !outAction || !outTabId ||
      !outRecentlyClosedEntryId || !outRecentlyClosedEntryType) {
    return false;
  }
  NSWindow* parentWindow = sourceView.window;
  if (!parentWindow) return false;

  BSTabSearchSession* existing = TabSearchSessions()[promptId];
  if (existing) {
    [existing.menu cancelTrackingWithoutAnimation];
    [TabSearchSessions() removeObjectForKey:promptId];
  }

  NSArray<BSTabSearchEntry*>* entries = BuildEntriesFromPayload(payload);
  NSArray<BSTabSearchRecentlyClosedEntry*>* recentlyClosedEntries =
      BuildRecentlyClosedEntriesFromPayload(payload);
  NSArray<BSTabSearchCommandEntry*>* commandEntries =
      BuildCommandEntriesFromPayload(payload);
  NSRect anchorRect = AnchorRectFromPayload(payload);
  if (NSIsEmptyRect(anchorRect)) {
    NSRect bounds = sourceView.bounds;
    anchorRect = NSMakeRect(NSMidX(bounds) - 1, NSMidY(bounds) - 1, 2, 2);
  }
  BSTabSearchPlacement placement = PlacementFromPayload(payload);
  BOOL splitMenu = IsSplitWithTabMenu(payload);
  BOOL includeNewTabItem = IncludeNewTabItemFromPayload(payload);

  // Width tuned so a typical tab title fits without truncation; menu
  // will auto-grow horizontally if a title is wider.
  const CGFloat kMenuMinWidth = splitMenu ? 254.0 : 320.0;
  const NSUInteger kVisibleOpenTabs = 5;
  const NSUInteger kVisibleSplitTabs = 12;
  const NSUInteger kVisibleRecentlyClosed = 6;

  BSTabSearchMenuHelper* helper = [[BSTabSearchMenuHelper alloc] init];
  helper.tabItems = [NSMutableArray arrayWithCapacity:entries.count];
  helper.tabEntries = [NSMutableArray arrayWithArray:entries];
  helper.navigableItems = [NSMutableArray array];
  helper.previewHandler = previewBlock;
  helper.searchEnabled = !splitMenu;

  NSMenu* menu = [[NSMenu alloc] init];
  menu.autoenablesItems = NO;
  menu.minimumWidth = kMenuMinWidth;
  menu.delegate = helper;
  helper.rootMenu = menu;
  NSAppearance* appearance = AppearanceForPayload(payload);
  if (appearance && [menu respondsToSelector:@selector(setAppearance:)]) {
    [(id)menu setAppearance:appearance];
  }
  if (@available(macOS 14.0, *)) {
    menu.presentationStyle = NSMenuPresentationStyleRegular;
  }

  // Search field header. The split-with-tab menu intentionally omits
  // search so the first visible row is the section title, matching the
  // native menu treatment in the address bar.
  BSTabSearchHeaderView* header = nil;
  if (helper.searchEnabled) {
    header = [BSTabSearchHeaderView headerWithWidth:kMenuMinWidth
                                             helper:helper];
    helper.headerView = header;
    NSMenuItem* searchItem = [[NSMenuItem alloc] init];
    searchItem.view = header;
    [menu addItem:searchItem];
  }

  // Section header.
  NSMenuItem* sectionHeaderItem =
      BuildSectionHeaderItem(SectionTitleFromPayload(payload), kMenuMinWidth);
  [menu addItem:sectionHeaderItem];
  helper.sectionHeaderItem = sectionHeaderItem;

  for (BSTabSearchCommandEntry* entry in commandEntries) {
    if (entry.separatorBefore) {
      [menu addItem:[NSMenuItem separatorItem]];
    }
    NSMenuItem* commandItem =
        BuildCommandItem(entry, helper, kMenuMinWidth);
    [menu addItem:commandItem];
    if (helper.searchEnabled && commandItem.enabled) {
      [helper.navigableItems addObject:commandItem];
    }
  }

  if (commandEntries.count > 0 && entries.count > 0) {
    [menu addItem:[NSMenuItem separatorItem]];
  }

  // Tab rows.
  NSUInteger visibleOpenTabCount = splitMenu
                                       ? MIN(entries.count, kVisibleSplitTabs)
                                       : MIN(entries.count, kVisibleOpenTabs);
  helper.defaultVisibleOpenTabCount = visibleOpenTabCount;
  for (NSUInteger index = 0; index < entries.count; index++) {
    BSTabSearchEntry* entry = entries[index];
    NSMenuItem* item = BuildTabRowItem(entry, helper, kMenuMinWidth);
    item.hidden = index >= visibleOpenTabCount;
    [menu addItem:item];
    [helper.tabItems addObject:item];
    if (helper.searchEnabled) {
      [helper.navigableItems addObject:item];
    }
  }

  if (entries.count > visibleOpenTabCount) {
    NSArray<BSTabSearchEntry*>* hiddenOpenTabs =
        [entries subarrayWithRange:NSMakeRange(
            visibleOpenTabCount, entries.count - visibleOpenTabCount)];
    NSString* showMoreTitle = splitMenu ? @"Show More" : @"Show All";
    NSMenuItem* showAllItem =
        BuildTabSubmenuItem(showMoreTitle, @"ellipsis", hiddenOpenTabs, helper,
                            kMenuMinWidth);
    [menu addItem:showAllItem];
    helper.showAllOpenTabsItem = showAllItem;
    if (helper.searchEnabled) {
      [helper.navigableItems addObject:showAllItem];
    }
  }

  // Empty-state row (shown when filtering zeroes out open tabs).
  if (helper.searchEnabled) {
    NSMenuItem* emptyStateItem = BuildEmptyStateItem();
    emptyStateItem.hidden = YES;
    [menu addItem:emptyStateItem];
    helper.emptyStateItem = emptyStateItem;
  }

  if (includeNewTabItem) {
    [menu addItem:[NSMenuItem separatorItem]];
    NSMenuItem* newTabItem = BuildNewTabItem(helper, kMenuMinWidth);
    [menu addItem:newTabItem];
    if (helper.searchEnabled) {
      [helper.navigableItems addObject:newTabItem];
    }
  }

  if (!splitMenu) {
    if (recentlyClosedEntries.count > 0) {
      [menu addItem:BuildSectionHeaderItem(@"Recently Closed",
                                           kMenuMinWidth)];
      NSUInteger visibleRecentlyClosedCount =
          MIN(recentlyClosedEntries.count, kVisibleRecentlyClosed);
      for (NSUInteger index = 0; index < visibleRecentlyClosedCount; index++) {
        NSMenuItem* recentItem = BuildRecentlyClosedRowItem(
            recentlyClosedEntries[index], helper, kMenuMinWidth);
        [menu addItem:recentItem];
        [helper.navigableItems addObject:recentItem];
      }
      if (recentlyClosedEntries.count > visibleRecentlyClosedCount) {
        NSArray<BSTabSearchRecentlyClosedEntry*>* hiddenRecentEntries =
            [recentlyClosedEntries subarrayWithRange:NSMakeRange(
                visibleRecentlyClosedCount,
                recentlyClosedEntries.count - visibleRecentlyClosedCount)];
        NSMenuItem* showMoreRecentItem = BuildRecentlyClosedSubmenuItem(
            @"Show More", @"ellipsis", hiddenRecentEntries, helper,
            kMenuMinWidth);
        [menu addItem:showMoreRecentItem];
        [helper.navigableItems addObject:showMoreRecentItem];
      }
    }

    [menu addItem:[NSMenuItem separatorItem]];
    NSMenuItem* historyItem = BuildFooterActionItem(
        @"History", @"clock.arrow.circlepath", @selector(didSelectHistory:),
        helper, kMenuMinWidth);
    [menu addItem:historyItem];
    [helper.navigableItems addObject:historyItem];
    NSMenuItem* bookmarksItem = BuildFooterActionItem(
        @"Bookmarks", @"bookmark", @selector(didSelectBookmarks:), helper,
        kMenuMinWidth);
    [menu addItem:bookmarksItem];
    [helper.navigableItems addObject:bookmarksItem];
  }

  // Register session for programmatic hide().
  BSTabSearchSession* session = [[BSTabSearchSession alloc] init];
  session.promptId = promptId;
  session.menu = menu;
  TabSearchSessions()[promptId] = session;

  // Local key-event monitor: keep the search field as first responder while
  // driving the tab-row selection model independently.
  __weak BSTabSearchHeaderView* weakHeader = header;
  id keyMonitor = nil;
  id pointerMonitor = nil;
  if (helper.searchEnabled) {
    TabSearchDebugLog([NSString
        stringWithFormat:@"menu-open rootItems=%lu tabs=%lu visibleTabs=%lu",
                         (unsigned long)helper.navigableItems.count,
                         (unsigned long)entries.count,
                         (unsigned long)visibleOpenTabCount]);
    keyMonitor = [NSEvent
        addLocalMonitorForEventsMatchingMask:NSEventMaskKeyDown
                                     handler:^NSEvent*(NSEvent* event) {
    BSTabSearchHeaderView* strongHeader = weakHeader;
    if (!strongHeader) return event;
    NSTextView* editor = [strongHeader activeFieldEditor];
    if (event.keyCode == 36 || event.keyCode == 76 ||
        event.keyCode == 123 || event.keyCode == 124 ||
        event.keyCode == 125 || event.keyCode == 126 ||
        event.keyCode == 53) {
      TabSearchDebugLog([NSString
          stringWithFormat:@"key code=%hu selected=%@ childEntered=%d",
                           event.keyCode,
                           TabSearchDebugItemKind(
                               strongHeader.helper.selectedTabItem),
                           strongHeader.helper.submenuEntered]);
    }
    switch (event.keyCode) {
      case 36:  // Return
      case 76:  // Enter
        // Always swallow Return. If the selection disappeared between the
        // key-down and activation, the correct behavior is a no-op — never
        // NSSearchField's default action, which selects the search text.
        [strongHeader.helper activateSelectedTab];
        return nil;
      case 125:  // ArrowDown
        [strongHeader.helper moveTabSelectionByDelta:1];
        [strongHeader.helper keepSearchFieldActive];
        return nil;
      case 126:  // ArrowUp
        [strongHeader.helper moveTabSelectionByDelta:-1];
        [strongHeader.helper keepSearchFieldActive];
        return nil;
      case 123:  // ArrowLeft
        if ([strongHeader.helper closeKeyboardSubmenu]) return nil;
        [strongHeader.helper keepSearchFieldActive];
        editor = [strongHeader activeFieldEditor];
        if (editor) {
          [editor keyDown:event];
          [strongHeader updateInsertionIndicator];
          return nil;
        }
        {
          NSString* value = strongHeader.searchField.stringValue ?: @"";
          NSUInteger location = MIN(strongHeader.insertionLocation,
                                    value.length);
          if (location > 0) {
            NSRange previous =
                [value rangeOfComposedCharacterSequenceAtIndex:location - 1];
            location = previous.location;
          }
          strongHeader.insertionLocation = location;
          [strongHeader updateInsertionIndicator];
          return nil;
        }
      case 124:  // ArrowRight
        if ([strongHeader.helper openSelectedSubmenu]) return nil;
        [strongHeader.helper keepSearchFieldActive];
        editor = [strongHeader activeFieldEditor];
        if (editor) {
          [editor keyDown:event];
          [strongHeader updateInsertionIndicator];
          return nil;
        }
        {
          NSString* value = strongHeader.searchField.stringValue ?: @"";
          NSUInteger location = MIN(strongHeader.insertionLocation,
                                    value.length);
          if (location < value.length) {
            NSRange next =
                [value rangeOfComposedCharacterSequenceAtIndex:location];
            location = NSMaxRange(next);
          }
          strongHeader.insertionLocation = location;
          [strongHeader updateInsertionIndicator];
          return nil;
        }
      case 51:   // Delete / Backspace
      case 117:  // Forward Delete
        [strongHeader.helper keepSearchFieldActive];
        editor = [strongHeader activeFieldEditor];
        if (editor) {
          [editor keyDown:event];
          return nil;
        }
        {
          NSString* value = strongHeader.searchField.stringValue ?: @"";
          NSUInteger location = MIN(strongHeader.insertionLocation,
                                    value.length);
          NSRange deletionRange = NSMakeRange(NSNotFound, 0);
          if (event.keyCode == 51 && location > 0) {
            deletionRange =
                [value rangeOfComposedCharacterSequenceAtIndex:location - 1];
          } else if (event.keyCode == 117 && location < value.length) {
            deletionRange =
                [value rangeOfComposedCharacterSequenceAtIndex:location];
          }
          if (deletionRange.location != NSNotFound) {
            strongHeader.searchField.stringValue =
                [value stringByReplacingCharactersInRange:deletionRange
                                                withString:@""];
            strongHeader.insertionLocation = deletionRange.location;
            [strongHeader.helper controlTextDidChange:
                [NSNotification
                    notificationWithName:NSControlTextDidChangeNotification
                                  object:strongHeader.searchField]];
          }
          [strongHeader updateInsertionIndicator];
          return nil;
        }
      case 53:  // Escape
        if ([strongHeader.helper closeKeyboardSubmenu]) return nil;
        return event;
      default:
        break;
    }
    NSEventModifierFlags modifiers =
        event.modifierFlags & NSEventModifierFlagDeviceIndependentFlagsMask;
    if ((modifiers & (NSEventModifierFlagCommand |
                      NSEventModifierFlagControl)) != 0) {
      return event;
    }
    NSString* characters = event.characters;
    if (characters.length == 0) return event;
    if ([characters rangeOfCharacterFromSet:
                        NSCharacterSet.controlCharacterSet].location !=
        NSNotFound) {
      return event;
    }
    [strongHeader.helper keepSearchFieldActive];
    editor = [strongHeader activeFieldEditor];
    if (editor) {
      [editor keyDown:event];
    } else {
      // NSMenu kept keyboard ownership, so edit the query through the custom
      // insertion model and fire the same change notification as NSTextView.
      NSString* current = strongHeader.searchField.stringValue ?: @"";
      NSUInteger location = MIN(strongHeader.insertionLocation,
                                current.length);
      strongHeader.searchField.stringValue =
          [current stringByReplacingCharactersInRange:NSMakeRange(location, 0)
                                            withString:characters];
      strongHeader.insertionLocation = location + characters.length;
      [strongHeader.helper controlTextDidChange:
          [NSNotification notificationWithName:NSControlTextDidChangeNotification
                                        object:strongHeader.searchField]];
    }
    // Swallow so NSMenu doesn't also try to type-select.
    return nil;
    }];
  }

  // NSMenu runs a nested event-tracking loop and the submenu preview lives in
  // a separate nonactivating child panel. Route pointer events from that
  // owning loop so child rows hover and click reliably even when AppKit does
  // not dispatch their tracking-area callbacks.
  __weak BSTabSearchMenuHelper* weakHelper = helper;
  pointerMonitor = [NSEvent
      addLocalMonitorForEventsMatchingMask:
          NSEventMaskLeftMouseDown | NSEventMaskLeftMouseUp
                                   handler:^NSEvent*(NSEvent* event) {
    BSTabSearchMenuHelper* strongHelper = weakHelper;
    if (!strongHelper) return event;
    NSPoint screenPoint = NSEvent.mouseLocation;
    if (event.type == NSEventTypeLeftMouseDown &&
        [strongHelper submenuItemAtScreenPoint:screenPoint]) {
      // Keep the root menu's tracking loop alive for the matching mouse-up.
      return nil;
    }
    if (event.type == NSEventTypeLeftMouseUp &&
        [strongHelper activateSubmenuItemAtScreenPoint:screenPoint]) {
      return nil;
    }
    return event;
  }];

  // popUpMenuPositioningItem:atLocation:inView: blocks until the
  // menu's tracking loop ends. Item actions fire synchronously
  // during tracking — so by the time this returns helper.selectedTabId
  // is final. The search field gets focused via -menuWillOpen: on the
  // helper (NSMenuDelegate), which schedules makeFirstResponder on the
  // NSEventTrackingRunLoopMode runloop tick.
  NSPoint anchor =
      AnchorPointInView(sourceView, anchorRect,
                        AnchorRectUsesScreenCoordinates(payload),
                        kMenuMinWidth, placement);
  [menu popUpMenuPositioningItem:nil atLocation:anchor inView:sourceView];

  if (keyMonitor) {
    [NSEvent removeMonitor:keyMonitor];
  }
  if (pointerMonitor) {
    [NSEvent removeMonitor:pointerMonitor];
  }
  [TabSearchSessions() removeObjectForKey:promptId];

  *outAction = helper.selectedAction;
  *outTabId = helper.selectedTabId;
  *outRecentlyClosedEntryId = helper.selectedRecentlyClosedEntryId;
  *outRecentlyClosedEntryType = helper.selectedRecentlyClosedEntryType;
  return true;
}

bool HideMenuImpl(NSString* promptId) {
  BSTabSearchSession* session = TabSearchSessions()[promptId];
  if (!session) return false;
  [session.menu cancelTrackingWithoutAnimation];
  [TabSearchSessions() removeObjectForKey:promptId];
  return true;
}

}  // namespace

// MARK: - napi entry points

namespace {

struct ResolvePayload {
  std::string json;
};

void TsfnInvokeJsCallback(napi_env env, napi_value js_callback, void* /*ctx*/,
                          void* data) {
  std::unique_ptr<ResolvePayload> payload(static_cast<ResolvePayload*>(data));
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

void DispatchResolve(napi_threadsafe_function tsfn, NSString* action,
                     NSNumber* tabId,
                     NSString* recentlyClosedEntryId = nil,
                     NSString* recentlyClosedEntryType = nil) {
  auto* payloadOut = new ResolvePayload{};
  NSString* json = SerializeIntent(action, tabId, recentlyClosedEntryId,
                                   recentlyClosedEntryType);
  payloadOut->json = std::string([json UTF8String]);
  napi_acquire_threadsafe_function(tsfn);
  napi_call_threadsafe_function(tsfn, payloadOut, napi_tsfn_blocking);
  napi_release_threadsafe_function(tsfn, napi_tsfn_release);
}

napi_value ShowTabSearchPopover(napi_env env, napi_callback_info info) {
  size_t argc = 5;
  napi_value args[5];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 4) return CreateBoolean(env, false);

  NSString* promptId = GetStringArgument(env, args[0]);
  NSView* sourceView = SourceViewFromHandleBuffer(env, args[1]);
  NSString* payloadJson = GetStringArgument(env, args[2]);
  NSDictionary* payload = ParseJsonPayload(payloadJson);

  napi_value resourceName;
  napi_create_string_utf8(env, "TabSearchMenuResolve", NAPI_AUTO_LENGTH,
                          &resourceName);
  napi_threadsafe_function tsfn = nullptr;
  if (napi_create_threadsafe_function(env, args[3], nullptr, resourceName, 0, 1,
                                      nullptr, nullptr, nullptr,
                                      &TsfnInvokeJsCallback, &tsfn) != napi_ok) {
    return CreateBoolean(env, false);
  }
  napi_unref_threadsafe_function(env, tsfn);

  // Optional 5th arg: preview callback. Fired on every highlight
  // change inside the menu (mouse hover or arrow-key navigation) with
  // the highlighted tabId (or null for non-tab rows / no highlight).
  napi_threadsafe_function previewTsfn = nullptr;
  bool hasPreview = false;
  if (argc >= 5) {
    napi_valuetype previewType;
    if (napi_typeof(env, args[4], &previewType) == napi_ok &&
        previewType == napi_function) {
      napi_value previewResource;
      napi_create_string_utf8(env, "TabSearchMenuPreview", NAPI_AUTO_LENGTH,
                              &previewResource);
      if (napi_create_threadsafe_function(env, args[4], nullptr,
                                          previewResource, 0, 1, nullptr,
                                          nullptr, nullptr,
                                          &TsfnInvokeJsCallback,
                                          &previewTsfn) == napi_ok) {
        napi_unref_threadsafe_function(env, previewTsfn);
        hasPreview = true;
      }
    }
  }

  // popUpMenuPositioningItem must run on the main thread. We
  // dispatch_async so this napi function can return immediately and
  // the tracking loop runs on the main thread without blocking the
  // JS bridge call. Result flows back through tsfn after tracking ends.
  dispatch_async(dispatch_get_main_queue(), ^{
    @autoreleasepool {
      // Build the preview block. Each highlight change fires the
      // preview tsfn with `{tabId: <number>|null}`; the bridge JS
      // forwards to the renderer over IPC.
      void (^previewBlock)(NSNumber*) = nil;
      if (hasPreview) {
        previewBlock = ^(NSNumber* tabId) {
          auto* payloadOut = new ResolvePayload{};
          NSMutableDictionary* dict = [NSMutableDictionary dictionary];
          dict[@"tabId"] = tabId ?: [NSNull null];
          NSData* data = [NSJSONSerialization dataWithJSONObject:dict
                                                         options:0
                                                           error:nil];
          NSString* json = data
              ? [[NSString alloc] initWithData:data
                                     encoding:NSUTF8StringEncoding]
              : @"{\"tabId\":null}";
          payloadOut->json = std::string([json UTF8String]);
          napi_acquire_threadsafe_function(previewTsfn);
          napi_call_threadsafe_function(previewTsfn, payloadOut,
                                        napi_tsfn_blocking);
          napi_release_threadsafe_function(previewTsfn, napi_tsfn_release);
        };
      }
      NSString* selectedAction = nil;
      NSNumber* selectedTabId = nil;
      NSString* selectedRecentlyClosedEntryId = nil;
      NSString* selectedRecentlyClosedEntryType = nil;
      bool ok = ShowMenuImpl(promptId, sourceView, payload, previewBlock,
                             &selectedAction, &selectedTabId,
                             &selectedRecentlyClosedEntryId,
                             &selectedRecentlyClosedEntryType);
      if (hasPreview) {
        // Final cleanup release — counter the create-time owning
        // reference so the tsfn fully releases.
        napi_release_threadsafe_function(previewTsfn,
                                         napi_tsfn_release);
      }
      if (!ok) {
        DispatchResolve(tsfn, @"dismiss", nil);
        return;
      }
      if (selectedAction.length > 0) {
        DispatchResolve(tsfn, selectedAction, selectedTabId,
                        selectedRecentlyClosedEntryId,
                        selectedRecentlyClosedEntryType);
      } else {
        DispatchResolve(tsfn, @"dismiss", nil);
      }
    }
  });

  return CreateBoolean(env, true);
}

napi_value HideTabSearchPopover(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 1) return CreateBoolean(env, false);

  NSString* promptId = GetStringArgument(env, args[0]);
  __block bool result = false;
  if ([NSThread isMainThread]) {
    @autoreleasepool {
      result = HideMenuImpl(promptId);
    }
  } else {
    dispatch_sync(dispatch_get_main_queue(), ^{
      @autoreleasepool {
        result = HideMenuImpl(promptId);
      }
    });
  }
  return CreateBoolean(env, result);
}

napi_value Init(napi_env env, napi_value exports) {
  napi_property_descriptor properties[] = {
      {"showTabSearchPopover", nullptr, ShowTabSearchPopover, nullptr,
       nullptr, nullptr, napi_default, nullptr},
      {"hideTabSearchPopover", nullptr, HideTabSearchPopover, nullptr,
       nullptr, nullptr, napi_default, nullptr},
  };
  napi_define_properties(env, exports,
                         sizeof(properties) / sizeof(properties[0]),
                         properties);
  return exports;
}

}  // namespace

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
