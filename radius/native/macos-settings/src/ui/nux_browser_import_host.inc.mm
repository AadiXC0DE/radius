@interface NuxBrowserImportBackdropView : FlippedView
@property(nonatomic, strong) NSTrackingArea* hoverTrackingArea;
@property(nonatomic, assign) NSPoint hoverPoint;
@property(nonatomic, assign) BOOL pointerInside;
@end

static const CGFloat NuxBackdropGridCell = 32.0;
static const CGFloat NuxBackdropGlowRadius = 128.0;

static uint32_t NuxBackdropCellHash(NSInteger column, NSInteger row, uint32_t salt) {
  uint32_t x = (uint32_t)column * 0x9E3779B1u;
  uint32_t y = (uint32_t)row * 0x85EBCA77u;
  uint32_t value = x ^ y ^ salt;
  value ^= value >> 16;
  value *= 0x7FEB352Du;
  value ^= value >> 15;
  value *= 0x846CA68Bu;
  value ^= value >> 16;
  return value;
}

static CGFloat NuxBackdropCellIntensity(NSPoint pointer, NSPoint center, BOOL pointerInside) {
  if (!pointerInside || NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion) return 0.0;
  CGFloat dx = pointer.x - center.x;
  CGFloat dy = pointer.y - center.y;
  return MAX(0.0, 1.0 - hypot(dx, dy) / NuxBackdropGlowRadius);
}

static NSColor* NuxBackdropPaintingColor(uint32_t variant, CGFloat alpha) {
  switch (variant % 4u) {
    case 0u:
      return [NSColor colorWithSRGBRed:0.30 green:0.45 blue:0.55 alpha:alpha];
    case 1u:
      return [NSColor colorWithSRGBRed:0.66 green:0.38 blue:0.25 alpha:alpha];
    case 2u:
      return [NSColor colorWithSRGBRed:0.48 green:0.50 blue:0.31 alpha:alpha];
    default:
      return [NSColor colorWithSRGBRed:0.56 green:0.43 blue:0.54 alpha:alpha];
  }
}

@implementation NuxBrowserImportBackdropView

- (instancetype)initWithFrame:(NSRect)frame {
  self = [super initWithFrame:frame];
  if (self) {
    self.wantsLayer = YES;
    self.layer.backgroundColor = HexColor(0x1A1A1A).CGColor;
    self.hoverPoint = NSMakePoint(-10000.0, -10000.0);
  }
  return self;
}

- (BOOL)isOpaque {
  return YES;
}

- (void)updateTrackingAreas {
  [super updateTrackingAreas];
  if (self.hoverTrackingArea) {
    [self removeTrackingArea:self.hoverTrackingArea];
  }
  self.hoverTrackingArea = [[NSTrackingArea alloc]
      initWithRect:self.bounds
           options:(NSTrackingMouseEnteredAndExited |
                    NSTrackingMouseMoved |
                    NSTrackingActiveAlways |
                    NSTrackingInVisibleRect)
             owner:self
          userInfo:nil];
  [self addTrackingArea:self.hoverTrackingArea];
}

- (void)setFrameSize:(NSSize)newSize {
  [super setFrameSize:newSize];
  self.needsDisplay = YES;
}

- (void)updateHoverPointForEvent:(NSEvent*)event {
  self.pointerInside = YES;
  self.hoverPoint = [self convertPoint:event.locationInWindow fromView:nil];
  self.needsDisplay = YES;
}

- (void)mouseEntered:(NSEvent*)event {
  [self updateHoverPointForEvent:event];
}

- (void)mouseMoved:(NSEvent*)event {
  [self updateHoverPointForEvent:event];
}

- (void)mouseExited:(NSEvent*)event {
  (void)event;
  self.pointerInside = NO;
  self.hoverPoint = NSMakePoint(-10000.0, -10000.0);
  self.needsDisplay = YES;
}

- (void)drawDitherInCell:(NSRect)cellRect intensity:(CGFloat)intensity seed:(uint32_t)seed {
  CGFloat dotSize = 3.0;
  CGFloat gap = 5.0;
  CGFloat alpha = 0.09 + intensity * 0.32;
  [[NSColor colorWithCalibratedWhite:1.0 alpha:alpha] setFill];
  for (NSInteger y = 0; y < 6; y++) {
    for (NSInteger x = 0; x < 6; x++) {
      if (((x + y + (NSInteger)(seed & 1u)) % 2) != 0) continue;
      NSRect dot = NSMakeRect(NSMinX(cellRect) + 2.0 + x * gap,
                              NSMinY(cellRect) + 2.0 + y * gap,
                              dotSize,
                              dotSize);
      NSRectFillUsingOperation(dot, NSCompositingOperationSourceOver);
    }
  }
}

- (void)drawRect:(NSRect)dirtyRect {
  (void)dirtyRect;
  NSRect bounds = self.bounds;
  [HexColor(0x1A1A1A) setFill];
  NSRectFill(bounds);

  NSInteger columns = (NSInteger)ceil(NSWidth(bounds) / NuxBackdropGridCell) + 1;
  NSInteger rows = (NSInteger)ceil(NSHeight(bounds) / NuxBackdropGridCell) + 1;
  NSPoint pointer = self.hoverPoint;

  for (NSInteger row = 0; row < rows; row++) {
    for (NSInteger column = 0; column < columns; column++) {
      uint32_t seed = NuxBackdropCellHash(column, row, 0x51F15EEDu);
      // Keep the field airy like the landing-page cluster rather than drawing
      // graph paper across every cell.
      if ((seed % 100u) >= 42u) continue;

      NSRect cellRect = NSMakeRect(column * NuxBackdropGridCell + 0.5,
                                   row * NuxBackdropGridCell + 0.5,
                                   NuxBackdropGridCell,
                                   NuxBackdropGridCell);
      NSPoint center = NSMakePoint(NSMidX(cellRect), NSMidY(cellRect));
      CGFloat intensity = NuxBackdropCellIntensity(pointer, center, self.pointerInside);
      uint32_t kind = NuxBackdropCellHash(column, row, 0xA17E57u) % 12u;

      if (kind <= 1u) {
        CGFloat alpha = 0.24 + intensity * 0.42;
        [NuxBackdropPaintingColor(seed, alpha) setFill];
        NSRectFillUsingOperation(NSInsetRect(cellRect, 1.0, 1.0), NSCompositingOperationSourceOver);
      } else if (kind == 2u) {
        [self drawDitherInCell:cellRect intensity:intensity seed:seed];
      } else if (intensity > 0.0) {
        [[NSColor colorWithCalibratedWhite:1.0 alpha:intensity * 0.05] setFill];
        NSRectFillUsingOperation(NSInsetRect(cellRect, 1.0, 1.0), NSCompositingOperationSourceOver);
      }

      CGFloat lineAlpha = 0.08 + intensity * 0.22;
      [[NSColor colorWithCalibratedWhite:1.0 alpha:lineAlpha] setStroke];
      NSBezierPath* border = [NSBezierPath bezierPathWithRect:cellRect];
      border.lineWidth = 1.0;
      [border stroke];
    }
  }

}

@end
