// Window-level frame capture for eval evidence.
//
// A page screenshot (webContents.capturePage / CDP) shows one tab's content.
// Benchmarks whose rubrics ask "is the page open in its own tab" need what a
// person looking at the browser sees: the native tab strip, the address bar
// and the page together. This addon captures one of this process's own windows
// as composited by the WindowServer.
//
// Both paths capture only windows owned by this process, which macOS allows
// without Screen Recording permission:
//   1. ScreenCaptureKit with the current-process shareable content (14.4+).
//   2. CGWindowListCreateImage, resolved at runtime because recent SDKs no
//      longer declare it. Used when (1) is missing or fails.
// The capture works for an occluded window. It does not work for a minimized
// one, and it reports that instead of returning a stale or blank frame.

#import <AppKit/AppKit.h>
#import <CoreGraphics/CoreGraphics.h>
#import <ImageIO/ImageIO.h>
#import <ScreenCaptureKit/ScreenCaptureKit.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>

#include <dlfcn.h>
#include <node_api.h>
#include <string>
#include <vector>

namespace {

struct CaptureResult {
  std::string error;
  std::string method;
  std::vector<uint8_t> png;
  double width = 0;      // pixels
  double height = 0;     // pixels
  double pointWidth = 0; // window size in points
  double pointHeight = 0;
};

typedef void (^CaptureDone)(CaptureResult* result);

NSData* EncodePng(CGImageRef image) {
  NSMutableData* data = [NSMutableData data];
  CGImageDestinationRef destination = CGImageDestinationCreateWithData(
    (__bridge CFMutableDataRef)data, (__bridge CFStringRef)UTTypePNG.identifier, 1, nullptr);
  if (!destination) return nil;
  CGImageDestinationAddImage(destination, image, nullptr);
  bool ok = CGImageDestinationFinalize(destination);
  CFRelease(destination);
  return ok ? data : nil;
}

// Downscale a frame wider than `maxPixelWidth` (0 keeps the native size). A
// Retina window captured at 2x is several megabytes per frame, and a run
// stores hundreds of them.
CGImageRef CreateScaled(CGImageRef image, size_t maxPixelWidth) {
  size_t width = CGImageGetWidth(image), height = CGImageGetHeight(image);
  if (maxPixelWidth == 0 || width <= maxPixelWidth) return CGImageRetain(image);
  size_t scaledHeight = (size_t)llround((double)height * (double)maxPixelWidth / (double)width);
  CGColorSpaceRef space = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
  CGContextRef context = CGBitmapContextCreate(nullptr, maxPixelWidth, scaledHeight, 8, 0, space,
    kCGImageAlphaPremultipliedLast);
  CGColorSpaceRelease(space);
  if (!context) return CGImageRetain(image);
  CGContextSetInterpolationQuality(context, kCGInterpolationHigh);
  CGContextDrawImage(context, CGRectMake(0, 0, maxPixelWidth, scaledHeight), image);
  CGImageRef scaled = CGBitmapContextCreateImage(context);
  CGContextRelease(context);
  return scaled ?: CGImageRetain(image);
}

void Finish(CGImageRef image, NSString* method, NSSize pointSize, size_t maxPixelWidth, CaptureDone done) {
  auto* result = new CaptureResult();
  result->method = method.UTF8String;
  result->pointWidth = pointSize.width;
  result->pointHeight = pointSize.height;
  CGImageRef scaled = CreateScaled(image, maxPixelWidth);
  NSData* png = EncodePng(scaled);
  if (!png.length) {
    result->error = "Captured window image could not be encoded";
  } else {
    result->width = (double)CGImageGetWidth(scaled);
    result->height = (double)CGImageGetHeight(scaled);
    const auto* bytes = static_cast<const uint8_t*>(png.bytes);
    result->png.assign(bytes, bytes + png.length);
  }
  CGImageRelease(scaled);
  done(result);
}

void Fail(NSString* message, CaptureDone done) {
  auto* result = new CaptureResult();
  result->error = message.UTF8String;
  done(result);
}

// Returns false when the legacy entry point is unavailable or produced nothing.
bool CaptureWithCoreGraphics(CGWindowID windowId, NSSize pointSize, size_t maxPixelWidth, CaptureDone done) {
  typedef CGImageRef (*CreateImage)(CGRect, uint32_t, uint32_t, uint32_t);
  static CreateImage createImage = (CreateImage)dlsym(RTLD_DEFAULT, "CGWindowListCreateImage");
  if (!createImage) return false;
  const uint32_t includingWindow = 1 << 3; // kCGWindowListOptionIncludingWindow
  const uint32_t ignoreFraming = 1 << 0;   // kCGWindowImageBoundsIgnoreFraming
  const uint32_t bestResolution = 1 << 3;  // kCGWindowImageBestResolution
  CGImageRef image = createImage(CGRectNull, includingWindow, windowId, ignoreFraming | bestResolution);
  if (!image) return false;
  bool usable = CGImageGetWidth(image) > 1 && CGImageGetHeight(image) > 1;
  if (usable) Finish(image, @"core-graphics", pointSize, maxPixelWidth, done);
  CGImageRelease(image);
  return usable;
}

void CaptureWindow(NSWindow* window, size_t maxPixelWidth, CaptureDone done) {
  if (!window) return Fail(@"Window handle does not belong to a window", done);
  if (window.miniaturized) return Fail(@"Window is minimized", done);
  if (!window.visible) return Fail(@"Window is not on screen", done);
  CGWindowID windowId = (CGWindowID)window.windowNumber;
  NSSize pointSize = window.frame.size;
  if (windowId == 0) return Fail(@"Window has no window server id", done);

  auto fallback = ^(NSString* reason) {
    dispatch_async(dispatch_get_main_queue(), ^{
      if (!CaptureWithCoreGraphics(windowId, pointSize, maxPixelWidth, done)) {
        Fail([NSString stringWithFormat:@"Window capture failed: %@", reason], done);
      }
    });
  };

  if (@available(macOS 14.4, *)) {
    if (NSClassFromString(@"SCScreenshotManager") && [SCShareableContent respondsToSelector:@selector(getCurrentProcessShareableContentWithCompletionHandler:)]) {
      [SCShareableContent getCurrentProcessShareableContentWithCompletionHandler:^(SCShareableContent* content, NSError* error) {
        SCWindow* target = nil;
        for (SCWindow* candidate in content.windows) {
          if (candidate.windowID == windowId) {
            target = candidate;
            break;
          }
        }
        if (!target) return fallback(error.localizedDescription ?: @"window is not shareable content of this process");
        SCContentFilter* filter = [[SCContentFilter alloc] initWithDesktopIndependentWindow:target];
        SCStreamConfiguration* configuration = [[SCStreamConfiguration alloc] init];
        double scale = filter.pointPixelScale > 0 ? filter.pointPixelScale : 1;
        double pixelWidth = filter.contentRect.size.width * scale;
        double pixelHeight = filter.contentRect.size.height * scale;
        if (maxPixelWidth > 0 && pixelWidth > (double)maxPixelWidth) {
          pixelHeight = pixelHeight * (double)maxPixelWidth / pixelWidth;
          pixelWidth = (double)maxPixelWidth;
        }
        configuration.width = (size_t)llround(pixelWidth);
        configuration.height = (size_t)llround(pixelHeight);
        configuration.showsCursor = NO;
        configuration.ignoreShadowsSingleWindow = YES;
        configuration.scalesToFit = YES;
        [SCScreenshotManager captureImageWithFilter:filter
                                      configuration:configuration
                                  completionHandler:^(CGImageRef image, NSError* captureError) {
                                    if (!image || CGImageGetWidth(image) <= 1) return fallback(captureError.localizedDescription ?: @"empty frame");
                                    // Already sized by the stream configuration.
                                    Finish(image, @"screen-capture-kit", pointSize, 0, done);
                                  }];
      }];
      return;
    }
  }
  fallback(@"ScreenCaptureKit current-process capture is unavailable");
}

// captureWindow(handle: Buffer, maxPixelWidth: number, callback)
// callback(error: string | null, png: Buffer | null, info: object | null)
void Deliver(napi_env env, napi_value callback, void*, void* raw) {
  auto* result = static_cast<CaptureResult*>(raw);
  if (env && callback) {
    napi_value args[3], receiver;
    napi_get_undefined(env, &receiver);
    if (!result->error.empty()) {
      napi_create_string_utf8(env, result->error.c_str(), NAPI_AUTO_LENGTH, &args[0]);
      napi_get_null(env, &args[1]);
      napi_get_null(env, &args[2]);
    } else {
      napi_get_null(env, &args[0]);
      void* copy = nullptr;
      napi_create_buffer_copy(env, result->png.size(), result->png.data(), &copy, &args[1]);
      napi_create_object(env, &args[2]);
      napi_value value;
      napi_create_string_utf8(env, result->method.c_str(), NAPI_AUTO_LENGTH, &value);
      napi_set_named_property(env, args[2], "method", value);
      napi_create_double(env, result->width, &value);
      napi_set_named_property(env, args[2], "width", value);
      napi_create_double(env, result->height, &value);
      napi_set_named_property(env, args[2], "height", value);
      napi_create_double(env, result->pointWidth, &value);
      napi_set_named_property(env, args[2], "pointWidth", value);
      napi_create_double(env, result->pointHeight, &value);
      napi_set_named_property(env, args[2], "pointHeight", value);
    }
    napi_call_function(env, receiver, callback, 3, args, nullptr);
  }
  delete result;
}

napi_value CaptureWindowEntry(napi_env env, napi_callback_info info) {
  size_t argc = 3;
  napi_value args[3], undefined;
  napi_get_undefined(env, &undefined);
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  napi_valuetype callbackType = napi_undefined;
  if (argc < 3 || napi_typeof(env, args[2], &callbackType) != napi_ok || callbackType != napi_function) {
    napi_throw_type_error(env, nullptr, "captureWindow(handle, maxPixelWidth, callback)");
    return undefined;
  }
  // BrowserWindow.getNativeWindowHandle() is a buffer holding an NSView*.
  void* handleData = nullptr;
  size_t handleLength = 0;
  bool isBuffer = false;
  napi_is_buffer(env, args[0], &isBuffer);
  if (isBuffer) napi_get_buffer_info(env, args[0], &handleData, &handleLength);
  double requestedWidth = 0;
  napi_get_value_double(env, args[1], &requestedWidth);
  size_t maxPixelWidth = requestedWidth > 0 ? (size_t)requestedWidth : 0;

  napi_value name;
  napi_threadsafe_function deliver = nullptr;
  napi_create_string_utf8(env, "window-capture", NAPI_AUTO_LENGTH, &name);
  if (napi_create_threadsafe_function(env, args[2], nullptr, name, 0, 1, nullptr, nullptr, nullptr, Deliver, &deliver) != napi_ok) {
    napi_throw_error(env, nullptr, "captureWindow could not create its callback");
    return undefined;
  }
  CaptureDone done = ^(CaptureResult* result) {
    if (napi_call_threadsafe_function(deliver, result, napi_tsfn_blocking) != napi_ok) delete result;
    napi_release_threadsafe_function(deliver, napi_tsfn_release);
  };

  NSWindow* window = nil;
  if (handleData && handleLength >= sizeof(void*)) {
    NSView* view = (__bridge NSView*)(*static_cast<void**>(handleData));
    if ([view isKindOfClass:NSView.class]) window = view.window;
  }
  dispatch_block_t start = ^{ @autoreleasepool { CaptureWindow(window, maxPixelWidth, done); } };
  if (NSThread.isMainThread) start();
  else dispatch_async(dispatch_get_main_queue(), start);
  return undefined;
}

napi_value Init(napi_env env, napi_value exports) {
  napi_property_descriptor properties[] = {
    {"captureWindow", nullptr, CaptureWindowEntry, nullptr, nullptr, nullptr, napi_default, nullptr},
  };
  napi_define_properties(env, exports, sizeof(properties) / sizeof(properties[0]), properties);
  return exports;
}

} // namespace

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
