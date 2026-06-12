#import <AppKit/AppKit.h>
#import <QuartzCore/QuartzCore.h>

#include <node_api.h>
#include <math.h>
#include <cstring>
#include <dlfcn.h>
#include <string>

NSString* const kBoundsKey = @"bounds";
NSString* const kDebugTuningKey = @"debugTuning";
NSString* const kInitialPanelBoundsKey = @"initialPanelBounds";
NSString* const kTabKey = @"tab";
NSString* const kTabActiveKey = @"active";
NSString* const kTabRectKey = @"tabRect";
NSString* const kWindowSnapshotKey = @"windowSnapshotDataUrl";
NSString* const kTabSnapshotKey = @"tabSnapshotDataUrl";
NSString* const kPointerKey = @"pointer";
NSString* const kAccentColorKey = @"accentColor";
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

/** Tuned to roughly match the Inspector mount-intro / snapback timings. */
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
static const CGFloat kSplitDropZoneShadowPadding = 64.0;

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
- (void)setWindowSnapshotOpacity:(CGFloat)windowOpacity
                tabSnapshotOpacity:(CGFloat)tabOpacity
                       cornerRadius:(CGFloat)cornerRadius
                          duration:(CFTimeInterval)duration;
- (void)showDockedReplicaPhase;
- (void)enterLiftPhase;
- (BOOL)hasTabSnapshot;
@end

static void AddStagedFloatAnimation(
    CALayer* layer,
    NSString* key,
    NSString* keyPath,
    CGFloat fromValue,
    CGFloat toValue,
    CFTimeInterval duration,
    CGFloat holdFraction,
    CFTimeInterval beginTime) {
  [layer removeAnimationForKey:key];
  CAKeyframeAnimation* animation = [CAKeyframeAnimation animationWithKeyPath:keyPath];
  animation.beginTime = beginTime;
  animation.duration = duration;
  animation.values = @[ @(fromValue), @(fromValue), @(toValue) ];
  animation.keyTimes = @[ @0.0, @(holdFraction), @1.0 ];
  animation.timingFunctions = @[
    [CAMediaTimingFunction functionWithName:kCAMediaTimingFunctionLinear],
    [CAMediaTimingFunction functionWithControlPoints:0.22 :1.0 :0.36 :1.0],
  ];
  animation.fillMode = kCAFillModeBoth;
  animation.removedOnCompletion = NO;
  [layer addAnimation:animation forKey:key];
}

@implementation BSTabTearOutPreviewView {
  CALayer* _cardLayer;
  CALayer* _windowSnapshotLayer;
  CALayer* _tabSnapshotLayer;
  CALayer* _incomingTabSnapshotLayer;
  CALayer* _highlightLayer;
  CALayer* _backdropLayer;
  // CAShapeLayer applied as `_cardLayer.mask` during the docked replica
  // phase so the visible content is clipped to the tab body + flare wings,
  // not the full flare-expanded crop rectangle. Without this the rectangular
  // corners of the flare crop region show whatever pixels were captured
  // there in the source window snapshot — typically the tab strip background
  // bleeding around the tab. The mask is removed (`_cardLayer.mask = nil`)
  // when the lift starts so the panel grows into the standard rounded
  // rectangle chrome card.
  CAShapeLayer* _dockedReplicaMaskLayer;
  NSInteger _layoutProbeCount;
  BOOL _hasTriggeredFirstVisibleStableLayout;
  CGSize _dockedVisualSize;
  CGSize _liftStartSize;
  CGSize _targetPreviewSize;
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
  // Set during the lift phase so `-layout` drives ALL crossfade layers
  // (tab snapshot, chrome window snapshot, highlight stroke, backdrop wash)
  // from the panel size instead of from time-based staged animations. The
  // user-facing intent is "tab image fades while it stretches; fully faded
  // by the time it reaches the size of the chrome" — and the chrome layers
  // need to move in lockstep so a paused or non-monotonic drag doesn't
  // desync the layers.
  BOOL _drivingLiftOpacityFromSize;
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
  _layoutProbeCount = 0;
  _debugTuning = ResolveDebugTuning(payload);
  _hasTriggeredFirstVisibleStableLayout = NO;
  _tabSnapshotSwapGeneration = 0;
  self.firstVisibleStableLayoutObserved = NO;
  _dockedVisualSize = frameRect.size;
  NSDictionary* tabRectDictionary = payload[kTabRectKey];
  _liftStartSize = [tabRectDictionary isKindOfClass:[NSDictionary class]]
      ? CGSizeMake([tabRectDictionary[@"width"] doubleValue], [tabRectDictionary[@"height"] doubleValue])
      : frameRect.size;
  NSDictionary* targetBoundsDictionary = payload[kBoundsKey];
  _targetPreviewSize = [targetBoundsDictionary isKindOfClass:[NSDictionary class]]
      ? CGSizeMake([targetBoundsDictionary[@"width"] doubleValue], [targetBoundsDictionary[@"height"] doubleValue])
      : frameRect.size;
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
  _cardLayer.shadowOpacity = _debugTuning.shadowOpacity;
  _cardLayer.shadowOffset = CGSizeMake(0, _debugTuning.shadowOffsetY);
  _cardLayer.shadowRadius = _debugTuning.shadowBlurRadius;
  _cardLayer.masksToBounds = NO;

  // Bottom layer: the captured browser-shell window snapshot. `kCAGravityResize`
  // (= CSS `object-fit: fill`) is what makes the snapshot visibly stretch as
  // the panel grows from tab-rect to preview-rect, mirroring Inspector's
  // mount-intro morph rather than a center-crop. Hidden during the docked
  // replica phase so the in-strip reorder shows ONLY the tab + its flare and
  // does not leak squashed surrounding-chrome pixels through. Faded back in
  // by the size-driven lift in `-layout` once `enterLiftPhase` runs.
  _windowSnapshotLayer = [CALayer layer];
  _windowSnapshotLayer.contentsGravity = kCAGravityResize;
  _windowSnapshotLayer.contents = windowSnapshot;
  _windowSnapshotLayer.masksToBounds = YES;
  _windowSnapshotLayer.opacity = tabSnapshot ? 0.0f : 1.0f;

  // Subtle dark wash above the window snapshot for legibility against light
  // pages. Same gating as the window snapshot — invisible during the docked
  // replica so reorder reads as just-the-tab.
  _backdropLayer = [CALayer layer];
  _backdropLayer.backgroundColor = [NSColor colorWithWhite:0 alpha:0.05].CGColor;
  _backdropLayer.opacity = 0.0f;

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

  _highlightLayer = [CALayer layer];
  _highlightLayer.borderWidth = _debugTuning.highlightBorderWidth;
  _highlightLayer.borderColor = [NSColor colorWithWhite:1 alpha:_debugTuning.highlightBorderAlpha].CGColor;
  _highlightLayer.backgroundColor = NSColor.clearColor.CGColor;
  // Hidden during docked replica; lift fades it in.
  _highlightLayer.opacity = tabSnapshot ? 0.0f : 1.0f;

  [_cardLayer addSublayer:_windowSnapshotLayer];
  [_cardLayer addSublayer:_backdropLayer];
  [_cardLayer addSublayer:_tabSnapshotLayer];
  [_cardLayer addSublayer:_incomingTabSnapshotLayer];
  [_cardLayer addSublayer:_highlightLayer];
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
  _cardLayer.shadowOpacity = _debugTuning.shadowOpacity;
  _cardLayer.shadowOffset = CGSizeMake(0, _debugTuning.shadowOffsetY);
  _cardLayer.shadowRadius = _debugTuning.shadowBlurRadius;
  // While the docked replica mask is active the shadow follows the tab +
  // flare outline (set inside `updateDockedReplicaMaskAndShadowForCardBounds:`).
  // Otherwise the shadow uses the standard rounded-rect path matching the
  // card's corner radius.
  if (_cardLayer.mask == _dockedReplicaMaskLayer && _dockedReplicaMaskLayer != nil) {
    [self updateDockedReplicaMaskAndShadowForCardBounds:_cardLayer.bounds];
  } else {
    CGPathRef shadowPath = CGPathCreateWithRoundedRect(_cardLayer.bounds, cornerRadius, cornerRadius, nil);
    _cardLayer.shadowPath = shadowPath;
    CGPathRelease(shadowPath);
  }
  const CGRect chromeFrame = [self chromeFrameForCardBounds:_cardLayer.bounds];
  _windowSnapshotLayer.frame = chromeFrame;
  _windowSnapshotLayer.cornerRadius = cornerRadius;
  _tabSnapshotLayer.frame = _cardLayer.bounds;
  _tabSnapshotLayer.contentsRect = [self tabSnapshotContentsRect];
  _tabSnapshotLayer.cornerRadius = cornerRadius;
  _incomingTabSnapshotLayer.frame = _cardLayer.bounds;
  _incomingTabSnapshotLayer.contentsRect = [self tabSnapshotContentsRect];
  _incomingTabSnapshotLayer.cornerRadius = cornerRadius;
  _highlightLayer.frame = chromeFrame;
  _highlightLayer.borderWidth = _debugTuning.highlightBorderWidth;
  _highlightLayer.borderColor = [NSColor colorWithWhite:1 alpha:_debugTuning.highlightBorderAlpha].CGColor;
  _highlightLayer.cornerRadius = cornerRadius;
  _backdropLayer.frame = chromeFrame;
  _backdropLayer.cornerRadius = cornerRadius;
}

- (CGFloat)chromeLiftProgressForCardBounds:(CGRect)cardBounds {
  if (!_usesFlarelessChromeLiftLayout) {
    return 1.0;
  }
  if (_isShowingDockedReplica) {
    return 0.0;
  }
  return [self sizeLiftProgressForCardBounds:cardBounds];
}

- (CGFloat)sizeLiftProgressForCardBounds:(CGRect)cardBounds {
  // Pure size-based progress: 0 at docked tab size, 1 at chrome size.
  // Unlike `chromeLiftProgressForCardBounds:`, this does not early-return
  // for the docked replica phase — it is used for the size-driven tab fade
  // and must reflect the live panel bounds at all times.
  const CGFloat widthDelta = MAX(1.0, _targetPreviewSize.width - _dockedVisualSize.width);
  const CGFloat heightDelta = MAX(1.0, _targetPreviewSize.height - _dockedVisualSize.height);
  const CGFloat widthProgress = (_targetPreviewSize.width <= _dockedVisualSize.width)
      ? 1.0
      : ClampUnit((CGRectGetWidth(cardBounds) - _dockedVisualSize.width) / widthDelta);
  const CGFloat heightProgress = (_targetPreviewSize.height <= _dockedVisualSize.height)
      ? 1.0
      : ClampUnit((CGRectGetHeight(cardBounds) - _dockedVisualSize.height) / heightDelta);
  return MAX(widthProgress, heightProgress);
}

- (CGFloat)liftFadeEasedProgressForCardBounds:(CGRect)cardBounds {
  // Hold for the initial `liftCrossfadeHoldFraction` of size progress, then
  // ease 0 → 1 with a cubic ease-out so the crossfade barely moves at the
  // start of the stretch and resolves cleanly as the panel approaches the
  // chrome's target size. Shared driver for tab/window/highlight/backdrop.
  const CGFloat rawProgress = [self sizeLiftProgressForCardBounds:cardBounds];
  const CGFloat hold = MAX(0.0, MIN(0.99, _debugTuning.liftCrossfadeHoldFraction));
  const CGFloat fadeProgress = ClampUnit((rawProgress - hold) / MAX(0.0001, 1.0 - hold));
  const CGFloat oneMinus = 1.0 - fadeProgress;
  return ClampUnit(1.0 - (oneMinus * oneMinus * oneMinus));
}

- (CGFloat)tabSnapshotOpacityForCardBounds:(CGRect)cardBounds {
  return ClampUnit(1.0 - [self liftFadeEasedProgressForCardBounds:cardBounds]);
}

- (CGFloat)windowSnapshotOpacityForCardBounds:(CGRect)cardBounds {
  // Lift fades the chrome layers in from invisible. Seed is forced to 0 so
  // the docked replica shows only the tab snapshot — see `init` above.
  const CGFloat eased = [self liftFadeEasedProgressForCardBounds:cardBounds];
  return ClampUnit(eased);
}

- (CGFloat)highlightOpacityForCardBounds:(CGRect)cardBounds {
  // Highlight stroke matches the window snapshot's opacity curve at lift end.
  const CGFloat eased = [self liftFadeEasedProgressForCardBounds:cardBounds];
  return ClampUnit(eased);
}

- (CGFloat)backdropOpacityForCardBounds:(CGRect)cardBounds {
  // Backdrop targets `1.0 * backdropOpacityMultiplier` at lift end.
  const CGFloat eased = [self liftFadeEasedProgressForCardBounds:cardBounds];
  return ClampUnit(eased * _debugTuning.backdropOpacityMultiplier);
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

  // Lift opacity is size-driven and assumes one tab-snapshot layer. Commit any
  // in-flight swap before entering that mode, and use immediate replacement
  // outside the docked-replica phase.
  if (!_isShowingDockedReplica || _drivingLiftOpacityFromSize || _tabSnapshotLayer.contents == nil || !animated) {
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
  _drivingLiftOpacityFromSize = YES;
  [CATransaction begin];
  [CATransaction setDisableActions:YES];
  // Drop the tab + flare mask so the panel grows into the standard rounded
  // chrome card. The card's `cornerRadius` resumes responsibility for the
  // visible rounding and `applyLayoutForCardFrame:` falls back to the
  // rounded-rect shadow path.
  _cardLayer.mask = nil;
  _tabSnapshotLayer.contentsRect = [self tabSnapshotContentsRect];
  [self applyLayoutForCardFrame:self.bounds cornerRadius:_cardLayer.cornerRadius];
  // Seed every crossfade layer from the current size so the first lift frame
  // already reflects the size-driven curve and there is no jump as -layout
  // takes over driving them.
  if (_tabSnapshotLayer.contents != nil) {
    _tabSnapshotLayer.opacity = (float)[self tabSnapshotOpacityForCardBounds:self.bounds];
  }
  _windowSnapshotLayer.opacity = (float)[self windowSnapshotOpacityForCardBounds:self.bounds];
  _highlightLayer.opacity = (float)[self highlightOpacityForCardBounds:self.bounds];
  _backdropLayer.opacity = (float)[self backdropOpacityForCardBounds:self.bounds];
  [CATransaction commit];
}

- (void)showDockedReplicaPhase {
  if (!_usesFlarelessChromeLiftLayout || _isShowingDockedReplica) {
    return;
  }
  _isShowingDockedReplica = YES;
  // Hand opacity control back to the time-based snapback animation that the
  // caller is about to schedule via `setWindowSnapshotOpacity:...`.
  _drivingLiftOpacityFromSize = NO;
  [CATransaction begin];
  [CATransaction setDisableActions:YES];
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
  CGPathRef shadowPath = CGPathCreateWithRoundedRect(_cardLayer.bounds, cornerRadius, cornerRadius, nil);
  _cardLayer.shadowPath = shadowPath;
  CGPathRelease(shadowPath);
  const CGRect chromeFrame = [self chromeFrameForCardBounds:_cardLayer.bounds];
  _windowSnapshotLayer.frame = chromeFrame;
  _tabSnapshotLayer.frame = _cardLayer.bounds;
  _tabSnapshotLayer.contentsRect = [self tabSnapshotContentsRect];
  _incomingTabSnapshotLayer.frame = _cardLayer.bounds;
  _incomingTabSnapshotLayer.contentsRect = [self tabSnapshotContentsRect];
  _highlightLayer.frame = chromeFrame;
  _backdropLayer.frame = chromeFrame;
  // While the docked replica mask is active, refresh its path so the tab +
  // flare silhouette tracks the live panel bounds (the panel resizes per
  // pointermove during reordering).
  if (_cardLayer.mask == _dockedReplicaMaskLayer && _dockedReplicaMaskLayer != nil) {
    [self updateDockedReplicaMaskAndShadowForCardBounds:_cardLayer.bounds];
  }
  if (_drivingLiftOpacityFromSize) {
    // Drop any in-flight time-based crossfade animations so the layers track
    // the live panel size exactly. All four layers move together from the
    // same eased-progress curve so a paused or non-monotonic drag does not
    // desync the chrome / highlight / backdrop against the tab snapshot.
    [_tabSnapshotLayer removeAnimationForKey:@"agent.tabOpacity"];
    [_windowSnapshotLayer removeAnimationForKey:@"agent.windowOpacity"];
    [_highlightLayer removeAnimationForKey:@"agent.highlightOpacity"];
    [_backdropLayer removeAnimationForKey:@"agent.backdropOpacity"];
    if (_tabSnapshotLayer.contents != nil) {
      _tabSnapshotLayer.opacity = (float)[self tabSnapshotOpacityForCardBounds:bounds];
    }
    _windowSnapshotLayer.opacity = (float)[self windowSnapshotOpacityForCardBounds:bounds];
    _highlightLayer.opacity = (float)[self highlightOpacityForCardBounds:bounds];
    _backdropLayer.opacity = (float)[self backdropOpacityForCardBounds:bounds];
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
  NSImage* updatedTabSnapshot = DecodeImageFromDataUrl(payload[kTabSnapshotKey]);
  [self applyUpdatedTabSnapshot:updatedTabSnapshot animated:animated];

  const CGRect fullCardFrame = CGRectMake(
      0,
      0,
      [boundsDictionary[@"width"] doubleValue],
      [boundsDictionary[@"height"] doubleValue]);

  self.frame = fullCardFrame;

  [CATransaction begin];
  [CATransaction setAnimationDuration:animated ? _debugTuning.updateDuration : 0.0];
  [CATransaction setAnimationTimingFunction:[CAMediaTimingFunction functionWithName:kCAMediaTimingFunctionEaseOut]];
  [self applyLayoutForCardFrame:fullCardFrame cornerRadius:_cardLayer.cornerRadius];
  [CATransaction commit];
}

- (void)setWindowSnapshotOpacity:(CGFloat)windowOpacity
                tabSnapshotOpacity:(CGFloat)tabOpacity
                       cornerRadius:(CGFloat)cornerRadius
                          duration:(CFTimeInterval)duration {
  const BOOL shouldStageLiftCrossfade = (
      duration > 0.0
      && _tabSnapshotLayer.contents != nil
      && _tabSnapshotLayer.opacity > tabOpacity
      && _windowSnapshotLayer.opacity < windowOpacity);
  if (shouldStageLiftCrossfade) {
    // Size-driven lift owns all four crossfade layer opacities via -layout;
    // skip the time-based staged animations entirely so they don't race the
    // stretch. We still settle corner radii / shadow path here because those
    // are not driven from size.
    if (!_drivingLiftOpacityFromSize) {
      const CGFloat currentWindowOpacity = _windowSnapshotLayer.opacity;
      const CGFloat currentTabOpacity = _tabSnapshotLayer.opacity;
      const CGFloat currentHighlightOpacity = _highlightLayer.opacity;
      const CGFloat currentBackdropOpacity = _backdropLayer.opacity;
      const CFTimeInterval beginTime = CACurrentMediaTime();
      AddStagedFloatAnimation(
          _windowSnapshotLayer,
          @"agent.windowOpacity",
          @"opacity",
          currentWindowOpacity,
          windowOpacity,
          duration,
          _debugTuning.liftCrossfadeHoldFraction,
          beginTime);
      AddStagedFloatAnimation(
          _tabSnapshotLayer,
          @"agent.tabOpacity",
          @"opacity",
          currentTabOpacity,
          tabOpacity,
          duration,
          _debugTuning.liftCrossfadeHoldFraction,
          beginTime);
      AddStagedFloatAnimation(
          _highlightLayer,
          @"agent.highlightOpacity",
          @"opacity",
          currentHighlightOpacity,
          windowOpacity,
          duration,
          _debugTuning.liftCrossfadeHoldFraction,
          beginTime);
      AddStagedFloatAnimation(
          _backdropLayer,
          @"agent.backdropOpacity",
          @"opacity",
          currentBackdropOpacity,
          windowOpacity * _debugTuning.backdropOpacityMultiplier,
          duration,
          _debugTuning.liftCrossfadeHoldFraction,
          beginTime);
    }
    [CATransaction begin];
    [CATransaction setDisableActions:YES];
    if (!_drivingLiftOpacityFromSize) {
      _windowSnapshotLayer.opacity = (float)windowOpacity;
      _tabSnapshotLayer.opacity = (float)tabOpacity;
      _highlightLayer.opacity = (float)windowOpacity;
      _backdropLayer.opacity = (float)(windowOpacity * _debugTuning.backdropOpacityMultiplier);
    }
    _cardLayer.cornerRadius = cornerRadius;
    CGPathRef shadowPath = CGPathCreateWithRoundedRect(_cardLayer.bounds, cornerRadius, cornerRadius, nil);
    _cardLayer.shadowPath = shadowPath;
    CGPathRelease(shadowPath);
    _windowSnapshotLayer.cornerRadius = cornerRadius;
    _tabSnapshotLayer.cornerRadius = cornerRadius;
    _incomingTabSnapshotLayer.cornerRadius = cornerRadius;
    _highlightLayer.cornerRadius = cornerRadius;
    _backdropLayer.cornerRadius = cornerRadius;
    [CATransaction commit];
    return;
  }
  [CATransaction begin];
  [CATransaction setAnimationDuration:duration];
  [CATransaction setAnimationTimingFunction:[CAMediaTimingFunction functionWithControlPoints:0.22 :1.0 :0.36 :1.0]];
  _windowSnapshotLayer.opacity = (float)windowOpacity;
  _tabSnapshotLayer.opacity = (float)tabOpacity;
  _highlightLayer.opacity = (float)windowOpacity;
  _backdropLayer.opacity = (float)(windowOpacity * _debugTuning.backdropOpacityMultiplier);
  _cardLayer.cornerRadius = cornerRadius;
  CGPathRef shadowPath = CGPathCreateWithRoundedRect(_cardLayer.bounds, cornerRadius, cornerRadius, nil);
  _cardLayer.shadowPath = shadowPath;
  CGPathRelease(shadowPath);
  _windowSnapshotLayer.cornerRadius = cornerRadius;
  _tabSnapshotLayer.cornerRadius = cornerRadius;
  _incomingTabSnapshotLayer.cornerRadius = cornerRadius;
  _highlightLayer.cornerRadius = cornerRadius;
  _backdropLayer.cornerRadius = cornerRadius;
  [CATransaction commit];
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
@property(nonatomic, strong) NSArray<NSPanel*>* splitDropZonePanels;
@property(nonatomic, assign) BOOL splitDropZonesVisible;
@property(nonatomic, assign) BOOL splitDropZonesExpanded;
@property(nonatomic, assign) BOOL splitDropZonesAnimatingFrame;
@property(nonatomic, assign) NSUInteger splitDropZoneAnimationGeneration;
@property(nonatomic, assign) BOOL hasSplitDropZoneAnchorTabFrame;
@property(nonatomic, assign) NSRect splitDropZoneAnchorTabFrame;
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
@end

@implementation BSTabTearOutPreviewSession
@end

NSMutableDictionary<NSString*, BSTabTearOutPreviewSession*>* PreviewSessions();
void ShowSplitDropZonesForSession(BSTabTearOutPreviewSession* session, BOOL expanded);
void HideSplitDropZonesForSession(BSTabTearOutPreviewSession* session, BOOL animated);
NSColor* ResolvedSystemAccentColor();

NSColor* SplitDropZoneNeutralColor(BOOL darkMode) {
  return darkMode
      ? [NSColor colorWithSRGBRed:0.78 green:0.74 blue:0.88 alpha:0.9]
      : [NSColor colorWithWhite:0.34 alpha:0.82];
}

NSColor* SplitDropZoneDashColor(BOOL darkMode, CGFloat alpha) {
  return darkMode
      ? [NSColor colorWithSRGBRed:0.62 green:0.56 blue:0.78 alpha:alpha]
      : [NSColor colorWithWhite:0.54 alpha:alpha];
}

NSColor* SplitDropZoneCardColor(BOOL darkMode, BOOL active, NSColor* accentColor) {
  NSColor* accent = accentColor ?: ResolvedSystemAccentColor();
  if (active) {
    NSColor* base = darkMode
        ? [NSColor colorWithSRGBRed:0.10 green:0.09 blue:0.14 alpha:1.0]
        : NSColor.whiteColor;
    return [accent blendedColorWithFraction:(darkMode ? 0.76 : 0.86)
                                    ofColor:base];
  }
  return darkMode
      ? [NSColor colorWithSRGBRed:0.12 green:0.11 blue:0.16 alpha:0.96]
      : [NSColor colorWithWhite:1.0 alpha:0.96];
}

@interface BSSplitDropZoneView : NSView
- (instancetype)initWithFrame:(NSRect)frameRect label:(NSString*)label;
- (instancetype)initWithFrame:(NSRect)frameRect
                        label:(NSString*)label
                    fillLeft:(BOOL)fillLeft
               baseVisualSize:(NSSize)baseVisualSize;
- (BOOL)isMagnetActive;
- (void)setAccentColor:(NSColor*)accentColor;
- (void)setDarkMode:(BOOL)darkMode;
- (void)setMagnetProgress:(CGFloat)progress active:(BOOL)active;
- (void)playSnapWobble;
- (void)playSnapReleaseJiggle;
@end

@implementation BSSplitDropZoneView {
  CALayer* _cardLayer;
  CAShapeLayer* _dashLayer;
  NSImageView* _iconView;
  NSImageView* _iconShimmerView;
  CAGradientLayer* _iconShimmerMaskLayer;
  NSTextField* _labelView;
  NSTextField* _labelShimmerView;
  CAGradientLayer* _labelShimmerMaskLayer;
  NSColor* _accentColor;
  NSSize _baseVisualSize;
  BOOL _active;
  CGFloat _magnetProgress;
  BOOL _darkMode;
}

- (BOOL)isFlipped {
  return YES;
}

- (instancetype)initWithFrame:(NSRect)frameRect label:(NSString*)label {
  const NSRect cardFrame = NSInsetRect(frameRect, kSplitDropZoneShadowPadding, kSplitDropZoneShadowPadding);
  return [self initWithFrame:frameRect label:label fillLeft:YES baseVisualSize:cardFrame.size];
}

NSImage* SplitDropZoneIconImage(BOOL fillLeft) {
  const NSSize size = NSMakeSize(24.0, 24.0);
  NSImage* image = [[NSImage alloc] initWithSize:size];
  [image lockFocus];

  [[NSColor blackColor] setStroke];
  [[NSColor blackColor] setFill];

  // Match lucide `columns-2`: <rect width="18" height="18" x="3" y="3" rx="2"/>.
  NSBezierPath* outline = [NSBezierPath bezierPathWithRoundedRect:NSMakeRect(3.0, 3.0, 18.0, 18.0)
                                                          xRadius:2.0
                                                          yRadius:2.0];
  outline.lineWidth = 2.0;
  [outline stroke];

  // Match lucide `<path d="M12 3v18" />`.
  const CGFloat dividerX = 12.0;
  NSBezierPath* divider = [NSBezierPath bezierPath];
  [divider moveToPoint:NSMakePoint(dividerX, 3.0)];
  [divider lineToPoint:NSMakePoint(dividerX, 21.0)];
  divider.lineWidth = 2.0;
  [divider stroke];

  if (fillLeft) {
    // Match `<path d="M5 3h7v18H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z" fill="currentColor" stroke="none"/>`.
    NSBezierPath* fill = [NSBezierPath bezierPath];
    [fill moveToPoint:NSMakePoint(5.0, 3.0)];
    [fill lineToPoint:NSMakePoint(12.0, 3.0)];
    [fill lineToPoint:NSMakePoint(12.0, 21.0)];
    [fill lineToPoint:NSMakePoint(5.0, 21.0)];
    [fill curveToPoint:NSMakePoint(3.0, 19.0)
         controlPoint1:NSMakePoint(3.9, 21.0)
         controlPoint2:NSMakePoint(3.0, 20.1)];
    [fill lineToPoint:NSMakePoint(3.0, 5.0)];
    [fill curveToPoint:NSMakePoint(5.0, 3.0)
         controlPoint1:NSMakePoint(3.0, 3.9)
         controlPoint2:NSMakePoint(3.9, 3.0)];
    [fill closePath];
    [fill fill];
  } else {
    // Match `<path d="M12 3h7a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-7V3Z" fill="currentColor" stroke="none"/>`.
    NSBezierPath* fill = [NSBezierPath bezierPath];
    [fill moveToPoint:NSMakePoint(12.0, 3.0)];
    [fill lineToPoint:NSMakePoint(19.0, 3.0)];
    [fill curveToPoint:NSMakePoint(21.0, 5.0)
         controlPoint1:NSMakePoint(20.1, 3.0)
         controlPoint2:NSMakePoint(21.0, 3.9)];
    [fill lineToPoint:NSMakePoint(21.0, 19.0)];
    [fill curveToPoint:NSMakePoint(19.0, 21.0)
         controlPoint1:NSMakePoint(21.0, 20.1)
         controlPoint2:NSMakePoint(20.1, 21.0)];
    [fill lineToPoint:NSMakePoint(12.0, 21.0)];
    [fill closePath];
    [fill fill];
  }

  [image unlockFocus];
  [image setTemplate:YES];
  return image;
}

- (instancetype)initWithFrame:(NSRect)frameRect
                        label:(NSString*)label
                    fillLeft:(BOOL)fillLeft
               baseVisualSize:(NSSize)baseVisualSize {
  self = [super initWithFrame:frameRect];
  if (!self) {
    return nil;
  }

  self.wantsLayer = YES;
  self.layer = [CALayer layer];
  self.layer.geometryFlipped = YES;
  self.layer.masksToBounds = NO;
  self.layer.backgroundColor = NSColor.clearColor.CGColor;
  _baseVisualSize = baseVisualSize.width > 1.0 && baseVisualSize.height > 1.0
      ? baseVisualSize
      : NSInsetRect(frameRect, kSplitDropZoneShadowPadding, kSplitDropZoneShadowPadding).size;
  _darkMode = NO;

  _cardLayer = [CALayer layer];
  _cardLayer.backgroundColor = SplitDropZoneCardColor(_darkMode, NO, nil).CGColor;
  _cardLayer.cornerRadius = 17.0;
  _cardLayer.shadowColor = NSColor.blackColor.CGColor;
  _cardLayer.shadowOpacity = 0.22;
  _cardLayer.shadowOffset = CGSizeMake(0, 10);
  _cardLayer.shadowRadius = 16.0;
  _cardLayer.masksToBounds = NO;
  [self.layer addSublayer:_cardLayer];

  _dashLayer = [CAShapeLayer layer];
  _dashLayer.fillColor = NSColor.clearColor.CGColor;
  _dashLayer.strokeColor = SplitDropZoneDashColor(_darkMode, 0.34).CGColor;
  _dashLayer.lineWidth = 2.5;
  _dashLayer.lineDashPattern = @[ @7, @7 ];
  [_cardLayer addSublayer:_dashLayer];

  _iconView = [[NSImageView alloc] initWithFrame:NSZeroRect];
  _iconView.image = SplitDropZoneIconImage(fillLeft);
  _iconView.symbolConfiguration = [NSImageSymbolConfiguration configurationWithPointSize:24.0
                                                                                 weight:NSFontWeightMedium];
  _iconView.contentTintColor = SplitDropZoneNeutralColor(_darkMode);
  _iconView.imageScaling = NSImageScaleProportionallyUpOrDown;
  [self addSubview:_iconView];

  _iconShimmerView = [[NSImageView alloc] initWithFrame:NSZeroRect];
  _iconShimmerView.image = _iconView.image;
  _iconShimmerView.symbolConfiguration = _iconView.symbolConfiguration;
  _iconShimmerView.contentTintColor = [NSColor colorWithWhite:1.0 alpha:0.95];
  _iconShimmerView.imageScaling = NSImageScaleProportionallyUpOrDown;
  _iconShimmerView.wantsLayer = YES;

  _iconShimmerMaskLayer = [CAGradientLayer layer];
  _iconShimmerMaskLayer.startPoint = CGPointMake(0.0, 0.5);
  _iconShimmerMaskLayer.endPoint = CGPointMake(1.0, 0.5);
  _iconShimmerMaskLayer.colors = @[
    (id)[NSColor colorWithWhite:1.0 alpha:0.0].CGColor,
    (id)[NSColor colorWithWhite:1.0 alpha:0.86].CGColor,
    (id)[NSColor colorWithWhite:1.0 alpha:1.0].CGColor,
    (id)[NSColor colorWithWhite:1.0 alpha:0.72].CGColor,
    (id)[NSColor colorWithWhite:1.0 alpha:0.0].CGColor,
  ];
  _iconShimmerMaskLayer.locations = @[ @0.0, @0.24, @0.46, @0.70, @1.0 ];
  _iconShimmerView.layer.mask = _iconShimmerMaskLayer;
  [self addSubview:_iconShimmerView];

  _labelView = [NSTextField labelWithString:label ?: @""];
  _labelView.alignment = NSTextAlignmentCenter;
  _labelView.font = [NSFont systemFontOfSize:18.0 weight:NSFontWeightMedium];
  _labelView.textColor = SplitDropZoneNeutralColor(_darkMode);
  _labelView.backgroundColor = NSColor.clearColor;
  [_labelView setLineBreakMode:NSLineBreakByTruncatingTail];
  [self addSubview:_labelView];

  _labelShimmerView = [NSTextField labelWithString:label ?: @""];
  _labelShimmerView.alignment = NSTextAlignmentCenter;
  _labelShimmerView.font = _labelView.font;
  _labelShimmerView.textColor = [NSColor colorWithWhite:1.0 alpha:0.9];
  _labelShimmerView.backgroundColor = NSColor.clearColor;
  [_labelShimmerView setLineBreakMode:NSLineBreakByTruncatingTail];
  _labelShimmerView.wantsLayer = YES;

  _labelShimmerMaskLayer = [CAGradientLayer layer];
  _labelShimmerMaskLayer.startPoint = CGPointMake(0.0, 0.5);
  _labelShimmerMaskLayer.endPoint = CGPointMake(1.0, 0.5);
  _labelShimmerMaskLayer.colors = @[
    (id)[NSColor colorWithWhite:1.0 alpha:0.0].CGColor,
    (id)[NSColor colorWithWhite:1.0 alpha:0.54].CGColor,
    (id)[NSColor colorWithWhite:1.0 alpha:0.72].CGColor,
    (id)[NSColor colorWithWhite:1.0 alpha:0.72].CGColor,
    (id)[NSColor colorWithWhite:1.0 alpha:0.48].CGColor,
    (id)[NSColor colorWithWhite:1.0 alpha:0.0].CGColor,
  ];
  _labelShimmerMaskLayer.locations = @[ @0.0, @0.20, @0.38, @0.58, @0.78, @1.0 ];
  _labelShimmerView.layer.mask = _labelShimmerMaskLayer;
  [self addSubview:_labelShimmerView];
  _accentColor = ResolvedSystemAccentColor();
  _active = NO;
  _magnetProgress = 0.0;

  return self;
}

- (void)setAccentColor:(NSColor*)accentColor {
  if (![accentColor isKindOfClass:[NSColor class]]) {
    return;
  }
  _accentColor = accentColor;
}

- (void)setDarkMode:(BOOL)darkMode {
  if (_darkMode == darkMode) {
    return;
  }
  _darkMode = darkMode;
  NSColor* accentColor = _accentColor ?: ResolvedSystemAccentColor();
  NSColor* resolvedColor = _active ? accentColor : SplitDropZoneNeutralColor(_darkMode);
  _iconView.contentTintColor = resolvedColor;
  _labelView.textColor = resolvedColor;
  _cardLayer.backgroundColor = SplitDropZoneCardColor(_darkMode, _active, accentColor).CGColor;
  _cardLayer.shadowOpacity = (_darkMode ? 0.30 : 0.22) + (0.04 * _magnetProgress);
  _dashLayer.strokeColor = (_active
      ? accentColor
      : SplitDropZoneDashColor(_darkMode, 0.34 + (0.22 * _magnetProgress))).CGColor;
}

- (BOOL)isMagnetActive {
  return _active;
}

- (void)performSnapHapticEntering:(BOOL)entering {
  id<NSHapticFeedbackPerformer> performer = [NSHapticFeedbackManager defaultPerformer];
  if (!performer) {
    return;
  }
  [performer performFeedbackPattern:entering ? NSHapticFeedbackPatternAlignment : NSHapticFeedbackPatternGeneric
                    performanceTime:NSHapticFeedbackPerformanceTimeDefault];
}

- (void)setMagnetProgress:(CGFloat)progress active:(BOOL)active {
  const CGFloat clampedProgress = MAX(0.0, MIN(1.0, progress));
  if (fabs(_magnetProgress - clampedProgress) < 0.01 && _active == active) {
    return;
  }

  const BOOL wasActive = _active;
  const BOOL activeChanged = wasActive != active;
  _magnetProgress = clampedProgress;
  _active = active;

  NSColor* neutralColor = SplitDropZoneNeutralColor(_darkMode);
  NSColor* accentColor = _accentColor ?: ResolvedSystemAccentColor();
  NSColor* resolvedColor = active ? accentColor : neutralColor;
  _iconView.contentTintColor = resolvedColor;
  _labelView.textColor = resolvedColor;

  const CGFloat scale = 1.0 + ((active ? 0.085 : 0.012) * clampedProgress);
  const CGFloat borderAlpha = active ? 0.92 : (0.34 + (0.22 * clampedProgress));
  NSColor* dashColor = active
      ? accentColor
      : SplitDropZoneDashColor(_darkMode, borderAlpha);
  NSColor* backgroundColor = SplitDropZoneCardColor(_darkMode, active, accentColor);
  const CGFloat contentScale = MAX(0.62, MIN(1.0, _cardLayer.bounds.size.width / MAX(1.0, _baseVisualSize.width)));

  [CATransaction begin];
  if (activeChanged) {
    [CATransaction setAnimationDuration:0.16];
    [CATransaction setAnimationTimingFunction:[CAMediaTimingFunction functionWithControlPoints:0.22 :1.0 :0.36 :1.0]];
  } else {
    [CATransaction setDisableActions:YES];
  }
  _cardLayer.backgroundColor = backgroundColor.CGColor;
  _cardLayer.transform = CATransform3DMakeScale(scale, scale, 1.0);
  _cardLayer.shadowOpacity = (_darkMode ? 0.30 : 0.22) + (0.04 * clampedProgress);
  _cardLayer.shadowOffset = CGSizeMake(0, (10 + (2 * clampedProgress)) * contentScale);
  _cardLayer.shadowRadius = (16.0 + (4.0 * clampedProgress)) * contentScale;
  _dashLayer.strokeColor = dashColor.CGColor;
  _dashLayer.lineWidth = (active ? 3.0 : 2.5) * contentScale;
  _dashLayer.lineDashPattern = @[ @(7.0 * contentScale), @(7.0 * contentScale) ];
  [CATransaction commit];

  if (active && !wasActive) {
    [self performSnapHapticEntering:YES];
    [self playSnapWobble];
  } else if (!active && wasActive) {
    [self performSnapHapticEntering:NO];
    [self playSnapReleaseJiggle];
  }
}

- (void)playSnapWobble {
  [self.layer removeAnimationForKey:@"agent.splitDropZoneSnapWobble"];
  CAKeyframeAnimation* wobble = [CAKeyframeAnimation animationWithKeyPath:@"transform.translation.x"];
  wobble.values = @[ @0.0, @-2.0, @1.1, @-0.45, @0.0 ];
  wobble.keyTimes = @[ @0.0, @0.30, @0.58, @0.82, @1.0 ];
  wobble.duration = 0.34;
  wobble.timingFunctions = @[
    [CAMediaTimingFunction functionWithName:kCAMediaTimingFunctionEaseOut],
    [CAMediaTimingFunction functionWithName:kCAMediaTimingFunctionEaseInEaseOut],
    [CAMediaTimingFunction functionWithName:kCAMediaTimingFunctionEaseInEaseOut],
    [CAMediaTimingFunction functionWithName:kCAMediaTimingFunctionEaseInEaseOut],
    [CAMediaTimingFunction functionWithName:kCAMediaTimingFunctionEaseOut],
  ];
  wobble.additive = YES;
  [self.layer addAnimation:wobble forKey:@"agent.splitDropZoneSnapWobble"];
}

- (void)playSnapReleaseJiggle {
  [self.layer removeAnimationForKey:@"agent.splitDropZoneSnapReleaseJiggle"];
  CAKeyframeAnimation* jiggle = [CAKeyframeAnimation animationWithKeyPath:@"transform.scale"];
  jiggle.values = @[ @0.0, @-0.003, @0.0015, @0.0 ];
  jiggle.keyTimes = @[ @0.0, @0.36, @0.72, @1.0 ];
  jiggle.duration = 0.16;
  jiggle.timingFunctions = @[
    [CAMediaTimingFunction functionWithName:kCAMediaTimingFunctionEaseOut],
    [CAMediaTimingFunction functionWithName:kCAMediaTimingFunctionEaseInEaseOut],
    [CAMediaTimingFunction functionWithName:kCAMediaTimingFunctionEaseOut],
  ];
  jiggle.additive = YES;
  [self.layer addAnimation:jiggle forKey:@"agent.splitDropZoneSnapReleaseJiggle"];
}

- (void)layout {
  [super layout];

  const CGRect bounds = self.bounds;
  const CGRect cardFrame = CGRectInset(bounds, kSplitDropZoneShadowPadding, kSplitDropZoneShadowPadding);
  const CGFloat contentScale = MAX(0.62, MIN(1.0, cardFrame.size.width / MAX(1.0, _baseVisualSize.width)));
  [CATransaction begin];
  [CATransaction setDisableActions:YES];
  _cardLayer.frame = cardFrame;
  _cardLayer.cornerRadius = 17.0 * contentScale;
  _cardLayer.shadowOffset = CGSizeMake(0, 10 * contentScale);
  _cardLayer.shadowRadius = 16.0 * contentScale;
  CGPathRef shadowPath = CGPathCreateWithRoundedRect(_cardLayer.bounds, _cardLayer.cornerRadius, _cardLayer.cornerRadius, nil);
  _cardLayer.shadowPath = shadowPath;
  CGPathRelease(shadowPath);

  const CGFloat dashInset = 8.0 * contentScale;
  const CGRect dashRect = CGRectInset(_cardLayer.bounds, dashInset, dashInset);
  _dashLayer.frame = _cardLayer.bounds;
  _dashLayer.lineWidth = 2.5 * contentScale;
  _dashLayer.lineDashPattern = @[ @(7.0 * contentScale), @(7.0 * contentScale) ];
  CGPathRef dashPath = CGPathCreateWithRoundedRect(dashRect, 13.0 * contentScale, 13.0 * contentScale, nil);
  _dashLayer.path = dashPath;
  CGPathRelease(dashPath);
  [CATransaction commit];

  const CGFloat iconSize = 26.0 * contentScale;
  const CGFloat gap = 12.0 * contentScale;
  const CGFloat labelScale = MAX(contentScale, 0.68);
  const CGFloat labelHeight = 26.0 * labelScale;
  const CGFloat labelFontSize = 18.0 * labelScale;
  const CGFloat stackHeight = iconSize + gap + labelHeight;
  const CGFloat centerY = CGRectGetMidY(cardFrame);
  const CGFloat iconY = centerY - (stackHeight / 2.0);
  _labelView.font = [NSFont systemFontOfSize:labelFontSize weight:NSFontWeightMedium];
  _iconView.frame = NSMakeRect(
      floor(CGRectGetMidX(cardFrame) - (iconSize / 2.0)),
      floor(iconY),
      iconSize,
      iconSize);
  _iconShimmerView.frame = _iconView.frame;
  const CGFloat iconShimmerWidth = MAX(1.0, _iconShimmerView.bounds.size.width * 1.9);
  _iconShimmerMaskLayer.frame = NSMakeRect(-iconShimmerWidth, 0, iconShimmerWidth, _iconShimmerView.bounds.size.height);
  [_iconShimmerMaskLayer removeAnimationForKey:@"agent.splitDropZoneIconShimmer"];
  CABasicAnimation* iconShimmer = [CABasicAnimation animationWithKeyPath:@"position.x"];
  iconShimmer.fromValue = @(-iconShimmerWidth * 0.5);
  iconShimmer.toValue = @(_iconShimmerView.bounds.size.width + (iconShimmerWidth * 0.5));
  iconShimmer.duration = 2.15;
  iconShimmer.repeatCount = HUGE_VALF;
  iconShimmer.timingFunction = [CAMediaTimingFunction functionWithName:kCAMediaTimingFunctionEaseInEaseOut];
  [_iconShimmerMaskLayer addAnimation:iconShimmer forKey:@"agent.splitDropZoneIconShimmer"];
  _labelView.frame = NSMakeRect(
      cardFrame.origin.x + 18.0,
      floor(iconY + iconSize + gap),
      MAX(1.0, cardFrame.size.width - 36.0),
      labelHeight);
  _labelShimmerView.frame = _labelView.frame;
  _labelShimmerView.font = _labelView.font;
  _labelShimmerView.stringValue = _labelView.stringValue;
  const CGFloat shimmerWidth = MAX(1.0, _labelShimmerView.bounds.size.width * 0.42);
  _labelShimmerMaskLayer.frame = NSMakeRect(-shimmerWidth, 0, shimmerWidth, _labelShimmerView.bounds.size.height);
  [_labelShimmerMaskLayer removeAnimationForKey:@"agent.splitDropZoneLabelShimmer"];
  CABasicAnimation* shimmer = [CABasicAnimation animationWithKeyPath:@"position.x"];
  shimmer.fromValue = @(-shimmerWidth * 0.5);
  shimmer.toValue = @(_labelShimmerView.bounds.size.width + (shimmerWidth * 0.5));
  shimmer.duration = 2.15;
  shimmer.repeatCount = HUGE_VALF;
  shimmer.timingFunction = [CAMediaTimingFunction functionWithName:kCAMediaTimingFunctionEaseInEaseOut];
  [_labelShimmerMaskLayer addAnimation:shimmer forKey:@"agent.splitDropZoneLabelShimmer"];
}

@end

NSRect SplitDropZoneAnchorTabFrameForSession(BSTabTearOutPreviewSession* session) {
  NSDictionary* tabRectDictionary = session.lastPayload[kTabRectKey];
  if (![tabRectDictionary isKindOfClass:[NSDictionary class]]) {
    return NSZeroRect;
  }

  const NSRect tabFrame = ScreenRectToCocoaRect(tabRectDictionary);
  if (!session.isVertical) {
    return tabFrame;
  }

  // Vertical reorders can send narrower grouped/pinned target rects while the
  // React ghost owns the visible drag. Keep the split cards anchored to the
  // widest/rightmost row seen so they do not drift left during in-strip moves.
  if (
      !session.hasSplitDropZoneAnchorTabFrame ||
      NSMaxX(tabFrame) > NSMaxX(session.splitDropZoneAnchorTabFrame) + 0.5) {
    session.splitDropZoneAnchorTabFrame = tabFrame;
    session.hasSplitDropZoneAnchorTabFrame = YES;
  }
  return session.splitDropZoneAnchorTabFrame;
}

NSRect SplitDropZoneVisualFrameForSession(BSTabTearOutPreviewSession* session, NSString* side, BOOL expanded) {
  NSWindow* sourceWindow = session.sourceWindow;
  NSRect sourceFrame = sourceWindow ? sourceWindow.frame : NSZeroRect;
  if (NSEqualRects(sourceFrame, NSZeroRect)) {
    NSScreen* screen = [NSScreen mainScreen];
    sourceFrame = screen ? screen.visibleFrame : NSMakeRect(0, 0, 1024, 768);
  }

  const CGFloat cardWidth = MAX(230.0, MIN(310.0, sourceFrame.size.width * 0.27));
  const CGFloat cardHeight = MAX(340.0, MIN(470.0, sourceFrame.size.height * 0.66));
  const CGFloat scale = expanded ? 1.0 : 0.62;
  const CGFloat targetWidth = round(cardWidth * scale);
  const CGFloat targetHeight = round(cardHeight * scale);
  const CGFloat edgeMargin = 56.0;
  CGFloat leftX = sourceFrame.origin.x + edgeMargin;

  if (session.isVertical) {
    const NSRect tabFrame = SplitDropZoneAnchorTabFrameForSession(session);
    leftX = MAX(leftX, NSMaxX(tabFrame) + edgeMargin);
  }

  const BOOL isRight = [side isEqualToString:@"right"];
  const CGFloat x = isRight
      ? NSMaxX(sourceFrame) - targetWidth - edgeMargin
      : MIN(leftX, NSMaxX(sourceFrame) - targetWidth - edgeMargin);
  const CGFloat y = NSMidY(sourceFrame) - (targetHeight / 2.0);
  return NSMakeRect(round(x), round(y), round(targetWidth), round(targetHeight));
}

NSRect SplitDropZoneFrameForSession(BSTabTearOutPreviewSession* session, NSString* side, BOOL expanded) {
  const NSRect visualFrame = SplitDropZoneVisualFrameForSession(session, side, expanded);
  return NSMakeRect(
      round(visualFrame.origin.x - kSplitDropZoneShadowPadding),
      round(visualFrame.origin.y - kSplitDropZoneShadowPadding),
      round(visualFrame.size.width + (kSplitDropZoneShadowPadding * 2.0)),
      round(visualFrame.size.height + (kSplitDropZoneShadowPadding * 2.0)));
}

NSRect SplitDropZoneCardFrameFromPanelFrame(NSRect panelFrame) {
  return NSInsetRect(panelFrame, kSplitDropZoneShadowPadding, kSplitDropZoneShadowPadding);
}

NSRect ScaleRectAroundCenter(NSRect rect, CGFloat scale) {
  const CGFloat width = rect.size.width * scale;
  const CGFloat height = rect.size.height * scale;
  return NSMakeRect(
      round(NSMidX(rect) - (width / 2.0)),
      round(NSMidY(rect) - (height / 2.0)),
      round(width),
      round(height));
}

NSPoint CocoaPointFromScreenPointDictionary(NSDictionary* pointDictionary) {
  if (![pointDictionary isKindOfClass:[NSDictionary class]]) {
    return NSMakePoint(NAN, NAN);
  }

  const CGFloat x = [pointDictionary[@"x"] doubleValue];
  const CGFloat y = [pointDictionary[@"y"] doubleValue];
  const NSRect desktopFrame = DesktopFrame();
  return NSMakePoint(x, NSMaxY(desktopFrame) - y);
}

CGFloat DistanceFromPointToRect(NSPoint point, NSRect rect) {
  const CGFloat dx = MAX(MAX(NSMinX(rect) - point.x, 0.0), point.x - NSMaxX(rect));
  const CGFloat dy = MAX(MAX(NSMinY(rect) - point.y, 0.0), point.y - NSMaxY(rect));
  return hypot(dx, dy);
}

NSColor* ResolvedSystemAccentColor() {
  NSColor* color = [NSColor controlAccentColor];
  if (@available(macOS 10.14, *)) {
    SEL resolveSelector = NSSelectorFromString(@"resolvedColorWithAppearance:");
    if ([color respondsToSelector:resolveSelector]) {
      NSColor* (*resolveColor)(id, SEL, NSAppearance*) =
          (NSColor* (*)(id, SEL, NSAppearance*))[color methodForSelector:resolveSelector];
      color = resolveColor(color, resolveSelector, NSApp.effectiveAppearance);
    }
  }
  NSColor* srgb = [color colorUsingColorSpace:[NSColorSpace sRGBColorSpace]];
  return srgb ?: color;
}

NSColor* ColorFromHexString(NSString* value) {
  if (![value isKindOfClass:[NSString class]]) {
    return nil;
  }

  NSString* trimmed = [value stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
  if ([trimmed hasPrefix:@"#"]) {
    trimmed = [trimmed substringFromIndex:1];
  }
  if (trimmed.length == 3) {
    unichar r = [trimmed characterAtIndex:0];
    unichar g = [trimmed characterAtIndex:1];
    unichar b = [trimmed characterAtIndex:2];
    trimmed = [NSString stringWithFormat:@"%C%C%C%C%C%C", r, r, g, g, b, b];
  }
  if (trimmed.length != 6) {
    return nil;
  }

  unsigned int rgb = 0;
  NSScanner* scanner = [NSScanner scannerWithString:trimmed];
  if (![scanner scanHexInt:&rgb]) {
    return nil;
  }

  return [NSColor colorWithCalibratedRed:((rgb >> 16) & 0xff) / 255.0
                                   green:((rgb >> 8) & 0xff) / 255.0
                                    blue:(rgb & 0xff) / 255.0
                                   alpha:1.0];
}

NSColor* SplitDropZoneAccentColorForPayload(NSDictionary* payload) {
  NSColor* color = ColorFromHexString(payload[kAccentColorKey]);
  return color ?: ResolvedSystemAccentColor();
}

CGFloat NormalizedDistanceFromPointToRect(NSPoint point, NSRect rect, CGFloat horizontalRange, CGFloat verticalRange) {
  const CGFloat dx = MAX(MAX(NSMinX(rect) - point.x, 0.0), point.x - NSMaxX(rect));
  const CGFloat dy = MAX(MAX(NSMinY(rect) - point.y, 0.0), point.y - NSMaxY(rect));
  return hypot(dx / MAX(1.0, horizontalRange), dy / MAX(1.0, verticalRange));
}

void UpdateSplitDropZonesForSession(BSTabTearOutPreviewSession* session, NSDictionary* payload) {
  if (!session || !session.splitDropZonePanels || session.splitDropZonePanels.count == 0) {
    return;
  }
  const BOOL shouldMovePanels = !session.splitDropZonesAnimatingFrame;

  const NSPoint pointer = CocoaPointFromScreenPointDictionary(payload[kPointerKey]);
  if (!isfinite(pointer.x) || !isfinite(pointer.y)) {
    return;
  }

  NSArray<NSString*>* sides = @[ @"left", @"right" ];
  const CGFloat horizontalMagnetDistance = 132.0;
  const CGFloat outerHorizontalMagnetDistance = 60.0;
  const CGFloat verticalMagnetDistance = 244.0;
  NSInteger bestIndex = NSNotFound;
  CGFloat bestProgress = 0.0;
  BOOL bestActive = NO;

  for (NSUInteger i = 0; i < session.splitDropZonePanels.count && i < sides.count; i++) {
    NSPanel* panel = session.splitDropZonePanels[i];
    NSAppearance* appearance = NativeAppearanceForPayload(payload);
    if (appearance) {
      panel.appearance = appearance;
    }
    BSSplitDropZoneView* dropZoneView = [panel.contentView isKindOfClass:[BSSplitDropZoneView class]]
        ? (BSSplitDropZoneView*)panel.contentView
        : nil;
    const NSRect baseFrame = SplitDropZoneFrameForSession(session, sides[i], session.splitDropZonesExpanded);
    const NSRect interactionFrame = shouldMovePanels ? baseFrame : panel.frame;
    const NSRect cardFrame = SplitDropZoneCardFrameFromPanelFrame(interactionFrame);
    const BOOL isLeftCard = [sides[i] isEqualToString:@"left"];
    const BOOL isOnOuterSide =
        (isLeftCard && pointer.x < NSMinX(cardFrame)) ||
        (!isLeftCard && pointer.x > NSMaxX(cardFrame));
    const CGFloat effectiveHorizontalMagnetDistance = isOnOuterSide
        ? outerHorizontalMagnetDistance
        : horizontalMagnetDistance;
    const CGFloat normalizedDistance = NormalizedDistanceFromPointToRect(
        pointer,
        cardFrame,
        effectiveHorizontalMagnetDistance,
        verticalMagnetDistance);
    const CGFloat linearProgress = MAX(0.0, MIN(1.0, 1.0 - normalizedDistance));
    const CGFloat progress = pow(linearProgress, 3.0);
    const BOOL wasActive = [dropZoneView isMagnetActive];
    const NSRect activeFrame = NSInsetRect(cardFrame, 24.0, 24.0);
    const CGFloat snapOutVerticalDistance = verticalMagnetDistance * 0.48;
    const CGFloat verticalDistanceFromCard = MAX(MAX(NSMinY(cardFrame) - pointer.y, 0.0), pointer.y - NSMaxY(cardFrame));
    const BOOL isInsideSnapZone = wasActive
        ? normalizedDistance < 0.68 && verticalDistanceFromCard < snapOutVerticalDistance
        : NSPointInRect(pointer, activeFrame);
    if (progress > bestProgress) {
      bestProgress = progress;
      bestIndex = (NSInteger)i;
      bestActive = isInsideSnapZone;
    }
  }

  for (NSUInteger i = 0; i < session.splitDropZonePanels.count && i < sides.count; i++) {
    NSPanel* panel = session.splitDropZonePanels[i];
    BSSplitDropZoneView* dropZoneView = [panel.contentView isKindOfClass:[BSSplitDropZoneView class]]
        ? (BSSplitDropZoneView*)panel.contentView
        : nil;
    const NSRect baseFrame = SplitDropZoneFrameForSession(session, sides[i], session.splitDropZonesExpanded);
    const BOOL isBest = (NSInteger)i == bestIndex;
    const CGFloat progress = isBest ? bestProgress : 0.0;
    const BOOL active = isBest && bestActive;
    NSRect targetFrame = baseFrame;

    if (progress > 0.0) {
      const NSRect cardFrame = SplitDropZoneCardFrameFromPanelFrame(baseFrame);
      const NSPoint center = NSMakePoint(NSMidX(cardFrame), NSMidY(cardFrame));
      const CGFloat maxOffset = 24.0;
      const CGFloat dx = MAX(-maxOffset, MIN(maxOffset, (pointer.x - center.x) * 0.35)) * progress;
      const CGFloat dy = MAX(-maxOffset, MIN(maxOffset, (pointer.y - center.y) * 0.35)) * progress;
      targetFrame.origin.x += round(dx);
      targetFrame.origin.y += round(dy);
    }
    if (active) {
      const NSRect cardFrame = SplitDropZoneCardFrameFromPanelFrame(targetFrame);
      const NSPoint center = NSMakePoint(NSMidX(cardFrame), NSMidY(cardFrame));
      const CGFloat wiggleRadiusX = cardFrame.size.width * 0.16;
      const CGFloat wiggleRadiusY = cardFrame.size.height * 0.16;
      const CGFloat deltaX = pointer.x - center.x;
      const CGFloat deltaY = pointer.y - center.y;
      const CGFloat overflowX = MAX(0.0, fabs(deltaX) - wiggleRadiusX);
      const CGFloat overflowY = MAX(0.0, fabs(deltaY) - wiggleRadiusY);
      const CGFloat followX = (deltaX * 0.08) + (overflowX > 0.0 ? copysign(overflowX * 0.25, deltaX) : 0.0);
      const CGFloat followY = (deltaY * 0.08) + (overflowY > 0.0 ? copysign(overflowY * 0.25, deltaY) : 0.0);
      targetFrame.origin.x += round(followX);
      targetFrame.origin.y += round(followY);
    }

    [dropZoneView setAccentColor:SplitDropZoneAccentColorForPayload(payload)];
    [dropZoneView setDarkMode:PayloadUsesDarkAppearance(payload)];
    [dropZoneView setMagnetProgress:progress active:active];

    if (shouldMovePanels && !NSEqualRects(panel.frame, targetFrame)) {
      [panel setFrame:targetFrame display:NO];
    }
  }
}

NSPanel* CreateSplitDropZonePanel(BSTabTearOutPreviewSession* session, NSString* side, NSString* label) {
  const NSRect frame = SplitDropZoneFrameForSession(session, side, session.splitDropZonesExpanded);
  NSPanel* panel = [[NSPanel alloc] initWithContentRect:frame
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
  [panel setLevel:NSFloatingWindowLevel - 1];
  [panel setReleasedWhenClosed:NO];
  [panel setAlphaValue:0.0];
  NSAppearance* appearance = NativeAppearanceForPayload(session.lastPayload);
  if (appearance) {
    panel.appearance = appearance;
  }

  BSSplitDropZoneView* view = [[BSSplitDropZoneView alloc] initWithFrame:NSMakeRect(0, 0, frame.size.width, frame.size.height)
                                                                   label:label
                                                               fillLeft:[side isEqualToString:@"left"]
                                                          baseVisualSize:SplitDropZoneVisualFrameForSession(session, side, YES).size];
  [view setAccentColor:SplitDropZoneAccentColorForPayload(session.lastPayload)];
  [view setDarkMode:PayloadUsesDarkAppearance(session.lastPayload)];
  view.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
  [panel setContentView:view];
  return panel;
}

void ShowSplitDropZonesForSession(BSTabTearOutPreviewSession* session, BOOL expanded) {
  if (!session) {
    return;
  }

  if (session.splitDropZonesVisible) {
    const BOOL wasExpanded = session.splitDropZonesExpanded;
    session.splitDropZonesExpanded = expanded;
    if (wasExpanded == expanded) {
      if (!session.splitDropZonesAnimatingFrame) {
        UpdateSplitDropZonesForSession(session, session.lastPayload);
      }
      if (session.panel) {
        [session.panel orderFrontRegardless];
      }
      return;
    }

    session.splitDropZoneAnimationGeneration += 1;
    const NSUInteger animationGeneration = session.splitDropZoneAnimationGeneration;
    session.splitDropZonesAnimatingFrame = YES;
    NSArray<NSString*>* sides = @[ @"left", @"right" ];
    [NSAnimationContext runAnimationGroup:^(NSAnimationContext* context) {
      context.duration = expanded ? 0.38 : 0.26;
      context.timingFunction = [CAMediaTimingFunction functionWithControlPoints:0.22 :1.0 :0.36 :1.0];
      for (NSUInteger i = 0; i < session.splitDropZonePanels.count && i < sides.count; i++) {
        NSPanel* panel = session.splitDropZonePanels[i];
        [[panel animator] setFrame:SplitDropZoneFrameForSession(session, sides[i], expanded) display:YES];
        panel.alphaValue = 1.0;
      }
    } completionHandler:^{
      if (session.splitDropZoneAnimationGeneration != animationGeneration) {
        return;
      }
      session.splitDropZonesAnimatingFrame = NO;
      UpdateSplitDropZonesForSession(session, session.lastPayload);
    }];
    if (session.panel) {
      [session.panel orderFrontRegardless];
    }
    return;
  }

  session.splitDropZonesExpanded = expanded;
  NSArray<NSString*>* sides = @[ @"left", @"right" ];
  NSArray<NSPanel*>* panels = @[
    CreateSplitDropZonePanel(session, @"left", @"Add left split"),
    CreateSplitDropZonePanel(session, @"right", @"Add right split"),
  ];
  session.splitDropZonePanels = panels;
  session.splitDropZonesVisible = YES;
  session.splitDropZoneAnimationGeneration += 1;
  const NSUInteger animationGeneration = session.splitDropZoneAnimationGeneration;
  session.splitDropZonesAnimatingFrame = YES;

  for (NSUInteger i = 0; i < panels.count && i < sides.count; i++) {
    NSPanel* panel = panels[i];
    if (!expanded) {
      [panel setFrame:ScaleRectAroundCenter(SplitDropZoneFrameForSession(session, sides[i], expanded), 0.82)
              display:YES];
    }
    [panel orderFrontRegardless];
    [panel displayIfNeeded];
  }

  [NSAnimationContext runAnimationGroup:^(NSAnimationContext* context) {
    context.duration = expanded ? 0.18 : 0.28;
    context.timingFunction = [CAMediaTimingFunction functionWithControlPoints:0.22 :1.0 :0.36 :1.0];
    for (NSUInteger i = 0; i < panels.count && i < sides.count; i++) {
      NSPanel* panel = panels[i];
      if (!expanded) {
        [[panel animator] setFrame:SplitDropZoneFrameForSession(session, sides[i], expanded)
                           display:YES];
      }
      panel.animator.alphaValue = 1.0;
    }
  } completionHandler:^{
    if (session.splitDropZoneAnimationGeneration != animationGeneration) {
      return;
    }
    session.splitDropZonesAnimatingFrame = NO;
    UpdateSplitDropZonesForSession(session, session.lastPayload);
  }];

  if (session.panel) {
    [session.panel orderFrontRegardless];
  }
}

void HideSplitDropZonesForSession(BSTabTearOutPreviewSession* session, BOOL animated) {
  if (!session || !session.splitDropZonePanels) {
    return;
  }

  NSArray<NSPanel*>* panels = session.splitDropZonePanels;
  session.splitDropZonePanels = nil;
  session.splitDropZonesVisible = NO;
  session.splitDropZonesAnimatingFrame = NO;
  session.splitDropZoneAnimationGeneration += 1;

  void (^finish)(void) = ^{
    for (NSPanel* panel in panels) {
      [panel orderOut:nil];
      [panel close];
    }
  };

  if (!animated) {
    finish();
    return;
  }

  [CATransaction begin];
  [CATransaction setDisableActions:YES];
  for (NSPanel* panel in panels) {
    NSView* contentView = panel.contentView;
    contentView.wantsLayer = YES;
    CALayer* contentLayer = contentView.layer;
    if (contentLayer) {
      contentLayer.anchorPoint = CGPointMake(0.5, 0.5);
      contentLayer.position = CGPointMake(NSMidX(contentView.bounds), NSMidY(contentView.bounds));
    }
  }
  [CATransaction commit];

  [CATransaction begin];
  [CATransaction setAnimationDuration:0.34];
  [CATransaction setAnimationTimingFunction:[CAMediaTimingFunction functionWithControlPoints:0.22 :1.0 :0.36 :1.0]];
  [CATransaction setCompletionBlock:finish];
  for (NSPanel* panel in panels) {
    NSView* contentView = panel.contentView;
    contentView.wantsLayer = YES;
    contentView.layer.transform = CATransform3DMakeScale(0.04, 0.04, 1.0);
    contentView.layer.opacity = 0.0;
    panel.alphaValue = 1.0;
  }
  [CATransaction commit];
}

/**
 * Fires the lift animation for a session. Idempotent — bails out if the lift
 * has already started or the session has been torn down. Caller is responsible
 * for ensuring the view's first stable layout has been observed (otherwise the
 * NSAnimationContext block would race the panel's initial display).
 */
void FireLiftForSession(BSTabTearOutPreviewSession* session) {
  if (!session || session.liftAnimationStarted || session.panel == nil || session.previewView == nil) {
    return;
  }
  session.liftAnimationStarted = YES;
  BSTabTearOutPreviewView* previewView = session.previewView;
  ShowSplitDropZonesForSession(session, YES);
  [previewView enterLiftPhase];
  [NSAnimationContext runAnimationGroup:^(NSAnimationContext* context) {
    context.duration = session.debugTuning.liftDuration;
    context.timingFunction = [CAMediaTimingFunction functionWithControlPoints:0.22 :1.0 :0.36 :1.0];
    session.panel.animator.alphaValue = session.debugTuning.liftPanelAlpha;
  } completionHandler:^{
    session.liftAnimationCompleted = YES;
  }];

  if ([previewView hasTabSnapshot]) {
    [previewView setWindowSnapshotOpacity:1.0
                       tabSnapshotOpacity:0.0
                              cornerRadius:session.debugTuning.liftedCornerRadius
                                  duration:session.debugTuning.liftDuration];
  } else {
    [previewView setWindowSnapshotOpacity:1.0
                       tabSnapshotOpacity:0.0
                              cornerRadius:session.debugTuning.liftedCornerRadius
                                  duration:0.0];
  }
}

/**
 * Reverse of `FireLiftForSession`. Returns the floating preview panel to its
 * docked replica state at `targetBoundsDict` — used when the user drags the
 * lifted preview back into the source tab strip and the gesture should
 * re-dock the tab. Resets the lift bookkeeping so a subsequent
 * `BeginLiftForSessionId` can fire another lift.
 *
 * The panel frame snaps to `targetBoundsDict` instantly; the chrome layers
 * (window snapshot, highlight, backdrop) and the panel alpha animate over
 * `snapbackDuration` so the visual reads as a smooth "tab returning to its
 * slot" rather than a discontinuous jump. The size change itself is hidden
 * by the chrome fade-out.
 */
bool ReturnToDockedReplicaForSessionId(NSString* sessionId, NSDictionary* targetBoundsDict) {
  BSTabTearOutPreviewSession* session = PreviewSessions()[sessionId];
  if (!session || session.previewView == nil || session.panel == nil) {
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
  session.lastPayload = [dockedPayload copy];
  NSAppearance* dockedAppearance = NativeAppearanceForPayload(session.lastPayload);
  if (dockedAppearance) {
    session.panel.appearance = dockedAppearance;
  }

  const NSRect targetFrame = ScreenRectToCocoaRect(targetBoundsDict);
  // The drag session is still alive after re-docking into the source strip.
  // Keep the split affordances visible, but shrink them back to their
  // compact "tab is being dragged, not popped out" state.
  ShowSplitDropZonesForSession(session, NO);

  // Snap panel size + position back to docked. Chrome fade-out hides the
  // size jump; subsequent `updatePreview` reordering calls keep the panel
  // sliding under the cursor without fighting an in-flight frame animation.
  [session.panel setFrame:targetFrame display:NO];
  [session.previewView showDockedReplicaPhase];

  // Reverse-fade the chrome layers back to docked (window/highlight/backdrop
  // → 0, tab snapshot → 1) using the same time-based code path as the cancel
  // snapback. `shouldStageLiftCrossfade` is false here (tab opacity going UP),
  // so this falls through to the standard CATransaction animation.
  [session.previewView setWindowSnapshotOpacity:0.0
                            tabSnapshotOpacity:1.0
                                   cornerRadius:session.debugTuning.dockedCornerRadius
                                       duration:session.debugTuning.snapbackDuration];

  // Restore or hide the panel-level alpha depending on who owns the in-strip
  // visual. React-owned drags pass alphaOverride=0 and keep only the React
  // ghost visible while native stays alive for split/drop side effects.
  [NSAnimationContext runAnimationGroup:^(NSAnimationContext* context) {
    context.duration = session.debugTuning.snapbackDuration;
    context.timingFunction = [CAMediaTimingFunction functionWithControlPoints:0.22 :1.0 :0.36 :1.0];
    session.panel.animator.alphaValue = targetPanelAlpha;
  } completionHandler:^{}];

  return true;
}

/**
 * Renderer-driven lift trigger. Idempotent and safe to call before the native
 * panel's first stable layout — the request is buffered and fired when the
 * view notifies us that layout has settled.
 */
bool BeginLiftForSessionId(NSString* sessionId) {
  BSTabTearOutPreviewSession* session = PreviewSessions()[sessionId];
  if (!session) {
    return false;
  }
  // No-op for non-animated lifts (already in lifted state) and for sessions
  // that have already started lifting; safe to call repeatedly.
  if (session.liftAnimationStarted || session.liftAnimationCompleted) {
    return true;
  }
  // A renderer-owned in-strip drag can keep the native panel hidden with
  // alphaOverride=0 while native still drives split-drop side effects. The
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
  HideSplitDropZonesForSession(session, YES);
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
  BSTabTearOutPreviewView* previewView = session.previewView;
  if ([previewView hasTabSnapshot]) {
    [previewView showDockedReplicaPhase];
    // Reverse the lift's crossfade: window snapshot fades back into the tab
    // snapshot while the panel snaps back into the slot in the bar.
    [previewView setWindowSnapshotOpacity:0.0
                       tabSnapshotOpacity:1.0
                              cornerRadius:session.debugTuning.dockedCornerRadius
                                  duration:session.debugTuning.snapbackDuration];
  }
  [NSAnimationContext runAnimationGroup:^(NSAnimationContext* context) {
    context.duration = session.debugTuning.snapbackDuration;
    context.timingFunction = [CAMediaTimingFunction functionWithControlPoints:0.22 :1.0 :0.36 :1.0];
    session.panel.animator.alphaValue = session.debugTuning.snapbackPanelAlpha;
    [[session.panel animator] setFrame:targetFrame display:YES];
  } completionHandler:^{
    EndPreviewForSessionId(sessionId);
  }];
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
  if (!windowSnapshot) {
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
  if (!tabSnapshot) {
    tabSnapshot = CropTabSnapshotFromWindowSnapshot(windowSnapshot, sourceWindow, tabRectDictionary, debugTuning, useFlareGeometry);
  }
  if (!tabSnapshot) {
    tabSnapshot = DecodeImageFromDataUrl(payload[kTabSnapshotKey]);
  }
  const CGFloat initialPanelAlpha = MAX(0.0, MIN(1.0, NumberOrDefault(payload, kAlphaOverrideKey, 1.0)));
  NSPanel* panel = [[NSPanel alloc] initWithContentRect:initialFrame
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
                                     windowSnapshot:windowSnapshot
                                        tabSnapshot:tabSnapshot];
  previewView.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
  [panel setContentView:previewView];
  BSTabTearOutPreviewSession* session = [[BSTabTearOutPreviewSession alloc] init];
  session.lastPayload = payload;
  session.debugTuning = debugTuning;
  session.isActive = isActiveTab;
  session.isVertical = isVertical;
  session.panel = panel;
  session.previewView = previewView;
  session.sourceWindow = sourceWindow;
  session.splitDropZonePanels = nil;
  session.splitDropZonesVisible = NO;
  session.splitDropZonesExpanded = NO;
  session.splitDropZonesAnimatingFrame = NO;
  session.splitDropZoneAnimationGeneration = 0;
  session.hasSplitDropZoneAnchorTabFrame = NO;
  session.splitDropZoneAnchorTabFrame = NSZeroRect;
  session.hasLastDockedFrame = YES;
  session.lastDockedFrame = initialFrame;
  session.liftAnimationStarted = NO;
  session.liftAnimationCompleted = !shouldAnimateLift;
  PreviewSessions()[sessionId] = session;
  ShowSplitDropZonesForSession(session, NO);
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
  [previewView layoutSubtreeIfNeeded];
  [previewView displayIfNeeded];
  [panel setAlphaValue:initialPanelAlpha];

  if (!shouldAnimateLift) {
    [panel setFrame:targetFrame display:NO];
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
  if (!session || ![boundsDictionary isKindOfClass:[NSDictionary class]]) {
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
    const NSTimeInterval resizeDuration = 0.08;
    NSMutableDictionary* resizePayload = [session.lastPayload mutableCopy];
    // Preserve the current tab raster while the frame morphs. Swapping the
    // normal/grouped snapshot during this resize reads as two separate pills
    // crossfading instead of one tab changing size.
    [resizePayload removeObjectForKey:kTabSnapshotKey];
    [NSAnimationContext runAnimationGroup:^(NSAnimationContext* context) {
      context.duration = resizeDuration;
      context.timingFunction = [CAMediaTimingFunction functionWithControlPoints:0.22 :1.0 :0.36 :1.0];
      [[session.panel animator] setFrame:nextFrame display:YES];
    } completionHandler:nil];
    [session.previewView updateWithPayload:resizePayload animated:YES];
  } else {
    [session.panel setFrame:nextFrame display:YES];
    [session.previewView updateWithPayload:session.lastPayload animated:NO];
  }
  [session.previewView layoutSubtreeIfNeeded];
  [session.previewView displayIfNeeded];
  UpdateSplitDropZonesForSession(session, session.lastPayload);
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

NSString* SplitDropZoneIntentForSessionId(NSString* sessionId) {
  BSTabTearOutPreviewSession* session = PreviewSessions()[sessionId];
  if (!session || !session.splitDropZonePanels || session.splitDropZonePanels.count == 0) {
    return nil;
  }

  NSArray<NSString*>* sides = @[ @"left", @"right" ];
  for (NSUInteger i = 0; i < session.splitDropZonePanels.count && i < sides.count; i++) {
    NSPanel* panel = session.splitDropZonePanels[i];
    BSSplitDropZoneView* dropZoneView = [panel.contentView isKindOfClass:[BSSplitDropZoneView class]]
        ? (BSSplitDropZoneView*)panel.contentView
        : nil;
    if ([dropZoneView isMagnetActive]) {
      return sides[i];
    }
  }
  return nil;
}

bool FinishPreviewForSessionId(NSString* sessionId) {
  BSTabTearOutPreviewSession* session = PreviewSessions()[sessionId];
  if (!session) {
    return false;
  }

  [NSAnimationContext runAnimationGroup:^(NSAnimationContext* context) {
    context.duration = session.debugTuning.commitDuration;
    context.timingFunction = [CAMediaTimingFunction functionWithName:kCAMediaTimingFunctionEaseOut];
    session.panel.animator.alphaValue = 0.0;
    session.previewView.layer.transform = CATransform3DMakeScale(0.985, 0.985, 1.0);
  } completionHandler:^{
    EndPreviewForSessionId(sessionId);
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

napi_value GetSplitDropZoneIntent(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 1) {
    napi_value nullValue;
    napi_get_null(env, &nullValue);
    return nullValue;
  }

  NSString* sessionId = GetStringArgument(env, args[0]);
  __block NSString* intent = nil;
  RunBoolOnMainThread(^bool {
    @autoreleasepool {
      intent = SplitDropZoneIntentForSessionId(sessionId);
      return true;
    }
  });
  if (!intent) {
    napi_value nullValue;
    napi_get_null(env, &nullValue);
    return nullValue;
  }
  napi_value result;
  napi_create_string_utf8(env, intent.UTF8String, NAPI_AUTO_LENGTH, &result);
  return result;
}

napi_value EndPreview(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 1) {
    return CreateBoolean(env, false);
  }

  NSString* sessionId = GetStringArgument(env, args[0]);
  const bool result = RunBoolOnMainThread(^bool {
    @autoreleasepool {
      return FinishPreviewForSessionId(sessionId);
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
  NSDictionary* boundsDictionary = [payload isKindOfClass:[NSDictionary class]]
      ? payload[kBoundsKey]
      : nil;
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
      {"performHapticFeedback", nullptr, PerformHapticFeedback, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"returnToDockedReplica", nullptr, ReturnToDockedReplica, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"startPreview", nullptr, StartPreview, nullptr, nullptr, nullptr, napi_default, nullptr},
      {"updatePreview", nullptr, UpdatePreview, nullptr, nullptr, nullptr, napi_default, nullptr},
  };
  napi_define_properties(env, exports, sizeof(properties) / sizeof(properties[0]), properties);
  return exports;
}

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
