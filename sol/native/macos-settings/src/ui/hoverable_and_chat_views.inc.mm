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
  self.separator.layer.backgroundColor = HexColor(0xD7D2D2).CGColor;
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
  self.labelField.textColor = HexColor(0x2D2828);
  [self addSubview:self.labelField];

  self.actionButton = [NSButton buttonWithTitle:@"" target:nil action:nil];
  self.actionButton.bezelStyle = NSBezelStyleRounded;
  [self addSubview:self.actionButton];

  return self;
}

@end
