import CoreGraphics
import Foundation

struct RadiusNativeTabHoverPreviewPane: Codable, Equatable, Sendable {
  let tabId: Int
  let title: String
  let rect: RadiusNativeBrowserGeometryRect
  let previewDataUri: String?

  static func validated(_ value: [Self]?) -> [Self]? {
    guard let value, (2...32).contains(value.count) else { return nil }
    var bytes = 0
    var result: [Self] = []
    for pane in value {
      let r = pane.rect.cgRect
      guard pane.tabId > 0, [r.minX, r.minY, r.width, r.height].allSatisfy(\.isFinite),
        r.minX >= 0, r.minY >= 0, r.width > 0, r.height > 0,
        r.maxX <= 1.000001, r.maxY <= 1.000001 else { return nil }
      let image = RadiusNativeTabHoverPreview.validatedDataURI(pane.previewDataUri)
      bytes += image?.utf8.count ?? 0
      result.append(.init(tabId: pane.tabId, title: String(pane.title.prefix(1_000)),
        rect: pane.rect, previewDataUri: bytes <= 4_194_304 ? image : nil))
    }
    return result
  }
}

/// One image for the entire native split. Missing frames retain their pane's
/// geometry instead of making another tab's screenshot fill the whole card.
enum RadiusNativeTabHoverSplitPreview {
  static func image(_ panes: [RadiusNativeTabHoverPreviewPane]) -> CGImage? {
    let width = 528, height = 336
    let images = panes.map { RadiusNativeTabHoverPreview.image($0.previewDataUri) }
    guard images.contains(where: { $0 != nil }),
      let context = CGContext(data: nil, width: width, height: height,
        bitsPerComponent: 8, bytesPerRow: width * 4,
        space: CGColorSpaceCreateDeviceRGB(),
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
    context.interpolationQuality = .high
    for (pane, image) in zip(panes, images) {
      let r = pane.rect.cgRect
      // Shared rounded edges with a one-point divider at 2x. Convert the
      // top-left layout origin to Core Graphics' bottom-left drawing origin.
      let left = (r.minX * CGFloat(width)).rounded() + (r.minX > 0 ? 1 : 0)
      let right = (r.maxX * CGFloat(width)).rounded() - (r.maxX < 0.999999 ? 1 : 0)
      let top = (r.minY * CGFloat(height)).rounded() + (r.minY > 0 ? 1 : 0)
      let bottom = (r.maxY * CGFloat(height)).rounded() - (r.maxY < 0.999999 ? 1 : 0)
      let target = CGRect(x: left, y: CGFloat(height) - bottom,
        width: max(0, right - left), height: max(0, bottom - top))
      guard target.width > 0, target.height > 0 else { continue }
      context.saveGState()
      context.clip(to: target)
      context.setFillColor(CGColor(gray: 0.5, alpha: 0.18))
      context.fill(target)
      if let image {
        let scale = max(target.width / CGFloat(image.width), target.height / CGFloat(image.height))
        let size = CGSize(width: CGFloat(image.width) * scale, height: CGFloat(image.height) * scale)
        context.draw(image, in: CGRect(x: target.midX - size.width / 2,
          y: target.midY - size.height / 2, width: size.width, height: size.height))
      }
      context.restoreGState()
    }
    return context.makeImage()
  }
}
