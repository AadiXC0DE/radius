import AppKit
import XCTest
@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeTabHoverCardGlassTests: XCTestCase {
  private func request(count: Int = 1) throws -> RadiusNativeTabHoverCardRequest {
    let data = try JSONSerialization.data(withJSONObject: [
      "anchorRect": ["x": 20, "y": 40, "width": 180, "height": 32],
      "items": Array(repeating: ["title": "what is the meaning of life - Google Search",
        "url": "https://www.google.com", "host": "www.google.com"], count: count),
      "placement": "right",
    ])
    return try JSONDecoder().decode(RadiusNativeTabHoverCardRequest.self, from: data)
  }

  private func material(_ card: NSView) throws -> RadiusNativeGlassEffectView {
    try XCTUnwrap(card.subviews.first as? RadiusNativeGlassEffectView)
  }

  func testHoverCardUsesOneUncoveredNativeGlassMaterial() throws {
    let card = RadiusNativeTabHoverCardContentView(request: try request())
    for dark in [false, true, false] {
      card.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
      card.layoutSubtreeIfNeeded()
      let glass = try material(card)
      XCTAssertEqual(card.subviews.filter { $0 is RadiusNativeGlassEffectView }.count, 1)
      XCTAssertFalse(card.subviews.contains { $0 is RadiusNativeTabSelectionSurface },
        "Painted selection fills must not cover the live backdrop")
      XCTAssertEqual(glass.appearance?.name, dark ? .darkAqua : .aqua)
      XCTAssertEqual(glass.cornerRadius, RadiusNativeTabHoverCardPresentation.cornerRadius)
      XCTAssertEqual(glass.frame, card.bounds)
      XCTAssertEqual(card.layer?.backgroundColor?.alpha ?? 0, 0)
      if #available(macOS 26.0, *) {
        let native = try XCTUnwrap(glass.effectView as? NSGlassEffectView)
        XCTAssertEqual(native.style, .regular)
        XCTAssertNil(native.tintColor)
      }
      XCTAssertFalse((card.accessibilityChildren() as? [NSView] ?? []).contains { $0 === glass })
      XCTAssertNil(glass.hitTest(.init(x: 20, y: 20)))
    }
  }

  func testUpdatesAndAppearanceChangesReuseGlassWithoutLosingActions() throws {
    let card = RadiusNativeTabHoverCardContentView(request: try request())
    let glass = try material(card)
    let effect = glass.effectView
    var clicked: [String] = []
    card.onButtonClick = { id, _ in clicked.append(id) }
    for count in [1, 3, 32, 1] {
      card.apply(try request(count: count))
      card.layoutSubtreeIfNeeded()
      XCTAssertTrue(try material(card) === glass)
      XCTAssertTrue(glass.effectView === effect)
      XCTAssertEqual(glass.frame, card.bounds)
      XCTAssertEqual(card.debugActionButtonIDs, ["pin", "bookmark", "split"])
      let controls = card.subviews.filter { $0.accessibilityRole() == .button }
      XCTAssertEqual(controls.count, 3)
      let ids = controls.map(ObjectIdentifier.init)
      card.appearance = NSAppearance(named: count == 3 ? .darkAqua : .aqua)
      XCTAssertEqual(card.subviews.filter { $0.accessibilityRole() == .button }.map(ObjectIdentifier.init), ids)
      for control in controls {
        XCTAssertTrue(card.bounds.contains(control.frame))
        XCTAssertTrue(control.accessibilityPerformPress())
      }
    }
    XCTAssertEqual(clicked, Array(repeating: ["pin", "bookmark", "split"], count: 4).flatMap { $0 })
    card.prepareForRemoval()
  }

  func testAccessibilityProducesSolidReadableGlassWithoutReplacingIt() throws {
    let card = RadiusNativeTabHoverCardContentView(request: try request())
    let glass = try material(card)
    for dark in [false, true] {
      card.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
      for (reduced, contrast) in [(true, false), (false, true), (true, true), (false, false)] {
        glass.applyEnvironment(reduceTransparency: reduced, increaseContrast: contrast)
        XCTAssertEqual(glass.usesOpaqueFallback, reduced || contrast)
        XCTAssertEqual(glass.effectView.isHidden, reduced || contrast)
        let fallback = try XCTUnwrap(glass.subviews.last)
        XCTAssertEqual(fallback.isHidden, !(reduced || contrast))
        XCTAssertEqual(fallback.layer?.backgroundColor?.alpha, 1)
      }
      XCTAssertTrue(try material(card) === glass)
    }
  }

  func testAttachedCardKeepsItsLabelsAndPointerTargetsInBothAppearances() throws {
    for dark in [false, true] {
      let card = RadiusNativeTabHoverCardContentView(request: try request())
      defer { card.prepareForRemoval() }
      let size = CGSize(width: card.bounds.width + 32, height: card.bounds.height + 32)
      let window = NSWindow(contentRect: .init(origin: .zero, size: size),
        styleMask: [.borderless], backing: .buffered, defer: true)
      window.isReleasedWhenClosed = false
      window.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
      defer { window.close() }
      let host = try XCTUnwrap(window.contentView)
      host.wantsLayer = true
      host.layer?.backgroundColor = (dark
        ? NSColor(srgbRed: 0.14, green: 0.12, blue: 0.19, alpha: 1)
        : NSColor(srgbRed: 0.84, green: 0.82, blue: 0.89, alpha: 1)).cgColor
      card.frame.origin = .init(x: 16, y: 16)
      host.addSubview(card)
      host.layoutSubtreeIfNeeded()
      let labels = card.subviews.compactMap { $0 as? NSTextField }
      XCTAssertEqual(labels.map(\.stringValue), [
        "what is the meaning of life - Google Search", "www.google.com",
      ])
      XCTAssertTrue(labels.allSatisfy { card.bounds.contains($0.frame) })
      let subtitle = try XCTUnwrap(labels.last)
      XCTAssertEqual(subtitle.textColor, .secondaryLabelColor,
        "Subtitle and branch icons must adapt when the card inherits a new appearance")
      for control in card.subviews where control.accessibilityRole() == .button {
        let point = host.convert(.init(x: control.frame.midX, y: control.frame.midY), from: card)
        let hit = try XCTUnwrap(host.hitTest(point))
        XCTAssertTrue(hit === control || hit.isDescendant(of: control))
        let icon = try XCTUnwrap(control.subviews.compactMap { $0 as? NSImageView }.first)
        if dark {
          XCTAssertEqual(icon.contentTintColor, NSColor.white.withAlphaComponent(0.76),
            "Attaching to a dark window must update icons without waiting for hover")
        }
      }
      if let directory = ProcessInfo.processInfo.environment["RADIUS_HOVER_CARD_GLASS_IMAGES"] {
        try FileManager.default.createDirectory(atPath: directory, withIntermediateDirectories: true)
        for scale in [1, 2] {
          let bitmap = try XCTUnwrap(NSBitmapImageRep(bitmapDataPlanes: nil,
            pixelsWide: Int(size.width) * scale, pixelsHigh: Int(size.height) * scale,
            bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
            colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0))
          bitmap.size = size
          // Only test-owned views are captured. An unshown window cannot prove live backdrop blur.
          host.cacheDisplay(in: host.bounds, to: bitmap)
          try XCTUnwrap(bitmap.representation(using: .png, properties: [:])).write(to:
            URL(fileURLWithPath: directory).appendingPathComponent(
              "hover-card-\(dark ? "dark" : "light")-\(scale)x.png"))
        }
      }
      XCTAssertFalse(window.isVisible)
    }
  }
}
