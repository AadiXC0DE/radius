// Render the production tutorial into memory; never show a window, start
// Electron, load a preview dylib, or access auth/import/profile services.
#define main NuxExistingSuiteMain
#import "nux-settings-components.mm"
#undef main

@interface GithubChipProbe : RadiusNuxExampleContent
@property(nonatomic, strong) NSMutableArray<NSValue*>* chips;
@end
@implementation GithubChipProbe
- (void)box:(NSRect)rect fill:(NSColor*)fill stroke:(NSColor*)stroke radius:(CGFloat)radius {
  if (NSMinX(rect) == 56 && NSHeight(rect) == 20 && radius == 10
      && (NSWidth(rect) == 102 || NSWidth(rect) == 34)) {
    [self.chips addObject:[NSValue valueWithRect:rect]];
  }
  [super box:rect fill:fill stroke:stroke radius:radius];
}
@end

static NSBitmapImageRep* RenderChips(GithubChipProbe* view, CGFloat scale) {
  NSSize size = view.bounds.size;
  NSBitmapImageRep* bitmap = [[NSBitmapImageRep alloc]
    initWithBitmapDataPlanes:NULL pixelsWide:NSInteger(size.width * scale)
    pixelsHigh:NSInteger(size.height * scale) bitsPerSample:8 samplesPerPixel:4
    hasAlpha:YES isPlanar:NO colorSpaceName:NSDeviceRGBColorSpace bytesPerRow:0 bitsPerPixel:0];
  NSGraphicsContext* bitmapContext = [NSGraphicsContext graphicsContextWithBitmapImageRep:bitmap];
  CGContextRef context = bitmapContext.CGContext;
  CGContextTranslateCTM(context, 0, size.height * scale);
  CGContextScaleCTM(context, scale, -scale);
  [NSGraphicsContext saveGraphicsState];
  [NSGraphicsContext setCurrentContext:[NSGraphicsContext graphicsContextWithCGContext:context flipped:YES]];
  [view.effectiveAppearance performAsCurrentDrawingAppearance:^{ [view drawRect:view.bounds]; }];
  [NSGraphicsContext restoreGraphicsState];
  return bitmap;
}

static void CheckChip(NSBitmapImageRep* bitmap, NSRect chip, CGFloat scale, NSString* scenario) {
  NSInteger minY = bitmap.pixelsHigh, maxY = -1, inkPixels = 0;
  NSBezierPath* interior = [NSBezierPath bezierPathWithRoundedRect:NSInsetRect(chip, 1.5, 1.5)
    xRadius:9 yRadius:9];
  // Ignore the rounded perimeter. All three chips have dark ink on a light
  // cyan/pink fill in either theme, so pixel bounds don't depend on font metrics.
  for (NSInteger y = ceil((NSMinY(chip) + 1) * scale); y < floor((NSMaxY(chip) - 1) * scale); y++) {
    for (NSInteger x = ceil((NSMinX(chip) + 3) * scale); x < floor((NSMaxX(chip) - 3) * scale); x++) {
      if (![interior containsPoint:NSMakePoint((x + 0.5) / scale, (y + 0.5) / scale)]) continue;
      NSColor* pixel = [[bitmap colorAtX:x y:y] colorUsingColorSpace:NSColorSpace.genericRGBColorSpace];
      if (pixel.redComponent < 0.4 && pixel.greenComponent < 0.4 && pixel.blueComponent < 0.4) {
        minY = MIN(minY, y); maxY = MAX(maxY, y); inkPixels++;
      }
    }
  }
  Check(inkPixels > 10, [scenario stringByAppendingString:@": label has visible ink"]);
  CGFloat inkCenter = (minY + maxY + 1) / (2.0 * scale);
  CGFloat offset = inkCenter - NSMidY(chip);
  printf("%s: ink-center offset=%+.2fpt, ink-pixels=%ld\n", scenario.UTF8String, offset, (long)inkPixels);
  Check(fabs(offset) <= 0.5, [scenario stringByAppendingString:@": visible label centered within half a point"]);
  Check(minY / scale > NSMinY(chip) + 1 && (maxY + 1) / scale < NSMaxY(chip) - 1,
    [scenario stringByAppendingString:@": label retains top and bottom padding"]);
}

static void CheckUnchangedOutsideChips(NSBitmapImageRep* bitmap, GithubChipProbe* view,
  CGFloat scale, NSString* baselinePath) {
  NSBitmapImageRep* baseline = [[NSBitmapImageRep alloc] initWithData:[NSData dataWithContentsOfFile:baselinePath]];
  Require(baseline && baseline.pixelsWide == bitmap.pixelsWide && baseline.pixelsHigh == bitmap.pixelsHigh,
    @"Comparison uses a baseline with identical dimensions");
  Require(baseline.samplesPerPixel == 4 && bitmap.samplesPerPixel == 4, @"Comparison uses RGBA pixels");
  NSUInteger differences = 0;
  for (NSInteger y = 0; y < bitmap.pixelsHigh; y++) {
    for (NSInteger x = 0; x < bitmap.pixelsWide; x++) {
      NSPoint point = NSMakePoint((x + 0.5) / scale, (y + 0.5) / scale);
      BOOL insideChip = NO;
      for (NSValue* chip in view.chips) insideChip |= NSPointInRect(point, chip.rectValue);
      if (insideChip) continue;
      NSUInteger before[4], after[4];
      [baseline getPixel:before atX:x y:y]; [bitmap getPixel:after atX:x y:y];
      if (memcmp(before, after, sizeof(before)) != 0) differences++;
    }
  }
  printf("%s: changed pixels outside chips=%lu\n", baselinePath.lastPathComponent.UTF8String, (unsigned long)differences);
  Check(differences == 0, @"Everything outside the three reported chips is pixel-identical to baseline");
}

int main(int argc, char** argv) { @autoreleasepool {
  [NSApplication sharedApplication];
  [NSApp setActivationPolicy:NSApplicationActivationPolicyProhibited];
  NSArray* labels = @[@"128-enhancement", @"127-enhancement", @"126-bug"];
  for (NSString* appearance in @[NSAppearanceNameAqua, NSAppearanceNameDarkAqua]) {
    for (NSNumber* width in @[@352, @480, @728]) {
      for (NSNumber* scaleValue in @[@1, @2]) { @autoreleasepool {
        CGFloat scale = scaleValue.doubleValue;
        GithubChipProbe* view = [[GithubChipProbe alloc] initWithFrame:NSMakeRect(0, 0, width.doubleValue, 720)];
        view.appearance = [NSAppearance appearanceNamed:appearance];
        view.chips = [NSMutableArray array];
        NSBitmapImageRep* bitmap = RenderChips(view, scale);
        Require(view.chips.count == 3, @"Each real tutorial render contains exactly the three reported chips");
        NSString* scenario = [NSString stringWithFormat:@"%@-%@-%@x",
          [appearance isEqualToString:NSAppearanceNameAqua] ? @"light" : @"dark", width, scaleValue];
        for (NSUInteger i = 0; i < 3; i++) {
          CheckChip(bitmap, view.chips[i].rectValue, scale,
            [scenario stringByAppendingFormat:@"-%@", labels[i]]);
        }
        if (argc > 2) {
          CheckUnchangedOutsideChips(bitmap, view, scale,
            [[NSString stringWithUTF8String:argv[2]] stringByAppendingPathComponent:
              [scenario stringByAppendingString:@".png"]]);
        }
        if (argc > 1) {
          NSString* path = [[NSString stringWithUTF8String:argv[1]]
            stringByAppendingPathComponent:[scenario stringByAppendingString:@".png"]];
          Check([[bitmap representationUsingType:NSBitmapImageFileTypePNG properties:@{}]
            writeToFile:path atomically:YES], @"Offscreen review bitmap saved");
        }
      }}
    }
  }
  Check(NSApp.windows.count == 0, @"Regression test creates no windows");
  printf("GitHub chip centering: %lu checks, %lu failures\n", (unsigned long)checks, (unsigned long)failures);
  return failures ? 1 : 0;
}}
