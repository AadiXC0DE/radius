// Standalone native checks: no window, display, import, browser profile or provider.
#import "../src/macos_settings_bridge.mm"
#include <stdio.h>

static NSUInteger checks, failures;
static void Check(BOOL condition, const char* message) {
  checks++; if(!condition) { failures++; fprintf(stderr,"FAIL: %s\n",message); }
}
static NSArray<NSView*>* Descendants(NSView* root) {
  NSMutableArray* result=[NSMutableArray array];
  for(NSView* child in root.subviews) { [result addObject:child]; [result addObjectsFromArray:Descendants(child)]; }
  return result;
}

@interface NuxTransferMotionProbe : RadiusNuxImportTransferView
@property(nonatomic) BOOL reduceMotion;
@property(nonatomic) BOOL presented;
@end
@implementation NuxTransferMotionProbe
- (BOOL)usesReducedMotion { return self.reduceMotion; }
- (BOOL)hasFlowPresentation { return self.presented; }
@end

@interface NuxTransferDialogProbe : BrowserImportDialogHelper
@property(nonatomic) NSUInteger completions;
@property(nonatomic) NSUInteger navigationRefreshes;
@end
@implementation NuxTransferDialogProbe
- (void)refreshEmbeddedNuxNavigation { self.navigationRefreshes++; }
- (void)finishWithResponse:(NSModalResponse)response panel:(NSWindow*)panel closePanel:(BOOL)closePanel importPasswords:(BOOL)passwords {
  self.completions++;
}
@end

int main(void) { @autoreleasepool {
  [NSApplication sharedApplication]; [NSApp setActivationPolicy:NSApplicationActivationPolicyProhibited];
  Check(NSApp.windows.count==0,"No native window is created");
  NSImage* brand=RadiusSettingsNuxAppIcon();
  Check(brand!=nil,"Actual bundled Radius icon resolves from the Radius working directory");
  Check([brand.TIFFRepresentation isEqual:SettingsAssetImage(@"app-icons/cobalt.png").TIFFRepresentation],"NUX uses the new Cobalt Enamel icon, not the obsolete bundled glass export");
  Method original=class_getInstanceMethod(ImportFlowAnimationView.class,@selector(flowDotAnimationForIndex:destination:scaleX:scaleY:));
  Method reused=class_getInstanceMethod(RadiusNuxImportTransferView.class,@selector(flowDotAnimationForIndex:destination:scaleX:scaleY:));
  Check(method_getImplementation(original)==method_getImplementation(reused),"NUX inherits the exact existing animation factory");

  for(NSString* appearance in @[NSAppearanceNameAqua,NSAppearanceNameDarkAqua]) {
    for(NSNumber* width in @[@320,@600]) {
      NuxTransferMotionProbe* view=[[NuxTransferMotionProbe alloc] initWithFrame:NSMakeRect(0,0,width.doubleValue,220)];
      view.appearance=[NSAppearance appearanceNamed:appearance];
      view.browserIcon=brand;
      [view layout];
      Check(view.sourceImageView.image==brand,"Source artwork is passed through unchanged");
      Check(view.destinationImageView.image!=nil,"Destination uses the existing Radius app artwork");
      Check([view.destinationImageView.image.TIFFRepresentation isEqual:brand.TIFFRepresentation],"Destination uses the updated production icon, not the older theme icon");
      Check([view.sourceImageView isKindOfClass:RadiusSettingsOnboardingIconView.class] &&
        [view.destinationImageView isKindOfClass:RadiusSettingsOnboardingIconView.class],"Both icons share the selector's exact drawing primitive");
      Check(fabs(NSWidth(view.sourceImageView.frame)-(width.doubleValue==600?126:96))<0.001,
        "Progress icons grow 50 percent, adapting to compact widths");
      Check(NSContainsRect(view.bounds,view.sourceImageView.frame)&&NSContainsRect(view.bounds,view.destinationImageView.frame),
        "Both enlarged icons stay inside the progress illustration");
      Check(view.subviews.count==2,"Transfer has only two image views");
      Check(view.flowDotLayers.count==kImportFlowDotCount,"Existing stream particle count is reused");
      for(CALayer* layer in view.layer.sublayers) {
        Check([view.flowDotLayers containsObject:layer] || layer==view.sourceImageView.layer || layer==view.destinationImageView.layer,
          "Only original particles and any AppKit-backed image layers are installed");
      }
      Check(view.flowImage==nil && view.folderBadgeForegroundLayer==nil && view.clockBadgeForegroundLayer==nil,
        "Poster, clock and folder decoration are absent");
      Check(view.layer.backgroundColor && CGColorGetAlpha(view.layer.backgroundColor)==0,"No white card behind the flow");
      Check(view.accessibilityValue==nil,"Activity has no invented percentage");
      Check(fabs(NSMidY(view.sourceImageView.frame)-NSMidY(view.destinationImageView.frame))<0.001,
        "Source and Radius icons share a centerline");
      Check(fabs(NSMidX(view.sourceImageView.frame)+NSMidX(view.destinationImageView.frame)-NSWidth(view.bounds))<0.001,
        "Icons have equal outer margins");
      for(NSUInteger index=0;index<view.flowDotLayers.count;index++) {
        CALayer* dot=view.flowDotLayers[index];
        Check(dot.animationKeys.count==0,"Detached presentation consumes no animation work");
        Check(CGColorEqualToColor(dot.backgroundColor,NSColor.systemBlueColor.CGColor),"Dots use native blue in light and dark appearances");
        for(NSUInteger step=0;step<=10;step++) {
          NSPoint point=[view flowDotCenterForProgress:step/10.0 index:index destination:view.bounds scaleX:1 scaleY:1];
          Check(point.x>=NSMaxX(view.sourceImageView.frame)+10 && point.x<=NSMinX(view.destinationImageView.frame)-10,
            "Original path is contained between the icons");
          Check(point.y>=0 && point.y<=NSHeight(view.bounds),"All lanes fit the content bounds");
        }
      }
      view.presented=YES; view.reduceMotion=YES;
      [view motionPreferenceChanged:nil];
      NSArray* positions=[view.flowDotLayers valueForKey:@"position"];
      for(CALayer* dot in view.flowDotLayers)Check(dot.animationKeys.count==0 && !dot.hidden,"Reduced Motion shows static, visible dots");
      [view motionPreferenceChanged:nil];
      Check([positions isEqual:[view.flowDotLayers valueForKey:@"position"]],"Reduced Motion does not advance the static dots");
      view.reduceMotion=NO; [view motionPreferenceChanged:nil];
      for(CALayer* dot in view.flowDotLayers) {
        CAAnimationGroup* animation=(id)[dot animationForKey:@"import-flow-dot"];
        Check(animation!=nil && animation.animations.count==3,"Original position, pulse and scale animations run together");
        Check(fabs(animation.duration-ImportFlowCycleDuration()*kImportFlowAnimationCycleSpan)<0.001,
          "Continuous animation retains the existing duration");
        Check(isinf(animation.repeatCount),"Indeterminate stream does not claim completion");
      }
      view.reduceMotion=YES; [view motionPreferenceChanged:nil];
      for(CALayer* dot in view.flowDotLayers)Check(dot.animationKeys.count==0,"Toggling Reduced Motion immediately removes animations");
      view.reduceMotion=NO; view.presented=NO; [view restartFlowDotAnimations];
      for(CALayer* dot in view.flowDotLayers)Check(dot.animationKeys.count==0,"Detached flow never restarts");
      [view stopAnimation]; Check(!view.flowAnimationsRunning,"Existing stop lifecycle remains usable");
    }

    NuxTransferDialogProbe* helper=[NuxTransferDialogProbe new];
    helper.embeddedInNux=YES;
    helper.importContent=[[FlippedView alloc] initWithFrame:NSMakeRect(0,0,940,700)];
    helper.importContent.appearance=[NSAppearance appearanceNamed:appearance];
    helper.browserNames[@"chrome"]=@"Chrome";
    helper.browserIconPaths[@"chrome"]=SettingsAssetPath(@"app-icons/default.png");
    helper.browserImportItems[@"chrome"]=@[@{@"id":@"tabs",@"label":@"Tabs"},
      @{@"id":@"passwords",@"label":@"Passwords",@"requiresPasswordImport":@YES}];
    [helper.selectedBrowserIds addObject:@"chrome"];
    NSModalResponse response=helper.modalResponse;
    [helper showImportProgressWithPasswords:NO importItemIds:@[@"tabs",@"passwords"]];
    RadiusSettingsOnboardingPage* page=(id)helper.importContent.subviews.firstObject;
    Check([page isKindOfClass:RadiusSettingsOnboardingPage.class],"Real embedded route uses the shared Settings page");
    Check([page.titleLabel.stringValue isEqual:@"Importing from Chrome"],"Heading names the real selected source");
    Check(page.subtitleLabel.stringValue.length==0,"Progress page has no subtitle/status copy");
    Check(page.body.subviews.count==1 && page.body.subviews.firstObject==helper.importFlowView,
      "Body contains exactly the reused transfer view");
    for(NSView* child in Descendants(page.body)) {
      Check(![child isKindOfClass:NSTextField.class],"No item/detail/status text in the body");
      Check(![child isKindOfClass:NSProgressIndicator.class],"No extra spinner");
      Check(![child isKindOfClass:NSButton.class],"No extra action or completion click");
    }
    Check([helper visibleImportItemsForBrowserId:@"chrome" includeSecrets:NO importItemIds:nil].count==1,
      "Real secret filtering is preserved");
    Check([helper visibleImportItemsForBrowserId:@"chrome" includeSecrets:YES importItemIds:nil].count==2,
      "Real requested import items are preserved internally");
    ImportFlowAnimationView* previous=helper.importFlowView;
    helper.browserNames[@"chrome"]=@"Source Browser";
    [helper showImportProgressWithPasswords:YES importItemIds:@[@"tabs",@"passwords"]];
    page=(id)helper.importContent.subviews.firstObject;
    Check([page.titleLabel.stringValue isEqual:@"Importing from Source Browser"],"Source heading is not hard-coded to Chrome");
    Check(!previous.flowAnimationsRunning && previous.window==nil,"Rerender stops and detaches the previous flow");
    Check(helper.importContent.subviews.count==1,"Rerender does not accumulate pages");
    Check(helper.completions==0 && helper.modalResponse==response,"Rendering never changes outcome or completes the importer");
    Check(helper.navigationRefreshes>0,"Existing navigation guards are still refreshed");
    [helper.importFlowView stopAnimation];
  }
  Check(NSApp.windows.count==0,"All checks complete without creating a window");
  printf("nux-import-transfer: %lu checks, %lu failures\n",(unsigned long)checks,(unsigned long)failures);
  return failures?1:0;
} }
