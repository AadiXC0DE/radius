// Exercise the actual addon in a disposable process, without windows or input.
#import <AppKit/AppKit.h>
#import <QuartzCore/QuartzCore.h>
#include <cassert>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <dlfcn.h>

@protocol RadiusSmallPreviewFixture
- (instancetype)initWithFrame:(NSRect)frame image:(NSImage*)image
                     sidebar:(BOOL)sidebar dark:(BOOL)dark;
- (void)setContentPane:(BOOL)contentPane animated:(BOOL)animated;
@end

@protocol RadiusSmallDropZoneFixture
- (instancetype)initWithFrame:(NSRect)frame label:(NSString*)label
                     fillLeft:(BOOL)fillLeft baseVisualSize:(NSSize)size;
@end

@protocol RadiusSmallTabPreviewFixture
- (instancetype)initWithFrame:(NSRect)frame payload:(NSDictionary*)payload
              windowSnapshot:(NSImage*)image tabSnapshot:(NSImage*)tabImage;
@end

@protocol RadiusSmallHostFixture
- (void)reserveLiftFromRect:(NSRect)source toRect:(NSRect)target;
- (NSRect)panelFrameForCard:(NSRect)card;
@end

int main(int argc, const char* argv[]) {
  assert(argc == 3);
  @autoreleasepool {
    void* module = dlopen(argv[1], RTLD_LAZY | RTLD_LOCAL);
    if (!module) { fprintf(stderr, "%s\n", dlerror()); return 1; }
    Class miniatureClass = NSClassFromString(@"BSDragWindowPreviewView");
    assert(miniatureClass);
    if (strcmp(argv[2], "tiny-shadow") == 0 || strcmp(argv[2], "empty-viewport") == 0) {
      const bool tiny = strcmp(argv[2], "tiny-shadow") == 0;
      const NSRect frame = tiny ? NSMakeRect(0, 0, 1, 1) : NSMakeRect(0, 0, 34, 34);
      fprintf(stderr, "layout %s: %.0fx%.0f sidebar preview\n", argv[2], frame.size.width, frame.size.height);
      NSView* view = (id)[(id<RadiusSmallPreviewFixture>)[miniatureClass alloc]
          initWithFrame:frame image:nil sidebar:YES dark:NO];
      [view layout];
      assert(view.window == nil);
    } else if (strcmp(argv[2], "host-transition") == 0) {
      Class previewClass = NSClassFromString(@"BSTabTearOutPreviewView");
      Class hostClass = NSClassFromString(@"BSTearOutShadowHost");
      assert(previewClass && hostClass);
      NSView* host = [[hostClass alloc] initWithFrame:NSMakeRect(0, 0, 364, 98)];
      NSView* preview = (id)[(id<RadiusSmallTabPreviewFixture>)[previewClass alloc]
          initWithFrame:NSMakeRect(0, 0, 300, 34)
          payload:@{@"orientation": @"vertical"} windowSnapshot:nil tabSnapshot:nil];
      [host addSubview:preview];
      [host layout];
      [preview layout];
      const NSRect source = NSMakeRect(20, 390, 300, 34);
      const NSRect target = NSMakeRect(450, 350, 210, 125);
      [(id<RadiusSmallHostFixture>)host reserveLiftFromRect:source toRect:target];
      // AppKit can lay out between changing the overflow and resizing the
      // NSPanel. The old host bounds must be safe with the new overflow too.
      [host layout];
      fprintf(stderr, "intermediate preview: %.0fx%.0f\n", preview.frame.size.width, preview.frame.size.height);
      [preview layout];
      [host setFrameSize:[(id<RadiusSmallHostFixture>)host panelFrameForCard:target].size];
      [host layout];
      [preview layout];
      assert(NSEqualSizes(preview.frame.size, target.size));
      assert(host.window == nil && preview.window == nil);
    } else if (strcmp(argv[2], "matrix") == 0) {
      Class previewClass = NSClassFromString(@"BSTabTearOutPreviewView");
      assert(previewClass);
      size_t layouts = 0;
      for (NSNumber* sidebar in @[@NO, @YES]) {
        for (NSNumber* dark in @[@NO, @YES]) {
          NSView* miniature = (id)[(id<RadiusSmallPreviewFixture>)[miniatureClass alloc]
              initWithFrame:NSZeroRect image:nil sidebar:sidebar.boolValue dark:dark.boolValue];
          NSView* preview = (id)[(id<RadiusSmallTabPreviewFixture>)[previewClass alloc]
              initWithFrame:NSZeroRect
              payload:@{@"orientation": sidebar.boolValue ? @"vertical" : @"horizontal",
                        @"appearance": dark.boolValue ? @"dark" : @"light"}
              windowSnapshot:nil tabSnapshot:[[NSImage alloc] initWithSize:NSMakeSize(300, 34)]];
          for (NSNumber* width in @[@0, @0.01, @1, @3.99, @4, @7.99, @8, @34, @45, @48.99, @49, @50, @60, @210, @300]) {
            for (NSNumber* height in @[@0, @0.01, @1, @3.99, @4, @8, @10, @14, @34, @125]) {
              const NSSize size = NSMakeSize(width.doubleValue, height.doubleValue);
              for (NSView* view in @[miniature, preview]) {
                [view setFrameSize:size];
                [view layout];
                assert(view.window == nil);
                ++layouts;
              }
              // Switching to a split-content preview must also tolerate empty
              // viewports, then recover the normal sidebar geometry.
              [(id<RadiusSmallPreviewFixture>)miniature setContentPane:YES animated:NO];
              [(id<RadiusSmallPreviewFixture>)miniature setContentPane:NO animated:NO];
            }
          }
          for (NSView* view in @[miniature, preview]) {
            [view setFrameSize:NSMakeSize(210, 125)]; [view layout];
          }
          CALayer* viewport = [miniature valueForKey:@"imageViewport"];
          assert(CGRectEqualToRect(viewport.frame, sidebar.boolValue
              ? CGRectMake(45, 0, 161, 121) : CGRectMake(0, 10, 206, 111)));
          CALayer* shadow = [miniature valueForKey:@"shadowLayer"];
          assert(CGRectEqualToRect(CGPathGetBoundingBox(shadow.shadowPath), CGRectMake(0, 0, 210, 125)));
        }
      }
      Class dropZoneClass = NSClassFromString(@"BSSplitDropZoneView");
      assert(dropZoneClass);
      NSView* dropZone = (id)[(id<RadiusSmallDropZoneFixture>)[dropZoneClass alloc]
          initWithFrame:NSMakeRect(0, 0, 300, 250) label:@"Owned test"
          fillLeft:YES baseVisualSize:NSMakeSize(172, 122)];
      for (NSNumber* size in @[@0, @1, @64, @127, @128, @129, @140, @150, @170, @300]) {
        [dropZone setFrameSize:NSMakeSize(size.doubleValue, size.doubleValue)];
        [dropZone layout];
        CALayer* card = [dropZone valueForKey:@"cardLayer"];
        assert(std::isfinite(card.bounds.size.width) && card.bounds.size.width >= 0);
        assert(std::isfinite(card.bounds.size.height) && card.bounds.size.height >= 0);
        assert(dropZone.window == nil);
        ++layouts;
      }
      printf("PASS: %zu actual preview/drop-zone layouts, empty initialization, content-pane switches and recovery\n", layouts);
    } else {
      assert(false && "unknown case");
    }
    printf("PASS: %s; no windows or input\n", argv[2]);
  }
}
