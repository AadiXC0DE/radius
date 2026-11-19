// Reuse the unshown component harness and its synthetic action sink.
#define main NuxComponentSuiteMain
#import "nux-settings-components.mm"
#undef main

@interface NuxPlaybackTestController : RadiusNuxWindowController
@end
@implementation NuxPlaybackTestController
// Only the visibility gate is overridden. Timers, page rendering, Pause/Skip,
// generation checks and actions are the real production code.
- (BOOL)nuxTutorialCanPlay { return !self.nuxTutorialPaused; }
@end

int main(int argc,char**argv){@autoreleasepool{
  [NSApplication sharedApplication];[NSApp setActivationPolicy:NSApplicationActivationPolicyProhibited];
  Require(RadiusNuxLoadExistingPreview(),@"Preview dylib loaded");
  actions=[NSMutableArray array];gNuxCallbackEnv=reinterpret_cast<napi_env>(1);gNuxOnActionRef=reinterpret_cast<napi_ref>(1);
  RadiusNuxWindowController* c=Controller(NSMakeSize(1180,720),NSAppearanceNameAqua);
  [c renderSplashScene];c.nuxTutorialElapsed=100;[c.nuxTutorialPlaybackTimer fire];
  Check([c.phase isEqual:@"splash"],@"Hidden/inactive tutorial never advances");
  object_setClass(c,NuxPlaybackTestController.class);
  RadiusSettingsOnboardingPage* page=CheckPage(c,@"splash");
  [page.secondaryButton performClick:nil];[c.nuxTutorialPlaybackTimer fire];
  Check([c.phase isEqual:@"splash"],@"Pause prevents progression at the deadline");
  [page.secondaryButton performClick:nil];
  RadiusSettingsNuxBrowserDemo* browser=c.nuxTutorialDemo;
  NSView* stage=c.currentSceneContainer;
  NSView* parent=browser.superview;
  NSButton* skip=page.primaryButton;
  WKNavigation* chatNavigation=nil;
  NSUInteger chatGeneration=0;
  Check(RadiusInteractionDuration==0.08 && RadiusNuxNarrativeDuration==0.32 && RadiusNuxWordsDuration==0.24,
    @"Narrative timing is separate from the shared 80 ms interaction token");
  for(NSUInteger tick=0;tick<11;tick++){
    if(c.nuxTutorialStep==5){
      [browser applyPlaybackFrame:RadiusNuxTutorialFrame(5,5.2+RadiusNuxShortcutReadingHold,NO)];
      chatNavigation=browser.chatView.activeNavigation;chatGeneration=browser.chatView.loadGeneration;
    }
    NSTimer* previous=c.nuxTutorialPlaybackTimer;
    if([c.phase isEqual:@"intro"]){
      NSInteger beat=c.nuxTutorialStep;
      c.nuxTutorialElapsed=RadiusNuxTutorialHold(beat)-0.1;
      c.nuxTutorialLastTick=CACurrentMediaTime();[previous fire];
      Check(previous.valid&&c.nuxTutorialStep==beat,@"The controller preserves the extended shortcut reading time before advancing");
    }
    c.nuxTutorialElapsed=100;[previous fire];
    Check(!previous.valid,@"Each automatic page change invalidates the old timer");
    Check(c.nuxTutorialDemo==browser,@"Automatic beats animate the same browser instance");
    Check(c.currentSceneContainer==stage&&browser.superview==parent,@"Playback never replaces the stage or reparents its browser");
    Check(CheckPage(c,c.phase).primaryButton==skip,@"The same Skip control and focus target survive every beat");
    if(c.nuxTutorialStep==6)Check(chatNavigation&&browser.chatView.activeNavigation==chatNavigation&&browser.chatView.loadGeneration==chatGeneration,
      @"The answer updates the existing chat document without navigation or a loading flash");
  }
  ExpectAction(@{@"type":@"start-auth"},@"Full tutorial advances to account setup exactly once, without clicks");
  Check(c.nuxTutorialPlaybackTimer==nil,@"Completion leaves no autoplay timer");
  [c continueFromIntro:nil];page=CheckPage(c,@"intro");[page.primaryButton performClick:nil];
  ExpectAction(@{@"type":@"start-auth"},@"Skip explicitly exits the tutorial");
  Check(c.nuxTutorialPlaybackTimer==nil,@"Skip cancels playback");
  [c clearScene];
  NSDictionary* workspace=@{@"selectedSpaceID":@"design",@"spaces":@[
    @{@"id":@"design",@"name":@"Product design",@"selected":@YES,@"icon":@"🎨",@"colorHex":@"#D98899",
      @"folderNames":@[@"Release notes"],@"previewItems":@[
        @{@"title":@"Design library",@"domain":@"figma.com",@"pinned":@YES},
        @{@"title":@"Project repository",@"domain":@"github.com",@"pinned":@YES},
        @{@"title":@"Launch checklist",@"domain":@"notion.so",@"pinned":@NO}]},
    @{@"id":@"personal",@"name":@"Personal",@"selected":@YES,@"icon":@"🌿",@"colorHex":@"#7BD3A0",@"previewItems":@[]}]};
  [c mergeConfigurationWithData:@{@"nuxWorkspace":workspace,@"nuxLook":RadiusDefaultLook(@"#D98899")}];
  for(NSString* mode in @[NSAppearanceNameAqua,NSAppearanceNameDarkAqua]){
    c.panel.appearance=[NSAppearance appearanceNamed:mode];[c renderSettingsAppearanceScene];
    NSView* prototype=c.nuxColorDemo.prototypeView;
    Check([[prototype valueForKey:@"workspaceName"]isEqual:@"Product design"],@"Appearance uses the imported space name");
    Check([[prototype valueForKey:@"workspaceTabCount"]integerValue]==3,@"Appearance uses the imported tabs");
    Check(![[prototype valueForKey:@"hasTutorialFixture"]boolValue],@"No tutorial fixture survives the appearance handoff");
    Check([[prototype valueForKey:@"hasConfiguredLook"]boolValue],@"Source color remains active on imported content");
    if(argc>1){
      [c.sceneView layoutSubtreeIfNeeded];
      NSBitmapImageRep* bitmap=[c.sceneView bitmapImageRepForCachingDisplayInRect:c.sceneView.bounds];
      [c.sceneView cacheDisplayInRect:c.sceneView.bounds toBitmapImageRep:bitmap];
      NSString* file=[[NSString stringWithUTF8String:argv[1]]stringByAppendingPathComponent:[mode isEqual:NSAppearanceNameAqua]?@"imported-appearance-light.png":@"imported-appearance-dark.png"];
      Check([[bitmap representationUsingType:NSBitmapImageFileTypePNG properties:@{}]writeToFile:file atomically:YES],@"Offscreen appearance image saved");
    }
  }
  [c clearScene];Check(c.nuxTutorialPlaybackTimer==nil,@"Leaving NUX cancels playback");Dispose(c);
  printf("%lu checks, %lu failures; no windows shown.\n",(unsigned long)checks,(unsigned long)failures);return failures?1:0;
}}
