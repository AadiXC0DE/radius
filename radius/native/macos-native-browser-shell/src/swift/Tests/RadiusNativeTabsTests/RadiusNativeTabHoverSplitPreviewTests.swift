import AppKit
import XCTest
@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeTabHoverSplitPreviewTests: XCTestCase {
  private func raster(_ color: NSColor, title: String? = nil, width: CGFloat = 264, height: CGFloat = 168) throws -> String {
    let image = NSImage(size: .init(width: width, height: height), flipped: false) { rect in
      color.setFill()
      NSBezierPath(rect: rect).fill()
      if let title {
        NSColor(white: 1, alpha: 0.12).setFill()
        NSBezierPath(rect: .init(x: 0, y: rect.height - 18, width: rect.width, height: 18)).fill()
        (title as NSString).draw(at: .init(x: 10, y: rect.height - 39), withAttributes: [
          .font: NSFont.systemFont(ofSize: 12, weight: .semibold), .foregroundColor: NSColor.white,
        ])
        for row in 0..<4 {
          let y = rect.height - 52 - CGFloat(row * 14)
          guard y > 10 else { continue }
          NSColor(white: 1, alpha: 0.35).setFill()
          NSBezierPath(roundedRect: .init(x: 10, y: y, width: (rect.width - 20) * (row == 3 ? 0.65 : 1), height: 5), xRadius: 2, yRadius: 2).fill()
        }
      }
      return true
    }
    let bitmap = try XCTUnwrap(NSBitmapImageRep(data: try XCTUnwrap(image.tiffRepresentation)))
    return "data:image/png;base64," + (try XCTUnwrap(bitmap.representation(using: .png, properties: [:]))).base64EncodedString()
  }

  private func pane(_ id: Int, _ x: Double, _ y: Double, _ w: Double, _ h: Double, _ image: String?) -> RadiusNativeTabHoverPreviewPane {
    .init(tabId: id, title: "Page \(id)", rect: .init(x: x, y: y, width: w, height: h), previewDataUri: image)
  }

  private func request(_ panes: [RadiusNativeTabHoverPreviewPane], hovered: Int = 1) -> RadiusNativeTabHoverCardRequest {
    .init(anchorRect: .init(x: 20, y: 40, width: 240, height: 32), coordinateSpace: "view",
      title: "Page \(hovered)", url: "https://page\(hovered).test", host: "page\(hovered).test", faviconDataUri: nil,
      items: panes.map { .init(title: $0.title, url: "https://page\($0.tabId).test", host: "page\($0.tabId).test",
        symbolName: nil, hostIconName: nil, diffStats: nil) },
      pinned: false, showBookmarkAction: true, bookmarkFilled: false, placement: "right", previewPanes: panes)
  }

  private func imageView(_ card: NSView) -> NSView? {
    card.subviews.first { $0.accessibilityIdentifier() == "radius.tab-hover-card.preview-image" }
  }

  func testRasterCompositionPreservesNestedRatiosAndTopLeftOrigin() throws {
    let panes = try [pane(1, 0, 0, 0.25, 1, raster(.red)),
      pane(2, 0.25, 0, 0.75, 0.75, raster(.green)), pane(3, 0.25, 0.75, 0.75, 0.25, raster(.blue))]
    let image = try XCTUnwrap(RadiusNativeTabHoverSplitPreview.image(panes))
    XCTAssertEqual(image.width, 528); XCTAssertEqual(image.height, 336)
    let bitmap = NSBitmapImageRep(cgImage: image)
    for (x, y, expected) in [(50, 170, NSColor.red), (350, 100, .green), (350, 300, .blue)] {
      let actual = try XCTUnwrap(bitmap.colorAt(x: x, y: y)?.usingColorSpace(.sRGB))
      let expected = try XCTUnwrap(expected.usingColorSpace(.sRGB))
      XCTAssertEqual(actual.redComponent, expected.redComponent, accuracy: 0.03)
      XCTAssertEqual(actual.greenComponent, expected.greenComponent, accuracy: 0.03)
      XCTAssertEqual(actual.blueComponent, expected.blueComponent, accuracy: 0.03)
    }
    XCTAssertEqual(try XCTUnwrap(bitmap.colorAt(x: 132, y: 100)).alphaComponent, 0, accuracy: 0.01)
  }

  func testUnavailablePaneDoesNotExpandOrRepeatItsNeighborsImage() throws {
    let image = try XCTUnwrap(RadiusNativeTabHoverSplitPreview.image([
      pane(1, 0, 0, 0.5, 1, nil), pane(2, 0.5, 0, 0.5, 1, raster(.red)),
    ]))
    let bitmap = NSBitmapImageRep(cgImage: image)
    XCTAssertEqual(try XCTUnwrap(bitmap.colorAt(x: 100, y: 100)).alphaComponent, 0.18, accuracy: 0.01)
    XCTAssertEqual(try XCTUnwrap(bitmap.colorAt(x: 400, y: 100)).alphaComponent, 1, accuracy: 0.01)
    XCTAssertNil(RadiusNativeTabHoverSplitPreview.image([
      pane(1, 0, 0, 0.5, 1, nil), pane(2, 0.5, 0, 0.5, 1, nil),
    ]))
  }

  func testBridgeBoundsAndUpdateOmissionAreValidated() throws {
    let good = pane(1, 0, 0, 0.5, 1, try raster(.red))
    for invalid in [pane(2, -1, 0, 1, 1, nil), pane(2, 0.7, 0, 0.5, 1, nil),
      pane(2, 0, 0, 0, 1, nil), pane(2, 0, .nan, 1, 1, nil)] {
      XCTAssertNil(RadiusNativeTabHoverPreviewPane.validated([good, invalid]))
    }
    XCTAssertNil(RadiusNativeTabHoverPreviewPane.validated(Array(repeating: good, count: 33)))
    let panes = [good, pane(2, 0.5, 0, 0.5, 1, "https://remote.test/image.png")]
    let card = RadiusNativeTabHoverCardContentView(request: request(panes))
    func update(_ extra: [String: Any]) throws -> RadiusNativeTabHoverCardUpdate {
      let base: [String: Any] = ["title": "Page 1", "url": "https://page1.test", "host": "page1.test"]
      return try JSONDecoder().decode(RadiusNativeTabHoverCardUpdate.self,
        from: JSONSerialization.data(withJSONObject: base.merging(extra) { _, new in new }))
    }
    XCTAssertNotNil(imageView(card))
    card.apply(try update([:]))
    XCTAssertNotNil(imageView(card), "Metadata updates retain the composite")
    card.apply(try update(["previewPanes": NSNull()]))
    XCTAssertNil(imageView(card))
    let encoded = try JSONSerialization.jsonObject(with: JSONEncoder().encode(panes))
    card.apply(try update(["previewPanes": encoded]))
    XCTAssertNotNil(imageView(card), "Late composite arrives through the real decoded update")
    card.apply(try update(["url": "https://changed.test"]))
    XCTAssertNil(imageView(card), "Navigation cannot retain the previous split image")
    card.prepareForRemoval()
  }

  func testWholeSplitStaysIdenticalAcrossHoverTargetsAndPreservesFooterInLightAndDark() throws {
    let images = try [raster(NSColor(srgbRed: 0.13, green: 0.17, blue: 0.24, alpha: 1), title: "Left page"),
      raster(NSColor(srgbRed: 0.19, green: 0.26, blue: 0.22, alpha: 1), title: "Right page")]
    let layouts = [
      [pane(1, 0, 0, 0.5, 1, images[0]), pane(2, 0.5, 0, 0.5, 1, images[1])],
      [pane(1, 0, 0, 1, 0.4, images[0]), pane(2, 0, 0.4, 1, 0.6, images[1])],
      [pane(1, 0, 0, 0.3, 1, images[0]), pane(2, 0.3, 0, 0.7, 0.6, images[1]), pane(3, 0.3, 0.6, 0.7, 0.4, images[0])],
    ]
    for dark in [false, true] {
      for (index, layout) in layouts.enumerated() {
        // Native last-frame snapshots retain the actual pane's aspect ratio.
        let panes = try layout.map { pane in
          let color = pane.tabId == 2 ? NSColor(srgbRed: 0.19, green: 0.26, blue: 0.22, alpha: 1)
            : NSColor(srgbRed: 0.13, green: 0.17, blue: 0.24, alpha: 1)
          return RadiusNativeTabHoverPreviewPane(tabId: pane.tabId, title: pane.title, rect: pane.rect,
            previewDataUri: try raster(color, title: pane.title,
              width: 264 * pane.rect.width, height: 168 * pane.rect.height))
        }
        let card = RadiusNativeTabHoverCardContentView(request: request(panes))
        let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 296, height: card.frame.height + 32),
          styleMask: [.borderless], backing: .buffered, defer: true)
        window.isReleasedWhenClosed = false
        defer { card.prepareForRemoval(); window.close() }
        window.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
        let host = try XCTUnwrap(window.contentView)
        host.wantsLayer = true
        host.layer?.backgroundColor = (dark ? NSColor.darkGray : NSColor.lightGray).cgColor
        host.addSubview(card); card.frame.origin = .init(x: 16, y: 16)
        host.layoutSubtreeIfNeeded()
        let first = try XCTUnwrap(imageView(card)?.layer?.contents) as AnyObject
        let originalSize = card.frame.size
        for hovered in panes.map(\.tabId) {
          card.apply(request(panes, hovered: hovered))
          XCTAssertTrue((imageView(card)?.layer?.contents as AnyObject?) === first, "Changing hovered segment must reuse the same composite")
          XCTAssertEqual(card.frame.size, originalSize)
          XCTAssertEqual(imageView(card)?.accessibilityLabel(), "Preview of " + panes.map(\.title).joined(separator: ", "))
          XCTAssertEqual(card.debugActionButtonIDs, ["pin", "bookmark", "split"])
        }
        var clicked: [String] = []
        card.onButtonClick = { id, _ in clicked.append(id) }
        for button in card.subviews where button.accessibilityRole() == .button {
          XCTAssertTrue(card.bounds.contains(button.frame))
          XCTAssertTrue(button.accessibilityPerformPress())
        }
        XCTAssertEqual(clicked, ["pin", "bookmark", "split"])
        if let directory = ProcessInfo.processInfo.environment["RADIUS_HOVER_SPLIT_IMAGES"] {
          try FileManager.default.createDirectory(atPath: directory, withIntermediateDirectories: true)
          let bitmap = try XCTUnwrap(host.bitmapImageRepForCachingDisplay(in: host.bounds))
          host.cacheDisplay(in: host.bounds, to: bitmap)
          try XCTUnwrap(bitmap.representation(using: .png, properties: [:])).write(to:
            URL(fileURLWithPath: directory).appendingPathComponent("split-\(index)-\(dark ? "dark" : "light").png"))
        }
        XCTAssertFalse(window.isVisible)
      }
    }
  }
}
