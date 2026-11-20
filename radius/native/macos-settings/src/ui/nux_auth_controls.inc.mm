typedef NS_ENUM(NSInteger, RadiusNuxAuthProviderIcon) {
  RadiusNuxAuthProviderIconNone = 0,
  RadiusNuxAuthProviderIconGoogle,
  RadiusNuxAuthProviderIconGitHub,
};

static BOOL RadiusNuxAuthHandoffReady(NSDictionary* configuration) {
  return [configuration[@"authenticationOnly"] isEqual:@YES] &&
    [configuration[@"authHandoffReady"] isEqual:@YES];
}

static NSString* RadiusNuxAuthProviderIconSvg(RadiusNuxAuthProviderIcon providerIcon) {
  if (providerIcon == RadiusNuxAuthProviderIconGoogle) {
    return @"<svg viewBox=\"0 0 18 18\" xmlns=\"http://www.w3.org/2000/svg\">"
            "<path d=\"M17.64 9.2045c0-.6381-.0573-1.2518-.1636-1.8409H9v3.4818h4.8436c-.2086 1.125-.8427 2.0782-1.796 2.7164v2.2582h2.9087c1.7018-1.567 2.6837-3.874 2.6837-6.6155z\" fill=\"#4285F4\"/>"
            "<path d=\"M9 18c2.43 0 4.4673-.8059 5.9564-2.18l-2.9087-2.2582c-.8059.54-1.8368.859-3.0477.859-2.344 0-4.3282-1.5832-5.036-3.7104H.9573v2.3318C2.4382 15.9832 5.4818 18 9 18z\" fill=\"#34A853\"/>"
            "<path d=\"M3.964 10.7104c-.18-.54-.2822-1.1168-.2822-1.7104s.1023-1.1705.2823-1.7104V4.9577H.9573C.3477 6.1732 0 7.5477 0 9s.3477 2.8268.9573 4.0423l3.0068-2.3319z\" fill=\"#FBBC05\"/>"
            "<path d=\"M9 3.5795c1.3214 0 2.5077.454 3.4405 1.3459l2.5813-2.5814C13.4632.8918 11.4259 0 9 0 5.4818 0 2.4382 2.0168.9573 4.9577L3.964 7.2896C4.6718 5.1623 6.656 3.5795 9 3.5795z\" fill=\"#EA4335\"/>"
            "</svg>";
  }
  if (providerIcon == RadiusNuxAuthProviderIconGitHub) {
    return @"<svg viewBox=\"0 0 128 128\" xmlns=\"http://www.w3.org/2000/svg\">"
            "<path d=\"M64 5.103c-33.347 0-60.388 27.035-60.388 60.388 0 26.682 17.303 49.317 41.297 57.303 3.017.56 4.125-1.31 4.125-2.905 0-1.44-.056-6.197-.082-11.243-16.8 3.653-20.345-7.125-20.345-7.125-2.747-6.98-6.705-8.836-6.705-8.836-5.48-3.748.413-3.67.413-3.67 6.063.425 9.257 6.223 9.257 6.223 5.386 9.23 14.127 6.562 17.573 5.02.542-3.903 2.107-6.568 3.834-8.076-13.413-1.525-27.514-6.704-27.514-29.843 0-6.593 2.36-11.98 6.223-16.21-.628-1.52-2.695-7.662.584-15.98 0 0 5.07-1.623 16.61 6.19C53.7 35 58.867 34.327 64 34.304c5.13.023 10.3.694 15.127 2.033 11.526-7.813 16.59-6.19 16.59-6.19 3.287 8.317 1.22 14.46.593 15.98 3.872 4.23 6.215 9.617 6.215 16.21 0 23.194-14.127 28.3-27.574 29.796 2.167 1.874 4.097 5.55 4.097 11.183 0 8.08-.07 14.583-.07 16.572 0 1.607 1.088 3.49 4.148 2.897 23.98-7.994 41.263-30.622 41.263-57.294C124.388 32.14 97.35 5.104 64 5.104z\" fill=\"#181616\" fill-rule=\"evenodd\"/>"
            "<path d=\"M26.484 91.806c-.133.3-.605.39-1.035.185-.44-.196-.685-.605-.543-.906.13-.31.603-.395 1.04-.188.44.197.69.61.537.91zm2.446 2.729c-.287.267-.85.143-1.232-.28-.396-.42-.47-.983-.177-1.254.298-.266.844-.14 1.24.28.394.426.472.984.17 1.255zM31.312 98.012c-.37.258-.976.017-1.35-.52-.37-.538-.37-1.183.01-1.44.373-.258.97-.025 1.35.507.368.545.368 1.19-.01 1.452zm3.261 3.361c-.33.365-1.036.267-1.552-.23-.527-.487-.674-1.18-.343-1.544.336-.366 1.045-.264 1.564.23.527.486.686 1.18.333 1.543zm4.5 1.951c-.147.473-.825.688-1.51.486-.683-.207-1.13-.76-.99-1.238.14-.477.823-.7 1.512-.485.683.206 1.13.756.988 1.237zm4.943.361c.017.498-.563.91-1.28.92-.723.017-1.308-.387-1.315-.877 0-.503.568-.91 1.29-.924.717-.013 1.306.387 1.306.88zm4.598-.782c.086.485-.413.984-1.126 1.117-.7.13-1.35-.172-1.44-.653-.086-.498.422-.997 1.122-1.126.714-.123 1.354.17 1.444.663zm0 0\" fill=\"#181616\"/>"
            "</svg>";
  }
  return nil;
}

static NSImage* RadiusNuxAuthProviderIconImage(RadiusNuxAuthProviderIcon providerIcon) {
  if (providerIcon == RadiusNuxAuthProviderIconNone) return nil;

  static NSMutableDictionary<NSNumber*, NSImage*>* cache = nil;
  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{
    cache = [NSMutableDictionary dictionary];
  });

  NSNumber* cacheKey = @(providerIcon);
  NSImage* cachedImage = cache[cacheKey];
  if (cachedImage) return cachedImage;

  NSString* svg = RadiusNuxAuthProviderIconSvg(providerIcon);
  NSData* data = [svg dataUsingEncoding:NSUTF8StringEncoding];
  NSImage* image = data ? [[NSImage alloc] initWithData:data] : nil;
  if (!image) return nil;

  image.size = NSMakeSize(128.0, 128.0);
  cache[cacheKey] = image;
  return image;
}

static NSString* RadiusNuxSingleLineInputString(NSString* value) {
  NSString* input = value ?: @"";
  NSRange newlineRange = [input rangeOfCharacterFromSet:NSCharacterSet.newlineCharacterSet];
  if (newlineRange.location == NSNotFound) return input;
  NSArray<NSString*>* parts = [input componentsSeparatedByCharactersInSet:NSCharacterSet.newlineCharacterSet];
  return [parts componentsJoinedByString:@""];
}

static const CGFloat RadiusNuxAuthTextInsetX = 14.0;
static const CGFloat RadiusNuxAuthTextFieldRightInsetX = 14.0;
static const CGFloat RadiusNuxAuthRevealButtonSize = 28.0;
static const CGFloat RadiusNuxAuthRevealButtonRightInset = 8.0;
static const CGFloat RadiusNuxAuthRevealHitSize = 44.0;

// Keep the eye artwork unchanged while sharing the Settings buttons' complete
// cell hit area, mouse-up cancellation, keyboard and accessibility behavior.
@interface RadiusNuxAuthRevealButton : NSButton
@end
@implementation RadiusNuxAuthRevealButton
+ (Class)cellClass { return RadiusSettingsActionButtonCell.class; }
- (BOOL)acceptsFirstMouse:(NSEvent*)event { return YES; }
- (BOOL)mouseDownCanMoveWindow { return NO; }
@end

// Text alignment between the blurred (cell-drawn) and focused (field-editor)
// states is left entirely to stock NSTextFieldCell editor management. Custom
// editor geometry lived here once — container insets, cursor nudges, pasted
// text frame shifts — and every constant was a compensation for an artifact
// another one created: text hopped on focus, slid past the field padding on
// overflow, and drifted after pastes. Do not reintroduce per-state insets.
static NSRect RadiusNuxAuthTextFieldFrameForHost(NSRect hostBounds, CGFloat y, CGFloat height, CGFloat extraRightInset) {
  return NSMakeRect(RadiusNuxAuthTextInsetX,
                    y,
                    MAX(0.0, NSWidth(hostBounds) - RadiusNuxAuthTextInsetX - RadiusNuxAuthTextFieldRightInsetX - extraRightInset),
                    height);
}

@protocol RadiusNuxAuthFieldValueListener <NSObject>
- (void)noteFieldValueChangedProgrammatically:(NSTextField*)field;
@end

static void RadiusNuxNotifyAuthFieldValueChanged(NSTextField* field) {
  NSView* host = field.superview;
  if ([host conformsToProtocol:@protocol(RadiusNuxAuthFieldValueListener)]) {
    [(id<RadiusNuxAuthFieldValueListener>)host noteFieldValueChangedProgrammatically:field];
  }
}

static void RadiusNuxNotifyAuthCellValueChanged(NSCell* cell) {
  NSView* controlView = cell.controlView;
  if ([controlView isKindOfClass:NSTextField.class]) {
    RadiusNuxNotifyAuthFieldValueChanged((NSTextField*)controlView);
  }
}

@interface RadiusNuxAuthTextFieldCell : NSTextFieldCell
@end

@implementation RadiusNuxAuthTextFieldCell
- (void)accessibilitySetValue:(id)value forAttribute:(NSString*)attribute {
  [super accessibilitySetValue:value forAttribute:attribute];
  if ([attribute isEqualToString:NSAccessibilityValueAttribute]) {
    RadiusNuxNotifyAuthCellValueChanged(self);
  }
}
@end

@interface RadiusNuxAuthSecureTextFieldCell : NSSecureTextFieldCell
@end

@implementation RadiusNuxAuthSecureTextFieldCell
- (void)accessibilitySetValue:(id)value forAttribute:(NSString*)attribute {
  [super accessibilitySetValue:value forAttribute:attribute];
  if ([attribute isEqualToString:NSAccessibilityValueAttribute]) {
    RadiusNuxNotifyAuthCellValueChanged(self);
  }
}
@end

static void RadiusNuxConfigureSingleLineTextField(NSTextField* field) {
  field.maximumNumberOfLines = 1;
  field.lineBreakMode = NSLineBreakByClipping;
  NSCell* rawCell = field.cell;
  if ([rawCell isKindOfClass:NSTextFieldCell.class]) {
    NSTextFieldCell* cell = (NSTextFieldCell*)rawCell;
    cell.usesSingleLineMode = YES;
    cell.wraps = NO;
    cell.scrollable = YES;
    cell.lineBreakMode = NSLineBreakByClipping;
  }
}

@interface RadiusNuxAuthTextField : NSTextField
@end

@implementation RadiusNuxAuthTextField
+ (Class)cellClass {
  return RadiusNuxAuthTextFieldCell.class;
}
- (void)setObjectValue:(id)objectValue {
  [super setObjectValue:objectValue];
  RadiusNuxNotifyAuthFieldValueChanged(self);
}
- (BOOL)acceptsFirstResponder {
  return YES;
}
- (BOOL)acceptsFirstMouse:(NSEvent*)event {
  (void)event;
  return YES;
}
- (BOOL)canBecomeKeyView {
  return self.enabled && !self.isHiddenOrHasHiddenAncestor;
}
- (BOOL)needsPanelToBecomeKey {
  return YES;
}
- (BOOL)mouseDownCanMoveWindow {
  return NO;
}
@end

@interface RadiusNuxAuthSecureTextField : NSSecureTextField
@end

@implementation RadiusNuxAuthSecureTextField
+ (Class)cellClass {
  return RadiusNuxAuthSecureTextFieldCell.class;
}
- (void)setObjectValue:(id)objectValue {
  [super setObjectValue:objectValue];
  RadiusNuxNotifyAuthFieldValueChanged(self);
}
- (BOOL)acceptsFirstResponder {
  return YES;
}
- (BOOL)acceptsFirstMouse:(NSEvent*)event {
  (void)event;
  return YES;
}
- (BOOL)canBecomeKeyView {
  return self.enabled && !self.isHiddenOrHasHiddenAncestor;
}
- (BOOL)needsPanelToBecomeKey {
  return YES;
}
- (BOOL)mouseDownCanMoveWindow {
  return NO;
}
@end

@interface RadiusNuxAuthFieldHost : NSView <NSTextFieldDelegate, RadiusNuxAuthFieldValueListener>
@property(nonatomic, strong) NSTextField* inputField;
@property(nonatomic, strong) NSTextField* revealedInputField;
@property(nonatomic, strong) NSButton* revealButton;
@property(nonatomic, strong) NSTextField* floatingLabel;
@property(nonatomic, strong) NSTrackingArea* trackingArea;
@property(nonatomic, copy) NSString* labelText;
@property(nonatomic, assign) BOOL editing;
@property(nonatomic, assign) BOOL hovered;
@property(nonatomic, assign) BOOL enabledState;
@property(nonatomic, assign) BOOL secureEntry;
@property(nonatomic, assign) BOOL revealsSecureText;
@property(nonatomic, copy) NSString* secureContentLabel;
@property(nonatomic, copy) void (^onRevealToggled)(BOOL revealsSecureText);
- (instancetype)initWithFrame:(NSRect)frame placeholder:(NSString*)placeholder secure:(BOOL)secure;
- (NSTextField*)activeInputField;
- (void)applyRevealsSecureText:(BOOL)reveals;
- (void)setInputStringValue:(NSString*)value;
- (void)updateLabelAnimated:(BOOL)animated;
- (void)focusInputWithEvent:(NSEvent*)event;
- (void)sanitizeInputToSingleLine;
@end

@implementation RadiusNuxAuthFieldHost

- (BOOL)isFlipped {
  return YES;
}

- (BOOL)acceptsFirstMouse:(NSEvent*)event {
  (void)event;
  return YES;
}

- (BOOL)acceptsFirstResponder {
  return NO;
}

- (BOOL)needsPanelToBecomeKey {
  return YES;
}

- (BOOL)mouseDownCanMoveWindow {
  return NO;
}

- (NSTextField*)makeInputFieldSecure:(BOOL)secure frame:(NSRect)fieldFrame {
  NSTextField* field = secure ? [[RadiusNuxAuthSecureTextField alloc] initWithFrame:fieldFrame]
                              : [[RadiusNuxAuthTextField alloc] initWithFrame:fieldFrame];
  field.bezeled = NO;
  field.bordered = NO;
  field.drawsBackground = NO;
  field.editable = YES;
  field.selectable = YES;
  field.focusRingType = NSFocusRingTypeNone;
  field.autoresizingMask = NSViewWidthSizable;
  // AppKit's live secure field editor masks text with glyphs that the bundled
  // FK Grotesk trial font does not contain. Keep the canonical secure field on
  // the system font so pasted and typed passwords remain visibly masked while
  // focused; both secure and revealed fields share the Settings system font.
  field.font = [NSFont systemFontOfSize:15];
  field.textColor = NSColor.labelColor;
  field.delegate = self;
  field.placeholderString = @"";
  RadiusNuxConfigureSingleLineTextField(field);
  return field;
}

- (CGFloat)trailingAccessoryInset {
  return self.secureEntry ? (RadiusNuxAuthRevealButtonSize + RadiusNuxAuthRevealButtonRightInset) : 0.0;
}

- (NSTextField*)activeInputField {
  return (self.secureEntry && self.revealsSecureText && self.revealedInputField) ? self.revealedInputField : self.inputField;
}

- (instancetype)initWithFrame:(NSRect)frame placeholder:(NSString*)placeholder secure:(BOOL)secure {
  self = [super initWithFrame:frame];
  if (self) {
    self.labelText = placeholder ?: @"";
    self.enabledState = YES;
    self.secureEntry = secure;
    self.secureContentLabel = [self.labelText rangeOfString:@"key" options:NSCaseInsensitiveSearch].location == NSNotFound
                                ? @"password"
                                : @"API key";
    self.wantsLayer = YES;
    self.autoresizesSubviews = YES;

    NSRect fieldFrame = RadiusNuxAuthTextFieldFrameForHost(frame, 10.0, 36.0, [self trailingAccessoryInset]);
    self.inputField = [self makeInputFieldSecure:secure frame:fieldFrame];
    [self addSubview:self.inputField];

    if (secure) {
      self.revealedInputField = [self makeInputFieldSecure:NO frame:fieldFrame];
      self.revealedInputField.hidden = YES;
      [self addSubview:self.revealedInputField];

      self.revealButton = [[RadiusNuxAuthRevealButton alloc] initWithFrame:NSMakeRect(NSWidth(frame) - RadiusNuxAuthRevealHitSize,
                                                                     floor((NSHeight(frame) - RadiusNuxAuthRevealHitSize) / 2.0),
                                                                     RadiusNuxAuthRevealHitSize,
                                                                     RadiusNuxAuthRevealHitSize)];
      self.revealButton.autoresizingMask = NSViewMinXMargin;
      [self.revealButton setButtonType:NSButtonTypeMomentaryChange];
      self.revealButton.bordered = NO;
      self.revealButton.imagePosition = NSImageOnly;
      self.revealButton.focusRingType = NSFocusRingTypeNone;
      self.revealButton.contentTintColor = NSColor.secondaryLabelColor;
      self.revealButton.target = self;
      self.revealButton.action = @selector(toggleRevealSecureText:);
      [self updateRevealButtonAppearance];
      [self addSubview:self.revealButton];
    }

    self.floatingLabel = [NSTextField labelWithString:self.labelText];
    self.floatingLabel.autoresizingMask = NSViewWidthSizable;
    self.floatingLabel.textColor = NSColor.secondaryLabelColor;
    self.floatingLabel.lineBreakMode = NSLineBreakByTruncatingTail;
    self.floatingLabel.editable = NO;
    self.floatingLabel.selectable = NO;
    [self addSubview:self.floatingLabel];
    [self updateLabelAnimated:NO];
  }
  return self;
}

- (BOOL)hasActiveInputEditor {
  NSTextField* active = [self activeInputField];
  NSText* editor = active.currentEditor;
  if (!editor) return NO;
  id firstResponder = self.window.firstResponder;
  return firstResponder == editor || firstResponder == active;
}

- (void)mirrorActiveInputToTwin {
  if (!self.secureEntry || !self.revealedInputField) return;
  NSTextField* active = [self activeInputField];
  NSTextField* twin = active == self.inputField ? self.revealedInputField : self.inputField;
  NSString* value = active.stringValue ?: @"";
  if (![twin.stringValue isEqualToString:value]) {
    twin.stringValue = value;
  }
}

// Programmatic value writes (accessibility clients, password managers) bypass
// the field editor and its delegate notifications, so sync the twin and the
// floating label here or the placeholder stays overlapping the new text.
- (void)noteFieldValueChangedProgrammatically:(NSTextField*)field {
  if (self.secureEntry && self.revealedInputField) {
    NSTextField* twin = field == self.inputField ? self.revealedInputField : self.inputField;
    NSString* value = field.stringValue ?: @"";
    if (![twin.stringValue isEqualToString:value]) {
      twin.stringValue = value;
    }
  }
  [self updateLabelAnimated:NO];
}

- (void)setInputStringValue:(NSString*)value {
  NSString* nextValue = value ?: @"";
  self.inputField.stringValue = nextValue;
  if (self.revealedInputField) {
    self.revealedInputField.stringValue = nextValue;
  }
  [self updateLabelAnimated:NO];
}

- (void)updateRevealButtonAppearance {
  if (!self.revealButton) return;
  NSString* symbolName = self.revealsSecureText ? @"eye.slash" : @"eye";
  NSString* visibilityAction = self.revealsSecureText ? @"Hide" : @"Show";
  NSString* label = [NSString stringWithFormat:@"%@ %@", visibilityAction, self.secureContentLabel ?: @"password"];
  NSImage* image = [NSImage imageWithSystemSymbolName:symbolName accessibilityDescription:label];
  NSImageSymbolConfiguration* configuration = [NSImageSymbolConfiguration configurationWithPointSize:14.0 weight:NSFontWeightMedium];
  self.revealButton.image = [image imageWithSymbolConfiguration:configuration] ?: image;
  self.revealButton.toolTip = label;
  self.revealButton.accessibilityLabel = label;
}

- (void)toggleRevealSecureText:(id)sender {
  (void)sender;
  if (!self.secureEntry || !self.enabledState) return;
  BOOL nextReveals = !self.revealsSecureText;
  if (self.onRevealToggled) {
    self.onRevealToggled(nextReveals);
  } else {
    [self applyRevealsSecureText:nextReveals];
  }
}

- (void)applyRevealsSecureText:(BOOL)reveals {
  if (!self.secureEntry || !self.revealedInputField) return;
  if (self.revealsSecureText == reveals) {
    [self updateRevealButtonAppearance];
    return;
  }

  NSTextField* fromField = [self activeInputField];
  BOOL wasEditing = [self hasActiveInputEditor];
  NSRange selection = wasEditing ? fromField.currentEditor.selectedRange : NSMakeRange(fromField.stringValue.length, 0);
  self.revealsSecureText = reveals;
  NSTextField* toField = [self activeInputField];

  toField.stringValue = fromField.stringValue ?: @"";
  toField.frame = fromField.frame;
  fromField.hidden = YES;
  toField.hidden = NO;

  if (wasEditing) {
    [self.window makeFirstResponder:toField];
    NSText* editor = toField.currentEditor;
    if ([editor isKindOfClass:NSText.class]) {
      NSUInteger start = MIN(selection.location, toField.stringValue.length);
      [editor setSelectedRange:NSMakeRange(start, MIN(selection.length, toField.stringValue.length - start))];
    }
    self.editing = YES;
  }

  [self updateRevealButtonAppearance];
  [self updateLabelAnimated:NO];
  [self setNeedsDisplay:YES];
}

- (void)updateTrackingAreas {
  [super updateTrackingAreas];
  if (self.trackingArea) {
    [self removeTrackingArea:self.trackingArea];
  }
  self.trackingArea = [[NSTrackingArea alloc] initWithRect:self.bounds
                                                   options:NSTrackingMouseEnteredAndExited | NSTrackingActiveAlways | NSTrackingInVisibleRect
                                                     owner:self
                                                  userInfo:nil];
  [self addTrackingArea:self.trackingArea];
}

- (void)resetCursorRects {
  [super resetCursorRects];
  if (self.enabledState) {
    [self addCursorRect:self.bounds cursor:NSCursor.IBeamCursor];
    if (self.revealButton && !self.revealButton.hidden) {
      [self addCursorRect:self.revealButton.frame cursor:NSCursor.pointingHandCursor];
    }
  }
}

- (NSView*)hitTest:(NSPoint)point {
  // hitTest receives the point in the superview's coordinate system.
  NSPoint localPoint = self.superview ? [self convertPoint:point fromView:self.superview] : point;
  if (self.isHiddenOrHasHiddenAncestor || self.alphaValue <= 0.01 || !NSPointInRect(localPoint, self.bounds)) return nil;
  // Disabled fields still own their painted rectangle; it must not fall
  // through to a window drag or an obscured control while submitting.
  if (!self.enabledState) return self;
  if (self.revealButton && !self.revealButton.hidden && self.revealButton.enabled &&
      NSPointInRect(localPoint, self.revealButton.frame)) {
    return self.revealButton;
  }
  NSTextField* active = [self activeInputField];
  if (!active.hidden && active.enabled && [self hasActiveInputEditor]) {
    NSPoint inputPoint = [active convertPoint:localPoint fromView:self];
    if (NSPointInRect(inputPoint, active.bounds)) {
      // The field editor owns caret placement, double-click and drag selection.
      // Returning the NSTextField directly bypasses its NSTextView descendants.
      // Start at the input so the passive floating label cannot occlude its
      // editor during the focus/label transition.
      NSView* hit = [active hitTest:localPoint];
      if (hit && (hit == active || [hit isDescendantOf:active] || hit == active.currentEditor)) return hit;
      return active;
    }
  }
  return self;
}

- (void)mouseEntered:(NSEvent*)event {
  (void)event;
  if (!self.enabledState) return;
  self.hovered = YES;
  [self setNeedsDisplay:YES];
}

- (void)mouseExited:(NSEvent*)event {
  (void)event;
  self.hovered = NO;
  [self setNeedsDisplay:YES];
}

- (void)mouseDown:(NSEvent*)event {
  if (!self.enabledState) return;
  [self focusInputWithEvent:event];
}

- (void)focusInputWithEvent:(NSEvent*)event {
  NSTextField* active = [self activeInputField];
  if (!self.enabledState || !active.enabled) return;
  BOOL selectAllText = event.clickCount >= 2;
  // A click in padding/label should focus an unfocused input. Once editing,
  // padding must not repeatedly reset the caret or destroy a text selection.
  if ([self hasActiveInputEditor] && !selectAllText) return;

  self.editing = YES;
  [self updateLabelAnimated:YES];
  [self setNeedsDisplay:YES];

  RadiusAgentActivateApp();
  if (!self.window.isKeyWindow) {
    [self.window makeKeyAndOrderFront:nil];
  }

  [self.window makeFirstResponder:active];
  [active selectText:self];

  NSText* editor = active.currentEditor;
  if ([editor isKindOfClass:NSText.class]) {
    NSUInteger inputLength = active.stringValue.length;
    [editor setSelectedRange:selectAllText ? NSMakeRange(0, inputLength) : NSMakeRange(inputLength, 0)];
  }
}

- (void)drawRect:(NSRect)dirtyRect {
  (void)dirtyRect;
  RadiusSettingsDrawTextFieldBackground(self,self.hovered && self.enabledState,self.editing || [self hasActiveInputEditor]);
}

- (void)setEnabled:(BOOL)enabled {
  self.enabledState = enabled;
  self.inputField.enabled = enabled;
  self.revealedInputField.enabled = enabled;
  self.revealButton.enabled = enabled;
  self.alphaValue = enabled ? 1.0 : 0.58;
  [self setNeedsDisplay:YES];
  [self.window invalidateCursorRectsForView:self];
}

- (void)controlTextDidBeginEditing:(NSNotification*)notification {
  (void)notification;
  self.editing = YES;
  [self updateLabelAnimated:YES];
  [self setNeedsDisplay:YES];
}

- (void)controlTextDidEndEditing:(NSNotification*)notification {
  (void)notification;
  self.editing = NO;
  [self updateLabelAnimated:YES];
  dispatch_async(dispatch_get_main_queue(), ^{
    if (!self.editing && [self activeInputField].stringValue.length == 0) {
      [self updateLabelAnimated:YES];
    }
  });
  [self setNeedsDisplay:YES];
}

- (void)controlTextDidChange:(NSNotification*)notification {
  (void)notification;
  [self sanitizeInputToSingleLine];
  [self mirrorActiveInputToTwin];
  [self updateLabelAnimated:YES];
}

- (void)sanitizeInputToSingleLine {
  NSTextField* active = [self activeInputField];
  NSString* current = active.stringValue ?: @"";
  NSString* singleLine = RadiusNuxSingleLineInputString(current);
  if ([singleLine isEqualToString:current]) return;

  NSText* editor = active.currentEditor;
  NSRange selectedRange = [editor isKindOfClass:NSText.class]
                            ? editor.selectedRange
                            : NSMakeRange(singleLine.length, 0);
  NSUInteger cursorLocation = MIN(selectedRange.location, singleLine.length);

  active.stringValue = singleLine;
  if ([editor isKindOfClass:NSText.class]) {
    [editor setString:singleLine];
    [editor setSelectedRange:NSMakeRange(cursorLocation, 0)];
  }
}

- (void)updateLabelAnimated:(BOOL)animated {
  if (NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion) animated = NO;
  BOOL activeEditor = [self hasActiveInputEditor];
  NSTextField* activeField = [self activeInputField];
  NSTextField* inactiveField = activeField == self.inputField ? self.revealedInputField : self.inputField;
  BOOL floating = self.editing || activeEditor || activeField.stringValue.length > 0;
  NSRect labelFrame = floating ? NSMakeRect(14.0, 10.0, NSWidth(self.bounds) - 28.0, 15.0)
                               : NSMakeRect(14.0, 19.0, NSWidth(self.bounds) - 28.0, 20.0);
  CGFloat accessoryInset = [self trailingAccessoryInset];
  NSRect fieldFrame = floating ? RadiusNuxAuthTextFieldFrameForHost(self.bounds, 25.0, 24.0, accessoryInset)
                               : RadiusNuxAuthTextFieldFrameForHost(self.bounds, 10.0, 36.0, accessoryInset);
  NSFont* labelFont = [NSFont systemFontOfSize:floating ? 12 : 15];
  NSColor* labelColor = NSColor.secondaryLabelColor;
  BOOL applyImmediately = animated && (self.editing || activeEditor);
  void (^changes)(void) = ^{
    self.floatingLabel.font = labelFont;
    self.floatingLabel.textColor = labelColor;
    if (animated && !applyImmediately) {
      self.floatingLabel.animator.frame = labelFrame;
    } else {
      self.floatingLabel.frame = labelFrame;
    }
    // Only the passive label animates. AppKit's live field editor and the
    // editable field must always agree on the input rectangle.
    activeField.frame = fieldFrame;
    inactiveField.frame = fieldFrame;
  };
  if (animated) {
    [NSAnimationContext runAnimationGroup:^(NSAnimationContext* context) {
      context.duration = RadiusInteractionDuration;
      context.timingFunction = [CAMediaTimingFunction functionWithName:kCAMediaTimingFunctionEaseInEaseOut];
      changes();
    }];
  } else {
    changes();
  }
}

@end

static NSImage* RadiusNuxTintedImage(NSImage* image, NSSize size, NSColor* color) {
  if (!image || size.width <= 0.0 || size.height <= 0.0 || !color) return nil;

  NSImage* tintedImage = [[NSImage alloc] initWithSize:size];
  [tintedImage lockFocus];
  NSRect imageRect = NSMakeRect(0.0, 0.0, size.width, size.height);
  [color setFill];
  NSRectFill(imageRect);
  [image drawInRect:imageRect
           fromRect:NSZeroRect
          operation:NSCompositingOperationDestinationIn
           fraction:1.0
     respectFlipped:NO
              hints:@{NSImageHintInterpolation : @(NSImageInterpolationHigh)}];
  [tintedImage unlockFocus];
  return tintedImage;
}

// Provider identity, with the shared Settings button's background and layout.
static NSImage* RadiusNuxGithubBrandImage(NSColor* color) {
  // Exact Octicon path/viewBox rendered by github.com/primer/react/pulls,
  // inspected 2026-11-16. Do not substitute the favicon or crop its bounds.
  static NSImage* mark=nil;
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    NSString* svg=@"<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"96\" height=\"96\" viewBox=\"0 0 24 24\"><path fill=\"black\" d=\"M10.226 17.284c-2.965-.36-5.054-2.493-5.054-5.256 0-1.123.404-2.336 1.078-3.144-.292-.741-.247-2.314.09-2.965.898-.112 2.111.36 2.83 1.01.853-.269 1.752-.404 2.853-.404 1.1 0 1.999.135 2.807.382.696-.629 1.932-1.1 2.83-.988.315.606.36 2.179.067 2.942.72.854 1.101 2 1.101 3.167 0 2.763-2.089 4.852-5.098 5.234.763.494 1.28 1.572 1.28 2.807v2.336c0 .674.561 1.056 1.235.786 4.066-1.55 7.255-5.615 7.255-10.646C23.5 6.188 18.334 1 11.978 1 5.62 1 .5 6.188.5 12.545c0 4.986 3.167 9.12 7.435 10.669.606.225 1.19-.18 1.19-.786V20.63a2.9 2.9 0 0 1-1.078.224c-1.483 0-2.359-.808-2.987-2.313-.247-.607-.517-.966-1.034-1.033-.27-.023-.359-.135-.359-.27 0-.27.45-.471.898-.471.652 0 1.213.404 1.797 1.235.45.651.921.943 1.483.943.561 0 .92-.202 1.437-.719.382-.381.674-.718.944-.943\"/></svg>";
    mark=[[NSImage alloc]initWithData:[svg dataUsingEncoding:NSUTF8StringEncoding]];
  });
  return RadiusNuxTintedImage(mark,NSMakeSize(96,96),color);
}

@interface RadiusSettingsAuthProviderButton : RadiusSettingsActionButton
@property(nonatomic) RadiusNuxAuthProviderIcon providerIcon;
- (void)refreshProviderImage;
@end
@implementation RadiusSettingsAuthProviderButton
- (void)setProviderIcon:(RadiusNuxAuthProviderIcon)icon { _providerIcon=icon;[self refreshProviderImage]; }
- (void)refreshProviderImage {
  NSImage* image=RadiusNuxAuthProviderIconImage(self.providerIcon);
  if(self.providerIcon==RadiusNuxAuthProviderIconGitHub){
    NSColor* ink=SettingsViewUsesDarkAppearance(self)?NSColor.whiteColor:HexColor(0x181616);
    image=RadiusNuxTintedImage(image,NSMakeSize(64,64),ink);
  }
  self.image=image;self.needsDisplay=YES;
}
- (void)viewDidMoveToWindow { [super viewDidMoveToWindow];[self refreshProviderImage]; }
- (void)viewDidChangeEffectiveAppearance { [super viewDidChangeEffectiveAppearance];[self refreshProviderImage]; }
@end

// Real link controls, not text painted into the form. Keep the entire row
// clickable and expose keyboard/VoiceOver activation without submitting auth.
@interface RadiusNuxLegalLinkButton : NSButton
@end
@implementation RadiusNuxLegalLinkButton
- (BOOL)acceptsFirstResponder { return YES; }
- (BOOL)acceptsFirstMouse:(NSEvent*)event { return YES; }
- (BOOL)mouseDownCanMoveWindow { return NO; }
- (void)resetCursorRects { [super resetCursorRects]; [self addCursorRect:self.bounds cursor:NSCursor.pointingHandCursor]; }
@end

static NSButton* RadiusNuxLegalLink(NSString* title,id target,SEL action,NSInteger tag) {
  RadiusNuxLegalLinkButton* button=[RadiusNuxLegalLinkButton buttonWithTitle:title target:target action:action];
  button.bordered=NO;button.tag=tag;button.font=[NSFont systemFontOfSize:12];
  button.attributedTitle=[[NSAttributedString alloc]initWithString:title attributes:@{
    NSFontAttributeName:button.font,NSForegroundColorAttributeName:NSColor.linkColor,
    NSUnderlineStyleAttributeName:@(NSUnderlineStyleSingle)}];
  button.accessibilityRole=NSAccessibilityLinkRole;button.accessibilityLabel=title;
  button.accessibilityHelp=@"Opens the Radius website in your browser.";
  return button;
}

@interface RadiusNuxAuthButton : NSButton
@property(nonatomic, assign) BOOL nuxPrimary;
@property(nonatomic, assign) BOOL hovered;
@property(nonatomic, assign) BOOL pressed;
@property(nonatomic, assign) RadiusNuxAuthProviderIcon providerIcon;
@property(nonatomic, strong) NSTrackingArea* trackingArea;
- (instancetype)initWithFrame:(NSRect)frame title:(NSString*)title primary:(BOOL)primary providerIcon:(RadiusNuxAuthProviderIcon)providerIcon;
@end

@implementation RadiusNuxAuthButton

- (BOOL)acceptsFirstMouse:(NSEvent*)event {
  (void)event;
  return YES;
}

- (BOOL)mouseDownCanMoveWindow {
  return NO;
}

- (instancetype)initWithFrame:(NSRect)frame title:(NSString*)title primary:(BOOL)primary providerIcon:(RadiusNuxAuthProviderIcon)providerIcon {
  self = [super initWithFrame:frame];
  if (self) {
    self.nuxPrimary = primary;
    self.providerIcon = providerIcon;
    self.title = title ?: @"";
    self.bordered = NO;
    self.focusRingType = NSFocusRingTypeNone;
    self.font = RadiusNuxSansFont(16.0, NSFontWeightMedium);
    self.wantsLayer = YES;
  }
  return self;
}

- (void)updateTrackingAreas {
  [super updateTrackingAreas];
  if (self.trackingArea) {
    [self removeTrackingArea:self.trackingArea];
  }
  self.trackingArea = [[NSTrackingArea alloc] initWithRect:self.bounds
                                                   options:NSTrackingMouseEnteredAndExited | NSTrackingActiveAlways | NSTrackingInVisibleRect
                                                     owner:self
                                                  userInfo:nil];
  [self addTrackingArea:self.trackingArea];
}

- (void)resetCursorRects {
  [super resetCursorRects];
  if (self.enabled) {
    [self addCursorRect:self.bounds cursor:NSCursor.pointingHandCursor];
  }
}

- (void)mouseEntered:(NSEvent*)event {
  (void)event;
  if (!self.enabled) return;
  self.hovered = YES;
  [self setNeedsDisplay:YES];
}

- (void)mouseExited:(NSEvent*)event {
  (void)event;
  self.hovered = NO;
  self.pressed = NO;
  [self setNeedsDisplay:YES];
}

- (void)mouseDown:(NSEvent*)event {
  if (!self.enabled) return;
  self.pressed = YES;
  [self setNeedsDisplay:YES];
  [super mouseDown:event];
  self.pressed = NO;
  [self setNeedsDisplay:YES];
}

- (void)setTitle:(NSString*)title {
  [super setTitle:title ?: @""];
  [self setNeedsDisplay:YES];
}

- (void)setEnabled:(BOOL)enabled {
  [super setEnabled:enabled];
  self.alphaValue = enabled ? 1.0 : 0.58;
  [self.window invalidateCursorRectsForView:self];
  [self setNeedsDisplay:YES];
}

- (void)drawRect:(NSRect)dirtyRect {
  (void)dirtyRect;
  NSRect rect = NSInsetRect(self.bounds, 0.5, 0.5);
  NSBezierPath* path = [NSBezierPath bezierPathWithRoundedRect:rect xRadius:8.0 yRadius:8.0];

  if (self.nuxPrimary) {
    NSColor* fill = self.hovered ? HexColor(0x171717) : HexColor(0x000000);
    if (self.pressed) fill = HexColor(0x050505);
    [fill setFill];
    [path fill];
    [HexColor(0xFFFFFF) setStroke];
    path.lineWidth = 0.0;
  } else {
    NSColor* fill = self.hovered ? HexColor(0xF7F7F7) : NSColor.whiteColor;
    if (self.pressed) fill = HexColor(0xF1F1F1);
    [fill setFill];
    [path fill];
    [[[NSColor blackColor] colorWithAlphaComponent:(self.hovered ? 0.34 : 0.20)] setStroke];
    path.lineWidth = 1.0;
    [path stroke];
  }

  NSColor* textColor = self.nuxPrimary ? NSColor.whiteColor : HexColor(0x222222);
  NSDictionary* textAttributes = @{
    NSFontAttributeName : self.font ?: RadiusNuxSansFont(16.0, NSFontWeightMedium),
    NSForegroundColorAttributeName : textColor,
  };
  NSString* title = self.title ?: @"";
  NSRange returnGlyphRange = [title rangeOfString:@"↩" options:NSBackwardsSearch];
  NSImage* trailingImage = returnGlyphRange.location == NSNotFound ? nil : self.image;
  if (trailingImage) {
    title = [title stringByReplacingCharactersInRange:returnGlyphRange withString:@""];
    title = [title stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceCharacterSet];
  }
  NSSize titleSize = [title sizeWithAttributes:textAttributes];
  CGFloat iconSize = self.providerIcon == RadiusNuxAuthProviderIconNone ? 0.0 : 16.0;
  CGFloat gap = iconSize > 0.0 ? 10.0 : 0.0;
  CGFloat trailingImageSize = trailingImage ? 14.0 : 0.0;
  CGFloat trailingImageGap = trailingImage ? 5.0 : 0.0;
  CGFloat totalWidth = iconSize + gap + titleSize.width + trailingImageGap + trailingImageSize;
  CGFloat x = floor((NSWidth(self.bounds) - totalWidth) / 2.0);
  CGFloat centerY = floor((NSHeight(self.bounds) - MAX(MAX(iconSize, titleSize.height), trailingImageSize)) / 2.0);

  if (self.providerIcon != RadiusNuxAuthProviderIconNone) {
    NSRect iconRect = NSMakeRect(x, floor((NSHeight(self.bounds) - iconSize) / 2.0), iconSize, iconSize);
    NSImage* providerImage = RadiusNuxAuthProviderIconImage(self.providerIcon);
    if (providerImage) {
      NSDictionary* hints = @{NSImageHintInterpolation : @(NSImageInterpolationHigh)};
      [providerImage drawInRect:iconRect
                       fromRect:NSZeroRect
                      operation:NSCompositingOperationSourceOver
                       fraction:1.0
                 respectFlipped:YES
                          hints:hints];
    }
    x += iconSize + gap;
  }

  [title drawInRect:NSMakeRect(x, centerY, ceil(titleSize.width) + 2.0, ceil(titleSize.height) + 2.0)
     withAttributes:textAttributes];

  if (trailingImage) {
    NSColor* arrowColor = [textColor colorWithAlphaComponent:0.62];
    NSImage* tintedImage = RadiusNuxTintedImage(trailingImage, NSMakeSize(trailingImageSize, trailingImageSize), arrowColor);
    NSRect trailingImageRect = NSMakeRect(floor(x + titleSize.width + trailingImageGap),
                                         floor((NSHeight(self.bounds) - trailingImageSize) / 2.0),
                                         trailingImageSize,
                                         trailingImageSize);
    [tintedImage drawInRect:trailingImageRect
                   fromRect:NSZeroRect
                  operation:NSCompositingOperationSourceOver
                   fraction:1.0
             respectFlipped:YES
                      hints:@{NSImageHintInterpolation : @(NSImageInterpolationHigh)}];
  }
}

@end

@interface RadiusNuxAuthLinkButton : NSButton
@property(nonatomic, strong) NSTrackingArea* trackingArea;
@property(nonatomic, copy) NSString* plainTitle;
@property(nonatomic, assign) BOOL hovered;
- (instancetype)initWithFrame:(NSRect)frame title:(NSString*)title target:(id)target action:(SEL)action;
@end

@implementation RadiusNuxAuthLinkButton

- (BOOL)acceptsFirstMouse:(NSEvent*)event {
  (void)event;
  return YES;
}

- (BOOL)mouseDownCanMoveWindow {
  return NO;
}

- (instancetype)initWithFrame:(NSRect)frame title:(NSString*)title target:(id)target action:(SEL)action {
  self = [super initWithFrame:frame];
  if (self) {
    self.plainTitle = title ?: @"";
    self.target = target;
    self.action = action;
    self.bordered = NO;
    self.focusRingType = NSFocusRingTypeNone;
    self.font = RadiusNuxSansFont(14.0, NSFontWeightRegular);
    [self updateAttributedTitle];
  }
  return self;
}

- (void)updateTrackingAreas {
  [super updateTrackingAreas];
  if (self.trackingArea) {
    [self removeTrackingArea:self.trackingArea];
  }
  self.trackingArea = [[NSTrackingArea alloc] initWithRect:self.bounds
                                                   options:NSTrackingMouseEnteredAndExited | NSTrackingActiveAlways | NSTrackingInVisibleRect
                                                     owner:self
                                                  userInfo:nil];
  [self addTrackingArea:self.trackingArea];
}

- (void)resetCursorRects {
  [super resetCursorRects];
  if (self.enabled) {
    [self addCursorRect:self.bounds cursor:NSCursor.pointingHandCursor];
  }
}

- (void)mouseEntered:(NSEvent*)event {
  (void)event;
  if (!self.enabled) return;
  self.hovered = YES;
  [self updateAttributedTitle];
}

- (void)mouseExited:(NSEvent*)event {
  (void)event;
  self.hovered = NO;
  [self updateAttributedTitle];
}

- (void)setTitle:(NSString*)title {
  self.plainTitle = title ?: @"";
  [super setTitle:self.plainTitle];
  [self updateAttributedTitle];
}

- (void)setEnabled:(BOOL)enabled {
  [super setEnabled:enabled];
  self.alphaValue = enabled ? 1.0 : 0.58;
  [self.window invalidateCursorRectsForView:self];
  [self updateAttributedTitle];
}

- (void)updateAttributedTitle {
  NSColor* color = self.hovered && self.enabled ? HexColor(0x174F8C) : HexColor(0x2563A9);
  NSMutableDictionary* attributes = [@{
    NSFontAttributeName : self.font ?: RadiusNuxSansFont(14.0, NSFontWeightRegular),
    NSForegroundColorAttributeName : color,
  } mutableCopy];
  if (self.hovered && self.enabled) {
    attributes[NSUnderlineStyleAttributeName] = @(NSUnderlineStyleSingle);
  }
  self.attributedTitle = [[NSAttributedString alloc] initWithString:self.plainTitle ?: @"" attributes:attributes];
}

@end
