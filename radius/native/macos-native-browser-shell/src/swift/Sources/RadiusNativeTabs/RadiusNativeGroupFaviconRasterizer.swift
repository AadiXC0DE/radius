import AppKit
import CoreGraphics
import Foundation

struct RadiusNativeGroupFaviconRequest: Equatable, Sendable {
  let source: String
  let pixels: Int
}

/// Decoded immutable pixels cross back to AppKit, never an NSImage/context.
struct RadiusNativeGroupFaviconPixels: Sendable {
  let width: Int
  let rgba: Data

  func makeImage() -> CGImage? {
    guard width > 0, width <= 128, rgba.count == width * width * 4,
      let provider = CGDataProvider(data: rgba as CFData),
      let colorSpace = CGColorSpace(name: CGColorSpace.sRGB) else { return nil }
    return CGImage(width: width, height: width, bitsPerComponent: 8, bitsPerPixel: 32,
      bytesPerRow: width * 4, space: colorSpace,
      bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue | CGBitmapInfo.byteOrder32Big.rawValue),
      provider: provider, decode: nil, shouldInterpolate: true, intent: .defaultIntent)
  }
}

/// One window owns one serial actor. Only already-provided data URIs are
/// decoded: no URL fetch, file access, profile lookup or shared image registry.
/// NSImage and its offscreen context are created/used/destroyed in one
/// synchronous actor job, with no suspension while a graphics context is set.
actor RadiusNativeGroupFaviconRasterizer {
  nonisolated static func data(from source: String) -> Data? {
    guard source.utf8.count <= 2 * 1024 * 1024, source.hasPrefix("data:"),
      let comma = source.firstIndex(of: ",") else { return nil }
    let metadata = source[..<comma]
    let payload = String(source[source.index(after: comma)...])
    let data = metadata.contains(";base64") ? Data(base64Encoded: payload)
      : payload.removingPercentEncoding?.data(using: .utf8)
    guard let data, !data.isEmpty, data.count <= 1024 * 1024 else { return nil }
    return data
  }

  func decode(_ request: RadiusNativeGroupFaviconRequest) -> RadiusNativeGroupFaviconPixels? {
    guard !Task.isCancelled, request.pixels > 0, request.pixels <= 128,
      let data = Self.data(from: request.source) else { return nil }
    return autoreleasepool {
      guard !Task.isCancelled, let image = NSImage(data: data),
        image.size.width.isFinite, image.size.height.isFinite,
        image.size.width > 0, image.size.height > 0,
        let space = CGColorSpace(name: CGColorSpace.sRGB),
        let context = CGContext(data: nil, width: request.pixels, height: request.pixels,
          bitsPerComponent: 8, bytesPerRow: request.pixels * 4, space: space,
          bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue | CGBitmapInfo.byteOrder32Big.rawValue)
      else { return nil }
      let side = min(image.size.width, image.size.height)
      let crop = CGRect(x: (image.size.width-side)/2, y: (image.size.height-side)/2, width: side, height: side)
      NSGraphicsContext.saveGraphicsState()
      defer { NSGraphicsContext.restoreGraphicsState() }
      NSGraphicsContext.current = NSGraphicsContext(cgContext: context, flipped: false)
      image.draw(in: CGRect(x: 0, y: 0, width: request.pixels, height: request.pixels),
        from: crop, operation: .sourceOver, fraction: 1, respectFlipped: false, hints: nil)
      guard !Task.isCancelled, let bytes = context.data else { return nil }
      return .init(width: request.pixels, rgba: Data(bytes: bytes, count: request.pixels * request.pixels * 4))
    }
  }
}
