@interface UnderlinedHoverButton : NSButton
@property(nonatomic, strong) NSTrackingArea* hoverTrackingArea;
@property(nonatomic, copy) NSString* displayTitle;
@property(nonatomic, strong) NSColor* displayColor;
@property(nonatomic, assign) BOOL hoveringLink;
@end

@implementation UnderlinedHoverButton

- (instancetype)initWithFrame:(NSRect)frameRect {
  self = [super initWithFrame:frameRect];
  if (!self) return nil;
  self.bordered = NO;
  self.refusesFirstResponder = YES;
  [self setButtonType:NSButtonTypeMomentaryChange];
  self.alignment = NSTextAlignmentLeft;
  self.displayTitle = @"";
  self.displayColor = [NSColor secondaryLabelColor];
  self.font = [NSFont systemFontOfSize:12 weight:NSFontWeightMedium];
  return self;
}

- (BOOL)acceptsFirstMouse:(NSEvent*)event {
  (void)event;
  return YES;
}

- (void)updateTrackingAreas {
  [super updateTrackingAreas];
  if (self.hoverTrackingArea) {
    [self removeTrackingArea:self.hoverTrackingArea];
  }
  self.hoverTrackingArea = [[NSTrackingArea alloc]
    initWithRect:self.bounds
         options:(NSTrackingMouseEnteredAndExited | NSTrackingActiveInActiveApp | NSTrackingInVisibleRect)
           owner:self
        userInfo:nil];
  [self addTrackingArea:self.hoverTrackingArea];
}

- (void)resetCursorRects {
  [super resetCursorRects];
  [self addCursorRect:self.bounds cursor:[NSCursor pointingHandCursor]];
}

- (void)setDisplayTitle:(NSString*)displayTitle {
  _displayTitle = [displayTitle copy] ?: @"";
  [self refreshAttributedTitle];
}

- (void)setDisplayColor:(NSColor*)displayColor {
  _displayColor = displayColor ?: [NSColor secondaryLabelColor];
  [self refreshAttributedTitle];
}

- (void)setFont:(NSFont*)font {
  [super setFont:font];
  [self refreshAttributedTitle];
}

- (void)setHoveringLink:(BOOL)hoveringLink {
  _hoveringLink = hoveringLink;
  [self refreshAttributedTitle];
}

- (void)refreshAttributedTitle {
  if (!self.displayTitle) return;
  NSMutableDictionary* attributes = [@{
    NSFontAttributeName : self.font ?: [NSFont systemFontOfSize:12 weight:NSFontWeightMedium],
    NSForegroundColorAttributeName : self.displayColor ?: [NSColor secondaryLabelColor],
  } mutableCopy];
  if (self.hoveringLink) {
    attributes[NSUnderlineStyleAttributeName] = @(NSUnderlineStyleSingle);
  }
  self.attributedTitle = [[NSAttributedString alloc] initWithString:self.displayTitle attributes:attributes];
}

- (void)mouseEntered:(NSEvent*)event {
  if (!ViewOwnsCurrentHitForEvent(self, event)) return;
  self.hoveringLink = YES;
}

- (void)mouseExited:(NSEvent*)event {
  (void)event;
  self.hoveringLink = NO;
}

@end

@implementation HoverableRowView

- (void)updateTrackingAreas {
  [super updateTrackingAreas];
  if (self.hoverTrackingArea) {
    [self removeTrackingArea:self.hoverTrackingArea];
  }
  self.hoverTrackingArea = [[NSTrackingArea alloc]
    initWithRect:self.bounds
         options:(NSTrackingMouseEnteredAndExited | NSTrackingActiveInActiveApp)
           owner:self
        userInfo:nil];
  [self addTrackingArea:self.hoverTrackingArea];
}

- (void)mouseEntered:(NSEvent*)event {
  if (!ViewOwnsCurrentHitForEvent(self, event)) return;
  self.layer.backgroundColor = [[NSColor labelColor] colorWithAlphaComponent:0.06].CGColor;
}

- (void)mouseExited:(NSEvent*)event {
  self.layer.backgroundColor = NSColor.clearColor.CGColor;
}

@end

@implementation HoverableFillView

- (void)updateTrackingAreas {
  [super updateTrackingAreas];
  if (self.hoverTrackingArea) {
    [self removeTrackingArea:self.hoverTrackingArea];
  }
  self.hoverTrackingArea = [[NSTrackingArea alloc]
    initWithRect:self.bounds
         options:(NSTrackingMouseEnteredAndExited | NSTrackingActiveInActiveApp)
           owner:self
        userInfo:nil];
  [self addTrackingArea:self.hoverTrackingArea];
}

- (void)setRestingColor:(NSColor*)restingColor {
  _restingColor = restingColor;
  self.layer.backgroundColor = restingColor.CGColor;
}

- (void)mouseEntered:(NSEvent*)event {
  if (!ViewOwnsCurrentHitForEvent(self, event)) {
    if (self.restingColor) {
      self.layer.backgroundColor = self.restingColor.CGColor;
    }
    return;
  }
  if (self.hoverColor) {
    self.layer.backgroundColor = self.hoverColor.CGColor;
  }
  (void)event;
}

- (void)mouseExited:(NSEvent*)event {
  if (self.restingColor) {
    self.layer.backgroundColor = self.restingColor.CGColor;
  }
  (void)event;
}

@end

static void ClearCustomHoverStateInView(NSView* view) {
  if (!view) return;
  if ([view isKindOfClass:[HoverPillButton class]]) {
    ((HoverPillButton*)view).hovering = NO;
  } else if ([view isKindOfClass:[SafariArchiveDropZoneView class]]) {
    view.layer.backgroundColor = NSColor.whiteColor.CGColor;
  } else if ([view isKindOfClass:[HoverableRowView class]]) {
    view.layer.backgroundColor = NSColor.clearColor.CGColor;
  } else if ([view isKindOfClass:[HoverableFillView class]]) {
    HoverableFillView* fillView = (HoverableFillView*)view;
    if (fillView.restingColor) {
      fillView.layer.backgroundColor = fillView.restingColor.CGColor;
    }
  }

  for (NSView* subview in view.subviews) {
    ClearCustomHoverStateInView(subview);
  }
}

#pragma mark - Chat Agent Row View

@interface ChatAgentRowView : FlippedView
@property(nonatomic, strong) NSView* separator;
@property(nonatomic, strong) NSView* iconPlate;
@property(nonatomic, strong) NSImageView* iconView;
@property(nonatomic, strong) NSTextField* labelField;
@property(nonatomic, strong) NSButton* actionButton;
@end

@implementation ChatAgentRowView

- (instancetype)initWithFrame:(NSRect)frameRect {
  self = [super initWithFrame:frameRect];
  if (!self) return nil;

  self.separator = [[NSView alloc] initWithFrame:NSZeroRect];
  self.separator.wantsLayer = YES;
  self.separator.layer.backgroundColor = SettingsSeparatorColorForView(self, 0.16).CGColor;
  [self addSubview:self.separator];

  self.iconPlate = [[NSView alloc] initWithFrame:NSZeroRect];
  self.iconPlate.wantsLayer = YES;
  self.iconPlate.layer.backgroundColor = NSColor.whiteColor.CGColor;
  self.iconPlate.layer.cornerRadius = 7.0;
  [self addSubview:self.iconPlate];

  self.iconView = [[NSImageView alloc] initWithFrame:NSZeroRect];
  self.iconView.imageScaling = NSImageScaleProportionallyUpOrDown;
  [self.iconPlate addSubview:self.iconView];

  self.labelField = [NSTextField labelWithString:@""];
  self.labelField.font = [NSFont systemFontOfSize:14 weight:NSFontWeightMedium];
  self.labelField.textColor = [NSColor labelColor];
  [self addSubview:self.labelField];

  self.actionButton = [NSButton buttonWithTitle:@"" target:nil action:nil];
  self.actionButton.bezelStyle = NSBezelStyleRounded;
  [self addSubview:self.actionButton];

  return self;
}

@end

#pragma mark - Chat Provider Table Views

@interface ChatProviderTableView : NSTableView
@end

@implementation ChatProviderTableView
- (BOOL)acceptsFirstMouse:(NSEvent*)event {
  (void)event;
  return YES;
}
@end

@interface ChatProviderTableCellView : NSTableCellView
@property(nonatomic, strong) NSView* iconPlate;
@property(nonatomic, strong) NSImageView* iconView;
@property(nonatomic, strong) PassthroughLabel* nameLabel;
@property(nonatomic, strong) PassthroughLabel* subtitleLabel;
@property(nonatomic, strong) NSView* statusDot;
@property(nonatomic, strong) NSView* separator;
@property(nonatomic, copy) NSString* logoId;
@property(nonatomic, assign) BOOL drawsSeparator;
- (void)configureWithAgent:(NSDictionary*)agent
                  selected:(BOOL)selected
                 isDefault:(BOOL)isDefault
            drawsSeparator:(BOOL)drawsSeparator
               statusColor:(NSColor*)statusColor
               statusLabel:(NSString*)statusLabel
           connectionLabel:(NSString*)connectionLabel;
@end

@implementation ChatProviderTableCellView

- (instancetype)initWithFrame:(NSRect)frameRect {
  self = [super initWithFrame:frameRect];
  if (!self) return nil;

  self.identifier = @"ChatProviderCell";
  self.wantsLayer = YES;
  self.layer.backgroundColor = NSColor.clearColor.CGColor;
  self.layer.masksToBounds = YES;

  self.iconPlate = [[NSView alloc] initWithFrame:NSZeroRect];
  self.iconPlate.wantsLayer = YES;
  self.iconPlate.layer.cornerRadius = 7.0;
  self.iconPlate.layer.masksToBounds = YES;
  [self addSubview:self.iconPlate];

  self.iconView = [[NSImageView alloc] initWithFrame:NSZeroRect];
  self.iconView.imageScaling = NSImageScaleProportionallyUpOrDown;
  [self.iconPlate addSubview:self.iconView];

  self.nameLabel = [[PassthroughLabel alloc] initWithFrame:NSZeroRect];
  self.nameLabel.editable = NO;
  self.nameLabel.selectable = NO;
  self.nameLabel.bordered = NO;
  self.nameLabel.bezeled = NO;
  self.nameLabel.drawsBackground = NO;
  self.nameLabel.font = [NSFont systemFontOfSize:13 weight:NSFontWeightSemibold];
  self.nameLabel.lineBreakMode = NSLineBreakByTruncatingTail;
  [self addSubview:self.nameLabel];

  self.subtitleLabel = [[PassthroughLabel alloc] initWithFrame:NSZeroRect];
  self.subtitleLabel.editable = NO;
  self.subtitleLabel.selectable = NO;
  self.subtitleLabel.bordered = NO;
  self.subtitleLabel.bezeled = NO;
  self.subtitleLabel.drawsBackground = NO;
  self.subtitleLabel.stringValue = @"Not connected";
  self.subtitleLabel.font = [NSFont systemFontOfSize:11];
  self.subtitleLabel.lineBreakMode = NSLineBreakByTruncatingTail;
  [self addSubview:self.subtitleLabel];

  self.statusDot = [[NSView alloc] initWithFrame:NSZeroRect];
  self.statusDot.wantsLayer = YES;
  [self addSubview:self.statusDot];

  self.separator = [[NSView alloc] initWithFrame:NSZeroRect];
  self.separator.wantsLayer = YES;
  self.separator.layer.backgroundColor = SettingsSeparatorColorForView(self, 0.16).CGColor;
  [self addSubview:self.separator];

  return self;
}

- (BOOL)isFlipped {
  return YES;
}

- (void)layout {
  [super layout];

  CGFloat innerWidth = self.bounds.size.width;
  self.iconPlate.frame = NSMakeRect(12, 10, 28, 28);
  self.iconView.frame = AgentLogoFrame(self.logoId ?: @"codex");

  CGFloat nameWidth = MAX(0.0, innerWidth - 90.0);
  self.nameLabel.frame = NSMakeRect(52, 8, nameWidth, 18);
  self.subtitleLabel.frame = NSMakeRect(52, 26, nameWidth, 15);

  const CGFloat dotSize = 8.0;
  self.statusDot.frame = NSMakeRect(innerWidth - 24, 20, dotSize, dotSize);
  self.statusDot.layer.cornerRadius = dotSize / 2.0;
  self.separator.frame = NSMakeRect(12, MAX(0.0, self.bounds.size.height - 1.0), MAX(0.0, innerWidth - 24), 1.0);
}

- (void)configureWithAgent:(NSDictionary*)agent
                  selected:(BOOL)selected
                 isDefault:(BOOL)isDefault
            drawsSeparator:(BOOL)drawsSeparator
               statusColor:(NSColor*)statusColor
               statusLabel:(NSString*)statusLabel
           connectionLabel:(NSString*)connectionLabel {
  (void)isDefault;
  NSString* label = NativeString(DictionaryValue(agent, @"label"), @"Provider");
  NSString* logoId = NativeString(DictionaryValue(agent, @"logo"), @"codex");
  NSColor* primaryText = selected ? [NSColor whiteColor] : [NSColor labelColor];
  NSColor* secondaryText = selected
                              ? [[NSColor whiteColor] colorWithAlphaComponent:0.72]
                              : (SettingsViewUsesDarkAppearance(self)
                                   ? [[NSColor whiteColor] colorWithAlphaComponent:0.62]
                                   : [NSColor labelColor]);

  self.logoId = logoId;
  self.drawsSeparator = drawsSeparator;
  self.layer.backgroundColor = (selected ? HexColor(0x0076F9) : NSColor.clearColor).CGColor;

  self.iconPlate.layer.backgroundColor = AgentLogoPlateColor(logoId).CGColor;
  self.iconView.image = AgentLogoImage(logoId);
  self.nameLabel.stringValue = label;
  self.nameLabel.textColor = primaryText;
  self.subtitleLabel.stringValue = connectionLabel ?: @"";
  self.subtitleLabel.hidden = NO;
  self.subtitleLabel.textColor = secondaryText;
  self.statusDot.layer.backgroundColor = (statusColor ?: [NSColor systemGrayColor]).CGColor;
  self.statusDot.toolTip = statusLabel ?: @"";
  self.separator.layer.backgroundColor = SettingsSeparatorColorForView(self, 0.16).CGColor;
  self.separator.hidden = !drawsSeparator;
  [self setNeedsLayout:YES];
}

@end
