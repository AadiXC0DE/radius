// Actual production account UI and callback serialization; unshown windows,
// synthetic data, no provider/network/profile operations.
#define main NuxExistingSuiteMain
#import "nux-settings-components.mm"
#undef main

@interface LegalKeyboardPanel : NuxUnshownPanel
@property(nonatomic) BOOL simulateKeyWindow;
@end
@implementation LegalKeyboardPanel
- (BOOL)isVisible { return self.simulateKeyWindow || [super isVisible]; }
- (BOOL)isKeyWindow { return self.simulateKeyWindow; }
@end

static NSEvent* Key(NSWindow* window, NSString* text, unsigned short code, BOOL reverse=NO) {
  return [NSEvent keyEventWithType:NSEventTypeKeyDown location:NSZeroPoint
    modifierFlags:reverse?NSEventModifierFlagShift:0 timestamp:0 windowNumber:window.windowNumber
    context:nil characters:text charactersIgnoringModifiers:text isARepeat:NO keyCode:code];
}

static NSButton* LegalButton(NSView* root, NSString* title) {
  for (NSButton* button in ViewsOfClass(root, NSButton.class)) if ([button.title isEqual:title]) return button;
  return nil;
}

int main(int argc, char** argv) { @autoreleasepool {
  [NSApplication sharedApplication];[NSApp setActivationPolicy:NSApplicationActivationPolicyProhibited];
  actions=[NSMutableArray array];gNuxCallbackEnv=reinterpret_cast<napi_env>(1);gNuxOnActionRef=reinterpret_cast<napi_ref>(1);
  for (NSString* appearance in @[NSAppearanceNameAqua,NSAppearanceNameDarkAqua]) {
    for (NSValue* size in @[[NSValue valueWithSize:NSMakeSize(960,700)],[NSValue valueWithSize:NSMakeSize(1180,760)]]) {
      RadiusNuxWindowController* c=Controller(size.sizeValue,appearance);
      NSPanel* original=c.panel;
      LegalKeyboardPanel* panel=[[LegalKeyboardPanel alloc]initWithContentRect:original.frame
        styleMask:NSWindowStyleMaskBorderless|NSWindowStyleMaskNonactivatingPanel backing:NSBackingStoreBuffered defer:NO];
      panel.releasedWhenClosed=NO;panel.appearance=original.appearance;
      panel.contentView=c.sceneView;c.panel=panel;[original close];
      NSRect google=NSZeroRect;
      for (NSString* mode in @[@"signup",@"signin",@"signup"]) {
        [c renderAuthFormSceneWithMode:mode email:@"" error:@"" busy:NO];
        [c.panel.contentView layoutSubtreeIfNeeded];
        if(NSIsEmptyRect(google))google=c.authGoogleButton.frame;
        Check(NSEqualRects(c.authGoogleButton.frame,google),@"Mode switching keeps existing provider targets anchored");
        for (NSNumber* busy in @[@NO,@YES]) {
          [c setAuthBusy:busy.boolValue];
          for (NSString* title in @[@"Terms of Service",@"Privacy Policy"]) {
            NSButton* link=LegalButton(c.currentSceneContainer,title);
            Check(link!=nil,[@"Visible legal link: " stringByAppendingString:title]);
            if(!link)continue;
            Check(!link.hidden&&link.enabled&&link.alphaValue==1,@"Legal information remains readable during authentication");
            Check([link.accessibilityRole isEqual:NSAccessibilityLinkRole]&&[link.accessibilityLabel isEqual:title],@"Legal links expose native role/name");
            Check(NSContainsRect(link.superview.bounds,link.frame),@"Link stays in scrollable form bounds");
            Check(NSMinY(link.frame)>=NSMaxY(c.authModeButton.frame),@"Links do not overlap account switch controls");
            Check(!NSIntersectsRect(link.frame,c.authSubmitButton.frame),@"Link target does not cover submit");
            [actions removeAllObjects];[link performClick:nil];
            Require(actions.count==1,@"One legal-link activation emits one semantic request");
            Check([actions.firstObject isEqual:@{@"type":@"open-legal-document",@"document":[title hasPrefix:@"Terms"]?@"terms":@"privacy"}],@"Request contains an allowlisted document, not a URL");
            Check([c.phase isEqual:@"auth"]&&c.authEmailField.stringValue.length==0&&c.authPasswordField.stringValue.length==0,@"Viewing legal information does not authenticate, navigate setup or mutate fields");
          }
        }
        [c setAuthBusy:NO];
        panel.simulateKeyWindow=YES;
        NSButton* keyboardTerms=LegalButton(c.currentSceneContainer,@"Terms of Service");
        NSButton* keyboardPrivacy=LegalButton(c.currentSceneContainer,@"Privacy Policy");
        if(keyboardTerms&&keyboardPrivacy){
          [panel makeFirstResponder:c.authSignupMode?c.authConfirmField:c.authPasswordField];
          Check([c handleAuthTabKeyEquivalent:Key(panel,@"\t",48)]&&panel.firstResponder==keyboardTerms,@"Tab after last credential reaches Terms");
          Check([c handleAuthTabKeyEquivalent:Key(panel,@"\t",48)]&&panel.firstResponder==keyboardPrivacy,@"Next Tab reaches Privacy");
          [actions removeAllObjects];
          Check([c handlePrimaryReturnKeyEquivalent:Key(panel,@"\r",36)],@"Return activates focused legal link");
          Check(actions.count==1&&[actions.firstObject[@"document"] isEqual:@"privacy"],@"Return opens legal document, never submits credentials");
          Check([c handleAuthTabKeyEquivalent:Key(panel,@"\t",48,YES)]&&panel.firstResponder==keyboardTerms,@"Shift-Tab returns to Terms");
          [c setAuthBusy:YES];[panel makeFirstResponder:keyboardTerms];
          Check([c handleAuthTabKeyEquivalent:Key(panel,@"\t",48)]&&panel.firstResponder==keyboardPrivacy,@"Busy authentication still allows legal-link keyboard navigation");
          [c setAuthBusy:NO];
        }
        panel.simulateKeyWindow=NO;
        [c showAuthError:@"Synthetic authentication error"];
        NSButton* terms=LegalButton(c.currentSceneContainer,@"Terms of Service");
        if(terms)Check(NSMinY(terms.frame)>=NSMaxY(c.authModeButton.frame),@"Errors keep legal links below controls");
      }
      Dispose(c);
    }
  }
  printf("Native auth legal links: %lu checks, %lu failures\n",(unsigned long)checks,(unsigned long)failures);
  return failures?1:0;
}}
