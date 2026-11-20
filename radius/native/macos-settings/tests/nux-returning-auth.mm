#define main NuxExistingSuiteMain
#import "nux-settings-components.mm"
#undef main
int main() { @autoreleasepool {
  [NSApplication sharedApplication];[NSApp setActivationPolicy:NSApplicationActivationPolicyProhibited];
  actions=[NSMutableArray array];gNuxCallbackEnv=reinterpret_cast<napi_env>(1);gNuxOnActionRef=reinterpret_cast<napi_ref>(1);
  for(NSString* appearance in @[NSAppearanceNameAqua,NSAppearanceNameDarkAqua]) {
    RadiusNuxWindowController* c=Controller(NSMakeSize(1180,760),appearance);
    c.configuration=@{@"authenticationOnly":@YES,@"assets":@{}};
    for(NSString* mode in @[@"signin",@"signup"]){
      [c renderAuthFormSceneWithMode:mode email:@"synthetic@example.invalid" error:@"" busy:NO];
      Check([c.phase isEqual:@"auth"],@"Returning route stays in native auth");
      Check(c.authSignupMode==[mode isEqual:@"signup"],@"Both native auth modes remain available");
      Check(![c canNavigateBackward]&&![c shouldShowBottomNavigation],@"Completed user cannot navigate back into tutorial/setup");
      [c navigateBackward:nil];Check([c.phase isEqual:@"auth"],@"Stale Back callback cannot reopen tutorial");
      for(RadiusSettingsOnboardingPage* page in ViewsOfClass(c.currentSceneContainer,RadiusSettingsOnboardingPage.class))Check(page.progress.hidden,@"Reauthentication does not claim another setup progress sequence");
    }
    [c renderAuthFormSceneWithMode:@"signin" email:@"synthetic@example.invalid" error:@"" busy:NO authStep:@"verify-email"];
    Check([c canNavigateBackward],@"Verification can still return to account credentials");
    [actions removeAllObjects];[c navigateBackward:nil];ExpectAction(@{@"type":@"auth-verification-back"},@"Verification Back uses auth action, not tutorial");
    for(NSString* step in @[@"credentials",@"verify-email"]){
      [c renderAuthFormSceneWithMode:@"signin" email:@"synthetic@example.invalid" error:@"" busy:YES authStep:step];
      [c mergeConfigurationWithData:@{@"authHandoffReady":@YES}];
      [c setAuthBusy:NO];
      Check([c.authSubmitButton.title isEqual:@"Open Radius"]&&c.authSubmitButton.enabled,@"Failed handoff exposes enabled browser retry");
      Check(c.panel.firstResponder==c.authSubmitButton,@"Browser retry receives keyboard focus");
      Check(!c.authEmailField.enabled&&!c.authPasswordField.enabled&&!c.authGoogleButton.enabled&&!c.authGithubButton.enabled&&!c.authModeButton.enabled,@"Successful authentication cannot be resubmitted while retrying handoff");
      [actions removeAllObjects];
      if([step isEqual:@"verify-email"])[c submitAuthVerificationCode:c.authSubmitButton];else[c submitAuthForm:c.authSubmitButton];
      ExpectAction(@{@"type":@"close"},@"Retry emits browser completion, not credentials or verification");
      Check(c.authBusy,@"Retry coalesces duplicate input");
      [actions removeAllObjects];[c submitAuthForm:c.authSubmitButton];Check(actions.count==0,@"Busy retry cannot submit again");
      [c mergeConfigurationWithData:@{@"authHandoffReady":@NO}];
    }
    Check(!RadiusNuxAuthHandoffReady(@{@"authHandoffReady":@YES}),@"Only returning authenticated handoff can change primary action");
    Check(!RadiusNuxAuthHandoffReady(@{@"authenticationOnly":@YES}),@"Returning auth still requires confirmed account success");
    Dispose(c);
  }
  printf("Returning native auth: %lu checks, %lu failures\n",(unsigned long)checks,(unsigned long)failures);return failures?1:0;
}}
