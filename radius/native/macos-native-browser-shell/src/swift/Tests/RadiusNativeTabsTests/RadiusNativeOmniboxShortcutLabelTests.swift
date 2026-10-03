import AppKit
import CoreText
import XCTest
@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeOmniboxShortcutLabelTests: XCTestCase {
  private final class BackingWindow: NSWindow {
    var scale: CGFloat = 1
    override var backingScaleFactor: CGFloat { scale }
  }

  private let samples = ["⌘W", "⌘I", "⇧⌘T", "⇧⌘]", "⇧⌘[", "⌘D", "⌘,", "⌘0", "⌘+",
    "⌃⌥⇧⌘D", "⌥⌘↓", "⌥⌘↑", "F1", "F12", "Space", "⌃`", "⌘é", "⌘Å", "⌘中",
    "Hold ⌘ to split", "Split right"]

  private func label(_ text: String) -> RadiusNativeOmniboxShortcutLabel {
    let label = RadiusNativeOmniboxShortcutLabel(labelWithString: "")
    label.font = .systemFont(ofSize: 13)
    label.update(text: text, color: .white)
    label.frame = .init(x: 0, y: 0,
      width: RadiusNativeOmniboxShortcutMetrics.width(for: label.contentWidth), height: 24)
    return label
  }

  func testVisibleGlyphsHaveBalancedPaddingAtBothPixelDensities() throws {
    for text in samples {
      let label = label(text)
      let layout = try XCTUnwrap(label.visibleLayout(in: label.bounds), text)
      XCTAssertEqual(label.contentWidth, ceil(layout.ink.width))
      XCTAssertGreaterThan(layout.ink.width, 0, text)
      for scale: CGFloat in [1, 2] {
        let ink = layout.renderedInk(in: label.bounds, scale: scale)
        XCTAssertEqual(ink.midX, label.bounds.midX, accuracy: 0.5 / scale, text)
        XCTAssertEqual(ink.midY, label.bounds.midY, accuracy: 0.5 / scale, text)
        XCTAssertGreaterThanOrEqual(ink.minX, 8 - 0.5 / scale, text)
        XCTAssertGreaterThanOrEqual(label.bounds.maxX - ink.maxX, 8 - 0.5 / scale, text)
        let baseline = layout.baseline(in: label.bounds, scale: scale)
        XCTAssertEqual(baseline.x * scale, (baseline.x * scale).rounded())
        XCTAssertEqual(baseline.y * scale, (baseline.y * scale).rounded())
      }
    }
  }

  func testBadgeWidthUsesInkNotTextFieldInsetsOrCharacterCount() throws {
    let font = NSFont.systemFont(ofSize: 13)
    for text in samples {
      let label = label(text)
      XCTAssertEqual(label.contentWidth, RadiusNativeOmniboxShortcutLabel.measuredWidth(text, font: font))
      XCTAssertEqual(label.frame.width, RadiusNativeOmniboxShortcutMetrics.width(for: label.contentWidth))
      XCTAssertEqual(label.frame.width.truncatingRemainder(dividingBy: 2), 0)
      XCTAssertLessThan(label.contentWidth, try XCTUnwrap(label.cell).cellSize.width,
        "Native field-cell padding must not inflate \(text)")
    }
    XCTAssertLessThan(label("⌘I").frame.width, label("⌘W").frame.width)
    XCTAssertEqual(label("⇧⌘[").frame.width, label("⇧⌘]").frame.width)
    XCTAssertLessThan(label("Split right").frame.width, label("Hold ⌘ to split").frame.width)
    XCTAssertEqual(label("I").frame.width, 24, "A single narrow key still has a square minimum keycap")
  }

  func testActualRasterizedTextIsCenteredAndNeverTouchesTheChipEdges() throws {
    let window = BackingWindow(contentRect: .init(x: 0, y: 0, width: 400, height: 100),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    defer { window.close() }
    for scale in [1, 2] {
      window.scale = CGFloat(scale)
      for text in samples {
        let label = label(text)
        window.contentView?.addSubview(label)
        defer { label.removeFromSuperview() }
        let width = Int(label.bounds.width) * scale, height = 24 * scale
        let context = try XCTUnwrap(CGContext(data: nil, width: width, height: height,
          bitsPerComponent: 8, bytesPerRow: width * 4, space: CGColorSpaceCreateDeviceRGB(),
          bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue | CGBitmapInfo.byteOrder32Big.rawValue))
        context.scaleBy(x: CGFloat(scale), y: CGFloat(scale))
        context.translateBy(x: 0, y: 24)
        context.scaleBy(x: 1, y: -1)
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(cgContext: context, flipped: true)
        label.draw(label.bounds)
        NSGraphicsContext.restoreGraphicsState()
        let pixels = try XCTUnwrap(context.data).bindMemory(to: UInt8.self, capacity: width * height * 4)
        var minX = width, maxX = -1, minY = height, maxY = -1
        for y in 0..<height {
          for x in 0..<width where pixels[(y * width + x) * 4 + 3] > 20 {
            minX = min(minX, x); maxX = max(maxX, x)
            minY = min(minY, y); maxY = max(maxY, y)
          }
        }
        XCTAssertGreaterThanOrEqual(maxX, minX, "\(text) must actually render")
        XCTAssertEqual(Double(minX + maxX + 1) / 2, Double(width) / 2, accuracy: 1, "\(text), \(scale)x")
        XCTAssertEqual(Double(minY + maxY + 1) / 2, Double(height) / 2, accuracy: 1, "\(text), \(scale)x")
        XCTAssertGreaterThanOrEqual(minX, 7 * scale, text)
        XCTAssertLessThanOrEqual(maxX + 1, width - 7 * scale, text)
        XCTAssertGreaterThan(minY, 0, text)
        XCTAssertLessThan(maxY + 1, height, text)
      }
    }
    XCTAssertFalse(window.isVisible)
  }

  func testNarrowChipsTruncateInsideTheirPaddingAndReusedLabelsRecover() throws {
    let label = label("A very long custom shortcut with ⌃⌥⇧⌘F12")
    for width: CGFloat in [32, 48, 72] {
      label.frame.size.width = width
      let layout = try XCTUnwrap(label.visibleLayout(in: label.bounds))
      XCTAssertLessThanOrEqual(layout.ink.width, width - 16)
      XCTAssertEqual(layout.renderedInk(in: label.bounds, scale: 2).midX, width / 2, accuracy: 0.25)
    }
    label.update(text: "", color: .black)
    XCTAssertEqual(label.contentWidth, 0)
    XCTAssertNil(label.visibleLayout(in: label.bounds))
    label.update(text: "⌘W", color: .black)
    XCTAssertNotNil(label.visibleLayout(in: label.bounds))
    XCTAssertNil(label.hitTest(.zero))
    XCTAssertFalse(label.acceptsFirstResponder)
  }
}
