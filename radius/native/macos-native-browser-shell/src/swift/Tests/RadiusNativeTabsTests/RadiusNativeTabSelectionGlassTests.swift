import AppKit
import XCTest
@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeTabSelectionGlassTests: XCTestCase {
  private final class PreviewView: NSView {
    override var isFlipped: Bool { true }
  }
  private func item(active: Bool = true, grouped: Bool = false,
    pinned: Bool = false, split: Bool = false) -> RadiusTabPresentationItem {
    .init(id: "selection", kind: pinned ? .pinnedTab : .tab,
      tabIds: split ? [1, 2] : [1], groupId: grouped ? "project" : nil,
      title: "New Chat", active: active, pinned: pinned, collapsed: false,
      segments: split ? [1, 2].map { id in
        .init(id: "cell-\(id)", tabId: id, title: id == 1 ? "New Chat" : "Home",
          active: active && id == 1, loading: false, audible: false, muted: false, favicons: [])
      } : [], frame: .init(x: 0, y: 0, width: pinned ? 56 : 280, height: 34))
  }

  private func surface(_ row: RadiusNativeTabRowView) throws -> NSView {
    try XCTUnwrap(row.subviews.first { $0.identifier?.rawValue == "radius.tab.selection-surface" })
  }

  func testSelectedRowsShareOneTranslucentRaisedSurfaceWithoutChangingLayout() throws {
    for dark in [false, true] {
      for kind in 0..<4 {
        let row = RadiusNativeTabRowView(item: item(grouped: kind == 1, pinned: kind == 2, split: kind == 3))
        row.dark = dark
        row.layoutSubtreeIfNeeded()
        let background = try surface(row)
        let gradients = (background.layer?.sublayers ?? []).compactMap { $0 as? CAGradientLayer }
        XCTAssertEqual(gradients.count, 2, "One translucent fill and one fine edge highlight")
        let fill = try XCTUnwrap(gradients.first)
        let colors = try XCTUnwrap(fill.colors as? [CGColor])
        XCTAssertEqual(colors.count, 3)
        XCTAssertTrue(colors.allSatisfy { $0.alpha > 0.4 && $0.alpha < 0.9 })
        XCTAssertNotEqual(colors.first, colors.last)
        XCTAssertEqual(background.layer?.backgroundColor?.alpha ?? 0, 0,
          "No solid backing may hide the theme-tinted glass")
        XCTAssertEqual(background.frame, row.bounds)
        XCTAssertFalse(background.layer?.masksToBounds ?? true)
        XCTAssertNil(background.hitTest(.init(x: 20, y: 17)))
        XCTAssertFalse(background.isAccessibilityElement())
        XCTAssertTrue(row.isAccessibilitySelected())
        XCTAssertTrue(row.layer?.animationKeys()?.isEmpty ?? true)
      }
    }
  }

  func testDeselectionRemovesTheBubbleAndReselectionReusesItsLayers() throws {
    let row = RadiusNativeTabRowView(item: item())
    row.layoutSubtreeIfNeeded()
    let background = try surface(row)
    let layers = try XCTUnwrap(background.layer?.sublayers)
    let frame = row.frame
    row.item = item(active: false)
    row.layoutSubtreeIfNeeded()
    XCTAssertTrue(layers.allSatisfy(\.isHidden))
    XCTAssertEqual(background.alphaValue, 0)
    row.item = item()
    row.layoutSubtreeIfNeeded()
    XCTAssertEqual(row.frame, frame)
    XCTAssertTrue(try surface(row) === background)
    XCTAssertEqual(background.layer?.sublayers, layers)
    XCTAssertTrue(layers.allSatisfy { !$0.isHidden })
    XCTAssertEqual(background.alphaValue, 1)
  }

  func testDragGhostKeepsTheSameBubbleAndCornerGeometry() throws {
    let sourceItem = item(grouped: true)
    let row = RadiusNativeTabRowView(item: sourceItem)
    let ghost = RadiusNativeTabRowView(item: RadiusTabDragPresentationBuilder.make(source: sourceItem).ghostItem)
    ghost.setDraggingPresentation(true)
    row.layoutSubtreeIfNeeded()
    ghost.layoutSubtreeIfNeeded()
    let source = try surface(row), target = try surface(ghost)
    XCTAssertEqual(source.frame, target.frame)
    let sourceFill = try XCTUnwrap(source.layer?.sublayers?.compactMap { $0 as? CAGradientLayer }.first)
    let targetFill = try XCTUnwrap(target.layer?.sublayers?.compactMap { $0 as? CAGradientLayer }.first)
    XCTAssertEqual(sourceFill.colors as? [CGColor], targetFill.colors as? [CGColor])
    XCTAssertEqual(sourceFill.cornerRadius, targetFill.cornerRadius)
  }

  func testAccessibilityUsesAnOpaqueFillAndRestoresGlassWithoutRebuilding() throws {
    for dark in [false, true] {
      let row = RadiusNativeTabRowView(item: item())
      row.dark = dark
      row.layoutSubtreeIfNeeded()
      let background = try XCTUnwrap(try surface(row) as? RadiusNativeTabSelectionSurface)
      let layers = try XCTUnwrap(background.layer?.sublayers)
      let fill = try XCTUnwrap(layers.compactMap { $0 as? CAGradientLayer }.first)
      let rim = try XCTUnwrap(layers.compactMap { $0 as? CAGradientLayer }.last)
      for (reduceTransparency, increaseContrast) in [(true, false), (false, true), (true, true)] {
        background.applyEnvironment(reduceTransparency: reduceTransparency, increaseContrast: increaseContrast)
        XCTAssertTrue(try XCTUnwrap(fill.colors as? [CGColor]).allSatisfy { $0.alpha == 1 })
        if increaseContrast {
          XCTAssertTrue(try XCTUnwrap(rim.colors as? [CGColor]).allSatisfy { $0.alpha == 0.65 })
        }
      }
      background.applyEnvironment(reduceTransparency: false, increaseContrast: false)
      XCTAssertTrue(try XCTUnwrap(fill.colors as? [CGColor]).allSatisfy { $0.alpha < 0.9 })
      XCTAssertEqual(background.layer?.sublayers, layers)
      XCTAssertTrue(layers.allSatisfy { $0.animationKeys()?.isEmpty ?? true })
    }
  }

  func testRenderedSurfaceRetainsTheThemeUnderneathAtBothScales() throws {
    for dark in [false, true] {
      for scale in [1, 2] {
        let row = RadiusNativeTabRowView(item: item())
        row.dark = dark
        row.layoutSubtreeIfNeeded()
        let surface = try surface(row)
        let bitmap = try XCTUnwrap(NSBitmapImageRep(bitmapDataPlanes: nil,
          pixelsWide: 320 * scale, pixelsHigh: 90 * scale, bitsPerSample: 8,
          samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
          colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0))
        bitmap.size = .init(width: 320, height: 90)
        let graphics = try XCTUnwrap(NSGraphicsContext(bitmapImageRep: bitmap))
        let context = graphics.cgContext
        context.translateBy(x: 0, y: 90)
        context.scaleBy(x: 1, y: -1)
        let left = dark ? NSColor(srgbRed: 0.13, green: 0.10, blue: 0.20, alpha: 1)
          : NSColor(srgbRed: 0.80, green: 0.77, blue: 0.88, alpha: 1)
        let right = dark ? NSColor(srgbRed: 0.12, green: 0.18, blue: 0.14, alpha: 1)
          : NSColor(srgbRed: 0.76, green: 0.85, blue: 0.79, alpha: 1)
        context.setFillColor(left.cgColor)
        context.fill(.init(x: 0, y: 0, width: 160, height: 90))
        context.setFillColor(right.cgColor)
        context.fill(.init(x: 160, y: 0, width: 160, height: 90))
        context.saveGState()
        context.translateBy(x: 20, y: 28)
        surface.layer?.render(in: context)
        context.restoreGState()
        func pixel(_ x: Int, _ y: Int) throws -> NSColor {
          try XCTUnwrap(bitmap.colorAt(x: x * scale, y: y * scale)?.usingColorSpace(.deviceRGB))
        }
        let l = try pixel(80, 45), r = try pixel(240, 45)
        XCTAssertGreaterThan(abs(l.greenComponent - r.greenComponent), 0.01,
          "The selected surface must not flatten the underlying theme into opaque white/gray")
        let top = try pixel(80, 30), middle = try pixel(80, 45)
        XCTAssertGreaterThan(top.redComponent, middle.redComponent,
          "The top catches light so selection reads as a raised bubble")
        if let directory = ProcessInfo.processInfo.environment["RADIUS_TAB_GLASS_IMAGES"] {
          try FileManager.default.createDirectory(atPath: directory, withIntermediateDirectories: true)
          try XCTUnwrap(bitmap.representation(using: .png, properties: [:])).write(to:
            URL(fileURLWithPath: directory).appendingPathComponent("selection-\(dark ? "dark" : "light")-\(scale)x.png"))
        }
      }
    }
  }

  func testRealRowsKeepTextAndHitTargetsInAnUnshownWindow() throws {
    for dark in [false, true] {
      let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 320, height: 120),
        styleMask: [.borderless], backing: .buffered, defer: false)
      window.isReleasedWhenClosed = false
      defer { window.close() }
      let host = PreviewView(frame: .init(x: 0, y: 0, width: 320, height: 120))
      host.wantsLayer = true
      host.layer?.backgroundColor = (dark
        ? NSColor(srgbRed: 0.14, green: 0.12, blue: 0.19, alpha: 1)
        : NSColor(srgbRed: 0.84, green: 0.82, blue: 0.89, alpha: 1)).cgColor
      host.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
      window.contentView = host
      for (index, active) in [true, false].enumerated() {
        let row = RadiusNativeTabRowView(item: item(active: active, grouped: true))
        row.dark = dark
        row.motionConfiguration = row.motionConfiguration.respectingReducedMotion(true)
        row.frame.origin = .init(x: 20, y: 20 + 46 * index)
        host.addSubview(row)
        host.layoutSubtreeIfNeeded()
        XCTAssertTrue(row.hitTest(.init(x: 100, y: row.frame.midY)) === row)
        XCTAssertEqual(row.accessibilityLabel(), "New Chat")
        XCTAssertEqual(row.isAccessibilitySelected(), active)
        XCTAssertFalse(try surface(row).layer?.masksToBounds ?? true)
      }
      if let directory = ProcessInfo.processInfo.environment["RADIUS_TAB_GLASS_IMAGES"] {
        let bitmap = try XCTUnwrap(NSBitmapImageRep(bitmapDataPlanes: nil,
          pixelsWide: 640, pixelsHigh: 240, bitsPerSample: 8, samplesPerPixel: 4,
          hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0))
        bitmap.size = host.bounds.size
        host.cacheDisplay(in: host.bounds, to: bitmap)
        try FileManager.default.createDirectory(atPath: directory, withIntermediateDirectories: true)
        try XCTUnwrap(bitmap.representation(using: .png, properties: [:])).write(to:
          URL(fileURLWithPath: directory).appendingPathComponent("rows-\(dark ? "dark" : "light")-2x.png"))
      }
      XCTAssertFalse(window.isVisible)
    }
  }
}
