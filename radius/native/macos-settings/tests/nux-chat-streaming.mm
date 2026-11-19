// The real passive WKWebView and real tutorial clock, isolated from onboarding.
// No conversation, account, provider, Electron IPC, or network is available.
#define main NuxExistingSuiteMain
#import "nux-settings-components.mm"
#undef main

static void PumpStream(NSTimeInterval duration) {
  NSDate* end=[NSDate dateWithTimeIntervalSinceNow:duration];
  while(end.timeIntervalSinceNow>0) {
    [NSRunLoop.mainRunLoop runUntilDate:[NSDate dateWithTimeIntervalSinceNow:0.005]];
    NSEvent* event;while((event=[NSApp nextEventMatchingMask:NSEventMaskAny untilDate:NSDate.date inMode:NSDefaultRunLoopMode dequeue:YES]))[NSApp sendEvent:event];
    [NSApp updateWindows];
  }
}
static id InspectStream(WKWebView* web,NSString* script) {
  __block id result=nil;__block BOOL done=NO;
  [web evaluateJavaScript:script completionHandler:^(id value,NSError* error){
    Check(error==nil,[NSString stringWithFormat:@"DOM inspection: %@",error]);result=value;done=YES;
  }];
  for(NSUInteger i=0;i<500&&!done;i++)PumpStream(0.01);
  Require(done,@"WebKit responds within five seconds");return result;
}

@interface NuxStreamCommitProbe : RadiusSettingsNuxChatView
@property(nonatomic) NSUInteger commits;
@end
@implementation NuxStreamCommitProbe
- (void)updatePreviewState {self.commits++;}
@end

static void CheckAtomicFrames() {
  NuxStreamCommitProbe* probe=[[NuxStreamCommitProbe alloc]initWithFrame:NSMakeRect(0,0,360,640)];
  NSDictionary* draft=RadiusNuxTutorialFrame(5,RadiusNuxPromptTypingStart+0.5,NO);
  probe.commits=0;[probe applyPlaybackFrame:draft];
  Check(probe.commits==1&&probe.draftText.length>0&&!probe.showsResult,@"Draft and clock commit together");
  NSDictionary* answer=RadiusNuxTutorialFrame(6,3,NO);
  [probe applyPlaybackFrame:answer];
  Check(probe.commits==2&&probe.showsResult&&probe.draftText==nil&&probe.responseWords.doubleValue>0,@"Answer text, clock, and lifecycle commit exactly once");
  [probe applyPlaybackFrame:answer];Check(probe.commits==2,@"Identical frames do not enqueue redundant WebKit work");
}

@interface NuxStreamFixture : NSObject <NSWindowDelegate>
@property(nonatomic,strong) NSWindow* window;
@property(nonatomic,strong) RadiusSettingsNuxChatView* chat;
@property(nonatomic,strong) NSButton* pauseButton;
@property(nonatomic,strong) NSTextField* status;
@property(nonatomic,strong) NSSlider* scrubber;
@property(nonatomic,strong) NSTimer* timer;
@property(nonatomic) NSTimeInterval time,lastTick;
@property(nonatomic) BOOL paused,reduced,closed;
@property(nonatomic) double speed;
- (instancetype)initOnScreen:(NSScreen*)screen;
- (void)apply;
@end
@implementation NuxStreamFixture
- (NSButton*)button:(NSString*)title action:(SEL)action x:(CGFloat)x width:(CGFloat)width {
  NSButton* button=[NSButton buttonWithTitle:title target:self action:action];
  button.frame=NSMakeRect(x,12,width,28);[self.window.contentView addSubview:button];return button;
}
- (instancetype)initOnScreen:(NSScreen*)screen {
  if(!(self=[super init]))return nil;
  self.speed=1;
  NSRect frame=NSMakeRect(NSMinX(screen.frame)+30,NSMaxY(screen.frame)-820,560,760);
  Require(NSContainsRect(screen.frame,frame),@"Fixture contained on selected display before first paint");
  self.window=[[NSWindow alloc]initWithContentRect:frame styleMask:NSWindowStyleMaskTitled|NSWindowStyleMaskClosable backing:NSBackingStoreBuffered defer:NO];
  self.window.releasedWhenClosed=NO;self.window.title=@"NUX · Chat streaming fixture";self.window.delegate=self;
  self.window.contentView=[[FlippedView alloc]initWithFrame:NSMakeRect(0,0,560,760)];
  [self button:@"Replay" action:@selector(replay:) x:12 width:64];
  self.pauseButton=[self button:@"Pause" action:@selector(togglePause:) x:80 width:64];
  [self button:@"1×" action:@selector(toggleSpeed:) x:148 width:50];
  [self button:@"Theme" action:@selector(toggleTheme:) x:202 width:64];
  [self button:@"360 pt" action:@selector(toggleWidth:) x:270 width:72];
  [self button:@"Reduced motion" action:@selector(toggleReduced:) x:346 width:140];
  self.scrubber=[NSSlider sliderWithValue:0 minValue:0 maxValue:RadiusNuxTutorialHold(6) target:self action:@selector(seek:)];
  self.scrubber.frame=NSMakeRect(16,46,528,24);self.scrubber.continuous=YES;[self.window.contentView addSubview:self.scrubber];
  self.status=[NSTextField labelWithString:@"Loading the production chat renderer…"];
  self.status.frame=NSMakeRect(16,74,528,24);self.status.font=[NSFont monospacedDigitSystemFontOfSize:11 weight:NSFontWeightRegular];
  [self.window.contentView addSubview:self.status];
  self.chat=[[RadiusSettingsNuxChatView alloc]initWithFrame:NSMakeRect(100,108,360,640)];
  [self apply];[self.window.contentView addSubview:self.chat];
  self.lastTick=NSProcessInfo.processInfo.systemUptime;
  __weak NuxStreamFixture* owner=self;
  self.timer=[NSTimer scheduledTimerWithTimeInterval:1.0/60 repeats:YES block:^(NSTimer* timer){
    NSTimeInterval now=NSProcessInfo.processInfo.systemUptime,delta=now-owner.lastTick;owner.lastTick=now;
    if(!owner.chat.terminalReady||owner.paused)return;
    owner.time=MIN(RadiusNuxTutorialHold(6),owner.time+RadiusNuxPlaybackDelta(delta,owner.speed));
    [owner apply];
  }];
  return self;
}
- (void)apply {
  [self.chat applyPlaybackFrame:RadiusNuxTutorialFrame(6,self.time,self.reduced)];
  self.scrubber.doubleValue=self.time;
  self.status.stringValue=[NSString stringWithFormat:@"%.2fs / %.2fs · %@ · production renderer + NUX clock",self.time,RadiusNuxTutorialHold(6),self.reduced?@"reduced":self.time<RadiusNuxResponseStart?@"working":self.time<8?@"streaming":@"complete"];
}
- (void)replay:(id)sender {self.time=0;self.paused=NO;self.pauseButton.title=@"Pause";[self apply];}
- (void)togglePause:(id)sender {self.paused=!self.paused;self.pauseButton.title=self.paused?@"Play":@"Pause";}
- (void)seek:(NSSlider*)sender {self.paused=YES;self.pauseButton.title=@"Play";self.time=sender.doubleValue;[self apply];}
- (void)toggleSpeed:(NSButton*)sender {self.speed=self.speed==1?0.5:self.speed==0.5?2:1;sender.title=[NSString stringWithFormat:@"%g×",self.speed];}
- (void)toggleTheme:(id)sender {
  BOOL dark=[[self.window.effectiveAppearance bestMatchFromAppearancesWithNames:@[NSAppearanceNameAqua,NSAppearanceNameDarkAqua]]isEqual:NSAppearanceNameDarkAqua];
  self.window.appearance=[NSAppearance appearanceNamed:dark?NSAppearanceNameAqua:NSAppearanceNameDarkAqua];
}
- (void)toggleWidth:(NSButton*)sender {CGFloat width=NSWidth(self.chat.frame)==360?520:360;self.chat.frame=NSMakeRect((560-width)/2,108,width,640);sender.title=[NSString stringWithFormat:@"%.0f pt",width];}
- (void)toggleReduced:(NSButton*)sender {self.reduced=!self.reduced;sender.state=self.reduced?NSControlStateValueOn:NSControlStateValueOff;[self apply];}
- (void)windowWillClose:(NSNotification*)notification {self.closed=YES;[self.timer invalidate];}
@end

static NSString* const StreamMetrics=@"(()=>{const a=document.querySelector('[data-nux-word-reveal]'),r=a?.getBoundingClientRect(),t=a?.querySelector('.streaming-token');let visible=!!a;for(let n=a;n;n=n.parentElement){const s=getComputedStyle(n);if(s.opacity==='0'||s.visibility==='hidden'||s.display==='none'||n.getBoundingClientRect().height===0)visible=false}return {text:a?.textContent||'',letters:(a?.textContent||'').replace(/\\s/g,''),visible,inWork:!!a?.closest('[data-streaming-style-part=\"worked-disclosure-body\"]'),top:r?.top??null,width:r?.width??0,lists:a?.querySelectorAll('li').length||0,tokens:a?.querySelectorAll('.streaming-token').length||0,fade:t?getComputedStyle(t).animationName:'',opacity:t?getComputedStyle(t).opacity:'',overflow:document.documentElement.scrollWidth>innerWidth,ready:document.documentElement.dataset.nuxChatState}})()";

static void CaptureStream(NuxStreamFixture* fixture,NSString* directory,NSString* name) {
  NSTask* capture=[NSTask new];capture.executableURL=[NSURL fileURLWithPath:@"/usr/sbin/screencapture"];
  capture.arguments=@[@"-x",@"-o",@"-l",[NSString stringWithFormat:@"%ld",(long)fixture.window.windowNumber],[directory stringByAppendingPathComponent:[name stringByAppendingString:@".png"]]];
  [capture launchAndReturnError:nil];while(capture.running)PumpStream(0.01);Check(capture.terminationStatus==0,@"Window-only capture saved");
}

int main(int argc,char** argv){@autoreleasepool{
  BOOL testing=argc==3&&strcmp(argv[1],"--test")==0;
  if(testing&&!getenv("CODEX_VIRTUAL_DISPLAY_ID")){fprintf(stderr,"Tests require the virtual-display-run wrapper.\n");return 2;}
  [NSApplication sharedApplication];[NSApp setActivationPolicy:NSApplicationActivationPolicyAccessory];[NSApp finishLaunching];
  CheckAtomicFrames();
  Require(failures==0,@"Atomic playback-frame checks pass");
  NSScreen* screen=NSScreen.mainScreen;
  if(getenv("CODEX_VIRTUAL_DISPLAY_ID")){
    screen=nil;for(NSScreen* candidate in NSScreen.screens)if([candidate.deviceDescription[@"NSScreenNumber"]unsignedIntValue]==atoi(getenv("CODEX_VIRTUAL_DISPLAY_ID")))screen=candidate;
  }
  Require(screen!=nil,@"Selected display exists");
  NuxStreamFixture* fixture=[[NuxStreamFixture alloc]initOnScreen:screen];fixture.paused=testing;
  [fixture.window orderFront:nil];[NSApp unhideWithoutActivation];
  if(!testing){
    for(NSUInteger attempt=0;attempt<1000&&!fixture.chat.terminalReady&&!fixture.closed;attempt++)PumpStream(0.01);
    if(fixture.closed)return 0;
    Require(fixture.chat.terminalReady,@"Production chat document becomes ready");
    printf("NUX streaming fixture ready. Replay, pause, or scrub without running onboarding.\n");fflush(stdout);
    while(!fixture.closed)PumpStream(0.02);return 0;
  }
  NSString* output=[NSString stringWithUTF8String:argv[2]];
  [NSFileManager.defaultManager createDirectoryAtPath:output withIntermediateDirectories:YES attributes:nil error:nil];
  NSMutableArray* results=[NSMutableArray array];
  for(NSString* theme in @[NSAppearanceNameAqua,NSAppearanceNameDarkAqua])for(NSNumber* width in @[@360,@520]){
    fixture.window.appearance=[NSAppearance appearanceNamed:theme];fixture.chat.frame=NSMakeRect((560-width.doubleValue)/2,108,width.doubleValue,640);
    fixture.time=0;fixture.reduced=NO;[fixture apply];PumpStream(0.1);
    for(NSUInteger attempt=0;attempt<1000&&!fixture.chat.terminalReady;attempt++)PumpStream(0.01);
    Require(fixture.chat.terminalReady,@"Production chat document becomes ready");
    InspectStream(fixture.chat.webView,@"window.fixtureSurface=document.querySelector('.internal-chat-surface');window.fixtureComposer=document.querySelector('.ProseMirror');true");
    NSString* previous=@"";NSUInteger changed=0,maxJump=0;double firstTop=-1;
    for(NSUInteger tick=0;tick<=180;tick++){
      fixture.time=RadiusNuxTutorialHold(6)*tick/180.0;[fixture apply];PumpStream(1.0/60);
      NSDictionary* metrics=InspectStream(fixture.chat.webView,StreamMetrics);NSString* text=metrics[@"letters"];
      // Markdown can normalize whitespace when a paragraph becomes a list;
      // the actual non-whitespace text must remain an append-only prefix.
      Check(!previous.length||[text hasPrefix:previous],@"Previously painted text never disappears");
      Check(![metrics[@"overflow"]boolValue],@"No horizontal overflow in narrow or wide pane");
      if(text.length>previous.length){changed++;maxJump=MAX(maxJump,text.length-previous.length);}
      if(text.length&&firstTop<0)firstTop=[metrics[@"top"]doubleValue];
      if(text.length){
        Check([metrics[@"visible"]boolValue]&&![metrics[@"inWork"]boolValue],@"Partial answer is visible outside the collapsed work drawer");
        Check(fabs([metrics[@"top"]doubleValue]-firstTop)<1,@"Answer anchor stays stable as work folds and text grows");
      }
      if(tick==65){Check([metrics[@"tokens"]integerValue]>0&&[metrics[@"fade"]isEqual:@"streaming-token-in"],@"Production token fade is active");
        id ancestors=InspectStream(fixture.chat.webView,@"(()=>{let n=document.querySelector('[data-nux-word-reveal] .streaming-token');const out=[];for(;n;n=n.parentElement){const s=getComputedStyle(n);out.push({tag:n.tagName,cls:n.className,rect:n.getBoundingClientRect().toJSON(),opacity:s.opacity,visibility:s.visibility,display:s.display,overflow:s.overflow,clip:s.clipPath,mask:s.maskImage,contentVisibility:s.contentVisibility})}return out})()");
        [[NSJSONSerialization dataWithJSONObject:ancestors options:NSJSONWritingPrettyPrinted error:nil]writeToFile:[output stringByAppendingPathComponent:[NSString stringWithFormat:@"%@-%@-ancestors.json",theme,width]]atomically:YES];
        CaptureStream(fixture,output,[NSString stringWithFormat:@"%@-%@-streaming",theme,width]);}
      previous=text;
    }
    Check(changed>35&&maxJump<24,@"Response appears in many small updates, never a block dump");
    NSDictionary* final=InspectStream(fixture.chat.webView,StreamMetrics);
    Check([final[@"text"]hasSuffix:@"run the relevant tests."]&&[final[@"lists"]integerValue]==2,@"Complete answer and two markdown bullets render");
    PumpStream(0.3);Check([InspectStream(fixture.chat.webView,StreamMetrics)[@"text"]isEqual:final[@"text"]],@"Paused playback has no independent text progression");
    Check([InspectStream(fixture.chat.webView,@"window.fixtureSurface===document.querySelector('.internal-chat-surface')&&window.fixtureComposer===document.querySelector('.ProseMirror')")boolValue],@"Transcript and composer retain their identity");
    CaptureStream(fixture,output,[NSString stringWithFormat:@"%@-%@-complete",theme,width]);
    fixture.time=0;[fixture apply];PumpStream(0.15);
    Check([InspectStream(fixture.chat.webView,StreamMetrics)[@"text"]length]==0,@"Replay clears the previous answer");
    fixture.reduced=YES;[fixture apply];PumpStream(0.15);
    Check([InspectStream(fixture.chat.webView,StreamMetrics)[@"text"]isEqual:final[@"text"]],@"Reduced Motion settles the full answer");
    [results addObject:@{@"theme":theme,@"width":width,@"textUpdates":@(changed),@"maxCharacterJump":@(maxJump),@"final":final}];
  }
  [[NSJSONSerialization dataWithJSONObject:@{@"checks":@(checks),@"failures":@(failures),@"runs":results} options:NSJSONWritingPrettyPrinted error:nil]writeToFile:[output stringByAppendingPathComponent:@"results.json"] atomically:YES];
  [fixture.timer invalidate];[fixture.window close];
  printf("Chat streaming: %lu checks, %lu failures\n",(unsigned long)checks,(unsigned long)failures);return failures?1:0;
}}
