// Included inside RadiusNuxWindowController's implementation, after the shared
// Settings onboarding primitives. Rendering reads metadata only; authentication,
// default-browser changes and stamp actions retain their existing targets.
//
// Adblock was removed from NUX. The old renderer redirects without applying a
// preference; normal Settings blocking controls remain available.

- (void)clearSettingsFinishOverlays {
  [self hideSkipSubscriptionConfirmationAnimated:NO];
  [self.apiKeyOverlay removeFromSuperview];
  self.apiKeyOverlay = nil;
  self.apiKeyModal = nil;
  self.apiKeyField = nil;
  self.apiKeyErrorLabel = nil;
  [self hideSubscriptionDeviceCodeModalAnimated:NO];
}

- (FlippedView*)settingsFinishContentForPage:(RadiusSettingsOnboardingPage*)page
                                    height:(CGFloat)height
                                    symbol:(NSString*)symbol {
  [page setDocumentHeight:height + 16];
  FlippedView* content = [[FlippedView alloc] initWithFrame:
    RadiusOnboardingCenteredBodyFrame(page, 520, height)];
  content.autoresizingMask = NSViewMinXMargin | NSViewMaxXMargin;
  [page.body addSubview:content];
  if (symbol.length > 0) {
    NSImageView* icon = [[NSImageView alloc] initWithFrame:
      NSMakeRect(floor((NSWidth(content.bounds) - 48) / 2), 0, 48, 48)];
    icon.image = [NSImage imageWithSystemSymbolName:symbol accessibilityDescription:nil];
    icon.contentTintColor = NSColor.secondaryLabelColor;
    icon.imageScaling = NSImageScaleProportionallyUpOrDown;
    icon.accessibilityElement = NO;
    icon.autoresizingMask = NSViewMinXMargin | NSViewMaxXMargin;
    [content addSubview:icon];
  }
  return content;
}

- (void)renderSettingsSubscriptionScene {
  self.subscriptionSceneReached = YES;
  [self clearSettingsFinishOverlays];
  self.harnessConnectionBusy = NO;
  FlippedView* scene = [self sceneContainerForPhase:@"subscription" animated:[self shouldAnimateToPhase:@"subscription"] direction:1 resetTimers:YES];
  RadiusSettingsOnboardingPage* page = [[RadiusSettingsOnboardingPage alloc] initWithFrame:scene.bounds
    title:@"Connect your agent." subtitle:@"Use your own account, or connect with an API key." step:2 total:8];
  [scene addSubview:page];
  self.subscriptionHeadingLabel = page.subtitleLabel;
  NSArray* providers = [self agentHarnesses];
  CGFloat width = MIN(880,NSWidth(page.body.bounds)-40);
  NSUInteger columns = MAX(1,MIN((NSUInteger)5,providers.count));
  CGFloat tile = MIN(172,width/columns);
  CGFloat height = MAX(200,ceil((double)providers.count/columns)*176+52);
  [page setDocumentHeight:height+16];
  FlippedView* choices = [[FlippedView alloc] initWithFrame:RadiusOnboardingCenteredBodyFrame(page,width,height)];
  choices.autoresizingMask = NSViewMinXMargin | NSViewMaxXMargin;[page.body addSubview:choices];
  self.subscriptionOptionButtons = [NSMutableDictionary dictionary];
  NSUInteger index=0;
  for(NSDictionary* provider in providers) {
    NSString* identity=NativeString(provider[@"id"],@"");if(!identity.length||self.subscriptionOptionButtons[identity])continue;
    NSUInteger rowCount=MIN(columns,providers.count-(index/columns)*columns);
    CGFloat x=(width-rowCount*tile)/2+(index%columns)*tile;
    RadiusSettingsOnboardingChoice* option=[[RadiusSettingsOnboardingChoice alloc] initWithFrame:NSMakeRect(x,(index/columns)*176,tile,160)];
    option.title=NativeString(provider[@"label"],@"Agent");
    option.detail=[self isSubscriptionProviderAuthenticated:identity]?@"Connected":@"Not connected";
    option.connected=[self isSubscriptionProviderAuthenticated:identity];
    option.animatesAgentSelection=YES;
    option.previewImage=AgentLogoImage(NativeString(provider[@"logo"],identity));
    if(!option.previewImage)option.previewImage=[NSImage imageWithSystemSymbolName:@"terminal" accessibilityDescription:nil];
    option.identifier=identity;option.target=self;option.action=@selector(connectSubscriptionProvider:);
    option.accessibilityRole=NSAccessibilityRadioButtonRole;option.accessibilityLabel=[NSString stringWithFormat:@"%@, %@",option.title,option.detail];
    [choices addSubview:option];self.subscriptionOptionButtons[identity]=option;index++;
  }
  self.subscriptionDetailLabel=RadiusOnboardingLabel(@"",NSMakeRect(0,height-34,width,34),NO);
  self.subscriptionDetailLabel.alignment=NSTextAlignmentCenter;[choices addSubview:self.subscriptionDetailLabel];
  if(index==0)self.subscriptionDetailLabel.stringValue=@"No agents are available. You can connect one later in Settings.";
  self.subscriptionNextButton=RadiusOnboardingAction(@"Continue",self,@selector(connectSelectedSubscriptionProvider:),YES);
  [page placePrimaryButton:self.subscriptionNextButton secondaryButton:RadiusOnboardingAction(@"Later",self,@selector(skipSubscription:),NO)];
  NSString* selected=self.selectedSubscriptionProvider;
  if(!self.subscriptionOptionButtons[selected]) {
    selected=@"";
    for(NSDictionary* p in providers) if([self isSubscriptionProviderAuthenticated:NativeString(p[@"id"],@"")]) {selected=p[@"id"];break;}
    if(!selected.length)selected=NativeString([providers.firstObject objectForKey:@"id"],@"");
  }
  [self selectSubscriptionProviderId:selected];
  [self addBottomNavigationToScene:scene];
  if(self.subscriptionDeviceCode.length)[self showSubscriptionDeviceCodeModalAnimated:NO];
}

- (void)renderSettingsPrivacyScene {
  // Compatibility for an old replay/restored phase; do not render or apply Adblock.
  [self renderSettingsDefaultBrowserScene];
}

- (void)renderSettingsDefaultBrowserScene {
  [self clearSettingsFinishOverlays];
  FlippedView* scene = [self sceneContainerForPhase:@"default-browser"
    animated:[self shouldAnimateToPhase:@"default-browser"] direction:1 resetTimers:YES];
  RadiusSettingsOnboardingPage* page = [[RadiusSettingsOnboardingPage alloc]
    initWithFrame:scene.bounds title:@"Open your links in Radius"
    subtitle:@"Make Radius your default, and links from Mail, Messages, and Slack open here."
    step:6 total:8];
  page.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
  [scene addSubview:page];
  page.browserFocusedLayout=YES;
  RadiusNuxExternalLinksPreview* preview=[[RadiusNuxExternalLinksPreview alloc]initWithFrame:NSZeroRect];
  page.browserPreview=preview;[page.body addSubview:preview];[page layout];
  self.defaultBrowserOptionButtons = nil;
  // Return always means Make Default, independent of any older saved toggle.
  self.selectedDefaultBrowserChoice=@"yes";
  self.defaultBrowserNextButton = RadiusOnboardingAction(@"Make Default", self, @selector(makeDefaultAndOpenRadius:), YES);
  self.defaultBrowserNextButton.identifier=@"nux-make-default";
  RadiusSettingsActionButton* notNow=RadiusOnboardingAction(@"Not Now",self,@selector(openRadiusWithoutDefault:),NO);
  notNow.identifier=@"nux-default-not-now";notNow.plain=YES;
  [page placePrimaryButton:self.defaultBrowserNextButton secondaryButton:notNow];
  [self addBottomNavigationToScene:scene];
}

- (void)makeDefaultAndOpenRadius:(id)sender {
  self.selectedDefaultBrowserChoice=@"yes";
  [self confirmDefaultBrowserChoice:sender];
}

- (void)openRadiusWithoutDefault:(id)sender {
  self.selectedDefaultBrowserChoice=@"no";
  [self confirmDefaultBrowserChoice:sender];
}

- (void)renderSettingsStampScene {
  // Old replay/restored phases land on the final choice, never a separate page.
  [self renderSettingsDefaultBrowserScene];
}
