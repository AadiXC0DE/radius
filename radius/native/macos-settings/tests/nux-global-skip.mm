#define main NuxExistingSuiteMain
#import "nux-settings-components.mm"
#undef main

@interface SkipKeyboardPanel : NuxUnshownPanel
@property(nonatomic) BOOL simulateKeyWindow;
@end
@implementation SkipKeyboardPanel
- (BOOL)isVisible { return self.simulateKeyWindow || [super isVisible]; }
- (BOOL)isKeyWindow { return self.simulateKeyWindow; }
@end
static NSEvent* SkipKey(NSWindow* panel,NSString* text,unsigned short code,BOOL reverse=NO) {
  return [NSEvent keyEventWithType:NSEventTypeKeyDown location:NSZeroPoint modifierFlags:reverse?NSEventModifierFlagShift:0 timestamp:0 windowNumber:panel.windowNumber context:nil characters:text charactersIgnoringModifiers:text isARepeat:NO keyCode:code];
}
static NSBitmapImageRep* DrawnSkip(RadiusSettingsActionButton* button) {
  NSBitmapImageRep* bitmap=[[NSBitmapImageRep alloc]initWithBitmapDataPlanes:nil pixelsWide:160 pixelsHigh:32
    bitsPerSample:8 samplesPerPixel:4 hasAlpha:YES isPlanar:NO colorSpaceName:NSCalibratedRGBColorSpace bytesPerRow:0 bitsPerPixel:0];
  [NSGraphicsContext saveGraphicsState];
  [NSGraphicsContext setCurrentContext:[NSGraphicsContext graphicsContextWithBitmapImageRep:bitmap]];
  [button.effectiveAppearance performAsCurrentDrawingAppearance:^{[button drawRect:button.bounds];}];
  [NSGraphicsContext restoreGraphicsState];
  return bitmap;
}
static NSData* SkipPixels(RadiusSettingsActionButton* button) {
  NSBitmapImageRep* bitmap=DrawnSkip(button);
  return [NSData dataWithBytes:bitmap.bitmapData length:bitmap.bytesPerRow*bitmap.pixelsHigh];
}
int main() { @autoreleasepool {
  [NSApplication sharedApplication];[NSApp setActivationPolicy:NSApplicationActivationPolicyProhibited];
  actions=[NSMutableArray array];gNuxCallbackEnv=reinterpret_cast<napi_env>(1);gNuxOnActionRef=reinterpret_cast<napi_ref>(1);
  NSArray* optional=@[@"welcome",@"postcard",@"import",@"import-result",@"appearance",@"password-setup",@"subscription",@"privacy",@"default-browser",@"stamp"];
  for(NSString* appearance in @[NSAppearanceNameAqua,NSAppearanceNameDarkAqua]) {
    for(NSValue* size in @[[NSValue valueWithSize:NSMakeSize(960,700)],[NSValue valueWithSize:NSMakeSize(1180,760)]]) {
      RadiusNuxWindowController* c=Controller(size.sizeValue,appearance);
      NSPanel* original=c.panel;
      SkipKeyboardPanel* panel=[[SkipKeyboardPanel alloc]initWithContentRect:original.frame styleMask:NSWindowStyleMaskBorderless|NSWindowStyleMaskNonactivatingPanel backing:NSBackingStoreBuffered defer:NO];
      panel.releasedWhenClosed=NO;panel.appearance=original.appearance;c.panel=panel;[original close];
      FlippedView* root=[[FlippedView alloc]initWithFrame:c.sceneView.bounds];
      [c.sceneView removeFromSuperview];panel.contentView=root;c.backdropView=(id)root;[root addSubview:c.sceneView];
      // Replayed optional pages, including legacy welcome, cannot grant login.
      for(NSString* phase in [@[@"splash",@"intro",@"auth"] arrayByAddingObjectsFromArray:optional]) {
        [c sceneContainerForPhase:phase animated:NO direction:0 resetTimers:YES];
        NSButton* skip=Button(root,@"nux-skip-onboarding");
        Check(skip.hidden&&!skip.enabled&&!skip.accessibilityElement,@"No visible, actionable or AX Skip before account auth");
        [actions removeAllObjects];[c skipOnboarding:nil];
        Check(actions.count==0,@"Stale native target cannot bypass hidden Skip");
      }
      [c updateWithData:@{@"phase":@"subscription",@"accountAuthenticated":@YES}];
      NSButton* previous=c.skipOnboardingButton;
      for(NSString* phase in optional) {
        [c sceneContainerForPhase:phase animated:NO direction:0 resetTimers:YES];
        RadiusSettingsActionButton* skip=(id)c.skipOnboardingButton;
        Check(skip==previous&&skip.superview==root,@"One global Skip survives optional scenes");
        Check(!skip.hidden&&skip.enabled&&skip.accessibilityElement,@"Skip is available after login");
        Check([skip.accessibilityLabel isEqual:@"Skip onboarding"],@"Native accessibility label retained");
        Check(NSContainsRect(root.bounds,skip.frame)&&NSMaxX(skip.frame)>NSWidth(root.bounds)-40&&NSMinY(skip.frame)<40,@"Skip stays top right and contained");
        Check(NSHeight(skip.frame)>=28,@"Text-only Skip retains full hit target");
        Check([skip.font isEqual:[NSFont systemFontOfSize:13 weight:NSFontWeightRegular]],@"Skip uses regular system text at the existing 13-point size");
        for(NSNumber* state in @[@0,@1,@2]) {
          skip.hovered=state.intValue==1;[skip highlight:state.intValue==2];
          Check([DrawnSkip(skip) colorAtX:8 y:16].alphaComponent<.01,@"No background at rest, hover or press");
          NSFont* actualFont=skip.font;
          NSData* actualPixels=SkipPixels(skip);
          skip.font=[NSFont systemFontOfSize:13 weight:NSFontWeightRegular];
          Check([actualPixels isEqualToData:SkipPixels(skip)],@"Rendered Skip glyphs match regular weight at rest, hover and press");
          skip.font=[NSFont systemFontOfSize:13 weight:NSFontWeightSemibold];
          Check(![actualPixels isEqualToData:SkipPixels(skip)],@"Rendered Skip glyphs differ from the old semibold weight");
          skip.font=actualFont;
        }
        skip.hovered=NO;[skip highlight:NO];[actions removeAllObjects];[skip performClick:nil];
        ExpectAction(@{@"type":@"skip-onboarding"},@"Skip emits only an account-gated request");
      }
      panel.simulateKeyWindow=YES;
      [c sceneContainerForPhase:@"import" animated:NO direction:0 resetTimers:YES];
      NuxImportCompletionProbe* helper=[NuxImportCompletionProbe new];
      helper.embeddedInNux=YES;helper.sourceContent=c.currentSceneContainer;
      [helper installNuxSourceInView:c.currentSceneContainer browserCards:@[
        @{@"browser":@"chrome",@"browserName":@"Chrome",@"profiles":@[],@"importItems":@[]},
        @{@"browser":@"brave",@"browserName":@"Brave",@"profiles":@[],@"importItems":@[]}]
        warnings:@[] targetAppName:@"Radius"];
      c.embeddedImportContentView=c.currentSceneContainer;
      c.embeddedImportForwardActionButton=helper.nextButton;
      NSView* firstChooser=helper.browserCardButtons[@"chrome"];
      Require(firstChooser&&[c embeddedImportKeyboardNavigationViews].firstObject==firstChooser,@"Start at the actual first browser chooser control");
      for(NSNumber* reverse in @[@NO,@YES]) {
        [panel makeFirstResponder:firstChooser];
        BOOL reachedSkip=NO;
        for(NSUInteger i=0;i<[c embeddedImportKeyboardNavigationViews].count;i++) {
          Check([c handleEmbeddedImportTabKeyEquivalent:SkipKey(panel,@"\t",48,reverse.boolValue)],@"Import Tab is handled by the production loop");
          if(panel.firstResponder==c.skipOnboardingButton){reachedSkip=YES;break;}
        }
        Check(reachedSkip,reverse.boolValue?@"Shift-Tab reaches Skip from the first chooser":@"Tab reaches Skip from the first chooser");
        if(reachedSkip){
          [actions removeAllObjects];
          Check([c handlePrimaryReturnKeyEquivalent:SkipKey(panel,@"\r",36)],@"Return activates Skip reached through chooser navigation");
          ExpectAction(@{@"type":@"skip-onboarding"},@"Keyboard Skip preserves main auth boundary");
          Check([c handleEmbeddedImportTabKeyEquivalent:SkipKey(panel,@"\t",48,reverse.boolValue)]&&panel.firstResponder!=c.skipOnboardingButton,@"Tab continues out of Skip rather than trapping focus");
        }
      }
      for(NSNumber* disabled in @[@NO,@YES]) {
        c.skipOnboardingButton.hidden=!disabled.boolValue;c.skipOnboardingButton.enabled=!disabled.boolValue;
        Check(![[c embeddedImportKeyboardNavigationViews] containsObject:c.skipOnboardingButton],@"Hidden or disabled Skip is excluded from the import key loop");
      }
      [c updateSkipOnboardingForPhase:@"import"];
      c.nuxConfirmationOverlay=[[ModalScrimView alloc]initWithFrame:root.bounds];[root addSubview:c.nuxConfirmationOverlay];
      c.nuxConfirmationPrimaryButton=RadiusOnboardingAction(@"Continue",nil,nullptr,YES);
      c.nuxConfirmationSecondaryButton=RadiusOnboardingAction(@"Cancel",nil,nullptr,NO);
      [c.nuxConfirmationOverlay addSubview:c.nuxConfirmationPrimaryButton];[c.nuxConfirmationOverlay addSubview:c.nuxConfirmationSecondaryButton];
      [panel makeFirstResponder:c.nuxConfirmationPrimaryButton];
      for(NSNumber* reverse in @[@NO,@YES]) {
        Check([c handleEmbeddedImportTabKeyEquivalent:SkipKey(panel,@"\t",48,reverse.boolValue)]&&panel.firstResponder!=c.skipOnboardingButton,@"Confirmation owns Tab and Shift-Tab; background Skip cannot steal focus");
      }
      [c.nuxConfirmationOverlay removeFromSuperview];c.nuxConfirmationOverlay=nil;
      c.nuxConfirmationPrimaryButton=nil;c.nuxConfirmationSecondaryButton=nil;
      [c updateWithData:@{@"accountAuthenticated":@NO}];
      Check(![[c embeddedImportKeyboardNavigationViews] containsObject:c.skipOnboardingButton],@"Revoked auth removes Skip from import navigation");
      for(NSString* step in @[@"credentials",@"verify-email"]) {
        [c renderAuthFormSceneWithMode:@"signup" email:@"" error:@"Synthetic auth error" busy:NO authStep:step];
        Check(!c.accountAuthenticated&&c.skipOnboardingButton.hidden&&!c.skipOnboardingButton.enabled,@"Native Back/reauth immediately revokes Skip");
        Check(panel.firstResponder!=c.skipOnboardingButton,@"Hidden Skip cannot retain focus");
        NSArray<NSTextField*>* fields=[c authKeyboardNavigationFields];Require(fields.count>0,@"Real auth fields present");
        [panel makeFirstResponder:fields.lastObject];
        if (RadiusNuxViewTreeIsVisibleForPrimaryReturn(c.authTermsButton,panel)) {
          Check([c handleAuthTabKeyEquivalent:SkipKey(panel,@"\t",48)]&&panel.firstResponder==c.authTermsButton,@"Auth Tab retains nightly Terms link before wrapping");
          Check([c handleAuthTabKeyEquivalent:SkipKey(panel,@"\t",48)]&&panel.firstResponder==c.authPrivacyButton,@"Auth Tab retains nightly Privacy link, never hidden Skip");
          Check([c handleAuthTabKeyEquivalent:SkipKey(panel,@"\t",48)]&&[c authField:fields.firstObject matchesFirstResponder:panel.firstResponder],@"Privacy wraps to credentials");
          Check([c handleAuthTabKeyEquivalent:SkipKey(panel,@"\t",48,YES)]&&panel.firstResponder==c.authPrivacyButton,@"Reverse Tab retains Privacy");
          Check([c handleAuthTabKeyEquivalent:SkipKey(panel,@"\t",48,YES)]&&panel.firstResponder==c.authTermsButton,@"Reverse Tab retains Terms");
        } else {
          Check([c handleAuthTabKeyEquivalent:SkipKey(panel,@"\t",48)]&&[c authField:fields.firstObject matchesFirstResponder:panel.firstResponder],@"Auth Tab wraps without hidden Skip");
        }
        Check([c handleAuthTabKeyEquivalent:SkipKey(panel,@"\t",48,YES)]&&[c authField:fields.lastObject matchesFirstResponder:panel.firstResponder],@"Auth Shift-Tab wraps to last field");
        [c updateWithData:@{@"phase":@"auth",@"busy":@YES,@"error":@"Retry"}];
        Check(c.skipOnboardingButton.hidden,@"Auth busy/error cannot expose Skip");
      }
      [c updateWithData:@{@"phase":@"welcome"}];
      Check(c.skipOnboardingButton.hidden,@"Legacy welcome after reauth does not imply success");
      [c updateWithData:@{@"phase":@"subscription",@"accountAuthenticated":@YES}];
      Check(!c.skipOnboardingButton.hidden,@"Confirmed reauth restores Skip");
      [c updateWithData:@{@"accountAuthenticated":@NO}];
      Check(c.skipOnboardingButton.hidden&&!c.skipOnboardingButton.enabled,@"Revocation hides Skip without changing page");
      c.configuration=@{@"authenticationOnly":@YES};
      [c updateWithData:@{@"phase":@"subscription",@"accountAuthenticated":@YES}];
      Check(c.skipOnboardingButton.hidden&&!c.skipOnboardingButton.enabled,@"Returning auth never exposes optional setup Skip, even for a stale optional phase");
      c.configuration=@{};
      [c renderSplashScene];
      for(NSView* view in Descendants(root))if(DrawnWithinRoot(view,root))
        Check(![DrawnControlText(view) hasPrefix:@"Skip"],@"Welcome/tutorial has no pre-login Skip label");
      panel.simulateKeyWindow=NO;Dispose(c);
    }
  }
  RadiusSettingsActionButton* ordinary=RadiusOnboardingAction(@"Continue",nil,nullptr,YES);
  Check([ordinary.font isEqual:[NSFont systemFontOfSize:13 weight:NSFontWeightSemibold]],@"Other onboarding actions retain their existing typography");
  printf("Native global Skip: %lu checks, %lu failures\n",(unsigned long)checks,(unsigned long)failures);
  return failures?1:0;
}}
