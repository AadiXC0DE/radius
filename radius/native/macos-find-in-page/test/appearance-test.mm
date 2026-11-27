#import "../src/find_in_page_bridge.mm"

@interface FindTestPanel : BSFindInPagePanel
@property(nonatomic) CGFloat testScale;
@end
@implementation FindTestPanel
- (CGFloat)backingScaleFactor {
  return self.testScale;
}
@end

int main() {
  @autoreleasepool {
    [NSApplication sharedApplication];
    for (NSAppearanceName name in @[ NSAppearanceNameAqua, NSAppearanceNameDarkAqua ]) {
      FindTestPanel* panel = [[FindTestPanel alloc] initWithContentRect:NSMakeRect(0, 0, 300, 32)
                                                              styleMask:NSWindowStyleMaskBorderless
                                                                backing:NSBackingStoreBuffered
                                                                  defer:NO];
      panel.releasedWhenClosed = NO;
      panel.testScale = 2;
      panel.appearance = [NSAppearance appearanceNamed:name];
      BSFindInPageView* view = [[BSFindInPageView alloc] initWithFrame:NSMakeRect(0, 0, 300, 32)];
      view.appearance = panel.appearance;
      panel.contentView = view;
      [view applyAppearanceColors];
      NSCAssert(!panel.hasShadow, @"No heavy OS shadow");
      NSCAssert(view.layer.cornerRadius == 8, @"Single rounded surface");
      NSCAssert(!view.searchField.bordered && !view.searchField.bezeled && !view.searchField.drawsBackground,
        @"No nested input border/background");
      NSCAssert(view.searchField.editable && view.searchField.selectable, @"Real editable input");
      NSColor* fill = [[NSColor colorWithCGColor:view.layer.backgroundColor] colorUsingColorSpace:NSColorSpace.sRGBColorSpace];
      BOOL dark = [name isEqualToString:NSAppearanceNameDarkAqua];
      NSCAssert(fabs(fill.redComponent - (dark ? 31.0 : 247.0) / 255.0) < 0.001, @"Tint parity");
      NSCAssert(fill.alphaComponent == 1, @"Opaque surface");
      [view.appearance performAsCurrentDrawingAppearance:^{
        NSColor* text = [view.searchField.textColor colorUsingColorSpace:NSColorSpace.sRGBColorSpace];
        NSCAssert(dark ? text.redComponent > 0.7 : text.redComponent < 0.3, @"Semantic text follows panel appearance");
      }];
      NSArray<NSButton*>* buttons = @[ view.previousButton, view.nextButton, view.closeButton ];
      NSMutableArray<NSValue*>* frames = [NSMutableArray array];
      for (NSButton* button in buttons) {
        [frames addObject:[NSValue valueWithRect:button.frame]];
        NSCAssert(NSEqualSizes(button.frame.size, NSMakeSize(24, 24)), @"Hit dimensions unchanged");
      }
      [view updateValue:@"copper" matchCount:4 active:1];
      NSCAssert(view.previousButton.enabled && view.nextButton.enabled, @"Navigation enabled");
      [view updateValue:@"absent" matchCount:0 active:0];
      NSCAssert(!view.previousButton.enabled && !view.nextButton.enabled && view.closeButton.enabled, @"Zero-result state");
      for (NSUInteger i = 0; i < buttons.count; i++) NSCAssert(NSEqualRects(buttons[i].frame, frames[i].rectValue), @"Stable controls");
      for (NSNumber* scale in @[ @1, @2 ]) {
        panel.testScale = scale.doubleValue;
        [view viewDidChangeBackingProperties];
        CGFloat expected = NSWorkspace.sharedWorkspace.accessibilityDisplayShouldIncreaseContrast ? 1.0 : 1.0 / scale.doubleValue;
        NSCAssert(view.layer.borderWidth == expected, @"One-pixel edge follows backing scale");
      }
      // Exercise preference-dependent drawing without changing the user's OS setting.
      [view applyAppearanceColorsWithIncreasedContrast:YES];
      NSCAssert(view.layer.borderWidth == 1 && fabs(CGColorGetAlpha(view.layer.borderColor) - 0.55) < 0.001, @"Increased Contrast edge");
    }
    puts("Legacy Find native appearance/control/scale assertions passed; no windows shown");
  }
}
