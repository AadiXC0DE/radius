#import "../src/tab_switcher_bridge.mm"

// The test links the production card implementation; it never invokes the
// Node entrypoints, orders a window onscreen, or takes the user's focus.
@interface TextBackingTestWindow : NSWindow
@property(nonatomic) CGFloat testScale;
@end
@implementation TextBackingTestWindow
- (CGFloat)backingScaleFactor { return self.testScale; }
@end

static void ExpectTextBacking(CALayer* layer, CGFloat scale, int* count) {
  if ([layer isKindOfClass:[CATextLayer class]]) {
    NSCAssert(layer.contentsScale == scale, @"Text must follow its window's display");
    NSCAssert(!layer.shouldRasterize, @"Text must not be flattened to a stale bitmap");
    (*count)++;
  }
  for (CALayer* child in layer.sublayers) ExpectTextBacking(child, scale, count);
}

int main() {
  @autoreleasepool {
    [NSApplication sharedApplication];
    TextBackingTestWindow* window = [[TextBackingTestWindow alloc]
        initWithContentRect:NSMakeRect(0, 0, 600, 400)
                  styleMask:NSWindowStyleMaskBorderless
                    backing:NSBackingStoreBuffered defer:NO];
    window.releasedWhenClosed = NO;
    window.testScale = 2;
    BSTabSwitcherCard* card = [[BSTabSwitcherCard alloc] initWithTab:@{
      @"id": @1, @"title": @"Page", @"groupName": @"Project",
      @"labelItems": @[@{@"title": @"Left"}, @{@"title": @"Right"}]
    }];
    [window.contentView addSubview:card];
    for (NSNumber* scale in @[@2, @1, @2]) {
      window.testScale = scale.doubleValue;
      [card viewDidChangeBackingProperties];
      int count = 0;
      ExpectTextBacking(card.layer, scale.doubleValue, &count);
      NSCAssert(count == 4, @"Check title, group and both split labels");
    }
    [card applyTab:@{@"id": @1, @"title": @"Changed", @"groupName": @"Project",
      @"labelItems": @[@{@"title": @"A"}, @{@"title": @"B"}, @{@"title": @"C"}]}];
    int count = 0;
    ExpectTextBacking(card.layer, 2, &count);
    NSCAssert(count == 5, @"Dynamically rebuilt labels use the current window scale");
    NSCAssert(!window.visible, @"Test must never show a window");
    [window close];
    puts("tab-switcher text backing: passed attach, 2x/1x/2x, and rebuilt split labels");
  }
  return 0;
}
