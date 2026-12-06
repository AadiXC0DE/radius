// Define RADIUS_DIALOG_BUTTON_CLASS before including: each addon needs its own ObjC class name.
#include "dialog-style.h"

@interface RADIUS_DIALOG_BUTTON_CLASS : NSButton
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
// Explicit presentation owners can refresh disabled controls without enabling
// them or changing focus. Existing callers retain their disabled-style policy.
- (void)updateAppearanceIncludingDisabled;
@end

@implementation RADIUS_DIALOG_BUTTON_CLASS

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
  self.toolTip = _labelText;
  // Custom drawing can clear the cell title; keep the semantic label stable.
  self.accessibilityLabel = _labelText;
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
  // Password prompts live in a non-activating panel that never becomes key.
  // Track while Radius is active without changing the panel's focus behavior.
  self.hoverTrackingArea =
    [[NSTrackingArea alloc] initWithRect:NSZeroRect
                                 options:NSTrackingMouseEnteredAndExited |
                                         NSTrackingActiveInActiveApp |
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
    if (!self.enabled) textColor = [textColor colorWithAlphaComponent:0.45];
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
                                     : RadiusDialogStyle::RGB(31, 35, 40, 0.48))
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
    CGFloat labelWidth = MAX(0.0, MIN(ceil(labelSize.width) + 2.0, self.bounds.size.width - 24.0 - gap - shortcutWidth));
    CGFloat contentWidth = labelWidth + gap + shortcutWidth;
    CGFloat contentX = floor((self.bounds.size.width - contentWidth) / 2.0);
    CGFloat labelY = floor((self.bounds.size.height - labelSize.height) / 2.0);
    NSMutableDictionary* clippedAttributes = [labelAttributes mutableCopy];
    NSMutableParagraphStyle* paragraph = [[NSMutableParagraphStyle alloc] init];
    paragraph.lineBreakMode = NSLineBreakByTruncatingTail;
    clippedAttributes[NSParagraphStyleAttributeName] = paragraph;
    [self.labelText drawInRect:NSMakeRect(contentX, labelY, labelWidth, labelSize.height)
                withAttributes:clippedAttributes];

    NSRect shortcutRect = NSMakeRect(
      contentX + labelWidth + gap,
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
                               : RadiusDialogStyle::RGB(31, 35, 40, 0.08);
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
  if (!self.enabled) return;
  [self updateAppearanceIncludingDisabled];
}

- (void)updateAppearanceIncludingDisabled {
  if (!self.layer) return;
  const BOOL hover = self.enabled && self.hovering;
  NSColor* fill = hover && self.hoverFill ? self.hoverFill
                                          : self.normalFill;
  self.layer.backgroundColor = (fill ?: NSColor.clearColor).CGColor;
  NSColor* textColor = hover && self.hoverTextColor
                         ? self.hoverTextColor
                         : self.normalTextColor;
  self.contentTintColor = textColor ?: NSColor.labelColor;
  NSMutableParagraphStyle* paragraphStyle =
    [[NSMutableParagraphStyle alloc] init];
  paragraphStyle.alignment = self.alignment;
  paragraphStyle.firstLineHeadIndent = self.contentInsetX;
  paragraphStyle.headIndent = self.contentInsetX;
  self.attributedTitle = [[NSAttributedString alloc]
    initWithString:self.shortcutText.length > 0 || self.imagePosition == NSImageOnly ? @"" : (self.labelText ?: @"")
        attributes:@{
          NSForegroundColorAttributeName : textColor ?: NSColor.labelColor,
          NSFontAttributeName : [NSFont systemFontOfSize:self.labelFontSize
                                                  weight:self.labelWeight],
          NSParagraphStyleAttributeName : paragraphStyle,
        }];
  NSColor* borderColor = hover && self.hoverBorderColor
                           ? self.hoverBorderColor
                           : self.normalBorderColor;
  self.layer.borderColor = (borderColor ?: NSColor.clearColor).CGColor;
  self.layer.borderWidth = borderColor ? 1.0 : 0.0;
  [self setNeedsDisplay:YES];
}

@end

[[maybe_unused]] static RADIUS_DIALOG_BUTTON_CLASS* MakeRadiusDialogButton(NSString* title, id target, SEL action, NSRect frame, BOOL dark, BOOL primary, NSString* shortcut = nil) {
  RADIUS_DIALOG_BUTTON_CLASS* button = [[RADIUS_DIALOG_BUTTON_CLASS alloc] initWithFrame:frame];
  button.target = target;
  button.action = action;
  button.labelText = title;
  button.labelWeight = primary ? NSFontWeightSemibold : NSFontWeightMedium;
  button.normalFill = primary ? RadiusDialogStyle::primary(dark) : RadiusDialogStyle::secondary(dark);
  button.normalTextColor = primary ? RadiusDialogStyle::primaryText(dark) : RadiusDialogStyle::title(dark);
  button.hoverFill = [button.normalFill blendedColorWithFraction:0.10 ofColor:button.normalTextColor];
  button.hoverTextColor = button.normalTextColor;
  button.shortcutText = shortcut;
  button.shortcutBadge = [shortcut isEqualToString:@"esc"];
  button.darkAppearance = dark;
  [button updateAppearance];
  return button;
}
#undef RADIUS_DIALOG_BUTTON_CLASS
