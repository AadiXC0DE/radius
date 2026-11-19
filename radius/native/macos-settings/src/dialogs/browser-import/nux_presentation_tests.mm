// Synthetic native checks. Never opens a window, reads browser profiles,
// requests folder access, invokes providers, or enters a modal import session.
// Build with the same framework/header flags as tests/settings-imports.mm.
#import "../../macos_settings_bridge.mm"
#include <stdio.h>

@interface NuxImportFixtureHelper : BrowserImportDialogHelper
@property(nonatomic) NSUInteger finishedCount;
@end
@implementation NuxImportFixtureHelper
- (void)refreshEmbeddedNuxNavigation {} // No global host mutation in this fixture.
- (void)finishWithResponse:(NSModalResponse)response panel:(NSWindow*)panel closePanel:(BOOL)closePanel importPasswords:(BOOL)passwords {
  self.modalResponse = response; self.importPasswords = passwords; self.finishedCount++;
}
@end

static NSUInteger checks, failures;
static void Check(BOOL ok, const char* message) {
  if (!ok) { fprintf(stderr,"FAIL: %s\n",message); failures++; } checks++;
}
static FlippedView* Surface(CGFloat width, CGFloat height) {
  return [[FlippedView alloc] initWithFrame:NSMakeRect(0,0,width,height)];
}
static NSDictionary* Card(NSString* browser, NSArray* profiles) {
  return @{@"browser":browser, @"browserName":browser.capitalizedString, @"profiles":profiles,
    @"profileCount":@(profiles.count), @"importItems":@[@{@"id":@"tabs",@"label":@"Tabs"},
    @{@"id":@"passwords",@"label":@"Passwords",@"requiresPasswordImport":@YES}]};
}
static void CheckPage(FlippedView* surface, const char* message) {
  Check([surface.subviews.firstObject isKindOfClass:RadiusSettingsOnboardingPage.class], message);
  RadiusSettingsOnboardingPage* page=(id)surface.subviews.firstObject;
  Check(NSEqualSizes(page.frame.size,surface.bounds.size),"Page covers its whole host");
  Check(NSMaxY(page.footer.frame)<=NSHeight(surface.bounds),"Footer remains inside host");
  Check(page.progress.total==(RadiusNuxApplePasswordsEnabled()?7:6) && page.progress.step==3,"Every import subpage reflects the feature-gated setup step count");
  Check(fabs(NSMidX(page.progress.frame)-NSWidth(page.footer.bounds)/2)<0.01,"Import progress stays centered on the window");
  if(page.primaryButton) {
    Check(NSMinX(page.primaryButton.frame)>NSMaxX(page.progress.frame),"Primary action leaves centered progress unobstructed");
    Check([page.primaryButton isKindOfClass:RadiusSettingsActionButton.class],"Import footer uses the shared Settings action class");
    Check([(RadiusSettingsActionButton*)page.primaryButton onboardingStyle],"Import footer uses the shared neutral NUX styling");
    if([page.primaryButton.keyEquivalent isEqual:@"\r"])
      Check([(RadiusSettingsActionButton*)page.primaryButton hasReturnKeyBadge],"Import Return shortcut has a visible key badge");
  }
}

static NSArray<NSView*>* Descendants(NSView* parent) {
  NSMutableArray* result=[NSMutableArray array];
  for(NSView* child in parent.subviews){[result addObject:child];[result addObjectsFromArray:Descendants(child)];}
  return result;
}
static NSDictionary* Workspace(NuxImportFixtureHelper* helper) {
  return [NSJSONSerialization JSONObjectWithData:[helper.nuxWorkspaceJSON dataUsingEncoding:NSUTF8StringEncoding] options:0 error:nil];
}
static NSData* RowPixels(NSView* row) {
  NSBitmapImageRep* bitmap=[row bitmapImageRepForCachingDisplayInRect:row.bounds];
  [row cacheDisplayInRect:row.bounds toBitmapImageRep:bitmap];
  return [bitmap representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
}
static void CheckPreview(NuxImportFixtureHelper* helper) {
  Check(helper.nuxSpacesPreview.prototypeView!=nil,"Source preview must load the real prototype");
  Check([NSStringFromClass(helper.nuxSpacesPreview.prototypeView.class) isEqual:@"RadiusNuxPrototypeView"],"Source preview uses the existing Swift prototype");
  Check(![(id)helper.nuxSpacesPreview isKindOfClass:RadiusSettingsNuxBrowserDemo.class],"Import cannot instantiate a tutorial wrapper");
  Check(NSHeight(helper.nuxSpacesPreview.bounds)>=380,"Spaces browser receives a taller preview area");
  Check(NSEqualSizes(helper.nuxSpacesPreview.prototypeView.frame.size,helper.nuxSpacesPreview.bounds.size),"Spaces browser fills its preview rather than letterboxing");
  Check(NSEqualSizes(helper.nuxSpacesPreview.prototypeView.bounds.size,helper.nuxSpacesPreview.bounds.size),"Spaces native chrome reflows without stretching");
  BOOL sidebar=NO;
  for(NSView* view in Descendants(helper.nuxSpacesPreview.prototypeView))
    if([NSStringFromClass(view.class) containsString:@"RadiusImportSidebarView"])sidebar=YES;
  Check(sidebar,"Source preview contains the existing Spaces sidebar");
  Check([helper.nuxSpacesPreview.workspaceJSON isEqual:helper.nuxWorkspaceJSON],"Preview receives the actual selection metadata");
  Check([[helper.nuxSpacesPreview.prototypeView valueForKey:@"workspaceName"] isEqual:@"Personal"],"Actual first preview names the selected source, not a tutorial workspace");
  Check([[helper.nuxSpacesPreview.prototypeView valueForKey:@"workspaceTabCount"] integerValue]==1,"Actual preview contains exactly the supplied source tab");
}
int main(void) { @autoreleasepool {
  [NSApplication sharedApplication];[NSApp setActivationPolicy:NSApplicationActivationPolicyProhibited];
  NSData* iconData=[NSData dataWithContentsOfFile:@"native/macos-settings/import-prototype/FixtureFavicons/calendar.google.com.png"];
  Check(iconData.length>0,"Favicon fixture is available");
  NSString* iconURI=[@"data:image/png;base64," stringByAppendingString:[iconData base64EncodedStringWithOptions:0]?:@""];
  NSMutableDictionary* personalLook=[RadiusDefaultLook(@"#AABBCC") mutableCopy];
  personalLook[@"grain"]=@0.7;personalLook[@"transparency"]=@0.35;
  NSDictionary* workLook=RadiusDefaultLook(@"#D98899");
  NSArray* profiles=@[
    @{@"id":@"synthetic-personal",@"name":@"Personal",@"colorHex":@"#AABBCC",
      @"look":personalLook,
      @"previewItems":@[@{@"title":@"Personal source tab",@"url":@"https://personal.invalid",@"domain":@"personal.invalid",@"pinned":@YES,
        @"faviconDataUrl":iconURI,@"password":@"NEVER_COPY_THIS"}],@"folderNames":@[@"Personal folder"],@"password":@"NEVER_COPY_THIS"},
    @{@"id":@"synthetic-work",@"name":@"Work",@"look":workLook,@"previewItems":@[],@"folderNames":@[]}];
  NSArray* cards=@[Card(@"chrome",profiles),Card(@"arc",profiles),Card(@"safari",profiles),Card(@"brave",profiles),Card(@"empty",@[])];
  NuxImportFixtureHelper* sourceOnly=[NuxImportFixtureHelper new];sourceOnly.embeddedInNux=YES;
  sourceOnly.sourceContent=Surface(940,700);
  [sourceOnly installNuxSourceInView:sourceOnly.sourceContent browserCards:cards warnings:@[] targetAppName:@"Fixture"];
  NSString* discoveryWarning=@"brave_browser_data_access_required: EPERM scandir '/synthetic/private/browser'";
  NuxImportFixtureHelper* warningSource=[NuxImportFixtureHelper new];warningSource.embeddedInNux=YES;
  warningSource.sourceContent=Surface(940,700);
  [warningSource installNuxSourceInView:warningSource.sourceContent browserCards:cards warnings:@[discoveryWarning] targetAppName:@"Fixture"];
  for(NSView* view in Descendants(warningSource.sourceContent)) {
    if([view isKindOfClass:NSTextField.class])
      Check(![[(NSTextField*)view stringValue] containsString:discoveryWarning],"Source page never exposes raw discovery diagnostics");
    if([view isKindOfClass:NSButton.class])
      Check(![[(NSButton*)view title] isEqual:@"Try Again"],"Available browsers have no unrelated discovery retry banner");
  }
  for(NSString* browser in sourceOnly.browserCardButtons) {
    NSView* clean=sourceOnly.browserCardButtons[browser];
    NSView* warned=warningSource.browserCardButtons[browser];
    Check(warned!=nil&&NSEqualRects([clean convertRect:clean.bounds toView:sourceOnly.sourceContent],
      [warned convertRect:warned.bounds toView:warningSource.sourceContent]),"Discovery warnings reserve no extra layout space");
  }
  [sourceOnly.browserCardButtons[@"chrome"] performClick:nil];
  [sourceOnly.selectedProfileIdsByBrowser[@"chrome"] removeAllObjects];
  NSDictionary* all=[sourceOnly preparedNuxSourceImportResult];
  Check([all[@"selectedProfileIds"] count]==2&&[all[@"importPasswords"] boolValue],
    "Source Import prepares every profile, independent of any previous review selection");
  Check(sourceOnly.profileSelectionOverlay==nil&&sourceOnly.nuxSpacesPreview==nil,
    "Initial source Import never constructs the spaces selector or preview");
  for(NSString* appearance in @[NSAppearanceNameAqua,NSAppearanceNameDarkAqua])for(NSNumber* width in @[@940,@1200]){
    NuxImportFixtureHelper* helper=[NuxImportFixtureHelper new];helper.embeddedInNux=YES;
    helper.sourceContent=Surface(width.doubleValue,700);helper.sourceContent.appearance=[NSAppearance appearanceNamed:appearance];
    [helper installNuxSourceInView:helper.sourceContent browserCards:cards warnings:@[] targetAppName:@"Fixture"];
    helper.passwordContent=Surface(width.doubleValue,700);
    helper.passwordContent.appearance=helper.sourceContent.appearance;
    helper.nuxPasswordPromptImagePath=@"assets/settings/browser-import/password-import-allow.png";
    [helper installNuxPasswordConsentInView:helper.passwordContent];
    [helper showImportStepView:helper.sourceContent direction:1 animated:NO];
    CheckPage(helper.sourceContent,"Source uses Settings page");
    Check(helper.nuxProfileButton==nil && helper.nuxSourceDetails==nil,"Source page has no detail card or Choose profiles control");
    Check([helper.nextButton.title isEqual:@"Import"] && NSWidth(helper.nextButton.frame)<180,"Source Import has compact intrinsic width");
    Check(!helper.nextButton.enabled,"Source Continue needs an explicit browser");
    [helper installProfileSelectionOverlayInView:helper.sourceContent targetAppName:@"Fixture"];
    for(NSString* browser in @[@"chrome",@"arc",@"brave",@"safari"]){
      [helper.browserCardButtons[browser] performClick:nil];
      Check(helper.nextButton.enabled && !helper.importPasswords,"Source selection does not authorize passwords");
      NSUInteger before=helper.finishedCount;
      [helper.nextButton performClick:nil];
      Check(helper.finishedCount==before+1 && helper.modalResponse==kBrowserImportNextResponse && !helper.importPasswords,"Source Continue advances selection only");
      helper.reviewPreparedImport=YES;
      [helper renderNuxProfileSelection:browser];
      Check([helper.profileSelectionTitle.stringValue isEqual:@"Choose your spaces"],"All browsers share one spaces page");
      Check(helper.profileSelectionCheckboxes.count==2,"All supplied profile identities render");
      BOOL needsPasswordPage=![browser isEqual:@"safari"];
      Check([helper.nuxProfileDoneButton.title isEqual:@"Continue"],"Prepared-space review commits with Continue rather than importing again");
      NSUInteger tabTitles=0,unavailable=0;
      for(NSView* view in Descendants(helper.profileSelectionList)){
        if([view.identifier isEqual:@"nux-space-tab"]){
          tabTitles++;Check([[(NSTextField*)view stringValue] isEqual:@"Personal source tab"],"Selection lists the actual source tab title");
          Check(NSContainsRect(view.superview.bounds,view.frame),"Source tab title stays within the scrolling list");
        }
        if([view.identifier isEqual:@"nux-space-tabs-unavailable"])unavailable++;
      }
      Check(tabTitles==0&&unavailable==0,"Spaces list contains no secondary tab or unavailable-preview labels");
      Check([helper.profileSelectionSubtitle.stringValue containsString:@"All spaces are selected"],
        "Review explains default inclusion after reading the source");
      Check([helper currentEmbeddedNuxForwardButton]==helper.nuxProfileDoneButton,"Spaces page owns Return");
      CheckPreview(helper);
      NSString* captureDirectory=NSProcessInfo.processInfo.environment[@"RADIUS_NUX_SELECTION_ARTIFACTS"];
      if(captureDirectory.length&&[browser isEqual:@"chrome"]){
        NSString* file=[NSString stringWithFormat:@"selection-%@-%@.png",appearance,width];
        [RowPixels(helper.sourceContent) writeToFile:[captureDirectory stringByAppendingPathComponent:file] atomically:YES];
      }
      NSDictionary* payload=Workspace(helper);NSArray* spaces=payload[@"spaces"];
      Check(spaces.count==2 && [spaces[0][@"id"] isEqual:@"synthetic-personal"],"Workspace order matches source identities");
      Check([spaces[0][@"previewItems"][0][@"faviconDataUrl"] isEqual:iconURI],"Real favicon bytes reach the Swift browser preview");
      Check([spaces[0][@"look"] isEqual:personalLook]&&[helper.nuxSpacesPreview.spaceLook isEqual:personalLook],
        "Selection applies the complete committed Look before customization, including glass and grain");
      Check(![helper.nuxWorkspaceJSON containsString:@"NEVER_COPY_THIS"],"Preview allowlist excludes secrets from profiles and tabs");
      Check([spaces[1][@"previewItems"] count]==0,"Missing metadata stays empty; no tutorial fixtures");
      NSButton* work=helper.profileSelectionCheckboxes[@"synthetic-work"];
      [work performClick:nil];
      payload=Workspace(helper);spaces=payload[@"spaces"];
      Check(![spaces[1][@"selected"] boolValue] && [spaces[0][@"selected"] boolValue],"Checkbox changes only this source selection");
      NSButton* label=nil;
      for(NSView* view in work.subviews)if([view isKindOfClass:NSButton.class])label=(id)view;
      Check(label.action==nil&&!label.acceptsFirstResponder&&!label.canBecomeKeyView&&!label.isAccessibilityElement,
        "Space name is passive; the full checkbox row is the only interactive control");
      Check([(RadiusSettingsDisclosureButton*)label hidesDisclosureIndicator],"Space preview labels never imply an expandable row or submenu");
      Check(![[RadiusSettingsDisclosureButton alloc]initWithFrame:NSZeroRect].hidesDisclosureIndicator,"Ordinary Settings navigation retains disclosure indicators");
      RadiusSettingsImportChoiceRow* choice=(id)work;
      NSView* list=choice.superview;
      NSButton* first=helper.profileSelectionCheckboxes[@"synthetic-personal"];
      Check(choice.edgeToEdgeHighlight&&NSMinX(choice.frame)==0&&NSWidth(choice.frame)==NSWidth(list.bounds),
        "Space hover fills the background width without an inset gutter");
      Check(NSMinY(first.frame)==0&&NSMaxY(first.frame)==NSMinY(choice.frame)&&NSMaxY(choice.frame)==NSHeight(list.bounds),
        "Space rows meet each other and both outer edges without padding gaps");
      Check(list.layer.masksToBounds&&list.layer.cornerRadius==RadiusSettingsGroupRadius,
        "Edge-to-edge hover is clipped to the group's rounded outer corners");
      RadiusSettingsDisclosureButton* preview=(id)label;
      Check(preview.usesParentInteractionBackground,"Space preview shares the full row's hover surface");
      [choice updateTrackingAreas];[preview updateTrackingAreas];
      Check(choice.hoverTracker!=nil&&preview.hoverTracker==nil,
        "Only the full space row owns a hover tracker, never its nested preview action");
      Check(![[RadiusSettingsDisclosureButton alloc]initWithFrame:NSZeroRect].usesParentInteractionBackground,
        "Ordinary Settings buttons retain their independent feedback");
      choice.hovered=NO;preview.hovered=NO;[choice highlight:NO];[preview highlight:NO];
      NSData* idle=RowPixels(choice);
      choice.hovered=YES;
      NSData* trailingHover=RowPixels(choice);
      preview.hovered=YES;
      Check(!preview.hovered,"Nested preview cannot independently latch a hover state");
      Check([trailingHover isEqual:RowPixels(choice)],"Hovering the name cannot paint a second nested highlight");
      [preview.hoverTracker mouseExited:nil];
      Check(choice.hasInteractionFeedback&&[trailingHover isEqual:RowPixels(choice)],
        "Moving from the name to the checkmark preserves the full-row highlight");
      [choice.hoverTracker mouseExited:nil];
      Check(!choice.hasInteractionFeedback&&[idle isEqual:RowPixels(choice)],
        "Row exit clears feedback even without a matching nested-control exit");
      preview.hovered=NO;[preview highlight:YES];
      Check(choice.hasInteractionFeedback&&[trailingHover isEqual:RowPixels(choice)],
        "Pressing the preview preserves the unified row surface");
      [preview highlight:NO];
      Check(!choice.hasInteractionFeedback&&[idle isEqual:RowPixels(choice)],
        "Leaving both hit areas clears the shared feedback");
      Check(![idle isEqual:trailingHover],"Pixel comparison observes a real visible hover change");
      preview.hovered=YES;choice.enabled=NO;
      Check(!choice.hasInteractionFeedback,"Disabled rows never inherit child hover");
      choice.enabled=YES;preview.hovered=NO;
      for(NSNumber* x in @[@2,@30,@(NSWidth(choice.bounds)-20)]){
        NSView* hit=[choice hitTest:NSMakePoint(NSMinX(choice.frame)+x.doubleValue,NSMidY(choice.frame))];
        Check(hit==choice,"Clicking the row edge, label or checkmark hits the same checkbox");
        [(NSButton*)hit performClick:nil];
        Check(choice.state==NSControlStateValueOn,"Click anywhere selects the space");
        [(NSButton*)hit performClick:nil];
        Check(choice.state==NSControlStateValueOff,"Click anywhere again deselects the space");
      }
      Check([Workspace(helper)[@"selectedSpaceID"] isEqual:@"synthetic-work"] &&
        ![Workspace(helper)[@"spaces"][1][@"selected"] boolValue],"Toggling a space updates its preview even when deselecting it");
      Check([[helper.nuxSpacesPreview.prototypeView valueForKey:@"workspaceName"] isEqual:@"Work"],"Row selection updates the real sidebar");
      Check([helper.nuxSpacesPreview.spaceLook isEqual:workLook],"Switching a review Space updates its full Look immediately");
      [helper.profileSelectionCheckboxes[@"synthetic-personal"] performClick:nil];
      Check(!helper.nuxProfileDoneButton.enabled && helper.nextButton.enabled,"Empty spaces gate Import but do not prevent reopening the source");
      before=helper.finishedCount;[helper confirmNuxSpacesImport:helper.nuxProfileDoneButton];
      Check(helper.finishedCount==before && !helper.importPasswords,"Empty selection cannot import or authorize passwords");
      [work performClick:nil];
      NSSet* selection=helper.selectedProfileIdsByBrowser[browser].copy;
      if(needsPasswordPage){
        [helper confirmNuxPasswordImport:helper.nuxPasswordButton];
        Check(helper.finishedCount==before&&!helper.importPasswords,"Hidden password Import cannot authorize anything");
        [helper confirmNuxSpacesImport:helper.nextButton];
        Check(helper.finishedCount==before,"Only the selection page Import button can start importing");
        [helper.nuxProfileDoneButton performClick:nil];
        Check(helper.currentImportStepContent==helper.sourceContent&&!helper.profileSelectionOverlay.hidden,
          "Import finishes selection directly without an intervening credential page");
        Check([helper.selectedProfileIdsByBrowser[browser] isEqual:selection],"Direct Import preserves the exact selection");
      }else{
        [helper showNuxPasswordImportScreen];
        Check(helper.currentImportStepContent!=helper.passwordContent&&![helper shouldShowNuxPasswordImportPage],"Safari bypasses Safe Storage even if synthetic metadata requires passwords");
        [helper.nuxProfileDoneButton performClick:nil];
        Check(helper.finishedCount==before&&!helper.importPasswords,"Safari cannot import without choosing an archive");
        helper.safariArchivePath=@"/synthetic/export.zip";[helper.nuxProfileDoneButton performClick:nil];
      }
      Check(helper.finishedCount==before+1 && helper.modalResponse==NSModalResponseOK && helper.importPasswords,"Explicit Import includes passwords");
      [helper confirmNuxSpacesImport:helper.nuxProfileDoneButton];
      [helper confirmNuxPasswordImport:helper.nuxPasswordButton];[helper nuxPasswordBack:nil];
      [helper renderNuxProfileSelection:browser];
      Check(helper.finishedCount==before+1,"Repeated Import is ignored");
      Check(helper.nuxImportRequested,"Late rerender cannot clear the duplicate import guard");
      [helper hideImportOverlay:helper.profileSelectionOverlay modal:nil animated:NO completion:nil];
      helper.nuxImportRequested=NO;helper.importPasswords=NO;
      [helper showImportStepView:helper.sourceContent direction:-1 animated:NO];
    }
    [helper.browserCardButtons[@"chrome"] performClick:nil];[helper renderNuxProfileSelection:@"chrome"];
    NSUInteger before=helper.finishedCount;[helper nuxSpacesBack:nil];
    Check(helper.finishedCount==before+1 && helper.modalResponse==kBrowserImportBackResponse && !helper.importPasswords,"Back never includes passwords");
    before=helper.finishedCount;[helper confirmPasswordImport:nil];[helper skipPasswordImport:nil];
    Check(helper.finishedCount==before,"Old with/without-password actions are inert in NUX");
    helper.safariArchivePath=nil;
    helper.safariContent=Surface(width.doubleValue,700);
    [helper installSafariImportViewInView:helper.safariContent imagePath:@"" targetAppName:@"Fixture"];
    [helper showSafariImportScreen];CheckPage(helper.safariContent,"Safari uses Settings page");
    Check(!helper.nuxSafariButton.enabled && helper.safariDropZone.chooseAction==@selector(safariChooseArchive:),"Safari keeps original chooser and gates Continue without a ZIP");
    before=helper.finishedCount;[helper finishSafariArchiveSelection:@"/synthetic/export.zip" fromWindow:nil];
    Check(helper.finishedCount==before && helper.nuxSafariButton.enabled && !helper.importPasswords,"ZIP selection is metadata only");
    RadiusNuxSafariContent* safariLayout=nil;
    for(NSView* candidate in Descendants(helper.safariContent))if([candidate isKindOfClass:RadiusNuxSafariContent.class])safariLayout=(id)candidate;
    Check(safariLayout!=nil,"Safari uses its dedicated responsive equal-column layout");
    for(NSNumber* layoutWidth in @[@720,@600,@1100]){
      [safariLayout setFrameSize:NSMakeSize(layoutWidth.doubleValue,430)];
      NSRect left=safariLayout.instructions.frame,right=safariLayout.illustration.frame;
      Check(NSEqualSizes(left.size,right.size),"Safari instructions and illustration have identical bounds");
      Check(fabs(NSMinX(right)-NSMaxX(left)-24)<0.001,"Safari columns have a tight shared 24-point gap");
      Check(fabs((NSMinX(left)+NSMaxX(right))/2-NSWidth(safariLayout.bounds)/2)<0.001,"Both Safari columns stay centered as a single composition");
      Check(NSWidth(left)*2+24<=688,"Safari composition stays compact in wide windows");
      Check(safariLayout.illustration.layer.borderWidth==0&&safariLayout.illustration.layer.cornerRadius==RadiusSettingsGroupRadius,"Safari illustration uses shared rounding without an outline");
      Check([safariLayout.artwork isKindOfClass:RadiusNuxSafariArtwork.class],"Safari artwork is a native theme-aware menu reconstruction");
      RadiusNuxSafariArtwork* menu=(id)safariLayout.artwork;
      Check(NSContainsRect(menu.bounds,menu.referenceFrame)&&fabs(NSWidth(menu.referenceFrame)/NSHeight(menu.referenceFrame)-386.0/470)<0.001,
        "Native menu preserves the reference image proportions on resize");
      Check([menu hitTest:NSZeroPoint]==nil&&!menu.acceptsFirstResponder&&menu.subviews.count==0,
        "Menu illustration has no active controls or system-menu actions");
      Check(NSContainsRect(safariLayout.illustration.bounds,safariLayout.artwork.frame),"Safari artwork stays contained without cropping");
      Check(safariLayout.dropZone==helper.safariDropZone&&[helper.safariArchivePath isEqual:@"/synthetic/export.zip"],"Resizing retains the real ZIP selection and drop zone");
    }
    [helper.nuxSafariButton performClick:nil];
    Check(helper.finishedCount==before+1 && helper.modalResponse==kBrowserImportSafariArchiveResponse && !helper.importPasswords,"Safari Continue leads to spaces, not password import");
    helper.chromeAccessContent=Surface(width.doubleValue,700);helper.chromeAccessRequired=YES;
    [helper installChromeAccessViewInView:helper.chromeAccessContent retry:YES];
    CheckPage(helper.chromeAccessContent,"Chrome permission uses Settings page");
    Check(helper.chromeAccessPanel==nil && helper.chromeAccessContinueButton.action==@selector(requestChromeAccess:),"Chrome OS permission stays explicit");
    RadiusSettingsOnboardingPage* passwordPage=helper.nuxPasswordPage;
    [helper installNuxPasswordConsentInView:helper.passwordContent];
    Check(helper.nuxPasswordPage==passwordPage&&helper.passwordContent.subviews.count==1,"Credential page installation is idempotent");
    helper.importContent=Surface(width.doubleValue,700);
    [helper showImportProgressWithPasswords:NO importItemIds:@[@"tabs"]];
    CheckPage(helper.importContent,"Progress uses Settings page");
    Check([((RadiusSettingsOnboardingPage*)helper.importContent.subviews.firstObject).subtitleLabel.stringValue isEqual:@"This may take a minute"],"Import progress shows the waiting reassurance beneath its heading");
    Check([helper currentEmbeddedNuxForwardButton]==nil,"In-progress import cannot execute twice");
  }
  NuxImportFixtureHelper* empty=[NuxImportFixtureHelper new];empty.embeddedInNux=YES;empty.sourceContent=Surface(940,545);
  [empty installNuxSourceInView:empty.sourceContent browserCards:@[] warnings:@[@"Synthetic discovery warning"] targetAppName:@"Fixture"];
  Check(!empty.nextButton.enabled && empty.browserCardButtons.count==0,"Empty discovery invents no source");
  NSUInteger retryCount=0;
  for(NSView* view in Descendants(empty.sourceContent)) {
    if([view isKindOfClass:NSButton.class]&&[(NSButton*)view action]==@selector(rediscover:))retryCount++;
    if([view isKindOfClass:NSTextField.class])
      Check(![[(NSTextField*)view stringValue] containsString:@"Synthetic discovery warning"],"Empty discovery also hides technical diagnostics");
  }
  Check(retryCount==1,"Empty discovery retains one actionable retry control");
  [empty nuxStartFresh:empty.nextButton];
  Check(empty.modalResponse==kBrowserImportNextResponse && !empty.importPasswords && [empty selectedProfileIdsForSelectedBrowsers].count==0,"Start Fresh skips all imports");
  // Safari discovery supplies a profile identity, but no parsed ZIP contents.
  // Selecting a file must not replace missing metadata with tutorial samples.
  NuxImportFixtureHelper* safari=[NuxImportFixtureHelper new];safari.embeddedInNux=YES;
  safari.sourceContent=Surface(1200,700);safari.safariContent=Surface(1200,700);
  [safari installNuxSourceInView:safari.sourceContent browserCards:@[Card(@"safari",@[@{@"id":@"safari-source",@"name":@"Default"}])] warnings:@[] targetAppName:@"Fixture"];
  [safari.browserCardButtons[@"safari"] performClick:nil];
  [safari installProfileSelectionOverlayInView:safari.sourceContent targetAppName:@"Fixture"];
  [safari installSafariImportViewInView:safari.safariContent imagePath:@"" targetAppName:@"Fixture"];
  [safari showSafariImportScreen];[safari finishSafariArchiveSelection:@"/synthetic/unparsed-export.zip" fromWindow:nil];
  Check(safari.finishedCount==0 && !safari.importPasswords,"Selecting an unparsed Safari ZIP authorizes nothing");
  [safari renderNuxProfileSelection:@"safari"];
  NSDictionary* safariSpace=[Workspace(safari)[@"spaces"] firstObject];
  Check([safariSpace[@"previewItems"] count]==0 && [safariSpace[@"folderNames"] count]==0,"Safari ZIP selection does not invent archive preview contents");
  Check(safariSpace[@"colorHex"]==nil && safariSpace[@"icon"]==nil,"Missing Safari source appearance is not invented");
  Check(safari.nuxSpacesPreview.prototypeView!=nil,"Empty Safari metadata still uses the real Swift prototype");
  Check([[safari.nuxSpacesPreview.prototypeView valueForKey:@"workspaceName"] isEqual:@"Default"],"Empty Safari preview retains the discovered profile name");
  Check([[safari.nuxSpacesPreview.prototypeView valueForKey:@"workspaceTabCount"] integerValue]==0,"Actual unparsed Safari preview contains zero invented tabs");
  Check([[safari.nuxSpacesPreview.prototypeView valueForKey:@"fixtureFaviconCount"] integerValue]==0,"Actual unparsed Safari preview contains no tutorial favicon fixtures");
  for(NSString* appearance in @[NSAppearanceNameAqua,NSAppearanceNameDarkAqua]){
    NuxImportFixtureHelper* resizing=[NuxImportFixtureHelper new];resizing.embeddedInNux=YES;
    resizing.passwordContent=Surface(1180,700);
    resizing.passwordContent.appearance=[NSAppearance appearanceNamed:appearance];
    resizing.nuxPasswordPromptImagePath=@"assets/settings/browser-import/password-import-allow.png";
    [resizing installNuxPasswordConsentInView:resizing.passwordContent];
    RadiusSettingsOnboardingPage* page=resizing.nuxPasswordPage;
    RadiusNuxPasswordImportContent* content=(id)page.body.subviews.firstObject;
    Check([content isKindOfClass:RadiusNuxPasswordImportContent.class]&&content.centeredPrompt,"Credential page owns responsive centered content");
    NSView* illustration=content.illustration;NSRect originalImageFrame=NSZeroRect;NSUInteger index=0;
    for(NSValue* size in @[[NSValue valueWithSize:NSMakeSize(1180,700)],
                           [NSValue valueWithSize:NSMakeSize(960,680)],
                           [NSValue valueWithSize:NSMakeSize(1180,700)]]){
      [resizing.passwordContent setFrameSize:size.sizeValue];
      [page layout];[page layoutSubtreeIfNeeded];
      Check(NSEqualSizes(page.bounds.size,size.sizeValue),"Existing credential page follows its resized parent");
      Check(fabs(NSWidth(content.bounds)-(NSWidth(page.body.bounds)-48))<0.01&&NSMinX(content.frame)==24,"Credential host maintains 24pt side insets after resizing");
      Check(NSHeight(content.bounds)==NSHeight(page.body.bounds),"Credential host follows body height after resizing");
      Check(NSContainsRect(content.bounds,illustration.frame),"Swift prompt remains contained at wide and narrow sizes");
      Check(content.intro==nil&&content.instructions==nil,"Instruction text lives under the page heading, not beside the prompt");
      Check(fabs(NSMidX(illustration.frame)-NSMidX(content.bounds))<0.51,"Credential prompt remains horizontally centered");
      Check(fabs(NSMidY(illustration.frame)-NSMidY(content.bounds))<0.51,"Credential composition remains vertically centered in the body");
      NSRect prompt=[[illustration valueForKey:@"promptContentFrame"] rectValue];
      Check(fabs(NSWidth(prompt)/NSHeight(prompt)-640.0/268)<0.001,"Swift recreation preserves the reference prompt proportions");
      Check(NSWidth(illustration.frame)<=640,"Prompt stays at native reference width rather than stretching across the page");
      Check(NSHeight(illustration.frame)<=320&&content.illustration==illustration,"Resize preserves illustration identity and maximum height");
      if(index==0)originalImageFrame=illustration.frame;
      if(index==1)Check(NSWidth(illustration.frame)<=NSWidth(originalImageFrame),"Narrowing never enlarges the illustration");
      if(index==2)Check(NSEqualRects(illustration.frame,originalImageFrame),"Growing restores the original image geometry without rebuilding the page");
      Check(resizing.nuxPasswordPage==page&&resizing.finishedCount==0&&!resizing.importPasswords&&!resizing.nuxImportRequested,"Resize preserves page identity and never authorizes import");
      index++;
    }
  }
  for(NSString* appearance in @[NSAppearanceNameAqua,NSAppearanceNameDarkAqua])for(NSNumber* retry in @[@NO,@YES]){
    NuxImportFixtureHelper* access=[NuxImportFixtureHelper new];access.embeddedInNux=YES;
    access.chromeAccessContent=Surface(1180,700);access.chromeAccessRequired=YES;
    access.chromeAccessContent.appearance=[NSAppearance appearanceNamed:appearance];
    [access installChromeAccessViewInView:access.chromeAccessContent retry:retry.boolValue];
    [access showImportStepView:access.chromeAccessContent direction:1 animated:NO];
    CheckPage(access.chromeAccessContent,"Chrome access shares the canonical Settings page");
    RadiusSettingsOnboardingPage* page=(id)access.chromeAccessContent.subviews.firstObject;
    RadiusNuxImportInstructionContent* content=(id)page.body.subviews.firstObject;
    Check([content isKindOfClass:RadiusNuxImportInstructionContent.class],"Chrome access reuses the credential instruction layout");
    Check([page.titleLabel.stringValue isEqual:@"Allow access to Chrome"]&&content.centeredPrompt,"Chrome has its own centered folder-access page");
    Check([page.subtitleLabel.stringValue containsString:@"Chrome folder"]&&[page.subtitleLabel.stringValue containsString:@"system dialog"],"Chrome explains its actual folder permission");
    Check([page.subtitleLabel.stringValue containsString:@"No password is needed"],"Folder access is explicitly distinct from Keychain authorization");
    Check(content.intro==nil&&content.instructions==nil,"Chrome has no separate left-column instructions");
    Check(content.errorLabel==access.chromeAccessErrorLabel&&((content.errorLabel.stringValue.length>0)==retry.boolValue),"Chrome retains its live retry label");
    Check([content.errorLabel.textColor isEqual:NSColor.systemRedColor],"Errors use semantic color");
    Check([NSStringFromClass(content.illustration.class) isEqual:@"RadiusNuxFolderAccessPromptView"],"Folder permission shows the folder picker, never the Keychain illustration");
    for(NSValue* size in @[[NSValue valueWithSize:NSMakeSize(1180,700)],[NSValue valueWithSize:NSMakeSize(960,680)]]){
      access.chromeAccessContent.frame=NSMakeRect(0,0,size.sizeValue.width,size.sizeValue.height);
      [access.chromeAccessContent layoutSubtreeIfNeeded];[page layout];[content layout];
      Check(NSContainsRect(content.bounds,content.illustration.frame),"Folder prompt stays inside the instruction page at both NUX sizes");
      NSRect prompt=[[content.illustration valueForKey:@"promptContentFrame"] rectValue];
      Check(fabs(NSWidth(prompt)/NSHeight(prompt)-790.0/402)<0.001,"Folder prompt preserves the reference sheet proportions");
    }
    NSString* artifactDirectory=NSProcessInfo.processInfo.environment[@"RADIUS_NUX_PERMISSION_ARTIFACTS"];
    if(artifactDirectory.length&&!retry.boolValue){
      NSView* illustration=content.illustration;
      NSBitmapImageRep* bitmap=[[NSBitmapImageRep alloc] initWithBitmapDataPlanes:nil pixelsWide:NSWidth(illustration.bounds)*2
        pixelsHigh:NSHeight(illustration.bounds)*2 bitsPerSample:8 samplesPerPixel:4 hasAlpha:YES isPlanar:NO colorSpaceName:NSDeviceRGBColorSpace bytesPerRow:0 bitsPerPixel:0];
      bitmap.size=illustration.bounds.size;
      NSGraphicsContext* bitmapContext=[NSGraphicsContext graphicsContextWithBitmapImageRep:bitmap];
      [NSGraphicsContext saveGraphicsState];[NSGraphicsContext setCurrentContext:[NSGraphicsContext graphicsContextWithCGContext:bitmapContext.CGContext flipped:YES]];
      NSAffineTransform* flip=[NSAffineTransform transform];[flip translateXBy:0 yBy:NSHeight(illustration.bounds)];[flip scaleXBy:1 yBy:-1];[flip concat];
      [illustration drawRect:illustration.bounds];[NSGraphicsContext restoreGraphicsState];
      NSString* filename=[NSString stringWithFormat:@"chrome-folder-%@.png",appearance];
      Check([[bitmap representationUsingType:NSBitmapImageFileTypePNG properties:@{}] writeToFile:[artifactDirectory stringByAppendingPathComponent:filename] atomically:YES],"Folder illustration rendered for visual comparison");
    }
    Check([content.illustration hitTest:NSZeroPoint]==nil&&!content.illustration.acceptsFirstResponder,"The shared illustration is inert");
    Check(access.chromeAccessContinueButton.action==@selector(requestChromeAccess:)&&page.secondaryButton.action==@selector(skipChromeImport:),"Continue and Skip retain the original permission handlers");
    Check([access currentEmbeddedNuxForwardButton]==access.chromeAccessContinueButton,"Chrome Continue owns Enter while the permission page is visible");
    Check(page.secondaryButton.nextKeyView==access.chromeAccessContinueButton&&access.chromeAccessContinueButton.nextKeyView==page.secondaryButton,"Chrome keyboard loop retains Continue and Skip");
    NSUInteger editable=0,returns=0;
    for(NSView* view in Descendants(access.chromeAccessContent)){
      if([view isKindOfClass:NSTextField.class]&&[(NSTextField*)view isEditable])editable++;
      if([view isKindOfClass:NSButton.class]&&[[(NSButton*)view keyEquivalent] isEqual:@"\r"])returns++;
    }
    Check(editable==0&&returns==1,"Chrome illustration has no fake credential field and only one Return action");
    [access requestChromeAccess:nil];
    Check(access.chromeAccessPanel==nil&&access.finishedCount==0&&!access.importPasswords&&!access.nuxImportRequested,"Windowless presentation never opens permissions or authorizes import");
    access.chromeAccessContinueButton.enabled=NO;
    [access skipChromeImport:nil];
    Check(access.finishedCount==0,"Busy Chrome permission cannot be skipped through a stale control");
    access.chromeAccessContinueButton.enabled=YES;
    access.chromeAccessErrorLabel.stringValue=@"The selected folder could not be read. Choose the Chrome folder and try again.";
    Check(!content.errorLabel.hidden&&content.errorLabel.stringValue.length>0,"An asynchronous error is visible without rebuilding the page");
    NSRect originalImageFrame=NSZeroRect;NSUInteger index=0;
    for(NSValue* size in @[[NSValue valueWithSize:NSMakeSize(1180,700)],
                           [NSValue valueWithSize:NSMakeSize(960,680)],
                           [NSValue valueWithSize:NSMakeSize(1180,700)]]){
      [access.chromeAccessContent setFrameSize:size.sizeValue];[page layout];[page layoutSubtreeIfNeeded];
      Check(fabs(NSWidth(content.bounds)-(NSWidth(page.body.bounds)-48))<0.01&&NSMinX(content.frame)==24,"Chrome instruction host follows both resize directions with 24pt insets");
      Check(NSContainsRect(content.bounds,content.errorLabel.frame)&&NSContainsRect(content.bounds,content.illustration.frame),"Chrome error and prompt remain contained on resize");
      Check(NSMinY(content.errorLabel.frame)>=NSMaxY(content.illustration.frame)+8,"Live error sits below the prompt without overlap");
      Check(content.errorLabel.preferredMaxLayoutWidth==NSWidth(content.illustration.frame),"Retry text wraps to the centered prompt width");
      Check(fabs(NSMidX(content.illustration.frame)-NSMidX(content.bounds))<0.51,"Chrome uses the canonical centered prompt geometry");
      if(index==0)originalImageFrame=content.illustration.frame;
      if(index==2)Check(NSEqualRects(originalImageFrame,content.illustration.frame),"Chrome artwork returns to identical geometry when expanded again");
      index++;
    }
    access.chromeAccessErrorLabel.stringValue=@"";
    [content layout];
    Check(content.errorLabel.stringValue.length==0&&[access currentEmbeddedNuxForwardButton]==access.chromeAccessContinueButton,"Clearing an error preserves the permission page and Return target");
    [access skipChromeImport:nil];
    Check(access.finishedCount==1&&access.modalResponse==kBrowserImportSkipResponse&&!access.importPasswords,"Explicit Skip preserves the existing no-password outcome");
  }
  NuxImportFixtureHelper* preparation=[NuxImportFixtureHelper new];preparation.embeddedInNux=YES;
  preparation.passwordContent=Surface(1180,700);preparation.importContent=Surface(1180,700);
  [preparation showNuxKeychainPreparation];
  Check(preparation.currentImportStepContent==preparation.passwordContent&&preparation.nuxImportRequested,"Pending Keychain access keeps its explanation visible and navigation locked");
  Check(preparation.nuxPasswordButton==nil&&preparation.nuxPasswordBackButton==nil&&preparation.finishedCount==0,"Waiting cannot start another import or authorize credentials");
  Check([preparation.nuxPasswordPage.titleLabel.stringValue isEqual:@"Bring your sign-ins with you"],"Keychain access is distinct from folder access and transfer");
  [preparation showImportProgressWithPasswords:YES importItemIds:nil];
  Check(preparation.currentImportStepContent==preparation.importContent,"Resolved authorization advances to transfer");
  Check([NSApp windows].count==0,"Tests never create or display windows");
  Check(RadiusInteractionDuration==0.08,"Shared interaction timing remains 80ms");
  fprintf(stdout,"NUX import native checks: %lu checked, %lu failed\n",(unsigned long)checks,(unsigned long)failures);
} return failures ? 1 : 0; }
