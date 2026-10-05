import AppKit
import XCTest
@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeTabHoverPreviewTests: XCTestCase {
  private func preview(width: Int = 264, height: Int = 168) throws -> String {
    let image = NSImage(size: .init(width: width, height: height), flipped: false) { rect in
      NSColor(srgbRed: 0.13, green: 0.15, blue: 0.18, alpha: 1).setFill()
      NSBezierPath(rect: rect).fill()
      NSColor(srgbRed: 0.88, green: 0.72, blue: 0.16, alpha: 1).setFill()
      NSBezierPath(rect: .init(x: 0, y: rect.height - 7, width: rect.width, height: 7)).fill()
      let attributes: [NSAttributedString.Key: Any] = [
        .font: NSFont.monospacedSystemFont(ofSize: 13, weight: .medium),
        .foregroundColor: NSColor.lightGray,
      ]
      ("A page preview" as NSString).draw(at: .init(x: 18, y: 113), withAttributes: attributes)
      ("the quick brown fox\njumps over the lazy dog" as NSString)
        .draw(at: .init(x: 18, y: 52), withAttributes: attributes)
      return true
    }
    let bitmap = try XCTUnwrap(NSBitmapImageRep(data: try XCTUnwrap(image.tiffRepresentation)))
    let data = try XCTUnwrap(bitmap.representation(using: .png, properties: [:]))
    return "data:image/png;base64," + data.base64EncodedString()
  }

  private func request(image: String? = nil, url: String = "https://preview.test", count: Int = 1) throws -> RadiusNativeTabHoverCardRequest {
    var json: [String: Any] = [
      "anchorRect": ["x": 20, "y": 40, "width": 180, "height": 32],
      "title": "Example page", "url": url, "host": "preview.test", "placement": "right",
      "items": Array(repeating: ["title": "Example page — a preview of this tab", "url": url, "host": "preview.test"], count: count),
      "pinned": true, "bookmarkFilled": true,
    ]
    if let image { json["previewDataUri"] = image }
    return try JSONDecoder().decode(RadiusNativeTabHoverCardRequest.self, from: JSONSerialization.data(withJSONObject: json))
  }

  private func update(image: Any? = nil, url: String = "https://preview.test") throws -> RadiusNativeTabHoverCardUpdate {
    var json: [String: Any] = ["title": "Example page", "url": url, "host": "preview.test"]
    if let image { json["previewDataUri"] = image }
    return try JSONDecoder().decode(RadiusNativeTabHoverCardUpdate.self, from: JSONSerialization.data(withJSONObject: json))
  }

  private func imageView(_ card: NSView) -> NSView? {
    card.subviews.first { $0.accessibilityIdentifier() == "radius.tab-hover-card.preview-image" }
  }

  func testRetinaPreviewPreservesHighDetailPixelsWithoutEnlargingTheCard() throws {
    let bitmap = try XCTUnwrap(NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: 528, pixelsHigh: 336,
      bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
      colorSpaceName: .deviceRGB, bytesPerRow: 528 * 4, bitsPerPixel: 32))
    let pixels = try XCTUnwrap(bitmap.bitmapData)
    var random: UInt32 = 0x12345678
    for y in 0..<336 { for x in 0..<528 {
      let offset = y * bitmap.bytesPerRow + x * 4
      for channel in 0..<3 {
        random ^= random << 13; random ^= random >> 17; random ^= random << 5
        pixels[offset + channel] = UInt8(truncatingIfNeeded: random)
      }
      pixels[offset + 3] = 255
    } }
    let png = try XCTUnwrap(bitmap.representation(using: .png, properties: [:]))
    let dataURI = "data:image/png;base64," + png.base64EncodedString()
    XCTAssertGreaterThan(dataURI.utf8.count, 524_288, "Exercise a real PNG beyond the old 1x budget")
    XCTAssertLessThan(dataURI.utf8.count, RadiusNativeTabHoverPreview.maximumDataURILength)
    let decoded = try XCTUnwrap(RadiusNativeTabHoverPreview.image(dataURI))
    XCTAssertEqual(decoded.width, 528)
    XCTAssertEqual(decoded.height, 336)
    // Compare decoded PNGs so the encoder's color profile is the same on both sides.
    let sourceBitmap = try XCTUnwrap(NSBitmapImageRep(data: png))
    let decodedBitmap = NSBitmapImageRep(cgImage: decoded)
    for (x, y) in [(0, 0), (17, 31), (263, 167), (527, 335)] {
      let expected = try XCTUnwrap(sourceBitmap.colorAt(x: x, y: y)?.usingColorSpace(.deviceRGB))
      let actual = try XCTUnwrap(decodedBitmap.colorAt(x: x, y: y)?.usingColorSpace(.deviceRGB))
      XCTAssertEqual(actual.redComponent, expected.redComponent, accuracy: 0.01)
      XCTAssertEqual(actual.greenComponent, expected.greenComponent, accuracy: 0.01)
      XCTAssertEqual(actual.blueComponent, expected.blueComponent, accuracy: 0.01)
    }
    let card = RadiusNativeTabHoverCardContentView(request: try request(image: dataURI))
    let view = try XCTUnwrap(imageView(card))
    let contents = try XCTUnwrap(view.layer?.contents)
    XCTAssertEqual(CFGetTypeID(contents as CFTypeRef), CGImage.typeID)
    let displayed = contents as! CGImage
    XCTAssertEqual(displayed.width, 528)
    XCTAssertEqual(displayed.height, 336)
    XCTAssertEqual(card.frame.width, 264)
    XCTAssertEqual(view.frame.width, 252)
  }

  func testPreviewSitsAboveMetadataAndPreservesEveryActionAndGlassInBothAppearances() throws {
    let dataURI = try preview()
    for dark in [false, true] {
      let card = RadiusNativeTabHoverCardContentView(request: try request(image: dataURI))
      let size = CGSize(width: card.frame.width + 32, height: card.frame.height + 32)
      let window = NSWindow(contentRect: .init(origin: .zero, size: size),
        styleMask: [.borderless], backing: .buffered, defer: true)
      window.isReleasedWhenClosed = false
      defer { card.prepareForRemoval(); window.close() }
      window.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
      let host = try XCTUnwrap(window.contentView)
      host.wantsLayer = true
      host.layer?.backgroundColor = (dark ? NSColor.darkGray : NSColor.lightGray).cgColor
      host.addSubview(card)
      card.frame.origin = .init(x: 16, y: 16)
      host.layoutSubtreeIfNeeded()
      let image = try XCTUnwrap(imageView(card))
      XCTAssertEqual(card.frame.width, 264)
      XCTAssertEqual(image.frame.width, 252)
      XCTAssertEqual(image.layer?.contentsGravity, .resizeAspectFill)
      XCTAssertEqual(image.layer?.cornerRadius, 6)
      XCTAssertEqual(image.accessibilityLabel(), "Preview of Example page")
      XCTAssertEqual(card.subviews.filter { $0 is RadiusNativeGlassEffectView }.count, 1)
      XCTAssertEqual(card.subviews.filter { $0 is RadiusNativeTabSelectionSurface }.count, 1)
      let labels = card.subviews.compactMap { $0 as? NSTextField }
      XCTAssertTrue(labels.allSatisfy { $0.frame.minY > image.frame.maxY && card.bounds.contains($0.frame) })
      XCTAssertEqual(card.debugActionButtonIDs, ["pin", "bookmark", "split"])
      var clicked: [String] = []
      card.onButtonClick = { id, _ in clicked.append(id) }
      let lastLabel = try XCTUnwrap(labels.last)
      for button in card.subviews where button.accessibilityRole() == .button {
        XCTAssertTrue(button.frame.minY > lastLabel.frame.maxY)
        let point = host.convert(.init(x: button.frame.midX, y: button.frame.midY), from: card)
        let hit = try XCTUnwrap(host.hitTest(point))
        XCTAssertTrue(hit === button || hit.isDescendant(of: button))
        XCTAssertTrue(button.accessibilityPerformPress())
      }
      XCTAssertEqual(clicked, ["pin", "bookmark", "split"])
      if let directory = ProcessInfo.processInfo.environment["RADIUS_HOVER_PREVIEW_IMAGES"] {
        try FileManager.default.createDirectory(atPath: directory, withIntermediateDirectories: true)
        let bitmap = try XCTUnwrap(host.bitmapImageRepForCachingDisplay(in: host.bounds))
        host.cacheDisplay(in: host.bounds, to: bitmap)
        try XCTUnwrap(bitmap.representation(using: .png, properties: [:])).write(to:
          URL(fileURLWithPath: directory).appendingPathComponent("hover-preview-\(dark ? "dark" : "light").png"))
      }
      XCTAssertFalse(window.isVisible)
    }
  }

  func testMissingOrUnsafeImagesStayCompactAndUpdatesNeverReuseAnotherTabsImage() throws {
    let dataURI = try preview()
    for invalid in [nil, "https://preview.test/image.png", "file:///tmp/image.png", "data:image/png;base64,broken",
      "data:image/png;base64," + String(repeating: "A", count: RadiusNativeTabHoverPreview.maximumDataURILength),
      try preview(width: 2_049, height: 2)] as [String?] {
      let card = RadiusNativeTabHoverCardContentView(request: try request(image: invalid))
      XCTAssertNil(imageView(card))
      XCTAssertEqual(card.frame.width, 264)
      XCTAssertEqual(card.debugActionButtonIDs, ["pin", "bookmark", "split"])
    }
    let card = RadiusNativeTabHoverCardContentView(request: try request())
    card.apply(try update(image: dataURI))
    XCTAssertNotNil(imageView(card))
    card.apply(try update())
    XCTAssertNotNil(imageView(card), "Metadata-only updates retain the same tab image")
    card.apply(try update(image: NSNull()))
    XCTAssertNil(imageView(card))
    card.apply(try request(image: dataURI, count: 2))
    XCTAssertNotNil(imageView(card))
    XCTAssertEqual(card.subviews.compactMap { $0 as? NSTextField }.count, 4)
    card.apply(try update(url: "https://another.test"))
    XCTAssertNil(imageView(card), "Navigating clears the previous page snapshot")
    XCTAssertEqual(card.frame.width, 264)
  }
}
