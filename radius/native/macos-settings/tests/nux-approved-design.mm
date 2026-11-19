#define main NuxExistingSuiteMain
#import "nux-settings-components.mm"
#undef main

int main(int argc,char** argv){@autoreleasepool{
  [NSApplication sharedApplication];[NSApp setActivationPolicy:NSApplicationActivationPolicyProhibited];
  Require(RadiusNuxLoadExistingPreview(),@"Production preview loads");
  actions=[NSMutableArray array];gNuxCallbackEnv=reinterpret_cast<napi_env>(1);gNuxOnActionRef=reinterpret_cast<napi_ref>(1);
  for(NSString* appearance in @[NSAppearanceNameAqua,NSAppearanceNameDarkAqua])for(NSNumber* width in @[@960,@1180]){@autoreleasepool{
    [actions removeAllObjects];
    RadiusNuxWindowController* c=Controller(NSMakeSize(width.doubleValue,720),appearance);
    [c renderSplashScene];RadiusSettingsOnboardingPage* page=CheckPage(c,@"splash");
    Check([page.titleLabel.stringValue isEqual:@"Start with ⌘L"]&&page.brandLabel.hidden&&page.tutorialKeys.hidesCaption,
      @"Command-L comes first with one visible heading/instruction pair");
    [c.nuxTutorialDemo applyPlaybackFrame:RadiusNuxCommandPaletteIntroFrame(1,NO)];
    [page.tutorialKeys showCue:RadiusNuxCommandPaletteIntroFrame(1,NO)];
    Check(![[c.nuxTutorialDemo.prototypeView valueForKey:@"nativePickerView"]isHidden],@"The first lesson opens the real command palette");
    NSArray* stages=@[@-1,@0,@1,@2,@5,@7,@9];
    for(NSNumber* stage in stages){
      NSInteger beat=stage.integerValue;
      if(beat>=0){c.nuxTutorialStep=beat;[c renderIntroScene];page=CheckPage(c,@"intro");
        NSDictionary* frame=RadiusNuxTutorialFrame(beat,beat==8?1:RadiusNuxTutorialHold(beat),NO);
        [c.nuxTutorialDemo applyPlaybackFrame:frame];[page.tutorialKeys showCue:frame];}
      RadiusSettingsNuxBrowserDemo* demo=c.nuxTutorialDemo;
      for(RadiusNuxExamplePage* webpage in ViewsOfClass(demo,RadiusNuxExamplePage.class)){
        Check(webpage.layer.masksToBounds&&webpage.content.superview==webpage,@"Example content always has its own clipping viewport");
        Check(NSContainsRect(demo.demoCanvas.bounds,webpage.frame),@"The viewport stays inside the browser");
        Check(NSEqualRects(webpage.content.frame,webpage.bounds),@"Unshown/reduced motion uses the final native viewport size");
      }
      if(beat==5){
        NSArray<NSValue*>* frames=[demo.prototypeView valueForKey:@"splitContentFrames"];
        Check(NSEqualRects(demo.projectPage.frame,frames[0].rectValue)&&NSEqualRects(demo.chatView.frame,frames[1].rectValue),
          @"Page and chat exactly match their native split content rectangles");
        Check([(RadiusNuxExamplePage*)demo.projectPage content].githubIcon!=nil,@"GitHub example uses its bundled recognizable icon");
        for(NSView* view in Descendants(demo.prototypeView))if([NSStringFromClass(view.class)hasSuffix:@".RadiusNativeTabFaviconView"]){
          [view layoutSubtreeIfNeeded];
          for(NSImageView* icon in ViewsOfClass(view,NSImageView.class))
            Check(icon.layer.masksToBounds&&icon.layer.cornerRadius>0,@"Imported split/sidebar favicons use rounded image clipping");
        }
      }
      if(beat>=7)Check([page.titleLabel.stringValue isEqual:@"Open a terminal in your project"],@"The terminal has an explicit teaching heading");
      if(argc>1){
        [page layoutSubtreeIfNeeded];
        NSBitmapImageRep* bitmap=[page bitmapImageRepForCachingDisplayInRect:page.bounds];[page cacheDisplayInRect:page.bounds toBitmapImageRep:bitmap];
        NSString* path=[[NSString stringWithUTF8String:argv[1]]stringByAppendingPathComponent:[NSString stringWithFormat:@"lesson-%ld-%@-%@.png",(long)beat,[appearance isEqual:NSAppearanceNameAqua]?@"light":@"dark",width]];
        Check([[bitmap representationUsingType:NSBitmapImageFileTypePNG properties:@{}]writeToFile:path atomically:YES],@"Approved design preview saved");
      }
    }
    NoAction(@"Design previews emit no real actions");
    Class faviconClass=NSClassFromString(@"RadiusNativeTabs.RadiusNativeTabFaviconView");
    // Preview dylib module names vary; use an existing split header's class.
    if(!faviconClass){
      c.nuxTutorialStep=5;[c renderIntroScene];[c.nuxTutorialDemo applyPlaybackFrame:RadiusNuxTutorialFrame(5,100,YES)];
      for(NSView* candidate in Descendants(c.nuxTutorialDemo.prototypeView))
        if([NSStringFromClass(candidate.class)hasSuffix:@".RadiusNativeTabFaviconView"]){faviconClass=candidate.class;break;}
    }
    Require(faviconClass!=Nil,@"Native favicon class is available for size regression checks");
    for(NSNumber* size in @[@12,@16,@18,@24,@32]){
      NSView* favicon=[[faviconClass alloc]initWithFrame:NSMakeRect(0,0,size.doubleValue,size.doubleValue)];
      [favicon layout];NSArray* images=ViewsOfClass(favicon,NSImageView.class);
      Require(images.count==1,@"Favicon has one image-only clipping surface");
      NSImageView* image=images.firstObject;
      Check(image.layer.masksToBounds&&image.layer.cornerRadius>0&&image.layer.cornerRadius<=size.doubleValue/2,
        @"Favicon image remains rounded at every supported size");
      Check(!favicon.layer.masksToBounds,@"Activity indicators are not clipped by the favicon image mask");
    }
    [c renderAuthFormSceneWithMode:@"signup" email:@"" error:@"" busy:NO];page=CheckPage(c,@"auth");
    Check(!page.brandLabel.hidden&&page.progress.total==8,@"Held account-screen design remains unchanged");
    Dispose(c);
  }}
  printf("Approved design: %lu checks, %lu failures\n",(unsigned long)checks,(unsigned long)failures);return failures?1:0;
}}
