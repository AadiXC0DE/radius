// Actual shared AppKit controls, rendered only into memory. Windows are never
// ordered onscreen. No Electron, credential providers, defaults or imports run.
// Compile using the same frameworks as scripts/test-native-nux-settings.sh.
#import <AppKit/AppKit.h>
#import <Contacts/Contacts.h>
#include <string>
#import <CoreImage/CoreImage.h>
#import <CoreText/CoreText.h>
#import <Metal/Metal.h>
#import <QuartzCore/QuartzCore.h>
#import <Security/Security.h>
#import <SecurityInterface/SFCertificatePanel.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>
#import <objc/message.h>
#import <objc/runtime.h>
#include <math.h>
#include <stdarg.h>
#include <node_api.h>
#include <stdio.h>

// This scalar helper normally lives in controllers/render_rows.inc.mm.
// Keep the test independent of the window controller while using its exact RGB conversion.
static NSColor* HexColor(unsigned int hex) {
  return [NSColor colorWithRed:((hex >> 16) & 0xFF) / 255.0
                         green:((hex >> 8) & 0xFF) / 255.0
                          blue:(hex & 0xFF) / 255.0
                         alpha:1.0];
}

// Compile the real shared UI slices without depending on controllers that are
// independently evolving. The tests below never invoke menu presentation.
#import "../src/bridge/globals.inc.mm"
#import "../src/common/snapshot_data.inc.mm"
#import "../src/common/assets.inc.mm"
#import "../src/common/drawing.inc.mm"
#import "../src/common/agent_window_mode.inc.mm"
#import "../src/common/interaction_motion.inc.mm"
#import "../src/common/hover_tracking.inc.mm"
#import "../src/common/chrome_import_access.inc.mm"
#import "../src/bridge/action_callbacks.inc.mm"
#import "../src/ui/shortcut_recorder.inc.mm"
#import "../src/bridge/napi_utils.inc.mm"
#import "../src/bridge/nux_callbacks.inc.mm"
#import "../src/bridge/browser_import_callbacks.inc.mm"
#import "../src/ui/metal_hero.inc.mm"
#import "../src/ui/browser_import_progress_hero.inc.mm"
static void RadiusSettingsPresentMenu(NSMenu* menu, NSView* anchor);
#import "../src/ui/base_views.inc.mm"
#import "../src/ui/settings_icons.inc.mm"
#import "../src/ui/settings_materials.inc.mm"
#import "../src/ui/settings_navigation_controls.inc.mm"
#import "../src/ui/settings_design_system.inc.mm"
#import "../src/ui/settings_controls.inc.mm"
#import "../src/ui/settings_onboarding.inc.mm"

static NSUInteger checks, failures;
static void Check(BOOL passed, NSString* message) {
  checks++;
  if (!passed) { failures++; fprintf(stderr, "FAIL: %s\n", message.UTF8String); }
}

@interface SharedPolishUnshownWindow : NSWindow
@end
@implementation SharedPolishUnshownWindow
- (void)orderWindow:(NSWindowOrderingMode)place relativeTo:(NSInteger)other {
  if (place != NSWindowOut) { fprintf(stderr, "FAIL: test attempted to show a window\n"); exit(2); }
  [super orderWindow:place relativeTo:other];
}
- (void)makeKeyAndOrderFront:(id)sender { fprintf(stderr, "FAIL: test attempted activation\n"); exit(2); }
- (void)orderFrontRegardless { fprintf(stderr, "FAIL: test attempted activation\n"); exit(2); }
@end

@interface SharedPolishActionProbe : NSObject
@property(nonatomic) NSUInteger actions;
@end
@implementation SharedPolishActionProbe
- (void)choose:(id)sender { self.actions++; }
@end

// Override only the visibility/accessibility gate to exercise motion without
// displaying a window or changing the user's Reduce Motion preference.
@interface SharedPolishMotionProbe : RadiusSettingsActionButton
@property(nonatomic) BOOL motionAllowed;
@end
@implementation SharedPolishMotionProbe
- (BOOL)allowsTitleChangeMotion { return self.animateTitleChanges && self.motionAllowed; }
@end

static NSBitmapImageRep* DrawButton(RadiusSettingsActionButton* button, NSString* appearance) {
  NSImage* image = [[NSImage alloc] initWithSize:button.bounds.size];
  button.appearance = [NSAppearance appearanceNamed:appearance];
  [image lockFocusFlipped:button.isFlipped];
  [button.effectiveAppearance performAsCurrentDrawingAppearance:^{
    [(SettingsViewUsesDarkAppearance(button) ? NSColor.blackColor : NSColor.whiteColor) setFill];
    NSRectFill(button.bounds); [button drawRect:button.bounds];
  }];
  [image unlockFocus];
  return [[NSBitmapImageRep alloc] initWithData:image.TIFFRepresentation];
}

static void TestFactoryAndSettingsIsolation(NSString* appearance) {
  RadiusSettingsActionButton* settings = [RadiusSettingsActionButton buttonWithTitle:@"Continue" target:nil action:nil];
  settings.prominent = YES; settings.keyEquivalent = @"\r"; [settings sizeToFit];
  CGFloat legacyWidth = ceil([settings.title sizeWithAttributes:@{NSFontAttributeName:settings.font}].width)+24;
  Check(!settings.onboardingStyle && !settings.animateTitleChanges && !settings.showsReturnKeyBadge,
    @"Settings buttons do not silently opt into NUX presentation");
  Check(fabs(NSWidth(settings.frame)-legacyWidth) < 0.01 && NSHeight(settings.frame) == RadiusSettingsControlHeight,
    @"Settings sizing is unchanged");
  Check(![settings hasReturnKeyBadge], @"A legacy Return shortcut does not add a badge in Settings");
  settings.frame = NSMakeRect(0,0,140,36);
  NSBitmapImageRep* legacyPixels = DrawButton(settings, appearance);
  NSColor* legacyFill = [[legacyPixels colorAtX:5 y:18] colorUsingColorSpace:NSColorSpace.genericRGBColorSpace];

  RadiusSettingsActionButton* button = RadiusOnboardingAction(@"Continue", nil, nil, YES);
  Check([button isMemberOfClass:RadiusSettingsActionButton.class], @"NUX uses the shared action button, not a bespoke subclass");
  Check(button.onboardingStyle && button.animateTitleChanges && button.showsReturnKeyBadge,
    @"The shared NUX factory opts into its presentation");
  Check([button.title isEqualToString:@"Continue"] && [button.accessibilityLabel isEqualToString:@"Continue"],
    @"The Return glyph never becomes part of the action title or accessibility label");
  Check([button.keyEquivalent isEqualToString:@"\r"] && [button hasReturnKeyBadge], @"The badge represents an actual Return shortcut");
  Check(button.font.pointSize == 13, @"NUX action typography is 13 points");
  Check([button preferredActionWidth] >= 104 && [button preferredActionWidth] <= 124, @"Continue remains close to the measured 112-point reference");
  button.frame = NSMakeRect(0,0,140,36);
  NSRect badge = button.returnKeyBadgeRect;
  Check(badge.size.width == 18 && badge.size.height == 20, @"The Return keycap uses the measured 18-by-20 geometry");
  Check(NSContainsRect(button.bounds,badge) && NSMaxX(button.actionTitleRect) < NSMinX(badge), @"Title and keycap never overlap");
  NSBitmapImageRep* pixels = DrawButton(button, appearance);
  Check(pixels != nil, @"Shared button draws into an in-memory bitmap");
  NSColor* fill = [[pixels colorAtX:5 y:18] colorUsingColorSpace:NSColorSpace.genericRGBColorSpace];
  BOOL dark = [appearance isEqualToString:NSAppearanceNameDarkAqua];
  Check(dark ? fill.redComponent < legacyFill.redComponent : fill.redComponent > legacyFill.redComponent,
    @"NUX uses the neutral fill while ordinary Settings keeps its prominent fill");
  Check(![button allowsTitleChangeMotion], @"Unshown buttons do not schedule motion");
  button.title = @"Connect Codex";
  Check([button.accessibilityLabel isEqualToString:@"Connect Codex"], @"Title-following accessibility text updates immediately");
  button.accessibilityLabel = @"Custom descriptive action"; button.title = @"Connect Claude";
  Check([button.accessibilityLabel isEqualToString:@"Custom descriptive action"], @"Explicit custom accessibility labels are preserved");
  button.keyEquivalent = @"";
  Check(!button.hasReturnKeyBadge && NSIsEmptyRect(button.returnKeyBadgeRect), @"Removing Return removes the visual key hint");
  button.keyEquivalent = @"\003";
  Check(button.hasReturnKeyBadge, @"The keypad Enter equivalent receives the same badge");
  button.showsReturnKeyBadge = NO;
  Check(!button.hasReturnKeyBadge, @"The keycap can be explicitly disabled");
  RadiusSettingsActionButton* secondary = RadiusOnboardingAction(@"Not Now", nil, nil, NO);
  Check(secondary.onboardingStyle && !secondary.hasReturnKeyBadge && secondary.keyEquivalent.length == 0,
    @"Secondary NUX actions share styling without claiming Return");
  [button finishTitleTransition]; [secondary finishTitleTransition];
}

static void TestFooter(CGFloat width, NSString* appearance) {
  SharedPolishUnshownWindow* window = [[SharedPolishUnshownWindow alloc] initWithContentRect:NSMakeRect(0,0,width,720)
    styleMask:NSWindowStyleMaskBorderless backing:NSBackingStoreBuffered defer:NO];
  window.releasedWhenClosed = NO; window.appearance = [NSAppearance appearanceNamed:appearance];
  RadiusSettingsOnboardingPage* page = [[RadiusSettingsOnboardingPage alloc] initWithFrame:NSMakeRect(0,0,width,720)
    title:@"Connect an Agent" subtitle:@"" step:2 total:8];
  window.contentView = page;
  RadiusSettingsNavigationButton* back = [RadiusSettingsNavigationButton buttonWithTitle:@"" target:nil action:nil];
  back.frame = NSMakeRect(20,14,36,36); [page.footer addSubview:back];
  NSArray* pairs = @[@[@"Continue",@"Not Now"], @[@"Connect Codex",@"Not Now"],
    @[@"Bring from Chrome",@"Start Fresh"], @[@"Connect Apple Passwords",@"Not Now"],
    @[@"An unusually long translated primary action that must be truncated",@"A long translated secondary action that must be truncated"]];
  for (NSArray* pair in pairs) {
    RadiusSettingsActionButton* primary = RadiusOnboardingAction(pair[0],nil,nil,YES);
    RadiusSettingsActionButton* secondary = RadiusOnboardingAction(pair[1],nil,nil,NO);
    [page placePrimaryButton:primary secondaryButton:secondary]; [page layout];
    Check(fabs(NSMidX(page.progress.frame)-width/2) < 0.01, @"Progress is centered on the window, not the remaining footer space");
    Check(back.frame.origin.x == 20, @"Back stays at the leading edge");
    Check(NSContainsRect(page.footer.bounds,primary.frame) && NSContainsRect(page.footer.bounds,secondary.frame), @"Both footer buttons remain inside the window");
    Check(!NSIntersectsRect(primary.frame,secondary.frame), @"Primary and secondary actions never overlap");
    Check(!NSIntersectsRect(page.progress.frame,primary.frame) && !NSIntersectsRect(page.progress.frame,secondary.frame),
      @"Long labels cannot collide with centered progress");
    Check(!NSIntersectsRect(back.frame,page.progress.frame) && !NSIntersectsRect(back.frame,secondary.frame), @"Leading Back remains clear of other footer elements");
    Check(fabs(NSMaxX(primary.frame)-(width-RadiusSettingsPageInset)) < 0.01, @"Primary remains right aligned");
    Check(NSContainsRect(primary.bounds,primary.returnKeyBadgeRect) && !NSIsEmptyRect(primary.actionTitleRect),
      @"Constrained buttons retain separate readable title and badge slots");
    Check(DrawButton(primary,appearance) != nil && DrawButton(secondary,appearance) != nil, @"Truncation paints without expanding the button");
    primary.title = @"Bring from Arc"; [page layoutSubtreeIfNeeded];
    Check(!NSIntersectsRect(primary.frame,secondary.frame) && !NSIntersectsRect(page.progress.frame,secondary.frame),
      @"A replacement CTA label requests fresh collision-free layout");
    secondary.hidden = YES; [page layout];
    Check(NSMaxX(primary.frame) == width-RadiusSettingsPageInset, @"A hidden secondary does not displace the primary");
    [page placePrimaryButton:primary secondaryButton:nil];
    Check(secondary.superview == nil, @"Replacing footer actions removes the old secondary");
  }
  RadiusSettingsActionButton* fixed = RadiusOnboardingAction(@"Connect Codex",nil,nil,YES);
  fixed.minimumActionWidth = 220;
  [page placePrimaryButton:fixed secondaryButton:nil];
  NSRect fixedFrame = fixed.frame;
  for (NSString* title in @[@"Connect Claude",@"Bring from Dia",@"Bring from Chrome",@"Continue"]) {
    fixed.title = title; [page layoutSubtreeIfNeeded];
    Check(NSEqualRects(fixed.frame,fixedFrame), @"A selector can reserve the widest CTA and animate only its title");
  }
  for (NSUInteger total = 1; total <= 12; total++) {
    page.progress.total = total; [page layout];
    CGFloat gap = 5, dotWidth = MIN(13,MAX(3,(NSWidth(page.progress.bounds)-(total-1)*gap)/total));
    CGFloat renderedWidth = total*dotWidth+(total-1)*gap;
    CGFloat start = floor((NSWidth(page.progress.bounds)-renderedWidth)/2);
    Check(fabs(NSMinX(page.progress.frame)+start+renderedWidth/2-width/2) <= 0.5, @"The actual progress marks are centered for every supported count");
  }
  Check(!window.visible, @"The footer test window remains unshown");
  [window close];
}

static void TestTitleMotion(void) {
  SharedPolishMotionProbe* button = [SharedPolishMotionProbe buttonWithTitle:@"Connect Codex" target:nil action:nil];
  button.frame = NSMakeRect(0,0,220,36); button.onboardingStyle = YES;
  button.animateTitleChanges = YES; button.motionAllowed = YES;
  button.showsReturnKeyBadge = YES; button.keyEquivalent = @"\r";
  button.accessibilityLabel = button.title;
  NSRect initialFrame = button.frame;
  button.title = @"Connect Claude";
  Check([button.title isEqualToString:@"Connect Claude"] && [button.accessibilityLabel isEqualToString:button.title],
    @"Action and accessibility state change synchronously before animation");
  Check(button.titleTransitionSnapshot != nil && button.titleTransitionTimer.valid, @"Title replacement starts a bounded visual transition");
  Check(NSEqualRects(initialFrame,button.frame), @"Title replacement never moves or resizes the button itself");
  Check(fabs(RadiusInteractionDuration-0.08) < 0.00001, @"Button motion uses the shared 80 ms token");
  NSTimer* originalTimer = button.titleTransitionTimer;
  NSImage* originalSnapshot = button.titleTransitionSnapshot;
  [button advanceTitleTransitionAtTime:button.titleTransitionStartedAt+RadiusInteractionDuration/2];
  Check(button.titleTransitionSnapshot != nil, @"The clipped outgoing text remains until settlement");
  button.title = @"Connect Gemini";
  Check(!originalTimer.valid && button.titleTransitionTimer.valid, @"Retargeting replaces the old timer without delayed completion callbacks");
  Check(button.titleTransitionSnapshot != nil && button.titleTransitionSnapshot != originalSnapshot,
    @"Retargeting captures the visible blend instead of jumping to an old title");
  Check(NSEqualSizes(button.titleTransitionSnapshot.size,button.actionTitleRect.size), @"Only the clipped title region is captured; the badge is stationary");
  NSTimer* sameTimer = button.titleTransitionTimer;
  button.title = @"Connect Gemini";
  Check(button.titleTransitionTimer == sameTimer, @"An identical title does not restart motion");
  [button advanceTitleTransitionAtTime:button.titleTransitionStartedAt+RadiusInteractionDuration];
  Check(button.titleTransitionSnapshot == nil && button.titleTransitionTimer == nil, @"Settlement cleans up at the shared deadline");
  button.title = @"Bring from Chrome";
  button.motionAllowed = NO; [button advanceTitleTransitionAtTime:button.titleTransitionStartedAt];
  Check(button.titleTransitionTimer == nil && button.titleTransitionSnapshot == nil,
    @"Disabling motion settles immediately without extra travel");
  button.title = @"Bring from Arc";
  Check(button.titleTransitionTimer == nil && [button.title isEqualToString:@"Bring from Arc"], @"Reduce Motion gate changes the title immediately");
  button.motionAllowed = YES; button.title = @"Bring from Dia"; button.enabled = NO;
  Check(button.titleTransitionTimer == nil && !button.enabled, @"Disabling an action cancels its presentation motion");
  button.enabled = YES; button.title = @"Connect Codex"; button.hidden = YES;
  Check(button.titleTransitionTimer == nil, @"Hiding an action cancels its animation");
  button.hidden = NO; button.title = @"Connect Claude"; button.animateTitleChanges = NO;
  Check(button.titleTransitionTimer == nil && button.titleTransitionSnapshot == nil, @"Opting out clears all animation state");
  button.title=@"Connect Codex";button.stationaryTitlePrefix=@"Connect ";button.animateTitleChanges=YES;
  button.title=@"Connect Claude";
  CGFloat prefixWidth=ceil([@"Connect " sizeWithAttributes:@{NSFontAttributeName:button.font}].width);
  Check(button.titleTransitionSnapshot!=nil&&
    fabs(button.titleTransitionSnapshot.size.width-(button.actionTitleRect.size.width-prefixWidth))<0.01,
    @"Provider changes capture only the suffix; Connect is drawn once at a fixed position");
  button.title=@"Connect Codex";
  Check(button.titleTransitionSnapshot.size.width<button.actionTitleRect.size.width,@"Retargeting still excludes the unchanged prefix");
  [button advanceTitleTransitionAtTime:button.titleTransitionStartedAt+RadiusInteractionDuration];
  button.title=@"Continue";
  Check(button.titleTransitionSnapshot==nil,@"Leaving Connect mode does not reuse a suffix snapshot as the full label");
}

static void TestReturnAction(void) {
  SharedPolishActionProbe* target = [SharedPolishActionProbe new];
  RadiusSettingsActionButton* button = RadiusOnboardingAction(@"Continue",target,@selector(choose:),YES);
  button.frame = NSMakeRect(0,0,112,36);
  NSEvent* enter = [NSEvent keyEventWithType:NSEventTypeKeyDown location:NSZeroPoint modifierFlags:0 timestamp:0
    windowNumber:0 context:nil characters:@"\r" charactersIgnoringModifiers:@"\r" isARepeat:NO keyCode:36];
  Check([button performKeyEquivalent:enter] && target.actions == 1, @"The drawn Return hint invokes the existing native target/action");
  button.enabled = NO;
  Check(![button performKeyEquivalent:enter] && target.actions == 1, @"A disabled primary cannot be activated with Return");
}

int main(void) {
  @autoreleasepool {
    [NSApplication sharedApplication];
    for (NSString* appearance in @[NSAppearanceNameAqua,NSAppearanceNameDarkAqua]) {
      TestFactoryAndSettingsIsolation(appearance);
      for (NSNumber* width in @[@960,@1180]) TestFooter(width.doubleValue,appearance);
    }
    TestTitleMotion(); TestReturnAction();
    fprintf(stdout,"Shared NUX polish: %lu checks, %lu failures; no windows shown.\n",(unsigned long)checks,(unsigned long)failures);
    return failures ? 1 : 0;
  }
}
