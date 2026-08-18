// Browser-shell native module: Pi browser harness cursor.
//
// A tiny click-through NSPanel overlay used to show where Pi is about to
// operate a Radius <contentview>. The renderer provides Electron screen
// coordinates; this module draws a software cursor above the native
// contentview without stealing mouse or keyboard focus.

#import <AppKit/AppKit.h>
#import <QuartzCore/QuartzCore.h>

#include <node_api.h>
#include <cmath>
#include <cstring>
#include <string>

namespace {

NSString* GetStringArgument(napi_env env, napi_value value) {
  size_t length = 0;
  if (napi_get_value_string_utf8(env, value, nullptr, 0, &length) != napi_ok) {
    return nil;
  }
  std::string buffer(length + 1, '\0');
  if (napi_get_value_string_utf8(env, value, buffer.data(), buffer.size(),
                                 &length) != napi_ok) {
    return nil;
  }
  return [[NSString alloc] initWithUTF8String:buffer.c_str()];
}

id NativeObjectFromHandleBuffer(napi_env env, napi_value value) {
  void* data = nullptr;
  size_t length = 0;
  if (napi_get_buffer_info(env, value, &data, &length) != napi_ok ||
      length < sizeof(void*)) {
    return nil;
  }
  void* raw = nullptr;
  memcpy(&raw, data, sizeof(raw));
  if (!raw) return nil;

  return (__bridge id)raw;
}

NSWindow* ParentWindowForNativeObject(id object) {
  if (!object) return nil;
  if ([object isKindOfClass:[NSWindow class]]) {
    return (NSWindow*)object;
  }
  if ([object isKindOfClass:[NSView class]]) {
    return [(NSView*)object window];
  }
  return nil;
}

NSDictionary* ParseJsonPayload(NSString* json) {
  if (json.length == 0) return nil;
  NSData* data = [json dataUsingEncoding:NSUTF8StringEncoding];
  if (!data) return nil;
  id object = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
  return [object isKindOfClass:[NSDictionary class]] ? (NSDictionary*)object
                                                     : nil;
}

napi_value CreateBoolean(napi_env env, bool value) {
  napi_value result;
  napi_get_boolean(env, value, &result);
  return result;
}

CGFloat NumberFromPayload(NSDictionary* payload, NSString* key, CGFloat fallback) {
  id raw = payload[key];
  return [raw respondsToSelector:@selector(doubleValue)] ? [raw doubleValue] : fallback;
}

NSRect PanelFrameForTopLeftScreenPoint(CGFloat screenX, CGFloat screenY) {
  const CGFloat panelWidth = 40.0;
  const CGFloat panelHeight = 40.0;
  const CGFloat hotSpotX = 10.0;
  const CGFloat hotSpotY = 10.0;

  NSScreen* screen = NSScreen.mainScreen ?: NSScreen.screens.firstObject;
  CGFloat screenMaxY = screen ? NSMaxY(screen.frame) : 0.0;
  CGFloat panelTopY = screenY - hotSpotY;
  CGFloat cocoaY = screenMaxY - panelTopY - panelHeight;
  return NSMakeRect(screenX - hotSpotX, cocoaY, panelWidth, panelHeight);
}

BOOL IsDragAction(NSString* action) {
  if (!action) return NO;
  return [action isEqualToString:@"drag"];
}

void ApplyScale(NSBezierPath* path, CGFloat scale) {
  NSAffineTransform* transform = [NSAffineTransform transform];
  [transform scaleBy:scale];
  [path transformUsingAffineTransform:transform];
}

NSBezierPath* MakeGrabHandCursorPath() {
  NSBezierPath* hand = [NSBezierPath bezierPath];
  [hand moveToPoint:NSMakePoint(138.019, 58.8846)];
  [hand curveToPoint:NSMakePoint(121.621, 52.8519)
       controlPoint1:NSMakePoint(133.638, 54.856)
       controlPoint2:NSMakePoint(127.743, 52.4693)];
  [hand curveToPoint:NSMakePoint(103.207, 65.0978)
       controlPoint1:NSMakePoint(113.738, 53.3327)
       controlPoint2:NSMakePoint(106.781, 58.3167)];
  [hand curveToPoint:NSMakePoint(90.4943, 62.0296)
       controlPoint1:NSMakePoint(99.4171, 62.8672)
       controlPoint2:NSMakePoint(94.9982, 61.7027)];
  [hand lineToPoint:NSMakePoint(90.352, 62.0411)];
  [hand curveToPoint:NSMakePoint(74.8581, 70.7949)
       controlPoint1:NSMakePoint(83.8326, 62.6245)
       controlPoint2:NSMakePoint(78.3733, 66.2379)];
  [hand curveToPoint:NSMakePoint(70.3437, 87.9529)
       controlPoint1:NSMakePoint(71.355, 75.3362)
       controlPoint2:NSMakePoint(69.2441, 81.5154)];
  [hand lineToPoint:NSMakePoint(72.8497, 103.546)];
  [hand curveToPoint:NSMakePoint(55.8777, 119.277)
       controlPoint1:NSMakePoint(66.353, 108.368)
       controlPoint2:NSMakePoint(60.1525, 112.958)];
  [hand curveToPoint:NSMakePoint(52.3513, 149.075)
       controlPoint1:NSMakePoint(50.6702, 126.975)
       controlPoint2:NSMakePoint(48.473, 136.798)];
  [hand curveToPoint:NSMakePoint(72.9454, 186.198)
       controlPoint1:NSMakePoint(56.3948, 161.875)
       controlPoint2:NSMakePoint(64.2957, 175.615)];
  [hand curveToPoint:NSMakePoint(86.8381, 199.81)
       controlPoint1:NSMakePoint(77.2856, 191.508)
       controlPoint2:NSMakePoint(82.0271, 196.286)];
  [hand curveToPoint:NSMakePoint(103.225, 206.137)
       controlPoint1:NSMakePoint(91.423, 203.168)
       controlPoint2:NSMakePoint(97.1306, 206.169)];
  [hand lineToPoint:NSMakePoint(184.685, 205.851)];
  [hand lineToPoint:NSMakePoint(190.143, 205.832)];
  [hand lineToPoint:NSMakePoint(192.396, 200.861)];
  [hand curveToPoint:NSMakePoint(205.876, 117.24)
       controlPoint1:NSMakePoint(207.033, 168.573)
       controlPoint2:NSMakePoint(206.368, 139.051)];
  [hand curveToPoint:NSMakePoint(205.722, 108.472)
       controlPoint1:NSMakePoint(205.806, 114.159)
       controlPoint2:NSMakePoint(205.74, 111.232)];
  [hand lineToPoint:NSMakePoint(205.721, 91.8068)];
  [hand curveToPoint:NSMakePoint(200.044, 74.6089)
       controlPoint1:NSMakePoint(205.683, 85.7953)
       controlPoint2:NSMakePoint(203.765, 79.5047)];
  [hand curveToPoint:NSMakePoint(182.27, 66.182)
       controlPoint1:NSMakePoint(196.228, 69.5891)
       controlPoint2:NSMakePoint(190.094, 65.6308)];
  [hand curveToPoint:NSMakePoint(176.963, 67.1882)
       controlPoint1:NSMakePoint(180.452, 66.2918)
       controlPoint2:NSMakePoint(178.671, 66.637)];
  [hand curveToPoint:NSMakePoint(170.979, 57.0826)
       controlPoint1:NSMakePoint(175.864, 63.2435)
       controlPoint2:NSMakePoint(173.673, 59.7636)];
  [hand curveToPoint:NSMakePoint(153.986, 50.4211)
       controlPoint1:NSMakePoint(166.804, 52.9264)
       controlPoint2:NSMakePoint(160.723, 49.9915)];
  [hand curveToPoint:NSMakePoint(138.019, 58.8846)
       controlPoint1:NSMakePoint(147.668, 50.8142)
       controlPoint2:NSMakePoint(141.894, 54.0836)];
  [hand closePath];
  ApplyScale(hand, 0.155);
  return hand;
}

}  // namespace

@interface BSBrowserHarnessCursorView : NSView
@property(nonatomic, copy) NSString* action;
- (void)updateAction:(NSString*)action;
@end

@implementation BSBrowserHarnessCursorView

- (BOOL)isFlipped {
  return YES;
}

- (void)updateAction:(NSString*)action {
  self.action = action ?: @"move";
  [self setNeedsDisplay:YES];
}

- (void)drawRect:(NSRect)dirtyRect {
  [super drawRect:dirtyRect];

  NSColor* deepNight =
      [NSColor colorWithCalibratedRed:(26.0 / 255.0)
                                green:(26.0 / 255.0)
                                 blue:(26.0 / 255.0)
                                alpha:1.0];
  NSColor* outlineWhite = [NSColor colorWithCalibratedWhite:1.0 alpha:1.0];
  BOOL isDragAction = IsDragAction(self.action);

  if (isDragAction) {
    NSBezierPath* cursor = MakeGrabHandCursorPath();
    [deepNight setFill];
    [cursor fill];
    [outlineWhite setStroke];
    cursor.lineJoinStyle = NSLineJoinStyleRound;
    cursor.lineCapStyle = NSLineCapStyleRound;
    cursor.lineWidth = 4.0;
    [cursor stroke];
    return;
  }

  NSBezierPath* cursor = [NSBezierPath bezierPath];
  [cursor moveToPoint:NSMakePoint(28.7, 23.4)];
  [cursor lineToPoint:NSMakePoint(13.9, 10.3)];
  [cursor curveToPoint:NSMakePoint(11.9, 8.8)
         controlPoint1:NSMakePoint(13.2, 9.7)
         controlPoint2:NSMakePoint(12.6, 9.2)];
  [cursor curveToPoint:NSMakePoint(9.7, 8.5)
         controlPoint1:NSMakePoint(11.2, 8.5)
         controlPoint2:NSMakePoint(10.5, 8.3)];
  [cursor curveToPoint:NSMakePoint(8.1, 10.1)
         controlPoint1:NSMakePoint(8.9, 8.7)
         controlPoint2:NSMakePoint(8.4, 9.4)];
  [cursor curveToPoint:NSMakePoint(7.7, 12.6)
         controlPoint1:NSMakePoint(7.8, 10.8)
         controlPoint2:NSMakePoint(7.7, 11.6)];
  [cursor lineToPoint:NSMakePoint(7.7, 32.5)];
  [cursor curveToPoint:NSMakePoint(9.1, 35.6)
         controlPoint1:NSMakePoint(7.7, 33.6)
         controlPoint2:NSMakePoint(8.4, 34.8)];
  [cursor curveToPoint:NSMakePoint(10.6, 36.7)
         controlPoint1:NSMakePoint(9.5, 36.0)
         controlPoint2:NSMakePoint(10.0, 36.4)];
  [cursor curveToPoint:NSMakePoint(12.6, 36.7)
         controlPoint1:NSMakePoint(11.1, 36.9)
         controlPoint2:NSMakePoint(11.8, 37.0)];
  [cursor curveToPoint:NSMakePoint(14.1, 35.4)
         controlPoint1:NSMakePoint(13.1, 36.4)
         controlPoint2:NSMakePoint(13.7, 35.9)];
  [cursor curveToPoint:NSMakePoint(15.6, 33.7)
         controlPoint1:NSMakePoint(14.3, 35.2)
         controlPoint2:NSMakePoint(14.9, 34.5)];
  [cursor curveToPoint:NSMakePoint(19.4, 30.7)
         controlPoint1:NSMakePoint(16.7, 32.5)
         controlPoint2:NSMakePoint(17.9, 31.3)];
  [cursor curveToPoint:NSMakePoint(24.2, 29.8)
         controlPoint1:NSMakePoint(20.9, 30.0)
         controlPoint2:NSMakePoint(22.6, 29.9)];
  [cursor curveToPoint:NSMakePoint(26.5, 29.8)
         controlPoint1:NSMakePoint(24.6, 29.8)
         controlPoint2:NSMakePoint(25.8, 29.8)];
  [cursor curveToPoint:NSMakePoint(28.4, 29.5)
         controlPoint1:NSMakePoint(27.1, 29.8)
         controlPoint2:NSMakePoint(27.8, 29.8)];
  [cursor curveToPoint:NSMakePoint(30.0, 26.5)
         controlPoint1:NSMakePoint(29.7, 29.0)
         controlPoint2:NSMakePoint(30.0, 27.5)];
  [cursor curveToPoint:NSMakePoint(28.7, 23.4)
         controlPoint1:NSMakePoint(30.0, 25.4)
         controlPoint2:NSMakePoint(29.6, 24.2)];
  [cursor closePath];

  [deepNight setFill];
  [cursor fill];
  [outlineWhite setStroke];
  cursor.lineJoinStyle = NSLineJoinStyleRound;
  cursor.lineCapStyle = NSLineCapStyleRound;
  cursor.lineWidth = 2.2;
  [cursor stroke];
}

@end

@interface BSBrowserHarnessCursor : NSObject
@property(nonatomic, strong) NSMutableDictionary<NSString*, NSPanel*>* panels;
@property(nonatomic, strong) NSMapTable<NSString*, NSWindow*>* parentWindows;
+ (instancetype)sharedInstance;
- (BOOL)movePromptId:(NSString*)promptId
        parentWindow:(NSWindow*)parentWindow
             payload:(NSDictionary*)payload;
- (BOOL)hidePromptId:(NSString*)promptId;
@end

@implementation BSBrowserHarnessCursor

+ (instancetype)sharedInstance {
  static BSBrowserHarnessCursor* instance;
  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{
    instance = [[self alloc] init];
  });
  return instance;
}

- (instancetype)init {
  self = [super init];
  if (self) {
    _panels = [NSMutableDictionary dictionary];
    _parentWindows = [NSMapTable strongToWeakObjectsMapTable];
  }
  return self;
}

- (NSPanel*)panelForPromptId:(NSString*)promptId {
  NSPanel* existing = self.panels[promptId];
  if (existing) return existing;

  NSPanel* panel = [[NSPanel alloc]
      initWithContentRect:NSMakeRect(0, 0, 40, 40)
                styleMask:NSWindowStyleMaskBorderless | NSWindowStyleMaskNonactivatingPanel
                  backing:NSBackingStoreBuffered
                    defer:NO];
  panel.opaque = NO;
  panel.backgroundColor = NSColor.clearColor;
  panel.hasShadow = NO;
  panel.movable = NO;
  panel.becomesKeyOnlyIfNeeded = YES;
  panel.hidesOnDeactivate = NO;
  panel.releasedWhenClosed = NO;
  panel.level = NSPopUpMenuWindowLevel;
  panel.collectionBehavior =
      NSWindowCollectionBehaviorTransient |
      NSWindowCollectionBehaviorIgnoresCycle |
      NSWindowCollectionBehaviorFullScreenAuxiliary;
  panel.ignoresMouseEvents = YES;

  BSBrowserHarnessCursorView* view =
      [[BSBrowserHarnessCursorView alloc] initWithFrame:NSMakeRect(0, 0, 40, 40)];
  view.wantsLayer = YES;
  view.layer.opacity = 1.0;
  panel.contentView = view;

  self.panels[promptId] = panel;
  return panel;
}

- (BOOL)movePromptId:(NSString*)promptId
        parentWindow:(NSWindow*)parentWindow
             payload:(NSDictionary*)payload {
  if (!promptId || promptId.length == 0 || !parentWindow || !payload) return NO;

  CGFloat screenX = NumberFromPayload(payload, @"screenX", 0.0);
  CGFloat screenY = NumberFromPayload(payload, @"screenY", 0.0);
  if (!std::isfinite(screenX) || !std::isfinite(screenY)) return NO;

  NSPanel* panel = [self panelForPromptId:promptId];
  NSWindow* currentParent = [self.parentWindows objectForKey:promptId];
  if (currentParent != parentWindow) {
    if (currentParent) {
      [currentParent removeChildWindow:panel];
    }
    [parentWindow addChildWindow:panel ordered:NSWindowAbove];
    [self.parentWindows setObject:parentWindow forKey:promptId];
  }

  NSRect frame = PanelFrameForTopLeftScreenPoint(screenX, screenY);
  NSInteger durationMs = (NSInteger)NumberFromPayload(payload, @"animationDurationMs", 260.0);
  NSTimeInterval duration = MAX(0.0, MIN(0.8, (NSTimeInterval)durationMs / 1000.0));
  NSString* action = [payload[@"action"] isKindOfClass:[NSString class]]
      ? (NSString*)payload[@"action"]
      : @"move";
  if ([panel.contentView isKindOfClass:[BSBrowserHarnessCursorView class]]) {
    [(BSBrowserHarnessCursorView*)panel.contentView updateAction:action];
  }

  if (!panel.isVisible || duration <= 0.0) {
    [panel setAlphaValue:1.0];
    [panel setFrame:frame display:YES];
    [panel orderFront:nil];
    return YES;
  }

  [NSAnimationContext runAnimationGroup:^(NSAnimationContext* context) {
    context.duration = duration;
    context.timingFunction =
        [CAMediaTimingFunction functionWithName:kCAMediaTimingFunctionEaseOut];
    [[panel animator] setFrame:frame display:YES];
  } completionHandler:nil];
  [panel orderFront:nil];
  return YES;
}

- (BOOL)hidePromptId:(NSString*)promptId {
  if (!promptId || promptId.length == 0) return NO;
  NSPanel* panel = self.panels[promptId];
  if (!panel) return NO;
  NSWindow* parentWindow = [self.parentWindows objectForKey:promptId];
  if (parentWindow) {
    [parentWindow removeChildWindow:panel];
  }
  [panel orderOut:nil];
  [self.panels removeObjectForKey:promptId];
  [self.parentWindows removeObjectForKey:promptId];
  return YES;
}

@end

namespace {

bool MoveCursorImpl(NSString* promptId, id nativeObject, NSDictionary* payload) {
  NSWindow* parentWindow = ParentWindowForNativeObject(nativeObject);
  return [[BSBrowserHarnessCursor sharedInstance] movePromptId:promptId
                                                parentWindow:parentWindow
                                                      payload:payload];
}

bool HideCursorImpl(NSString* promptId) {
  return [[BSBrowserHarnessCursor sharedInstance] hidePromptId:promptId];
}

napi_value MoveCursor(napi_env env, napi_callback_info info) {
  size_t argc = 3;
  napi_value args[3];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 3) return CreateBoolean(env, false);

  NSString* promptId = GetStringArgument(env, args[0]);
  id nativeObject = NativeObjectFromHandleBuffer(env, args[1]);
  NSString* payloadJson = GetStringArgument(env, args[2]);
  NSDictionary* payload = ParseJsonPayload(payloadJson);

  __block bool result = false;
  if ([NSThread isMainThread]) {
    @autoreleasepool {
      result = MoveCursorImpl(promptId, nativeObject, payload);
    }
  } else {
    dispatch_sync(dispatch_get_main_queue(), ^{
      @autoreleasepool {
        result = MoveCursorImpl(promptId, nativeObject, payload);
      }
    });
  }
  return CreateBoolean(env, result);
}

napi_value HideCursor(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 1) return CreateBoolean(env, false);

  NSString* promptId = GetStringArgument(env, args[0]);
  __block bool result = false;
  if ([NSThread isMainThread]) {
    @autoreleasepool {
      result = HideCursorImpl(promptId);
    }
  } else {
    dispatch_sync(dispatch_get_main_queue(), ^{
      @autoreleasepool {
        result = HideCursorImpl(promptId);
      }
    });
  }
  return CreateBoolean(env, result);
}

napi_value Init(napi_env env, napi_value exports) {
  napi_property_descriptor properties[] = {
      {"moveCursor", nullptr, MoveCursor, nullptr, nullptr,
       nullptr, napi_default, nullptr},
      {"hideCursor", nullptr, HideCursor, nullptr, nullptr,
       nullptr, napi_default, nullptr},
  };
  napi_define_properties(env, exports,
                         sizeof(properties) / sizeof(properties[0]),
                         properties);
  return exports;
}

}  // namespace

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
