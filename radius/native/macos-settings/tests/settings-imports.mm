// Real Settings controller; fixture-only actions, no credentials or preferences.
#import <AppKit/AppKit.h>
static NSString* capturedImportAction;
static NSString* importActionReply;
#define RADIUS_SETTINGS_STUB_ACTION(json) capturedImportAction=[json copy]
#define RADIUS_SETTINGS_STUB_ACTION_REPLY(json) importActionReply
#import "../src/macos_settings_bridge.mm"
static void Check(BOOL ok, NSString* message) { if (!ok) { NSLog(@"FAIL: %@",message); exit(1); } }
static NSArray<NSView*>* Descendants(NSView* root) {
  NSMutableArray* views=[NSMutableArray array];
  for(NSView* child in root.subviews){[views addObject:child];[views addObjectsFromArray:Descendants(child)];}
  return views;
}
int main(int argc,char**argv){@autoreleasepool{
  Check(argc==3,@"Supply fixtures and artifact directory");
  [NSApplication sharedApplication];[NSApp setActivationPolicy:NSApplicationActivationPolicyAccessory];
  NSDictionary* fixtures=[NSJSONSerialization JSONObjectWithData:[NSData dataWithContentsOfFile:[NSString stringWithUTF8String:argv[1]]] options:0 error:nil];
  Check(fixtures.count>0,@"Flow snapshots load");
  NSString* artifacts=[NSString stringWithUTF8String:argv[2]];
  [NSFileManager.defaultManager createDirectoryAtPath:artifacts withIntermediateDirectories:YES attributes:nil error:nil];
  PreferencesWindowController* controller=[PreferencesWindowController new];
  NSString* longPreview=@"Arc · A long source profile name with project details and 日本語 to distinguish otherwise identical Spaces · 1 pinned · 20 other · 3 groups";
  for(NSNumber* width in @[@320,@560]) {
    RadiusSettingsImportChoiceRow* row=[RadiusSettingsImportChoiceRow buttonWithTitle:@"Project" target:nil action:nil];
    row.detail=longPreview;row.wrapsDetail=YES;
    NSTextField* measure=[NSTextField wrappingLabelWithString:longPreview];measure.font=[NSFont systemFontOfSize:12];
    CGFloat height=ceil([measure.cell cellSizeForBounds:NSMakeRect(0,0,width.doubleValue-48,CGFLOAT_MAX)].height);
    row.frame=NSMakeRect(0,0,width.doubleValue,height+39);
    Check([row detailDrawingRect].size.height>=height,@"Long source-profile preview uses the measured multi-line height");
    Check(NSMaxY([row detailDrawingRect])<=NSHeight(row.bounds)-9,@"Wrapped preview stays within its selectable row");
  }
  NSMutableDictionary* panes=[@{@"spaces":fixtures[@"spaces-section"],@"profiles":fixtures[@"profiles-section"],@"extensions":fixtures[@"extensions-section"],@"imports":fixtures[@"home"]} mutableCopy];
  panes[@"general"]=fixtures[@"general-section"];panes[@"autofill"]=fixtures[@"autofill-section"];panes[@"saved-data"]=fixtures[@"saved-passwords"];
  NSDictionary* snapshot=@{@"selectedPaneId":@"spaces",@"panes":panes,@"toolbarItems":@[@{@"id":@"spaces",@"paneId":@"spaces"},@{@"id":@"profiles",@"paneId":@"profiles"},@{@"id":@"extensions",@"paneId":@"extensions"}]};
  controller.snapshot=snapshot;
  controller.selectedPaneId=@"spaces";[controller rebuildToolbar];[controller rebuildPaneContent];
  NSButton* entry=[NSButton buttonWithTitle:@"Bring In" target:nil action:nil];
  NSDictionary* action=@{@"type":@"import-data",@"operation":@"open",@"kind":@"tabs"};
  objc_setAssociatedObject(entry,kActionPayloadKey,action,OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  [controller performNativeRowAction:entry];
  Check([controller.selectedPaneId isEqual:@"imports"],@"Section action opens the import detail");
  Check([capturedImportAction containsString:@"import-data"],@"Entry dispatches import action");
  panes[@"imports"]=fixtures[@"profiles"];[controller rebuildToolbar];
  Check([controller.settingsSidebar.selectedPaneId isEqual:@"spaces"],@"Spaces stays highlighted during import");
  [controller settingsGoBack:nil];
  Check([controller.selectedPaneId isEqual:@"spaces"],@"Back restores the owning section");
  Check(panes[@"passwords"]==nil,@"Password import does not need the unavailable management pane");
  [controller visitSettingsRoute:@{@"paneId":@"general"}];
  NSPopUpButton* profileImport=nil;
  for(NSView* view in Descendants(controller.paneContainer))if([view isKindOfClass:NSPopUpButton.class] && [[(NSPopUpButton*)view accessibilityLabel] isEqual:@"Bring in passwords"])profileImport=(id)view;
  Check(profileImport!=nil,@"General retains the password-only import menu");
  [profileImport selectItemAtIndex:2];[controller settingsPopupSelectionChanged:profileImport];
  NSDictionary* profileAction=[NSJSONSerialization JSONObjectWithData:[capturedImportAction dataUsingEncoding:NSUTF8StringEncoding] options:0 error:nil];
  Check([profileAction[@"kind"] isEqual:@"passwords"],@"Passwords import has the right data category");
  [controller settingsGoBack:nil];
  Check([controller.selectedPaneId isEqual:@"general"],@"Back restores General");
  // Keep the existing management-pane component check independent of its
  // availability gate; password import no longer depends on this pane.
  panes[@"passwords"]=fixtures[@"passwords-section"];
  [controller visitSettingsRoute:@{@"paneId":@"passwords"}];
  NSButton* library=[NSButton new];
  objc_setAssociatedObject(library,kActionPayloadKey,@{@"type":@"saved-data",@"operation":@"open",@"kind":@"passwords"},OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  [controller performNativeRowAction:library];
  Check([controller.selectedPaneId isEqual:@"saved-data"],@"Saved passwords opens in native Settings");
  [controller settingsGoBack:nil];Check([controller.selectedPaneId isEqual:@"passwords"],@"Library back returns to Passwords");
  [controller selectPane:@"extensions" emitAction:YES];
  NSPopUpButton* popup=[NSPopUpButton new];[popup addItemWithTitle:@"Chrome"];
  objc_setAssociatedObject(popup.selectedItem,kActionPayloadKey,@{@"type":@"import-data",@"operation":@"source",@"kind":@"extensions",@"source":@"chrome"},OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  // The pane on hand is the previous import's finished review; the handler answers with this pick's discovery.
  importActionReply=JsonString(@{@"panes":@{@"imports":fixtures[@"loading-spaces"]}});
  [controller settingsPopupSelectionChanged:popup];
  importActionReply=nil;
  Check([controller.selectedPaneId isEqual:@"imports"],@"Source menus also navigate into imports");
  NSUInteger openingSpinners=0,previousChoices=0;
  for(NSView* view in Descendants(controller.paneContainer)){
    if([view isKindOfClass:NSProgressIndicator.class])openingSpinners++;
    if([view isKindOfClass:RadiusSettingsImportChoiceRow.class])previousChoices++;
  }
  Check(openingSpinners==1 && previousChoices==0,@"A source pick opens on its own discovery, never the previous import's review");
  controller.snapshot=snapshot;
  for(NSString* theme in @[@"light",@"dark"]){
    controller.window.appearance=[NSAppearance appearanceNamed:[theme isEqual:@"dark"]?NSAppearanceNameDarkAqua:NSAppearanceNameAqua];
    for(NSString* name in fixtures){
      NSDictionary* fixture=fixtures[name];panes[fixture[@"id"]]=fixture;
      [controller visitSettingsRoute:[name isEqual:@"space-origin-detail"]?@{@"paneId":@"spaces",@"spaceId":@"imported-work"}:[name isEqual:@"profile-detail"]?@{@"paneId":@"profiles",@"profileId":@"work"}:@{@"paneId":fixture[@"id"]}];
      [controller rebuildPaneContent];[controller.paneContainer layoutSubtreeIfNeeded];
      if([name isEqual:@"space-origin-detail"]){
        NSButton* link=nil;
        for(NSView* view in Descendants(controller.paneContainer))if([view isKindOfClass:NSButton.class]&&[[(NSButton*)view title] isEqual:@"Same sign-ins as Reading"])link=(id)view;
        Check(link!=nil,@"The actual shared-sign-in relationship is linked");
        [link performClick:nil];Check([controller.selectedSpaceId isEqual:@"imported-reading"],@"The sign-in link opens its related space");
        [controller visitSettingsRoute:@{@"paneId":@"spaces",@"spaceId":@"imported-work"}];
      }
      if([fixture[@"id"] isEqual:@"imports"]){
        BOOL styledHeader=NO;
        for(NSView* view in controller.paneContainer.subviews)if([view isKindOfClass:RadiusSettingsIconView.class]){
          RadiusSettingsIconView* icon=(id)view;
          styledHeader=[icon.paneId isEqual:fixture[@"parentPaneId"]] && RadiusSettingsMiniature(icon.paneId,icon.symbolName,[theme isEqual:@"dark"],56)!=nil;
        }
        Check(styledHeader,@"Import headers use their owning section's Radius artwork");
      }
      if([@[@"loading-spaces",@"importing-spaces",@"complete-spaces",@"discovery-error",@"discovery-empty"] containsObject:name]){
        NSUInteger spinners=0,checks=0;
        BOOL hasImportButton=NO,hasInlineBack=NO;
        for(NSView* view in Descendants(controller.paneContainer)){
          if([view isKindOfClass:NSProgressIndicator.class]){
            NSProgressIndicator* spinner=(id)view;spinners++;
            Check(spinner.indeterminate && !spinner.hidden && spinner.usesThreadedAnimation,@"Loading indicators visibly animate");
            Check(spinner.accessibilityLabel.length>0,@"Loading indicators identify the operation");
          }
          if([view isKindOfClass:NSImageView.class] && [view.identifier hasPrefix:@"import-result-"])checks++;
          if([view isKindOfClass:NSButton.class]){
            NSButton* button=(id)view;
            if([button.title isEqual:@"Back"] || [button.title isEqual:@"Cancel"])hasInlineBack=YES;
            if([button.title isEqual:@"Bring In"])hasImportButton=YES;
          }
        }
        BOOL loading=[name isEqual:@"loading-spaces"], importing=[name isEqual:@"importing-spaces"];
        Check(spinners==((loading||importing)?1:0),@"Spinners appear only while discovery or import is active");
        Check(!hasInlineBack,@"Import pages rely on Settings chrome navigation");
        if(loading)Check(!hasImportButton,@"Discovery hides premature import controls");
        if([name isEqual:@"complete-spaces"])Check(checks==2,@"Completed imports show success checks");
        if([name hasPrefix:@"discovery-"])Check(!hasImportButton,@"Failed and empty discovery cannot start an import");
      }
      if([name isEqual:@"home"]){
        for(NSView* view in Descendants(controller.paneContainer))if([view isKindOfClass:NSPopUpButton.class])Check([[(NSPopUpButton*)view selectedItem].title isEqual:@"Choose a browser…"],@"Menus display the action prompt, not an unchosen browser");
      }
      if([name isEqual:@"failed-spaces"] || [name isEqual:@"partial-spaces"]){
        NSUInteger actionCount=0;
        for(NSView* view in Descendants(controller.paneContainer))if([view isKindOfClass:NSButton.class]){
          NSButton* button=(id)view;
          if([button.title isEqual:@"Try Again"] || [button.title isEqual:@"Done"]){
            actionCount++;
            Check([button.title isEqual:([name isEqual:@"failed-spaces"]?@"Try Again":@"Done")],@"The result exposes only its useful next action");
          }
        }
        Check(actionCount==1,@"Failed and partial results have one action");
      }
      if([name isEqual:@"profiles"]||[name isEqual:@"unchecked"]){
        NSUInteger count=0;
        for(NSView* view in Descendants(controller.paneContainer))if([view isKindOfClass:RadiusSettingsImportChoiceRow.class]){
          RadiusSettingsImportChoiceRow* row=(id)view;count++;
          Check([row.accessibilityRole isEqual:NSAccessibilityCheckBoxRole],@"Import choices are accessible checkboxes");
          if([row.title isEqual:@"Personal"])Check(row.state==([name isEqual:@"profiles"]?NSControlStateValueOn:NSControlStateValueOff),@"Selection follows refreshed snapshot");
          NSControlStateValue savedState=row.state;
          capturedImportAction=nil;[row performClick:nil];
          row.state=savedState;row.needsDisplay=YES;
          Check([capturedImportAction containsString:@"select"],@"Whole-row activation sends a selection toggle");
        }
        Check(count==2,@"Both profiles render as checkmark rows");
      }
      NSView* surface=controller.paneContainer;
      NSBitmapImageRep* rep=[surface bitmapImageRepForCachingDisplayInRect:surface.bounds];
      [surface cacheDisplayInRect:surface.bounds toBitmapImageRep:rep];
      NSString* path=[artifacts stringByAppendingPathComponent:[NSString stringWithFormat:@"%@-%@.png",name,theme]];
      Check([[rep representationUsingType:NSBitmapImageFileTypePNG properties:@{}] writeToFile:path atomically:YES],@"Native screen artifact saved");
    }
  }
  NSLog(@"PASS: section and profile import navigation, source menus, checkmark selection and native screens in light/dark");
  return 0;
}}
