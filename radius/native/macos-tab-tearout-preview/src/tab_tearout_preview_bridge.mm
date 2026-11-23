#import <AppKit/AppKit.h>
#import <QuartzCore/QuartzCore.h>

#include <node_api.h>
#include <math.h>
#include <cstring>
#include <dlfcn.h>
#include <string>
#include "preview_image_layout.h"
#include "preview_motion.h"
#include "preview_chrome.h"
#include "tab_drag_glass.h"

NSString* const kBoundsKey = @"bounds";
NSString* const kDebugTuningKey = @"debugTuning";
NSString* const kInitialPanelBoundsKey = @"initialPanelBounds";
NSString* const kTabKey = @"tab";
NSString* const kTabActiveKey = @"active";
NSString* const kTabRectKey = @"tabRect";
NSString* const kWindowSnapshotKey = @"windowSnapshotDataUrl";
NSString* const kContentSnapshotKey = @"contentSnapshotDataUrl";
NSString* const kTabSnapshotKey = @"tabSnapshotDataUrl";
NSString* const kPointerKey = @"pointer";
NSString* const kAppearanceKey = @"appearance";
/**
 * Source-strip orientation. When set to `"vertical"` the docked
 * replica visual switches from a horizontal tab shape (with optional
 * flare wings) to a tall pill matching the sidebar's row layout: no
 * flares, all four corners rounded by the cardLayer's `cornerRadius`,
 * and snapshot crops use the slot rect verbatim. Defaults to
 * `"horizontal"` if absent so the existing top-of-window flow stays
 * pixel-identical.
 */
NSString* const kOrientationKey = @"orientation";
NSString* const kOrientationVerticalValue = @"vertical";
/**
 * Optional alpha override (0.0–1.0) honoured by `updatePreview`. Used by
 * the cross-window tear-out path to hide the source-styled native panel
 * while the cursor is over another window's tab bar — the target window's
 * own renderer-side phantom slot becomes the visible drop preview, so the
 * incoming tab reads as inactive (matching where it'll actually land)
 * instead of carrying the source tab's selected styling.
 */
NSString* const kAlphaOverrideKey = @"alphaOverride";

/** Tuned to roughly match the Radius mount-intro / snapback timings. */
static const NSTimeInterval kTearOutDockedReplicaHoldDuration = 0.05;
static const NSTimeInterval kTearOutLiftDuration = 0.42;
static const NSTimeInterval kTearOutSnapbackDuration = 0.42;
static const NSTimeInterval kTearOutCommitDuration = 0.22;
static const NSTimeInterval kTabSnapshotSwapDuration = 0.16;
static const CGFloat kTearOutLiftAlpha = 0.96;
static const CGFloat kTearOutSnapbackAlpha = 0.86;
static const CGFloat kTearOutLiftCrossfadeHoldFraction = 0.18;
static const CGFloat kDockedTabFlareOutsetX = 19.0;
static const CGFloat kDockedTabFlareOutsetBottom = 4.0;
static const CGFloat kDockedNativeSeedWindowOpacity = 0.14;
static const CGFloat kDockedNativeSeedHighlightOpacity = 0.18;
static const CGFloat kDockedNativeSeedBackdropOpacity = 0.08;

typedef struct {
  NSTimeInterval commitDuration;
  NSTimeInterval dockedReplicaHoldDuration;
  NSTimeInterval liftDuration;
  NSTimeInterval snapbackDuration;
  NSTimeInterval updateDuration;
  CGFloat backdropOpacityMultiplier;
  CGFloat cropEndProgress;
  CGFloat cropStartProgress;
  CGFloat dockedBackdropOpacity;
  CGFloat dockedCornerRadius;
  CGFloat dockedHighlightOpacity;
  CGFloat dockedWindowOpacity;
  CGFloat flareOutsetBottom;
  CGFloat flareOutsetX;
  CGFloat highlightBorderAlpha;
  CGFloat highlightBorderWidth;
  CGFloat liftCrossfadeHoldFraction;
  CGFloat liftPanelAlpha;
  CGFloat liftedCornerRadius;
  CGFloat shadowBlurRadius;
  CGFloat shadowOffsetY;
  CGFloat shadowOpacity;
  CGFloat snapbackPanelAlpha;
} BSTabTearOutDebugTuning;

BSTabTearOutDebugTuning DefaultDebugTuning() {
  BSTabTearOutDebugTuning tuning;
  tuning.commitDuration = kTearOutCommitDuration;
  tuning.dockedReplicaHoldDuration = kTearOutDockedReplicaHoldDuration;
  tuning.liftDuration = kTearOutLiftDuration;
  tuning.snapbackDuration = kTearOutSnapbackDuration;
  tuning.updateDuration = 0.38;
  tuning.backdropOpacityMultiplier = 0.6;
  tuning.cropEndProgress = 0.36;
  tuning.cropStartProgress = 0.08;
  tuning.dockedBackdropOpacity = kDockedNativeSeedBackdropOpacity;
  tuning.dockedCornerRadius = 6.0;
  tuning.dockedHighlightOpacity = kDockedNativeSeedHighlightOpacity;
  tuning.dockedWindowOpacity = kDockedNativeSeedWindowOpacity;
  tuning.flareOutsetBottom = kDockedTabFlareOutsetBottom;
  tuning.flareOutsetX = kDockedTabFlareOutsetX;
  tuning.highlightBorderAlpha = 0.10;
  tuning.highlightBorderWidth = 1.0;
  tuning.liftCrossfadeHoldFraction = kTearOutLiftCrossfadeHoldFraction;
  tuning.liftPanelAlpha = kTearOutLiftAlpha;
  tuning.liftedCornerRadius = 4.25;
  tuning.shadowBlurRadius = 44.5;
  tuning.shadowOffsetY = 14.0;
  tuning.shadowOpacity = 0.08;
  tuning.snapbackPanelAlpha = kTearOutSnapbackAlpha;
  return tuning;
}

NSDictionary* DictionaryValue(NSDictionary* dictionary, NSString* key) {
  id value = [dictionary isKindOfClass:[NSDictionary class]] ? dictionary[key] : nil;
  return [value isKindOfClass:[NSDictionary class]] ? value : nil;
}

CGFloat NumberOrDefault(NSDictionary* dictionary, NSString* key, CGFloat fallback) {
  id value = [dictionary isKindOfClass:[NSDictionary class]] ? dictionary[key] : nil;
  return [value respondsToSelector:@selector(doubleValue)] ? [value doubleValue] : fallback;
}

BOOL BoolOrDefault(NSDictionary* dictionary, NSString* key, BOOL fallback) {
  id value = [dictionary isKindOfClass:[NSDictionary class]] ? dictionary[key] : nil;
  return [value respondsToSelector:@selector(boolValue)] ? [value boolValue] : fallback;
}

BOOL PayloadUsesDarkAppearance(NSDictionary* payload) {
  id raw = [payload isKindOfClass:[NSDictionary class]] ? payload[kAppearanceKey] : nil;
  return [raw isKindOfClass:[NSString class]] &&
         [(NSString*)raw isEqualToString:@"dark"];
}

NSAppearance* NativeAppearanceForPayload(NSDictionary* payload) {
  if (@available(macOS 10.14, *)) {
    return [NSAppearance appearanceNamed:PayloadUsesDarkAppearance(payload)
                                         ? NSAppearanceNameDarkAqua
                                         : NSAppearanceNameAqua];
  }
  return nil;
}

BSTabTearOutDebugTuning ResolveDebugTuning(NSDictionary* payload) {
  BSTabTearOutDebugTuning tuning = DefaultDebugTuning();
  NSDictionary* debugTuning = DictionaryValue(payload, kDebugTuningKey);
  if (!debugTuning) {
    return tuning;
  }

  NSDictionary* timing = DictionaryValue(debugTuning, @"timing");
  tuning.commitDuration = NumberOrDefault(timing, @"commitDuration", tuning.commitDuration);
  tuning.dockedReplicaHoldDuration = NumberOrDefault(timing, @"dockedReplicaHoldDuration", tuning.dockedReplicaHoldDuration);
  tuning.liftDuration = NumberOrDefault(timing, @"liftDuration", tuning.liftDuration);
  tuning.snapbackDuration = NumberOrDefault(timing, @"snapbackDuration", tuning.snapbackDuration);
  tuning.updateDuration = NumberOrDefault(timing, @"updateDuration", tuning.updateDuration);

  NSDictionary* opacity = DictionaryValue(debugTuning, @"opacity");
  tuning.backdropOpacityMultiplier = NumberOrDefault(opacity, @"backdropOpacityMultiplier", tuning.backdropOpacityMultiplier);
  tuning.dockedBackdropOpacity = NumberOrDefault(opacity, @"dockedBackdropOpacity", tuning.dockedBackdropOpacity);
  tuning.dockedHighlightOpacity = NumberOrDefault(opacity, @"dockedHighlightOpacity", tuning.dockedHighlightOpacity);
  tuning.dockedWindowOpacity = NumberOrDefault(opacity, @"dockedWindowOpacity", tuning.dockedWindowOpacity);
  tuning.liftPanelAlpha = NumberOrDefault(opacity, @"liftPanelAlpha", tuning.liftPanelAlpha);
  tuning.snapbackPanelAlpha = NumberOrDefault(opacity, @"snapbackPanelAlpha", tuning.snapbackPanelAlpha);

  NSDictionary* flare = DictionaryValue(debugTuning, @"flare");
  tuning.cropEndProgress = NumberOrDefault(flare, @"cropEndProgress", tuning.cropEndProgress);
  tuning.cropStartProgress = NumberOrDefault(flare, @"cropStartProgress", tuning.cropStartProgress);
  tuning.flareOutsetBottom = NumberOrDefault(flare, @"outsetBottom", tuning.flareOutsetBottom);
  tuning.flareOutsetX = NumberOrDefault(flare, @"outsetX", tuning.flareOutsetX);

  NSDictionary* shape = DictionaryValue(debugTuning, @"shape");
  tuning.dockedCornerRadius = NumberOrDefault(shape, @"dockedCornerRadius", tuning.dockedCornerRadius);
  tuning.highlightBorderAlpha = NumberOrDefault(shape, @"highlightBorderAlpha", tuning.highlightBorderAlpha);
  tuning.highlightBorderWidth = NumberOrDefault(shape, @"highlightBorderWidth", tuning.highlightBorderWidth);
  tuning.liftedCornerRadius = NumberOrDefault(shape, @"liftedCornerRadius", tuning.liftedCornerRadius);

  NSDictionary* shadow = DictionaryValue(debugTuning, @"shadow");
  tuning.shadowBlurRadius = NumberOrDefault(shadow, @"blurRadius", tuning.shadowBlurRadius);
  tuning.shadowOffsetY = NumberOrDefault(shadow, @"offsetY", tuning.shadowOffsetY);
  tuning.shadowOpacity = NumberOrDefault(shadow, @"opacity", tuning.shadowOpacity);

  NSDictionary* crossfade = DictionaryValue(debugTuning, @"crossfade");
  tuning.liftCrossfadeHoldFraction = NumberOrDefault(crossfade, @"holdFraction", tuning.liftCrossfadeHoldFraction);
  return tuning;
}

NSRect DesktopFrame() {
  NSRect desktopFrame = NSZeroRect;
  for (NSScreen* screen in [NSScreen screens]) {
    desktopFrame = NSEqualRects(desktopFrame, NSZeroRect)
        ? [screen frame]
        : NSUnionRect(desktopFrame, [screen frame]);
  }
  return desktopFrame;
}

NSRect ScreenRectToCocoaRect(NSDictionary* rectDictionary) {
  const CGFloat x = [rectDictionary[@"x"] doubleValue];
  const CGFloat y = [rectDictionary[@"y"] doubleValue];
  const CGFloat width = [rectDictionary[@"width"] doubleValue];
  const CGFloat height = [rectDictionary[@"height"] doubleValue];
  const NSRect desktopFrame = DesktopFrame();
  return NSMakeRect(x, NSMaxY(desktopFrame) - y - height, width, height);
}

NSDictionary* ScreenRectDictionaryFromNSRect(NSRect rect) {
  const NSRect desktopFrame = DesktopFrame();
  return @{
    @"x": @(rect.origin.x),
    @"y": @(NSMaxY(desktopFrame) - rect.origin.y - rect.size.height),
    @"width": @(rect.size.width),
    @"height": @(rect.size.height),
  };
}

NSDictionary* ScreenPointDictionaryFromNSPoint(NSPoint point) {
  const NSRect desktopFrame = DesktopFrame();
  return @{
    @"x": @(point.x),
    @"y": @(NSMaxY(desktopFrame) - point.y),
  };
}

CGRect LocalRectFromScreenRect(NSDictionary* rectDictionary, NSDictionary* boundsDictionary) {
  const CGFloat x = [rectDictionary[@"x"] doubleValue] - [boundsDictionary[@"x"] doubleValue];
  const CGFloat y = [rectDictionary[@"y"] doubleValue] - [boundsDictionary[@"y"] doubleValue];
  const CGFloat width = [rectDictionary[@"width"] doubleValue];
  const CGFloat height = [rectDictionary[@"height"] doubleValue];
  return CGRectMake(x, y, width, height);
}

NSDictionary* ParseJsonPayload(NSString* json) {
  if (json.length == 0) {
    return nil;
  }

  NSData* data = [json dataUsingEncoding:NSUTF8StringEncoding];
  if (!data) {
    return nil;
  }

  id object = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
  if (![object isKindOfClass:[NSDictionary class]]) {
    return nil;
  }

  return (NSDictionary*)object;
}

NSDictionary* RectDictionaryFromNSRect(NSRect rect) {
  return @{
    @"x": @(rect.origin.x),
    @"y": @(rect.origin.y),
    @"width": @(rect.size.width),
    @"height": @(rect.size.height),
  };
}

NSDictionary* RectDictionaryFromCGRect(CGRect rect) {
  return @{
    @"x": @(rect.origin.x),
    @"y": @(rect.origin.y),
    @"width": @(rect.size.width),
    @"height": @(rect.size.height),
  };
}

NSDictionary* SizeDictionaryFromNSSize(NSSize size) {
  return @{
    @"width": @(size.width),
    @"height": @(size.height),
  };
}

NSDictionary* ColorDictionaryFromNSColor(NSColor* color) {
  if (![color isKindOfClass:[NSColor class]]) {
    return @{};
  }
  NSColor* srgb = [color colorUsingColorSpace:[NSColorSpace sRGBColorSpace]];
  if (!srgb) {
    return @{};
  }
  return @{
    @"r": @((NSInteger)llround(srgb.redComponent * 255.0)),
    @"g": @((NSInteger)llround(srgb.greenComponent * 255.0)),
    @"b": @((NSInteger)llround(srgb.blueComponent * 255.0)),
    @"a": @(((double)llround(srgb.alphaComponent * 1000.0)) / 1000.0),
  };
}

NSDictionary* SampleImageColorAtNormalizedPoint(NSImage* image, CGFloat normalizedX, CGFloat normalizedY) {
  if (![image isKindOfClass:[NSImage class]]) {
    return @{};
  }
  CGImageRef imageRef = [image CGImageForProposedRect:nullptr context:nil hints:nil];
  if (!imageRef) {
    return @{};
  }
  NSBitmapImageRep* bitmap = [[NSBitmapImageRep alloc] initWithCGImage:imageRef];
  if (!bitmap || bitmap.pixelsWide < 1 || bitmap.pixelsHigh < 1) {
    return @{};
  }
  const NSInteger pixelX = MAX(0, MIN(bitmap.pixelsWide - 1, (NSInteger)llround(normalizedX * (bitmap.pixelsWide - 1))));
  const NSInteger pixelY = MAX(0, MIN(bitmap.pixelsHigh - 1, (NSInteger)llround(normalizedY * (bitmap.pixelsHigh - 1))));
  NSMutableDictionary* result = [ColorDictionaryFromNSColor([bitmap colorAtX:pixelX y:pixelY]) mutableCopy];
  result[@"x"] = @(pixelX);
  result[@"y"] = @(pixelY);
  return result;
}

NSRect ExpandTabFrameForDockedFlare(NSRect tabFrame, BSTabTearOutDebugTuning tuning) {
  return NSMakeRect(
      tabFrame.origin.x - tuning.flareOutsetX,
      tabFrame.origin.y - tuning.flareOutsetBottom,
      tabFrame.size.width + (tuning.flareOutsetX * 2.0),
      tabFrame.size.height + tuning.flareOutsetBottom);
}

CGRect DockedTabBodyRectForVisualBounds(CGRect visualBounds, BSTabTearOutDebugTuning tuning) {
  return CGRectMake(
      tuning.flareOutsetX,
      0,
      MAX(0.0, CGRectGetWidth(visualBounds) - (tuning.flareOutsetX * 2.0)),
      MAX(0.0, CGRectGetHeight(visualBounds) - tuning.flareOutsetBottom));
}

CGRect DockedTabBodyContentsRectForVisualSize(CGSize visualSize, BSTabTearOutDebugTuning tuning) {
  if (visualSize.width <= 0.0 || visualSize.height <= 0.0) {
    return CGRectMake(0, 0, 1, 1);
  }

  const CGRect bodyRect = DockedTabBodyRectForVisualBounds(CGRectMake(0, 0, visualSize.width, visualSize.height), tuning);
  return CGRectMake(
      bodyRect.origin.x / visualSize.width,
      bodyRect.origin.y / visualSize.height,
      bodyRect.size.width / visualSize.width,
      bodyRect.size.height / visualSize.height);
}

CGFloat ClampUnit(CGFloat value) {
  return MAX(0.0, MIN(1.0, value));
}

CGRect InterpolateRect(CGRect fromRect, CGRect toRect, CGFloat progress) {
  const CGFloat t = ClampUnit(progress);
  return CGRectMake(
      fromRect.origin.x + ((toRect.origin.x - fromRect.origin.x) * t),
      fromRect.origin.y + ((toRect.origin.y - fromRect.origin.y) * t),
      fromRect.size.width + ((toRect.size.width - fromRect.size.width) * t),
      fromRect.size.height + ((toRect.size.height - fromRect.size.height) * t));
}

bool RunBoolOnMainThread(bool (^block)(void)) {
  if ([NSThread isMainThread]) {
    return block();
  }

  __block bool result = false;
  dispatch_sync(dispatch_get_main_queue(), ^{
    result = block();
  });
  return result;
}

NSImage* DecodeImageFromDataUrl(NSString* dataUrl);

@interface BSTabTearOutPreviewView : NSView
@property(nonatomic, copy) dispatch_block_t onFirstVisibleStableLayout;
@property(nonatomic, assign) BOOL firstVisibleStableLayoutObserved;
- (instancetype)initWithFrame:(NSRect)frameRect
                      payload:(NSDictionary*)payload
              windowSnapshot:(NSImage*)windowSnapshot
                 tabSnapshot:(NSImage*)tabSnapshot;
- (void)updateWithPayload:(NSDictionary*)payload animated:(BOOL)animated;
- (void)updateContentSnapshot:(NSImage*)image;
- (void)setWindowSnapshotOpacity:(CGFloat)windowOpacity
                tabSnapshotOpacity:(CGFloat)tabOpacity
                       cornerRadius:(CGFloat)cornerRadius
                          duration:(CFTimeInterval)duration;
- (void)showDockedReplicaPhase;
- (void)enterLiftPhase;
- (void)animateLiftFromRect:(NSRect)sourceRect;
- (NSRect)visibleCardFrame;
- (CGFloat)visibleWindowOpacity;
- (CGFloat)visibleTabOpacity;
- (BOOL)isMorphSettled;
- (void)animateMorphFromRect:(NSRect)sourceRect lifted:(BOOL)lifted
               windowOpacity:(CGFloat)windowOpacity tabOpacity:(CGFloat)tabOpacity;
- (void)setContentPanePreview:(BOOL)contentPane;
- (BOOL)hasTabSnapshot;
@end


@implementation BSTabTearOutPreviewView {
  BSDragWindowPreviewView* _miniatureView;
  CALayer* _cardLayer;
  CALayer* _windowSnapshotLayer;
  CALayer* _windowImageLayer;
  CALayer* _tabSnapshotLayer;
  BSTabDragGlassView* _tabGlassView;
  CALayer* _incomingTabSnapshotLayer;
  // CAShapeLayer applied as `_cardLayer.mask` during the docked replica
  // phase so the visible content is clipped to the tab body + flare wings,
  // not the full flare-expanded crop rectangle. Without this the rectangular
  // corners of the flare crop region show whatever pixels were captured
  // there in the source window snapshot — typically the tab strip background
  // bleeding around the tab. The mask is removed (`_cardLayer.mask = nil`)
  // when the lift starts so the panel grows into the standard rounded
  // rectangle chrome card.
  CAShapeLayer* _dockedReplicaMaskLayer;
  BOOL _hasTriggeredFirstVisibleStableLayout;
  CGSize _dockedVisualSize;
  BSTabTearOutDebugTuning _debugTuning;
  BOOL _usesFlarelessChromeLiftLayout;
  BOOL _isShowingDockedReplica;
  // Whether the source tab was the active tab at session begin. Active tabs
  // have visible flare wings (CSS `.tab[data-active='true'] .tab-flare`);
  // inactive tabs do not. Disables flare crop, flare panel expansion, and
  // the curved-wing portion of the docked-replica mask so the dragged
  // panel for an inactive tab is just a clean rounded tab body — no empty
  // strip background visible where flare wings would otherwise be.
  BOOL _isActive;
  // YES when the source strip is the vertical sidebar layout. Vertical
  // tabs have no flare wings in the renderer (sidebar uses a simple
  // pill shape with all four corners rounded), so the docked replica
  // visual collapses to "inactive horizontal tab" semantics: no mask
  // path, no flare expansion, full `cornerRadius` rounding on the
  // chrome layers. Read from the start-payload's `orientation` key;
  // defaults to NO so the existing horizontal flow is unaffected.
  BOOL _isVertical;
  NSInteger _tabSnapshotSwapGeneration;
}

- (BOOL)isFlipped {
  return YES;
}

- (BOOL)hasTabSnapshot {
  return _tabSnapshotLayer.contents != nil;
}

- (instancetype)initWithFrame:(NSRect)frameRect
                      payload:(NSDictionary*)payload
              windowSnapshot:(NSImage*)windowSnapshot
                 tabSnapshot:(NSImage*)tabSnapshot {
  self = [super initWithFrame:frameRect];
  if (!self) {
    return nil;
  }

  self.wantsLayer = YES;
  self.layer = [CALayer layer];
  self.layer.geometryFlipped = YES;
  self.layer.masksToBounds = NO;
  self.layer.backgroundColor = NSColor.clearColor.CGColor;
  _debugTuning = ResolveDebugTuning(payload);
  if (BoolOrDefault(payload, @"nativeTabGlass", NO)) {
    _debugTuning.dockedCornerRadius = NumberOrDefault(payload, @"nativeTabGlassCornerRadius", _debugTuning.dockedCornerRadius);
  }
  _hasTriggeredFirstVisibleStableLayout = NO;
  _tabSnapshotSwapGeneration = 0;
  self.firstVisibleStableLayoutObserved = NO;
  _dockedVisualSize = frameRect.size;
  _usesFlarelessChromeLiftLayout = tabSnapshot != nil;
  _isShowingDockedReplica = tabSnapshot != nil;
  // Tab active flag is read from `payload.tab.active`; defaults to YES so
  // an unspecified value preserves the legacy "tab is always active" behavior.
  NSDictionary* tabPayload = [payload[kTabKey] isKindOfClass:[NSDictionary class]] ? payload[kTabKey] : nil;
  _isActive = BoolOrDefault(tabPayload, kTabActiveKey, YES);
  // Orientation flag — sidebar callers send `"vertical"`. Anything
  // else (including missing / nil) falls back to the horizontal
  // visual.
  id orientationValue = payload[kOrientationKey];
  _isVertical = [orientationValue isKindOfClass:[NSString class]] &&
                [(NSString*)orientationValue isEqualToString:kOrientationVerticalValue];

  _cardLayer = [CALayer layer];
  _cardLayer.cornerRadius = 13.0;
  _cardLayer.borderWidth = 0.0;
  _cardLayer.backgroundColor = NSColor.clearColor.CGColor;
  _cardLayer.shadowColor = NSColor.blackColor.CGColor;
  _cardLayer.shadowOpacity = 0;
  _cardLayer.shadowOffset = CGSizeMake(0, _debugTuning.shadowOffsetY);
  _cardLayer.shadowRadius = _debugTuning.shadowBlurRadius;
  _cardLayer.masksToBounds = NO;

  // The outer viewport owns clipping and fade; its child always preserves the
  // captured image's aspect ratio, width-fitted and top-aligned. Separating
  // these avoids distorting page text while the tab morphs into a preview.
  _miniatureView = [[BSDragWindowPreviewView alloc] initWithFrame:self.bounds
      image:windowSnapshot sidebar:_isVertical dark:PayloadUsesDarkAppearance(payload)];
  [self addSubview:_miniatureView];
  _windowSnapshotLayer = _miniatureView.layer;
  _windowSnapshotLayer.opacity = tabSnapshot ? 0.0f : 1.0f;
  _windowImageLayer = _miniatureView.imageLayer;


  // Top layer: the rasterised tab DOM. Stretches with the panel during the
  // lift so the morph reads as the tab itself growing into the preview before
  // crossfading to the window snapshot underneath.
  _tabSnapshotLayer = [CALayer layer];
  _tabSnapshotLayer.contentsGravity = kCAGravityResize;
  _tabSnapshotLayer.contents = tabSnapshot;
  _tabSnapshotLayer.masksToBounds = YES;
  _tabSnapshotLayer.opacity = tabSnapshot ? 1.0f : 0.0f;

  _incomingTabSnapshotLayer = [CALayer layer];
  _incomingTabSnapshotLayer.contentsGravity = kCAGravityResize;
  _incomingTabSnapshotLayer.masksToBounds = YES;
  _incomingTabSnapshotLayer.opacity = 0.0f;


  if (_isVertical && BoolOrDefault(payload, @"nativeTabGlass", NO)) {
    _tabGlassView = [[BSTabDragGlassView alloc] initWithFrame:self.bounds dark:PayloadUsesDarkAppearance(payload)];
    [self addSubview:_tabGlassView];
    _tabGlassView.layer.opacity = _tabSnapshotLayer.opacity;
    _tabGlassView.layer.zPosition = 0.5;
  }

  [_cardLayer addSublayer:_tabSnapshotLayer];
  [_cardLayer addSublayer:_incomingTabSnapshotLayer];
  _cardLayer.zPosition = 1;
  [self.layer addSublayer:_cardLayer];

  // Build the tab + flare mask layer up-front and apply it whenever the
  // dragged tab is the active tab (flare wings only exist on active tabs in
  // the renderer's CSS). For inactive tabs AND for ALL vertical-sidebar
  // tabs the panel is a plain rounded rectangle whose corners come from
  // the chrome layers' `cornerRadius`, so no mask layer is needed and
  // `cornerRadius` handles the rounding for us. Sidebar tabs are simple
  // pills with no flare element at all (see `.tabs-sidebar__tab` in
  // browser-shell.css).
  if (tabSnapshot && _isActive && !_isVertical) {
    _dockedReplicaMaskLayer = [CAShapeLayer layer];
    _dockedReplicaMaskLayer.fillColor = NSColor.whiteColor.CGColor;
    _dockedReplicaMaskLayer.fillRule = kCAFillRuleNonZero;
    _cardLayer.mask = _dockedReplicaMaskLayer;
  }

  [self applyLayoutForCardFrame:NSRectToCGRect(frameRect)
                   cornerRadius:tabSnapshot ? _debugTuning.dockedCornerRadius : _debugTuning.liftedCornerRadius];
  return self;
}

- (void)applyLayoutForCardFrame:(CGRect)cardFrame cornerRadius:(CGFloat)cornerRadius {
  _cardLayer.frame = cardFrame;
  _cardLayer.cornerRadius = cornerRadius;
  _cardLayer.shadowOpacity = 0;
  _cardLayer.shadowOffset = CGSizeMake(0, _debugTuning.shadowOffsetY);
  _cardLayer.shadowRadius = _debugTuning.shadowBlurRadius;
  // While the docked replica mask is active the shadow follows the tab +
  // flare outline (set inside `updateDockedReplicaMaskAndShadowForCardBounds:`).
  // Otherwise the shadow uses the standard rounded-rect path matching the
  // card's corner radius.
  if (_cardLayer.mask == _dockedReplicaMaskLayer && _dockedReplicaMaskLayer != nil) {
    [self updateDockedReplicaMaskAndShadowForCardBounds:_cardLayer.bounds];
  } else {
    CGPathRef shadowPath = radius::tearout::CreatePreviewRoundedRect(_cardLayer.bounds, cornerRadius);
    _cardLayer.shadowPath = shadowPath;
    CGPathRelease(shadowPath);
  }
  const CGRect chromeFrame = [self chromeFrameForCardBounds:_cardLayer.bounds];
  _miniatureView.frame = chromeFrame;
  [self layoutWindowSnapshotImage];
  _tabGlassView.frame = _cardLayer.frame;
  [_tabGlassView setCornerRadius:cornerRadius];
  _tabSnapshotLayer.frame = _cardLayer.bounds;
  _tabSnapshotLayer.contentsRect = [self tabSnapshotContentsRect];
  _tabSnapshotLayer.cornerRadius = cornerRadius;
  _incomingTabSnapshotLayer.frame = _cardLayer.bounds;
  _incomingTabSnapshotLayer.contentsRect = [self tabSnapshotContentsRect];
  _incomingTabSnapshotLayer.cornerRadius = cornerRadius;
}

- (void)layoutWindowSnapshotImage {
  [_miniatureView layout];
}

- (CGFloat)chromeLiftProgressForCardBounds:(CGRect)cardBounds {
  if (!_usesFlarelessChromeLiftLayout) {
    return 1.0;
  }
  if (_isShowingDockedReplica) {
    return 0.0;
  }
  return 1.0;
}


/**
 * Build the docked-replica mask path: a rounded-top tab body with curved
 * flare wings at the bottom corners. The path is drawn in the layer's local
 * coordinate space (Y-down because `self.layer.geometryFlipped = YES`).
 *
 * Coordinates inside the flare-expanded panel:
 *   tab body x range: [flareX, W - flareX]
 *   tab body y range: [0, tabH]   where tabH = H - flareBottom
 *   flare wings:      bottom corners curving outward to (0, H) / (W, H)
 *
 * Caller owns the returned path (release with `CGPathRelease`).
 */
- (CGPathRef)createDockedReplicaMaskPathForBounds:(CGRect)bounds {
  const CGFloat W = bounds.size.width;
  const CGFloat H = bounds.size.height;
  const CGFloat fX = MAX(0.0, _debugTuning.flareOutsetX);
  const CGFloat fB = MAX(0.0, _debugTuning.flareOutsetBottom);
  const CGFloat tabH = MAX(0.0, H - fB);
  const CGFloat tabW = MAX(0.0, W - 2.0 * fX);
  // Clamp the radius so the round corners cannot eat the entire top edge or
  // the entire side of the tab body when the panel is shrunk to absurd sizes.
  const CGFloat r = MAX(0.0, MIN(_debugTuning.dockedCornerRadius, MIN(tabW * 0.5, tabH * 0.5)));

  CGMutablePathRef path = CGPathCreateMutable();
  // Start at the top of the left edge, just below the round top-left corner.
  CGPathMoveToPoint(path, NULL, fX, r);
  // Top-left round corner (quad bezier: down-then-right via the corner).
  CGPathAddQuadCurveToPoint(path, NULL, fX, 0, fX + r, 0);
  // Top edge.
  CGPathAddLineToPoint(path, NULL, W - fX - r, 0);
  // Top-right round corner.
  CGPathAddQuadCurveToPoint(path, NULL, W - fX, 0, W - fX, r);
  // Right edge of the tab body, down to where the flare wing begins.
  CGPathAddLineToPoint(path, NULL, W - fX, tabH);
  // Right flare wing: smooth curve bulging outward to the bottom-right.
  CGPathAddQuadCurveToPoint(path, NULL, W, tabH, W, H);
  // Flat bottom edge across both flare wings + the tab body bottom.
  CGPathAddLineToPoint(path, NULL, 0, H);
  // Left flare wing: mirror of the right one.
  CGPathAddQuadCurveToPoint(path, NULL, 0, tabH, fX, tabH);
  // Up the left edge of the tab body, back to the start.
  CGPathAddLineToPoint(path, NULL, fX, r);
  CGPathCloseSubpath(path);
  return path;
}

/**
 * Refresh the docked replica mask geometry to track the panel's current
 * bounds. Also updates the `_cardLayer.shadowPath` to match so the drop
 * shadow follows the tab + flare outline instead of leaking outside the
 * mask as a rounded rectangle.
 */
- (void)updateDockedReplicaMaskAndShadowForCardBounds:(CGRect)cardBounds {
  if (!_dockedReplicaMaskLayer) {
    return;
  }
  CGPathRef maskPath = [self createDockedReplicaMaskPathForBounds:cardBounds];
  [CATransaction begin];
  [CATransaction setDisableActions:YES];
  _dockedReplicaMaskLayer.frame = cardBounds;
  _dockedReplicaMaskLayer.path = maskPath;
  if (_cardLayer.mask == _dockedReplicaMaskLayer) {
    _cardLayer.shadowPath = maskPath;
  }
  [CATransaction commit];
  CGPathRelease(maskPath);
}

- (CGRect)chromeFrameForCardBounds:(CGRect)cardBounds {
  // Keep the native chrome filling the full card bounds during the lift.
  // The tab snapshot itself is what sheds the flare width; shrinking the
  // chrome layer too leaves transparent side gutters that still read as flare.
  return cardBounds;
}

- (CGRect)tabSnapshotContentsRect {
  if (!_usesFlarelessChromeLiftLayout || _isShowingDockedReplica) {
    return CGRectMake(0, 0, 1, 1);
  }
  // Inactive horizontal tabs and ALL vertical sidebar tabs were not
  // flare-cropped at session begin, so there is no flare to shed
  // during the lift. The tab snapshot stretches with the panel as-is.
  if (!_isActive || _isVertical) {
    return CGRectMake(0, 0, 1, 1);
  }
  const CGRect dockedBodyContentsRect = DockedTabBodyContentsRectForVisualSize(_dockedVisualSize, _debugTuning);
  const CGFloat rawProgress = [self chromeLiftProgressForCardBounds:_cardLayer.bounds];
  // Hold the full docked silhouette for the first visible beat, then crop the
  // flare pixels away inside the same lifting artifact rather than collapsing
  // the entire panel down to the tab body first.
  const CGFloat cropDuration = MAX(0.0001, _debugTuning.cropEndProgress - _debugTuning.cropStartProgress);
  const CGFloat cropProgress = ClampUnit((rawProgress - _debugTuning.cropStartProgress) / cropDuration);
  return InterpolateRect(CGRectMake(0, 0, 1, 1), dockedBodyContentsRect, cropProgress);
}

- (void)commitIncomingTabSnapshotIfNeeded {
  // Invalidate the old CATransaction completion even if its animation already
  // disappeared. Otherwise a delayed reorder swap can resurrect the row after
  // the lift has faded it out (or after another snapshot replaced it).
  _tabSnapshotSwapGeneration += 1;
  if (_incomingTabSnapshotLayer.contents == nil) {
    return;
  }
  [_tabSnapshotLayer removeAnimationForKey:@"agent.tabSnapshotSwapOut"];
  [_incomingTabSnapshotLayer removeAnimationForKey:@"agent.tabSnapshotSwapIn"];
  _tabSnapshotLayer.contents = _incomingTabSnapshotLayer.contents;
  _tabSnapshotLayer.opacity = _incomingTabSnapshotLayer.opacity > 0.0f ? _incomingTabSnapshotLayer.opacity : 1.0f;
  _incomingTabSnapshotLayer.contents = nil;
  _incomingTabSnapshotLayer.opacity = 0.0f;
}

- (void)applyUpdatedTabSnapshot:(NSImage*)updatedTabSnapshot animated:(BOOL)animated {
  if (!updatedTabSnapshot) {
    return;
  }

  if (!_isShowingDockedReplica || _tabSnapshotLayer.contents == nil || !animated) {
    [self commitIncomingTabSnapshotIfNeeded];
    [_tabSnapshotLayer removeAnimationForKey:@"agent.tabSnapshotSwapOut"];
    _tabSnapshotLayer.contents = updatedTabSnapshot;
    if (_isShowingDockedReplica) {
      _tabSnapshotLayer.opacity = 1.0f;
    }
    return;
  }

  [self commitIncomingTabSnapshotIfNeeded];
  _tabSnapshotSwapGeneration += 1;
  const NSInteger swapGeneration = _tabSnapshotSwapGeneration;
  _incomingTabSnapshotLayer.contents = updatedTabSnapshot;
  _incomingTabSnapshotLayer.frame = _cardLayer.bounds;
  _incomingTabSnapshotLayer.contentsRect = [self tabSnapshotContentsRect];
  _incomingTabSnapshotLayer.cornerRadius = _tabSnapshotLayer.cornerRadius;
  [_tabSnapshotLayer removeAnimationForKey:@"agent.tabSnapshotSwapOut"];
  [_incomingTabSnapshotLayer removeAnimationForKey:@"agent.tabSnapshotSwapIn"];

  [CATransaction begin];
  [CATransaction setAnimationDuration:kTabSnapshotSwapDuration];
  [CATransaction setAnimationTimingFunction:[CAMediaTimingFunction functionWithControlPoints:0.22 :1.0 :0.36 :1.0]];
  [CATransaction setCompletionBlock:^{
    if (swapGeneration != _tabSnapshotSwapGeneration) {
      return;
    }
    [CATransaction begin];
    [CATransaction setDisableActions:YES];
    _tabSnapshotLayer.contents = updatedTabSnapshot;
    _tabSnapshotLayer.opacity = 1.0f;
    _incomingTabSnapshotLayer.contents = nil;
    _incomingTabSnapshotLayer.opacity = 0.0f;
    [CATransaction commit];
  }];
  _tabSnapshotLayer.opacity = 0.0f;
  _incomingTabSnapshotLayer.opacity = 1.0f;
  [CATransaction commit];
}

- (void)enterLiftPhase {
  if (!_usesFlarelessChromeLiftLayout || !_isShowingDockedReplica) {
    return;
  }
  [self commitIncomingTabSnapshotIfNeeded];
  _isShowingDockedReplica = NO;
  [CATransaction begin];
  [CATransaction setDisableActions:YES];
  // Drop the tab + flare mask so the panel grows into the standard rounded
  // chrome card. The card's `cornerRadius` resumes responsibility for the
  // visible rounding and `applyLayoutForCardFrame:` falls back to the
  // rounded-rect shadow path.
  _cardLayer.mask = nil;
  _tabSnapshotLayer.contentsRect = [self tabSnapshotContentsRect];
  [self applyLayoutForCardFrame:self.bounds cornerRadius:_cardLayer.cornerRadius];
  [CATransaction commit];
}

- (void)animateLiftFromRect:(NSRect)sourceRect {
  [self animateMorphFromRect:sourceRect lifted:YES windowOpacity:0 tabOpacity:1];
}

- (NSRect)visibleCardFrame {
  CALayer* presentation = _windowSnapshotLayer.presentationLayer;
  if (presentation) return presentation.frame;
  // A reversal can arrive before the first compositor frame. Preserve the
  // pending animation's starting geometry, not its already-committed target.
  CABasicAnimation* animation = (id)[_windowSnapshotLayer animationForKey:@"radius.preview.transform"];
  if (animation.fromValue) {
    CATransform3D transform = [animation.fromValue CATransform3DValue];
    const CGSize size = self.bounds.size;
    return NSMakeRect(size.width/2 + transform.m41 - size.width*transform.m11/2,
        size.height/2 + transform.m42 - size.height*transform.m22/2,
        size.width*transform.m11, size.height*transform.m22);
  }
  return self.bounds;
}

- (CGFloat)visibleOpacityForLayer:(CALayer*)layer {
  if (layer.presentationLayer) return layer.presentationLayer.opacity;
  CABasicAnimation* animation = (id)[layer animationForKey:@"radius.preview.opacity"];
  return animation.fromValue ? [animation.fromValue doubleValue] : layer.opacity;
}

- (NSArray<CALayer*>*)morphLayers {
  return _tabGlassView ? @[_windowSnapshotLayer, _tabSnapshotLayer, _tabGlassView.layer]
                       : @[_windowSnapshotLayer, _tabSnapshotLayer];
}

- (CGFloat)visibleWindowOpacity { return [self visibleOpacityForLayer:_windowSnapshotLayer]; }
- (CGFloat)visibleTabOpacity { return [self visibleOpacityForLayer:_tabSnapshotLayer]; }
- (BOOL)isMorphSettled {
  return [_windowSnapshotLayer animationForKey:@"radius.preview.transform"] == nil &&
      [_tabSnapshotLayer animationForKey:@"radius.preview.opacity"] == nil;
}

- (void)animateMorphFromRect:(NSRect)sourceRect lifted:(BOOL)lifted
               windowOpacity:(CGFloat)windowOpacity tabOpacity:(CGFloat)tabOpacity {
  if (lifted) [self enterLiftPhase]; else [self showDockedReplicaPhase];
  const BOOL animate = !NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion &&
      (!NSEqualRects(sourceRect, self.bounds) ||
       fabs(windowOpacity - (lifted ? 1 : 0)) > 0.001 ||
       fabs(tabOpacity - (lifted ? 0 : 1)) > 0.001);
  CATransform3D start = PreviewTransformFromRect(sourceRect, self.bounds.size);
  for (CALayer* layer in [self morphLayers]) {
    AnimatePreviewValue(layer, @"transform", [NSValue valueWithCATransform3D:start],
                        [NSValue valueWithCATransform3D:CATransform3DIdentity], animate);
  }
  AnimatePreviewValue(_windowSnapshotLayer, @"opacity", @(windowOpacity), @(lifted ? 1 : 0), animate);
  AnimatePreviewValue(_tabSnapshotLayer, @"opacity", @(tabOpacity), @(lifted ? 0 : 1), animate);
  if (_tabGlassView) AnimatePreviewValue(_tabGlassView.layer, @"opacity", @(tabOpacity), @(lifted ? 0 : 1), animate);
  const CGFloat radius = lifted ? kPreviewOuterRadius : _debugTuning.dockedCornerRadius;
  [CATransaction begin];
  [CATransaction setDisableActions:YES];
  _cardLayer.cornerRadius = radius;
  [_tabGlassView setCornerRadius:radius];
  _tabSnapshotLayer.cornerRadius = radius;
  _incomingTabSnapshotLayer.cornerRadius = radius;
  [CATransaction commit];
}

- (void)setContentPanePreview:(BOOL)contentPane {
  [_miniatureView setContentPane:contentPane animated:!_isShowingDockedReplica];
}

- (void)showDockedReplicaPhase {
  if (!_usesFlarelessChromeLiftLayout || _isShowingDockedReplica) {
    return;
  }
  _isShowingDockedReplica = YES;
  [_miniatureView setContentPane:NO animated:NO];
  // Hand opacity control back to the time-based snapback animation that the
  // caller is about to schedule via `setWindowSnapshotOpacity:...`.
  [CATransaction begin];
  [CATransaction setDisableActions:YES];
  [self commitIncomingTabSnapshotIfNeeded];
  for (CALayer* layer in [self morphLayers]) {
    [layer removeAnimationForKey:@"radius.preview.transform"];
    [layer removeAnimationForKey:@"radius.preview.opacity"];
    layer.transform = CATransform3DIdentity;
  }
  // Re-apply the tab + flare mask so the docked replica visually matches the
  // strip's tab silhouette again. Re-entering this phase happens both at
  // session start (cancel snapback) and when the user drags the lifted
  // preview back into the strip Y band (returnToDockedReplica). For
  // inactive-tab sessions there is no mask to re-apply — `cornerRadius`
  // alone keeps the panel rounded.
  if (_isActive && _dockedReplicaMaskLayer && _cardLayer.mask != _dockedReplicaMaskLayer) {
    _cardLayer.mask = _dockedReplicaMaskLayer;
  }
  _tabSnapshotLayer.contentsRect = [self tabSnapshotContentsRect];
  [self applyLayoutForCardFrame:self.bounds cornerRadius:_cardLayer.cornerRadius];
  [CATransaction commit];
}

/**
 * The preview panel is now resized directly from pointer updates rather than
 * an NSWindow frame tween. AppKit still updates the contentView bounds
 * independently from the CALayer subtree, so we override `-layout` to keep the
 * card + snapshot layers in lockstep with the latest panel bounds. We disable
 * implicit CALayer animations so the layer tree tracks the pointer-owned frame
 * exactly instead of queuing its own tween on top.
 */
- (void)layout {
  [super layout];
  [CATransaction begin];
  [CATransaction setDisableActions:YES];
  const CGRect bounds = self.bounds;
  const CGFloat cornerRadius = _cardLayer.cornerRadius;
  _cardLayer.frame = bounds;
  CGPathRef shadowPath = radius::tearout::CreatePreviewRoundedRect(_cardLayer.bounds, cornerRadius);
  _cardLayer.shadowPath = shadowPath;
  CGPathRelease(shadowPath);
  const CGRect chromeFrame = [self chromeFrameForCardBounds:_cardLayer.bounds];
  _miniatureView.frame = chromeFrame;
  [self layoutWindowSnapshotImage];
  _tabGlassView.frame = _cardLayer.frame;
  [_tabGlassView setCornerRadius:cornerRadius];
  _tabSnapshotLayer.frame = _cardLayer.bounds;
  _tabSnapshotLayer.contentsRect = [self tabSnapshotContentsRect];
  _incomingTabSnapshotLayer.frame = _cardLayer.bounds;
  _incomingTabSnapshotLayer.contentsRect = [self tabSnapshotContentsRect];
  // While the docked replica mask is active, refresh its path so the tab +
  // flare silhouette tracks the live panel bounds (the panel resizes per
  // pointermove during reordering).
  if (_cardLayer.mask == _dockedReplicaMaskLayer && _dockedReplicaMaskLayer != nil) {
    [self updateDockedReplicaMaskAndShadowForCardBounds:_cardLayer.bounds];
  }
  [CATransaction commit];
  if (!_hasTriggeredFirstVisibleStableLayout && self.window.isVisible) {
    _hasTriggeredFirstVisibleStableLayout = YES;
    self.firstVisibleStableLayoutObserved = YES;
    dispatch_block_t callback = self.onFirstVisibleStableLayout;
    if (callback) {
      dispatch_async(dispatch_get_main_queue(), callback);
    }
  }
}

- (void)updateWithPayload:(NSDictionary*)payload animated:(BOOL)animated {
  NSDictionary* boundsDictionary = payload[kBoundsKey];
  if (![boundsDictionary isKindOfClass:[NSDictionary class]]) {
    return;
  }

  _debugTuning = ResolveDebugTuning(payload);
  if (BoolOrDefault(payload, @"nativeTabGlass", NO)) {
    _debugTuning.dockedCornerRadius = NumberOrDefault(payload, @"nativeTabGlassCornerRadius", _debugTuning.dockedCornerRadius);
  }
  [_miniatureView setDark:PayloadUsesDarkAppearance(payload)];
  _tabGlassView.appearance = NativeAppearanceForPayload(payload);
  NSImage* updatedTabSnapshot = DecodeImageFromDataUrl(payload[kTabSnapshotKey]);
  [self applyUpdatedTabSnapshot:updatedTabSnapshot animated:animated];

  const CGRect fullCardFrame = CGRectMake(
      0,
      0,
      [boundsDictionary[@"width"] doubleValue],
      [boundsDictionary[@"height"] doubleValue]);

  [self setFrameSize:fullCardFrame.size];

  [CATransaction begin];
  [CATransaction setDisableActions:YES];
  [self applyLayoutForCardFrame:fullCardFrame cornerRadius:_cardLayer.cornerRadius];
  [CATransaction commit];
}

- (void)updateContentSnapshot:(NSImage*)image {
  if (!image) return;
  [CATransaction begin];
  [CATransaction setDisableActions:YES];
  [_miniatureView setSnapshot:image];
  [_miniatureView layout];
  [CATransaction commit];
}

- (void)setWindowSnapshotOpacity:(CGFloat)windowOpacity
                tabSnapshotOpacity:(CGFloat)tabOpacity
                       cornerRadius:(CGFloat)cornerRadius
                          duration:(CFTimeInterval)duration {
  const BOOL animated = duration > 0 &&
      !NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion;
  // Persist final model values before attaching spring animations. Layout and
  // pointer-follow update only geometry; neither can finish/restart the fade.
  CALayer* windowPresentation = _windowSnapshotLayer.presentationLayer;
  CALayer* tabPresentation = _tabSnapshotLayer.presentationLayer;
  if (_tabGlassView) {
    AnimatePreviewValue(_tabGlassView.layer, @"opacity",
        @([self visibleOpacityForLayer:_tabGlassView.layer]), @(tabOpacity), animated);
    [_tabGlassView setCornerRadius:cornerRadius];
  }
  AnimatePreviewValue(_windowSnapshotLayer, @"opacity",
      @(windowPresentation ? windowPresentation.opacity : _windowSnapshotLayer.opacity),
      @(windowOpacity), animated);
  AnimatePreviewValue(_tabSnapshotLayer, @"opacity",
      @(tabPresentation ? tabPresentation.opacity : _tabSnapshotLayer.opacity),
      @(tabOpacity), animated);
  [CATransaction begin];
  [CATransaction setDisableActions:YES];
  _cardLayer.cornerRadius = cornerRadius;
  _tabSnapshotLayer.cornerRadius = cornerRadius;
  _incomingTabSnapshotLayer.cornerRadius = cornerRadius;
  [CATransaction commit];
}

@end

// The logical drag bounds stay 210 points wide. Only the native panel reserves
// transparent shadow space; pointer offsets, hit testing and adoption never see
// this padding. Keeping a separate host also prevents clipped square corners.
static NSRect PanelFrameForPreviewCard(NSRect card) {
  return NSInsetRect(card, -kPreviewShadowPadding, -kPreviewShadowPadding);
}

@interface BSTearOutShadowHost : NSView
@property(nonatomic, assign) NSEdgeInsets liftOverflow;
- (void)reserveLiftFromRect:(NSRect)source toRect:(NSRect)target;
- (NSRect)panelFrameForCard:(NSRect)card;
@end
@implementation BSTearOutShadowHost
- (BOOL)isFlipped { return YES; }
- (void)reserveLiftFromRect:(NSRect)source toRect:(NSRect)target {
  const NSRect envelope = NSUnionRect(source, target);
  self.liftOverflow = NSEdgeInsetsMake(NSMaxY(envelope) - NSMaxY(target),
      NSMinX(target) - NSMinX(envelope), NSMinY(target) - NSMinY(envelope),
      NSMaxX(envelope) - NSMaxX(target));
}
- (NSRect)panelFrameForCard:(NSRect)card {
  const NSEdgeInsets inset = self.liftOverflow;
  return PanelFrameForPreviewCard(NSMakeRect(card.origin.x - inset.left,
      card.origin.y - inset.bottom, card.size.width + inset.left + inset.right,
      card.size.height + inset.top + inset.bottom));
}
- (void)layout {
  [super layout];
  const NSEdgeInsets inset = self.liftOverflow;
  const NSRect card = NSInsetRect(self.bounds, kPreviewShadowPadding, kPreviewShadowPadding);
  for (NSView* view in self.subviews) {
    view.frame = NSMakeRect(card.origin.x + inset.left, card.origin.y + inset.top,
        MAX(1, card.size.width - inset.left - inset.right),
        MAX(1, card.size.height - inset.top - inset.bottom));
  }
}
@end

@interface BSTabTearOutPreviewSession : NSObject
@property(nonatomic, assign) BSTabTearOutDebugTuning debugTuning;
// Whether the source tab was active at session begin. Drives whether the
// cancel snapback target / docked replica frames are flare-expanded.
@property(nonatomic, assign) BOOL isActive;
// YES when the source strip is the vertical sidebar layout. Suppresses
// flare-expansion for cancel snapback / docked replica geometry the same
// way `isActive == NO` does for inactive horizontal tabs.
@property(nonatomic, assign) BOOL isVertical;
@property(nonatomic, strong) NSDictionary* lastPayload;
@property(nonatomic, strong) NSPanel* panel;
@property(nonatomic, strong) BSTabTearOutPreviewView* previewView;
@property(nonatomic, weak) NSWindow* sourceWindow;
@property(nonatomic, assign) BOOL hasLastDockedFrame;
@property(nonatomic, assign) NSRect lastDockedFrame;
// Renderer set this via `beginLift` to request the lift transition. The lift
// is fired as soon as both `liftRequested` and the view's
// `firstVisibleStableLayoutObserved` are true; this lets the renderer call
// `beginLift` either before or after the native panel has settled visually
// without race bookkeeping.
@property(nonatomic, assign) BOOL liftRequested;
@property(nonatomic, assign) BOOL liftAnimationStarted;
@property(nonatomic, assign) BOOL liftAnimationCompleted;
@property(nonatomic, assign) NSSize targetPreviewSize;
@property(nonatomic, assign) NSUInteger liftGeometryGeneration;
@property(nonatomic, assign) BOOL ending;
@end

@implementation BSTabTearOutPreviewSession
@end

NSMutableDictionary<NSString*, BSTabTearOutPreviewSession*>* PreviewSessions();

// Both directions use the current compositor geometry, including an unfinished
// reverse animation. The NSPanel is just a transparent envelope; its frame must
// never be used as the visible card's starting shape.
NSTimeInterval MorphPreviewForSession(BSTabTearOutPreviewSession* session,
                                      NSRect target, BOOL lifted, BOOL immediate = NO) {
  BSTabTearOutPreviewView* previewView = session.previewView;
  const NSRect source = [session.panel convertRectToScreen:
      [previewView convertRect:[previewView visibleCardFrame] toView:nil]];
  const CGFloat windowOpacity = [previewView visibleWindowOpacity];
  const CGFloat tabOpacity = [previewView visibleTabOpacity];
  BSTearOutShadowHost* host = (BSTearOutShadowHost*)session.panel.contentView;
  // Preserve the entire moving silhouette on either side of the sidebar edge.
  [host reserveLiftFromRect:source toRect:target];
  [session.panel setFrame:[host panelFrameForCard:target] display:NO];
  [host layout];
  [previewView layout];
  const NSRect sourceInPreview = NSMakeRect(NSMinX(source)-NSMinX(target),
      NSMaxY(target)-NSMaxY(source), NSWidth(source), NSHeight(source));
  [previewView animateMorphFromRect:immediate ? previewView.bounds : sourceInPreview lifted:lifted
                     windowOpacity:immediate ? (lifted ? 1 : 0) : windowOpacity
                        tabOpacity:immediate ? (lifted ? 0 : 1) : tabOpacity];
  session.lastDockedFrame = target;
  session.hasLastDockedFrame = YES;
  const NSUInteger generation = ++session.liftGeometryGeneration;
  const NSTimeInterval duration = immediate || NSWorkspace.sharedWorkspace.accessibilityDisplayShouldReduceMotion
      ? 0 : PreviewSpring(@"transform").settlingDuration;
  __weak BSTabTearOutPreviewSession* weakSession = session;
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(duration * NSEC_PER_SEC)),
      dispatch_get_main_queue(), ^{
    BSTabTearOutPreviewSession* current = weakSession;
    if (!current || current.ending || current.liftGeometryGeneration != generation) return;
    BSTearOutShadowHost* currentHost = (BSTearOutShadowHost*)current.panel.contentView;
    currentHost.liftOverflow = NSEdgeInsetsMake(0, 0, 0, 0);
    [current.panel setFrame:[currentHost panelFrameForCard:current.lastDockedFrame] display:NO];
    [currentHost layout];
  });
  return duration;
}

void FireLiftForSession(BSTabTearOutPreviewSession* session) {
  if (!session || session.ending || session.liftAnimationStarted || session.panel == nil || session.previewView == nil) return;
  session.liftAnimationStarted = YES;
  NSDictionary* pointer = DictionaryValue(session.lastPayload, kPointerKey);
  const NSSize size = session.targetPreviewSize;
  const NSRect target = ScreenRectToCocoaRect(@{
    @"x": @([pointer[@"x"] doubleValue] - size.width/2),
    @"y": @([pointer[@"y"] doubleValue] - size.height/2),
    @"width": @(size.width), @"height": @(size.height),
  });
  // Pane drags arrive with an already-expanded miniature. Native ownership
  // changes here, not the visual shape: never replay a tab-to-window morph.
  // This also applies after a hidden return and immediate re-exit.
  MorphPreviewForSession(session, target, YES,
      BoolOrDefault(session.lastPayload, @"sourceAlreadyLifted", NO));
  session.panel.alphaValue = 1;
  session.liftAnimationCompleted = YES;
}

/**
 * Reverse of `FireLiftForSession`. Returns the floating preview panel to its
 * docked replica state at `targetBoundsDict` — used when the user drags the
 * lifted preview back into the source tab strip and the gesture should
 * re-dock the tab. Resets the lift bookkeeping so a subsequent
 * `BeginLiftForSessionId` can fire another lift.
 *
 * Retains the preview and reverses its shape/crossfade from the currently
 * visible frame. Pointer updates can continue while it settles into the row.
 */
bool ReturnToDockedReplicaForSessionId(NSString* sessionId, NSDictionary* targetBoundsDict) {
  BSTabTearOutPreviewSession* session = PreviewSessions()[sessionId];
  if (!session || session.ending || session.previewView == nil || session.panel == nil) {
    return false;
  }
  if (![targetBoundsDict isKindOfClass:[NSDictionary class]]) {
    return false;
  }

  // Hand control back to the time-based snapback animation and let the user
  // re-lift this same session by re-leaving the strip Y band later.
  session.liftRequested = NO;
  session.liftAnimationStarted = NO;
  session.liftAnimationCompleted = NO;

  const CGFloat targetPanelAlpha = MAX(0.0, MIN(1.0, NumberOrDefault(targetBoundsDict, kAlphaOverrideKey, 1.0)));
  NSMutableDictionary* dockedPayload = [session.lastPayload isKindOfClass:[NSDictionary class]]
      ? [session.lastPayload mutableCopy]
      : [[NSMutableDictionary alloc] init];
  dockedPayload[kAlphaOverrideKey] = @(targetPanelAlpha);
  if (session.isVertical) dockedPayload[kTabRectKey] = targetBoundsDict;
  session.lastPayload = [dockedPayload copy];
  NSAppearance* dockedAppearance = NativeAppearanceForPayload(session.lastPayload);
  if (dockedAppearance) {
    session.panel.appearance = dockedAppearance;
  }

  const NSRect targetFrame = ScreenRectToCocoaRect(targetBoundsDict);

  // A native sidebar owner is already at its live slot. Reset hidden geometry
  // synchronously too, so an immediate re-lift cannot sample an old return spring.
  MorphPreviewForSession(session, targetFrame, NO, targetPanelAlpha == 0);

  // Restore or hide the panel-level alpha depending on who owns the in-strip
  // visual. React-owned drags pass alphaOverride=0 and keep only the React
  // ghost visible while the native session remains ready for another lift.
  session.panel.alphaValue = targetPanelAlpha;

  return true;
}

/**
 * Renderer-driven lift trigger. Idempotent and safe to call before the native
 * panel's first stable layout — the request is buffered and fired when the
 * view notifies us that layout has settled.
 */
bool BeginLiftForSessionId(NSString* sessionId) {
  BSTabTearOutPreviewSession* session = PreviewSessions()[sessionId];
  if (!session || session.ending) {
    return false;
  }
  // No-op for non-animated lifts (already in lifted state) and for sessions
  // that have already started lifting; safe to call repeatedly.
  if (session.liftAnimationStarted || session.liftAnimationCompleted) {
    return true;
  }
  // A renderer-owned in-strip drag can keep the native panel hidden with
  // alphaOverride=0 while retaining the native preview session. The
  // lift trigger is the point where native becomes the visible owner again,
  // so restore alpha before FireLiftForSession can start its morph.
  NSMutableDictionary* visiblePayload = [session.lastPayload isKindOfClass:[NSDictionary class]]
      ? [session.lastPayload mutableCopy]
      : [[NSMutableDictionary alloc] init];
  visiblePayload[kAlphaOverrideKey] = @(1.0);
  session.lastPayload = [visiblePayload copy];
  if (session.panel.alphaValue < 1.0) {
    session.panel.alphaValue = 1.0;
  }
  session.liftRequested = YES;
  if (session.previewView.firstVisibleStableLayoutObserved) {
    FireLiftForSession(session);
  }
  // Otherwise the layout-stable callback (set in StartPreviewForSessionId)
  // will fire the lift as soon as the view is ready.
  return true;
}

NSMutableDictionary<NSString*, BSTabTearOutPreviewSession*>* PreviewSessions() {
  static NSMutableDictionary<NSString*, BSTabTearOutPreviewSession*>* sessions;
  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{
    sessions = [[NSMutableDictionary alloc] init];
  });
  return sessions;
}

/**
 * Resolves an NSView* sent from Electron's `BrowserWindow.getNativeWindowHandle()`
 * Buffer without confusing ARC. We unpack into a `void*` first and then bridge
 * cast — this keeps ARC from inserting a `retain` on a possibly mid-dealloc
 * BridgedContentView during dev hot reload or rapid teardown.
 */
NSView* SourceViewFromHandleBuffer(napi_env env, napi_value value) {
  void* data = nullptr;
  size_t length = 0;
  if (napi_get_buffer_info(env, value, &data, &length) != napi_ok || length < sizeof(void*)) {
    return nil;
  }

  void* viewPtr = nullptr;
  memcpy(&viewPtr, data, sizeof(viewPtr));
  if (viewPtr == nullptr) {
    return nil;
  }
  return (__bridge NSView*)viewPtr;
}

napi_value CreateBoolean(napi_env env, bool value) {
  napi_value result;
  napi_get_boolean(env, value, &result);
  return result;
}

NSImage* DecodeImageFromDataUrl(NSString* dataUrl) {
  if (![dataUrl isKindOfClass:[NSString class]] || dataUrl.length == 0) {
    return nil;
  }

  NSRange commaRange = [dataUrl rangeOfString:@","];
  if (commaRange.location == NSNotFound) {
    return nil;
  }

  NSString* header = [dataUrl substringToIndex:commaRange.location];
  NSString* encoded = [dataUrl substringFromIndex:commaRange.location + 1];
  const BOOL isBase64 = [header containsString:@";base64"];
  NSData* data = nil;
  if (isBase64) {
    data = [[NSData alloc] initWithBase64EncodedString:encoded
                                               options:NSDataBase64DecodingIgnoreUnknownCharacters];
  } else {
    NSString* decoded = [encoded stringByRemovingPercentEncoding];
    if (!decoded) {
      return nil;
    }
    data = [decoded dataUsingEncoding:NSUTF8StringEncoding];
  }

  if (!data) {
    return nil;
  }

  return [[NSImage alloc] initWithData:data];
}

NSImage* CaptureWindowSnapshot(NSWindow* sourceWindow) {
  if (!sourceWindow) {
    return nil;
  }

  const NSRect frame = sourceWindow.frame;
  typedef CGImageRef (*CGWindowListCreateImageFn)(CGRect, CGWindowListOption, CGWindowID, CGWindowImageOption);
  static CGWindowListCreateImageFn createWindowImage = nullptr;
  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{
    createWindowImage = reinterpret_cast<CGWindowListCreateImageFn>(
        dlsym(RTLD_DEFAULT, "CGWindowListCreateImage"));
  });
  if (!createWindowImage) {
    return nil;
  }

  CGImageRef imageRef = createWindowImage(
      CGRectMake(frame.origin.x, frame.origin.y, frame.size.width, frame.size.height),
      kCGWindowListOptionIncludingWindow,
      (CGWindowID)sourceWindow.windowNumber,
      kCGWindowImageBoundsIgnoreFraming | kCGWindowImageNominalResolution);
  if (!imageRef) {
    return nil;
  }

  NSImage* snapshot = [[NSImage alloc] initWithCGImage:imageRef size:frame.size];
  CGImageRelease(imageRef);
  return snapshot;
}

NSImage* CropTabSnapshotFromWindowSnapshot(
    NSImage* windowSnapshot,
    NSWindow* sourceWindow,
    NSDictionary* tabRectDictionary,
    BSTabTearOutDebugTuning tuning,
    BOOL isActive) {
  if (!windowSnapshot || !sourceWindow || ![tabRectDictionary isKindOfClass:[NSDictionary class]]) {
    return nil;
  }

  CGImageRef windowImageRef = [windowSnapshot CGImageForProposedRect:nullptr context:nil hints:nil];
  if (!windowImageRef) {
    return nil;
  }

  const NSRect sourceFrame = sourceWindow.frame;
  if (sourceFrame.size.width <= 0 || sourceFrame.size.height <= 0) {
    return nil;
  }

  const NSRect tabFrame = ScreenRectToCocoaRect(tabRectDictionary);
  // Active tabs include the curved flare wings around the tab body — crop
  // an expanded rectangle so the wings are present in the snapshot. Inactive
  // tabs have no wings; cropping the tab rect verbatim avoids capturing
  // empty strip background to either side of the tab body.
  const NSRect visualTabFrame = isActive ? ExpandTabFrameForDockedFlare(tabFrame, tuning) : tabFrame;
  const CGFloat localX = visualTabFrame.origin.x - sourceFrame.origin.x;
  const CGFloat localY = visualTabFrame.origin.y - sourceFrame.origin.y;
  const CGFloat scaleX = (CGFloat)CGImageGetWidth(windowImageRef) / sourceFrame.size.width;
  const CGFloat scaleY = (CGFloat)CGImageGetHeight(windowImageRef) / sourceFrame.size.height;
  const CGFloat pixelWidth = visualTabFrame.size.width * scaleX;
  const CGFloat pixelHeight = visualTabFrame.size.height * scaleY;
  const CGFloat pixelX = localX * scaleX;
  const CGFloat pixelY = ((sourceFrame.size.height - localY - visualTabFrame.size.height) * scaleY);
  const CGRect cropRect = CGRectIntersection(
      CGRectMake(pixelX, pixelY, pixelWidth, pixelHeight),
      CGRectMake(0, 0, CGImageGetWidth(windowImageRef), CGImageGetHeight(windowImageRef)));
  if (CGRectIsEmpty(cropRect) || CGRectGetWidth(cropRect) < 1 || CGRectGetHeight(cropRect) < 1) {
    return nil;
  }

  CGImageRef croppedImageRef = CGImageCreateWithImageInRect(windowImageRef, cropRect);
  if (!croppedImageRef) {
    return nil;
  }

  NSImage* croppedImage = [[NSImage alloc] initWithCGImage:croppedImageRef size:visualTabFrame.size];
  CGImageRelease(croppedImageRef);
  return croppedImage;
}

NSString* GetStringArgument(napi_env env, napi_value value) {
  size_t length = 0;
  if (napi_get_value_string_utf8(env, value, nullptr, 0, &length) != napi_ok) {
    return nil;
  }

  std::string buffer(length + 1, '\0');
  if (napi_get_value_string_utf8(env, value, buffer.data(), buffer.size(), &length) != napi_ok) {
    return nil;
  }

  return [[NSString alloc] initWithUTF8String:buffer.c_str()];
}

bool EndPreviewForSessionId(NSString* sessionId) {
  BSTabTearOutPreviewSession* session = PreviewSessions()[sessionId];
  if (!session) {
    return false;
  }

  // The preview panel is no longer attached as a child of the source window
  // (see StartPreviewForSessionId), so we only need to order it out and drop
  // our strong references. Avoiding `addChildWindow:` / `removeChildWindow:`
  // sidesteps the AppKit BridgedContentView over-release crash that hit during
  // dev hot reload.
  session.ending = YES;
  session.liftRequested = NO;
  session.previewView.onFirstVisibleStableLayout = nil;
  [session.panel orderOut:nil];
  [session.panel close];
  [PreviewSessions() removeObjectForKey:sessionId];
  return true;
}

bool CancelPreviewForSessionId(NSString* sessionId) {
  BSTabTearOutPreviewSession* session = PreviewSessions()[sessionId];
  if (!session) {
    return false;
  }
  if (session.ending) return true;
  session.ending = YES;
  session.liftRequested = NO;
  session.previewView.onFirstVisibleStableLayout = nil;

  NSDictionary* tabRectDictionary = session.lastPayload[kTabRectKey];
  if (![tabRectDictionary isKindOfClass:[NSDictionary class]]) {
    return EndPreviewForSessionId(sessionId);
  }

  // Snapback target matches the panel's begin-time size: flare-expanded
  // for active horizontal tabs, plain tab rect for inactive horizontal
  // tabs and ALL vertical sidebar tabs. Otherwise the panel would snap
  // to the wrong size and the cancel would visually "morph" shape
  // mid-animation.
  const NSRect snapbackTabFrame = ScreenRectToCocoaRect(tabRectDictionary);
  const NSRect targetFrame = (session.isActive && !session.isVertical)
      ? ExpandTabFrameForDockedFlare(snapbackTabFrame, session.debugTuning)
      : snapbackTabFrame;
  const NSTimeInterval duration = MorphPreviewForSession(session, targetFrame, NO);
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(duration * NSEC_PER_SEC)),
      dispatch_get_main_queue(), ^{
    if (PreviewSessions()[sessionId] == session) EndPreviewForSessionId(sessionId);
  });
  return true;
}

bool StartPreviewForSessionId(NSString* sessionId, NSView* sourceView, NSDictionary* payload) {
  if (!sessionId || !sourceView || !payload) {
    return false;
  }

  NSWindow* sourceWindow = sourceView.window;
  NSDictionary* boundsDictionary = payload[kBoundsKey];
  if (!sourceWindow || ![boundsDictionary isKindOfClass:[NSDictionary class]]) {
    return false;
  }

  EndPreviewForSessionId(sessionId);

  const BSTabTearOutDebugTuning debugTuning = ResolveDebugTuning(payload);
  const NSRect targetFrame = ScreenRectToCocoaRect(boundsDictionary);
  NSDictionary* tabRectDictionary = payload[kTabRectKey];
  // Active tabs in the renderer carry visible flare wings; inactive tabs do
  // not (CSS `.tab-flare { opacity: 0 }` for non-active). Skip flare
  // expansion in the panel size + snapshot crop for inactive tabs so the
  // dragged panel does not show empty strip background where wings would
  // otherwise be. Default to YES for backward compatibility with payloads
  // that omit the flag.
  NSDictionary* tabPayload = [payload[kTabKey] isKindOfClass:[NSDictionary class]] ? payload[kTabKey] : nil;
  const BOOL isActiveTab = BoolOrDefault(tabPayload, kTabActiveKey, YES);
  // Vertical sidebar tabs have no flare in the renderer (see
  // `.tabs-sidebar__tab` in browser-shell.css — a simple pill shape
  // with all four corners rounded). Treat them like inactive
  // horizontal tabs for flare-related geometry decisions: no panel
  // expansion, no flare crop on the snapshot. The cardLayer's
  // `cornerRadius` then takes over rounding the panel cleanly.
  id orientationValue = payload[kOrientationKey];
  const BOOL isVertical = [orientationValue isKindOfClass:[NSString class]] &&
                          [(NSString*)orientationValue isEqualToString:kOrientationVerticalValue];
  const BOOL useFlareGeometry = isActiveTab && !isVertical;
  const bool shouldAnimateLift = [tabRectDictionary isKindOfClass:[NSDictionary class]];
  const NSRect logicalTabFrame = shouldAnimateLift ? ScreenRectToCocoaRect(tabRectDictionary) : NSZeroRect;
  NSDictionary* initialPanelBoundsDictionary = payload[kInitialPanelBoundsKey];
  const NSRect initialFrame = shouldAnimateLift
      ? ([initialPanelBoundsDictionary isKindOfClass:[NSDictionary class]]
            ? ScreenRectToCocoaRect(initialPanelBoundsDictionary)
            : (useFlareGeometry ? ExpandTabFrameForDockedFlare(logicalTabFrame, debugTuning) : logicalTabFrame))
      : targetFrame;

  NSImage* windowSnapshot = DecodeImageFromDataUrl(payload[kWindowSnapshotKey]);
  if (!windowSnapshot && !isVertical) {
    windowSnapshot = CaptureWindowSnapshot(sourceWindow);
  }
  // The native preview should start with the *real tab pixels* already inside
  // the native panel. Crop them out of the full source-window snapshot so the
  // first visible native frame is still the tab, then crossfade into the full
  // chrome/window snapshot as the panel expands.
  NSImage* tabSnapshot = nil;
  if (isVertical) {
    // Sidebar overlay rows live in a native child panel, not inside the
    // BrowserWindow snapshot. Cropping the BrowserWindow at the row's screen
    // rect captures the page behind the overlay, which shows up as a plain
    // white rectangle during drag. Use the explicit row raster supplied by the
    // renderer for vertical-sidebar sessions.
    tabSnapshot = DecodeImageFromDataUrl(payload[kTabSnapshotKey]);
  }
  if (!tabSnapshot && !isVertical) {
    tabSnapshot = CropTabSnapshotFromWindowSnapshot(windowSnapshot, sourceWindow, tabRectDictionary, debugTuning, useFlareGeometry);
  }
  if (!tabSnapshot) {
    tabSnapshot = DecodeImageFromDataUrl(payload[kTabSnapshotKey]);
  }
  const CGFloat initialPanelAlpha = MAX(0.0, MIN(1.0, NumberOrDefault(payload, kAlphaOverrideKey, 1.0)));
  NSPanel* panel = [[NSPanel alloc] initWithContentRect:PanelFrameForPreviewCard(initialFrame)
                                              styleMask:NSWindowStyleMaskBorderless | NSWindowStyleMaskNonactivatingPanel
                                                backing:NSBackingStoreBuffered
                                                  defer:NO];
  [panel setOpaque:NO];
  [panel setBackgroundColor:NSColor.clearColor];
  [panel setHasShadow:NO];
  [panel setIgnoresMouseEvents:YES];
  [panel setFloatingPanel:YES];
  [panel setHidesOnDeactivate:NO];
  [panel setCollectionBehavior:
      NSWindowCollectionBehaviorCanJoinAllSpaces |
      NSWindowCollectionBehaviorFullScreenAuxiliary];
  [panel setLevel:NSFloatingWindowLevel];
  [panel setReleasedWhenClosed:NO];
  [panel setAlphaValue:initialPanelAlpha];
  NSAppearance* appearance = NativeAppearanceForPayload(payload);
  if (appearance) {
    panel.appearance = appearance;
  }

  BSTabTearOutPreviewView* previewView =
      [[BSTabTearOutPreviewView alloc] initWithFrame:NSMakeRect(0, 0, initialFrame.size.width, initialFrame.size.height)
                                             payload:payload
                                     windowSnapshot:DecodeImageFromDataUrl(payload[kContentSnapshotKey])
                                        tabSnapshot:tabSnapshot];
  BSTearOutShadowHost* host = [[BSTearOutShadowHost alloc] initWithFrame:
      NSMakeRect(0, 0, NSWidth(initialFrame)+2*kPreviewShadowPadding,
                       NSHeight(initialFrame)+2*kPreviewShadowPadding)];
  host.wantsLayer = YES;
  host.layer.masksToBounds = NO;
  [host addSubview:previewView];
  [host layout];
  [panel setContentView:host];
  BSTabTearOutPreviewSession* session = [[BSTabTearOutPreviewSession alloc] init];
  session.lastPayload = payload;
  session.debugTuning = debugTuning;
  session.isActive = isActiveTab;
  session.isVertical = isVertical;
  session.panel = panel;
  session.previewView = previewView;
  session.sourceWindow = sourceWindow;
  session.hasLastDockedFrame = YES;
  session.lastDockedFrame = initialFrame;
  session.liftAnimationStarted = NO;
  session.liftAnimationCompleted = !shouldAnimateLift;
  session.targetPreviewSize = targetFrame.size;
  PreviewSessions()[sessionId] = session;
  if (shouldAnimateLift) {
    __weak BSTabTearOutPreviewSession* weakSession = session;
    __weak BSTabTearOutPreviewView* weakPreviewView = previewView;
    previewView.onFirstVisibleStableLayout = ^{
      BSTabTearOutPreviewSession* strongSession = weakSession;
      BSTabTearOutPreviewView* strongPreviewView = weakPreviewView;
      if (!strongSession || !strongPreviewView || strongSession.panel == nil) {
        return;
      }
      // The lift transition is now driven by the renderer (`BeginLift`), so
      // we only fire it from this callback if the renderer has *already*
      // requested it — i.e. the renderer's request beat the layout settle.
      // Otherwise we just wait; the renderer will call `BeginLift` when its
      // gesture state machine wants the chrome to emerge.
      if (strongSession.liftRequested && !strongSession.liftAnimationStarted) {
        FireLiftForSession(strongSession);
      }
    };
  }
  // Intentionally do NOT call `[sourceWindow addChildWindow:panel ordered:...]`.
  // The panel's `NSFloatingWindowLevel` already keeps it above the source, and
  // attaching it as a child window causes AppKit to walk the source window's
  // BridgedContentView tree, which over-releases during dev hot reload.
  [panel orderFrontRegardless];
  [panel setAlphaValue:initialPanelAlpha];
  [panel displayIfNeeded];
  // Glass can finish its initial layout while the panel is still hidden.
  // Observe readiness after ordering it, even if no geometry changed.
  previewView.needsLayout = YES;
  [previewView layoutSubtreeIfNeeded];
  [previewView displayIfNeeded];
  [panel setAlphaValue:initialPanelAlpha];

  if (!shouldAnimateLift) {
    [panel setFrame:PanelFrameForPreviewCard(targetFrame) display:NO];
    [previewView setWindowSnapshotOpacity:1.0
                       tabSnapshotOpacity:0.0
                              cornerRadius:session.debugTuning.liftedCornerRadius
                                  duration:0.0];
  }
  return true;
}

bool UpdatePreviewForSessionId(NSString* sessionId, NSDictionary* payload) {
  BSTabTearOutPreviewSession* session = PreviewSessions()[sessionId];
  NSDictionary* boundsDictionary = payload[kBoundsKey];
  // Content capture may complete during reorder, lift, or cross-window hover.
  // Decode once and replace only the image; never replay a stale panel frame.
  if (session && !session.ending && payload[kContentSnapshotKey] && !boundsDictionary) {
    [session.previewView updateContentSnapshot:DecodeImageFromDataUrl(payload[kContentSnapshotKey])];
    return true;
  }
  // Retarget a reversal without first moving the visible card to pointer
  // coordinates. Metadata-only cancellation also supplies the final row slot.
  if (session && !session.ending && !boundsDictionary &&
      (payload[kPointerKey] || payload[kTabRectKey])) {
    NSMutableDictionary* merged = [session.lastPayload mutableCopy];
    [merged addEntriesFromDictionary:payload];
    session.lastPayload = merged;
    return true;
  }
  if (!session || session.ending || ![boundsDictionary isKindOfClass:[NSDictionary class]]) {
    return false;
  }

  NSDictionary* previousPayload = session.lastPayload;
  NSMutableDictionary* mergedPayload = [previousPayload isKindOfClass:[NSDictionary class]]
      ? [previousPayload mutableCopy]
      : [[NSMutableDictionary alloc] init];
  [mergedPayload addEntriesFromDictionary:payload];
  session.debugTuning = ResolveDebugTuning(mergedPayload);
  session.lastPayload = [mergedPayload copy];
  NSAppearance* appearance = NativeAppearanceForPayload(session.lastPayload);
  if (appearance) {
    session.panel.appearance = appearance;
  }
  const NSRect nextFrame = ScreenRectToCocoaRect(boundsDictionary);
  const NSRect currentFrame = session.hasLastDockedFrame ? session.lastDockedFrame : session.panel.frame;
  session.hasLastDockedFrame = YES;
  session.lastDockedFrame = nextFrame;
  const BOOL sizeChanged =
      fabs(NSWidth(currentFrame) - NSWidth(nextFrame)) > 0.5 ||
      fabs(NSHeight(currentFrame) - NSHeight(nextFrame)) > 0.5;
  const CGFloat widthDelta = fabs(NSWidth(currentFrame) - NSWidth(nextFrame));
  const CGFloat heightDelta = fabs(NSHeight(currentFrame) - NSHeight(nextFrame));
  const BOOL shouldAnimateDockedResize =
      session.isVertical &&
      !session.liftAnimationStarted &&
      sizeChanged &&
      (widthDelta >= 12.0 || heightDelta >= 12.0) &&
      session.panel.isVisible;

  if (shouldAnimateDockedResize) {
    MorphPreviewForSession(session, nextFrame, NO);
  } else {
    BSTearOutShadowHost* host = (BSTearOutShadowHost*)session.panel.contentView;
    [session.panel setFrame:[host panelFrameForCard:nextFrame] display:YES];
    [host layout];
    [session.previewView updateWithPayload:session.lastPayload animated:NO];
  }
  [session.previewView layoutSubtreeIfNeeded];
  [session.previewView displayIfNeeded];
  // Optional alpha override (cross-window hover hides the panel and lets
  // the target's renderer-side phantom slot be the visual drop preview).
  // Read from the merged payload so a single-shot override sticks across
  // subsequent updates that omit the field.
  NSNumber* alphaOverrideValue = mergedPayload[kAlphaOverrideKey];
  if ([alphaOverrideValue isKindOfClass:[NSNumber class]]) {
    const CGFloat alpha = MAX(0.0, MIN(1.0, alphaOverrideValue.doubleValue));
    if (session.panel.alphaValue != alpha) {
      session.panel.alphaValue = alpha;
    }
  }
  return true;
}

bool IsPreviewReadyForSessionId(NSString* sessionId) {
  BSTabTearOutPreviewSession* session = PreviewSessions()[sessionId];
  return session && session.previewView && session.previewView.firstVisibleStableLayoutObserved;
}


bool FinishPreviewForSessionId(NSString* sessionId) {
  BSTabTearOutPreviewSession* session = PreviewSessions()[sessionId];
  if (!session) {
    return false;
  }
  if (session.ending) return true;
  session.ending = YES;
  session.liftRequested = NO;
  session.previewView.onFirstVisibleStableLayout = nil;

  [NSAnimationContext runAnimationGroup:^(NSAnimationContext* context) {
    context.duration = session.debugTuning.commitDuration;
    context.timingFunction = [CAMediaTimingFunction functionWithName:kCAMediaTimingFunctionEaseOut];
    session.panel.animator.alphaValue = 0.0;
    session.previewView.layer.transform = CATransform3DMakeScale(0.985, 0.985, 1.0);
  } completionHandler:^{
    if (PreviewSessions()[sessionId] == session) EndPreviewForSessionId(sessionId);
  }];
  return true;
}

napi_value StartPreview(napi_env env, napi_callback_info info) {
  size_t argc = 3;
  napi_value args[3];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 3) {
    return CreateBoolean(env, false);
  }

  NSString* sessionId = GetStringArgument(env, args[0]);
  NSView* sourceView = SourceViewFromHandleBuffer(env, args[1]);
  NSString* payloadJson = GetStringArgument(env, args[2]);
  NSDictionary* payload = ParseJsonPayload(payloadJson);

  const bool result = RunBoolOnMainThread(^bool {
    @autoreleasepool {
      return StartPreviewForSessionId(sessionId, sourceView, payload);
    }
  });
  return CreateBoolean(env, result);
}

napi_value CancelPreview(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 1) {
    return CreateBoolean(env, false);
  }

  NSString* sessionId = GetStringArgument(env, args[0]);
  const bool result = RunBoolOnMainThread(^bool {
    @autoreleasepool {
      return CancelPreviewForSessionId(sessionId);
    }
  });
  return CreateBoolean(env, result);
}

napi_value UpdatePreview(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value args[2];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 2) {
    return CreateBoolean(env, false);
  }

  NSString* sessionId = GetStringArgument(env, args[0]);
  NSString* payloadJson = GetStringArgument(env, args[1]);
  NSDictionary* payload = ParseJsonPayload(payloadJson);

  const bool result = RunBoolOnMainThread(^bool {
    @autoreleasepool {
      return UpdatePreviewForSessionId(sessionId, payload);
    }
  });
  return CreateBoolean(env, result);
}

napi_value GetPreviewBounds(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  __block NSRect rect = NSZeroRect;
  NSString* sessionId = argc ? GetStringArgument(env, args[0]) : nil;
  const bool found = RunBoolOnMainThread(^bool {
    if (!sessionId.length) return false;
    BSTabTearOutPreviewSession* session = PreviewSessions()[sessionId];
    if (!session || session.ending) return false;
    rect = [session.panel convertRectToScreen:
        [session.previewView convertRect:[session.previewView visibleCardFrame] toView:nil]];
    return true;
  });
  napi_value result;
  if (!found) { napi_get_null(env, &result); return result; }
  napi_create_object(env, &result);
  NSDictionary* screenRect = ScreenRectDictionaryFromNSRect(rect);
  const double values[] = {[screenRect[@"x"] doubleValue], [screenRect[@"y"] doubleValue], rect.size.width, rect.size.height};
  const char* keys[] = {"x", "y", "width", "height"};
  for (int i = 0; i < 4; ++i) {
    napi_value value;
    napi_create_double(env, values[i], &value);
    napi_set_named_property(env, result, keys[i], value);
  }
  return result;
}

napi_value IsPreviewReady(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 1) {
    return CreateBoolean(env, false);
  }

  NSString* sessionId = GetStringArgument(env, args[0]);
  const bool result = RunBoolOnMainThread(^bool {
    @autoreleasepool {
      return IsPreviewReadyForSessionId(sessionId);
    }
  });
  return CreateBoolean(env, result);
}

// Compatibility query for existing callers. Pane placement owns split targets.
napi_value GetSplitDropZoneIntent(napi_env env, napi_callback_info info) {
  napi_value result;
  napi_get_null(env, &result);
  return result;
}

napi_value IsPreviewSettled(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 1) return CreateBoolean(env, false);
  NSString* sessionId = GetStringArgument(env, args[0]);
  const bool result = RunBoolOnMainThread(^bool {
    BSTabTearOutPreviewSession* session = PreviewSessions()[sessionId];
    return session && !session.ending && [session.previewView isMorphSettled];
  });
  return CreateBoolean(env, result);
}

napi_value EndPreview(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value args[2];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 1) {
    return CreateBoolean(env, false);
  }

  NSString* sessionId = GetStringArgument(env, args[0]);
  bool immediate = false;
  if (argc > 1) napi_get_value_bool(env, args[1], &immediate);
  const bool result = RunBoolOnMainThread(^bool {
    @autoreleasepool {
      return immediate ? EndPreviewForSessionId(sessionId) : FinishPreviewForSessionId(sessionId);
    }
  });
  return CreateBoolean(env, result);
}

napi_value BeginLift(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 1) {
    return CreateBoolean(env, false);
  }

  NSString* sessionId = GetStringArgument(env, args[0]);
  const bool result = RunBoolOnMainThread(^bool {
    @autoreleasepool {
      return BeginLiftForSessionId(sessionId);
    }
  });
  return CreateBoolean(env, result);
}

napi_value ReturnToDockedReplica(napi_env env, napi_callback_info info) {
  size_t argc = 2;
  napi_value args[2];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 2) {
    return CreateBoolean(env, false);
  }

  NSString* sessionId = GetStringArgument(env, args[0]);
  NSString* payloadJson = GetStringArgument(env, args[1]);
  NSDictionary* payload = ParseJsonPayload(payloadJson);
  NSMutableDictionary* boundsDictionary = [payload[kBoundsKey] mutableCopy];
  if (payload[kAlphaOverrideKey]) boundsDictionary[kAlphaOverrideKey] = payload[kAlphaOverrideKey];
  const bool result = RunBoolOnMainThread(^bool {
    @autoreleasepool {
      return ReturnToDockedReplicaForSessionId(sessionId, boundsDictionary);
    }
  });
  return CreateBoolean(env, result);
}

/**
 * Trigger a trackpad/Force Touch haptic feedback pulse via
 * `NSHapticFeedbackManager`. The tab tear-out gesture uses
 * `NSHapticFeedbackPatternAlignment` for both the lift-out and the
 * snap-back-into-strip transitions because Apple's own apps (Pages,
 * Keynote, Numbers) reserve "alignment" for objects snapping in and
 * out of position — which matches the tab leaving and re-docking in
 * the strip exactly.
 *
 * Pattern values:
 *   "alignment"   — soft tick, ideal for snap-into / snap-out gestures
 *   "levelChange" — sharper double-tick, used for major state changes
 *   "generic"     — fallback default
 *
 * Silently no-ops on hardware without a haptic-capable trackpad.
 */
napi_value PerformHapticFeedback(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  NSString* pattern = argc >= 1 ? GetStringArgument(env, args[0]) : nil;

  NSHapticFeedbackPattern resolvedPattern = NSHapticFeedbackPatternAlignment;
  if ([pattern isEqualToString:@"levelChange"]) {
    resolvedPattern = NSHapticFeedbackPatternLevelChange;
  } else if ([pattern isEqualToString:@"generic"]) {
    resolvedPattern = NSHapticFeedbackPatternGeneric;
  }

  const bool result = RunBoolOnMainThread(^bool {
    @autoreleasepool {
      id<NSHapticFeedbackPerformer> performer = [NSHapticFeedbackManager defaultPerformer];
      if (!performer) {
        return false;
      }
      [performer performFeedbackPattern:resolvedPattern
                        performanceTime:NSHapticFeedbackPerformanceTimeDefault];
      return true;
    }
  });
  return CreateBoolean(env, result);
}

napi_value Init(napi_env env, napi_value exports) {
  napi_property_descriptor properties[] = {
      {"beginLift", nullptr, BeginLift, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"cancelPreview", nullptr, CancelPreview, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"endPreview", nullptr, EndPreview, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"getSplitDropZoneIntent", nullptr, GetSplitDropZoneIntent, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"isPreviewReady", nullptr, IsPreviewReady, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"isPreviewSettled", nullptr, IsPreviewSettled, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"getPreviewBounds", nullptr, GetPreviewBounds, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"performHapticFeedback", nullptr, PerformHapticFeedback, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"returnToDockedReplica", nullptr, ReturnToDockedReplica, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"startPreview", nullptr, StartPreview, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"updatePreview", nullptr, UpdatePreview, nullptr, nullptr, nullptr, napi_default, nullptr},
  };
  napi_define_properties(env, exports, sizeof(properties) / sizeof(properties[0]), properties);
  return exports;
}

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
