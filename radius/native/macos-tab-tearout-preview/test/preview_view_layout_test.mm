// Tests the actual compiled preview class without a window, panel or input.
#import <AppKit/AppKit.h>
#import <QuartzCore/QuartzCore.h>
#include <cassert>
#include <cmath>
#include <dlfcn.h>
#include <cstdio>

@protocol RadiusPreviewFixture
- (instancetype)initWithFrame:(NSRect)frame
                      payload:(NSDictionary*)payload
               windowSnapshot:(NSImage*)image
                  tabSnapshot:(NSImage*)tabImage;
- (void)animateLiftFromRect:(NSRect)rect;
- (NSRect)visibleCardFrame;
- (CGFloat)visibleWindowOpacity;
- (CGFloat)visibleTabOpacity;
- (BOOL)isMorphSettled;
- (void)animateMorphFromRect:(NSRect)rect lifted:(BOOL)lifted
               windowOpacity:(CGFloat)windowOpacity tabOpacity:(CGFloat)tabOpacity;
- (void)showDockedReplicaPhase;
- (void)updateContentSnapshot:(NSImage*)image;
- (void)setContentPanePreview:(BOOL)contentPane;
- (void)setWindowSnapshotOpacity:(CGFloat)windowOpacity tabSnapshotOpacity:(CGFloat)tabOpacity
                   cornerRadius:(CGFloat)radius duration:(CFTimeInterval)duration;
@end

@protocol RadiusPreviewHostFixture
@property(nonatomic, assign) NSEdgeInsets liftOverflow;
- (void)reserveLiftFromRect:(NSRect)source toRect:(NSRect)target;
- (NSRect)panelFrameForCard:(NSRect)card;
@end

int main(int argc, const char* argv[]) {
  assert(argc == 2);
  @autoreleasepool {
    void* module = dlopen(argv[1], RTLD_LAZY | RTLD_LOCAL);
    if (!module) { fprintf(stderr, "%s\n", dlerror()); return 1; }
    Class previewClass = NSClassFromString(@"BSTabTearOutPreviewView");
    assert(previewClass);
    // Foreground-only native snapshots retain live glass through return/re-lift.
    for (NSNumber* dark in @[@NO, @YES]) {
      NSView<RadiusPreviewFixture>* view = (id)[(id<RadiusPreviewFixture>)[previewClass alloc]
        initWithFrame:NSMakeRect(0, 0, 238, 34)
        payload:@{@"orientation": @"vertical", @"nativeTabGlass": @YES, @"nativeTabGlassCornerRadius": @12,
          @"appearance": dark.boolValue ? @"dark" : @"light"}
        windowSnapshot:nil tabSnapshot:[[NSImage alloc] initWithSize:NSMakeSize(238, 34)]];
      NSView* glass = [view valueForKey:@"tabGlassView"];
      assert(glass && glass.superview == view && glass.layer.opacity == 1);
      NSView* effect = [glass valueForKey:@"effect"];
      if (@available(macOS 26.0, *)) assert([effect isKindOfClass:NSGlassEffectView.class]);
      else assert([effect isKindOfClass:NSVisualEffectView.class]);
      assert(!effect.hidden);
      if (@available(macOS 26.0, *)) assert(((NSGlassEffectView*)effect).cornerRadius == 12);
      [view setFrameSize:NSMakeSize(210, 125)]; [view layout];
      [view animateLiftFromRect:NSMakeRect(0, 0, 238, 34)];
      assert(glass.layer.opacity == 0);
      [view setFrameSize:NSMakeSize(238, 34)]; [view layout];
      [view animateMorphFromRect:NSMakeRect(0, 0, 210, 125) lifted:NO windowOpacity:1 tabOpacity:0];
      CALayer* row = [view valueForKey:@"tabSnapshotLayer"];
      assert(glass.layer.opacity == 1 && row.opacity == 1);
      assert(NSEqualSizes(glass.frame.size, view.bounds.size));
      if (!NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion) {
        CABasicAnimation* materialMotion = (id)[glass.layer animationForKey:@"radius.preview.transform"];
        CABasicAnimation* rowMotion = (id)[row animationForKey:@"radius.preview.transform"];
        assert([materialMotion.fromValue isEqual:rowMotion.fromValue]);
        assert(materialMotion.duration == rowMotion.duration);
      }
      // An immediate native-sidebar return cancels the old transform and
      // opacity springs before another detach can sample their geometry.
      [view animateMorphFromRect:view.bounds lifted:NO windowOpacity:0 tabOpacity:1];
      assert([view isMorphSettled]);
      assert(row.opacity == 1 && glass.layer.opacity == 1);
      assert(CATransform3DIsIdentity(row.transform));
      for (NSNumber* reduce in @[@NO, @YES]) {
        NSMethodSignature* signature = [glass methodSignatureForSelector:
          NSSelectorFromString(@"applyReduceTransparency:increaseContrast:")];
        NSInvocation* invocation = [NSInvocation invocationWithMethodSignature:signature];
        invocation.target = glass; invocation.selector = NSSelectorFromString(@"applyReduceTransparency:increaseContrast:");
        BOOL transparency = reduce.boolValue, contrast = !transparency;
        [invocation setArgument:&transparency atIndex:2]; [invocation setArgument:&contrast atIndex:3];
        [invocation invoke];
        assert(effect.hidden && ![[glass valueForKey:@"solid"] isHidden]);
      }
    }
    // Reverse before the first compositor frame, then reverse again. Geometry
    // and opacity must start at the visible state, not the old model target.
    if (!NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion) {
      NSView<RadiusPreviewFixture>* view = (id)[(id<RadiusPreviewFixture>)[previewClass alloc]
        initWithFrame:NSMakeRect(0, 0, 210, 125)
        payload:@{@"bounds": @{@"width": @210, @"height": @125}, @"orientation": @"vertical"}
        windowSnapshot:nil tabSnapshot:[[NSImage alloc] initWithSize:NSMakeSize(300, 34)]];
      [view layout];
      NSRect start = NSMakeRect(-80, 40, 300, 34);
      [view animateLiftFromRect:start];
      NSRect visible = [view visibleCardFrame];
      assert(fabs(visible.origin.x-start.origin.x) < 1e-8);
      assert(fabs(visible.size.width-start.size.width) < 1e-8);
      assert([view visibleWindowOpacity] == 0 && [view visibleTabOpacity] == 1);
      assert(![view isMorphSettled]);
      [view setFrameSize:NSMakeSize(300, 34)]; [view layout];
      [view animateMorphFromRect:NSMakeRect(25, -40, 210, 125) lifted:NO windowOpacity:.6 tabOpacity:.4];
      CALayer* mini = [[view valueForKey:@"miniatureView"] layer];
      CALayer* row = [view valueForKey:@"tabSnapshotLayer"];
      for (CALayer* layer in @[mini, row]) {
        CABasicAnimation* animation = (id)[layer animationForKey:@"radius.preview.transform"];
        CATransform3D transform = [animation.fromValue CATransform3DValue];
        assert(fabs(transform.m11-210.0/300) < 1e-8);
        assert(fabs(transform.m22-125.0/34) < 1e-8);
      }
      assert(fabs([view visibleWindowOpacity]-.6) < 1e-8);
      assert(fabs([view visibleTabOpacity]-.4) < 1e-8);
      visible = [view visibleCardFrame];
      [view setFrameSize:NSMakeSize(210, 125)]; [view layout];
      [view animateMorphFromRect:visible lifted:YES windowOpacity:.6 tabOpacity:.4];
      assert(fabs([view visibleCardFrame].origin.x-25) < 1e-8);
      assert(fabs([view visibleCardFrame].origin.y+40) < 1e-8);
    }
    for (NSValue* source in @[
        [NSValue valueWithSize:NSMakeSize(1280, 800)],
        [NSValue valueWithSize:NSMakeSize(400, 1200)],
        [NSValue valueWithSize:NSZeroSize]]) {
      const NSSize size = source.sizeValue;
      NSImage* image = size.width > 0 ? [[NSImage alloc] initWithSize:size] : nil;
      id<RadiusPreviewFixture> instance = (id)[previewClass alloc];
      NSView* view = (NSView*)[instance initWithFrame:NSMakeRect(0, 0, 210, 125)
          payload:@{@"bounds": @{@"width": @210, @"height": @125}}
          windowSnapshot:image tabSnapshot:nil];
      NSView* miniature = [view valueForKey:@"miniatureView"];
      CALayer* viewport = [miniature valueForKey:@"imageViewport"];
      CALayer* content = [view valueForKey:@"windowImageLayer"];
      assert(viewport.masksToBounds && viewport.geometryFlipped);
      assert(content.superlayer == viewport);
      for (NSNumber* width in @[@34, @105, @210, @420, @210]) {
        [view setFrameSize:NSMakeSize(width.doubleValue, 125)];
        [view layout];
        assert(NSEqualPoints(content.frame.origin, NSZeroPoint));
        if (image) {
          assert(content.frame.size.width == viewport.bounds.size.width);
          const double expectedHeight = viewport.bounds.size.width * size.height / size.width;
          // CALayer's frame/bounds conversion and reordered double arithmetic
          // can differ in the last bit; this is not a visual tolerance.
          if (std::abs(content.frame.size.height - expectedHeight) >= 1e-9) {
            fprintf(stderr, "height %.17g != %.17g\n", content.frame.size.height, expectedHeight);
            return 1;
          }
        } else {
          assert(CGRectEqualToRect(content.frame, CGRectZero));
        }
        assert(view.window == nil);
      }
    }
    // Exercise the actual sidebar chrome and transition state, including the
    // shrinking-width case that used to complete a size-driven fade at once.
    for (NSNumber* dark in @[@NO, @YES]) {
      id<RadiusPreviewFixture> instance = (id)[previewClass alloc];
      NSImage* row = [[NSImage alloc] initWithSize:NSMakeSize(300, 34)];
      NSView* view = (id)[instance initWithFrame:NSMakeRect(0, 0, 300, 34)
          payload:@{@"bounds": @{@"width": @210, @"height": @125},
                    @"orientation": @"vertical", @"appearance": dark.boolValue ? @"dark" : @"light"}
          windowSnapshot:nil tabSnapshot:row];
      NSView* miniature = [view valueForKey:@"miniatureView"];
      NSVisualEffectView* material = [miniature valueForKey:@"materialView"];
      CALayer* viewport = [miniature valueForKey:@"imageViewport"];
      CALayer* tab = [view valueForKey:@"tabSnapshotLayer"];
      assert(material.material == NSVisualEffectMaterialHUDWindow);
      assert(material.state == NSVisualEffectStateActive);
      assert(material.blendingMode == NSVisualEffectBlendingModeBehindWindow);
      assert(material.layer.cornerRadius == 4);
      assert(material.layer.masksToBounds && !miniature.layer.masksToBounds);
      CALayer* shadow = [miniature valueForKey:@"shadowLayer"];
      assert(fabs(shadow.shadowOpacity - .38) < 1e-7);
      assert(shadow.shadowRadius == 14);
      assert(CGSizeEqualToSize(shadow.shadowOffset, CGSizeMake(0, 1.5)));
      assert(miniature.layer.opacity == 0 && tab.opacity == 1);
      [view setFrameSize:NSMakeSize(210, 125)];
      [view layout];
      assert(CGRectEqualToRect(viewport.frame, CGRectMake(45, 0, 161, 121)));
      CALayer* controls = [miniature valueForKey:@"controlsLayer"];
      assert(CGRectEqualToRect(controls.frame, CGRectMake(6, 116, 16, 4)));
      for (NSUInteger i = 0; i < controls.sublayers.count; ++i) {
        assert(CGRectEqualToRect(controls.sublayers[i].frame, CGRectMake(i*6, 0, 4, 4)));
        assert(controls.sublayers[i].cornerRadius == 2);
      }
      const NSInteger generation = [[view valueForKey:@"tabSnapshotSwapGeneration"] integerValue];
      [(id<RadiusPreviewFixture>)view animateLiftFromRect:NSMakeRect(-40, 22, 300, 34)];
      assert([[view valueForKey:@"tabSnapshotSwapGeneration"] integerValue] > generation);
      assert(miniature.layer.opacity == 1 && tab.opacity == 0);
      CASpringAnimation* spring = (id)[miniature.layer animationForKey:@"radius.preview.opacity"];
      if (!NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion) {
        assert([spring isKindOfClass:CASpringAnimation.class]);
        assert(fabs(spring.stiffness - pow(2*M_PI/.14, 2)) < 1e-8);
        assert(fabs(spring.damping - 2*.99*2*M_PI/.14) < 1e-8);
        assert(spring.duration == spring.settlingDuration);
        assert([spring.fromValue doubleValue] == 0 && [spring.toValue doubleValue] == 1);
        CASpringAnimation* transform = (id)[tab animationForKey:@"radius.preview.transform"];
        CATransform3D start = [transform.fromValue CATransform3DValue];
        assert(fabs(start.m11 - 300.0/210) < 1e-9);
        assert(fabs(start.m22 - 34.0/125) < 1e-9);
        assert(start.m41 == 5 && start.m42 == -23.5);
      }
      // Pointer/layout and a late page capture must not erase or restart lift.
      [view layout];
      NSRect frame = view.frame;
      [(id<RadiusPreviewFixture>)view updateContentSnapshot:[[NSImage alloc] initWithSize:NSMakeSize(800, 600)]];
      assert(NSEqualRects(frame, view.frame));
      assert(miniature.layer.opacity == 1 && tab.opacity == 0);
      CASpringAnimation* after = (id)[miniature.layer animationForKey:@"radius.preview.opacity"];
      assert(spring == nil || [spring.fromValue isEqual:after.fromValue]);
      [(id<RadiusPreviewFixture>)view setContentPanePreview:YES];
      assert(CGRectEqualToRect(viewport.frame, CGRectMake(0, 0, 206, 121)));
      CABasicAnimation* paneMorph = (id)[viewport animationForKey:@"radius.previewType.bounds"];
      if (!NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion) {
        assert(paneMorph.duration == .2);
        float curve[2];
        [paneMorph.timingFunction getControlPointAtIndex:1 values:curve];
        assert(fabs(curve[0]-.215) < 1e-7 && fabs(curve[1]-.61) < 1e-7);
      }
      [(id<RadiusPreviewFixture>)view setContentPanePreview:NO];
      assert(CGRectEqualToRect(viewport.frame, CGRectMake(45, 0, 161, 121)));
      [(id<RadiusPreviewFixture>)view showDockedReplicaPhase];
      [(id<RadiusPreviewFixture>)view setWindowSnapshotOpacity:0 tabSnapshotOpacity:1 cornerRadius:6 duration:0];
      assert(miniature.layer.opacity == 0 && tab.opacity == 1);
      assert([tab animationForKey:@"radius.preview.transform"] == nil);
      assert(CATransform3DIsIdentity(tab.transform));
      // Re-lift is independent of the cancelled transition's model state.
      [(id<RadiusPreviewFixture>)view animateLiftFromRect:NSMakeRect(0, 0, 210, 34)];
      assert(miniature.layer.opacity == 1 && tab.opacity == 0);
      assert(view.window == nil);
    }
    // Real host reserves padding without changing logical preview dimensions.
    Class hostClass = NSClassFromString(@"BSTearOutShadowHost");
    NSView* host = [[hostClass alloc] initWithFrame:NSMakeRect(0, 0, 274, 189)];
    NSView* child = [[NSView alloc] initWithFrame:NSZeroRect];
    [host addSubview:child];
    [host layout];
    assert(NSEqualRects(child.frame, NSMakeRect(32, 32, 210, 125)));
    assert(host.window == nil);
    // A locked sidebar row can start completely outside the detached card.
    // The native window must contain every frame of that translation/scale,
    // without altering the logical card bounds or its pointer tracking.
    id<RadiusPreviewHostFixture> liftHost = (id)host;
    const NSRect target = NSMakeRect(450, 350, 210, 125);
    for (NSValue* value in @[
        [NSValue valueWithRect:NSMakeRect(20, 390, 290, 34)],
        [NSValue valueWithRect:NSMakeRect(800, 570, 250, 34)],
        [NSValue valueWithRect:NSMakeRect(200, 140, 60, 40)],
        [NSValue valueWithRect:NSMakeRect(-1000, -700, 290, 34)]]) {
      const NSRect source = value.rectValue;
      [liftHost reserveLiftFromRect:source toRect:target];
      const NSRect panel = [liftHost panelFrameForCard:target];
      assert(NSContainsRect(panel, source) && NSContainsRect(panel, target));
      [host setFrameSize:panel.size];
      [host layout];
      assert(NSEqualSizes(child.frame.size, target.size));
      assert(NSMinX(panel) + NSMinX(child.frame) == NSMinX(target));
      assert(NSMaxY(panel) - NSMaxY(child.frame) == NSMinY(target));
      for (int i = 0; i <= 100; ++i) {
        const CGFloat p = i / 100.0;
        NSRect step = NSMakeRect(source.origin.x + (target.origin.x-source.origin.x)*p,
            source.origin.y + (target.origin.y-source.origin.y)*p,
            source.size.width + (target.size.width-source.size.width)*p,
            source.size.height + (target.size.height-source.size.height)*p);
        assert(NSContainsRect(panel, step));
      }
      const NSRect moved = [liftHost panelFrameForCard:NSOffsetRect(target, 53, -27)];
      assert(NSEqualRects(moved, NSOffsetRect(panel, 53, -27)));
      [host setFrameSize:moved.size];
      [host layout];
      assert(NSEqualSizes(child.frame.size, target.size));
      liftHost.liftOverflow = NSEdgeInsetsMake(0, 0, 0, 0);
      assert(NSEqualRects([liftHost panelFrameForCard:target], NSInsetRect(target, -32, -32)));
      [host setFrameSize:NSMakeSize(274, 189)];
      [host layout];
      assert(NSEqualRects(child.frame, NSMakeRect(32, 32, 210, 125)));
    }
    puts("Actual preview view: image resize, chrome, lift/return/re-lift and late capture passed; no windows created");
    // Objective-C classes remain registered; deliberately do not dlclose.
  }
}
