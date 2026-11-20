// Offscreen production AppKit hit-testing. No browser data, providers, picker,
// modal loop, window ordering, app activation, or display creation.
#import "../src/macos_settings_bridge.mm"
#include <stdio.h>

@interface ImportNavigationFixture : BrowserImportDialogHelper
@property(nonatomic) NSUInteger finishedCount;
@end
@implementation ImportNavigationFixture
- (void)refreshEmbeddedNuxNavigation {}
- (void)finishWithResponse:(NSModalResponse)response panel:(NSWindow*)panel closePanel:(BOOL)closePanel importPasswords:(BOOL)passwords {
  self.modalResponse=response;self.importPasswords=passwords;self.finishedCount++;
}
@end

int main(void) {@autoreleasepool {
  [NSApplication sharedApplication];
  [NSApp setActivationPolicy:NSApplicationActivationPolicyProhibited];
  NSUInteger failures=0;
  for(NSNumber* width in @[@720,@940,@1200]) {
    FlippedView* scene=[[FlippedView alloc] initWithFrame:NSMakeRect(0,0,width.doubleValue,700)];
    FlippedView* root=[[FlippedView alloc] initWithFrame:scene.frame];[root addSubview:scene];
    FlippedView* host=[[FlippedView alloc] initWithFrame:scene.bounds];[scene addSubview:host];
    RadiusNuxWindowController* controller=[RadiusNuxWindowController new];
    controller.phase=@"import";controller.embeddedImportContentView=host;
    // Same layering as installImportContentViewWithSize:delegate:.
    [controller addBottomNavigationToScene:scene];
    ImportNavigationFixture* helper=[ImportNavigationFixture new];helper.embeddedInNux=YES;
    helper.sourceContent=[[FlippedView alloc] initWithFrame:host.bounds];
    helper.safariContent=[[FlippedView alloc] initWithFrame:host.bounds];
    [host addSubview:helper.safariContent];
    [helper installSafariImportViewInView:helper.safariContent imagePath:@"" targetAppName:@"Fixture"];
    helper.currentImportStepContent=helper.safariContent;
    RadiusSettingsOnboardingPage* page=(id)helper.safariContent.subviews.firstObject;
    [page layoutSubtreeIfNeeded];
    NSButton* back=nil;
    for(NSView* view in page.footer.subviews)
      if([view isKindOfClass:NSButton.class]&&[(NSButton*)view action]==@selector(nuxSpacesBack:))back=(id)view;
    NSPoint point=[back convertPoint:NSMakePoint(NSMidX(back.bounds),NSMidY(back.bounds)) toView:scene];
    fprintf(stdout,"back=%s footer=%s point=%s outer=%s outerHidden=%d pageFrame=%s\n",NSStringFromRect(back.frame).UTF8String,NSStringFromRect(page.footer.frame).UTF8String,NSStringFromPoint(point).UTF8String,NSStringFromRect(controller.navigationBackButton.frame).UTF8String,controller.navigationBackButton.hidden,NSStringFromRect(page.frame).UTF8String);
    NSView* hit=[scene hitTest:point];
    BOOL reachable=hit==back;
    fprintf(stdout,"width=%.0f back=%s hit=%s enabled=%d\n",width.doubleValue,reachable?"reachable":"BLOCKED",NSStringFromClass(hit.class).UTF8String,[hit isKindOfClass:NSControl.class]?[(NSControl*)hit isEnabled]:-1);
    if(!reachable){failures++;continue;}
    [NSApp sendAction:back.action to:back.target from:back];
    if(helper.finishedCount!=1||helper.modalResponse!=kBrowserImportBackResponse||helper.importPasswords)failures++;
    if(helper.nuxSafariButton.enabled)failures++;
    // No archive (including picker cancellation) must still allow Back. A
    // selected archive enables Continue without authorizing any import yet.
    [helper finishSafariArchiveSelection:@"" fromWindow:nil];
    if(helper.nuxSafariButton.enabled||helper.finishedCount!=1)failures++;
    [helper finishSafariArchiveSelection:@"/synthetic/export.zip" fromWindow:nil];
    if(!helper.nuxSafariButton.enabled||helper.finishedCount!=1)failures++;
    [helper continueNuxSafariArchive:helper.nuxSafariButton];
    if(helper.finishedCount!=2||helper.modalResponse!=kBrowserImportSafariArchiveResponse||helper.importPasswords)failures++;
    // Import execution owns completion: the same Back action must not cancel
    // a running commit, and stale archive selections must be ignored.
    helper.nuxImportRequested=YES;
    [helper nuxSpacesBack:back];
    [helper finishSafariArchiveSelection:@"/synthetic/stale.zip" fromWindow:nil];
    if(helper.finishedCount!=2||![helper.safariArchivePath isEqual:@"/synthetic/export.zip"])failures++;
    // A non-embedded import and unrelated setup phases retain host navigation.
    controller.embeddedImportContentView=nil;
    [controller addBottomNavigationToScene:scene];
    if(!controller.navigationBackButton)failures++;
    controller.phase=@"privacy";
    [controller addBottomNavigationToScene:scene];
    if(!controller.navigationBackButton.enabled)failures++;
  }
  fprintf(stdout,"failures=%lu\n",(unsigned long)failures);
  return failures?1:0;
}}
