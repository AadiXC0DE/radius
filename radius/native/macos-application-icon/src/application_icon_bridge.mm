// Per-application artwork, not the generic .app content-type icon returned by
// Electron's app.getFileIcon on macOS. No application is launched or loaded.
#import <AppKit/AppKit.h>

#include <node_api.h>
#include <memory>
#include <string>
#include <vector>

namespace {

struct IconRequest {
  napi_async_work work = nullptr;
  napi_deferred deferred = nullptr;
  std::string path;
  std::vector<unsigned char> png;
};

void ReadIcon(napi_env env, void* data) {
  auto* request = static_cast<IconRequest*>(data);
  @autoreleasepool {
    @try {
      NSString* path = [[NSString alloc] initWithBytes:request->path.data() length:request->path.size() encoding:NSUTF8StringEncoding];
      if (!path.isAbsolutePath || [path.pathExtension caseInsensitiveCompare:@"app"] != NSOrderedSame) return;
      BOOL isDirectory = NO;
      if (![[NSFileManager defaultManager] fileExistsAtPath:path isDirectory:&isDirectory] || !isDirectory) return;
      NSBundle* bundle = [NSBundle bundleWithPath:path];
      if (![[bundle objectForInfoDictionaryKey:@"CFBundlePackageType"] isEqual:@"APPL"]) return;

      // NSWorkspace is thread-safe. Copy its image so concurrent requests don't
      // mutate the cached NSImage, and draw into our own offscreen context.
      NSImage* icon = [[[NSWorkspace sharedWorkspace] iconForFile:path] copy];
      if (!icon || !icon.isValid) return;
      constexpr NSInteger pixels = 32; // 16-point chat icon at 2x.
      NSBitmapImageRep* bitmap = [[NSBitmapImageRep alloc]
        initWithBitmapDataPlanes:nullptr
                      pixelsWide:pixels
                      pixelsHigh:pixels
                   bitsPerSample:8
                 samplesPerPixel:4
                        hasAlpha:YES
                        isPlanar:NO
                  colorSpaceName:NSDeviceRGBColorSpace
                     bytesPerRow:0
                    bitsPerPixel:0];
      NSGraphicsContext* context = [NSGraphicsContext graphicsContextWithBitmapImageRep:bitmap];
      if (!context) return;
      [NSGraphicsContext saveGraphicsState];
      @try {
        [NSGraphicsContext setCurrentContext:context];
        [icon drawInRect:NSMakeRect(0, 0, pixels, pixels)
                fromRect:NSZeroRect
               operation:NSCompositingOperationCopy
                fraction:1.0
          respectFlipped:NO
                   hints:nil];
      } @finally {
        [NSGraphicsContext restoreGraphicsState];
      }
      NSData* png = [bitmap representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
      // Keep the payload bounded even if a malformed bundle supplies bad artwork.
      if (png.length == 0 || png.length > 64 * 1024) return;
      const auto* bytes = static_cast<const unsigned char*>(png.bytes);
      request->png.assign(bytes, bytes + png.length);
    } @catch (NSException* exception) {
      // Icon lookup is optional presentation; leave the existing UI fallback.
      request->png.clear();
    }
  }
}

void CompleteIcon(napi_env env, napi_status status, void* data) {
  std::unique_ptr<IconRequest> request(static_cast<IconRequest*>(data));
  napi_value result;
  napi_get_null(env, &result);
  if (status == napi_ok && !request->png.empty()) {
    napi_value buffer;
    if (napi_create_buffer_copy(env, request->png.size(), request->png.data(), nullptr, &buffer) == napi_ok) result = buffer;
  }
  napi_resolve_deferred(env, request->deferred, result);
  napi_delete_async_work(env, request->work);
}

napi_value GetApplicationIcon(napi_env env, napi_callback_info info) {
  auto request = std::make_unique<IconRequest>();
  napi_value promise;
  if (napi_create_promise(env, &request->deferred, &promise) != napi_ok) return nullptr;
  napi_value nullValue;
  napi_get_null(env, &nullValue);
  size_t argc = 1;
  napi_value argument;
  size_t length = 0;
  if (napi_get_cb_info(env, info, &argc, &argument, nullptr, nullptr) != napi_ok || argc != 1 ||
      napi_get_value_string_utf8(env, argument, nullptr, 0, &length) != napi_ok || length == 0 || length > 4096) {
    napi_resolve_deferred(env, request->deferred, nullValue);
    return promise;
  }
  request->path.resize(length + 1);
  if (napi_get_value_string_utf8(env, argument, request->path.data(), request->path.size(), &length) != napi_ok) {
    napi_resolve_deferred(env, request->deferred, nullValue);
    return promise;
  }
  request->path.resize(length);
  if (request->path.find('\0') != std::string::npos) {
    napi_resolve_deferred(env, request->deferred, nullValue);
    return promise;
  }
  napi_value resourceName;
  napi_create_string_utf8(env, "RadiusApplicationIcon", NAPI_AUTO_LENGTH, &resourceName);
  if (napi_create_async_work(env, nullptr, resourceName, ReadIcon, CompleteIcon, request.get(), &request->work) != napi_ok ||
      napi_queue_async_work(env, request->work) != napi_ok) {
    if (request->work) napi_delete_async_work(env, request->work);
    napi_resolve_deferred(env, request->deferred, nullValue);
    return promise;
  }
  request.release(); // Owned by CompleteIcon until the worker finishes.
  return promise;
}

napi_value Init(napi_env env, napi_value exports) {
  napi_property_descriptor descriptor = {
    "getApplicationIcon", nullptr, GetApplicationIcon, nullptr, nullptr, nullptr, napi_default, nullptr};
  napi_define_properties(env, exports, 1, &descriptor);
  return exports;
}

} // namespace

NAPI_MODULE(NODE_GYP_MODULE_NAME, Init)
