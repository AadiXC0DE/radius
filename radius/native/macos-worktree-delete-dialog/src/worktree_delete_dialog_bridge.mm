// Browser-shell native module: macOS worktree create/delete and extension
// install dialogs.
//
// Presents a full-content AppKit overlay view with a native-drawn translucent
// scrim and Radius-styled dialog card. The overlay is inserted as the top
// AppKit sibling in the host window's content view so it can sit above Electron
// ContentsView/WebContentsView surfaces that renderer DOM cannot cover.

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
  id raw = payload[key];
  return [raw isKindOfClass:[NSString class]] ? (NSString*)raw : fallback;
}

BOOL BoolFromPayload(NSDictionary* payload,
  NSString* key,
  BOOL fallback) {
  id raw = payload[key];
  return [raw isKindOfClass:[NSNumber class]] ? [(NSNumber*)raw boolValue]
                                              : fallback;
}

BOOL ReadPageViewportInsets(NSDictionary* payload,
  NSView* sourceView,
  NSEdgeInsets* result) {
  NSString* presentationScope =
    [StringFromPayload(payload, @"presentationScope", @"window")
      lowercaseString];
  if (![presentationScope isEqualToString:@"page"]) return NO;
  id rawBounds = payload[@"pageViewportBounds"];
  if (![rawBounds isKindOfClass:[NSDictionary class]] || !sourceView ||
      !result) {
    return NO;
  }
  NSDictionary* bounds = (NSDictionary*)rawBounds;
  id rawX = bounds[@"x"];
  id rawY = bounds[@"y"];
  id rawWidth = bounds[@"width"];
  id rawHeight = bounds[@"height"];
  if (![rawX isKindOfClass:[NSNumber class]] ||
      ![rawY isKindOfClass:[NSNumber class]] ||
      ![rawWidth isKindOfClass:[NSNumber class]] ||
      ![rawHeight isKindOfClass:[NSNumber class]]) {
    return NO;
  }

  const CGFloat x = [(NSNumber*)rawX doubleValue];
  const CGFloat y = [(NSNumber*)rawY doubleValue];
  const CGFloat width = [(NSNumber*)rawWidth doubleValue];
  const CGFloat height = [(NSNumber*)rawHeight doubleValue];
  if (!std::isfinite(x) || !std::isfinite(y) || !std::isfinite(width) ||
      !std::isfinite(height) || width <= 0.0 || height <= 0.0) {
    return NO;
  }

  const CGFloat sourceWidth = NSWidth(sourceView.bounds);
  const CGFloat sourceHeight = NSHeight(sourceView.bounds);
  const CGFloat left = MAX(0.0, MIN(sourceWidth, x));
  const CGFloat top = MAX(0.0, MIN(sourceHeight, y));
  const CGFloat rightEdge = MAX(left, MIN(sourceWidth, x + width));
  const CGFloat bottomEdge = MAX(top, MIN(sourceHeight, y + height));
  if (rightEdge <= left || bottomEdge <= top) return NO;

  *result = NSEdgeInsetsMake(
    top,
    left,
    MAX(0.0, sourceHeight - bottomEdge),
    MAX(0.0, sourceWidth - rightEdge));
  return YES;
}

NSArray<NSString*>* StringArrayFromPayload(NSDictionary* payload,
  NSString* key) {
  id raw = payload[key];
  if (![raw isKindOfClass:[NSArray class]]) return @[];
  NSMutableArray<NSString*>* values = [[NSMutableArray alloc] init];
  for (id item in (NSArray*)raw) {
    if (![item isKindOfClass:[NSString class]]) continue;
    NSString* value =
      [(NSString*)item stringByTrimmingCharactersInSet:
          NSCharacterSet.whitespaceAndNewlineCharacterSet];
    if (value.length > 0) [values addObject:value];
  }
  return values;
}

BOOL IsDarkPayload(NSDictionary* payload) {
  return [StringFromPayload(payload, @"appearance", @"light")
    isEqualToString:@"dark"];
}

BOOL IsDangerPayload(NSDictionary* payload) {
  return [StringFromPayload(payload, @"primaryKind", @"primary")
    isEqualToString:@"danger"];
}

NSColor* ColorRGB(int red, int green, int blue, CGFloat alpha = 1.0) {
  return [NSColor colorWithSRGBRed:red / 255.0
                             green:green / 255.0
                              blue:blue / 255.0
                             alpha:alpha];
}

const NSUInteger kMaxIconDataBytes = 512 * 1024;

NSColor* CardBackground(BOOL dark) {
  return dark ? ColorRGB(35, 36, 40) : ColorRGB(252, 252, 253);
}

NSColor* TitleColor(BOOL dark) {
  return dark ? ColorRGB(241, 243, 245) : ColorRGB(31, 35, 40);
}

NSColor* DetailColor(BOOL dark) {
  return dark ? ColorRGB(241, 243, 245, 0.72) : ColorRGB(31, 35, 40, 0.72);
}

NSColor* BorderColor(BOOL dark) {
  return dark ? [NSColor.whiteColor colorWithAlphaComponent:0.12]
              : ColorRGB(31, 35, 40, 0.12);
}

NSColor* SecondaryButtonBackground(BOOL dark) {
  return dark ? [NSColor.whiteColor colorWithAlphaComponent:0.08]
              : [NSColor.whiteColor colorWithAlphaComponent:0.88];
}

NSColor* SecondaryButtonText(BOOL dark) {
  return dark ? ColorRGB(241, 243, 245) : ColorRGB(31, 35, 40);
}

NSColor* PrimaryButtonBackground(BOOL dark) {
  return dark ? ColorRGB(241, 243, 245) : ColorRGB(29, 29, 32);
}

NSColor* PrimaryButtonText(BOOL dark) {
  return dark ? ColorRGB(29, 29, 32) : NSColor.whiteColor;
}

NSColor* DisabledPrimaryButtonBackground(BOOL dark) {
  return dark ? [NSColor.whiteColor colorWithAlphaComponent:0.16]
              : ColorRGB(31, 35, 40, 0.10);
}

NSColor* DisabledPrimaryButtonText(BOOL dark) {
  return dark ? [NSColor.whiteColor colorWithAlphaComponent:0.52]
              : ColorRGB(31, 35, 40, 0.52);
}

NSColor* DangerButtonBackground() {
  return ColorRGB(192, 54, 44);
}

NSAttributedString* ButtonTitle(NSString* title,
  NSColor* color,
  NSFontWeight weight = NSFontWeightRegular) {
  return [[NSAttributedString alloc]
    initWithString:title ?: @""
        attributes:@{
          NSForegroundColorAttributeName : color,
          NSFontAttributeName : [NSFont systemFontOfSize:14 weight:weight],
        }];
}

NSAttributedString* ButtonTitleWithSize(NSString* title,
  NSColor* color,
  CGFloat size,
  NSFontWeight weight = NSFontWeightRegular) {
  return [[NSAttributedString alloc]
    initWithString:title ?: @""
        attributes:@{
          NSForegroundColorAttributeName : color,
          NSFontAttributeName : [NSFont systemFontOfSize:size weight:weight],
        }];
}

CGFloat TextHeight(NSString* text, NSFont* font, CGFloat width) {
  if (text.length == 0) return 0.0;
  NSRect rect =
    [text boundingRectWithSize:NSMakeSize(width, CGFLOAT_MAX)
                       options:NSStringDrawingUsesLineFragmentOrigin |
                               NSStringDrawingUsesFontLeading
                    attributes:@{NSFontAttributeName : font}];
  return ceil(rect.size.height);
}

NSString* TrimmedString(NSString* value);
NSString* DialogCallbackPayload(NSString* decision,
  NSString* value,
  BOOL returnsJson);
NSRect OverlayRectInContainer(NSView* sourceView, NSView* containerView);

} // namespace

@class BSWorktreeDeleteDialogSession;
NSMutableDictionary<NSString*, BSWorktreeDeleteDialogSession*>*
WorktreeDialogSessions();

NSImage* ImageFromDataUrl(NSString* dataUrl) {
  if (![dataUrl hasPrefix:@"data:image/"]) return nil;
  NSRange commaRange = [dataUrl rangeOfString:@","];
  if (commaRange.location == NSNotFound) return nil;

  NSString* metadata =
    [[dataUrl substringToIndex:commaRange.location] lowercaseString];
  NSString* payload = [dataUrl substringFromIndex:commaRange.location + 1];
  NSData* data = nil;
  if ([metadata containsString:@";base64"]) {
    NSUInteger estimatedBytes = (payload.length * 3) / 4;
    if (estimatedBytes > kMaxIconDataBytes) return nil;
    data = [[NSData alloc]
      initWithBase64EncodedString:payload
                          options:NSDataBase64DecodingIgnoreUnknownCharacters];
  } else {
    if ([payload lengthOfBytesUsingEncoding:NSUTF8StringEncoding] >
        kMaxIconDataBytes) {
      return nil;
    }
    NSString* decoded = [payload stringByRemovingPercentEncoding];
    data = [decoded dataUsingEncoding:NSUTF8StringEncoding];
  }
  if (data.length == 0 || data.length > kMaxIconDataBytes) return nil;

  NSImage* image = [[NSImage alloc] initWithData:data];
  return image.isValid ? image : nil;
}

@interface BSWorktreeDeleteFlippedView : NSView
@end

@implementation BSWorktreeDeleteFlippedView
- (BOOL)isFlipped {
  return YES;
}
@end

@interface BSWorktreeDialogInputCell : NSTextFieldCell
@end

@implementation BSWorktreeDialogInputCell

- (NSRect)textRectForBounds:(NSRect)rect {
  rect.origin.x += 12.0;
  rect.size.width -= 24.0;
  rect.origin.y += floor((rect.size.height - 18.0) / 2.0);
  rect.size.height = 18.0;
  return rect;
}

- (NSRect)drawingRectForBounds:(NSRect)rect {
  return [self textRectForBounds:rect];
}

- (NSRect)editingRectForBounds:(NSRect)rect {
  return [self textRectForBounds:rect];
}

- (void)selectWithFrame:(NSRect)rect
                 inView:(NSView*)controlView
                 editor:(NSText*)textObj
               delegate:(id)delegate
                  start:(NSInteger)selStart
                 length:(NSInteger)selLength {
  [super selectWithFrame:[self textRectForBounds:rect]
                  inView:controlView
                  editor:textObj
                delegate:delegate
                   start:selStart
                  length:selLength];
}

- (void)editWithFrame:(NSRect)rect
               inView:(NSView*)controlView
               editor:(NSText*)textObj
             delegate:(id)delegate
                event:(NSEvent*)event {
  [super editWithFrame:[self textRectForBounds:rect]
                inView:controlView
                editor:textObj
              delegate:delegate
                 event:event];
}

@end

@interface BSWorktreeDialogButton : NSButton
@property(nonatomic, assign) BOOL hovering;
@property(nonatomic, assign) CGFloat contentInsetX;
@property(nonatomic, assign) BOOL showsDisclosureChevron;
@property(nonatomic, assign) BOOL disclosureExpanded;
@property(nonatomic, assign) CGFloat labelFontSize;
@property(nonatomic, assign) NSFontWeight labelWeight;
@property(nonatomic, strong) NSTrackingArea* hoverTrackingArea;
@property(nonatomic, copy) NSString* labelText;
@property(nonatomic, strong) NSColor* normalFill;
@property(nonatomic, strong) NSColor* hoverFill;
@property(nonatomic, strong) NSColor* normalTextColor;
@property(nonatomic, strong) NSColor* hoverTextColor;
@property(nonatomic, strong) NSColor* normalBorderColor;
@property(nonatomic, strong) NSColor* hoverBorderColor;
@property(nonatomic, copy) NSString* shortcutText;
@property(nonatomic, assign) BOOL shortcutBadge;
@property(nonatomic, assign) BOOL darkAppearance;
- (void)updateAppearance;
@end

@implementation BSWorktreeDialogButton

- (BOOL)acceptsFirstResponder {
  return YES;
}

- (instancetype)initWithFrame:(NSRect)frame {
  self = [super initWithFrame:frame];
  if (self) {
    self.bordered = NO;
    self.wantsLayer = YES;
    self.buttonType = NSButtonTypeMomentaryChange;
    self.layer.cornerRadius = 10.0;
    self.layer.masksToBounds = YES;
    self.cell.lineBreakMode = NSLineBreakByTruncatingTail;
    self.cell.usesSingleLineMode = YES;
    _labelFontSize = 14.0;
    _labelWeight = NSFontWeightRegular;
  }
  return self;
}

- (void)setHovering:(BOOL)hovering {
  _hovering = hovering;
  [self updateAppearance];
}

- (void)setContentInsetX:(CGFloat)contentInsetX {
  _contentInsetX = contentInsetX;
  [self updateAppearance];
}

- (void)setShowsDisclosureChevron:(BOOL)showsDisclosureChevron {
  _showsDisclosureChevron = showsDisclosureChevron;
  [self setNeedsDisplay:YES];
}

- (void)setDisclosureExpanded:(BOOL)disclosureExpanded {
  _disclosureExpanded = disclosureExpanded;
  [self setNeedsDisplay:YES];
}

- (void)setLabelText:(NSString*)labelText {
  _labelText = [labelText copy];
  [super setTitle:_labelText ?: @""];
  [self updateAppearance];
}

- (void)setNormalFill:(NSColor*)normalFill {
  _normalFill = normalFill;
  [self updateAppearance];
}

- (void)setHoverFill:(NSColor*)hoverFill {
  _hoverFill = hoverFill;
  [self updateAppearance];
}

- (void)setNormalTextColor:(NSColor*)normalTextColor {
  _normalTextColor = normalTextColor;
  [self updateAppearance];
}

- (void)setHoverTextColor:(NSColor*)hoverTextColor {
  _hoverTextColor = hoverTextColor;
  [self updateAppearance];
}

- (void)setNormalBorderColor:(NSColor*)normalBorderColor {
  _normalBorderColor = normalBorderColor;
  [self updateAppearance];
}

- (void)setHoverBorderColor:(NSColor*)hoverBorderColor {
  _hoverBorderColor = hoverBorderColor;
  [self updateAppearance];
}

- (void)setShortcutText:(NSString*)shortcutText {
  _shortcutText = [shortcutText copy];
  [self updateAppearance];
}

- (void)setShortcutBadge:(BOOL)shortcutBadge {
  _shortcutBadge = shortcutBadge;
  [self setNeedsDisplay:YES];
}

- (void)setDarkAppearance:(BOOL)darkAppearance {
  _darkAppearance = darkAppearance;
  [self setNeedsDisplay:YES];
}

- (void)setLabelFontSize:(CGFloat)labelFontSize {
  _labelFontSize = labelFontSize;
  [self updateAppearance];
}

- (void)setLabelWeight:(NSFontWeight)labelWeight {
  _labelWeight = labelWeight;
  [self updateAppearance];
}

- (void)updateTrackingAreas {
  [super updateTrackingAreas];
  if (self.hoverTrackingArea) {
    [self removeTrackingArea:self.hoverTrackingArea];
  }
  self.hoverTrackingArea =
    [[NSTrackingArea alloc] initWithRect:NSZeroRect
                                 options:NSTrackingMouseEnteredAndExited |
                                         NSTrackingActiveInKeyWindow |
                                         NSTrackingInVisibleRect
                                   owner:self
                                userInfo:nil];
  [self addTrackingArea:self.hoverTrackingArea];
}

- (void)mouseEntered:(NSEvent*)event {
  (void)event;
  self.hovering = YES;
}

- (void)mouseExited:(NSEvent*)event {
  (void)event;
  self.hovering = NO;
}

- (void)resetCursorRects {
  [super resetCursorRects];
  [self addCursorRect:self.bounds cursor:NSCursor.pointingHandCursor];
}

- (void)drawRect:(NSRect)dirtyRect {
  [super drawRect:dirtyRect];
  if (self.shortcutText.length > 0) {
    NSColor* textColor = self.hovering && self.hoverTextColor
                           ? self.hoverTextColor
                           : self.normalTextColor;
    NSFont* labelFont =
      [NSFont systemFontOfSize:self.labelFontSize
                        weight:self.labelWeight];
    NSDictionary* labelAttributes = @{
      NSFontAttributeName : labelFont,
      NSForegroundColorAttributeName : textColor ?: NSColor.labelColor,
    };
    NSSize labelSize = [self.labelText sizeWithAttributes:labelAttributes];
    NSFont* shortcutFont =
      [NSFont systemFontOfSize:self.shortcutBadge ? 10.0 : 14.0
                        weight:NSFontWeightMedium];
    NSColor* shortcutColor = self.shortcutBadge
                               ? (self.darkAppearance
                                     ? [NSColor.whiteColor colorWithAlphaComponent:0.56]
                                     : ColorRGB(31, 35, 40, 0.48))
                               : [textColor colorWithAlphaComponent:0.62];
    NSDictionary* shortcutAttributes = @{
      NSFontAttributeName : shortcutFont,
      NSForegroundColorAttributeName : shortcutColor,
    };
    NSSize shortcutSize =
      [self.shortcutText sizeWithAttributes:shortcutAttributes];
    const CGFloat gap = self.shortcutBadge ? 8.0 : 6.0;
    const CGFloat shortcutWidth = self.shortcutBadge
                                    ? MAX(26.0, ceil(shortcutSize.width) + 10.0)
                                    : ceil(shortcutSize.width);
    CGFloat contentWidth = ceil(labelSize.width) + gap + shortcutWidth;
    CGFloat contentX = floor((self.bounds.size.width - contentWidth) / 2.0);
    CGFloat labelY = floor((self.bounds.size.height - labelSize.height) / 2.0);
    [self.labelText drawAtPoint:NSMakePoint(contentX, labelY)
                 withAttributes:labelAttributes];

    NSRect shortcutRect = NSMakeRect(
      contentX + ceil(labelSize.width) + gap,
      floor((self.bounds.size.height - 17.0) / 2.0),
      shortcutWidth,
      17.0);
    if (self.shortcutBadge) {
      NSBezierPath* badge =
        [NSBezierPath bezierPathWithRoundedRect:shortcutRect
                                        xRadius:5.0
                                        yRadius:5.0];
      NSColor* badgeFill = self.darkAppearance
                             ? [NSColor.whiteColor colorWithAlphaComponent:0.09]
                             : [NSColor.whiteColor colorWithAlphaComponent:0.88];
      [badgeFill setFill];
      [badge fill];
      NSColor* badgeBorder = self.darkAppearance
                               ? [NSColor.whiteColor colorWithAlphaComponent:0.10]
                               : ColorRGB(31, 35, 40, 0.08);
      [badgeBorder setStroke];
      badge.lineWidth = 1.0;
      [badge stroke];
    }
    [self.shortcutText
         drawAtPoint:NSMakePoint(
                       floor(NSMidX(shortcutRect) - (shortcutSize.width / 2.0)),
                       floor(NSMidY(shortcutRect) - (shortcutSize.height / 2.0)))
      withAttributes:shortcutAttributes];
  }
  if (!self.showsDisclosureChevron) return;

  CGFloat centerY = NSMidY(self.bounds);
  NSBezierPath* chevron = [[NSBezierPath alloc] init];
  if (self.disclosureExpanded) {
    CGFloat down = self.isFlipped ? 1.0 : -1.0;
    [chevron moveToPoint:NSMakePoint(9.0, centerY - down * 1.75)];
    [chevron lineToPoint:NSMakePoint(12.0, centerY + down * 1.75)];
    [chevron lineToPoint:NSMakePoint(15.0, centerY - down * 1.75)];
  } else {
    [chevron moveToPoint:NSMakePoint(10.25, centerY - 3.0)];
    [chevron lineToPoint:NSMakePoint(13.75, centerY)];
    [chevron lineToPoint:NSMakePoint(10.25, centerY + 3.0)];
  }
  chevron.lineWidth = 1.25;
  chevron.lineCapStyle = NSLineCapStyleRound;
  chevron.lineJoinStyle = NSLineJoinStyleRound;
  NSColor* chevronColor = self.hovering && self.hoverTextColor
                            ? self.hoverTextColor
                            : self.normalTextColor;
  [(chevronColor ?: NSColor.labelColor) setStroke];
  [chevron stroke];
}

- (void)updateAppearance {
  if (!self.layer || !self.enabled) return;
  NSColor* fill = self.hovering && self.hoverFill ? self.hoverFill
                                                  : self.normalFill;
  self.layer.backgroundColor = (fill ?: NSColor.clearColor).CGColor;
  NSColor* textColor = self.hovering && self.hoverTextColor
                         ? self.hoverTextColor
                         : self.normalTextColor;
  NSMutableParagraphStyle* paragraphStyle =
    [[NSMutableParagraphStyle alloc] init];
  paragraphStyle.alignment = self.alignment;
  paragraphStyle.firstLineHeadIndent = self.contentInsetX;
  paragraphStyle.headIndent = self.contentInsetX;
  self.attributedTitle = [[NSAttributedString alloc]
    initWithString:self.shortcutText.length > 0 ? @"" : (self.labelText ?: @"")
        attributes:@{
          NSForegroundColorAttributeName : textColor ?: NSColor.labelColor,
          NSFontAttributeName : [NSFont systemFontOfSize:self.labelFontSize
                                                  weight:self.labelWeight],
          NSParagraphStyleAttributeName : paragraphStyle,
        }];
  NSColor* borderColor = self.hovering && self.hoverBorderColor
                           ? self.hoverBorderColor
                           : self.normalBorderColor;
  self.layer.borderColor = (borderColor ?: NSColor.clearColor).CGColor;
  self.layer.borderWidth = borderColor ? 1.0 : 0.0;
  [self setNeedsDisplay:YES];
}

@end

@interface BSWorktreeCloseButton : NSButton
@property(nonatomic, assign) BOOL dark;
@property(nonatomic, assign) BOOL hovering;
@property(nonatomic, strong) NSTrackingArea* hoverTrackingArea;
@end

@implementation BSWorktreeCloseButton

- (BOOL)acceptsFirstResponder {
  return YES;
}

- (instancetype)initWithFrame:(NSRect)frame {
  self = [super initWithFrame:frame];
  if (self) {
    self.bordered = NO;
    self.wantsLayer = YES;
    self.buttonType = NSButtonTypeMomentaryChange;
    self.layer.cornerRadius = 14.0;
    self.layer.masksToBounds = YES;
    [self updateAppearance];
  }
  return self;
}

- (void)setDark:(BOOL)dark {
  _dark = dark;
  [self updateAppearance];
}

- (void)setHovering:(BOOL)hovering {
  _hovering = hovering;
  [self updateAppearance];
}

- (void)updateTrackingAreas {
  [super updateTrackingAreas];
  if (self.hoverTrackingArea) {
    [self removeTrackingArea:self.hoverTrackingArea];
  }
  self.hoverTrackingArea =
    [[NSTrackingArea alloc] initWithRect:NSZeroRect
                                 options:NSTrackingMouseEnteredAndExited |
                                         NSTrackingActiveInKeyWindow |
                                         NSTrackingInVisibleRect
                                   owner:self
                                userInfo:nil];
  [self addTrackingArea:self.hoverTrackingArea];
}

- (void)mouseEntered:(NSEvent*)event {
  (void)event;
  self.hovering = YES;
}

- (void)mouseExited:(NSEvent*)event {
  (void)event;
  self.hovering = NO;
}

- (void)resetCursorRects {
  [super resetCursorRects];
  [self addCursorRect:self.bounds cursor:NSCursor.pointingHandCursor];
}

- (void)updateAppearance {
  if (!self.layer) return;
  NSColor* background =
    self.hovering ? (self.dark ? [NSColor.whiteColor colorWithAlphaComponent:0.10]
                               : ColorRGB(31, 35, 40, 0.08))
                  : NSColor.clearColor;
  self.layer.backgroundColor = background.CGColor;
  NSColor* color =
    self.dark
      ? [NSColor.whiteColor colorWithAlphaComponent:self.hovering ? 0.88 : 0.62]
      : ColorRGB(31, 35, 40, self.hovering ? 0.82 : 0.58);
  self.attributedTitle =
    ButtonTitleWithSize(@"×", color, 17.0, NSFontWeightRegular);
}

@end

@interface BSBookmarkAddressCancelButton : NSButton
@property(nonatomic, assign) BOOL dark;
@property(nonatomic, assign) BOOL hovering;
@property(nonatomic, strong) NSTrackingArea* hoverTrackingArea;
@end

@implementation BSBookmarkAddressCancelButton

- (instancetype)initWithFrame:(NSRect)frame {
  self = [super initWithFrame:frame];
  if (self) {
    self.bordered = NO;
    self.title = @"";
    self.wantsLayer = YES;
    self.buttonType = NSButtonTypeMomentaryChange;
    self.layer.cornerRadius = 10.0;
    self.layer.masksToBounds = YES;
    [self updateAppearance];
  }
  return self;
}

- (void)setDark:(BOOL)dark {
  _dark = dark;
  [self updateAppearance];
}

- (void)setHovering:(BOOL)hovering {
  _hovering = hovering;
  [self updateAppearance];
}

- (void)updateTrackingAreas {
  [super updateTrackingAreas];
  if (self.hoverTrackingArea) {
    [self removeTrackingArea:self.hoverTrackingArea];
  }
  self.hoverTrackingArea =
    [[NSTrackingArea alloc] initWithRect:NSZeroRect
                                 options:NSTrackingMouseEnteredAndExited |
                                         NSTrackingActiveInKeyWindow |
                                         NSTrackingInVisibleRect
                                   owner:self
                                userInfo:nil];
  [self addTrackingArea:self.hoverTrackingArea];
}

- (void)mouseEntered:(NSEvent*)event {
  (void)event;
  self.hovering = YES;
}

- (void)mouseExited:(NSEvent*)event {
  (void)event;
  self.hovering = NO;
}

- (void)updateAppearance {
  if (!self.layer) return;
  NSColor* fill = self.dark
                    ? [NSColor.whiteColor
                        colorWithAlphaComponent:self.hovering ? 0.12 : 0.08]
                    : (self.hovering ? ColorRGB(232, 232, 235)
                                     : ColorRGB(242, 242, 244));
  self.layer.backgroundColor = fill.CGColor;
  [self setNeedsDisplay:YES];
}

- (void)drawRect:(NSRect)dirtyRect {
  (void)dirtyRect;
  NSString* label = @"Cancel";
  NSFont* labelFont =
    [NSFont systemFontOfSize:13.0
                      weight:NSFontWeightSemibold];
  NSColor* labelColor = SecondaryButtonText(self.dark);
  NSDictionary* labelAttributes = @{
    NSFontAttributeName : labelFont,
    NSForegroundColorAttributeName : labelColor,
  };
  NSSize labelSize = [label sizeWithAttributes:labelAttributes];

  const CGFloat badgeWidth = 26.0;
  const CGFloat badgeHeight = 17.0;
  const CGFloat gap = 8.0;
  CGFloat contentWidth = ceil(labelSize.width) + gap + badgeWidth;
  CGFloat contentX = floor((self.bounds.size.width - contentWidth) / 2.0);
  CGFloat labelY = floor((self.bounds.size.height - labelSize.height) / 2.0);
  [label drawAtPoint:NSMakePoint(contentX, labelY)
      withAttributes:labelAttributes];

  NSRect badgeRect = NSMakeRect(
    contentX + ceil(labelSize.width) + gap,
    floor((self.bounds.size.height - badgeHeight) / 2.0), badgeWidth,
    badgeHeight);
  NSBezierPath* badge =
    [NSBezierPath bezierPathWithRoundedRect:badgeRect
                                    xRadius:5.0
                                    yRadius:5.0];
  NSColor* badgeFill =
    self.dark ? [NSColor.whiteColor colorWithAlphaComponent:0.09]
              : [NSColor.whiteColor colorWithAlphaComponent:0.86];
  [badgeFill setFill];
  [badge fill];
  NSColor* badgeBorder =
    self.dark ? [NSColor.whiteColor colorWithAlphaComponent:0.12]
              : ColorRGB(31, 35, 40, 0.12);
  [badgeBorder setStroke];
  badge.lineWidth = 1.0;
  [badge stroke];

  NSString* shortcut = @"esc";
  NSFont* shortcutFont =
    [NSFont systemFontOfSize:10.0
                      weight:NSFontWeightMedium];
  NSColor* shortcutColor =
    self.dark ? [NSColor.whiteColor colorWithAlphaComponent:0.62]
              : ColorRGB(31, 35, 40, 0.52);
  NSDictionary* shortcutAttributes = @{
    NSFontAttributeName : shortcutFont,
    NSForegroundColorAttributeName : shortcutColor,
  };
  NSSize shortcutSize = [shortcut sizeWithAttributes:shortcutAttributes];
  [shortcut
       drawAtPoint:NSMakePoint(
                     floor(NSMidX(badgeRect) - (shortcutSize.width / 2.0)),
                     floor(NSMidY(badgeRect) - (shortcutSize.height / 2.0)))
    withAttributes:shortcutAttributes];
}

@end

@interface BSExtensionInstallButton : NSButton
@property(nonatomic, assign) BOOL hovering;
@property(nonatomic, strong) NSTrackingArea* hoverTrackingArea;
@property(nonatomic, copy) NSString* labelText;
@property(nonatomic, strong) NSColor* normalFill;
@property(nonatomic, strong) NSColor* hoverFill;
@property(nonatomic, strong) NSColor* normalTextColor;
@property(nonatomic, strong) NSColor* hoverTextColor;
@end

@implementation BSExtensionInstallButton

- (instancetype)initWithFrame:(NSRect)frame {
  self = [super initWithFrame:frame];
  if (self) {
    self.bordered = NO;
    self.wantsLayer = YES;
    self.buttonType = NSButtonTypeMomentaryChange;
    self.layer.cornerRadius = 8.0;
    self.layer.masksToBounds = YES;
    self.cell.lineBreakMode = NSLineBreakByTruncatingTail;
    self.cell.usesSingleLineMode = YES;
  }
  return self;
}

- (void)setHovering:(BOOL)hovering {
  _hovering = hovering;
  [self updateAppearance];
}

- (void)setNormalFill:(NSColor*)normalFill {
  _normalFill = normalFill;
  [self updateAppearance];
}

- (void)setHoverFill:(NSColor*)hoverFill {
  _hoverFill = hoverFill;
  [self updateAppearance];
}

- (void)setLabelText:(NSString*)labelText {
  _labelText = [labelText copy];
  [self updateAppearance];
}

- (void)setNormalTextColor:(NSColor*)normalTextColor {
  _normalTextColor = normalTextColor;
  [self updateAppearance];
}

- (void)setHoverTextColor:(NSColor*)hoverTextColor {
  _hoverTextColor = hoverTextColor;
  [self updateAppearance];
}

- (void)updateTrackingAreas {
  [super updateTrackingAreas];
  if (self.hoverTrackingArea) {
    [self removeTrackingArea:self.hoverTrackingArea];
  }
  self.hoverTrackingArea =
    [[NSTrackingArea alloc] initWithRect:NSZeroRect
                                 options:NSTrackingMouseEnteredAndExited |
                                         NSTrackingActiveInKeyWindow |
                                         NSTrackingInVisibleRect
                                   owner:self
                                userInfo:nil];
  [self addTrackingArea:self.hoverTrackingArea];
}

- (void)mouseEntered:(NSEvent*)event {
  (void)event;
  self.hovering = YES;
}

- (void)mouseExited:(NSEvent*)event {
  (void)event;
  self.hovering = NO;
}

- (void)updateAppearance {
  if (!self.layer) return;
  NSColor* fill = self.hovering && self.hoverFill ? self.hoverFill
                                                  : self.normalFill;
  self.layer.backgroundColor = (fill ?: NSColor.clearColor).CGColor;
  NSColor* textColor = self.hovering && self.hoverTextColor
                         ? self.hoverTextColor
                         : self.normalTextColor;
  self.attributedTitle =
    [[NSAttributedString alloc]
      initWithString:self.labelText ?: @""
          attributes:@{
            NSForegroundColorAttributeName : textColor ?: NSColor.labelColor,
            NSFontAttributeName : [NSFont systemFontOfSize:13
                                                    weight:NSFontWeightSemibold],
          }];
}

@end

@interface BSExtensionInstallIconView : NSView
@property(nonatomic, assign) BOOL appIcon;
@property(nonatomic, strong) NSImage* image;
@end

@implementation BSExtensionInstallIconView

- (void)drawRect:(NSRect)dirtyRect {
  (void)dirtyRect;
  NSRect bounds = NSInsetRect(self.bounds, 0.5, 0.5);
  NSBezierPath* outer =
    [NSBezierPath bezierPathWithRoundedRect:bounds
                                    xRadius:8.0
                                    yRadius:8.0];

  if (self.image && self.image.isValid) {
    if (self.appIcon) {
      [ColorRGB(246, 244, 239) setFill];
      [outer fill];
    }
    [NSGraphicsContext saveGraphicsState];
    [outer addClip];
    NSRect imageRect = self.appIcon ? NSInsetRect(bounds, 2.0, 2.0) : bounds;
    [self.image drawInRect:imageRect
                  fromRect:NSZeroRect
                 operation:NSCompositingOperationSourceOver
                  fraction:1.0
            respectFlipped:YES
                     hints:nil];
    [NSGraphicsContext restoreGraphicsState];
    if (self.appIcon) {
      [ColorRGB(0, 0, 0, 0.12) setStroke];
      outer.lineWidth = 1.0;
      [outer stroke];
    }
    return;
  }

  if (self.appIcon) {
    [ColorRGB(246, 244, 239) setFill];
    [outer fill];
    [ColorRGB(0, 0, 0, 0.12) setStroke];
    outer.lineWidth = 1.0;
    [outer stroke];

    NSBezierPath* logo = [[NSBezierPath alloc] init];
    [logo moveToPoint:NSMakePoint(7.4, 19.5)];
    [logo lineToPoint:NSMakePoint(12.9, 7.0)];
    [logo curveToPoint:NSMakePoint(15.4, 7.0)
         controlPoint1:NSMakePoint(13.4, 5.9)
         controlPoint2:NSMakePoint(14.9, 5.9)];
    [logo lineToPoint:NSMakePoint(20.7, 19.5)];
    [logo curveToPoint:NSMakePoint(18.9, 21.2)
         controlPoint1:NSMakePoint(21.2, 20.7)
         controlPoint2:NSMakePoint(20.0, 21.8)];
    [logo lineToPoint:NSMakePoint(14.1, 18.4)];
    [logo lineToPoint:NSMakePoint(9.2, 21.2)];
    [logo curveToPoint:NSMakePoint(7.4, 19.5)
         controlPoint1:NSMakePoint(8.1, 21.8)
         controlPoint2:NSMakePoint(6.9, 20.7)];
    [logo closePath];
    [ColorRGB(17, 24, 39) setFill];
    [logo fill];
    return;
  }

  NSGradient* gradient =
    [[NSGradient alloc] initWithColors:@[
      ColorRGB(232, 238, 249),
      ColorRGB(255, 255, 255),
      ColorRGB(214, 231, 255),
    ]];
  [gradient drawInBezierPath:outer angle:315.0];
  [ColorRGB(0, 0, 0, 0.15) setStroke];
  outer.lineWidth = 1.0;
  [outer stroke];

  NSBezierPath* block =
    [NSBezierPath bezierPathWithRoundedRect:NSInsetRect(bounds, 7.0, 7.0)
                                    xRadius:4.0
                                    yRadius:4.0];
  [ColorRGB(56, 90, 124, 0.82) setFill];
  [block fill];
}

@end

@interface BSExtensionInstallArrowView : NSView
@end

@implementation BSExtensionInstallArrowView

- (void)drawRect:(NSRect)dirtyRect {
  (void)dirtyRect;
  NSBezierPath* arrow = [[NSBezierPath alloc] init];
  CGFloat centerY = NSMidY(self.bounds);
  CGFloat leftX = NSMinX(self.bounds) + 2.0;
  CGFloat rightX = NSMaxX(self.bounds) - 2.0;
  CGFloat arm = 5.5;

  [arrow moveToPoint:NSMakePoint(rightX, centerY)];
  [arrow lineToPoint:NSMakePoint(leftX, centerY)];
  [arrow lineToPoint:NSMakePoint(leftX + arm, centerY + arm)];
  [arrow moveToPoint:NSMakePoint(leftX, centerY)];
  [arrow lineToPoint:NSMakePoint(leftX + arm, centerY - arm)];

  arrow.lineWidth = 2.6;
  arrow.lineCapStyle = NSLineCapStyleRound;
  arrow.lineJoinStyle = NSLineJoinStyleRound;
  [ColorRGB(92, 92, 97) setStroke];
  [arrow stroke];
}

@end

@interface BSWorktreeDeleteDialogRootView : BSWorktreeDeleteFlippedView
@property(nonatomic, weak) BSWorktreeDeleteDialogSession* session;
@property(nonatomic, strong) NSView* cardView;
@property(nonatomic, assign) BOOL dark;
@property(nonatomic, assign) BOOL strongScrim;
@end

@interface BSWorktreeDialogCardView : BSWorktreeDeleteFlippedView
@property(nonatomic, weak) BSWorktreeDeleteDialogSession* session;
@end

@interface BSWorktreeDeleteDialogSession : NSObject <NSTextFieldDelegate>
@property(nonatomic, copy) NSString* promptId;
@property(nonatomic, weak) NSWindow* parentWindow;
@property(nonatomic, weak) NSView* sourceView;
@property(nonatomic, weak) NSView* containerView;
@property(nonatomic, strong) BSWorktreeDeleteDialogRootView* overlayView;
@property(nonatomic, weak) NSTextField* inputField;
@property(nonatomic, weak) NSTextField* validationLabel;
@property(nonatomic, weak) NSButton* primaryButton;
@property(nonatomic, weak) BSWorktreeDialogButton* technicalDetailsButton;
@property(nonatomic, weak) NSScrollView* technicalDetailsScrollView;
@property(nonatomic, weak) NSView* dialogCard;
@property(nonatomic, strong) NSArray<NSButton*>* actionButtons;
@property(nonatomic, strong) NSArray<NSView*>* focusableControls;
@property(nonatomic, assign) BOOL resolved;
@property(nonatomic, assign) BOOL dark;
@property(nonatomic, assign) BOOL hasCancel;
@property(nonatomic, assign) BOOL hasSecondary;
@property(nonatomic, assign) BOOL technicalDetailsExpanded;
@property(nonatomic, assign) CGFloat collapsedActionY;
@property(nonatomic, assign) CGFloat expandedActionY;
@property(nonatomic, assign) CGFloat collapsedCardHeight;
@property(nonatomic, assign) CGFloat expandedCardHeight;
@property(nonatomic, assign) BOOL requiresInput;
@property(nonatomic, assign) BOOL allowsEmptyInput;
@property(nonatomic, assign) BOOL returnsJson;
@property(nonatomic, assign) BOOL acceptsReturnKey;
@property(nonatomic, assign) BOOL trapsFocus;
@property(nonatomic, assign) BOOL dismissesOnOutsideClick;
@property(nonatomic, assign) BOOL bookmarkAddressStyle;
@property(nonatomic, assign) BOOL settingsModalStyle;
@property(nonatomic, assign) BOOL pageScoped;
@property(nonatomic, assign) BOOL keyboardActive;
@property(nonatomic, assign) NSEdgeInsets pageViewportInsets;
@property(nonatomic, assign) napi_threadsafe_function tsfn;
@property(nonatomic, assign) napi_threadsafe_function activationTsfn;
@property(nonatomic, copy) NSString* validationMessage;
@property(nonatomic, strong) id keyMonitor;
@property(nonatomic, strong) id parentCloseObserver;
@property(nonatomic, strong) id parentMoveObserver;
@property(nonatomic, strong) id parentResizeObserver;
- (void)resolveWithDecision:(NSString*)decision;
- (void)resolveWithDecision:(NSString*)decision value:(NSString*)value;
- (void)closeWithoutCallback;
- (void)updateInputAppearanceFocused:(BOOL)focused;
- (void)setPrimaryButtonEnabledForInput:(BOOL)enabled;
- (void)primaryClicked:(id)sender;
- (void)secondaryClicked:(id)sender;
- (void)technicalDetailsClicked:(id)sender;
- (void)cancelClicked:(id)sender;
- (void)closeClicked:(id)sender;
- (void)advanceFocusBackward:(BOOL)backward;
- (BOOL)ownsFirstResponder;
- (void)focusInitialControl;
- (void)requestActivation;
- (NSRect)overlayRect;
- (void)parentFrameChanged;
@end

@implementation BSWorktreeDeleteDialogRootView

- (BOOL)acceptsFirstResponder {
  return YES;
}

- (void)centerCard {
  if (!self.cardView) return;
  NSRect frame = self.cardView.frame;
  frame.origin.x = floor((self.bounds.size.width - frame.size.width) / 2.0);
  frame.origin.y = floor((self.bounds.size.height - frame.size.height) / 2.0);
  self.cardView.frame = frame;
}

- (void)layout {
  [super layout];
  [self centerCard];
}

- (void)drawRect:(NSRect)dirtyRect {
  (void)dirtyRect;
  CGFloat alpha = self.strongScrim ? (self.dark ? 0.42 : 0.36)
                                   : (self.dark ? 0.28 : 0.16);
  NSColor* fill = self.dark ? ColorRGB(2, 6, 23, alpha)
                            : ColorRGB(15, 23, 42, alpha);
  [fill setFill];
  NSRectFill(self.bounds);
}

- (void)mouseDown:(NSEvent*)event {
  [self.session requestActivation];
  NSPoint point = [self convertPoint:event.locationInWindow fromView:nil];
  if (self.cardView && NSPointInRect(point, self.cardView.frame)) {
    return;
  }
  if (!self.session.dismissesOnOutsideClick) {
    [self.session.parentWindow makeFirstResponder:self];
    return;
  }
  [self.session resolveWithDecision:self.session.hasCancel ? @"cancel"
                                                           : @"dismiss"];
}

@end

@implementation BSWorktreeDialogCardView

- (BOOL)acceptsFirstResponder {
  return YES;
}

- (BOOL)view:(NSView*)view isDescendantOf:(NSView*)ancestor {
  for (NSView* current = view; current; current = current.superview) {
    if (current == ancestor) return YES;
  }
  return NO;
}

- (void)mouseDown:(NSEvent*)event {
  [self.session requestActivation];
  NSPoint point = [self convertPoint:event.locationInWindow fromView:nil];
  NSView* hitView = [self hitTest:point];
  BOOL clickedInput =
    self.session.inputField &&
    [self view:hitView
      isDescendantOf:self.session.inputField];
  BOOL clickedButton = [hitView isKindOfClass:[NSButton class]];
  BOOL clickedSelectableText =
    [hitView isKindOfClass:[NSTextField class]] &&
    ((NSTextField*)hitView).selectable;
  if (clickedInput || clickedButton || clickedSelectableText) return;
  [self.session.parentWindow makeFirstResponder:self];
}

@end

@implementation BSWorktreeDeleteDialogSession

- (void)dealloc {
  [self removeObservers];
}

- (void)removeObservers {
  NSNotificationCenter* center = NSNotificationCenter.defaultCenter;
  if (self.parentCloseObserver) {
    [center removeObserver:self.parentCloseObserver];
    self.parentCloseObserver = nil;
  }
  if (self.parentMoveObserver) {
    [center removeObserver:self.parentMoveObserver];
    self.parentMoveObserver = nil;
  }
  if (self.parentResizeObserver) {
    [center removeObserver:self.parentResizeObserver];
    self.parentResizeObserver = nil;
  }
  if (self.keyMonitor) {
    [NSEvent removeMonitor:self.keyMonitor];
    self.keyMonitor = nil;
  }
}

- (void)resolveWithDecision:(NSString*)decision {
  [self resolveWithDecision:decision value:nil];
}

- (void)resolveWithDecision:(NSString*)decision value:(NSString*)value {
  if (self.resolved) return;
  self.resolved = YES;

  if (self.tsfn) {
    napi_threadsafe_function tsfn = self.tsfn;
    self.tsfn = nullptr;
    NSString* callbackPayload =
      DialogCallbackPayload(decision ?: @"dismiss", value, self.returnsJson);
    auto payload =
      std::make_unique<std::string>([callbackPayload UTF8String]);
    if (napi_acquire_threadsafe_function(tsfn) == napi_ok) {
      napi_status callStatus =
        napi_call_threadsafe_function(tsfn, payload.get(), napi_tsfn_blocking);
      napi_release_threadsafe_function(tsfn, napi_tsfn_release);
      if (callStatus == napi_ok) {
        payload.release();
      }
    }
    napi_release_threadsafe_function(tsfn, napi_tsfn_release);
  }

  [self closeWithoutCallback];
}

- (void)closeWithoutCallback {
  [self removeObservers];
  if (self.activationTsfn) {
    napi_threadsafe_function activationTsfn = self.activationTsfn;
    self.activationTsfn = nullptr;
    napi_release_threadsafe_function(activationTsfn, napi_tsfn_release);
  }
  [self.overlayView removeFromSuperview];
  self.overlayView = nil;
  self.parentWindow = nil;
  self.sourceView = nil;
  self.containerView = nil;
  [WorktreeDialogSessions() removeObjectForKey:self.promptId];
}

- (void)updateInputAppearanceFocused:(BOOL)focused {
  if (!self.inputField.layer) return;
  BOOL dark = self.dark;
  if (self.settingsModalStyle) {
    self.inputField.layer.borderColor = NSColor.clearColor.CGColor;
    self.inputField.layer.borderWidth = 0.0;
    return;
  }
  if (self.bookmarkAddressStyle) {
    self.inputField.layer.borderColor = ColorRGB(74, 149, 255).CGColor;
    self.inputField.layer.borderWidth = 2.0;
    return;
  }
  self.inputField.layer.borderColor =
    (focused ? (dark ? [NSColor.whiteColor colorWithAlphaComponent:0.24]
                     : ColorRGB(31, 35, 40, 0.28))
             : BorderColor(dark))
      .CGColor;
  self.inputField.layer.borderWidth = 1.0;
}

- (void)setPrimaryButtonEnabledForInput:(BOOL)enabled {
  if (!self.primaryButton) return;
  self.primaryButton.enabled = enabled;
  if (!self.primaryButton.layer) return;
  self.primaryButton.layer.backgroundColor =
    (enabled ? PrimaryButtonBackground(self.dark)
             : DisabledPrimaryButtonBackground(self.dark))
      .CGColor;
  self.primaryButton.attributedTitle =
    ButtonTitle(self.primaryButton.title ?: @"",
      enabled ? PrimaryButtonText(self.dark)
              : DisabledPrimaryButtonText(self.dark));
}

- (void)primaryClicked:(id)sender {
  if (sender) [self requestActivation];
  if (self.requiresInput) {
    NSString* rawValue = self.inputField.stringValue ?: @"";
    NSString* value = self.allowsEmptyInput ? rawValue : TrimmedString(rawValue);
    if (!self.allowsEmptyInput && value.length == 0) {
      self.validationLabel.stringValue =
        self.validationMessage ?: @"Worktree name is required.";
      self.validationLabel.hidden = NO;
      [self.parentWindow makeFirstResponder:self.inputField];
      return;
    }
    [self resolveWithDecision:@"accept" value:value];
    return;
  }
  [self resolveWithDecision:@"accept" value:nil];
}

- (void)secondaryClicked:(id)sender {
  if (sender) [self requestActivation];
  [self resolveWithDecision:@"secondary" value:nil];
}

- (void)technicalDetailsClicked:(id)sender {
  if (sender) [self requestActivation];
  if (!self.dialogCard || !self.technicalDetailsButton ||
      !self.technicalDetailsScrollView) {
    return;
  }
  self.technicalDetailsExpanded = !self.technicalDetailsExpanded;
  self.technicalDetailsScrollView.hidden = !self.technicalDetailsExpanded;
  self.technicalDetailsButton.disclosureExpanded =
    self.technicalDetailsExpanded;

  CGFloat actionY = self.technicalDetailsExpanded
                      ? self.expandedActionY
                      : self.collapsedActionY;
  for (NSButton* button in self.actionButtons) {
    NSRect frame = button.frame;
    frame.origin.y = actionY;
    button.frame = frame;
  }
  NSRect cardFrame = self.dialogCard.frame;
  cardFrame.size.height = self.technicalDetailsExpanded
                            ? self.expandedCardHeight
                            : self.collapsedCardHeight;
  self.dialogCard.frame = cardFrame;
  [self.overlayView centerCard];
}

- (void)cancelClicked:(id)sender {
  if (sender) [self requestActivation];
  [self resolveWithDecision:self.hasCancel ? @"cancel" : @"dismiss"];
}

- (void)closeClicked:(id)sender {
  if (sender) [self requestActivation];
  [self resolveWithDecision:self.hasCancel ? @"cancel" : @"dismiss"];
}

- (void)advanceFocusBackward:(BOOL)backward {
  if (self.focusableControls.count == 0 || !self.parentWindow) return;

  NSMutableArray<NSView*>* eligibleControls = [[NSMutableArray alloc] init];
  for (NSView* control in self.focusableControls) {
    if (!control || control.hidden || !control.window) continue;
    if ([control isKindOfClass:[NSControl class]] &&
        !((NSControl*)control).enabled) {
      continue;
    }
    [eligibleControls addObject:control];
  }
  if (eligibleControls.count == 0) return;

  NSResponder* responder = self.parentWindow.firstResponder;
  NSInteger currentIndex = NSNotFound;
  for (NSUInteger index = 0; index < eligibleControls.count; index++) {
    NSView* control = eligibleControls[index];
    if (responder == control ||
        (control == self.inputField && self.inputField.currentEditor == responder)) {
      currentIndex = (NSInteger)index;
      break;
    }
  }

  NSInteger nextIndex;
  if (currentIndex == NSNotFound) {
    nextIndex = backward ? (NSInteger)eligibleControls.count - 1 : 0;
  } else if (backward) {
    nextIndex = currentIndex == 0
                  ? (NSInteger)eligibleControls.count - 1
                  : currentIndex - 1;
  } else {
    nextIndex = (currentIndex + 1) % (NSInteger)eligibleControls.count;
  }
  [self.parentWindow makeFirstResponder:eligibleControls[(NSUInteger)nextIndex]];
}

- (BOOL)ownsFirstResponder {
  if (!self.parentWindow || !self.overlayView) return NO;
  NSResponder* responder = self.parentWindow.firstResponder;
  if (!responder) return NO;
  if (self.inputField && responder == self.inputField.currentEditor) return YES;
  if (![responder isKindOfClass:[NSView class]]) return NO;
  for (NSView* view = (NSView*)responder; view; view = view.superview) {
    if (view == self.overlayView) return YES;
  }
  return NO;
}

- (void)focusInitialControl {
  if (!self.keyboardActive || !self.parentWindow || !self.overlayView ||
      self.overlayView.hidden || [self ownsFirstResponder]) {
    return;
  }
  if (self.inputField) {
    [self.parentWindow makeFirstResponder:self.inputField];
    [self.inputField selectText:nil];
  } else if (self.trapsFocus && self.primaryButton) {
    [self.parentWindow makeFirstResponder:self.primaryButton];
  } else {
    [self.parentWindow makeFirstResponder:self.overlayView];
  }
}

- (void)requestActivation {
  if (self.keyboardActive || !self.activationTsfn || self.resolved) return;
  napi_threadsafe_function activationTsfn = self.activationTsfn;
  if (napi_acquire_threadsafe_function(activationTsfn) != napi_ok) return;
  napi_call_threadsafe_function(
    activationTsfn, nullptr, napi_tsfn_nonblocking);
  napi_release_threadsafe_function(activationTsfn, napi_tsfn_release);
}

- (NSRect)overlayRect {
  if (!self.sourceView || !self.containerView) return NSZeroRect;
  if (!self.pageScoped) {
    return OverlayRectInContainer(self.sourceView, self.containerView);
  }

  NSRect sourceBounds = self.sourceView.bounds;
  const CGFloat width = MAX(
    0.0,
    NSWidth(sourceBounds) - self.pageViewportInsets.left -
      self.pageViewportInsets.right);
  const CGFloat height = MAX(
    0.0,
    NSHeight(sourceBounds) - self.pageViewportInsets.top -
      self.pageViewportInsets.bottom);
  if (width <= 0.0 || height <= 0.0) return NSZeroRect;

  const CGFloat x = NSMinX(sourceBounds) + self.pageViewportInsets.left;
  const CGFloat y = self.sourceView.isFlipped
                      ? NSMinY(sourceBounds) + self.pageViewportInsets.top
                      : NSMaxY(sourceBounds) - self.pageViewportInsets.top - height;
  return [self.sourceView
    convertRect:NSMakeRect(x, y, width, height)
         toView:self.containerView];
}

- (void)parentFrameChanged {
  if (!self.overlayView || !self.sourceView || !self.containerView ||
      !self.sourceView.window) {
    return;
  }
  NSRect rect = [self overlayRect];
  if (NSIsEmptyRect(rect)) return;
  self.overlayView.frame = rect;
  [self.containerView addSubview:self.overlayView
                      positioned:NSWindowAbove
                      relativeTo:nil];
}

- (void)controlTextDidChange:(NSNotification*)notification {
  (void)notification;
  if (self.allowsEmptyInput) {
    [self setPrimaryButtonEnabledForInput:YES];
    self.validationLabel.hidden = YES;
    return;
  }
  BOOL hasValue = TrimmedString(self.inputField.stringValue ?: @"").length > 0;
  [self setPrimaryButtonEnabledForInput:hasValue];
  if (hasValue) {
    self.validationLabel.hidden = YES;
  }
}

- (void)controlTextDidBeginEditing:(NSNotification*)notification {
  (void)notification;
  [self requestActivation];
  [self updateInputAppearanceFocused:YES];
}

- (void)controlTextDidEndEditing:(NSNotification*)notification {
  (void)notification;
  [self updateInputAppearanceFocused:NO];
}

@end

NSMutableDictionary<NSString*, BSWorktreeDeleteDialogSession*>*
WorktreeDialogSessions() {
  static NSMutableDictionary<NSString*, BSWorktreeDeleteDialogSession*>*
    sessions;
  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{
    sessions = [[NSMutableDictionary alloc] init];
  });
  return sessions;
}

namespace {

void TsfnInvokeJsCallback(napi_env env,
  napi_value js_callback,
  void* /*ctx*/,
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

void TsfnInvokeJsVoidCallback(napi_env env,
  napi_value js_callback,
  void* /*ctx*/,
  void* /*data*/) {
  if (!env || !js_callback) return;
  napi_value undefined;
  napi_get_undefined(env, &undefined);
  napi_call_function(env, undefined, js_callback, 0, nullptr, nullptr);
}

bool CreateOptionalActivationTsfn(napi_env env,
  size_t argc,
  napi_value* args,
  napi_threadsafe_function* result) {
  *result = nullptr;
  if (argc < 5) return true;
  napi_valuetype callbackType = napi_undefined;
  if (napi_typeof(env, args[4], &callbackType) != napi_ok) return false;
  if (callbackType != napi_function) return true;

  napi_value resourceName;
  napi_create_string_utf8(env, "WorktreeDialogActivation",
    NAPI_AUTO_LENGTH, &resourceName);
  if (napi_create_threadsafe_function(env, args[4], nullptr, resourceName,
        0, 1, nullptr, nullptr, nullptr,
        &TsfnInvokeJsVoidCallback, result) != napi_ok) {
    *result = nullptr;
    return false;
  }
  napi_unref_threadsafe_function(env, *result);
  return true;
}

NSString* TrimmedString(NSString* value) {
  return [value ?: @"" stringByTrimmingCharactersInSet:
      NSCharacterSet.whitespaceAndNewlineCharacterSet];
}

NSString* DialogCallbackPayload(NSString* decision,
  NSString* value,
  BOOL returnsJson) {
  if (!returnsJson) return decision ?: @"dismiss";

  NSMutableDictionary* result = [@{
    @"decision" : decision ?: @"dismiss",
  } mutableCopy];
  if (value) {
    result[@"value"] = value;
  }
  NSData* data = [NSJSONSerialization dataWithJSONObject:result
                                                 options:0
                                                   error:nil];
  if (!data) return @"{\"decision\":\"dismiss\"}";
  NSString* json = [[NSString alloc] initWithData:data
                                         encoding:NSUTF8StringEncoding];
  return json ?: @"{\"decision\":\"dismiss\"}";
}

NSTextField* Label(NSString* text,
  NSFont* font,
  NSColor* color,
  BOOL wraps) {
  NSTextField* label = [[NSTextField alloc] initWithFrame:NSZeroRect];
  label.editable = NO;
  label.bezeled = NO;
  label.drawsBackground = NO;
  label.selectable = NO;
  label.font = font;
  label.textColor = color;
  label.stringValue = text ?: @"";
  if (wraps) {
    label.lineBreakMode = NSLineBreakByWordWrapping;
    label.cell.wraps = YES;
    label.cell.usesSingleLineMode = NO;
  } else {
    label.lineBreakMode = NSLineBreakByTruncatingTail;
    label.cell.usesSingleLineMode = YES;
  }
  return label;
}

NSButton* StyledButton(NSString* title,
  id target,
  SEL action,
  NSRect frame,
  NSColor* fill,
  NSColor* textColor,
  NSColor* border,
  NSFontWeight weight = NSFontWeightRegular) {
  BSWorktreeDialogButton* button =
    [[BSWorktreeDialogButton alloc] initWithFrame:frame];
  button.target = target;
  button.action = action;
  button.labelText = title ?: @"";
  button.labelWeight = weight;
  button.normalFill = fill;
  button.hoverFill = [fill blendedColorWithFraction:0.10
                                            ofColor:textColor];
  button.normalTextColor = textColor;
  button.hoverTextColor = textColor;
  button.normalBorderColor = border;
  button.hoverBorderColor = border
                              ? [border blendedColorWithFraction:0.30 ofColor:textColor]
                              : nil;
  [button updateAppearance];
  return button;
}

NSButton* BookmarkAddressCancelButton(
  id target, SEL action, NSRect frame, BOOL dark) {
  BSBookmarkAddressCancelButton* button =
    [[BSBookmarkAddressCancelButton alloc] initWithFrame:frame];
  button.dark = dark;
  button.target = target;
  button.action = action;
  return button;
}

NSButton* CloseButton(BSWorktreeDeleteDialogSession* session,
  BOOL dark,
  NSRect frame) {
  BSWorktreeCloseButton* button =
    [[BSWorktreeCloseButton alloc] initWithFrame:frame];
  button.dark = dark;
  button.target = session;
  button.action = @selector(closeClicked:);
  return button;
}

NSView* ExtensionInstallIcon(BOOL appIcon, NSString* dataUrl, NSRect frame) {
  BSExtensionInstallIconView* icon =
    [[BSExtensionInstallIconView alloc] initWithFrame:frame];
  icon.appIcon = appIcon;
  icon.image = ImageFromDataUrl(dataUrl ?: @"");
  if (appIcon && (!icon.image || !icon.image.isValid)) {
    icon.image = NSApp.applicationIconImage;
  }
  icon.wantsLayer = YES;
  icon.layer.backgroundColor = NSColor.clearColor.CGColor;
  return icon;
}

NSView* ExtensionInstallArrow(NSRect frame) {
  BSExtensionInstallArrowView* arrow =
    [[BSExtensionInstallArrowView alloc] initWithFrame:frame];
  arrow.wantsLayer = YES;
  arrow.layer.backgroundColor = NSColor.clearColor.CGColor;
  return arrow;
}

NSButton* ExtensionInstallButton(NSString* title,
  id target,
  SEL action,
  NSRect frame,
  NSColor* fill,
  NSColor* hoverFill,
  NSColor* textColor,
  NSColor* hoverTextColor) {
  BSExtensionInstallButton* button =
    [[BSExtensionInstallButton alloc] initWithFrame:frame];
  button.target = target;
  button.action = action;
  button.labelText = title ?: @"";
  button.normalFill = fill;
  button.hoverFill = hoverFill;
  button.normalTextColor = textColor;
  button.hoverTextColor = hoverTextColor;
  return button;
}

NSView* BuildExtensionInstallCard(BSWorktreeDeleteDialogSession* session,
  NSDictionary* payload) {
  NSString* title = StringFromPayload(payload, @"title", @"Add extension?");
  NSString* detail = StringFromPayload(payload, @"detail",
    @"This extension did not request special permissions.");
  NSString* primaryLabel =
    StringFromPayload(payload, @"primaryLabel", @"Add to Radius");
  NSString* appIconDataUrl = StringFromPayload(payload, @"appIconDataUrl", @"");
  NSString* extensionIconDataUrl =
    StringFromPayload(payload, @"extensionIconDataUrl", @"");
  NSArray<NSString*>* permissions =
    StringArrayFromPayload(payload, @"permissions");

  session.hasCancel = YES;
  session.requiresInput = NO;
  session.acceptsReturnKey = YES;
  session.dismissesOnOutsideClick = NO;

  const CGFloat cardWidth = 424.0;
  const CGFloat padding = 23.0;
  const CGFloat contentWidth = cardWidth - (padding * 2.0);
  const CGFloat iconSize = 28.0;
  const CGFloat iconRowHeight = 31.0;
  const CGFloat iconGap = 8.0;
  const CGFloat arrowWidth = 18.0;
  const CGFloat buttonHeight = 34.0;
  const CGFloat maxPermissionRowsHeight = 112.0;
  NSFont* titleFont = [NSFont systemFontOfSize:18 weight:NSFontWeightBold];
  NSFont* bodyFont = [NSFont systemFontOfSize:13 weight:NSFontWeightRegular];

  CGFloat titleY = padding + iconRowHeight + 16.0;
  CGFloat titleHeight =
    MAX(22.0, MIN(58.0, TextHeight(title, titleFont, 360.0)));
  CGFloat permissionsY = titleY + titleHeight + 11.0;
  NSMutableArray<NSNumber*>* permissionHeights = [[NSMutableArray alloc] init];
  CGFloat permissionRowsContentHeight = 0.0;
  CGFloat permissionRowsViewportHeight = 0.0;
  CGFloat permissionsHeight = 0.0;
  if (permissions.count == 0) {
    permissionsHeight = MAX(18.0, MIN(72.0,
                                    TextHeight(detail, bodyFont, contentWidth)));
  } else {
    permissionsHeight = 18.0 + 2.0;
    for (NSString* permission in permissions) {
      CGFloat rowHeight =
        MAX(18.0, MIN(54.0,
                    TextHeight(permission, bodyFont, contentWidth - 16.0)));
      [permissionHeights addObject:@(rowHeight)];
      permissionRowsContentHeight += rowHeight;
    }
    permissionRowsViewportHeight =
      MIN(permissionRowsContentHeight, maxPermissionRowsHeight);
    permissionsHeight += permissionRowsViewportHeight;
  }
  CGFloat buttonY = permissionsY + permissionsHeight + 23.0;
  CGFloat cardHeight = MAX(240.0, buttonY + buttonHeight + padding);

  BSWorktreeDialogCardView* card =
    [[BSWorktreeDialogCardView alloc]
      initWithFrame:NSMakeRect(0, 0, cardWidth, cardHeight)];
  card.session = session;
  card.wantsLayer = YES;
  card.layer.backgroundColor = ColorRGB(255, 255, 255, 0.98).CGColor;
  card.layer.cornerRadius = 8.0;
  card.layer.borderColor = ColorRGB(0, 0, 0, 0.20).CGColor;
  card.layer.borderWidth = 1.0;
  card.layer.shadowColor = NSColor.blackColor.CGColor;
  card.layer.shadowOpacity = 0.20;
  card.layer.shadowRadius = 24.0;
  card.layer.shadowOffset = NSMakeSize(0, -18);

  CGFloat iconX = padding;
  CGFloat iconY = padding + floor((iconRowHeight - iconSize) / 2.0);
  CGFloat arrowX = iconX + iconSize + iconGap;
  CGFloat extensionIconX = arrowX + arrowWidth + iconGap;
  [card addSubview:ExtensionInstallIcon(YES, appIconDataUrl,
                     NSMakeRect(iconX, iconY, iconSize, iconSize))];

  [card addSubview:ExtensionInstallArrow(
                     NSMakeRect(arrowX, iconY, arrowWidth, iconSize))];

  [card addSubview:ExtensionInstallIcon(
                     NO, extensionIconDataUrl,
                     NSMakeRect(extensionIconX, iconY, iconSize, iconSize))];

  NSTextField* titleLabel =
    Label(title, titleFont, ColorRGB(11, 11, 15), YES);
  titleLabel.frame = NSMakeRect(padding, titleY, 360.0, titleHeight);
  [card addSubview:titleLabel];

  if (permissions.count == 0) {
    NSTextField* copy = Label(detail, bodyFont, ColorRGB(17, 17, 20), YES);
    copy.frame = NSMakeRect(padding, permissionsY, contentWidth,
      permissionsHeight);
    [card addSubview:copy];
  } else {
    NSTextField* heading =
      Label(@"It can:", bodyFont, ColorRGB(17, 17, 20), NO);
    heading.frame = NSMakeRect(padding, permissionsY, contentWidth, 18.0);
    [card addSubview:heading];

    const CGFloat rowsWidth = contentWidth - 16.0;
    BSWorktreeDeleteFlippedView* rowsContainer =
      [[BSWorktreeDeleteFlippedView alloc]
        initWithFrame:NSMakeRect(0, 0, rowsWidth, permissionRowsContentHeight)];
    CGFloat rowY = 0.0;
    for (NSUInteger i = 0; i < permissions.count; i++) {
      NSString* permission = permissions[i];
      CGFloat rowHeight = permissionHeights[i].doubleValue;
      NSTextField* row =
        Label([NSString stringWithFormat:@"• %@", permission], bodyFont,
          ColorRGB(17, 17, 20), YES);
      row.frame = NSMakeRect(0, rowY, rowsWidth, rowHeight);
      [rowsContainer addSubview:row];
      rowY += rowHeight;
    }
    NSRect rowsFrame =
      NSMakeRect(padding + 16.0, permissionsY + 20.0, rowsWidth,
        permissionRowsViewportHeight);
    if (permissionRowsContentHeight > permissionRowsViewportHeight + 0.5) {
      NSScrollView* scrollView = [[NSScrollView alloc] initWithFrame:rowsFrame];
      scrollView.drawsBackground = NO;
      scrollView.borderType = NSNoBorder;
      scrollView.hasVerticalScroller = YES;
      scrollView.autohidesScrollers = YES;
      scrollView.documentView = rowsContainer;
      [card addSubview:scrollView];
      [scrollView.contentView scrollToPoint:NSMakePoint(0, 0)];
      [scrollView reflectScrolledClipView:scrollView.contentView];
    } else {
      rowsContainer.frame = rowsFrame;
      [card addSubview:rowsContainer];
    }
  }

  NSString* cancelTitle = @"Cancel   esc";
  NSString* primaryTitle =
    [NSString stringWithFormat:@"%@   ↩", primaryLabel];
  CGFloat cancelWidth = 104.0;
  CGFloat maxPrimaryWidth = MAX(104.0, contentWidth - cancelWidth - 8.0);
  CGFloat primaryWidth = MIN(maxPrimaryWidth, MAX(104.0, ceil([primaryTitle sizeWithAttributes:@{
    NSFontAttributeName :
      [NSFont systemFontOfSize:13
                        weight:NSFontWeightSemibold]
  }]
                                                             .width) +
                                                           32.0));
  CGFloat primaryX = cardWidth - padding - primaryWidth;
  CGFloat cancelX = primaryX - 8.0 - cancelWidth;

  [card addSubview:ExtensionInstallButton(cancelTitle, session,
                     @selector(cancelClicked:),
                     NSMakeRect(cancelX, buttonY, cancelWidth, buttonHeight),
                     ColorRGB(242, 242, 244), ColorRGB(232, 232, 235),
                     ColorRGB(15, 16, 18), ColorRGB(15, 16, 18))];
  NSButton* primaryButton =
    ExtensionInstallButton(primaryTitle, session, @selector(primaryClicked:),
      NSMakeRect(primaryX, buttonY, primaryWidth, buttonHeight),
      ColorRGB(36, 36, 38), ColorRGB(29, 29, 31), NSColor.whiteColor,
      ColorRGB(222, 222, 226));
  session.primaryButton = primaryButton;
  [card addSubview:primaryButton];

  return card;
}

NSView* BuildBookmarkAddressCard(BSWorktreeDeleteDialogSession* session,
  NSDictionary* payload) {
  const BOOL dark = IsDarkPayload(payload);
  session.dark = dark;
  session.hasCancel = YES;
  session.requiresInput = YES;
  session.allowsEmptyInput = NO;
  session.acceptsReturnKey = YES;
  session.dismissesOnOutsideClick = NO;
  session.bookmarkAddressStyle = YES;
  session.validationMessage =
    StringFromPayload(payload, @"validationMessage",
      @"Bookmark address is required.");

  NSString* title =
    StringFromPayload(payload, @"title", @"Edit Bookmark Address");
  NSString* defaultValue = StringFromPayload(payload, @"defaultValue", @"");
  NSString* placeholder =
    StringFromPayload(payload, @"placeholder", @"https://example.com");
  NSString* primaryLabel =
    StringFromPayload(payload, @"primaryLabel", @"Okay");

  const CGFloat cardWidth = 420.0;
  const CGFloat cardHeight = 220.0;
  const CGFloat padding = 28.0;
  const CGFloat contentWidth = cardWidth - (padding * 2.0);
  const CGFloat iconSize = 28.0;
  const CGFloat inputHeight = 36.0;
  const CGFloat buttonHeight = 34.0;

  BSWorktreeDialogCardView* card =
    [[BSWorktreeDialogCardView alloc]
      initWithFrame:NSMakeRect(0, 0, cardWidth, cardHeight)];
  card.session = session;
  card.wantsLayer = YES;
  card.layer.backgroundColor = CardBackground(dark).CGColor;
  card.layer.cornerRadius = 16.0;
  if (@available(macOS 10.15, *)) {
    card.layer.cornerCurve = kCACornerCurveContinuous;
  }
  card.layer.borderColor = BorderColor(dark).CGColor;
  card.layer.borderWidth = 1.0;
  card.layer.shadowColor = NSColor.blackColor.CGColor;
  card.layer.shadowOpacity = dark ? 0.42 : 0.24;
  card.layer.shadowRadius = 28.0;
  card.layer.shadowOffset = NSMakeSize(0, -14);

  [card addSubview:ExtensionInstallIcon(
                     YES, @"",
                     NSMakeRect(padding, 28.0, iconSize, iconSize))];

  NSTextField* titleLabel =
    Label(title,
      [NSFont systemFontOfSize:18.0
                        weight:NSFontWeightSemibold],
      TitleColor(dark), NO);
  titleLabel.frame = NSMakeRect(padding, 70.0, contentWidth, 23.0);
  [card addSubview:titleLabel];

  NSTextField* input =
    [[NSTextField alloc] initWithFrame:NSMakeRect(
                                         padding, 101.0,
                                         contentWidth, inputHeight)];
  BSWorktreeDialogInputCell* inputCell =
    [[BSWorktreeDialogInputCell alloc] initTextCell:@""];
  inputCell.enabled = YES;
  inputCell.editable = YES;
  inputCell.selectable = YES;
  inputCell.scrollable = YES;
  inputCell.wraps = NO;
  inputCell.usesSingleLineMode = YES;
  input.cell = inputCell;
  input.stringValue = defaultValue ?: @"";
  input.font = [NSFont systemFontOfSize:13.0 weight:NSFontWeightRegular];
  input.textColor = TitleColor(dark);
  input.placeholderString = placeholder;
  input.enabled = YES;
  input.editable = YES;
  input.selectable = YES;
  input.refusesFirstResponder = NO;
  input.bezeled = NO;
  input.drawsBackground = NO;
  input.focusRingType = NSFocusRingTypeNone;
  input.wantsLayer = YES;
  input.layer.backgroundColor =
    (dark ? ColorRGB(43, 44, 48) : NSColor.whiteColor).CGColor;
  input.layer.borderColor = ColorRGB(74, 149, 255).CGColor;
  input.layer.borderWidth = 2.0;
  input.layer.cornerRadius = 8.0;
  input.layer.masksToBounds = YES;
  input.target = session;
  input.action = @selector(primaryClicked:);
  input.delegate = session;
  [card addSubview:input];
  session.inputField = input;

  NSTextField* validation =
    Label(@"", [NSFont systemFontOfSize:11 weight:NSFontWeightRegular],
      ColorRGB(192, 54, 44), NO);
  validation.frame = NSMakeRect(padding, 139.0, contentWidth, 12.0);
  validation.hidden = YES;
  [card addSubview:validation];
  session.validationLabel = validation;

  NSString* primaryTitle =
    [NSString stringWithFormat:@"%@   ↩", primaryLabel];
  const CGFloat cancelWidth = 104.0;
  const CGFloat primaryWidth = 84.0;
  const CGFloat gap = 8.0;
  const CGFloat buttonY = 164.0;
  CGFloat primaryX = cardWidth - padding - primaryWidth;
  CGFloat cancelX = primaryX - gap - cancelWidth;

  [card addSubview:BookmarkAddressCancelButton(
                     session, @selector(cancelClicked:),
                     NSMakeRect(cancelX, buttonY, cancelWidth, buttonHeight),
                     dark)];
  NSButton* primaryButton =
    StyledButton(primaryTitle, session, @selector(primaryClicked:),
      NSMakeRect(primaryX, buttonY, primaryWidth, buttonHeight),
      PrimaryButtonBackground(dark), PrimaryButtonText(dark), nil,
      NSFontWeightSemibold);
  session.primaryButton = primaryButton;
  [session setPrimaryButtonEnabledForInput:
      TrimmedString(defaultValue ?: @"").length > 0];
  [card addSubview:primaryButton];

  return card;
}

NSView* BuildCard(BSWorktreeDeleteDialogSession* session,
  NSDictionary* payload) {
  const BOOL dark = IsDarkPayload(payload);
  session.dark = dark;
  const BOOL danger = IsDangerPayload(payload);
  NSString* dialogKind =
    StringFromPayload(payload, @"dialogKind", @"confirmation");
  if ([dialogKind isEqualToString:@"extension-install"]) {
    return BuildExtensionInstallCard(session, payload);
  }
  NSString* dialogStyle =
    [StringFromPayload(payload, @"dialogStyle", @"") lowercaseString];
  if ([dialogStyle isEqualToString:@"bookmark-address"]) {
    return BuildBookmarkAddressCard(session, payload);
  }
  const BOOL settingsModalStyle =
    [dialogStyle isEqualToString:@"settings-modal"];
  session.settingsModalStyle = settingsModalStyle;
  NSString* title = StringFromPayload(payload, @"title", @"Delete worktree?");
  NSString* detail = StringFromPayload(payload, @"detail", @"");
  NSString* primaryLabel =
    StringFromPayload(payload, @"primaryLabel", @"Delete");
  NSString* secondaryLabel =
    StringFromPayload(payload, @"secondaryLabel", @"");
  NSString* secondaryHelp =
    StringFromPayload(payload, @"secondaryHelp", @"");
  NSString* technicalDetails =
    StringFromPayload(payload, @"technicalDetails", @"");
  NSString* cancelLabel = StringFromPayload(payload, @"cancelLabel", @"");
  NSString* defaultValue = StringFromPayload(payload, @"defaultValue", @"");
  NSString* placeholder = StringFromPayload(payload, @"placeholder", @"Worktree name");
  BOOL requiresInput = [dialogKind isEqualToString:@"input"];
  session.hasCancel = cancelLabel.length > 0;
  session.hasSecondary = secondaryLabel.length > 0;
  BOOL hasTechnicalDetails = technicalDetails.length > 0;
  session.requiresInput = requiresInput;
  session.allowsEmptyInput =
    requiresInput && BoolFromPayload(payload, @"allowEmptyValue", NO);
  session.acceptsReturnKey =
    BoolFromPayload(payload, @"acceptsReturnKey", NO);
  session.trapsFocus = BoolFromPayload(payload, @"trapsFocus", NO);
  session.dismissesOnOutsideClick =
    BoolFromPayload(payload, @"dismissesOnOutsideClick", YES);
  session.validationMessage =
    StringFromPayload(payload, @"validationMessage",
      @"Worktree name is required.");

  const CGFloat cardWidth = settingsModalStyle
                              ? 456.0
                            : session.hasSecondary || hasTechnicalDetails
                              ? 500.0
                              : 420.0;
  const CGFloat padding = settingsModalStyle ? 26.0 : 20.0;
  const CGFloat topPadding = settingsModalStyle ? 36.0 : padding;
  const CGFloat closeSize = 28.0;
  const CGFloat inputHeight = settingsModalStyle ? 36.0 : 40.0;
  const CGFloat buttonHeight = settingsModalStyle ? 34.0 : 32.0;
  const CGFloat bottomPadding = settingsModalStyle ? 32.0 : padding;
  const CGFloat contentWidth = cardWidth - (padding * 2.0);
  NSFont* titleFont =
    [NSFont systemFontOfSize:settingsModalStyle ? 16.0 : 19.0
                      weight:NSFontWeightSemibold];
  NSFont* detailFont =
    [NSFont systemFontOfSize:settingsModalStyle ? 14.0 : 13.0
                      weight:NSFontWeightRegular];
  NSFont* inputFont = [NSFont systemFontOfSize:14 weight:NSFontWeightRegular];
  CGFloat titleWidth = settingsModalStyle
                         ? contentWidth
                         : contentWidth - closeSize - 12.0;
  CGFloat titleHeight = settingsModalStyle ? 20.0 : 24.0;
  CGFloat detailY = topPadding + titleHeight +
                    (settingsModalStyle ? 22.0 : 7.0);
  CGFloat measuredDetailHeight = TextHeight(detail, detailFont, contentWidth);
  CGFloat detailHeight =
    detail.length == 0
      ? 0.0
      : MAX(36.0, MIN(hasTechnicalDetails ? 96.0 : 190.0,
                    measuredDetailHeight));
  CGFloat contentBottom = detailHeight > 0.0
                            ? detailY + detailHeight
                            : topPadding + titleHeight;
  CGFloat inputY = contentBottom + (settingsModalStyle ? 20.0 : 14.0);
  const CGFloat validationHeight = 12.0;
  const CGFloat validationGap = settingsModalStyle ? 23.0 : 6.0;
  CGFloat validationY = inputY + inputHeight +
                        (settingsModalStyle ? 4.0 : 2.0);
  const CGFloat technicalDetailsToggleHeight = 22.0;
  CGFloat technicalDetailsToggleY = contentBottom + 8.0;
  NSFont* technicalDetailsFont =
    [NSFont monospacedSystemFontOfSize:11.0
                                weight:NSFontWeightRegular];
  CGFloat measuredTechnicalDetailsHeight =
    TextHeight(technicalDetails, technicalDetailsFont, contentWidth - 20.0) + 16.0;
  CGFloat technicalDetailsHeight = hasTechnicalDetails
                                     ? MAX(52.0, MIN(124.0,
                                                   measuredTechnicalDetailsHeight))
                                     : 0.0;
  CGFloat collapsedActionY = requiresInput
                               ? validationY + validationHeight + validationGap
                             : hasTechnicalDetails
                               ? technicalDetailsToggleY +
                                   technicalDetailsToggleHeight + 12.0
                               : contentBottom + (settingsModalStyle ? 28.0 : 16.0);
  CGFloat technicalDetailsY = technicalDetailsToggleY +
                              technicalDetailsToggleHeight + 8.0;
  CGFloat expandedActionY = hasTechnicalDetails
                              ? technicalDetailsY + technicalDetailsHeight + 16.0
                              : collapsedActionY;
  CGFloat cardHeight = collapsedActionY + buttonHeight + bottomPadding;

  BSWorktreeDialogCardView* card =
    [[BSWorktreeDialogCardView alloc]
      initWithFrame:NSMakeRect(0, 0, cardWidth, cardHeight)];
  card.session = session;
  session.dialogCard = card;
  card.wantsLayer = YES;
  card.layer.backgroundColor = CardBackground(dark).CGColor;
  card.layer.cornerRadius = settingsModalStyle ? 13.0 : 16.0;
  if (@available(macOS 10.15, *)) {
    card.layer.cornerCurve = kCACornerCurveContinuous;
  }
  card.layer.borderColor = BorderColor(dark).CGColor;
  card.layer.borderWidth = 1.0;
  card.layer.shadowColor = NSColor.blackColor.CGColor;
  card.layer.shadowOpacity = dark ? 0.38 : (settingsModalStyle ? 0.28 : 0.24);
  card.layer.shadowRadius = settingsModalStyle ? 22.0 : 28.0;
  card.layer.shadowOffset = NSMakeSize(0, settingsModalStyle ? -10.0 : -14.0);

  NSTextField* titleLabel = Label(title, titleFont, TitleColor(dark), NO);
  titleLabel.selectable = YES;
  titleLabel.refusesFirstResponder = NO;
  titleLabel.frame =
    NSMakeRect(padding, topPadding, titleWidth, titleHeight);
  [card addSubview:titleLabel];

  if (detailHeight > 0.0) {
    NSTextField* detailLabel =
      Label(detail, detailFont, DetailColor(dark), YES);
    detailLabel.selectable = YES;
    detailLabel.refusesFirstResponder = NO;
    detailLabel.frame = NSMakeRect(padding, detailY, contentWidth, detailHeight);
    [card addSubview:detailLabel];
  }

  if (hasTechnicalDetails) {
    BSWorktreeDialogButton* technicalDetailsButton =
      [[BSWorktreeDialogButton alloc] initWithFrame:NSMakeRect(
                                                      padding, technicalDetailsToggleY, 180.0,
                                                      technicalDetailsToggleHeight)];
    technicalDetailsButton.layer.cornerRadius = 6.0;
    technicalDetailsButton.focusRingType = NSFocusRingTypeNone;
    technicalDetailsButton.alignment = NSTextAlignmentLeft;
    technicalDetailsButton.labelText = @"See details";
    technicalDetailsButton.contentInsetX = 22.0;
    technicalDetailsButton.showsDisclosureChevron = YES;
    technicalDetailsButton.labelFontSize = 12.0;
    technicalDetailsButton.labelWeight = NSFontWeightMedium;
    technicalDetailsButton.normalFill = NSColor.clearColor;
    technicalDetailsButton.hoverFill = dark
                                         ? [NSColor.whiteColor colorWithAlphaComponent:0.08]
                                         : ColorRGB(31, 35, 40, 0.06);
    technicalDetailsButton.normalTextColor = DetailColor(dark);
    technicalDetailsButton.hoverTextColor = TitleColor(dark);
    technicalDetailsButton.target = session;
    technicalDetailsButton.action = @selector(technicalDetailsClicked:);
    [technicalDetailsButton updateAppearance];
    [card addSubview:technicalDetailsButton];
    session.technicalDetailsButton = technicalDetailsButton;

    NSScrollView* technicalDetailsScrollView =
      [[NSScrollView alloc] initWithFrame:NSMakeRect(
                                            padding, technicalDetailsY, contentWidth, technicalDetailsHeight)];
    technicalDetailsScrollView.borderType = NSNoBorder;
    technicalDetailsScrollView.drawsBackground = YES;
    technicalDetailsScrollView.backgroundColor = dark
                                                   ? [NSColor.whiteColor colorWithAlphaComponent:0.05]
                                                   : ColorRGB(31, 35, 40, 0.04);
    technicalDetailsScrollView.hasVerticalScroller =
      measuredTechnicalDetailsHeight > technicalDetailsHeight;
    technicalDetailsScrollView.autohidesScrollers = YES;
    technicalDetailsScrollView.wantsLayer = YES;
    technicalDetailsScrollView.layer.cornerRadius = 8.0;
    technicalDetailsScrollView.layer.masksToBounds = YES;

    NSTextField* technicalDetailsLabel = Label(
      technicalDetails, technicalDetailsFont, DetailColor(dark), YES);
    technicalDetailsLabel.selectable = YES;
    technicalDetailsLabel.frame = NSMakeRect(
      10.0, 8.0, contentWidth - 20.0,
      MAX(technicalDetailsHeight - 16.0,
        measuredTechnicalDetailsHeight - 16.0));
    BSWorktreeDeleteFlippedView* technicalDetailsDocument =
      [[BSWorktreeDeleteFlippedView alloc] initWithFrame:NSMakeRect(
                                                           0.0, 0.0, contentWidth,
                                                           MAX(technicalDetailsHeight,
                                                             measuredTechnicalDetailsHeight))];
    [technicalDetailsDocument addSubview:technicalDetailsLabel];
    technicalDetailsScrollView.documentView = technicalDetailsDocument;
    technicalDetailsScrollView.hidden = YES;
    [card addSubview:technicalDetailsScrollView];
    session.technicalDetailsScrollView = technicalDetailsScrollView;
    session.technicalDetailsExpanded = NO;
    session.collapsedActionY = collapsedActionY;
    session.expandedActionY = expandedActionY;
    session.collapsedCardHeight = cardHeight;
    session.expandedCardHeight =
      expandedActionY + buttonHeight + bottomPadding;
  }

  if (requiresInput) {
    NSTextField* input =
      [[NSTextField alloc] initWithFrame:NSMakeRect(padding, inputY,
                                           contentWidth, inputHeight)];
    BSWorktreeDialogInputCell* inputCell =
      [[BSWorktreeDialogInputCell alloc] initTextCell:@""];
    inputCell.enabled = YES;
    inputCell.editable = YES;
    inputCell.selectable = YES;
    inputCell.scrollable = YES;
    inputCell.wraps = NO;
    inputCell.usesSingleLineMode = YES;
    input.cell = inputCell;
    input.stringValue = defaultValue ?: @"";
    input.font = inputFont;
    input.textColor = TitleColor(dark);
    input.placeholderString = placeholder;
    input.enabled = YES;
    input.editable = YES;
    input.selectable = YES;
    input.refusesFirstResponder = NO;
    input.bezeled = NO;
    input.drawsBackground = NO;
    input.focusRingType = NSFocusRingTypeNone;
    input.wantsLayer = YES;
    input.layer.backgroundColor =
      (dark
          ? (settingsModalStyle ? ColorRGB(48, 49, 53) : ColorRGB(43, 44, 48))
          : (settingsModalStyle ? ColorRGB(235, 240, 241) : NSColor.whiteColor))
        .CGColor;
    input.layer.borderColor = settingsModalStyle
                                ? NSColor.clearColor.CGColor
                                : BorderColor(dark).CGColor;
    input.layer.borderWidth = settingsModalStyle ? 0.0 : 1.0;
    input.layer.cornerRadius = 10.0;
    input.layer.masksToBounds = YES;
    input.target = session;
    input.action = @selector(primaryClicked:);
    input.delegate = session;
    [card addSubview:input];
    session.inputField = input;

    NSTextField* validation =
      Label(@"", [NSFont systemFontOfSize:11 weight:NSFontWeightRegular],
        ColorRGB(192, 54, 44), NO);
    validation.frame =
      NSMakeRect(padding, validationY, contentWidth, validationHeight);
    validation.hidden = YES;
    [card addSubview:validation];
    session.validationLabel = validation;
  }

  NSButton* closeButton = nil;
  if (!settingsModalStyle) {
    closeButton = CloseButton(
      session, dark,
      NSMakeRect(cardWidth - padding - closeSize, 16.0, closeSize, closeSize));
    [card addSubview:closeButton];
  }

  CGFloat primaryWidth = MIN(160.0, MAX(settingsModalStyle ? 96.0 : 76.0, ceil([primaryLabel sizeWithAttributes:@{
    NSFontAttributeName :
      [NSFont systemFontOfSize:settingsModalStyle ? 14.0 : 13.0]
  }]
                                                                              .width) +
                                                                            (settingsModalStyle ? 58.0 : 32.0)));
  CGFloat secondaryWidth = session.hasSecondary
                             ? MIN(160.0, MAX(96.0, ceil([secondaryLabel sizeWithAttributes:@{
                                 NSFontAttributeName :
                                   [NSFont systemFontOfSize:13]
                               }]
                                                        .width) +
                                                      32.0))
                             : 0.0;
  CGFloat cancelWidth = session.hasCancel
                          ? MIN(120.0, MAX(settingsModalStyle ? 110.0 : 76.0, ceil([cancelLabel sizeWithAttributes:@{
                              NSFontAttributeName :
                                [NSFont systemFontOfSize:settingsModalStyle ? 14.0 : 13.0]
                            }]
                                                                                  .width) +
                                                                                (settingsModalStyle ? 62.0 : 32.0)))
                          : 0.0;
  const NSInteger secondaryButtonCount = session.hasSecondary ? 1 : 0;
  const NSInteger cancelButtonCount = session.hasCancel ? 1 : 0;
  const CGFloat gap = 12.0;
  CGFloat actionWidth = primaryWidth + secondaryWidth + cancelWidth +
                        gap * (secondaryButtonCount + cancelButtonCount);
  CGFloat nextButtonX = cardWidth - padding - actionWidth;
  NSMutableArray<NSButton*>* actionButtons = [[NSMutableArray alloc] init];

  if (session.hasCancel) {
    NSButton* cancelButton = StyledButton(
      cancelLabel, session, @selector(cancelClicked:),
      NSMakeRect(nextButtonX, collapsedActionY, cancelWidth, buttonHeight),
      settingsModalStyle
        ? (dark ? [NSColor.whiteColor colorWithAlphaComponent:0.08]
                : ColorRGB(245, 245, 246))
        : SecondaryButtonBackground(dark),
      SecondaryButtonText(dark),
      settingsModalStyle ? nil : BorderColor(dark),
      settingsModalStyle ? NSFontWeightMedium : NSFontWeightRegular);
    if (settingsModalStyle) {
      BSWorktreeDialogButton* settingsCancelButton =
        (BSWorktreeDialogButton*)cancelButton;
      settingsCancelButton.shortcutText = @"esc";
      settingsCancelButton.shortcutBadge = YES;
      settingsCancelButton.darkAppearance = dark;
    }
    [card addSubview:cancelButton];
    [actionButtons addObject:cancelButton];
    nextButtonX += cancelWidth + gap;
  }

  if (session.hasSecondary) {
    NSButton* secondaryButton = StyledButton(
      secondaryLabel, session, @selector(secondaryClicked:),
      NSMakeRect(nextButtonX, collapsedActionY, secondaryWidth, buttonHeight),
      SecondaryButtonBackground(dark), SecondaryButtonText(dark),
      BorderColor(dark));
    if (secondaryHelp.length > 0) secondaryButton.toolTip = secondaryHelp;
    [card addSubview:secondaryButton];
    [actionButtons addObject:secondaryButton];
  }

  NSButton* primaryButton =
    StyledButton(primaryLabel, session, @selector(primaryClicked:),
      NSMakeRect(cardWidth - padding - primaryWidth, collapsedActionY,
        primaryWidth, buttonHeight),
      danger ? DangerButtonBackground() : PrimaryButtonBackground(dark),
      danger ? NSColor.whiteColor : PrimaryButtonText(dark), nil,
      settingsModalStyle || danger ? NSFontWeightSemibold : NSFontWeightRegular);
  if (settingsModalStyle && session.acceptsReturnKey) {
    BSWorktreeDialogButton* settingsPrimaryButton =
      (BSWorktreeDialogButton*)primaryButton;
    settingsPrimaryButton.shortcutText = @"↵";
    settingsPrimaryButton.shortcutBadge = NO;
    settingsPrimaryButton.darkAppearance = dark;
  }
  session.primaryButton = primaryButton;
  if (requiresInput) {
    [session setPrimaryButtonEnabledForInput:
        session.allowsEmptyInput ||
        TrimmedString(defaultValue ?: @"").length > 0];
  }
  [card addSubview:primaryButton];
  [actionButtons addObject:primaryButton];
  session.actionButtons = actionButtons;

  if (session.trapsFocus) {
    NSMutableArray<NSView*>* focusableControls = [[NSMutableArray alloc] init];
    if (session.inputField) [focusableControls addObject:session.inputField];
    [focusableControls addObjectsFromArray:actionButtons];
    if (closeButton) [focusableControls addObject:closeButton];
    session.focusableControls = focusableControls;
  }

  return card;
}

NSView* OverlayContainerForSourceView(NSView* sourceView) {
  NSWindow* window = sourceView.window;
  return window.contentView ?: sourceView.superview;
}

NSRect OverlayRectInContainer(NSView* sourceView, NSView* containerView) {
  if (!sourceView || !containerView || sourceView.window != containerView.window) {
    return NSZeroRect;
  }
  NSRect overlay = sourceView.bounds;
  if (NSIsEmptyRect(overlay)) return NSZeroRect;
  return [sourceView convertRect:overlay toView:containerView];
}

void InstallKeyMonitor(BSWorktreeDeleteDialogSession* session) {
  __weak BSWorktreeDeleteDialogSession* weakSession = session;
  session.keyMonitor = [NSEvent
    addLocalMonitorForEventsMatchingMask:NSEventMaskKeyDown
                                 handler:^NSEvent* _Nullable(NSEvent* event) {
                                   BSWorktreeDeleteDialogSession* strongSession = weakSession;
                                   if (!strongSession || strongSession.resolved) return event;
                                   if (strongSession.overlayView.hidden) return event;
                                   if (!strongSession.keyboardActive) return event;
                                   if (event.window != strongSession.parentWindow) return event;
                                   if (![strongSession ownsFirstResponder]) return event;
                                   NSString* chars = event.charactersIgnoringModifiers ?: @"";
                                   NSEventModifierFlags modifiers =
                                     event.modifierFlags & NSEventModifierFlagDeviceIndependentFlagsMask;
                                   BOOL hasCommandOptionOrControl =
                                     (modifiers & (NSEventModifierFlagCommand |
                                                    NSEventModifierFlagOption |
                                                    NSEventModifierFlagControl)) != 0;
                                   if (event.keyCode == 48) {
                                     if (hasCommandOptionOrControl || !strongSession.trapsFocus) {
                                       return event;
                                     }
                                     [strongSession advanceFocusBackward:
                                         (modifiers & NSEventModifierFlagShift) != 0];
                                     return nil;
                                   }
                                   if (!hasCommandOptionOrControl &&
                                       (event.keyCode == 53 || [chars isEqualToString:@"\e"])) {
                                     [strongSession resolveWithDecision:strongSession.hasCancel ? @"cancel"
                                                                                                : @"dismiss"];
                                     return nil;
                                   }
                                   if (!hasCommandOptionOrControl &&
                                       strongSession.acceptsReturnKey &&
                                       (event.keyCode == 36 || event.keyCode == 76)) {
                                     [strongSession primaryClicked:nil];
                                     return nil;
                                   }
                                   if (!hasCommandOptionOrControl &&
                                       strongSession.trapsFocus &&
                                       event.keyCode == 49 &&
                                       [strongSession.parentWindow.firstResponder
                                         isKindOfClass:[NSButton class]] &&
                                       [strongSession.focusableControls
                                         containsObject:(NSView*)strongSession.parentWindow.firstResponder]) {
                                     [(NSButton*)strongSession.parentWindow.firstResponder
                                       performClick:nil];
                                     return nil;
                                   }
                                   return event;
                                 }];
}

void InstallParentObservers(BSWorktreeDeleteDialogSession* session) {
  NSNotificationCenter* center = NSNotificationCenter.defaultCenter;
  __weak BSWorktreeDeleteDialogSession* weakSession = session;
  NSWindow* parentWindow = session.parentWindow;
  session.sourceView.postsFrameChangedNotifications = YES;
  session.containerView.postsFrameChangedNotifications = YES;
  session.parentCloseObserver = [center
    addObserverForName:NSWindowWillCloseNotification
                object:parentWindow
                 queue:nil
            usingBlock:^(__unused NSNotification* note) {
              [weakSession resolveWithDecision:@"dismiss"];
            }];
  void (^frameChanged)(NSNotification*) = ^(NSNotification* note) {
    (void)note;
    [weakSession parentFrameChanged];
  };
  session.parentMoveObserver =
    [center addObserverForName:NSViewFrameDidChangeNotification
                        object:session.sourceView
                         queue:nil
                    usingBlock:frameChanged];
  session.parentResizeObserver =
    [center addObserverForName:NSViewFrameDidChangeNotification
                        object:session.containerView
                         queue:nil
                    usingBlock:frameChanged];
}

bool ShowDialogImpl(NSString* promptId,
  NSView* sourceView,
  NSDictionary* payload,
  napi_threadsafe_function tsfn,
  napi_threadsafe_function activationTsfn) {
  if (!promptId || !sourceView || !payload) return false;
  NSWindow* parentWindow = sourceView.window;
  if (!parentWindow) return false;
  NSView* containerView = OverlayContainerForSourceView(sourceView);
  if (!containerView) return false;

  BSWorktreeDeleteDialogSession* existing = WorktreeDialogSessions()[promptId];
  if (existing) {
    [existing resolveWithDecision:@"dismiss"];
  }

  BSWorktreeDeleteDialogSession* session =
    [[BSWorktreeDeleteDialogSession alloc] init];
  session.promptId = promptId;
  session.parentWindow = parentWindow;
  session.sourceView = sourceView;
  session.containerView = containerView;
  NSEdgeInsets pageViewportInsets = NSEdgeInsetsZero;
  session.pageScoped =
    ReadPageViewportInsets(payload, sourceView, &pageViewportInsets);
  session.pageViewportInsets = pageViewportInsets;
  session.tsfn = tsfn;
  session.activationTsfn = activationTsfn;
  session.keyboardActive = BoolFromPayload(payload, @"keyboardActive", YES);
  session.returnsJson =
    [StringFromPayload(payload, @"resultFormat", @"decision")
      isEqualToString:@"json"];

  NSRect overlayRect = [session overlayRect];
  if (NSIsEmptyRect(overlayRect)) return false;

  BSWorktreeDeleteDialogRootView* root =
    [[BSWorktreeDeleteDialogRootView alloc]
      initWithFrame:overlayRect];
  root.session = session;
  root.dark = IsDarkPayload(payload);
  root.wantsLayer = YES;
  root.layer.backgroundColor = NSColor.clearColor.CGColor;
  root.layer.opaque = NO;
  root.layer.zPosition = 1000000.0;

  NSView* card = BuildCard(session, payload);
  root.strongScrim = session.bookmarkAddressStyle || session.settingsModalStyle;
  NSRect cardFrame = card.frame;
  cardFrame.origin.x =
    floor((root.bounds.size.width - cardFrame.size.width) / 2.0);
  cardFrame.origin.y =
    floor((root.bounds.size.height - cardFrame.size.height) / 2.0);
  card.frame = cardFrame;
  root.cardView = card;
  [root addSubview:card];

  session.overlayView = root;
  WorktreeDialogSessions()[promptId] = session;

  InstallKeyMonitor(session);
  InstallParentObservers(session);
  [containerView addSubview:root positioned:NSWindowAbove relativeTo:nil];
  dispatch_async(dispatch_get_main_queue(), ^{
    if (!session.resolved && session.overlayView && session.containerView) {
      [session.containerView addSubview:session.overlayView
                             positioned:NSWindowAbove
                             relativeTo:nil];
    }
  });
  [session focusInitialControl];
  return true;
}

bool HideDialogImpl(NSString* promptId) {
  BSWorktreeDeleteDialogSession* session = WorktreeDialogSessions()[promptId];
  if (!session) return false;
  [session resolveWithDecision:@"dismiss"];
  return true;
}

bool SetDialogVisibleImpl(NSString* promptId, bool visible) {
  BSWorktreeDeleteDialogSession* session = WorktreeDialogSessions()[promptId];
  if (!session || session.resolved || !session.overlayView) return false;
  session.overlayView.hidden = !visible;
  if (!visible) return true;

  [session parentFrameChanged];
  if (session.containerView) {
    [session.containerView addSubview:session.overlayView
                           positioned:NSWindowAbove
                           relativeTo:nil];
  }
  return true;
}

bool SetDialogKeyboardActiveImpl(NSString* promptId, bool active) {
  BSWorktreeDeleteDialogSession* session = WorktreeDialogSessions()[promptId];
  if (!session || session.resolved || !session.overlayView) return false;
  const BOOL wasActive = session.keyboardActive;
  session.keyboardActive = active;
  if (!active) {
    if ([session ownsFirstResponder]) {
      [session.parentWindow makeFirstResponder:nil];
    }
    return true;
  }
  if (!wasActive && !session.overlayView.hidden) {
    [session focusInitialControl];
  }
  return true;
}

bool SetDialogBoundsImpl(NSString* promptId, NSDictionary* payload) {
  BSWorktreeDeleteDialogSession* session = WorktreeDialogSessions()[promptId];
  if (!session || session.resolved || !session.overlayView || !payload) {
    return false;
  }
  NSEdgeInsets pageViewportInsets = NSEdgeInsetsZero;
  if (!ReadPageViewportInsets(
        payload, session.sourceView, &pageViewportInsets)) {
    return false;
  }
  session.pageScoped = YES;
  session.pageViewportInsets = pageViewportInsets;
  [session parentFrameChanged];
  return true;
}

napi_value ShowWorktreeDeleteDialog(napi_env env, napi_callback_info info) {
  size_t argc = 5;
  napi_value args[5];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 4) return CreateBoolean(env, false);

  NSString* promptId = GetStringArgument(env, args[0]);
  NSView* sourceView = SourceViewFromHandleBuffer(env, args[1]);
  NSString* payloadJson = GetStringArgument(env, args[2]);
  NSDictionary* payload = ParseJsonPayload(payloadJson);

  napi_value resourceName;
  napi_create_string_utf8(env, "WorktreeDeleteDialogDecision",
    NAPI_AUTO_LENGTH, &resourceName);
  napi_threadsafe_function tsfn = nullptr;
  if (napi_create_threadsafe_function(env, args[3], nullptr, resourceName, 0, 1,
        nullptr, nullptr, nullptr,
        &TsfnInvokeJsCallback, &tsfn) != napi_ok) {
    return CreateBoolean(env, false);
  }
  napi_unref_threadsafe_function(env, tsfn);
  napi_threadsafe_function activationTsfn = nullptr;
  if (!CreateOptionalActivationTsfn(env, argc, args, &activationTsfn)) {
    napi_release_threadsafe_function(tsfn, napi_tsfn_release);
    return CreateBoolean(env, false);
  }

  __block bool result = false;
  if ([NSThread isMainThread]) {
    @autoreleasepool {
      result = ShowDialogImpl(
        promptId, sourceView, payload, tsfn, activationTsfn);
    }
  } else {
    dispatch_sync(dispatch_get_main_queue(), ^{
      @autoreleasepool {
        result = ShowDialogImpl(
          promptId, sourceView, payload, tsfn, activationTsfn);
      }
    });
  }
  if (!result) {
    napi_release_threadsafe_function(tsfn, napi_tsfn_release);
    if (activationTsfn) {
      napi_release_threadsafe_function(activationTsfn, napi_tsfn_release);
    }
  }
  return CreateBoolean(env, result);
}

napi_value ShowWorktreeCreateDialog(napi_env env, napi_callback_info info) {
  size_t argc = 5;
  napi_value args[5];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 4) return CreateBoolean(env, false);

  NSString* promptId = GetStringArgument(env, args[0]);
  NSView* sourceView = SourceViewFromHandleBuffer(env, args[1]);
  NSString* payloadJson = GetStringArgument(env, args[2]);
  NSDictionary* parsedPayload = ParseJsonPayload(payloadJson);
  NSMutableDictionary* payload =
    parsedPayload ? [parsedPayload mutableCopy] : nil;
  payload[@"dialogKind"] = @"input";
  payload[@"resultFormat"] = @"json";

  napi_value resourceName;
  napi_create_string_utf8(env, "WorktreeCreateDialogDecision",
    NAPI_AUTO_LENGTH, &resourceName);
  napi_threadsafe_function tsfn = nullptr;
  if (napi_create_threadsafe_function(env, args[3], nullptr, resourceName, 0, 1,
        nullptr, nullptr, nullptr,
        &TsfnInvokeJsCallback, &tsfn) != napi_ok) {
    return CreateBoolean(env, false);
  }
  napi_unref_threadsafe_function(env, tsfn);
  napi_threadsafe_function activationTsfn = nullptr;
  if (!CreateOptionalActivationTsfn(env, argc, args, &activationTsfn)) {
    napi_release_threadsafe_function(tsfn, napi_tsfn_release);
    return CreateBoolean(env, false);
  }

  __block bool result = false;
  if ([NSThread isMainThread]) {
    @autoreleasepool {
      result = ShowDialogImpl(
        promptId, sourceView, payload, tsfn, activationTsfn);
    }
  } else {
    dispatch_sync(dispatch_get_main_queue(), ^{
      @autoreleasepool {
        result = ShowDialogImpl(
          promptId, sourceView, payload, tsfn, activationTsfn);
      }
    });
  }
  if (!result) {
    napi_release_threadsafe_function(tsfn, napi_tsfn_release);
    if (activationTsfn) {
      napi_release_threadsafe_function(activationTsfn, napi_tsfn_release);
    }
  }
  return CreateBoolean(env, result);
}

napi_value ShowExtensionInstallDialog(napi_env env, napi_callback_info info) {
  size_t argc = 5;
  napi_value args[5];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 4) return CreateBoolean(env, false);

  NSString* promptId = GetStringArgument(env, args[0]);
  NSView* sourceView = SourceViewFromHandleBuffer(env, args[1]);
  NSString* payloadJson = GetStringArgument(env, args[2]);
  NSDictionary* parsedPayload = ParseJsonPayload(payloadJson);
  NSMutableDictionary* payload =
    parsedPayload ? [parsedPayload mutableCopy] : nil;
  payload[@"dialogKind"] = @"extension-install";

  napi_value resourceName;
  napi_create_string_utf8(env, "ExtensionInstallDialogDecision",
    NAPI_AUTO_LENGTH, &resourceName);
  napi_threadsafe_function tsfn = nullptr;
  if (napi_create_threadsafe_function(env, args[3], nullptr, resourceName, 0, 1,
        nullptr, nullptr, nullptr,
        &TsfnInvokeJsCallback, &tsfn) != napi_ok) {
    return CreateBoolean(env, false);
  }
  napi_unref_threadsafe_function(env, tsfn);
  napi_threadsafe_function activationTsfn = nullptr;
  if (!CreateOptionalActivationTsfn(env, argc, args, &activationTsfn)) {
    napi_release_threadsafe_function(tsfn, napi_tsfn_release);
    return CreateBoolean(env, false);
  }

  __block bool result = false;
  if ([NSThread isMainThread]) {
    @autoreleasepool {
      result = ShowDialogImpl(
        promptId, sourceView, payload, tsfn, activationTsfn);
    }
  } else {
    dispatch_sync(dispatch_get_main_queue(), ^{
      @autoreleasepool {
        result = ShowDialogImpl(
          promptId, sourceView, payload, tsfn, activationTsfn);
      }
    });
  }
  if (!result) {
    napi_release_threadsafe_function(tsfn, napi_tsfn_release);
    if (activationTsfn) {
      napi_release_threadsafe_function(activationTsfn, napi_tsfn_release);
    }
  }
  return CreateBoolean(env, result);
}

napi_value HideWorktreeDeleteDialog(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 1) return CreateBoolean(env, false);

  NSString* promptId = GetStringArgument(env, args[0]);
  __block bool result = false;
  if ([NSThread isMainThread]) {
    @autoreleasepool {
      result = HideDialogImpl(promptId);
    }
  } else {
    dispatch_sync(dispatch_get_main_queue(), ^{
      @autoreleasepool {
        result = HideDialogImpl(promptId);
      }
    });
  }
  return CreateBoolean(env, result);
}

napi_value HideWorktreeCreateDialog(napi_env env, napi_callback_info info) {
  return HideWorktreeDeleteDialog(env, info);
}

napi_value HideExtensionInstallDialog(napi_env env, napi_callback_info info) {
  return HideWorktreeDeleteDialog(env, info);
}

napi_value SetWorktreeDialogVisible(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value args[2];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 2) return CreateBoolean(env, false);

  NSString* promptId = GetStringArgument(env, args[0]);
  bool visible = false;
  if (napi_get_value_bool(env, args[1], &visible) != napi_ok) {
    return CreateBoolean(env, false);
  }
  __block bool result = false;
  if ([NSThread isMainThread]) {
    @autoreleasepool {
      result = SetDialogVisibleImpl(promptId, visible);
    }
  } else {
    dispatch_sync(dispatch_get_main_queue(), ^{
      @autoreleasepool {
        result = SetDialogVisibleImpl(promptId, visible);
      }
    });
  }
  return CreateBoolean(env, result);
}

napi_value SetWorktreeDialogKeyboardActive(
  napi_env env,
  napi_callback_info info) {
  size_t argc = 2;
  napi_value args[2];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 2) return CreateBoolean(env, false);

  NSString* promptId = GetStringArgument(env, args[0]);
  bool active = false;
  if (napi_get_value_bool(env, args[1], &active) != napi_ok) {
    return CreateBoolean(env, false);
  }
  __block bool result = false;
  if ([NSThread isMainThread]) {
    @autoreleasepool {
      result = SetDialogKeyboardActiveImpl(promptId, active);
    }
  } else {
    dispatch_sync(dispatch_get_main_queue(), ^{
      @autoreleasepool {
        result = SetDialogKeyboardActiveImpl(promptId, active);
      }
    });
  }
  return CreateBoolean(env, result);
}

napi_value SetWorktreeDialogBounds(napi_env env, napi_callback_info info) {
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
      result = SetDialogBoundsImpl(promptId, payload);
    }
  } else {
    dispatch_sync(dispatch_get_main_queue(), ^{
      @autoreleasepool {
        result = SetDialogBoundsImpl(promptId, payload);
      }
    });
  }
  return CreateBoolean(env, result);
}

napi_value Init(napi_env env, napi_value exports) {
  napi_property_descriptor properties[] = {
    {"showWorktreeDeleteDialog", nullptr, ShowWorktreeDeleteDialog, nullptr,
      nullptr, nullptr, napi_default, nullptr},
    {"hideWorktreeDeleteDialog", nullptr, HideWorktreeDeleteDialog, nullptr,
      nullptr, nullptr, napi_default, nullptr},
    {"showWorktreeCreateDialog", nullptr, ShowWorktreeCreateDialog, nullptr,
      nullptr, nullptr, napi_default, nullptr},
    {"hideWorktreeCreateDialog", nullptr, HideWorktreeCreateDialog, nullptr,
      nullptr, nullptr, napi_default, nullptr},
    {"showExtensionInstallDialog", nullptr, ShowExtensionInstallDialog, nullptr,
      nullptr, nullptr, napi_default, nullptr},
    {"hideExtensionInstallDialog", nullptr, HideExtensionInstallDialog, nullptr,
      nullptr, nullptr, napi_default, nullptr},
    {"setWorktreeDialogVisible", nullptr, SetWorktreeDialogVisible, nullptr,
      nullptr, nullptr, napi_default, nullptr},
    {"setWorktreeDialogKeyboardActive", nullptr,
      SetWorktreeDialogKeyboardActive, nullptr,
      nullptr, nullptr, napi_default, nullptr},
    {"setWorktreeDialogBounds", nullptr, SetWorktreeDialogBounds, nullptr,
      nullptr, nullptr, napi_default, nullptr},
  };
  napi_define_properties(env, exports,
    sizeof(properties) / sizeof(properties[0]),
    properties);
  return exports;
}

} // namespace

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
