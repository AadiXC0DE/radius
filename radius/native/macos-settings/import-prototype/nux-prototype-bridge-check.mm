// Standalone dylib ABI/reuse checks. No addon, engine, window, or import starts.
#import <AppKit/AppKit.h>
#import <QuartzCore/QuartzCore.h>
#import <objc/message.h>
#include <dlfcn.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static NSUInteger checks, failures;
static void Check(BOOL okay, const char* description) {
  checks++;
  if (!okay) { failures++; fprintf(stderr, "FAIL %s\n", description); }
}
static NSArray<NSView*>* Descendants(NSView* view) {
  NSMutableArray* result = [NSMutableArray array];
  for (NSView* child in view.subviews) { [result addObject:child]; [result addObjectsFromArray:Descendants(child)]; }
  return result;
}
int main(int argc, const char** argv) { @autoreleasepool {
  if (argc < 2) { fprintf(stderr, "Usage: nux-prototype-bridge-check /path/to/libradius-nux-preview.dylib [capture-directory]\n"); return 2; }
  [NSApplication sharedApplication];
  void* image = dlopen(argv[1], RTLD_NOW | RTLD_LOCAL);
  if (!image) { fprintf(stderr, "dlopen failed: %s\n", dlerror()); return 1; }
  auto create = (void* (*)(double, double))dlsym(image, "RadiusNuxPrototypeCreate");
  auto update = (void (*)(void*, int32_t, const char*))dlsym(image, "RadiusNuxPrototypeUpdate");
  auto content = (void (*)(void*, double*, double*, double*, double*))dlsym(image, "RadiusNuxPrototypeGetContentFrame");
  auto release = (void (*)(void*))dlsym(image, "RadiusNuxPrototypeRelease");
  Check(create && update && content && release, "All C entry points exported");
  Check(NSClassFromString(@"RadiusNuxPrototypeView") != Nil, "Objective-C class registered");
  if (!create || !update || !content || !release) return 1;
  NSString* libraryPath = [[NSString stringWithUTF8String:argv[1]] stringByStandardizingPath];
  if (![libraryPath isAbsolutePath]) libraryPath = [NSFileManager.defaultManager.currentDirectoryPath stringByAppendingPathComponent:libraryPath];
  NSURL* libraryURL = [NSURL fileURLWithPath:libraryPath];
  BOOL resourcesExpected = NSProcessInfo.processInfo.environment[@"RADIUS_NUX_CHECK_MISSING_RESOURCES"] == nil;
  Check([NSBundle.mainBundle URLForResource:@"github.com" withExtension:@"png" subdirectory:@"FixtureFavicons"] == nil,
    "Test host has no bundled fixture favicon fallback");
  Check(create(NAN, 400) == nullptr && create(-1, 400) == nullptr, "Invalid C geometry rejected");
  BOOL workspaceOnly=[NSProcessInfo.processInfo.environment[@"RADIUS_NUX_CHECK_WORKSPACE_ONLY"]boolValue];
  for (NSString* appearance in workspaceOnly ? @[] : @[NSAppearanceNameAqua, NSAppearanceNameDarkAqua]) {
    for (NSValue* value in @[[NSValue valueWithSize:NSMakeSize(960,430)], [NSValue valueWithSize:NSMakeSize(760,400)], [NSValue valueWithSize:NSMakeSize(1100,620)]]) {
      NSSize size = value.sizeValue;
      void* raw = create(size.width, size.height);
      NSView* view = (__bridge NSView*)raw;
      Check(view != nil, "Created native view");
      NSURL* actualResourceURL = [view valueForKey:@"resourceDirectoryURL"];
      // Compare the existing parent with POSIX canonicalization. Foundation's
      // /private/var normalization differs when the final bundle is missing.
      NSURL* actualParent = actualResourceURL.URLByDeletingLastPathComponent.URLByDeletingLastPathComponent.URLByDeletingLastPathComponent;
      char* actualPath = realpath(actualParent.fileSystemRepresentation, nullptr);
      char* expectedPath = realpath(libraryURL.URLByDeletingLastPathComponent.fileSystemRepresentation, nullptr);
      BOOL resourcePathMatches = actualPath && expectedPath && strcmp(actualPath, expectedPath) == 0 &&
        [actualResourceURL.path hasSuffix:@"/RadiusNuxPreviewResources.bundle/Contents/Resources"];
      free(actualPath); free(expectedPath);
      Check(resourcePathMatches,
        "Resources resolved adjacent to the actual loaded dylib");
      if(resourcesExpected){
        for(NSString* file in @[@"TerminalPreview.html",@"Licenses/GHOSTTY-LICENSE",@"Licenses/GHOSTTY-WEB-LICENSE"])
          Check([NSFileManager.defaultManager fileExistsAtPath:[actualResourceURL URLByAppendingPathComponent:file].path],"Terminal and third-party licenses packaged adjacent to dylib");
        for(NSString* name in @[@"project-folder-picker-light.png",@"project-folder-picker-dark.png"]){
          NSImage* image=[[NSImage alloc] initWithContentsOfURL:[actualResourceURL URLByAppendingPathComponent:name]];
          Check(image!=nil&&image.size.width>300&&image.size.height>200,"Actual system folder chooser capture packaged and decodable");
        }
      }
      NSInteger faviconCount = [[view valueForKey:@"fixtureFaviconCount"] integerValue];
      Check(resourcesExpected ? faviconCount == 6 : faviconCount == 0,
        "Favicon bytes follow the relocated resource bundle, with safe fallback when absent");
      view.appearance = [NSAppearance appearanceNamed:appearance];
      NSView* sidebar = [view valueForKey:@"sidebarView"];
      NSView* blank = [view valueForKey:@"nativeBlankPageView"];
      Check([NSStringFromClass(sidebar.class) hasSuffix:@".RadiusImportSidebarView"], "Exact existing sidebar class reused");
      SEL emojiGeometry=NSSelectorFromString(@"spaceEmojiFrameForString:inBounds:");
      SEL plateGeometry=NSSelectorFromString(@"spaceSelectionFrameInBounds:");
      Check([sidebar respondsToSelector:emojiGeometry]&&[sidebar respondsToSelector:plateGeometry],"Space icon uses testable production centering geometry");
      if([sidebar respondsToSelector:emojiGeometry]&&[sidebar respondsToSelector:plateGeometry]){
        for(NSString* emoji in @[@"💼",@"🔎",@"👩🏽‍💻"]){
          for(NSValue* boundsValue in @[[NSValue valueWithRect:NSMakeRect(0,0,28,32)],[NSValue valueWithRect:NSMakeRect(3,5,36,40)]]){
            NSRect bounds=boundsValue.rectValue;
            NSRect glyph=((NSRect(*)(id,SEL,NSString*,NSRect))objc_msgSend)(sidebar,emojiGeometry,emoji,bounds);
            NSRect plate=((NSRect(*)(id,SEL,NSRect))objc_msgSend)(sidebar,plateGeometry,bounds);
            NSSize measured=[emoji sizeWithAttributes:@{NSFontAttributeName:[NSFont systemFontOfSize:15]}];
            Check(fabs(NSMidX(glyph)-NSMidX(plate))<0.001&&fabs(NSMidY(glyph)-NSMidY(plate))<0.001,"Emoji and selected plate share center in light/dark");
            Check(fabs(NSMidX(plate)-NSMidX(bounds))<0.001&&fabs(NSMidY(plate)-NSMidY(bounds))<0.001,"Selected plate centered in tile");
            Check(NSEqualSizes(glyph.size,measured)&&plate.size.width==24&&plate.size.height==24,"Uses production 15-point measured emoji and 24-point plate");
          }
        }
      }
      Check([NSStringFromClass(blank.class) hasSuffix:@".RadiusNativeBlankPageView"], "Exact native blank page class reused");
      CGFloat searchPickerWidth=0;
      for (NSInteger beat = 0; beat < 10; beat++) {
        BOOL splitBeat=beat==1||beat==3||beat==4;
        update(raw, (int32_t)beat, "#A675D1");
        [view layoutSubtreeIfNeeded];
        Check([[view valueForKey:@"beat"] integerValue] == beat, "Beat updates immediately");
        Check([[view valueForKey:@"accentHex"] isEqual:@"#A675D1"], "Color update applied");
        double x, y, w, h; content(raw, &x, &y, &w, &h);
        Check(x == 226 && y == 6 && w == size.width-232 && h == size.height-12, "Overlays confined to native page inset");
        Check(sidebar.frame.size.width == 220, "Production sidebar width retained");
        Check(view.window == nil && [view hitTest:NSMakePoint(10,10)] == nil, "No window or interactive browser");
        Check(view.subviews.count == (splitBeat?8:5), "Existing chrome, look, blank page, picker, and native split paint/headers only");
        Check(blank.hidden==splitBeat,"Blank-page artwork never leaks through split gutters, including agent work/results");
        Check([view valueForKey:@"sidebarView"] == sidebar && [view valueForKey:@"nativeBlankPageView"] == blank, "Existing view identities retained across beats");
        NSView* picker=[view valueForKey:@"nativePickerView"];
        BOOL pickerBeat=beat==2||beat==8;
        Check(picker.hidden!=pickerBeat,"Production picker visible only on picker beats");
        if(pickerBeat){
          if(beat==2)searchPickerWidth=NSWidth(picker.frame);
          Check(NSWidth(picker.frame)<600&&fabs(NSWidth(picker.frame)-searchPickerWidth)<0.001,"Search and action palettes use the same compact width");
          Check([NSStringFromClass(picker.class) hasSuffix:@".RadiusNativeOmniboxEditorView"],"Actual production omnibox editor reused");
          Check([[view valueForKey:@"pickerIsPassive"] boolValue]&&![[view valueForKey:@"pickerHasInputMonitors"] boolValue],"No focus or input-monitor ownership");
          Check([[view valueForKey:@"pickerSuggestionCount"] integerValue]==(beat==8?3:2),"Tutorial shows only its simplified action rows");
          if(beat==8) {
            Check([[view valueForKey:@"pickerSelectedIndex"] integerValue]==0,"New Terminal is the first selected action");
            NSMutableSet* labels=[NSMutableSet set];
            for(NSView* child in Descendants(picker))if([child isKindOfClass:NSTextField.class]){
              NSString* text=[(NSTextField*)child stringValue];[labels addObject:text];
              Check(![text localizedCaseInsensitiveContainsString:@"in group"],"No grouping jargon appears in tutorial actions");
            }
            Check([labels containsObject:@"New Terminal"]&&[labels containsObject:@"New Chat"]&&[labels containsObject:@"Contact the team"],"All three simple action labels are visible");
          }
          if(argc>2&&size.width==960){
            NSString* directory=[NSString stringWithUTF8String:argv[2]];
            [NSFileManager.defaultManager createDirectoryAtPath:directory withIntermediateDirectories:YES attributes:nil error:nil];
            NSBitmapImageRep* bitmap=[view bitmapImageRepForCachingDisplayInRect:view.bounds];[view cacheDisplayInRect:view.bounds toBitmapImageRep:bitmap];
            NSString* file=[NSString stringWithFormat:@"picker-%ld-%@.png",(long)beat,[appearance isEqual:NSAppearanceNameAqua]?@"light":@"dark"];
            [[bitmap representationUsingType:NSBitmapImageFileTypePNG properties:@{}] writeToFile:[directory stringByAppendingPathComponent:file] atomically:YES];
          }
        }
        Check([[view valueForKey:@"tutorialSpaceIcons"] isEqual:@[@"💼",@"🔎"]],"Tutorial uses emoji Spaces");
        NSArray<NSValue*>* panes=[view valueForKey:@"splitPaneFrames"];
        NSArray<NSValue*>* dividers=[view valueForKey:@"splitDividerFrames"];
        NSView* split=[view valueForKey:@"nativeSplitRowView"];
        Check(panes.count==(splitBeat?2:0)&&dividers.count==(splitBeat?1:0),"Production pane geometry on split and both agent beats");
        Check((split!=nil)==splitBeat,"Actual split row on split and both agent beats");
        if(splitBeat){
          NSRect left=panes[0].rectValue,right=panes[1].rectValue,lane=dividers[0].rectValue;
          Check(fabs(left.origin.x-x-3)<0.001&&fabs(left.origin.y-y-3)<0.001&&fabs(left.size.height-h+6)<0.001,"Production split child insets");
          Check(fabs(lane.size.width-8)<0.001&&fabs(NSMaxX(right)-x-w+3)<0.001,"Production eight-point resize lane");
          NSUInteger segments=0;for(NSView* child in Descendants(split))if([NSStringFromClass(child.class) hasSuffix:@".RadiusNativeSplitSegmentView"])segments++;
          Check(segments==2,"Two actual native split-segment renderers, no fake folder");
          Check([split hitTest:NSMakePoint(10,10)]==nil,"Split row cannot dispatch real actions");
          NSArray<NSValue*>* contents=[view valueForKey:@"splitContentFrames"];
          NSArray<NSView*>* headers=[view valueForKey:@"nativeSplitHeaderViews"];
          Check(contents.count==2&&headers.count==2,"Two native split headers and separate webpage viewports");
          for(NSUInteger i=0;i<2;i++){
            NSRect pane=panes[i].rectValue,viewport=contents[i].rectValue;
            Check([NSStringFromClass(headers[i].class) hasSuffix:@".RadiusNativeSplitTitleHeader"],"Actual split title and control component reused");
            Check(fabs(viewport.origin.x-pane.origin.x-1)<0.001&&fabs(viewport.origin.y-pane.origin.y-39)<0.001&&fabs(viewport.size.height-pane.size.height+40)<0.001,"Viewport deducts production border/toolbar stack");
            Check(NSMaxY(headers[i].frame)<=NSMinY(viewport),"Webpage overlay cannot cover split header");
            NSString* expected=i==0?@"Pull requests":beat==1?@"Docs":@"Chat";
            BOOL foundTitle=NO;
            for(NSView* child in Descendants(headers[i]))if([child isKindOfClass:NSTextField.class])
              foundTitle|=[[(NSTextField*)child stringValue] isEqual:expected];
            Check(foundTitle,"Native split header identifies the PR and Docs/Chat pane");
          }
          if(beat==3){
            NSArray* beforePanes=[panes copy];NSArray* beforeContents=[contents copy];NSArray* beforeHeaders=[headers copy];
            update(raw,4,"#A675D1");[view layoutSubtreeIfNeeded];
            Check([[view valueForKey:@"splitPaneFrames"] isEqual:beforePanes]&&[[view valueForKey:@"splitContentFrames"] isEqual:beforeContents],"Agent request/result preserve exact pane and content geometry");
            Check([[view valueForKey:@"nativeSplitHeaderViews"] isEqual:beforeHeaders],"Agent result retains native header identities without a chrome jump");
            update(raw,3,"#A675D1");[view layoutSubtreeIfNeeded];
          }
        }
        NSView* project=[view valueForKey:@"nativeProjectHeaderView"];
        Check((project!=nil)==(beat>=7),"Project group appears only after folder chooser");
        if(project){
          Check([NSStringFromClass(project.class) hasSuffix:@".RadiusNativeGroupHeaderView"],"Actual native project group header reused");
          BOOL folder=NO;
          for(NSView* child in Descendants(project)){
            folder|=[NSStringFromClass(child.class) hasSuffix:@".RadiusNativeProjectFolderIconView"]&&!child.hidden;
          }
          NSArray* titles=[view valueForKey:@"nativeSidebarTitles"];
          Check(folder&&[titles containsObject:@"radius"]&&[titles containsObject:@"New Tab"],"Actual project folder icon, radius title, and New Tab present");
          Check([titles containsObject:@"Terminal"]==(beat==9),"Terminal tab appears only after group terminal selection");
          for(NSView* child in Descendants(sidebar))if([child.accessibilityIdentifier hasPrefix:@"import-preview.tab.open/"]){
            Check(fabs(NSMinX(child.frame)-32)<0.001,"Project child rows use production grouped left inset");
            Check(fabs(NSMaxX(child.frame)-(NSWidth(child.superview.bounds)-8))<0.001,"Project child rows use production grouped right inset");
            Check(NSMinX(child.frame)>NSMinX(project.frame),"Project children indent beyond their group header");
          }
          if(beat==9){
            Check([titles containsObject:@"Terminal · radius"]&&![titles containsObject:@"radius://newtab"],"Address identifies active terminal and project, not New Tab");
            BOOL selected=NO;for(NSView* child in Descendants(sidebar))if([child.accessibilityIdentifier isEqual:@"import-preview.tab.open/1"])selected=[child.accessibilityValue isEqual:@"Selected"];
            Check(selected,"Terminal is the selected row after opening it in the project");
          }
        }
        if(beat==5||beat==6){
          BOOL add=NO;for(NSView* child in Descendants(sidebar))if([child.accessibilityIdentifier isEqual:@"radius.native-shell.add-project"])add=YES;
          Check(add&&picker.hidden,"Add project uses the real sidebar affordance, not Files workspace");
        }
      }
      NSArray* descendants = Descendants(sidebar);
      BOOL navigation = NO, header = NO, selection = NO;
      for (NSView* child in descendants) {
        NSString* name = NSStringFromClass(child.class);
        navigation |= [name hasSuffix:@".RadiusNativeNavigationControlsView"];
        header |= [name hasSuffix:@".RadiusNativeGroupHeaderView"];
        selection |= [name hasSuffix:@".RadiusNativeTabSelectionSurface"];
      }
      Check(navigation && header && selection, "Original navigation, group headers, and tab selection classes present");
      for(NSNumber* targetBeat in @[@1,@3,@4,@5,@7,@8,@9]){
        update(raw,targetBeat.intValue,"#A675D1");
        [view setFrameSize:NSMakeSize(880,580)];[view layoutSubtreeIfNeeded];
        double x,y,w,h;content(raw,&x,&y,&w,&h);
        Check(fabs(w-648)<0.001&&fabs(h-568)<0.001,"Existing view reflows to taller bounds without letterboxing");
        if(targetBeat.intValue==1||targetBeat.intValue==3||targetBeat.intValue==4) Check([[(NSView*)[view valueForKey:@"nativeSplitRowView"] superview] isDescendantOf:sidebar],"Split and agent row survive live resize in actual sidebar");
        if(targetBeat.intValue>=7) Check([[(NSView*)[view valueForKey:@"nativeProjectHeaderView"] superview] isDescendantOf:sidebar],"Project header survives live resize in actual sidebar");
        [view setFrameSize:size];[view layoutSubtreeIfNeeded];
      }
      update(raw, -4, "invalid"); Check([[view valueForKey:@"beat"] integerValue] == 0, "Lower beat clamped");
      update(raw, 88, nullptr); Check([[view valueForKey:@"beat"] integerValue] == 9, "Upper beat clamped");
      Check([[view valueForKey:@"accentHex"] isEqual:@"#A675D1"], "Invalid/nil colors preserve selected accent");
      if (argc > 2 && size.width == 960) {
        NSString* directory = [NSString stringWithUTF8String:argv[2]];
        [NSFileManager.defaultManager createDirectoryAtPath:directory withIntermediateDirectories:YES attributes:nil error:nil];
        NSBitmapImageRep* bitmap = [view bitmapImageRepForCachingDisplayInRect:view.bounds];
        [view cacheDisplayInRect:view.bounds toBitmapImageRep:bitmap];
        NSString* filename = [appearance isEqual:NSAppearanceNameAqua] ? @"existing-radius-light.png" : @"existing-radius-dark.png";
        Check([[bitmap representationUsingType:NSBitmapImageFileTypePNG properties:@{}] writeToFile:[directory stringByAppendingPathComponent:filename] atomically:YES], "Offscreen view captured");
      }
      release(raw);
    }
  }
  auto createWorkspace=(void*(*)(double,double,const char*))dlsym(image,"RadiusNuxPrototypeCreateWithWorkspaceJSON");
  auto updateWorkspace=(void(*)(void*,const char*))dlsym(image,"RadiusNuxPrototypeUpdateWorkspaceJSON");
  auto configureLook=(int32_t(*)(void*,const char*))dlsym(image,"RadiusNuxPrototypeConfigureLook");
  Check(createWorkspace&&updateWorkspace&&configureLook,"Workspace and full-look API exported");
  if(createWorkspace&&updateWorkspace&&configureLook){
    const char* metadata=R"({"selectedSpaceID":"work","spaces":[{"id":"work","name":"Incoming real name","selected":true,"colorHex":"#D98899","previewItems":[{"title":"Incoming tab","domain":"example.test","pinned":true},{"title":"Second tab","url":"https://docs.test","pinned":false}],"folderNames":["Imported research"]},{"id":"hidden","name":"Never show","selected":false}]})";
    void* raw=createWorkspace(960,430,metadata);NSView* view=(__bridge NSView*)raw;
    Check([[view valueForKey:@"usingIncomingWorkspace"] boolValue]&&![[view valueForKey:@"hasTutorialFixture"] boolValue],"Incoming initialized before any synthetic fixture");
    Check([[view valueForKey:@"workspaceName"] isEqual:@"Incoming real name"]&&[[view valueForKey:@"workspaceTabCount"] integerValue]==2,"Incoming title/tab metadata preserved");
    for(NSInteger beat=0;beat<10;beat++){update(raw,(int32_t)beat,"#123456");view.appearance=[NSAppearance appearanceNamed:NSAppearanceNameDarkAqua];
      Check([[view valueForKey:@"workspaceName"] isEqual:@"Incoming real name"]&&![[view valueForKey:@"hasTutorialFixture"] boolValue],"Beat/appearance updates preserve incoming workspace");
      Check([(NSView*)[view valueForKey:@"nativePickerView"] isHidden],"Import previews never show tutorial picker");
      Check([[view valueForKey:@"splitPaneFrames"] count]==0&&[view valueForKey:@"nativeProjectHeaderView"]==nil,"Imported metadata never receives tutorial split/project fixtures");
    }
    updateWorkspace(raw,"{invalid");Check([[view valueForKey:@"workspaceTabCount"] integerValue]==0&&[[view valueForKey:@"workspaceName"] length]==0,"Invalid metadata clears to empty");
    NSMutableArray* manySpaces=[NSMutableArray array];
    __block NSString* clickedSpace=nil;
    [view setValue:[^(NSString* spaceID){clickedSpace=spaceID;} copy] forKey:@"onSelectWorkspace"];
    for(NSInteger index=0;index<60;index++) [manySpaces addObject:@{
      @"id":[NSString stringWithFormat:@"arc-%ld",(long)index],
      @"name":[NSString stringWithFormat:@"Imported Arc Space %ld",(long)index],
      @"selected":@YES,@"icon":@"planet",@"previewItems":@[@{@"title":@"Preserved tab",@"url":@"https://example.test"}]}];
    NSArray* iconCases=@[@[@"planet",NSNull.null],@[@"unknown",NSNull.null],@[@"symbol:unknown",NSNull.null],
      @[@"symbol:globe",@"symbol:globe"],@[@"globe",@"symbol:globe"],@[@"👩🏽‍💻",@"👩🏽‍💻"],@[@"🇺🇸",@"🇺🇸"],@[@"🌿🌿",NSNull.null],@[@"",NSNull.null]];
    for(NSString* appearance in @[NSAppearanceNameAqua,NSAppearanceNameDarkAqua])for(NSArray* item in iconCases){
      NSMutableDictionary* selected=[manySpaces[59] mutableCopy];selected[@"icon"]=item[0];manySpaces[59]=selected;
      NSData* data=[NSJSONSerialization dataWithJSONObject:@{@"selectedSpaceID":@"arc-59",@"spaces":manySpaces} options:0 error:nil];
      NSString* json=[[NSString alloc]initWithData:data encoding:NSUTF8StringEncoding];
      updateWorkspace(raw,json.UTF8String);view.appearance=[NSAppearance appearanceNamed:appearance];[view layoutSubtreeIfNeeded];
      Check([[view valueForKey:@"workspaceIcon"]?:NSNull.null isEqual:item[1]],"Arc icon names resolve to symbols or dots, never clipped words");
      Check([[view valueForKey:@"workspaceName"]isEqual:@"Imported Arc Space 59"]&&[[view valueForKey:@"workspaceTabCount"]integerValue]==1,
        "Large imports preserve the selected space name and tabs");
      NSArray* buttons=[view accessibilityChildren];
      Check(buttons.count==60,"All imported spaces remain available in the overflow switcher");
      NSView* last=buttons.lastObject;
      Check([NSStringFromClass(last.class) hasSuffix:@".RadiusNativeSpaceButton"],"Preview uses the actual browser Space button");
      Check(fabs(last.frame.size.width-12)<0.001,"Large imports compress to the native minimum before scrolling");
      [last scrollRectToVisible:last.bounds];
      Check(NSContainsRect(last.superview.visibleRect,last.frame),"Manual overflow scrolling reveals every imported Space");
      clickedSpace=nil;[(NSButton*)last performClick:nil];
      Check([clickedSpace isEqual:@"arc-59"],"Overflow space buttons still select the correct imported space");
    }
    for(NSNumber* countValue in @[@1,@6,@10,@12,@17,@60,@100]){
      NSInteger count=countValue.integerValue;
      NSMutableArray* rows=[NSMutableArray array];
      for(NSInteger index=0;index<count;index++)[rows addObject:@{
        @"id":[NSString stringWithFormat:@"density-%ld",(long)index],@"name":@"Imported Space",
        @"selected":@YES,@"colorHex":@"#7DAFEF"}];
      NSMutableDictionary* payload=[@{@"selectedSpaceID":@"density-0",@"spaces":rows} mutableCopy];
      auto apply=[&](){
        NSData* data=[NSJSONSerialization dataWithJSONObject:payload options:0 error:nil];
        updateWorkspace(raw,[[[NSString alloc]initWithData:data encoding:NSUTF8StringEncoding] UTF8String]);
        [view layoutSubtreeIfNeeded];
      };
      apply();
      NSArray<NSView*>* buttons=[view accessibilityChildren];
      Check(buttons.count==count,"No preview-only limit on the number of imported Spaces");
      NSView* first=buttons.firstObject;
      NSScrollView* scroll=first.enclosingScrollView;
      Check(scroll!=nil,"Spaces use the live native scrolling component");
      CGFloat width=MIN(28,MAX(12,scroll.bounds.size.width/count));
      for(NSView* button in buttons){
        Check(fabs(button.frame.size.width-width)<0.001,"All Space targets use native adaptive density");
        NSPoint point=[view convertPoint:NSMakePoint(NSMidX(button.bounds),NSMidY(button.bounds)) fromView:button];
        if(NSContainsRect(button.superview.visibleRect,button.frame))
          Check([view hitTest:[view convertPoint:point toView:view.superview]]==button,"Visible compressed dots route to their exact native hit targets");
      }
      if(count*12<=scroll.bounds.size.width)
        Check(NSContainsRect(first.superview.visibleRect,buttons.lastObject.frame),"Every Space fits without overflow when native density allows it");
      else {
        [scroll.contentView scrollToPoint:NSZeroPoint];
        clickedSpace=nil;
        CGEventRef wheel=CGEventCreateScrollWheelEvent(nullptr,kCGScrollEventUnitPixel,2,0,-24);
        [first scrollWheel:[NSEvent eventWithCGEvent:wheel]];
        CFRelease(wheel);
        Check(scroll.contentView.bounds.origin.x>0,"Wheel events on a dot scroll the native overflow strip");
        Check(clickedSpace==nil,"Overflow scrolling never switches the selected Space");
      }
      [scroll.contentView scrollToPoint:NSMakePoint(MIN(48,MAX(0,scroll.documentView.bounds.size.width-scroll.bounds.size.width)),0)];
      NSPoint origin=scroll.contentView.bounds.origin;
      NSArray* frames=[buttons valueForKey:@"frame"];
      payload[@"selectedSpaceID"]=[NSString stringWithFormat:@"density-%ld",(long)count-1];
      apply();
      NSArray* updated=[view accessibilityChildren];
      Check(updated.firstObject==first,"Selection retains native Space controls instead of rebuilding them");
      Check(NSEqualPoints(origin,scroll.contentView.bounds.origin),"Selection does not recenter or jump the Space strip");
      Check([frames isEqual:[updated valueForKey:@"frame"]],"Selection does not change compressed hitboxes");
      // Stable model frames alone miss a CATransition on an ancestor: Core
      // Animation can still push the entire footer across the screen.
      for(NSString* selectedID in @[@"density-0",payload[@"selectedSpaceID"],@"density-0"]){
        payload[@"selectedSpaceID"]=selectedID;
        apply();
        for(NSView* ancestor=first;ancestor;ancestor=ancestor.superview){
          Check([ancestor.layer animationForKey:@"transition"]==nil,
            "Rapid Space switches never animate the footer or any ancestor as a whole");
          Check(!ancestor.layer||CATransform3DIsIdentity(ancestor.layer.transform),
            "Space switcher ancestors remain stationary during selection");
        }
        Check(NSEqualPoints(origin,scroll.contentView.bounds.origin),"Rapid switches retain manual overflow position");
      }
      [buttons.lastObject scrollRectToVisible:buttons.lastObject.bounds];
      clickedSpace=nil;[(NSButton*)buttons.lastObject performClick:nil];
      Check([clickedSpace isEqual:[NSString stringWithFormat:@"density-%ld",(long)count-1]],"Last Space remains selectable at every density");
    }
    updateWorkspace(raw,"{\"spaces\":[]}");Check(![[view valueForKey:@"hasTutorialFixture"] boolValue],"No sample data for empty spaces");release(raw);
    raw=createWorkspace(960,430,nullptr);view=(__bridge NSView*)raw;Check(![[view valueForKey:@"hasTutorialFixture"] boolValue]&&[[view valueForKey:@"workspaceName"] length]==0,"Nil incoming metadata creates empty preview");release(raw);
    raw=create(960,430);view=(__bridge NSView*)raw;
    const char* look=R"({"appearance":"dark","colors":[{"hex":"#CC3366","x":0.2,"y":0.4},{"hex":"#3388CC","x":0.8,"y":0.6}],"glass":false,"transparency":0.5,"grain":0.3,"shiftWithTabs":true,"takeSiteColor":false,"drawings":"none"})";
    Check(configureLook(raw,look)==1,"Full production SpaceLook accepted");Check(configureLook(raw,"{}")==0,"Invalid SpaceLook rejected");
    updateWorkspace(raw,metadata);
    Check(![[view valueForKey:@"hasTutorialFixture"]boolValue],"Switching a tutorial view to imported spaces clears sample data");
    Check(configureLook(raw,look)==1&&[[view valueForKey:@"hasConfiguredLook"]boolValue],
      "Imported workspace and draft gradient are rendered together");
    Check([NSStringFromClass([(NSView*)[view valueForKey:@"nativeLookView"] class]) hasSuffix:@".RadiusNativeSpaceLookView"],"Actual in-app gradient/grain view reused");release(raw);
  }
  printf("%lu checks, %lu failures. No windows shown.\n", (unsigned long)checks, (unsigned long)failures);
  // Do not unload Swift/Objective-C images after registering runtime classes.
  return failures ? 1 : 0;
}}
