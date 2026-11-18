// Exercise the shipped native class without a drag, global input or visible window.
#import <AppKit/AppKit.h>
#import <QuartzCore/QuartzCore.h>
#import <objc/runtime.h>
#include <cassert>
#include <cmath>
#include <cstdio>
#include <dlfcn.h>
#include <initializer_list>

@protocol SplitDropFixture
- (instancetype)initWithFrame:(NSRect)frame label:(NSString*)label fillLeft:(BOOL)left baseVisualSize:(NSSize)size;
- (void)setDarkMode:(BOOL)dark;
- (void)setAccentColor:(NSColor*)accent;
- (void)setMagnetProgress:(CGFloat)progress active:(BOOL)active;
- (BOOL)isMagnetActive;
@end
@protocol GlassFixture
- (void)applyReduceTransparency:(BOOL)reduced increaseContrast:(BOOL)contrast;
@end
static void NoHaptic(id self, SEL command, BOOL entering) {}
static void CheckAlpha(NSArray* colors, double a, double b, double c) {
  assert(colors.count == 3);
  double expected[] = {a, b, c};
  for (NSUInteger i = 0; i < 3; i++) assert(fabs(CGColorGetAlpha((__bridge CGColorRef)colors[i]) - expected[i]) < 1e-6);
}

int main(int argc, const char* argv[]) {
  assert(argc >= 2);
  @autoreleasepool {
    if (argc > 2) {
      [NSApplication sharedApplication];
      [NSApp setActivationPolicy:NSApplicationActivationPolicyAccessory];
    }
    void* module = dlopen(argv[1], RTLD_LAZY | RTLD_LOCAL);
    if (!module) { fprintf(stderr, "%s\n", dlerror()); return 1; }
    Class cls = NSClassFromString(@"BSSplitDropZoneView");
    assert(cls);
    // Only suppress hardware haptics in this owned test subclass.
    Class owned = objc_allocateClassPair(cls, "RadiusOwnedSplitDropFixture", 0);
    class_addMethod(owned, @selector(performSnapHapticEntering:), (IMP)NoHaptic, "v@:B");
    objc_registerClassPair(owned);
    for (NSNumber* dark in @[@NO, @YES]) {
      for (NSNumber* left in @[@YES, @NO]) {
        NSView<SplitDropFixture>* view = (id)[(id<SplitDropFixture>)[owned alloc]
            initWithFrame:NSMakeRect(0, 0, 348, 488) label:left.boolValue ? @"Add left split" : @"Add right split"
            fillLeft:left.boolValue baseVisualSize:NSMakeSize(220, 360)];
        [view setDarkMode:dark.boolValue]; [view layout];
        NSView<GlassFixture>* glass = [view valueForKey:@"glassSurface"];
        assert(glass && [glass.identifier isEqualToString:@"radius.split-drop.glass"]);
        assert(!glass.clipsToBounds);
        assert([glass hitTest:NSMakePoint(20, 20)] == nil && [view hitTest:NSMakePoint(80, 80)] == nil);
        assert(!glass.acceptsFirstResponder && !glass.isAccessibilityElement);
        CAGradientLayer* fill = [glass valueForKey:@"fill"];
        CAGradientLayer* rim = [glass valueForKey:@"rim"];
        CALayer* tint = [glass valueForKey:@"tint"];
        NSView* material = [glass valueForKey:@"material"];
        CALayer* card = [view valueForKey:@"cardLayer"];
        CAShapeLayer* dash = [view valueForKey:@"dashLayer"];
        NSTextField* label = [view valueForKey:@"labelView"];
        NSImageView* icon = [view valueForKey:@"iconView"];
        assert(CGRectEqualToRect(card.frame, CGRectMake(64, 64, 220, 360)));
        assert(card.backgroundColor == nil || CGColorGetAlpha(card.backgroundColor) == 0);
        const NSRect labelFrame = label.frame, iconFrame = icon.frame;
        const CGPoint cardCenter = CGPointMake(CGRectGetMidX(card.frame), CGRectGetMidY(card.frame));
        const NSUInteger childCount = view.subviews.count, layerCount = glass.layer.sublayers.count;
        for (NSNumber* reduced in @[@NO, @YES]) for (NSNumber* contrast in @[@NO, @YES]) {
          [glass applyReduceTransparency:reduced.boolValue increaseContrast:contrast.boolValue];
          const bool solid = reduced.boolValue || contrast.boolValue;
          assert(material.hidden == solid);
          if (solid) CheckAlpha(fill.colors, 1, 1, 1);
          else if (dark.boolValue) CheckAlpha(fill.colors, .70, .50, .62);
          else CheckAlpha(fill.colors, .80, .59, .69);
          if (contrast.boolValue) CheckAlpha(rim.colors, .65, .65, .65);
          assert(NSEqualRects(label.frame, labelFrame) && NSEqualRects(icon.frame, iconFrame));
        }
        [glass applyReduceTransparency:NO increaseContrast:NO];
        for (NSNumber* active in @[@YES, @NO, @YES, @NO]) {
          [view setAccentColor:[NSColor colorWithSRGBRed:.2 green:.45 blue:.9 alpha:1]];
          [view setMagnetProgress:.9 active:active.boolValue];
          assert([view isMagnetActive] == active.boolValue);
          assert(fabs(CGRectGetMidX(card.frame) - cardCenter.x) < 1e-6);
          assert(fabs(CGRectGetMidY(card.frame) - cardCenter.y) < 1e-6);
          assert(fabs(tint.opacity - (active.boolValue ? dark.boolValue ? .20 : .13 : dark.boolValue ? .06 : .04)) < 1e-6);
          CAAnimation* fade = [tint animationForKey:@"radius.split-drop.accent"];
          if (fade) assert(fabs(fade.duration - .08) < 1e-6);
          assert(NSEqualRects(label.frame, labelFrame) && NSEqualRects(icon.frame, iconFrame));
          assert(view.subviews.count == childCount && glass.layer.sublayers.count == layerCount);
          [view setMagnetProgress:.8 active:active.boolValue];
          assert((fade == nil) == ([tint animationForKey:@"radius.split-drop.accent"] == nil));
        }
        auto luminance = [](NSColor* value) {
          NSColor* c=[value colorUsingColorSpace:NSColorSpace.sRGBColorSpace];
          auto linear=[](double v) { return v<=.04045 ? v/12.92 : pow((v+.055)/1.055,2.4); };
          return .2126*linear(c.redComponent)+.7152*linear(c.greenComponent)+.0722*linear(c.blueComponent);
        };
        for (double r : {0.,.25,.5,.75,1.}) for (double g : {0.,.25,.5,.75,1.}) for (double b : {0.,.25,.5,.75,1.}) {
          NSColor* accent=[NSColor colorWithSRGBRed:r green:g blue:b alpha:1];
          [view setAccentColor:accent];
          for (NSNumber* active in @[@NO,@YES]) {
            [view setMagnetProgress:.9 active:active.boolValue];
            double amount=active.boolValue ? (dark.boolValue?.20:.13) : (dark.boolValue?.06:.04);
            double base=dark.boolValue?.30:.95;
            double bg=luminance([NSColor colorWithSRGBRed:base*(1-amount)+r*amount green:base*(1-amount)+g*amount blue:base*(1-amount)+b*amount alpha:1]);
            double fg=luminance(label.textColor);
            assert((MAX(bg,fg)+.05)/(MIN(bg,fg)+.05)>=4.5-1e-6);
            assert([icon.contentTintColor isEqual:label.textColor]);
          }
        }
        [view setAccentColor:[NSColor colorWithSRGBRed:.2 green:.45 blue:.9 alpha:1]];
        for (NSNumber* size in @[@0, @1, @127, @128, @129, @180, @348]) {
          [view setFrameSize:NSMakeSize(size.doubleValue, size.doubleValue)]; [view layout];
          assert(std::isfinite(card.bounds.size.width) && card.bounds.size.width >= 0);
          assert(CGRectEqualToRect(fill.frame, glass.bounds));
          assert(CGRectEqualToRect(material.frame, glass.bounds));
          assert(CGRectEqualToRect(dash.frame, glass.bounds));
        }
        [view setMagnetProgress:0 active:NO];
        [view setFrameSize:NSMakeSize(348, 488)]; [view layout];
        assert(view.subviews.count == 3); // material/paint, one icon, one readable label; no repeated shimmer
        if (argc > 2) {
          NSRect frame = view.bounds;
          NSScreen* leasedScreen = nil;
          if (const char* id = getenv("CODEX_VIRTUAL_DISPLAY_ID")) {
            for (NSScreen* screen in NSScreen.screens) {
              if ([screen.deviceDescription[@"NSScreenNumber"] unsignedIntValue] == strtoul(id, nil, 10)) leasedScreen = screen;
            }
            assert(leasedScreen);
            frame.origin = NSMakePoint(NSMinX(leasedScreen.frame)+100, NSMinY(leasedScreen.frame)+100);
            assert(NSContainsRect(leasedScreen.frame, frame));
          }
          NSWindow* window = [[NSWindow alloc] initWithContentRect:frame styleMask:NSWindowStyleMaskBorderless backing:NSBackingStoreBuffered defer:NO];
          window.releasedWhenClosed = NO;
          window.opaque = NO; window.backgroundColor = NSColor.clearColor; window.hasShadow = NO;
          window.contentView = view;
          [view layoutSubtreeIfNeeded];
          NSBitmapImageRep* bitmap = [[NSBitmapImageRep alloc] initWithBitmapDataPlanes:nil pixelsWide:696 pixelsHigh:976
              bitsPerSample:8 samplesPerPixel:4 hasAlpha:YES isPlanar:NO colorSpaceName:NSDeviceRGBColorSpace bytesPerRow:0 bitsPerPixel:0];
          bitmap.size = view.bounds.size;
          [view cacheDisplayInRect:view.bounds toBitmapImageRep:bitmap];
          NSString* name = [NSString stringWithFormat:@"%s/%@-%@.png", argv[2], dark.boolValue ? @"dark" : @"light", left.boolValue ? @"left" : @"right"];
          assert([[bitmap representationUsingType:NSBitmapImageFileTypePNG properties:@{}] writeToFile:name atomically:YES]);
          assert(!window.visible);
          if (leasedScreen) {
            // The source window is owned, positioned and checked before first paint.
            assert(NSContainsRect(leasedScreen.frame, window.frame));
            NSWindow* background = [[NSWindow alloc] initWithContentRect:frame styleMask:NSWindowStyleMaskBorderless backing:NSBackingStoreBuffered defer:NO];
            background.releasedWhenClosed = NO;
            background.backgroundColor = dark.boolValue ? [NSColor colorWithSRGBRed:.1 green:.15 blue:.24 alpha:1] : [NSColor colorWithSRGBRed:.68 green:.78 blue:.95 alpha:1];
            [background orderFrontRegardless]; [window orderFrontRegardless];
            for (NSNumber* active in @[@NO, @YES]) {
              [view setMagnetProgress:active.boolValue ? 1 : 0 active:active.boolValue];
              [[NSRunLoop currentRunLoop] runUntilDate:[NSDate dateWithTimeIntervalSinceNow:.2]];
              NSString* screenshot = [NSString stringWithFormat:@"%s/live-%@-%@-%@.png", argv[2], dark.boolValue ? @"dark" : @"light", left.boolValue ? @"left" : @"right", active.boolValue ? @"active" : @"neutral"];
              NSTask* capture = [[NSTask alloc] init];
              capture.executableURL = [NSURL fileURLWithPath:@"/usr/sbin/screencapture"];
              capture.arguments = @[@"-x", @"-o", @"-l", [NSString stringWithFormat:@"%ld", window.windowNumber], screenshot];
              assert([capture launchAndReturnError:nil]); [capture waitUntilExit]; assert(capture.terminationStatus == 0);
              assert(!window.keyWindow && NSContainsRect(leasedScreen.frame, window.frame));
            }
            [window orderOut:nil]; [background orderOut:nil]; [background close];
          }
          [view removeFromSuperview]; [window close];
        }
        assert(view.window == nil);
      }
    }
    puts("PASS: left/right glass, light/dark, accessibility, 80ms accent retargeting, pointer transparency, and tiny-size recovery");
  }
}
