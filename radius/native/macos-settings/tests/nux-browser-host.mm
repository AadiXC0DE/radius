// Real, unshown AppKit window identity/lifecycle checks. No browser or display.
#import <AppKit/AppKit.h>
#import <QuartzCore/QuartzCore.h>
#import "../src/common/interaction_motion.inc.mm"
// The host only needs the production backdrop's NSView interface. Its visual
// implementation is covered separately by the Settings component tests.
@interface NuxBrowserImportBackdropView : NSView
@end
@implementation NuxBrowserImportBackdropView
- (BOOL)isFlipped { return YES; }
@end
#import "../src/controllers/nux/nux_browser_host.inc.mm"
#include <stdio.h>
#include <initializer_list>
static unsigned checks, failures;
static void Check(BOOL condition, const char* message) {
  checks++; if (!condition) { failures++; fprintf(stderr, "FAIL: %s\n", message); }
}
@interface NuxHostUnshownWindow : NSWindow
@property(nonatomic) NSUInteger closeCount;
@property(nonatomic) NSUInteger dragCount;
@end
@implementation NuxHostUnshownWindow
- (void)orderWindow:(NSWindowOrderingMode)place relativeTo:(NSInteger)other {
  Check(place == NSWindowOut, "test must not show a window");
  if (place == NSWindowOut) [super orderWindow:place relativeTo:other];
}
- (void)close { self.closeCount++; [super close]; }
- (void)performWindowDragWithEvent:(NSEvent*)event {self.dragCount++;}
@end
@interface NuxHostDelegate : NSObject <NSWindowDelegate>
@end
@implementation NuxHostDelegate
@end
@interface BrowserImportDialogHelper : NuxHostDelegate
@end
@implementation BrowserImportDialogHelper
@end
static NuxHostUnshownWindow* Window(void) {
  NuxHostUnshownWindow* window = [[NuxHostUnshownWindow alloc] initWithContentRect:NSMakeRect(0,0,1180,720)
    styleMask:NSWindowStyleMaskTitled|NSWindowStyleMaskClosable|NSWindowStyleMaskFullSizeContentView
    backing:NSBackingStoreBuffered defer:NO];
  window.releasedWhenClosed = NO; return window;
}
static void Pump(NSTimeInterval seconds) {
  NSDate* limit = [NSDate dateWithTimeIntervalSinceNow:seconds];
  while (limit.timeIntervalSinceNow > 0) [NSRunLoop.currentRunLoop runMode:NSDefaultRunLoopMode beforeDate:limit];
}
// Exercise the production active-app guard without stealing the user's focus.
// This overrides only the fixture's query, never WindowServer activation.
@interface NuxHostTestApplication : NSApplication
@end
@implementation NuxHostTestApplication
- (BOOL)isActive { return getenv("CODEX_VIRTUAL_DISPLAY_ID") ? YES : [super isActive]; }
@end

static void TestHandoffCover(void) {
  RadiusNuxHandoffCover* cover = RadiusNuxHandoffCover.shared;
  NuxHostUnshownWindow* hidden = Window();
  Check(![cover beginFromView:hidden.contentView toWindow:hidden], "Hidden/same-host windows never create a cover");
  cover.panel = [[RadiusNuxHandoffPanel alloc] initWithContentRect:NSMakeRect(0,0,100,100)
    styleMask:NSWindowStyleMaskBorderless|NSWindowStyleMaskNonactivatingPanel backing:NSBackingStoreBuffered defer:NO];
  cover.panel.releasedWhenClosed = NO;
  cover.destination = hidden; cover.deadline = CACurrentMediaTime() + 5;
  [cover finish];
  Check(cover.panel && !cover.fading, "Ready alone never uncovers a hidden destination");
  cover.deadline = 0; [cover tick];
  Check(!cover.panel && !cover.timer, "Timeout removes cover without stranding input");
  [cover close]; [cover close];
  Check(!cover.panel && !cover.deactivateObserver, "Cancellation is idempotent and releases observers");
  [hidden close];

  NSString* display = NSProcessInfo.processInfo.environment[@"CODEX_VIRTUAL_DISPLAY_ID"];
  if (!display) return;
  NSScreen* screen = nil;
  for (NSScreen* candidate in NSScreen.screens)
    if ([candidate.deviceDescription[@"NSScreenNumber"] unsignedIntValue] == display.intValue) screen = candidate;
  Check(screen != nil, "Visual test requires its exact leased screen");
  if (!screen) return;
  NSRect bounds = NSMakeRect(NSMinX(screen.frame)+30,NSMinY(screen.frame)+30,800,520);
  Check(NSContainsRect(screen.frame,bounds), "Test windows fit inside the virtual display before showing");
  NSWindow* source = [[NSWindow alloc] initWithContentRect:bounds styleMask:NSWindowStyleMaskBorderless backing:NSBackingStoreBuffered defer:NO];
  NSWindow* destination = [[NSWindow alloc] initWithContentRect:bounds styleMask:NSWindowStyleMaskBorderless backing:NSBackingStoreBuffered defer:NO];
  source.releasedWhenClosed = NO; destination.releasedWhenClosed = NO;
  source.backgroundColor = NSColor.whiteColor;
  destination.backgroundColor = NSColor.windowBackgroundColor;
  RadiusNuxBrowserHost* host = [[RadiusNuxBrowserHost alloc] initWithBrowserView:source.contentView];
  host.overlay.wantsLayer = YES; host.overlay.layer.backgroundColor = NSColor.whiteColor.CGColor;
  NSTextField* title = [NSTextField labelWithString:@"Your browser is ready"];
  title.font = [NSFont boldSystemFontOfSize:30]; title.frame = NSMakeRect(40,40,700,50);
  [host.overlay addSubview:title];
  NSTextField* subtitle = [NSTextField labelWithString:@"Imported spaces, tabs and theme — preserved through the handoff."];
  subtitle.frame = NSMakeRect(40,110,720,30); [host.overlay addSubview:subtitle];
  [source orderFront:nil]; [source displayIfNeeded];
  Check([cover beginFromView:source.contentView toWindow:destination], "Visible fixture creates a native snapshot cover");
  Check(!cover.panel.canBecomeKeyWindow && !cover.panel.canBecomeMainWindow, "Cover cannot steal keyboard focus");
  Check(NSEqualRects(cover.panel.frame,source.frame), "Cover exactly matches the source window bounds");
  __block BOOL finished = NO;
  Check([host complete:^{ finished = YES; }], "Covered handoff accepts completion");
  Check(finished && host.detached && cover.panel.visible, "Cover survives NUX teardown without a second fade delay");
  [source close]; [cover finish]; Pump(.05);
  Check(cover.panel.visible && !cover.fading, "Cover stays visible across destruction until the replacement is shown");
  NSString* path = NSProcessInfo.processInfo.environment[@"RADIUS_HANDOFF_SCREENSHOT"];
  if (path && cover.panel) {
    NSTask* capture = [NSTask new]; capture.executableURL = [NSURL fileURLWithPath:@"/usr/sbin/screencapture"];
    capture.arguments = @[@"-x",@"-o",@"-l",[NSString stringWithFormat:@"%ld",(long)cover.panel.windowNumber],path];
    [capture launchAndReturnError:nil]; [capture waitUntilExit];
    Check(capture.terminationStatus == 0,"Handoff snapshot is captured on the isolated display");
  }
  [destination orderFront:nil];
  for (NSUInteger i=0;i<100 && cover.panel;i++) Pump(.01);
  Check(!cover.panel && !cover.timer && !cover.deactivateObserver, "Shown destination releases the cover after its shared-duration reveal");
  [destination close];
}
int main(void) { @autoreleasepool {
  [NuxHostTestApplication sharedApplication];
  for (NSString* appearance in @[NSAppearanceNameAqua, NSAppearanceNameDarkAqua]) {
    for (NSNumber* width in @[@960,@1180]) {
      NuxHostUnshownWindow* window = Window();
      [window setContentSize:NSMakeSize(width.doubleValue,720)];
      window.appearance = [NSAppearance appearanceNamed:appearance];
      NuxHostDelegate* owner = [NuxHostDelegate new]; window.delegate = owner;
      NSView* browser = window.contentView;
      BOOL autoKeyLoop = window.autorecalculatesKeyViewLoop;
      NSTextField* field = [[NSTextField alloc] initWithFrame:NSMakeRect(10,10,100,24)];
      [browser addSubview:field]; [window makeFirstResponder:field];
      NSUInteger count = NSApp.windows.count;
      NSInteger identity = window.windowNumber;
      RadiusNuxBrowserHost* host = [[RadiusNuxBrowserHost alloc] initWithBrowserView:browser];
      Check(host != nil, "valid hidden browser accepts NUX view lease");
      Check(host.window == window && window.windowNumber == identity && NSApp.windows.count == count, "attaching creates no NSWindow and preserves native identity");
      Check(window.contentView == browser && field.superview == browser, "browser content tree is not replaced");
      Check(host.overlay.window == window && host.overlay.superview == browser.superview &&
        ![host.overlay isDescendantOf:browser], "NUX is outside Chromium's content hit-test gate in the same window");
      NSScrollView* scroll=[[NSScrollView alloc]initWithFrame:NSMakeRect(80,80,400,300)];
      NSView* document=[[NSView alloc]initWithFrame:NSMakeRect(0,0,400,300)];scroll.documentView=document;
      [host.overlay addSubview:scroll];
      Check(RadiusNuxCanDragFromView(document,host.overlay),"Blank scroll document permits dragging through clip/scroll containers");
      NSImageView* art=[[NSImageView alloc]initWithFrame:NSMakeRect(10,10,80,80)];[document addSubview:art];
      Check(RadiusNuxCanDragFromView(art,host.overlay),"Passive import artwork is draggable");
      NSTextField* heading=[NSTextField labelWithString:@"Importing from fixture"];[document addSubview:heading];
      heading.selectable=NO;Check(RadiusNuxCanDragFromView(heading,host.overlay),"Passive headings are draggable");
      heading.selectable=YES;Check(!RadiusNuxCanDragFromView(heading,host.overlay),"Selectable explanatory text retains selection");
      for(NSControl* control in @[[NSButton buttonWithTitle:@"Continue" target:nil action:nil],[NSSlider new],[NSTextField new],[NSScroller new]]){
        [document addSubview:control];Check(!RadiusNuxCanDragFromView(control,host.overlay),"Controls never become window drag handles");
      }
      Check(!RadiusNuxCanDragFromView(browser,host.overlay),"Browser content outside onboarding is not draggable by the overlay");
      [scroll removeFromSuperview];
      NSEvent* down=[NSEvent mouseEventWithType:NSEventTypeLeftMouseDown location:NSMakePoint(500,400)
        modifierFlags:0 timestamp:0 windowNumber:window.windowNumber context:nil eventNumber:1 clickCount:1 pressure:1];
      Check([host handleBackgroundDrag:down]&&window.dragCount==1,"Current Electron-hosted NUX forwards blank-space mouse down to native window dragging");
      NSButton* back=[NSButton buttonWithTitle:@"" target:nil action:nil];
      back.frame=NSMakeRect(16,NSHeight(host.overlay.bounds)-54,44,44);
      [host.overlay addSubview:back];
      for(CGFloat x : {1.0,22.0,43.0})for(CGFloat y : {1.0,22.0,43.0}){
        NSEvent* click=[NSEvent mouseEventWithType:NSEventTypeLeftMouseDown
          location:[back convertPoint:NSMakePoint(x,y) toView:nil] modifierFlags:0 timestamp:0
          windowNumber:window.windowNumber context:nil eventNumber:3 clickCount:1 pressure:1];
        Check(RadiusNuxHitViewForMouseEvent(click)==back,"Embedded flipped NUX resolves all Back corners to the button");
        Check(![host handleBackgroundDrag:click]&&window.dragCount==1,"Embedded Back clicks are never intercepted as window drags");
      }
      [back removeFromSuperview];
      NSEvent* right=[NSEvent mouseEventWithType:NSEventTypeRightMouseDown location:NSMakePoint(500,400)
        modifierFlags:0 timestamp:0 windowNumber:window.windowNumber context:nil eventNumber:2 clickCount:1 pressure:1];
      Check(![host handleBackgroundDrag:right]&&window.dragCount==1,"Right clicks retain context-menu semantics");
      NSView* confirmation = [[NSView alloc] initWithFrame:browser.bounds];
      confirmation.wantsLayer = YES; confirmation.layer.zPosition = 1000000;
      [host.overlay.superview addSubview:confirmation]; [host keepOverlayAboveBrowser];
      Check(![host handleBackgroundDrag:down],"Native modal above onboarding blocks background dragging");
      Check(host.overlay.superview.subviews.lastObject == confirmation && host.overlay.layer.zPosition < confirmation.layer.zPosition,
        "external native confirmations remain above the NUX view");
      [confirmation removeFromSuperview];
      BrowserImportDialogHelper* importer = [BrowserImportDialogHelper new];
      window.delegate = importer;
      Check(window.delegate == owner && host.nuxDelegate == importer, "import delegate assignments cannot take Electron ownership");
      [window setContentSize:NSMakeSize(1000,660)]; [host keepOverlayAboveBrowser];
      Check(NSEqualSizes(host.overlay.frame.size,browser.bounds.size), "overlay tracks host bounds");
      __block NSUInteger completions = 0;
      Check([host complete:^{ completions++; }], "first completion starts fade");
      Check(![host complete:^{ completions++; }], "duplicate completion is rejected");
      for(NSUInteger attempt=0;attempt<100&&!host.detached;attempt++)Pump(.01);
      Check(completions == 1 && host.completed && host.detached, "fade completes exactly once");
      Check(window.windowNumber == identity && window.closeCount == 0 && window.contentView == browser, "fade neither closes nor swaps browser window");
      Check(!host.overlay.superview && !host.eventMonitor && !host.closeObserver && !host.resizeObserver && !host.observingDelegate, "completion releases view monitors and observers");
      Check(window.delegate == owner && window.autorecalculatesKeyViewLoop == autoKeyLoop, "browser delegate and key-view policy restored");
      [host detach]; Check(completions == 1, "cleanup is idempotent");
      Check(!window.visible, "all windows remain hidden");
      [window close];
    }
  }
  NuxHostUnshownWindow* window = Window();
  RadiusNuxBrowserHost* host = [[RadiusNuxBrowserHost alloc] initWithBrowserView:window.contentView];
  __block NSUInteger closed = 0, completed = 0;
  host.onClosed = ^{ closed++; };
  [host complete:^{ completed++; }]; [window close]; Pump(.12);
  Check(closed == 1 && completed == 0 && !host.completed && host.detached, "closing during fade is cancellation, never completion");
  NuxHostUnshownWindow* retiring = Window();
  NuxHostDelegate* owner = [NuxHostDelegate new]; retiring.delegate = owner;
  RadiusNuxBrowserHost* retiringHost = [[RadiusNuxBrowserHost alloc] initWithBrowserView:retiring.contentView];
  retiring.delegate = nil;
  Check(retiring.delegate == nil && retiringHost.browserDelegate == nil, "Electron can clear its delegate during teardown without restoration");
  [retiringHost detach]; [retiring close];
  Check([[RadiusNuxBrowserHost alloc] initWithBrowserView:[NSView new]] == nil, "detached source fails without creating a window");
  TestHandoffCover();
  fprintf(stdout, "NUX browser host: %u checks, %u failures\n", checks, failures);
  return failures ? 1 : 0;
} }
