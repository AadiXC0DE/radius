import AppKit

/// The same vector artwork as renderer project rows. Decode two bundled
/// images once, without reading project paths or asking Finder for thumbnails.
@MainActor
enum RadiusNativeProjectFolderIcon {
  private static let closed = makeImage(RadiusNativeProjectFolderArtwork.closed)
  private static let open = makeImage(RadiusNativeProjectFolderArtwork.open)

  static func image(expanded: Bool) -> NSImage? { expanded ? open : closed }

  private static func makeImage(_ svg: String) -> NSImage? {
    let image = NSImage(data: Data(svg.utf8))
    // SVG decoders may eagerly rasterize at the intrinsic pixel size. Keep a
    // 64px source for Retina while retaining the shared 24pt logical canvas.
    image?.size = .init(width: 24, height: 24)
    image?.isTemplate = false
    return image
  }
}

@MainActor
final class RadiusNativeProjectFolderIconView: NSView {
  var expanded = false { didSet { if expanded != oldValue { needsDisplay = true } } }
  override init(frame: NSRect) {
    super.init(frame: frame)
    setAccessibilityElement(false)
    setAccessibilityIdentifier("radius.project-folder-icon")
  }
  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
  override func hitTest(_ point: NSPoint) -> NSView? { nil }
  override func draw(_ dirtyRect: NSRect) {
    RadiusNativeProjectFolderIcon.image(expanded: expanded)?.draw(in: bounds,
      from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: true, hints: nil)
  }
}
