// Native rendering of Cua's MIT-licensed cua.default artwork. Motion samples
// come from the unchanged Cua motion library; see cursor/vendor/cua-motion.

namespace {

NSColor* CursorAccent(NSString* value) {
  if (![value isKindOfClass:NSString.class]) return nil;
  NSString* hex = [value stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
  if (![hex hasPrefix:@"#"] || hex.length != 7) return nil;
  unsigned int rgb = 0;
  NSScanner* scanner = [NSScanner scannerWithString:[hex substringFromIndex:1]];
  if (![scanner scanHexInt:&rgb] || !scanner.isAtEnd) return nil;
  return [NSColor colorWithSRGBRed:((rgb >> 16) & 255) / 255.0
                             green:((rgb >> 8) & 255) / 255.0
                              blue:(rgb & 255) / 255.0
                             alpha:1];
}

NSBezierPath* CuaCursorPath() {
  // Exact upstream CURSOR_D, hotspot (55,30), drawn at 22/76 art units.
  NSBezierPath* p = [NSBezierPath bezierPath];
  [p moveToPoint:NSMakePoint(55, 30)];
  [p curveToPoint:NSMakePoint(43, 41) controlPoint1:NSMakePoint(48, 28) controlPoint2:NSMakePoint(42, 33)];
  [p curveToPoint:NSMakePoint(64, 98) controlPoint1:NSMakePoint(43, 41) controlPoint2:NSMakePoint(64, 98)];
  [p curveToPoint:NSMakePoint(77, 99) controlPoint1:NSMakePoint(67, 106) controlPoint2:NSMakePoint(73, 106)];
  [p curveToPoint:NSMakePoint(86, 79) controlPoint1:NSMakePoint(77, 99) controlPoint2:NSMakePoint(86, 79)];
  [p curveToPoint:NSMakePoint(95, 70) controlPoint1:NSMakePoint(88, 75) controlPoint2:NSMakePoint(91, 72)];
  [p curveToPoint:NSMakePoint(108, 63) controlPoint1:NSMakePoint(95, 70) controlPoint2:NSMakePoint(108, 63)];
  [p curveToPoint:NSMakePoint(107, 50) controlPoint1:NSMakePoint(115, 59) controlPoint2:NSMakePoint(114, 53)];
  [p curveToPoint:NSMakePoint(55, 30) controlPoint1:NSMakePoint(107, 50) controlPoint2:NSMakePoint(55, 30)];
  [p closePath];
  return p;
}

} // namespace

@interface BSBrowserHarnessCursorView : NSView
@property(nonatomic, strong) NSColor* accent;
@property(nonatomic, strong) NSColor* textColor;
@property(nonatomic, strong) NSFont* labelFont;
@property(nonatomic, copy) NSString* label;
@property(nonatomic, copy) NSArray<NSDictionary*>* points;
@property(nonatomic, strong) NSTimer* timer;
@property(nonatomic) CFTimeInterval startedAt;
@property(nonatomic, strong) NSNumber* motionId;
@property(nonatomic, copy) NSString* promptId;
@property(nonatomic) BOOL arrivalSent;
@property(nonatomic) BOOL pressed;
@property(nonatomic) BOOL reducedMotion;
@property(nonatomic) CGFloat labelWidthFrom;
@property(nonatomic) CGFloat labelWidthTo;
@property(nonatomic) CFTimeInterval labelChangedAt;
@property(nonatomic) double interactionDurationMs;
- (void)updatePayload:(NSDictionary*)payload;
- (void)stop;
- (void)start;
@end

@implementation BSBrowserHarnessCursorView
- (BOOL)isFlipped {
  return YES;
}
- (BOOL)isOpaque {
  return NO;
}
- (BOOL)acceptsFirstResponder {
  return NO;
}
- (BOOL)isAccessibilityElement {
  return NO;
}
- (NSView*)hitTest:(NSPoint)point {
  return nil;
}
// The Electron fork preserves protected siblings above contentview guests.
- (BOOL)electronShouldRemainAboveContentViewGuests {
  return YES;
}

- (NSDictionary*)sampleAt:(double)t {
  NSDictionary* previous = self.points.firstObject;
  for (NSDictionary* next in self.points) {
    double end = [next[@"t"] doubleValue], start = [previous[@"t"] doubleValue];
    if (end >= t && end > start) {
      double k = MAX(0, MIN(1, (t - start) / (end - start)));
      return @{@"x" : @([previous[@"x"] doubleValue] + ([next[@"x"] doubleValue] - [previous[@"x"] doubleValue]) * k),
        @"y" : @([previous[@"y"] doubleValue] + ([next[@"y"] doubleValue] - [previous[@"y"] doubleValue]) * k),
        @"heading" : @([previous[@"heading"] doubleValue] + std::remainder([next[@"heading"] doubleValue] - [previous[@"heading"] doubleValue], 2 * M_PI) * k)};
    }
    previous = next;
  }
  return previous;
}

- (CGFloat)labelWidthAt:(CFTimeInterval)now {
  double t = self.reducedMotion || self.interactionDurationMs <= 0 ? 1
                                                                   : MIN(1, MAX(0, (now - self.labelChangedAt) * 1000 / self.interactionDurationMs));
  double eased = t * t * (3 - 2 * t);
  return self.labelWidthFrom + (self.labelWidthTo - self.labelWidthFrom) * eased;
}

- (void)updatePayload:(NSDictionary*)payload {
  self.accent = CursorAccent(payload[@"accentColor"]);
  self.textColor = CursorAccent(payload[@"textColor"]) ?: NSColor.labelColor;
  // Chat uses system-ui at regular weight. Preserve the compact 11 pt label.
  self.labelFont = [NSFont systemFontOfSize:11 weight:NSFontWeightRegular];
  NSString* label = [payload[@"label"] isKindOfClass:NSString.class] ? payload[@"label"] : @"";
  double now = CACurrentMediaTime();
  CGFloat previousWidth = [self labelWidthAt:now];
  self.label = [label substringToIndex:MIN(label.length, 160)];
  CGFloat nextWidth = MIN(320, ceil([self.label sizeWithAttributes:@{NSFontAttributeName : self.labelFont}].width) + 16);
  if (nextWidth != self.labelWidthTo) {
    self.labelWidthFrom = self.labelWidthTo > 0 ? previousWidth : nextWidth;
    self.labelWidthTo = nextWidth;
    self.labelChangedAt = now;
  }
  // The bridge supplies Radius's shared short-interaction timing token.
  self.interactionDurationMs = MAX(0, MIN(500, NumberFromPayload(payload, @"interactionDurationMs", 0)));
  self.pressed = [payload[@"pressed"] boolValue];
  BOOL reducedMotion = NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion;
  NSNumber* motionId = [payload[@"motionId"] isKindOfClass:NSNumber.class] ? payload[@"motionId"] : nil;
  if (motionId && [motionId isEqual:self.motionId] && self.reducedMotion == reducedMotion) {
    // Preserve native playback through tool labels, clicks and theme refreshes.
    [self setNeedsDisplay:YES];
    [self start];
    return;
  }
  [self stop];
  self.motionId = motionId;
  self.arrivalSent = NO;
  self.reducedMotion = reducedMotion;
  NSMutableArray* points = [NSMutableArray array];
  NSArray* raw = [payload[@"points"] isKindOfClass:NSArray.class] ? payload[@"points"] : @[];
  double lastTime = -1;
  for (id entry in raw) {
    if (![entry isKindOfClass:NSDictionary.class] || points.count >= 512) break;
    double x = NumberFromPayload(entry, @"x", NAN), y = NumberFromPayload(entry, @"y", NAN);
    double t = NumberFromPayload(entry, @"t", NAN), heading = NumberFromPayload(entry, @"heading", 0);
    // Cua travel can take 1150 ms plus its arrival settle. This is a payload
    // safety bound, independent of the old renderer ACK's 800 ms timeout.
    if (!std::isfinite(x) || !std::isfinite(y) || !std::isfinite(t) || !std::isfinite(heading) || t < lastTime || t < 0 || t > 2000) continue;
    [points addObject:@{@"x" : @(x), @"y" : @(y), @"t" : @(t), @"heading" : @(heading)}];
    lastTime = t;
  }
  if (!points.count) [points addObject:@{@"x" : payload[@"screenX"] ?: @0, @"y" : payload[@"screenY"] ?: @0, @"t" : @0}];
  if (self.reducedMotion) {
    NSDictionary* last = points.lastObject;
    points = [NSMutableArray arrayWithObject:@{@"x" : last[@"x"], @"y" : last[@"y"], @"t" : @0, @"heading" : @0}];
  }
  self.points = points;
  self.startedAt = CACurrentMediaTime();
  [self setNeedsDisplay:YES];
  [self start];
}

- (void)start {
  if (self.timer) return;
  __weak BSBrowserHarnessCursorView* weakSelf = self;
  self.timer = [NSTimer timerWithTimeInterval:1.0 / 120.0
                                      repeats:YES
                                        block:^(NSTimer* timer) {
                                          BSBrowserHarnessCursorView* view = weakSelf;
                                          if (!view || !view.window) {
                                            [timer invalidate];
                                            return;
                                          }
                                          // BrowserWindow's hide notification may follow the
                                          // native visibility change by hundreds of ms.
                                          if (!view.window.isVisible || view.window.isMiniaturized) {
                                            [view stop];
                                            view.arrivalSent = YES;
                                            NotifyCursorArrival(view.promptId, view.motionId, false);
                                            return;
                                          }
                                          [view setNeedsDisplay:YES];
                                        }];
  [NSRunLoop.mainRunLoop addTimer:self.timer forMode:NSRunLoopCommonModes];
}

- (void)stop {
  [self.timer invalidate];
  self.timer = nil;
}
- (void)viewDidMoveToWindow {
  [super viewDidMoveToWindow];
  if (!self.window) [self stop];
}

- (void)drawRect:(NSRect)dirtyRect {
  [super drawRect:dirtyRect];
  if (!self.accent || !self.points.count) return;
  double elapsed = (CACurrentMediaTime() - self.startedAt) * 1000;
  NSDictionary* q = [self sampleAt:elapsed];
  NSPoint point = NSMakePoint([q[@"x"] doubleValue], [q[@"y"] doubleValue]);
  // Short theme-colored Cua comet tail, clipped to this page's viewport.
  if (!self.reducedMotion && self.timer) {
    NSPoint previous = point;
    for (int i = 1; i <= 12; ++i) {
      NSDictionary* p = [self sampleAt:MAX(0, elapsed - i * 4)];
      NSPoint next = NSMakePoint([p[@"x"] doubleValue], [p[@"y"] doubleValue]);
      NSBezierPath* tail = [NSBezierPath bezierPath];
      [tail moveToPoint:previous];
      [tail lineToPoint:next];
      tail.lineCapStyle = NSLineCapStyleRound;
      tail.lineWidth = 2 + 5 * (1 - i / 12.0);
      [[self.accent colorWithAlphaComponent:0.32 * (1 - i / 12.0)] setStroke];
      [tail stroke];
      previous = next;
    }
  }
  [NSGraphicsContext saveGraphicsState];
  NSAffineTransform* transform = [NSAffineTransform transform];
  [transform translateXBy:point.x yBy:point.y];
  [transform rotateByRadians:[q[@"heading"] doubleValue]];
  [transform scaleBy:(22.0 / 76.0) * (self.pressed && !self.reducedMotion ? 0.88 : 1.0)];
  [transform translateXBy:-55 yBy:-30];
  [transform concat];
  NSBezierPath* cursor = CuaCursorPath();
  cursor.lineWidth = 7;
  cursor.lineJoinStyle = NSLineJoinStyleRound;
  NSShadow* shadow = [[NSShadow alloc] init];
  shadow.shadowColor = [self.accent colorWithAlphaComponent:0.65];
  shadow.shadowBlurRadius = self.reducedMotion ? 0 : 5;
  [shadow set];
  [NSColor.whiteColor setStroke];
  [cursor stroke];
  shadow.shadowBlurRadius = 0;
  [shadow set];
  [self.accent setFill];
  [cursor fill];
  [NSGraphicsContext restoreGraphicsState];

  // Acknowledge the native frame at the final Cua sample, not a JS estimate.
  // The thread-safe callback runs after this paint returns to the event loop.
  if (!self.arrivalSent && elapsed >= [self.points.lastObject[@"t"] doubleValue]) {
    self.arrivalSent = YES;
    NotifyCursorArrival(self.promptId, self.motionId);
  }

  if (self.arrivalSent && (self.reducedMotion ||
                            (CACurrentMediaTime() - self.labelChangedAt) * 1000 >= self.interactionDurationMs)) [self stop];

  if (!self.label.length) return;
  CGFloat width = NSWidth(self.bounds), height = NSHeight(self.bounds);
  if (width < 32 || height < 30) return;
  NSMutableParagraphStyle* paragraph = [[NSMutableParagraphStyle alloc] init];
  paragraph.lineBreakMode = NSLineBreakByTruncatingTail;
  NSDictionary* attributes = @{NSFontAttributeName : self.labelFont,
    NSForegroundColorAttributeName : self.textColor,
    NSParagraphStyleAttributeName : paragraph};
  CGFloat tagWidth = MIN(width - 8, [self labelWidthAt:CACurrentMediaTime()]);
  // Follow beneath the pointer and slide against the viewport boundary. Never
  // jump to the opposite side when a curve or tiny drag crosses the fit limit.
  CGFloat tagX = point.x + 14;
  tagX = MAX(4, MIN(width - tagWidth - 4, tagX));
  CGFloat tagY = point.y + 26;
  tagY = MAX(4, MIN(height - 26, tagY));
  NSRect tag = NSMakeRect(tagX, tagY, tagWidth, 22);
  [self.accent setFill];
  [[NSBezierPath bezierPathWithRoundedRect:tag xRadius:6 yRadius:6] fill];
  [self.label drawInRect:NSInsetRect(tag, 8, 3) withAttributes:attributes];
}
@end

@interface BSBrowserHarnessCursor : NSObject
@property(nonatomic, strong) NSMutableDictionary<NSString*, BSBrowserHarnessCursorView*>* views;
+ (instancetype)sharedInstance;
- (BOOL)movePromptId:(NSString*)promptId parentWindow:(NSWindow*)parentWindow payload:(NSDictionary*)payload;
- (BOOL)hidePromptId:(NSString*)promptId;
@end

@implementation BSBrowserHarnessCursor
+ (instancetype)sharedInstance {
  static BSBrowserHarnessCursor* instance;
  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{ instance = [[self alloc] init]; instance.views = [NSMutableDictionary dictionary]; });
  return instance;
}

- (BOOL)movePromptId:(NSString*)promptId parentWindow:(NSWindow*)parentWindow payload:(NSDictionary*)payload {
  if (!promptId.length || !parentWindow || !payload || !CursorAccent(payload[@"accentColor"])) return NO;
  NSView* root = parentWindow.contentView;
  if (!root || !parentWindow.isVisible || parentWindow.isMiniaturized) {
    [self hidePromptId:promptId];
    return NO;
  }
  NSDictionary* viewport = [payload[@"viewport"] isKindOfClass:NSDictionary.class] ? payload[@"viewport"] : nil;
  if (!viewport) return NO; // Native shell geometry is authoritative.
  double x = NumberFromPayload(viewport, @"x", NAN), y = NumberFromPayload(viewport, @"y", NAN);
  double w = NumberFromPayload(viewport, @"width", NAN), h = NumberFromPayload(viewport, @"height", NAN);
  if (!std::isfinite(x) || !std::isfinite(y) || !std::isfinite(w) || !std::isfinite(h) || w <= 0 || h <= 0) return NO;
  BSBrowserHarnessCursorView* view = self.views[promptId];
  if (!view) {
    view = [[BSBrowserHarnessCursorView alloc] initWithFrame:NSZeroRect];
    view.promptId = promptId;
    view.wantsLayer = YES;
    view.layer.masksToBounds = YES;
    // BrowserWindow guests occupy 1000; native shell controls occupy 2000.
    // Keep page activity above the guest and below browser chrome/dialogs.
    view.layer.zPosition = 1001;
    self.views[promptId] = view;
  }
  view.frame = NSMakeRect(x, root.isFlipped ? y : NSHeight(root.bounds) - y - h, w, h);
  if (view.superview != root) {
    [view removeFromSuperview];
    [root addSubview:view positioned:NSWindowAbove relativeTo:nil];
  }
  [view updatePayload:payload];
  return YES;
}

- (BOOL)hidePromptId:(NSString*)promptId {
  BSBrowserHarnessCursorView* view = self.views[promptId];
  if (!view) return NO;
  [view stop];
  [view removeFromSuperview];
  [self.views removeObjectForKey:promptId];
  return YES;
}
@end
