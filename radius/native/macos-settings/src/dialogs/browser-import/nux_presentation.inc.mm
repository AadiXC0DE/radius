// Dedicated onboarding presentation. The existing helper owns all selection,
// permission and completion contracts. No discovery or provider access here.
- (RadiusSettingsOnboardingPage*)nuxPageInView:(NSView*)parent title:(NSString*)title subtitle:(NSString*)subtitle {
  RadiusSettingsOnboardingPage* page = [[RadiusSettingsOnboardingPage alloc]
    initWithFrame:parent.bounds title:title subtitle:subtitle step:3 total:8];
  // This is setup progress, not the import transfer activity. Settings reuses
  // these pages without entering the global onboarding lifecycle.
  page.progress.hidden = self.embeddedInNux && RadiusNuxWindowController.sharedController.browserHost.settingsImport;
  [parent addSubview:page];
  return page;
}

- (NSArray<NSView*>*)installNuxSourceInView:(FlippedView*)parent browserCards:(NSArray*)cards warnings:(NSArray*)warnings targetAppName:(NSString*)name {
  self.targetAppName = name.length ? name : @"Radius";
  RadiusSettingsOnboardingPage* page = [self nuxPageInView:parent title:@"Bring your browser" subtitle:@"Import your browser, then choose which spaces to keep.\nmacOS may ask to unlock your saved logins in a system prompt."];
  self.nuxSourcePage = page;
  NSMutableArray<NSView*>* keys = [NSMutableArray array];
  CGFloat width = MIN(1040, MAX(0, NSWidth(page.body.bounds) - 40));
  NSUInteger columns = MAX(1, MIN(8, (NSUInteger)floor((width + 12) / 124)));
  CGFloat tileWidth = (width - (columns - 1) * 12) / columns;
  NSUInteger rows = (cards.count + columns - 1) / columns;
  // Discovery diagnostics can describe unrelated, inaccessible browsers. Keep
  // them out of onboarding; selected-browser permission flows remain explicit.
  CGFloat height = cards.count ? rows * 168 : 96;
  [page setDocumentHeight:height + 16];
  FlippedView* content = [[FlippedView alloc] initWithFrame:RadiusOnboardingCenteredBodyFrame(page, width, height)];
  content.autoresizingMask = NSViewMinXMargin | NSViewMaxXMargin;
  [page.body addSubview:content];
  if (!cards.count) {
    NSTextField* empty = RadiusOnboardingLabel(@"No browser profiles found. Try again or import later in Settings.", NSMakeRect(0, 0, width, 48), NO);
    empty.alignment = NSTextAlignmentCenter; [content addSubview:empty];
    NSButton* retry = RadiusOnboardingAction(@"Try Again", self, @selector(rediscover:), NO);
    retry.frame = NSMakeRect((width-100)/2, 54, 100, 32); [content addSubview:retry]; [keys addObject:retry];
  }
  for (NSUInteger index = 0; index < cards.count; index++) {
    NSDictionary* data = cards[index];
    NSString* browserName = NativeString(DictionaryValue(data, @"browserName"), @"Browser");
    NSString* browserId = NativeString(DictionaryValue(data, @"browser"), @"");
    if (!browserId.length) browserId = [[browserName lowercaseString] stringByReplacingOccurrencesOfString:@" " withString:@"-"];
    NSString* iconPath = NativeString(DictionaryValue(data, @"iconImagePath"), @"");
    NSUInteger rowCount = MIN(columns, cards.count - (index / columns) * columns);
    CGFloat inset = (width - rowCount*tileWidth - (rowCount-1)*12)/2;
    RadiusSettingsOnboardingChoice* choice = [[RadiusSettingsOnboardingChoice alloc] initWithFrame:NSMakeRect(inset+(index%columns)*(tileWidth+12), (index/columns)*168, tileWidth, 156)];
    choice.detail = @"";
    choice.title = browserName; choice.accessibilityLabel = [NSString stringWithFormat:@"Import from %@", browserName];
    choice.previewImage = iconPath.length ? [[NSImage alloc] initWithContentsOfFile:iconPath] : nil;
    if (!choice.previewImage) choice.previewImage = RadiusSettingsControlImage([NSImage imageWithSystemSymbolName:@"globe" accessibilityDescription:nil], NSColor.secondaryLabelColor);
    choice.target = self; choice.action = @selector(toggleBrowserSelection:); [choice setButtonType:NSButtonTypeMomentaryChange];
    [content addSubview:choice]; [keys addObject:choice];
    [self registerBrowserCard:choice selectorRing:nil selectorDot:nil profileButton:nil browserId:browserId browserName:browserName
      profileUnit:[browserId isEqual:@"arc"] ? @"space" : @"profile"
      profiles:NativeArray(DictionaryValue(data, @"profiles")) ?: @[] importItems:NativeArray(DictionaryValue(data, @"importItems")) ?: @[]
      iconPath:iconPath profileCount:[DictionaryValue(data, @"profileCount") respondsToSelector:@selector(integerValue)] ? [DictionaryValue(data, @"profileCount") integerValue] : 0];
  }
  self.nuxSourceDetails = nil;
  self.nuxProfileButton = nil;
  NSButton* fresh = RadiusOnboardingAction(@"Start Fresh", self, @selector(nuxStartFresh:), NO);
  self.nextButton = RadiusOnboardingAction(@"Import", self, @selector(continueNuxSource:), YES);
  [page placePrimaryButton:self.nextButton secondaryButton:fresh];
  [keys addObject:fresh]; [keys addObject:self.nextButton];
  for (NSUInteger index = 0; index < keys.count; index++) keys[index].nextKeyView = keys[(index+1)%keys.count];
  parent.nextKeyView = keys.firstObject; [self updateNextButtonState];
  return keys;
}

- (void)nuxStartFresh:(id)sender {
  if (![self nuxSourceControlsAreCurrent]) return;
  // The confirmed-empty contract skips browser import, not password setup.
  [self setBrowserId:kBrowserImportManualPasswordsChoiceId selected:YES];
  [self next:sender];
}

- (BOOL)nuxSourceControlsAreCurrent {
  return !self.nuxImportRequested && (!self.currentImportStepContent || self.currentImportStepContent==self.sourceContent) &&
    (!self.profileSelectionOverlay || self.profileSelectionOverlay.hidden);
}
- (void)continueNuxSource:(id)sender {
  if(!self.embeddedInNux||sender!=self.nextButton||![self nuxSourceControlsAreCurrent])return;
  [self next:sender];
}

- (void)updateNuxSourceDetails {
  if (!self.nuxSourcePage) return;
  self.nextButton.title = @"Import";
  self.nextButton.accessibilityLabel = self.nextButton.title; [self.nuxSourcePage layout];
}

- (RadiusNuxImportInstructionContent*)installNuxPromptOnPage:(RadiusSettingsOnboardingPage*)page folderAccess:(BOOL)folderAccess {
  RadiusNuxImportInstructionContent* content=RadiusNuxInstallImportInstructionContent(page);
  content.centeredPrompt=YES;
  RadiusNuxLoadExistingPreview();
  content.promptSize=folderAccess?NSMakeSize(826,402):NSMakeSize(640,268);
  Class promptClass=NSClassFromString(folderAccess?@"RadiusNuxFolderAccessPromptView":@"RadiusNuxKeychainPromptView");
  if(promptClass&&[promptClass isSubclassOfClass:NSView.class])
    content.illustration=[[promptClass alloc] initWithFrame:NSMakeRect(0,0,640,320)];
  else content.illustration=RadiusOnboardingLabel(@"System prompt illustration unavailable",NSZeroRect,NO);
  [content addSubview:content.illustration];[content layout];
  return content;
}

- (RadiusNuxImportInstructionContent*)installNuxAccessPromptOnPage:(RadiusSettingsOnboardingPage*)page {
  return [self installNuxPromptOnPage:page folderAccess:NO];
}

- (void)showNuxKeychainPreparation {
  if(!self.embeddedInNux||!self.passwordContent)return;
  self.nuxImportRequested=YES;
  [self.importFlowView stopAnimation];
  [self hideImportOverlay:self.profileSelectionOverlay modal:nil animated:NO completion:nil];
  for(NSView* child in self.passwordContent.subviews.copy)[child removeFromSuperview];
  self.nuxPasswordPage=[self nuxPageInView:self.passwordContent title:@"Bring your sign-ins with you"
    subtitle:@"macOS may ask to unlock Chrome’s encrypted data. Enter your login keychain password\nin the system prompt, then choose Allow. This illustration is only an example."];
  self.nuxPasswordPage.identifier=@"nux-keychain-preparation-page";
  [self installNuxAccessPromptOnPage:self.nuxPasswordPage];
  // The importer awaits the real OS prompt asynchronously; this page collects no credentials.
  self.nuxPasswordButton=nil;self.nuxPasswordBackButton=nil;
  [self showImportStepView:self.passwordContent direction:1 animated:NO];
  [self refreshEmbeddedNuxNavigation];
}

- (void)installNuxPasswordConsentInView:(FlippedView*)parent {
  if(!self.embeddedInNux||!parent)return;
  if(self.nuxPasswordPage.superview==parent)return;
  [self.nuxPasswordPage removeFromSuperview];
  RadiusSettingsOnboardingPage* page=[self nuxPageInView:parent title:@"Bring your browser with you"
    subtitle:@"Let’s bring your saved logins along. macOS may ask for your login keychain password.\nEnter it in that prompt, then choose Allow to continue."];
  self.nuxPasswordPage=page;page.identifier=@"nux-password-import-page";
  [self installNuxAccessPromptOnPage:page].identifier=@"nux-password-import-content";
  self.nuxPasswordButton=RadiusOnboardingAction(@"Import",self,@selector(confirmNuxPasswordImport:),YES);
  self.nuxPasswordButton.enabled=NO;
  [page placePrimaryButton:self.nuxPasswordButton secondaryButton:nil];
  self.nuxPasswordBackButton=[RadiusSettingsNavigationButton buttonWithTitle:@"" target:self action:@selector(nuxPasswordBack:)];
  self.nuxPasswordBackButton.frame=NSMakeRect(20,14,36,36);self.nuxPasswordBackButton.accessibilityLabel=@"Back";
  [page.footer addSubview:self.nuxPasswordBackButton];
  self.nuxPasswordBackButton.nextKeyView=self.nuxPasswordButton;self.nuxPasswordButton.nextKeyView=self.nuxPasswordBackButton;
  parent.nextKeyView=self.nuxPasswordButton;
}

- (BOOL)shouldShowNuxPasswordImportPage {
  if(!self.embeddedInNux||self.selectedBrowserIds.count!=1)return NO;
  NSString* browserId=self.selectedBrowserIds.firstObject;
  // Safari's export already contains its passwords; no Safe Storage prompt.
  if([browserId isEqual:@"safari"])return NO;
  for(NSDictionary* item in self.browserImportItems[browserId]){
    id required=DictionaryValue(item,@"requiresPasswordImport");
    if([required respondsToSelector:@selector(boolValue)]&&[required boolValue])return YES;
  }
  return NO;
}

- (void)showNuxPasswordImportScreen {
  if(!self.embeddedInNux||self.nuxImportRequested||![self shouldShowNuxPasswordImportPage]||
    !self.profileSelectionOverlay||self.profileSelectionOverlay.hidden||
    ![self.selectedBrowserIds.firstObject isEqual:self.profileSelectionBrowserId]||
    [self selectedProfileIdsForSelectedBrowsers].count==0)return;
  [self installNuxPasswordConsentInView:self.passwordContent];
  if(!self.nuxPasswordPage||!self.passwordContent)return;
  self.nuxPasswordBrowserId=self.selectedBrowserIds.firstObject;
  self.nuxPasswordSelectedProfileIds=[self selectedProfileIdsForSelectedBrowsers].copy;
  self.importPasswords=NO;self.nuxPasswordButton.enabled=YES;
  [self hideImportOverlay:self.profileSelectionOverlay modal:nil animated:NO completion:nil];
  [self showImportStepView:self.passwordContent direction:1 animated:YES];
  [self.passwordContent.window makeFirstResponder:self.nuxPasswordButton];
}

- (void)nuxPasswordBack:(id)sender {
  if(!self.embeddedInNux||self.nuxImportRequested||!self.passwordContent||
     self.currentImportStepContent!=self.passwordContent||self.passwordContent.hidden||
     (sender&&sender!=self.nuxPasswordBackButton))return;
  self.importPasswords=NO;self.nuxPasswordButton.enabled=NO;
  self.nuxPasswordBrowserId=nil;self.nuxPasswordSelectedProfileIds=nil;
  [self showImportStepView:self.sourceContent direction:-1 animated:YES];
  [self renderNuxProfileSelection:self.profileSelectionBrowserId];
  [self.sourceContent.window makeFirstResponder:self.nuxProfileDoneButton];
}

- (void)confirmNuxPasswordImport:(id)sender {
  if(!self.embeddedInNux||self.nuxImportRequested||sender!=self.nuxPasswordButton||!self.nuxPasswordButton.enabled||
     !self.passwordContent||self.currentImportStepContent!=self.passwordContent||self.passwordContent.hidden||
     !self.profileSelectionOverlay.hidden||![self shouldShowNuxPasswordImportPage]||
     ![self.selectedBrowserIds.firstObject isEqual:self.nuxPasswordBrowserId]||
     ![self.profileSelectionBrowserId isEqual:self.nuxPasswordBrowserId]||
     self.nuxPasswordSelectedProfileIds.count==0||
     ![[self selectedProfileIdsForSelectedBrowsers] isEqualToArray:self.nuxPasswordSelectedProfileIds])return;
  self.nuxImportRequested=YES;self.nuxPasswordButton.enabled=NO;self.nuxProfileDoneButton.enabled=NO;
  [self finishWithResponse:NSModalResponseOK panel:self.passwordContent.window closePanel:NO importPasswords:YES];
}

- (void)installNuxChromeAccessInView:(FlippedView*)parent retry:(BOOL)retry {
  RadiusSettingsOnboardingPage* page = [self nuxPageInView:parent title:@"Allow access to Chrome"
    subtitle:@"In the system dialog, keep the Chrome folder selected and click Allow Access.\nThis lets Radius read your browser data. No password is needed for this step."];
  page.identifier=@"nux-chrome-access-page";
  RadiusNuxImportInstructionContent* content=[self installNuxPromptOnPage:page folderAccess:YES];
  content.identifier=@"nux-chrome-access-content";
  self.chromeAccessErrorLabel=RadiusOnboardingLabel(retry?@"Chrome data is still unreadable. Try again or skip.":@"",NSZeroRect,NO);
  self.chromeAccessErrorLabel.textColor=NSColor.systemRedColor;
  self.chromeAccessErrorLabel.identifier=@"nux-chrome-access-error";
  content.errorLabel=self.chromeAccessErrorLabel;[content addSubview:content.errorLabel];
  [content layout];
  self.chromeAccessContinueButton = RadiusOnboardingAction(@"Allow Access", self, @selector(requestChromeAccess:), YES);
  NSButton* skip = RadiusOnboardingAction(@"Skip Importing", self, @selector(skipChromeImport:), NO);
  [page placePrimaryButton:self.chromeAccessContinueButton secondaryButton:skip];
  skip.nextKeyView = self.chromeAccessContinueButton; self.chromeAccessContinueButton.nextKeyView = skip;
  parent.nextKeyView=self.chromeAccessContinueButton;
}

- (void)installNuxSafariInView:(FlippedView*)parent {
  RadiusSettingsOnboardingPage* page = [self nuxPageInView:parent title:@"Import from Safari" subtitle:@"Export your data, then choose the ZIP file."];
  [page setDocumentHeight:408];
  RadiusNuxSafariContent* content=[[RadiusNuxSafariContent alloc] initWithFrame:NSMakeRect(24,0,MAX(0,NSWidth(page.body.bounds)-48),NSHeight(page.body.bounds))];
  content.identifier=@"nux-safari-content";
  content.autoresizingMask=NSViewWidthSizable|NSViewHeightSizable;[page.body addSubview:content];
  content.instructions=[[FlippedView alloc] initWithFrame:NSZeroRect];
  content.instructions.identifier=@"nux-safari-instructions";[content addSubview:content.instructions];
  FlippedView* steps=[[FlippedView alloc] initWithFrame:NSMakeRect(0,0,332,150)];
  content.steps=steps;[content.instructions addSubview:steps];
  [self addSafariStepToView:steps index:1 text:@"Open Safari." y:8];
  [self addSafariStepToView:steps index:2 text:@"File → Export Browsing Data to File…" y:50];
  [self addSafariStepToView:steps index:3 text:@"Save the ZIP, then choose or drop it below." y:98];
  SafariArchiveDropZoneView* drop=[[RadiusNuxSafariDropZone alloc] initWithFrame:NSZeroRect];
  drop.target=self;drop.chooseAction=@selector(safariChooseArchive:);drop.dropAction=@selector(safariArchiveDropped:);
  content.dropZone=drop;[content.instructions addSubview:drop];self.safariDropZone=drop;
  content.note=RadiusOnboardingLabel(@"Import includes saved passwords in the export.",NSZeroRect,NO);
  [content.instructions addSubview:content.note];
  content.illustration=RadiusSettingsGroup(NSZeroRect,YES);
  content.illustration.identifier=@"nux-safari-illustration-frame";
  content.illustration.wantsLayer=YES;content.illustration.layer.cornerRadius=RadiusSettingsGroupRadius;
  content.illustration.layer.borderWidth=0;
  content.illustration.layer.masksToBounds=YES;[content addSubview:content.illustration];
  content.artwork=[[RadiusNuxSafariArtwork alloc] initWithFrame:NSZeroRect];
  content.artwork.identifier=@"nux-safari-export-menu";
  [content.illustration addSubview:content.artwork];[content layout];
  self.nuxSafariButton=RadiusOnboardingAction(@"Continue",self,@selector(continueNuxSafariArchive:),YES);
  self.nuxSafariButton.enabled=self.safariArchivePath.length>0;
  [page placePrimaryButton:self.nuxSafariButton secondaryButton:nil];
  RadiusSettingsNavigationButton* back=[RadiusSettingsNavigationButton buttonWithTitle:@"" target:self action:@selector(nuxSpacesBack:)];
  back.frame=NSMakeRect(20,14,36,36);back.accessibilityLabel=@"Back";[page.footer addSubview:back];
}

- (void)installNuxArcSpacesInView:(FlippedView*)parent {
  // Arc shares the universal spaces page. Never build its old bespoke preview.
}

- (void)installNuxProfileSelectionInView:(NSView*)parent {
  RadiusSettingsOnboardingPage* page=[self nuxPageInView:parent title:@"Choose your spaces" subtitle:@"Each space keeps its own sign-ins."];
  page.hidden=YES;self.profileSelectionOverlay=page;self.profileSelectionModal=page;
  self.profileSelectionTitle=page.titleLabel;self.profileSelectionSubtitle=page.subtitleLabel;self.profileSelectionList=page.body;
  self.nuxProfileDoneButton=RadiusOnboardingAction(@"Import",self,@selector(confirmNuxSpacesImport:),YES);
  self.nuxProfileDoneButton.enabled=NO;
  [page placePrimaryButton:self.nuxProfileDoneButton secondaryButton:nil];
  RadiusSettingsNavigationButton* back=[RadiusSettingsNavigationButton buttonWithTitle:@"" target:self action:@selector(nuxSpacesBack:)];
  back.frame=NSMakeRect(20,14,36,36);back.accessibilityLabel=@"Back";[page.footer addSubview:back];
}

- (void)renderNuxProfileSelection:(NSString*)browserId {
  if(!self.embeddedInNux || self.nuxImportRequested || ![self.selectedBrowserIds.firstObject isEqual:browserId])return;
  if(![self.profileSelectionBrowserId isEqual:browserId])self.nuxPreviewProfileId=nil;
  self.profileSelectionBrowserId=browserId;self.nuxImportRequested=NO;self.importPasswords=NO;
  self.nuxPasswordButton.enabled=NO;self.nuxPasswordBrowserId=nil;self.nuxPasswordSelectedProfileIds=nil;
  self.nuxProfileDoneButton.title=self.reviewPreparedImport?@"Continue":@"Import";
  self.nuxProfileDoneButton.accessibilityLabel=self.nuxProfileDoneButton.title;
  RadiusSettingsOnboardingPage* page=(RadiusSettingsOnboardingPage*)self.profileSelectionOverlay;
  page.subtitleLabel.stringValue=self.reviewPreparedImport
    ? @"All spaces are selected. Choose which to keep, along with their tabs."
    : [self shouldShowNuxPasswordImportPage]
    ? @"Import your selected spaces, tabs, and saved logins.\nmacOS may ask for your login keychain password in a system prompt."
    : @"Choose spaces to import, including their tabs.";
  [page layout];
  for(NSView* child in page.body.subviews.copy)[child removeFromSuperview];
  [self.profileSelectionCheckboxes removeAllObjects];
  NSArray* profiles=self.browserProfiles[browserId]?:@[];
  CGFloat width=MIN(1080,NSWidth(page.body.bounds)-48),leftWidth=MIN(320,MAX(288,width*0.34)),height=MAX(420,MIN(480,NSHeight(page.bodyScroll.bounds)-16));
  [page setDocumentHeight:height+16];
  RadiusNuxSpaceSetupContent* content=[[RadiusNuxSpaceSetupContent alloc] initWithFrame:RadiusOnboardingCenteredBodyFrame(page,width,height)];
  content.autoresizingMask=NSViewMinXMargin|NSViewMaxXMargin;[page.body addSubview:content];
  NSScrollView* scroll=[[NSScrollView alloc] initWithFrame:NSMakeRect(0,0,leftWidth,height-84)];
  scroll.drawsBackground=NO;scroll.hasVerticalScroller=YES;scroll.autohidesScrollers=YES;[content addSubview:scroll];
  content.listScroll=scroll;
  RadiusSettingsGroupView* group=RadiusSettingsGroup(NSMakeRect(0,0,leftWidth,MAX(64,profiles.count*58)),YES);
  group.wantsLayer=YES;group.layer.cornerRadius=RadiusSettingsGroupRadius;group.layer.masksToBounds=YES;
  scroll.documentView=group;self.profileSelectionList=group;
  NSMutableArray<NSView*>* keys=[NSMutableArray array];
  CGFloat rowY=0;
  for(NSUInteger index=0;index<profiles.count;index++){
    NSDictionary* profile=profiles[index];NSString* identity=NativeString(DictionaryValue(profile,@"id"),@"");
    if(!identity.length||self.profileSelectionCheckboxes[identity])continue;
    RadiusSettingsImportChoiceRow* row=[[RadiusSettingsImportChoiceRow alloc] initWithFrame:NSMakeRect(0,rowY,leftWidth,58)];
    row.edgeToEdgeHighlight=YES;
    row.title=@"";row.accessibilityLabel=[@"Include " stringByAppendingString:NativeString(DictionaryValue(profile,@"name"),@"Space")];
    row.accessibilityRole=NSAccessibilityCheckBoxRole;
    row.state=[self.selectedProfileIdsByBrowser[browserId] containsObject:identity]?NSControlStateValueOn:NSControlStateValueOff;
    row.target=self;row.action=@selector(toggleProfileSelection:);[row setButtonType:NSButtonTypeMomentaryChange];
    objc_setAssociatedObject(row,"browserId",browserId,OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    objc_setAssociatedObject(row,"profileId",identity,OBJC_ASSOCIATION_RETAIN_NONATOMIC);
    [group addSubview:row];self.profileSelectionCheckboxes[identity]=row;[keys addObject:row];
    RadiusSettingsDisclosureButton* label=[RadiusSettingsDisclosureButton buttonWithTitle:NativeString(DictionaryValue(profile,@"name"),@"Space") target:nil action:nil];
    label.detail=@"";label.identifier=identity;
    // Passive label: the enclosing checkbox owns every click and key action.
    label.hidesDisclosureIndicator=YES;
    label.usesParentInteractionBackground=YES;
    label.frame=NSMakeRect(8,0,NSWidth(row.bounds)-56,58);[row addSubview:label];
    // Tab contents belong in the adjacent browser preview, not in a second
    // list of labels below each space.
    rowY+=58;
  }
  [group setFrameSize:NSMakeSize(leftWidth,rowY>0?rowY:64)];
  if(!profiles.count)[group addSubview:RadiusOnboardingLabel(@"No spaces found.",NSMakeRect(16,16,leftWidth-32,32),NO)];
  self.nuxSpacesPreview=[[RadiusNuxImportWorkspacePreview alloc] initWithFrame:NSMakeRect(leftWidth+24,0,width-leftWidth-24,height)];
  content.preview=self.nuxSpacesPreview;
  [self updateNuxWorkspacePreview];[content addSubview:self.nuxSpacesPreview];
  __weak BrowserImportDialogHelper* weakSelf=self;
  self.nuxSpacesPreview.onSelectWorkspace=^(NSString* identity){
    BrowserImportDialogHelper* helper=weakSelf;
    if(!helper||helper.nuxImportRequested||helper.profileSelectionOverlay.hidden||
       !helper.profileSelectionCheckboxes[identity])return;
    // Preview navigation is independent of the checkboxes' import selection.
    helper.nuxPreviewProfileId=identity;
    [helper updateNuxWorkspacePreview];
  };
  [keys addObjectsFromArray:[self.nuxSpacesPreview.prototypeView accessibilityChildren]?:@[]];
  [keys addObject:self.nuxProfileDoneButton];
  for(NSUInteger i=0;i<keys.count;i++)keys[i].nextKeyView=keys[(i+1)%keys.count];
  [self showImportOverlay:page modal:nil animated:YES];[page.window makeFirstResponder:keys.firstObject];
}

- (void)updateNuxWorkspacePreview {
  NSString* browserId=self.profileSelectionBrowserId?:@"";
  NSArray* profiles=self.browserProfiles[browserId]?:@[];
  NSSet* checked=self.selectedProfileIdsByBrowser[browserId]?:[NSSet set];
  NSMutableArray* spaces=[NSMutableArray array];
  for(NSDictionary* profile in profiles){
    NSString* identity=NativeString(DictionaryValue(profile,@"id"),@"");
    if(!identity.length)continue;
    NSMutableDictionary* space=[@{@"id":identity,@"name":RadiusNuxImportMetadataText(profile[@"name"],512),
      @"selected":@([checked containsObject:identity]),
      @"previewItems":RadiusNuxImportPreviewItems(profile[@"previewItems"])} mutableCopy];
    NSMutableArray* folders=[NSMutableArray array];
    for(id folder in NativeArray(profile[@"folderNames"])?:@[]) {
      if([folder isKindOfClass:NSString.class])[folders addObject:RadiusNuxImportMetadataText(folder,512)];
      if(folders.count==64)break;
    }
    space[@"folderNames"]=folders;
    id color=profile[@"colorHex"];
    if([color isKindOfClass:NSNumber.class])space[@"colorHex"]=[NSString stringWithFormat:@"#%06X",[color unsignedIntValue]&0xFFFFFF];
    else if([color isKindOfClass:NSString.class]&&[color length]==7&&[color hasPrefix:@"#"])space[@"colorHex"]=color;
    if([profile[@"look"] isKindOfClass:NSDictionary.class])space[@"look"]=profile[@"look"];
    NSString* icon=RadiusNuxImportMetadataText(profile[@"icon"],128);if(icon.length)space[@"icon"]=icon;
    [spaces addObject:space];
  }
  BOOL activePresent=NO;
  for(NSDictionary* space in spaces)if([space[@"id"] isEqual:self.nuxPreviewProfileId])activePresent=YES;
  if(!activePresent)self.nuxPreviewProfileId=[spaces.firstObject objectForKey:@"id"]?:@"";
  NSDictionary* payload=@{@"selectedSpaceID":self.nuxPreviewProfileId?:@"",@"spaces":spaces};
  NSData* data=[NSJSONSerialization dataWithJSONObject:payload options:0 error:nil];
  self.nuxWorkspaceJSON=data?[[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding]:nil;
  self.nuxSpacesPreview.workspaceJSON=self.nuxWorkspaceJSON;
  self.nuxProfileDoneButton.enabled=[self selectedProfileIdsForSelectedBrowsers].count>0&&!self.nuxImportRequested;
  [self refreshEmbeddedNuxNavigation];
}

- (void)confirmNuxSpacesImport:(id)sender {
  if(!self.embeddedInNux||self.nuxImportRequested||!self.profileSelectionOverlay||self.profileSelectionOverlay.hidden||
     !self.nuxProfileDoneButton.enabled||![self.selectedBrowserIds.firstObject isEqual:self.profileSelectionBrowserId]||
     [self selectedProfileIdsForSelectedBrowsers].count==0)return;
  if(sender!=self.nuxProfileDoneButton)return;
  if(self.currentImportStepContent && self.currentImportStepContent!=self.sourceContent)return;
  if([self.selectedBrowserIds.firstObject isEqual:@"safari"]&&!self.safariArchivePath.length)return;
  self.nuxImportRequested=YES;self.nuxProfileDoneButton.enabled=NO;
  if(self.reviewPreparedImport&&[self.nuxSpacesPreview.superview isKindOfClass:RadiusNuxSpaceSetupContent.class])
    [[RadiusNuxWindowController sharedController] retainSpaceSelectionPage:(id)self.profileSelectionOverlay content:(id)self.nuxSpacesPreview.superview];
  [self finishWithResponse:NSModalResponseOK panel:self.sourceContent.window closePanel:NO importPasswords:YES];
}
- (void)nuxSpacesBack:(id)sender {
  if(!self.embeddedInNux||self.nuxImportRequested)return;
  if(self.passwordContent&&self.currentImportStepContent==self.passwordContent)return;
  [self hideImportOverlay:self.profileSelectionOverlay modal:nil animated:NO completion:nil];
  [self finishWithResponse:kBrowserImportBackResponse panel:self.sourceContent.window closePanel:NO importPasswords:NO];
}
- (void)continueNuxSafariArchive:(id)sender {
  if(!self.embeddedInNux||self.nuxImportRequested||sender!=self.nuxSafariButton||
    self.currentImportStepContent!=self.safariContent||!self.nuxSafariButton.enabled||!self.safariArchivePath.length)return;
  [self finishWithResponse:kBrowserImportSafariArchiveResponse panel:self.safariContent.window closePanel:NO importPasswords:NO];
}

- (NSDictionary*)preparedNuxSourceImportResult {
  NSString* browserId=self.selectedBrowserIds.firstObject?:@"";
  NSMutableArray* allProfileIds=[NSMutableArray array];
  for(NSDictionary* profile in self.browserProfiles[browserId]){
    NSString* identity=NativeString(profile[@"id"],@"");if(identity.length)[allProfileIds addObject:identity];
  }
  self.nuxImportRequested=YES;self.importPasswords=YES;
  return @{@"confirmed":@YES,@"importPasswords":@YES,
    @"selectedBrowsers":self.selectedBrowserIds.copy?:@[],@"selectedProfileIds":allProfileIds,
    @"safariArchivePath":self.safariArchivePath?:@""};
}

- (NSDictionary*)runNuxSelectionInPanel:(NSPanel*)panel resumeChromeImport:(BOOL)resume {
  NSDictionary* cancelled=@{@"confirmed":@NO,@"importPasswords":@NO,@"selectedBrowsers":@[],@"selectedProfileIds":@[]};
  for(;;){
    self.nuxImportRequested=NO;self.importPasswords=NO;
    self.nuxPasswordButton.enabled=NO;self.nuxPasswordBrowserId=nil;self.nuxPasswordSelectedProfileIds=nil;
    [self hideImportOverlay:self.profileSelectionOverlay modal:nil animated:NO completion:nil];
    [self showImportStepView:self.sourceContent direction:-1 animated:NO];
    NSModalResponse response=resume?kBrowserImportNextResponse:[self runModalForImportWindow:panel];resume=NO;
    if(response==kBrowserImportRediscoverResponse)return @{@"confirmed":@NO,@"rediscover":@YES,@"importPasswords":@NO,@"selectedBrowsers":@[],@"selectedProfileIds":@[]};
    if(response!=kBrowserImportNextResponse)return cancelled;
    NSString* browserId=self.selectedBrowserIds.firstObject?:@"";
    if([browserId isEqual:kBrowserImportManualPasswordsChoiceId])return @{@"confirmed":@YES,@"importPasswords":@NO,@"selectedBrowsers":@[],@"selectedProfileIds":@[]};
    if([browserId isEqual:@"chrome"]&&self.chromeAccessRequired){
      [self showImportStepView:self.chromeAccessContent direction:1 animated:YES];
      response=[self runModalForImportWindow:panel];
      if(response==kBrowserImportChromeAccessGrantedResponse)
        return @{@"confirmed":@YES,@"chromeAccessGranted":@YES,@"importPasswords":@NO,@"selectedBrowsers":@[@"chrome"],@"selectedProfileIds":@[]};
      if(response==kBrowserImportSkipResponse)return @{@"confirmed":@YES,@"importPasswords":@NO,@"selectedBrowsers":@[],@"selectedProfileIds":@[]};
      return cancelled;
    }
    if([browserId isEqual:@"safari"]){
      [self showSafariImportScreen];response=[self runModalForImportWindow:panel];
      if(response==kBrowserImportBackResponse)continue;
      if(response!=kBrowserImportSafariArchiveResponse||!self.safariArchivePath.length)return cancelled;
    }
    // Source Import authorizes reading every profile. The main process prepares
    // the complete tree before reopening this helper in review-only mode.
    return [self preparedNuxSourceImportResult];
  }
}

- (void)renderNuxProgress:(NSArray<NSDictionary*>*)items browserId:(NSString*)browserId {
  // Defined after the dialog implementation in safari_and_progress.inc.mm.
  extern ImportFlowAnimationView* RadiusNuxImportTransferCreate(NSRect, NSImage*, NSString*);
  (void)items; // Selected items still drive the real importer, not this activity illustration.
  [self.importFlowView stopAnimation];
  NSString* name=self.browserNames[browserId] ?: @"Browser";
  NSString* title=[NSString stringWithFormat:@"Importing from %@",name];
  RadiusSettingsOnboardingPage* page=[self nuxPageInView:self.importContent title:title subtitle:@"This may take a minute"];
  [page setDocumentHeight:236];
  NSString* iconPath=self.browserIconPaths[browserId];
  NSImage* icon=iconPath.length ? [[NSImage alloc] initWithContentsOfFile:iconPath] : nil;
  if(!icon)icon=RadiusSettingsControlImage([NSImage imageWithSystemSymbolName:@"globe" accessibilityDescription:nil],NSColor.secondaryLabelColor);
  self.importFlowView=RadiusNuxImportTransferCreate(RadiusOnboardingCenteredBodyFrame(page,600,220),icon,title);
  self.importFlowView.autoresizingMask=NSViewMinXMargin|NSViewMaxXMargin|NSViewMinYMargin|NSViewMaxYMargin;
  [page.body addSubview:self.importFlowView];
  // No counts, item rows or completion timer. The importer owns navigation.
  [self refreshEmbeddedNuxNavigation];
}

- (BOOL)showNuxOverwriteConfirmation:(NSArray<NSString*>*)names inPanel:(NSPanel*)panel targetAppName:(NSString*)name {
  NSView* parent = self.importContent.superview ?: panel.contentView;
  RadiusSettingsOnboardingPage* page = [self nuxPageInView:parent title:@"A profile already exists" subtitle:@"Keep both, or replace the existing profile after import succeeds."];
  self.overwriteConfirmationOverlay = page;
  NSRect frame = RadiusOnboardingCenteredBodyFrame(page, 560, 132);
  RadiusSettingsGroupView* group = RadiusSettingsGroup(frame, YES); [page.body addSubview:group];
  [group addSubview:RadiusOnboardingLabel([self overwriteConfirmationDetailForProfileNames:names targetAppName:name], NSMakeRect(20,20,NSWidth(frame)-40,92), NO)];
  NSButton* overwrite = RadiusOnboardingAction(@"Overwrite", self, @selector(confirmOverwriteConfirmation:), NO);
  self.nuxOverwriteSafeButton = RadiusOnboardingAction(@"Add New Profile", self, @selector(addNewProfileFromOverwriteConfirmation:), YES);
  [page placePrimaryButton:self.nuxOverwriteSafeButton secondaryButton:overwrite];
  [self refreshEmbeddedNuxNavigation];
  NSModalResponse response = [self runModalForImportWindow:panel];
  BOOL accepted = response == NSModalResponseOK && self.overwriteConfirmationAccepted;
  [page removeFromSuperview]; self.overwriteConfirmationOverlay = nil; self.nuxOverwriteSafeButton = nil;
  self.overwriteConfirmationAccepted = NO; [self refreshEmbeddedNuxNavigation];
  return accepted;
}
