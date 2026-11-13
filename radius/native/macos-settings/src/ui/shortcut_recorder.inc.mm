static NSString* ShortcutKeyForEvent(NSEvent* event) {
  switch (event.keyCode) {
  case 48:
    return @"Tab";
  case 49:
    return @"Space";
  case 53:
    return @"Esc";
  case 36:
    return @"Enter";
  case 123:
    return @"Left";
  case 124:
    return @"Right";
  case 125:
    return @"Down";
  case 126:
    return @"Up";
  case 115:
    return @"Home";
  case 119:
    return @"End";
  case 116:
    return @"PageUp";
  case 121:
    return @"PageDown";
  case 122:
    return @"F1";
  case 120:
    return @"F2";
  case 99:
    return @"F3";
  case 118:
    return @"F4";
  case 96:
    return @"F5";
  case 97:
    return @"F6";
  case 98:
    return @"F7";
  case 100:
    return @"F8";
  case 101:
    return @"F9";
  case 109:
    return @"F10";
  case 103:
    return @"F11";
  case 111:
    return @"F12";
  }

  NSString* chars = event.charactersIgnoringModifiers ?: @"";
  if (chars.length == 0) return nil;
  unichar ch = [chars characterAtIndex:0];
  if ([[NSCharacterSet controlCharacterSet] characterIsMember:ch]) return nil;
  NSString* key = [[chars substringToIndex:1] uppercaseString];
  if ([key isEqualToString:@"+"]) return @"Plus";
  return key;
}

static NSString* ShortcutAcceleratorForEvent(NSEvent* event) {
  NSString* key = ShortcutKeyForEvent(event);
  if (key.length == 0) return nil;

  NSMutableArray<NSString*>* parts = [NSMutableArray array];
  NSEventModifierFlags flags = event.modifierFlags & NSEventModifierFlagDeviceIndependentFlagsMask;
  if (flags & NSEventModifierFlagControl) [parts addObject:@"Control"];
  if (flags & NSEventModifierFlagOption) [parts addObject:@"Alt"];
  if (flags & NSEventModifierFlagShift) [parts addObject:@"Shift"];
  if (flags & NSEventModifierFlagCommand) [parts addObject:@"Command"];
  [parts addObject:key];
  return [parts componentsJoinedByString:@"+"];
}

static BOOL ShortcutKeyCanStandAlone(NSString* key) {
  if ([key hasPrefix:@"F"]) {
    NSInteger number = [[key substringFromIndex:1] integerValue];
    return number >= 1 && number <= 20;
  }
  return [@[ @"Up", @"Down", @"Left", @"Right", @"Home", @"End", @"PageUp", @"PageDown" ] containsObject:key];
}

static BOOL ShortcutEventHasModifier(NSEvent* event) {
  NSEventModifierFlags flags = event.modifierFlags & NSEventModifierFlagDeviceIndependentFlagsMask;
  return (flags & (NSEventModifierFlagControl | NSEventModifierFlagOption | NSEventModifierFlagShift | NSEventModifierFlagCommand)) != 0;
}

@interface ShortcutRecorderControl : NSButton
@property(nonatomic, copy) NSString* commandId;
@property(nonatomic) BOOL recordingShortcut;
@property(nonatomic) BOOL canResetShortcut;
@property(nonatomic) BOOL hoveringShortcut;
@property(nonatomic) BOOL compactKeycaps;
@property(nonatomic) BOOL filledKeycap;
@property(nonatomic, weak) id optionsTarget;
@property(nonatomic) SEL optionsAction;
@property(nonatomic, strong) RadiusSettingsHoverTracker* hoverTracker;
@end

@implementation ShortcutRecorderControl

- (id)accessibilityValue { return self.recordingShortcut ? @"Press a shortcut" : self.title; }
- (BOOL)acceptsFirstResponder {
  return self.enabled;
}
- (BOOL)canBecomeKeyView {
  return self.enabled;
}

- (void)updateTrackingAreas {
  [super updateTrackingAreas];
  if (!self.hoverTracker) {
    self.hoverTracker = [[RadiusSettingsHoverTracker alloc] init]; self.hoverTracker.view = self;
    __weak ShortcutRecorderControl* weakSelf = self;
    self.hoverTracker.onChange = ^(BOOL hovered) {
      ShortcutRecorderControl* owner = weakSelf;
      if (owner.hoveringShortcut != hovered) { owner.hoveringShortcut = hovered; owner.needsDisplay = YES; }
    };
  }
  [self.hoverTracker update];
}
- (void)viewDidMoveToWindow { [super viewDidMoveToWindow]; [self updateTrackingAreas]; }
- (void)viewDidMoveToSuperview { [super viewDidMoveToSuperview]; [self updateTrackingAreas]; }
- (void)mouseEntered:(NSEvent*)event { [self.hoverTracker refresh]; }
- (void)mouseExited:(NSEvent*)event { [self.hoverTracker refresh]; }

- (NSRect)resetButtonRect {
  if (self.filledKeycap || !self.enabled || !self.canResetShortcut || !self.hoveringShortcut || self.recordingShortcut) return NSZeroRect;
  const CGFloat size = 13.0;
  return NSMakeRect(self.bounds.size.width - size - 9.0, floor((self.bounds.size.height - size) / 2.0), size, size);
}

- (BOOL)becomeFirstResponder {
  if (!self.enabled) return NO;
  self.recordingShortcut = YES;
  self.needsDisplay = YES;
  return YES;
}

- (BOOL)resignFirstResponder {
  self.recordingShortcut = NO;
  self.needsDisplay = YES;
  return YES;
}

- (void)beginRecording {
  if (!self.enabled) return;
  [self.window makeFirstResponder:self];
  self.recordingShortcut = YES;
  self.needsDisplay = YES;
}

- (void)mouseDown:(NSEvent*)event {
  NSPoint point = [self convertPoint:event.locationInWindow fromView:nil];
  if (NSPointInRect(point, [self resetButtonRect])) {
    EmitActionPayload(@{
      @"type" : @"reset-keybinding",
      @"commandId" : self.commandId ?: @"",
    });
    return;
  }
  [self beginRecording];
}

- (void)performClick:(id)sender {
  [self beginRecording];
  (void)sender;
}

- (BOOL)accessibilityPerformPress {
  if (!self.enabled) return NO;
  [self beginRecording];
  return YES;
}

- (BOOL)showShortcutOptions {
  if (!self.enabled || !self.optionsAction) return NO;
  return [NSApp sendAction:self.optionsAction to:self.optionsTarget from:self];
}
- (void)rightMouseDown:(NSEvent*)event { [self showShortcutOptions]; }
- (NSArray<NSAccessibilityCustomAction*>*)accessibilityCustomActions {
  if (!self.enabled || !self.optionsAction) return @[];
  return @[[[NSAccessibilityCustomAction alloc] initWithName:@"Shortcut options" target:self selector:@selector(showShortcutOptions)]];
}
- (void)flagsChanged:(NSEvent*)event {
  (void)event;
}

- (BOOL)performKeyEquivalent:(NSEvent*)event {
  if (!self.recordingShortcut) return [super performKeyEquivalent:event];
  [self keyDown:event];
  return YES;
}

- (void)drawRect:(NSRect)dirtyRect {
  (void)dirtyRect;
  if (self.filledKeycap) {
    BOOL unassigned = !self.title.length || [self.title isEqual:@"Unassigned"];
    NSBezierPath* capsule = [NSBezierPath bezierPathWithRoundedRect:self.bounds xRadius:5 yRadius:5];
    [[NSColor.labelColor colorWithAlphaComponent:self.recordingShortcut ? 0.15 : self.hoveringShortcut ? 0.13 : unassigned ? 0.055 : 0.10] setFill];
    [capsule fill];
    if (self.recordingShortcut) {
      [NSColor.keyboardFocusIndicatorColor setStroke]; capsule.lineWidth = 2; [capsule stroke];
    }
    NSString* text = self.recordingShortcut ? @"Press a shortcut" : unassigned ? @"Record Shortcut" : self.title;
    NSMutableParagraphStyle* style = [[NSMutableParagraphStyle alloc] init]; style.alignment = NSTextAlignmentCenter;
    style.lineBreakMode = NSLineBreakByTruncatingTail;
    NSDictionary* attributes = @{NSFontAttributeName:[NSFont systemFontOfSize:13],NSForegroundColorAttributeName:self.enabled ? (unassigned ? NSColor.secondaryLabelColor : NSColor.labelColor) : NSColor.tertiaryLabelColor,NSParagraphStyleAttributeName:style};
    CGFloat height = [text sizeWithAttributes:attributes].height;
    [text drawInRect:NSMakeRect(8,floor((self.bounds.size.height-height)/2),self.bounds.size.width-16,height) withAttributes:attributes];
    return;
  }
  if (self.compactKeycaps && !self.recordingShortcut) {
    NSString* display = self.title ?: @"";
    if (display.length == 0 || [display isEqual:@"Unassigned"]) {
      [@"Add Hotkey" drawAtPoint:NSMakePoint(0,7) withAttributes:@{NSFontAttributeName:[NSFont systemFontOfSize:13],NSForegroundColorAttributeName:NSColor.secondaryLabelColor}];
    } else {
      __block CGFloat x = 0;
      [display enumerateSubstringsInRange:NSMakeRange(0,display.length) options:NSStringEnumerationByComposedCharacterSequences usingBlock:^(NSString* key, NSRange range, NSRange enclosing, BOOL* stop) {
        if ([key isEqual:@" "]) return;
        NSDictionary* attributes = @{NSFontAttributeName:[NSFont systemFontOfSize:10 weight:NSFontWeightMedium],NSForegroundColorAttributeName:self.enabled ? NSColor.labelColor : NSColor.tertiaryLabelColor};
        NSSize size = [key sizeWithAttributes:attributes]; CGFloat width = MAX(14,ceil(size.width)+4);
        [[NSColor.labelColor colorWithAlphaComponent:0.09] setFill];
        [[NSBezierPath bezierPathWithRoundedRect:NSMakeRect(x,6,width,15) xRadius:4 yRadius:4] fill];
        [key drawAtPoint:NSMakePoint(x+(width-size.width)/2,6+(15-size.height)/2) withAttributes:attributes]; x += width+3;
      }];
    }
    NSRect reset = [self resetButtonRect];
    if (!NSIsEmptyRect(reset)) [[NSImage imageWithSystemSymbolName:@"xmark.circle.fill" accessibilityDescription:nil] drawInRect:reset];
    return;
  }
  NSRect bounds = NSInsetRect(self.bounds, 0.5, 0.5);
  CGFloat radius = 5.0;
  NSBezierPath* path = [NSBezierPath bezierPathWithRoundedRect:bounds xRadius:radius yRadius:radius];

  NSColor* fill = self.enabled
                    ? [[NSColor textBackgroundColor] colorWithAlphaComponent:0.78]
                    : [[NSColor controlBackgroundColor] colorWithAlphaComponent:0.48];
  [fill setFill];
  [path fill];

  if (self.recordingShortcut) {
    [NSGraphicsContext saveGraphicsState];
    NSSetFocusRingStyle(NSFocusRingOnly);
    [path fill];
    [NSGraphicsContext restoreGraphicsState];
  }

  NSColor* stroke = self.recordingShortcut
                      ? [[NSColor keyboardFocusIndicatorColor] colorWithAlphaComponent:0.72]
                      : [[NSColor separatorColor] colorWithAlphaComponent:0.14];
  [stroke setStroke];
  path.lineWidth = self.recordingShortcut ? 1.0 : 1.0;
  [path stroke];

  NSString* text = self.recordingShortcut ? @"Type shortcut" : (self.title.length > 0 ? self.title : @"Unassigned");
  NSMutableParagraphStyle* style = [[NSMutableParagraphStyle alloc] init];
  style.alignment = NSTextAlignmentCenter;
  NSDictionary* attributes = @{
    NSFontAttributeName : self.font ?: [NSFont systemFontOfSize:14 weight:NSFontWeightSemibold],
    NSForegroundColorAttributeName : self.enabled
      ? (self.recordingShortcut || ![text isEqualToString:@"Unassigned"] ? NSColor.labelColor : NSColor.secondaryLabelColor)
      : NSColor.tertiaryLabelColor,
    NSParagraphStyleAttributeName : style,
  };
  NSSize textSize = [text sizeWithAttributes:attributes];
  NSRect textRect = NSMakeRect(8.0, floor((self.bounds.size.height - textSize.height) / 2.0), self.bounds.size.width - 16.0, textSize.height);
  [text drawInRect:textRect withAttributes:attributes];

  NSRect resetRect = [self resetButtonRect];
  if (!NSIsEmptyRect(resetRect)) {
    NSBezierPath* resetPath = [NSBezierPath bezierPathWithOvalInRect:resetRect];
    [[[NSColor secondaryLabelColor] colorWithAlphaComponent:0.72] setFill];
    [resetPath fill];

    CGFloat centerX = NSMidX(resetRect);
    CGFloat centerY = NSMidY(resetRect);
    CGFloat arm = 3.1;
    NSBezierPath* xPath = [NSBezierPath bezierPath];
    xPath.lineWidth = 1.35;
    [xPath setLineCapStyle:NSLineCapStyleRound];
    [xPath moveToPoint:NSMakePoint(centerX - arm, centerY - arm)];
    [xPath lineToPoint:NSMakePoint(centerX + arm, centerY + arm)];
    [xPath moveToPoint:NSMakePoint(centerX - arm, centerY + arm)];
    [xPath lineToPoint:NSMakePoint(centerX + arm, centerY - arm)];
    [NSColor.whiteColor setStroke];
    [xPath stroke];
  }
}

- (void)finishRecording {
  self.recordingShortcut = NO;
  [self.window makeFirstResponder:nil];
  self.needsDisplay = YES;
}

- (void)keyDown:(NSEvent*)event {
  if (!self.enabled || !self.recordingShortcut || self.commandId.length == 0) return;
  if (event.keyCode == 53) {
    [self finishRecording];
    return;
  }
  if (event.keyCode == 51 || event.keyCode == 117) {
    EmitActionPayload(@{
      @"type" : @"set-keybinding",
      @"commandId" : self.commandId,
      @"accelerator" : [NSNull null],
    });
    [self finishRecording];
    return;
  }
  NSString* key = ShortcutKeyForEvent(event);
  if (key.length == 0) {
    NSBeep();
    return;
  }
  if (!ShortcutEventHasModifier(event) && !ShortcutKeyCanStandAlone(key)) {
    NSBeep();
    return;
  }
  NSString* accelerator = ShortcutAcceleratorForEvent(event);
  if (accelerator.length == 0) return;
  EmitActionPayload(@{
    @"type" : @"set-keybinding",
    @"commandId" : self.commandId,
    @"accelerator" : accelerator,
  });
  [self finishRecording];
}

@end
