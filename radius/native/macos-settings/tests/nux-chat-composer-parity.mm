// Opt-in native WebKit rendering check; run only on a leased virtual display.
#define main NuxExistingSuiteMain
#import "nux-settings-components.mm"
#undef main

static void PumpChatPreview(NSTimeInterval duration){
  NSDate* end=[NSDate dateWithTimeIntervalSinceNow:duration];
  while(end.timeIntervalSinceNow>0){
    [NSRunLoop.mainRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.005]];
    NSEvent* event;while((event=[NSApp nextEventMatchingMask:NSEventMaskAny untilDate:NSDate.date inMode:NSDefaultRunLoopMode dequeue:YES]))[NSApp sendEvent:event];
    [NSApp updateWindows];
  }
}
int main(int argc,char** argv){@autoreleasepool{
  if(argc!=2||!getenv("CODEX_VIRTUAL_DISPLAY_ID"))return 2;
  [NSApplication sharedApplication];[NSApp setActivationPolicy:NSApplicationActivationPolicyAccessory];[NSApp finishLaunching];
  NSScreen* leased=nil;for(NSScreen* screen in NSScreen.screens)
    if([screen.deviceDescription[@"NSScreenNumber"]unsignedIntValue]==atoi(getenv("CODEX_VIRTUAL_DISPLAY_ID")))leased=screen;
  Require(leased!=nil,@"Exact isolated display exists");Require(RadiusNuxLoadExistingPreview(),@"Production preview loads");
  actions=[NSMutableArray array];gNuxCallbackEnv=reinterpret_cast<napi_env>(1);gNuxOnActionRef=reinterpret_cast<napi_ref>(1);
  [NSFileManager.defaultManager createDirectoryAtPath:[NSString stringWithUTF8String:argv[1]] withIntermediateDirectories:YES attributes:nil error:nil];
  for(NSString* theme in @[NSAppearanceNameAqua,NSAppearanceNameDarkAqua])for(NSNumber* width in @[@1180]){@autoreleasepool{
    RadiusNuxWindowController* c=[RadiusNuxWindowController new];c.configuration=@{@"assets":@{},@"agentHarnesses":@[],@"authenticatedHarnesses":@[]};
    NSRect frame=NSMakeRect(NSMinX(leased.frame)+24,NSMaxY(leased.frame)-760,width.doubleValue,720);
    Require(NSContainsRect(leased.frame,frame),@"Panel fully contained before first paint");
    c.panel=[[NSPanel alloc]initWithContentRect:frame styleMask:NSWindowStyleMaskBorderless|NSWindowStyleMaskNonactivatingPanel backing:NSBackingStoreBuffered defer:NO];
    c.panel.releasedWhenClosed=NO;c.panel.hidesOnDeactivate=NO;c.panel.appearance=[NSAppearance appearanceNamed:theme];
    c.sceneView=[[FlippedView alloc]initWithFrame:NSMakeRect(0,0,width.doubleValue,720)];c.panel.contentView=c.sceneView;
    c.nuxTutorialPaused=YES;c.nuxTutorialStep=5;[c renderIntroScene];[c.panel orderFront:nil];[NSApp unhideWithoutActivation];
    [c.nuxTutorialDemo applyPlaybackFrame:RadiusNuxTutorialFrame(5,0.6,NO)];
    for(NSUInteger attempt=0;attempt<600&&!c.nuxTutorialDemo.chatView.terminalReady;attempt++)PumpChatPreview(0.01);
    Require(c.nuxTutorialDemo.chatView.terminalReady,@"Actual WebKit chat reaches ready state");
    for(NSNumber* scriptedTime in @[@0.6,@(RadiusNuxPromptSubmitTime()-0.2),@(RadiusNuxPromptSubmitTime()+0.1)]){
      BOOL composing=scriptedTime.doubleValue<RadiusNuxPromptSubmitTime();
      [c.nuxTutorialDemo applyPlaybackFrame:RadiusNuxTutorialFrame(5,scriptedTime.doubleValue,NO)];PumpChatPreview(0.25);
      __block NSDictionary* metrics=nil;__block BOOL done=NO;
      NSString* script=@"(()=>{const s=document.querySelector('[data-chat-input-shell]'),c=s.querySelector('[data-attachment-card]'),e=s.querySelector('.ProseMirror'),b=s.querySelector('button[aria-label=\"Send message\"]'),r=x=>x?x.getBoundingClientRect().toJSON():null,style=x=>x?getComputedStyle(x):null;return {shell:r(s),card:r(c),editor:r(e),cardRadius:style(c)?.borderRadius,titleSize:style(c?.querySelector('[data-attachment-card-title]'))?.fontSize,icon:r(c?.querySelector('[data-attachment-card-leading]')),favicon:r(c?.querySelector('img')),text:e.textContent,sendDisabled:b?.disabled,stop:!!s.querySelector('[aria-label=\"Stop run\"]'),sentCards:document.querySelectorAll('[data-attachment-card]').length,inert:document.querySelector('#nux-chat').inert}})()";
      [c.nuxTutorialDemo.chatView.webView evaluateJavaScript:script completionHandler:^(id value,NSError* error){Check(error==nil,@"Layout inspection succeeds");metrics=value;done=YES;}];
      for(NSUInteger attempt=0;attempt<300&&!done;attempt++)PumpChatPreview(0.01);
      Require(done&&metrics!=nil,@"DOM layout metrics returned");
      Check([metrics[@"inert"]boolValue],@"Normal control styling stays inside an inert root");
      if(composing){
        NSDictionary* card=metrics[@"card"],*editor=metrics[@"editor"],*shell=metrics[@"shell"];
        Check([card isKindOfClass:NSDictionary.class],@"Current-page card is rendered above the composer");
        // The two production text lines total 42.5px, plus 8px padding per side.
        Check(fabs([card[@"width"]doubleValue]-220)<0.1&&fabs([card[@"height"]doubleValue]-58.5)<0.1,@"Production attachment card is 220 by 58.5 CSS pixels");
        Check([metrics[@"cardRadius"]isEqual:@"16px"]&&[metrics[@"titleSize"]isEqual:@"15px"],@"Production attachment radius and title typography match");
        Check([metrics[@"icon"][@"width"]doubleValue]==40&&[metrics[@"favicon"][@"width"]doubleValue]==24,@"Real 40pt icon plate and 24pt favicon");
        Check([card[@"bottom"]doubleValue]<=[editor[@"top"]doubleValue]&&[card[@"left"]doubleValue]>=[shell[@"left"]doubleValue]&&[card[@"right"]doubleValue]<=[shell[@"right"]doubleValue],@"Card is contained and above input in the split pane");
        Check([metrics[@"sendDisabled"]boolValue]==(scriptedTime.doubleValue<1),@"Send button uses actual empty/typed appearance");
      }else Check([metrics[@"stop"]boolValue]&&[metrics[@"sentCards"]integerValue]>0,@"Submission shows Stop and retains the attachment in the sent message");
      fprintf(stdout,"%s width=%s time=%.2f %s\n",theme.UTF8String,width.stringValue.UTF8String,scriptedTime.doubleValue,metrics.description.UTF8String);fflush(stdout);
      NSString* name=[NSString stringWithFormat:@"chat-%@-%@-%@.png",[theme isEqual:NSAppearanceNameAqua]?@"light":@"dark",width,composing?(scriptedTime.doubleValue<1?@"empty":@"typed"):@"sent"];
      NSTask* capture=[NSTask new];capture.executableURL=[NSURL fileURLWithPath:@"/usr/sbin/screencapture"];
      capture.arguments=@[@"-x",@"-o",@"-l",[NSString stringWithFormat:@"%ld",(long)c.panel.windowNumber],[[NSString stringWithUTF8String:argv[1]]stringByAppendingPathComponent:name]];
      [capture launchAndReturnError:nil];while(capture.running)PumpChatPreview(0.01);Check(capture.terminationStatus==0,@"Window-only screenshot saved");
    }
    NoAction(@"Preview does not send a real chat or create a live binding");[c invalidateTimers];[c.panel orderOut:nil];[c.panel close];
  }}
  printf("Native chat parity: %lu checks, %lu failures\n",(unsigned long)checks,(unsigned long)failures);return failures?1:0;
}}
