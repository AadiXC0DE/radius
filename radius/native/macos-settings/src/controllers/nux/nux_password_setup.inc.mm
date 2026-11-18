// Apple Passwords -> canonical Radius import presentation. The shipped engine
// cannot import into that vault: never collect an export or offer a provider choice.
- (NSString*)passwordSetupText:(id)value limit:(NSUInteger)limit {
  NSString* text = [value isKindOfClass:NSString.class] ? value : @"";
  return text.length > limit ? [text substringToIndex:limit] : text;
}

- (void)emitPasswordSetupOperation:(NSString*)operation {
  NSDictionary* snapshot = NativeDictionary(DictionaryValue(self.configuration, @"passwordSetup"));
  NSString* sessionId = [self passwordSetupText:snapshot[@"sessionId"] limit:128];
  if (sessionId.length == 0) return;
  EmitNuxActionPayload(@{@"type" : @"password-setup", @"sessionId" : sessionId, @"operation" : operation});
}

- (void)performPasswordSetupAction:(NSButton*)sender {
  if(!RadiusNuxApplePasswordsEnabled())return;
  if (!sender.enabled || ![self.phase isEqualToString:@"password-setup"]) return;
  NSDictionary* payload = objc_getAssociatedObject(sender, (const void*)@selector(performPasswordSetupAction:));
  NSDictionary* snapshot = NativeDictionary(DictionaryValue(self.configuration, @"passwordSetup"));
  if (![payload isKindOfClass:NSDictionary.class] || ![payload[@"sessionId"] isEqual:snapshot[@"sessionId"]]) return;
  EmitNuxActionPayload(payload);
}

- (void)renderPasswordSetupScene {
  if(!RadiusNuxApplePasswordsEnabled()){[self renderDefaultBrowserScene];return;}
  NSDictionary* snapshot = NativeDictionary(DictionaryValue(self.configuration, @"passwordSetup"));
  NSString* sessionId = [self passwordSetupText:snapshot[@"sessionId"] limit:128];
  BOOL summary = [snapshot[@"view"] isEqual:@"import-summary"];
  BOOL busy = [snapshot[@"busy"] boolValue];
  BOOL canContinue = [snapshot[@"canContinue"] boolValue];
  NSString* focusedId = [self.panel.firstResponder isKindOfClass:NSView.class] ? [(NSView*)self.panel.firstResponder identifier] : nil;
  RadiusSettingsOnboardingPage* page = [self settingsPageForPhase:@"password-setup"
      title:summary ? @"Import results" : @"Import from Apple Passwords"
      subtitle:summary ? @"Here’s what was imported." : @"Apple Passwords → Radius Passwords"
      step:5];
  self.panel.delegate = self; self.embeddedImportContentView = nil; self.passwordSetupNextButton = nil;
  NSMutableArray<NSButton*>* controls = [NSMutableArray array];
  NSButton* (^button)(NSString*,NSString*,BOOL) = ^NSButton*(NSString* title,NSString* operation,BOOL prominent) {
    RadiusSettingsActionButton* control = RadiusOnboardingAction(title,self,@selector(performPasswordSetupAction:),prominent);
    control.identifier = [@"nux-password-" stringByAppendingString:operation];
    control.enabled = !busy && sessionId.length > 0;
    objc_setAssociatedObject(control,(const void*)@selector(performPasswordSetupAction:),
      @{@"type":@"password-setup",@"operation":operation,@"sessionId":sessionId},OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    [controls addObject:control]; return control;
  };
  if (summary) {
    NSRect frame = RadiusOnboardingCenteredBodyFrame(page,640,MIN(380,NSHeight(page.body.bounds)-16));
    RadiusSettingsGroupView* group = RadiusSettingsGroup(frame,YES); [page.body addSubview:group];
    NSScrollView* scroll = [[NSScrollView alloc] initWithFrame:NSInsetRect(group.bounds,20,20)];
    scroll.hasVerticalScroller=YES; scroll.autohidesScrollers=YES; scroll.drawsBackground=NO;
    NSTextView* detail = [[NSTextView alloc] initWithFrame:scroll.contentView.bounds];
    detail.editable=NO; detail.selectable=YES; detail.drawsBackground=NO;
    detail.font=[NSFont systemFontOfSize:13]; detail.textColor=NSColor.labelColor;
    NSDictionary* result=NativeDictionary(snapshot[@"importSummary"]);
    detail.string=[NSString stringWithFormat:@"%@\n\n%@",[self passwordSetupText:result[@"message"] limit:160],[self passwordSetupText:result[@"detail"] limit:6000]];
    detail.verticallyResizable=YES; detail.textContainer.widthTracksTextView=YES; detail.autoresizingMask=NSViewWidthSizable;
    detail.accessibilityLabel=@"Browser import results"; scroll.documentView=detail; [group addSubview:scroll];
    self.passwordSetupNextButton=button(@"Continue to passwords",@"show-choices",YES);
    [page placePrimaryButton:self.passwordSetupNextButton secondaryButton:nil];
  } else {
    // Focused single-app composition using Settings' actual groups and rows.
    // Only layout is borrowed: the unavailable importer cannot promise fill,
    // verification codes, provider connection, or agent access.
    CGFloat available=MAX(0,NSWidth(page.body.bounds)-RadiusSettingsPageInset*2);
    BOOL stacked=available<480;
    CGFloat compositionWidth=MIN(568,available),iconColumn=144,gap=32,rowHeight=48;
    CGFloat cardWidth=stacked?compositionWidth:MAX(0,compositionWidth-iconColumn-gap);
    CGFloat cardY=stacked?188:12,compositionHeight=stacked?332:172;
    NSRect frame=RadiusOnboardingCenteredBodyFrame(page,compositionWidth,compositionHeight);
    FlippedView* composition=[[FlippedView alloc] initWithFrame:frame];
    composition.identifier=@"nux-apple-import-composition"; [page.body addSubview:composition];
    CGFloat iconX=stacked?floor((compositionWidth-iconColumn)/2):0;

    // This reads the system application's icon only. Never launch Passwords or
    // inspect its container, Keychain, database, or user-selected files.
    NSString* applicationPath=@"/System/Applications/Passwords.app";
    BOOL hasAppleApp=[NSFileManager.defaultManager fileExistsAtPath:applicationPath];
    NSImage* applicationIcon=hasAppleApp?[NSWorkspace.sharedWorkspace iconForFile:applicationPath]:nil;
    NSImageView* icon=[[NSImageView alloc] initWithFrame:NSMakeRect(iconX+24,8,96,96)];
    icon.identifier=@"nux-apple-passwords-icon";
    icon.image=applicationIcon?:[NSImage imageWithSystemSymbolName:@"key.fill" accessibilityDescription:nil];
    if(!applicationIcon)icon.contentTintColor=NSColor.secondaryLabelColor;
    icon.imageScaling=NSImageScaleProportionallyUpOrDown;icon.accessibilityLabel=@"Apple Passwords";
    [composition addSubview:icon];
    NSTextField* name=RadiusOnboardingLabel(@"Apple Passwords",NSMakeRect(iconX,120,iconColumn,22),NO);
    name.identifier=@"nux-apple-passwords-name";name.font=[NSFont systemFontOfSize:13 weight:NSFontWeightSemibold];
    name.textColor=NSColor.labelColor;name.alignment=NSTextAlignmentCenter;[composition addSubview:name];
    NSTextField* caption=RadiusOnboardingLabel(hasAppleApp?@"On this Mac":@"Password source",NSMakeRect(iconX,143,iconColumn,20),NO);
    caption.alignment=NSTextAlignmentCenter;caption.font=[NSFont systemFontOfSize:12];[composition addSubview:caption];

    RadiusSettingsGroupView* card=RadiusSettingsGroup(NSMakeRect(stacked?0:iconColumn+gap,cardY,cardWidth,rowHeight*3),YES);
    card.identifier=@"nux-apple-import-unavailable";[composition addSubview:card];
    // Fixed fail-closed details: metadata cannot turn this into an enabled offer.
    NSArray<NSString*>* details=@[@"Import into Radius Passwords isn’t available in this build.",
      @"Your passwords stay in Apple Passwords.",@"No export is needed."];
    NSArray<NSString*>* symbols=@[@"square.and.arrow.down",@"lock",@"doc"];
    for(NSUInteger i=0;i<details.count;i++){
      RadiusSettingsRowView* row=[[RadiusSettingsRowView alloc] initWithFrame:NSMakeRect(0,i*rowHeight,cardWidth,rowHeight)];
      row.identifier=[NSString stringWithFormat:@"nux-apple-import-detail-%lu",(unsigned long)i];
      NSImageView* symbol=[[NSImageView alloc] initWithFrame:NSMakeRect(14,15,18,18)];
      symbol.image=[NSImage imageWithSystemSymbolName:symbols[i] accessibilityDescription:nil];
      symbol.contentTintColor=NSColor.secondaryLabelColor;symbol.imageScaling=NSImageScaleProportionallyUpOrDown;
      symbol.accessibilityElement=NO;[row addSubview:symbol];
      CGFloat labelWidth=MAX(0,cardWidth-60);
      CGFloat measured=ceil([details[i] boundingRectWithSize:NSMakeSize(labelWidth,CGFLOAT_MAX)
        options:NSStringDrawingUsesLineFragmentOrigin attributes:@{NSFontAttributeName:[NSFont systemFontOfSize:13]}].size.height);
      CGFloat labelHeight=MIN(rowHeight-12,MAX(18,measured));
      NSTextField* label=RadiusOnboardingLabel(details[i],NSMakeRect(44,floor((rowHeight-labelHeight)/2),labelWidth,labelHeight),NO);
      label.textColor=NSColor.labelColor;
      if(i==0)label.identifier=@"nux-apple-import-status";
      [row addSubview:label];[card addSubview:row];
      if(i+1<details.count)[card addSubview:[[RadiusSettingsDividerView alloc] initWithFrame:NSMakeRect(14,(i+1)*rowHeight-1,MAX(0,cardWidth-28),1)]];
    }
    NSTextField* error=RadiusOnboardingLabel([self passwordSetupText:snapshot[@"error"] limit:300],
      NSMakeRect(frame.origin.x,NSMaxY(frame)+12,frame.size.width,64),NO);
    error.identifier=@"nux-password-error"; error.textColor=NSColor.systemRedColor;
    error.alignment=NSTextAlignmentCenter; error.accessibilityLabel=@"Password import error"; [page.body addSubview:error];
    [page setDocumentHeight:NSMaxY(frame)+88];

    RadiusSettingsNavigationButton* back=[RadiusSettingsNavigationButton buttonWithTitle:@"" target:self action:@selector(performPasswordSetupAction:)];
    back.identifier=@"nux-password-back"; back.accessibilityLabel=@"Back"; back.enabled=!busy&&sessionId.length>0;
    objc_setAssociatedObject(back,(const void*)@selector(performPasswordSetupAction:),
      @{@"type":@"password-setup",@"operation":@"back",@"sessionId":sessionId},OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    back.frame=NSMakeRect(20,NSHeight(self.currentSceneContainer.bounds)-50,36,36); back.autoresizingMask=NSViewMinYMargin;
    [self.currentSceneContainer addSubview:back]; [controls addObject:back]; self.navigationBackButton=back;

    self.passwordSetupNextButton=button(busy?@"Continuing…":@"Skip",@"skip",YES);
    self.passwordSetupNextButton.enabled=!busy&&canContinue&&sessionId.length>0;
    [page placePrimaryButton:self.passwordSetupNextButton secondaryButton:nil];
  }
  self.passwordSetupNextButton.keyEquivalent=@"\r";
  self.navigationForwardButton=nil;
  if (summary) [self addBottomNavigationToScene:self.currentSceneContainer];
  for (NSUInteger i=0;i<controls.count;i++) {
    controls[i].nextKeyView=controls[(i+1)%controls.count];
    if (controls[i].enabled && focusedId.length && [controls[i].identifier isEqual:focusedId]) [self.panel makeFirstResponder:controls[i]];
  }
}
