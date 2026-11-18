// A deterministic presentation script. It changes only the passive preview;
// no NSEvent, browser command, network request, or agent action is sent.
static constexpr NSTimeInterval RadiusNuxTypingInterval = 0.12; // readable keystroke cadence, not input latency
static constexpr double RadiusNuxPlaybackRate = 1.25; // user-requested faster tutorial, not faster UI feedback
// Scale the existing narrative clock, rather than rescaling its timestamps
// (which would cancel the requested acceleration for typing/streaming/swipes).
static constexpr double RadiusNuxBaseSpeedMultiplier = 1.7;
// Teaching gesture only: begin depressing 200 ms BEFORE the result, and take
// 600 ms to press/release. Real controls still respond immediately.
static constexpr NSTimeInterval RadiusNuxKeyPressAnticipation = 0.20 * RadiusNuxPlaybackRate * RadiusNuxBaseSpeedMultiplier;
static constexpr NSTimeInterval RadiusNuxKeyPressDuration = 0.60 * RadiusNuxPlaybackRate * RadiusNuxBaseSpeedMultiplier;
static constexpr NSTimeInterval RadiusNuxShortcutAfterAction = RadiusNuxKeyPressDuration - RadiusNuxKeyPressAnticipation + 0.15 * RadiusNuxPlaybackRate * RadiusNuxBaseSpeedMultiplier;
static BOOL RadiusNuxKeyIsPressed(NSTimeInterval time,NSTimeInterval actionAt,BOOL reduced) {
  double elapsed=time-(actionAt-RadiusNuxKeyPressAnticipation);
  return !reduced&&elapsed>=0&&elapsed<RadiusNuxKeyPressDuration;
}
static double RadiusNuxKeyPressAmount(NSTimeInterval time,NSTimeInterval pressedAt,BOOL reduced) {
  if(reduced)return 0;
  double progress=(time-pressedAt+RadiusNuxKeyPressAnticipation)/RadiusNuxKeyPressDuration;
  if(progress<=0||progress>=1)return 0;
  double amount=progress<0.5?progress*2:(1-progress)*2;
  return amount*amount*(3-2*amount);
}
static double RadiusNuxKeyGlowProgress(NSTimeInterval time,NSTimeInterval pressedAt,BOOL reduced) {
  if(reduced)return -1;
  double progress=(time-pressedAt+RadiusNuxKeyPressAnticipation)/(RadiusInteractionDuration*RadiusNuxPlaybackRate*RadiusNuxBaseSpeedMultiplier);
  return progress>=0&&progress<1?progress:-1;
}
// User-requested reading time after each demonstrated shortcut (750 ms real
// time). This is narrative dwell, not key feedback or an input delay.
static constexpr NSTimeInterval RadiusNuxShortcutReadingHold = 0.75 * RadiusNuxPlaybackRate;
// Show the shortcut before its demonstrated result (800 ms at base speed). This
// narrative cue uses the playback clock, not a timer or real-input delay.
static constexpr NSTimeInterval RadiusNuxShortcutLead = 0.80 * RadiusNuxPlaybackRate * RadiusNuxBaseSpeedMultiplier;
// Keep a reading pause after simulated typing before opening the result.
static const NSTimeInterval RadiusNuxSearchOpenTime = 0.35 + @"radius browser".length * RadiusNuxTypingInterval + RadiusNuxShortcutLead;
static NSTimeInterval RadiusNuxTutorialStartTime(NSInteger beat,BOOL welcome) {
  const NSTimeInterval firstPress[]={RadiusNuxSearchOpenTime,0.85,2.6,0.7,100,0.45,100,0.45,0.45,100,0.45,0.8,2.8};
  return MIN(0,(welcome?0.55:firstPress[MAX(0,MIN(12,beat))])-RadiusNuxShortcutLead);
}
static constexpr NSTimeInterval RadiusNuxPromptTypingStart = 1.1 + RadiusNuxShortcutReadingHold;
static NSString* const RadiusNuxChatPrompt = @"Look at Greptile’s comments and pls address.";
static NSTimeInterval RadiusNuxPromptSubmitTime() {
  return RadiusNuxPromptTypingStart + RadiusNuxChatPrompt.length * RadiusNuxTypingInterval + RadiusNuxShortcutLead;
}
// A user-requested 450 ms simulated navigation, not a UI response delay or
// network timeout. Drive it from playback so Pause/Back/Reduced Motion work.
static constexpr NSTimeInterval RadiusNuxSearchLoadingDuration = 0.45 * RadiusNuxPlaybackRate;
// Narrative reading/gesture dwell; interaction settling remains 80 ms.
static constexpr NSTimeInterval RadiusNuxSpaceSwipeStart = 2.8;
static constexpr NSTimeInterval RadiusNuxSpaceSwipeDuration = 0.65 * RadiusNuxPlaybackRate;
static constexpr NSTimeInterval RadiusNuxResponseStart = 1.8;
static BOOL RadiusNuxCaretVisible(NSTimeInterval time, BOOL reduced) {
  return reduced || fmod(MAX(0,time)/RadiusNuxPlaybackRate,1.0)<0.55;
}
static double RadiusNuxTutorialSpeed(NSUInteger index) {
  const double speeds[]={1,1.5,2,3};return speeds[index%4];
}
static NSTimeInterval RadiusNuxPlaybackDelta(NSTimeInterval elapsed,double speed=1) {
  // Cap stalls before applying the chosen speed, so 3× is genuinely 3×
  // rather than hitting the normal-speed frame cap on every timer tick.
  return MIN(RadiusNuxTypingInterval/2,MAX(0,elapsed)*RadiusNuxPlaybackRate)*RadiusNuxBaseSpeedMultiplier*speed;
}
static NSTimeInterval RadiusNuxTutorialHold(NSInteger beat) {
  // Thirteen implementation beats, grouped into seven progressively revealed lessons.
  const NSTimeInterval holds[]={4.4,3.4,3.4,2.0,3.75,6.0,10.5,3.2,1.8,2.4,4.0,3.2,6.8};
  const NSInteger shortcutCounts[]={1,1,1,1,0,2,0,1,1,0,2,1,1};
  beat=MAX(0,MIN(12,beat));
  return beat==5 ? RadiusNuxPromptSubmitTime()+RadiusNuxShortcutReadingHold+0.4 : holds[beat]+shortcutCounts[beat]*RadiusNuxShortcutReadingHold;
}

// Establish the same input used throughout search → actions → local work.
static constexpr NSTimeInterval RadiusNuxCommandPaletteIntroHold = 5.0;
static NSDictionary* RadiusNuxCommandPaletteIntroFrame(NSTimeInterval time,BOOL reduced) {
  if(reduced)time=RadiusNuxCommandPaletteIntroHold;
  BOOL open=time>=0.55;
  NSArray* keys=(reduced||(time>=0.55-RadiusNuxShortcutLead&&time<=0.55+RadiusNuxShortcutAfterAction))?@[@"⌘",@"L"]:@[];
  return @{@"visualBeat":@0,@"picker":open?@"tabs":@"",@"query":@"",@"selection":@0,
    @"showPage":@NO,
    @"caretVisible":@(RadiusNuxCaretVisible(time,reduced)),
    @"research":@NO,@"draft":NSNull.null,@"keys":keys,@"shortcuts":keys.count?@[keys]:@[],
    @"caption":@"Find a page, search the web, or run an action.",
    @"keyGlow":@(RadiusNuxKeyGlowProgress(time,0.55,reduced)),
    @"pressAmount":@(RadiusNuxKeyPressAmount(time,0.55,reduced)),
    @"pressed":@(RadiusNuxKeyIsPressed(time,0.55,reduced))};
}

static NSDictionary* RadiusNuxTutorialFrame(NSInteger beat,NSTimeInterval time,BOOL reduceMotion) {
  beat=MAX(0,MIN(12,beat));
  if(reduceMotion)time=RadiusNuxTutorialHold(beat);
  const NSTimeInterval hold=RadiusNuxShortcutReadingHold;
  NSInteger visual=beat;
  NSString *picker=@"",*query=@"",*draft=nil,*caption=@"";
  NSInteger selection=0;BOOL research=NO;NSArray* keys=@[];NSTimeInterval pressedAt=-100;
  // Blocks let all cues use one pressed/released calculation.
  __block NSArray* cueKeys=@[];__block NSString* cueCaption=@"";__block NSTimeInterval cueAt=-100;
  NSMutableArray* shortcuts=[NSMutableArray array];
  void (^press)(NSArray*,NSString*,NSTimeInterval)=^(NSArray* caps,NSString* text,NSTimeInterval at){
    if(!reduceMotion&&(time<at-RadiusNuxShortcutLead||time>at+RadiusNuxShortcutAfterAction))return;
    [shortcuts addObject:caps];cueKeys=caps;cueCaption=text;cueAt=at;
  };
  NSString* (^typed)(NSString*,NSTimeInterval)=^NSString*(NSString* word,NSTimeInterval start){
    NSUInteger count=MIN(word.length,(NSUInteger)MAX(0,floor((time-start)/RadiusNuxTypingInterval)+1));
    // Typing still changes the real field, but never replaces a shortcut cue
    // with individual letters or spaces.
    return [word substringToIndex:count];
  };
  switch(beat){
    case 0:
      visual=0;picker=@"search";caption=@"Search for anything";
      if(time>=0.35)query=typed(@"radius browser",0.35);
      if(time>=RadiusNuxSearchOpenTime)picker=@"";break;
    case 1:
      visual=0;picker=@"tabs";caption=@"Press Tab to find an action";
      press(@[@"⇥"],@"Find anything Radius can do",0.85);
      if(time>=0.85)picker=@"actions";break;
    case 2:
      visual=0;picker=@"actions";caption=@"Open a local project";
      if(time>=0.35)query=typed(@"Open project",0.35);
      if(time>=2.6){visual=6;picker=@"";}break;
    case 3:
      visual=6;caption=@"Choose a folder to work on";
      if(time>=0.7)visual=7;break;
    case 4:visual=7;caption=@"Find your folder under Projects";break;
    case 5:
      visual=0;draft=@"";caption=@"Ask about the page you’re reading";
      press(@[@"⌘",@"⇧",@"E"],@"Open chat beside the page",0.45);
      if(time>=0.45)visual=3;
      if(time>=RadiusNuxPromptTypingStart)draft=typed(RadiusNuxChatPrompt,RadiusNuxPromptTypingStart);
      if(time>=RadiusNuxPromptSubmitTime())draft=nil;break;
    case 6:visual=4;caption=@"Read the answer beside your page";break;
    case 7:
      visual=4;caption=@"Open a terminal in your project";
      press(@[@"⌘",@"L"],@"Choose a terminal quick action",0.45);
      if(time>=0.45)picker=@"terminal";
      // Group-specific quick actions precede standalone ones in production.
      // Move the highlight, not the query; navigation is not a new key lesson.
      if(time>=1.0+hold)selection=1;break;
    case 8:
      visual=4;picker=@"terminal";selection=1;caption=@"Open a terminal in your project";
      if(time>=0.45){visual=9;picker=@"";}break;
    case 9:visual=9;caption=@"Run commands alongside your pages and chats";break;
    case 10:
      visual=9;caption=@"Multiplex terminals next to your tabs";
      press(@[@"⌘",@"L"],@"Choose a terminal quick action",0.45);
      if(time>=0.45)picker=@"terminal";
      if(time>=1.0+hold)selection=1;
      if(time>=2.4+hold){visual=10;picker=@"";}break;
    case 11:
      visual=10;caption=@"Add a terminal below the focused pane";
      press(@[@"⌘",@"J"],@"Open a terminal below",0.8);
      if(time>=0.8)visual=11;break;
    case 12:
      research=time>=RadiusNuxSpaceSwipeStart;visual=research?0:11;
      caption=@"Swipe left with two fingers over the sidebar to switch to GTM";
      press(@[@"⌥",@"⌘",@"→"],@"Or use ⌥⌘→ to switch spaces",RadiusNuxSpaceSwipeStart);
      break;
  }
  if(cueKeys.count){keys=cueKeys;caption=cueCaption;pressedAt=cueAt;}
  NSTimeInterval navigationTime=time-RadiusNuxSearchOpenTime;
  double reveal=MAX(0,MIN(1,(navigationTime-RadiusNuxSearchLoadingDuration)/(RadiusInteractionDuration*RadiusNuxPlaybackRate)));
  BOOL loading=beat==0&&!reduceMotion&&navigationTime>=0&&reveal<1;
  double progress=MAX(0,MIN(1,navigationTime/RadiusNuxSearchLoadingDuration));
  return @{@"visualBeat":@(visual),@"picker":picker,@"query":query,@"selection":@(selection),
    @"commandHeld":@(beat==10&&time>=2.4&&time<2.4+hold),
    @"caretVisible":@(RadiusNuxCaretVisible(time,reduceMotion)),
    @"projectEmphasis":@(beat==4?MAX(0,MIN(1,MIN(time,RadiusNuxTutorialHold(4)-time)/(RadiusInteractionDuration*RadiusNuxPlaybackRate))):0),
    @"chatMotion":@{
      @"caret":@(RadiusNuxCaretVisible(time,reduceMotion)),
      @"elapsed":@(beat==5?MAX(0,time-RadiusNuxPromptSubmitTime())/RadiusNuxPlaybackRate:beat==6?MIN(7.6,(time+1.3)/RadiusNuxPlaybackRate):7.6),
      @"reveal":@(reduceMotion?1:MAX(0,MIN(1,fmod(MAX(0,time-RadiusNuxResponseStart),0.15*RadiusNuxPlaybackRate)/(RadiusInteractionDuration*RadiusNuxPlaybackRate)))),
      // Fold completed work before text begins, never underneath the answer.
      @"open":@(reduceMotion||beat>6?0:beat<6?1:1-MAX(0,MIN(1,(time-RadiusNuxResponseStart+RadiusInteractionDuration*RadiusNuxPlaybackRate)/(RadiusInteractionDuration*RadiusNuxPlaybackRate))))},
    @"folderEntrance":@(beat==2&&visual==6&&!reduceMotion?MAX(0,MIN(1,(time-2.6)/(RadiusInteractionDuration*RadiusNuxPlaybackRate))):1),
    @"showPage":@(beat!=0||navigationTime>=RadiusNuxSearchLoadingDuration),
    @"searchLoading":@(loading),@"loadingProgress":@(loading?1-pow(1-progress,2):0),@"loadingOpacity":@(loading?1-reveal:0),
    @"prepareChat":@(beat>=4),@"prepareTerminal":@(beat>=7),
    // Fractional progress reveals characters within each word on the same
    // clock. No independent stream-drain timer survives Pause or Back.
    @"responseWords":beat==6&&!reduceMotion?@(MAX(0,(time-RadiusNuxResponseStart)/(0.15*RadiusNuxPlaybackRate))):NSNull.null,
    @"projectOpen":@(!research&&(beat>=4||(beat==3&&visual==7))),
    // Deliberately slowed gesture demonstration, not a UI transition delay.
    @"spaceGesture":@(beat==12&&!reduceMotion&&time>=1.3&&time<RadiusNuxSpaceSwipeStart+RadiusNuxSpaceSwipeDuration),
    @"spaceGestureProgress":@(MAX(0,MIN(1,(time-RadiusNuxSpaceSwipeStart)/RadiusNuxSpaceSwipeDuration))),
    @"spaceSwipe":@(beat==12&&!reduceMotion?MAX(0,MIN(1,(time-RadiusNuxSpaceSwipeStart)/RadiusNuxSpaceSwipeDuration)):1),
    @"research":@(research),@"draft":draft?:NSNull.null,@"keys":keys,@"caption":caption,
    @"shortcuts":shortcuts,
    @"keyGlow":@(RadiusNuxKeyGlowProgress(time,pressedAt,reduceMotion)),
    @"pressAmount":@(RadiusNuxKeyPressAmount(time,pressedAt,reduceMotion)),
    @"pressed":@(RadiusNuxKeyIsPressed(time,pressedAt,reduceMotion))};
}

// Passive keycaps, not buttons. The actual Pause/Skip controls retain focus.
@interface RadiusNuxKeycapStrip : FlippedView
@property(nonatomic,copy) NSDictionary* cue;
@property(nonatomic) BOOL hidesCaption;
- (void)showCue:(NSDictionary*)cue;
@end
@implementation RadiusNuxKeycapStrip
- (BOOL)acceptsFirstResponder{return NO;}
- (NSView*)hitTest:(NSPoint)point{return nil;}
- (void)showCue:(NSDictionary*)cue {
  NSDictionary* display=@{@"shortcuts":cue[@"shortcuts"]?:@[],@"caption":cue[@"caption"]?:@"",@"pressed":cue[@"pressed"]?:@NO,@"pressAmount":cue[@"pressAmount"]?:@0,@"keyGlow":cue[@"keyGlow"]?:@(-1)};
  if([_cue isEqual:display])return;
  _cue=display;self.needsDisplay=YES;
  self.accessibilityElement=YES;self.accessibilityRole=NSAccessibilityImageRole;
  NSDictionary* names=@{@"⌘":@"Command",@"⌃":@"Control",@"⌥":@"Option",@"→":@"Right arrow",@"←":@"Left arrow",@"⇧":@"Shift",@"⇥":@"Tab",@"↵":@"Return",@"↓":@"Down arrow",@"space":@"Space"};
  NSMutableArray* sequence=[NSMutableArray array];
  for(NSArray* shortcut in display[@"shortcuts"]){
    NSMutableArray* spoken=[NSMutableArray array];for(NSString* key in shortcut)[spoken addObject:names[key]?:key];
    [sequence addObject:[spoken componentsJoinedByString:@" + "]];
  }
  self.accessibilityLabel=sequence.count?[NSString stringWithFormat:@"%@: %@",display[@"caption"],[sequence componentsJoinedByString:@", then "]]:display[@"caption"];
}
- (void)drawRect:(NSRect)dirty {
  NSArray* shortcuts=self.cue[@"shortcuts"]?:@[];
  CGFloat total=0;for(NSArray* keys in shortcuts){for(NSString* key in keys)total+=([key isEqual:@"↵"]?120:48)+8;total-=8;}
  if(shortcuts.count>1)total+=(shortcuts.count-1)*32;
  CGFloat x=(NSWidth(self.bounds)-total)/2;
  // Paint the light before every key face, so adjacent keys occlude it too.
  CGFloat glowX=x;
  double glow=[self.cue[@"keyGlow"]doubleValue];
  BOOL reduced=NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion;
  for(NSUInteger index=0;index<shortcuts.count;index++){
    if(index)glowX+=32;
    for(NSString* key in shortcuts[index]){
      CGFloat w=[key isEqual:@"↵"]?120:48;
      if(index==shortcuts.count-1&&glow>=0){
        CGFloat expansion=reduced?0:glow;
        CGFloat opacity=reduced?0.16:0.42*(1-glow);
        NSGradient* light=[[NSGradient alloc]initWithColors:@[[NSColor.systemBlueColor colorWithAlphaComponent:opacity],
          [NSColor.systemBlueColor colorWithAlphaComponent:0]]];
        NSRect halo=NSMakeRect(glowX-8-12*expansion,34-4*expansion,w+16+24*expansion,28+8*expansion);
        [light drawInBezierPath:[NSBezierPath bezierPathWithOvalInRect:halo] relativeCenterPosition:NSZeroPoint];
      }
      glowX+=w+8;
    }
    glowX-=8;
  }
  for(NSUInteger index=0;index<shortcuts.count;index++){
    NSArray* keys=shortcuts[index];
    CGFloat pressAmount=!reduced&&index==shortcuts.count-1?[self.cue[@"pressAmount"]doubleValue]:0;
    if(index){
      [@"→" drawAtPoint:NSMakePoint(x+7,13) withAttributes:@{NSFontAttributeName:[NSFont systemFontOfSize:18],NSForegroundColorAttributeName:NSColor.secondaryLabelColor}];x+=32;
    }
    for(NSString* key in keys){
      CGFloat w=[key isEqual:@"↵"]?120:48,y=4+3*pressAmount;
      NSRect rect=NSMakeRect(x,y,w,44);
      [[NSColor.labelColor colorWithAlphaComponent:0.13]setFill];
      [[NSBezierPath bezierPathWithRoundedRect:NSOffsetRect(rect,0,3) xRadius:7 yRadius:7]fill];
      [NSColor.controlBackgroundColor setFill];
      NSBezierPath* face=[NSBezierPath bezierPathWithRoundedRect:rect xRadius:7 yRadius:7];[face fill];
      if(pressAmount>0){[[NSColor.systemBlueColor colorWithAlphaComponent:0.16*pressAmount]setFill];[face fill];}
      [[NSColor.labelColor colorWithAlphaComponent:0.14+0.14*pressAmount]setStroke];face.lineWidth=1;[face stroke];
      NSFont* font=[NSFont systemFontOfSize:23 weight:NSFontWeightMedium];
      NSDictionary* attributes=@{NSFontAttributeName:font,NSForegroundColorAttributeName:NSColor.labelColor};
      NSString* label=[key isEqual:@"↵"]?@"Return ↵":key;
      NSSize size=[label sizeWithAttributes:attributes];
      [label drawAtPoint:NSMakePoint(x+(w-size.width)/2,y+(44-size.height)/2) withAttributes:attributes];x+=w+8;
    }
    x-=8;
  }
  if(self.hidesCaption)return;
  NSString* caption=self.cue[@"caption"]?:@"";
  NSMutableParagraphStyle* paragraph=[NSMutableParagraphStyle new];paragraph.alignment=NSTextAlignmentCenter;
  [caption drawInRect:NSMakeRect(0,shortcuts.count?58:20,NSWidth(self.bounds),20) withAttributes:@{
    NSFontAttributeName:[NSFont systemFontOfSize:12 weight:NSFontWeightMedium],
    NSForegroundColorAttributeName:NSColor.secondaryLabelColor,NSParagraphStyleAttributeName:paragraph}];
}
- (void)viewDidChangeEffectiveAppearance{[super viewDidChangeEffectiveAppearance];self.needsDisplay=YES;}
@end
