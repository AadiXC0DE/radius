import AppKit
import XCTest
@testable import RadiusNativeTabs

@MainActor
final class RadiusNativePageCornerBackdropTests: XCTestCase {
  func testMaskMatchesRoundedPageAtFractionalBoundsAndBothBackingScales() {
    let bounds = CGRect(x: 0, y: 0, width: 1000, height: 700)
    for card in [CGRect(x: 6, y: 6, width: 988, height: 688),
      CGRect(x: 254.4, y: 6.3, width: 739.2, height: 687.3),
      CGRect(x: 6.6, y: 6.6, width: 600.8, height: 500.8)] {
      let mask = RadiusNativeWindowBackdropGeometry.path(bounds: bounds, card: card, chat: nil)
      let page = RadiusNativeBrowserCardPath.rounded(card, radius: RadiusNativePageCorners.radius)
      let hosted = CGRect(x: card.minX.rounded(), y: card.minY.rounded(),
        width: card.maxX.rounded() - card.minX.rounded(), height: card.maxY.rounded() - card.minY.rounded())
      let hostedPage = RadiusNativeBrowserCardPath.rounded(hosted, radius: RadiusNativePageCorners.radius)
      for scale in [1.0, 2.0] {
        for cornerX in [card.minX, card.maxX - 12] {
          for cornerY in [card.minY, card.maxY - 12] {
            for x in stride(from: 0.25, to: 12, by: 1 / scale) {
              for y in stride(from: 0.25, to: 12, by: 1 / scale) {
                let point = CGPoint(x: cornerX + x, y: cornerY + y)
                XCTAssertEqual(mask.contains(point), !page.contains(point) && !hostedPage.contains(point),
                  "Rounded mask mismatch at \(point), \(scale)x")
              }
            }
          }
        }
      }
    }
  }

  func testOverlappingChatAndInvalidGeometryNeverReenableProtectedPixels() {
    let bounds = CGRect(x: 0, y: 0, width: 900, height: 600)
    let card = bounds.insetBy(dx: 6, dy: 6)
    let chat = CGRect(x: 700, y: 0, width: 200, height: 600)
    let mask = RadiusNativeWindowBackdropGeometry.path(bounds: bounds, card: card, chat: chat)
    XCTAssertFalse(mask.contains(.init(x: card.maxX - 1, y: card.minY + 1)))
    XCTAssertFalse(mask.contains(.init(x: 800, y: 300)))
    XCTAssertTrue(mask.contains(.init(x: card.minX + 1, y: card.minY + 1)))
    XCTAssertTrue(RadiusNativeWindowBackdropGeometry.path(bounds: bounds, card: card, chat: chat, hidden: true).isEmpty)
    for invalid in [CGRect(x: CGFloat.nan, y: 0, width: 100, height: 100),
      CGRect(x: 0, y: 0, width: CGFloat.infinity, height: 100)] {
      XCTAssertTrue(RadiusNativeWindowBackdropGeometry.path(bounds: bounds, card: invalid, chat: nil).isEmpty)
    }
  }

  func testRenderedCornerHasContinuousGlassInLightAndDarkAtBothScales() throws {
    // Deterministic native mask composition, not a WindowServer blur capture.
    // The gray underlay makes a missing glass corner visible as a square slab.
    let bounds = CGRect(x: 0, y: 0, width: 320, height: 180)
    let card = bounds.insetBy(dx: 6, dy: 6)
    let page = RadiusNativeBrowserCardPath.rounded(card, radius: RadiusNativePageCorners.radius)
    let fixed = RadiusNativeWindowBackdropGeometry.path(bounds: bounds, card: card, chat: nil)
    let before = CGMutablePath()
    before.addRects(RadiusNativeBrowserCardChromePlan.regions(in: bounds, excluding: [card]))
    for dark in [false, true] {
      for scale in [1, 2] {
        for (name, mask) in [("before", before as CGPath), ("after", fixed)] {
          let bitmap = try XCTUnwrap(NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: 320 * scale,
            pixelsHigh: 180 * scale, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true,
            isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0))
          bitmap.size = bounds.size
          let graphics = try XCTUnwrap(NSGraphicsContext(bitmapImageRep: bitmap))
          let context = graphics.cgContext
          // NSGraphicsContext already applies the bitmap's point-to-pixel scale.
          context.setFillColor(NSColor(calibratedWhite: dark ? 0.25 : 0.84, alpha: 1).cgColor)
          context.fill(bounds)
          context.addPath(mask)
          context.setFillColor(NSColor(calibratedRed: dark ? 0.15 : 0.76,
            green: dark ? 0.17 : 0.80, blue: dark ? 0.22 : 0.89, alpha: 1).cgColor)
          context.fillPath()
          context.addPath(page)
          context.setFillColor(NSColor(calibratedWhite: dark ? 0.10 : 0.98, alpha: 1).cgColor)
          context.fillPath()
          let edge = try XCTUnwrap(bitmap.colorAt(x: 2 * scale, y: 8 * scale)?.usingColorSpace(.deviceRGB))
          let corner = try XCTUnwrap(bitmap.colorAt(x: 7 * scale, y: 7 * scale)?.usingColorSpace(.deviceRGB))
          if name == "after" {
            XCTAssertEqual(corner.redComponent, edge.redComponent, accuracy: 1 / 255)
            XCTAssertEqual(corner.greenComponent, edge.greenComponent, accuracy: 1 / 255)
            XCTAssertEqual(corner.blueComponent, edge.blueComponent, accuracy: 1 / 255)
          } else {
            XCTAssertGreaterThan(abs(corner.blueComponent - edge.blueComponent), 0.02)
          }
          if let directory = ProcessInfo.processInfo.environment["RADIUS_PAGE_CORNER_IMAGES"] {
            try XCTUnwrap(bitmap.representation(using: .png, properties: [:])).write(to:
              URL(fileURLWithPath: directory).appendingPathComponent("\(name)-\(dark ? "dark" : "light")-\(scale)x.png"))
          }
        }
      }
    }
  }

  func testGlassReachesEveryExposedPageCornerWithoutCoveringThePage() throws {
    for dark in [false, true] {
      let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 900, height: 600),
        styleMask: [.borderless], backing: .buffered, defer: false)
      window.isReleasedWhenClosed = false
      defer { window.close() }
      let source = NSView(frame: window.contentView!.bounds)
      window.contentView!.addSubview(source)
      let suite = "PageCornerBackdrop.\(UUID().uuidString)"
      let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
      defer { defaults.removePersistentDomain(forName: suite) }
      var geometry: RadiusNativeBrowserGeometry?
      let controller = RadiusNativeBrowserShellController(sourceView: source,
        state: .init(shellId: "corner-bleed", dark: dark, activeTabId: 1,
          singlePaneLayout: .init(enabled: true, targetWebContentsId: 1),
          tabs: [.init(tabId: 1, title: "Page", url: "https://example.test", active: true)]),
        intentHandler: { _ in }, geometryHandler: { geometry = $0 },
        sidebarPreferenceStore: .init(defaults: defaults), chatPanelPreferenceStore: .init(defaults: defaults))
      controller.debugSetReducedMotion(true)
      XCTAssertTrue(controller.attach())
      defer { controller.detach() }
      let root = try XCTUnwrap(window.contentView!.subviews.first { $0 !== source })
      let backdrop = try XCTUnwrap(root.subviews.compactMap { $0 as? RadiusNativeWindowBackdropView }.first)
      for collapsed in [false, true] {
        if collapsed { XCTAssertTrue(controller.requestSidebarToggleFromShortcut()) }
        let card = try XCTUnwrap(geometry?.browserCardFrame?.cgRect)
        let mask = try XCTUnwrap((backdrop.layer?.mask as? CAShapeLayer)?.path)
        for x in [card.minX + 1, card.maxX - 1] {
          for y in [card.minY + 1, card.maxY - 1] {
            XCTAssertTrue(mask.contains(.init(x: x, y: y)), "Glass must fill the transparent rounded cutout, not leave a square hole")
          }
        }
        for point in [CGPoint(x: card.midX, y: card.midY),
          .init(x: card.minX + 10, y: card.minY + 1), .init(x: card.maxX - 1, y: card.midY)] {
          XCTAssertFalse(mask.contains(point), "Never tint opaque web content")
        }
      }
      XCTAssertFalse(window.isVisible, "Fixture must not activate the user's desktop")
    }
  }

  func testCornerCoverageWaitsForExactNativeReceiptAndRevokesDuringResize() throws {
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 900, height: 600),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    defer { window.close() }
    let source = NSView(frame: window.contentView!.bounds)
    window.contentView!.addSubview(source)
    var latest: RadiusNativeBrowserGeometry?
    let controller = RadiusNativeBrowserShellController(sourceView: source,
      state: .init(shellId: "corner-receipt", activeTabId: 1,
        singlePaneLayout: .init(enabled: true, targetWebContentsId: 1),
        tabs: [.init(tabId: 1, title: "Page", url: "https://example.test", active: true)]),
      intentDelivery: .native({ _, _ in }), geometryHandler: { latest = $0 })
    controller.debugSetReducedMotion(true)
    XCTAssertTrue(controller.attach())
    defer { controller.detach() }
    let root = try XCTUnwrap(window.contentView!.subviews.first { $0 !== source })
    let backdrop = try XCTUnwrap(root.subviews.compactMap { $0 as? RadiusNativeWindowBackdropView }.first)
    func paintsCorner() throws -> Bool {
      let card = try XCTUnwrap(latest?.browserCardFrame?.cgRect)
      return (backdrop.layer?.mask as? CAShapeLayer)?.path?.contains(.init(x: card.maxX - 1, y: card.minY + 1)) == true
    }
    let first = try XCTUnwrap(latest)
    XCTAssertFalse(try paintsCorner())
    controller.acknowledgeBrowserCardGeometry(first, succeeded: true)
    XCTAssertTrue(try paintsCorner())
    window.setContentSize(.init(width: 1000, height: 650))
    window.contentView?.layoutSubtreeIfNeeded()
    let resized = try XCTUnwrap(latest)
    XCTAssertNotEqual(first.sequence, resized.sequence)
    XCTAssertFalse(try paintsCorner())
    controller.acknowledgeBrowserCardGeometry(first, succeeded: true)
    XCTAssertFalse(try paintsCorner(), "Stale receipt cannot paint over the newly placed guest")
    controller.acknowledgeBrowserCardGeometry(resized, succeeded: true)
    XCTAssertTrue(try paintsCorner())
    XCTAssertFalse(window.isVisible)
  }
}
