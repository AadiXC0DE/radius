import AppKit
import XCTest
@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeSpaceFooterAlignmentTests: XCTestCase {
  private final class Canvas: NSView {
    var dark = false
    override func draw(_ dirtyRect: NSRect) {
      NSColor(calibratedWhite: dark ? 0.18 : 0.92, alpha: 1).setFill()
      bounds.fill()
    }
  }

  func testPlusCanvasIsExactlyCenteredThroughHoverPressAndDraftStates() throws {
    let plus = RadiusNativeAddSpaceButton(frame: .init(x: 0, y: 0, width: 32, height: 32))
    for draft in [false, true] { for pressed in [false, true] {
      plus.update(dark: false, creatingSpace: draft, accent: .controlAccentColor, enabled: true)
      plus.highlight(pressed)
      let cell = try XCTUnwrap(plus.cell as? NSButtonCell)
      for bounds in [plus.bounds, CGRect(x: 1.5, y: 2.5, width: 32, height: 32)] {
        let glyph = cell.imageRect(forBounds: bounds)
        XCTAssertEqual(glyph.midX, bounds.midX, accuracy: 0.001)
        XCTAssertEqual(glyph.midY, bounds.midY, accuracy: 0.001)
      }
    } }
  }

  func testVisiblePlusInkIsCenteredAtOneAndTwoTimesResolution() throws {
    for dark in [false, true] {
      let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 80, height: 80),
        styleMask: [.borderless], backing: .buffered, defer: false)
      window.isReleasedWhenClosed = false
      defer { window.close() }
      let canvas = Canvas(frame: .init(x: 0, y: 0, width: 80, height: 80))
      canvas.dark = dark
      canvas.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
      window.contentView = canvas
      let plus = RadiusNativeAddSpaceButton(frame: .init(x: 24, y: 24, width: 32, height: 32))
      canvas.addSubview(plus)
      for draft in [false, true] { for hovered in [false, true] { for pressed in [false, true] {
        plus.update(dark: dark, creatingSpace: draft, accent: .controlAccentColor, enabled: true)
        if hovered { plus.mouseEntered(with: NSEvent()) } else { plus.mouseExited(with: NSEvent()) }
        plus.highlight(pressed)
        plus.contentTintColor = dark ? .white : .black
        canvas.layoutSubtreeIfNeeded()
        for scale in [1, 2] {
          let bitmap = try XCTUnwrap(NSBitmapImageRep(bitmapDataPlanes: nil,
            pixelsWide: 32 * scale, pixelsHigh: 32 * scale,
            bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
            colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0))
          bitmap.size = plus.bounds.size
          canvas.cacheDisplay(in: plus.convert(plus.bounds, to: canvas), to: bitmap)
          var ink = CGRect.null
          for y in 0..<bitmap.pixelsHigh { for x in 0..<bitmap.pixelsWide {
            let color = try XCTUnwrap(bitmap.colorAt(x: x, y: y)?.usingColorSpace(.deviceRGB))
            if color.alphaComponent > 0.5 && (dark ? color.redComponent > 0.6 : color.redComponent < 0.4) {
              ink = ink.union(CGRect(x: x, y: y, width: 1, height: 1))
            }
          } }
          XCTAssertFalse(ink.isNull)
          XCTAssertLessThan(ink.width, CGFloat(20 * scale))
          XCTAssertEqual(ink.midX, CGFloat(bitmap.pixelsWide) / 2, accuracy: 0.5)
          XCTAssertEqual(ink.midY, CGFloat(bitmap.pixelsHigh) / 2, accuracy: 0.5)
          if let directory = ProcessInfo.processInfo.environment["RADIUS_FOOTER_ALIGNMENT_IMAGES"] {
            try XCTUnwrap(bitmap.representation(using: .png, properties: [:])).write(to:
              URL(fileURLWithPath: directory).appendingPathComponent("plus-\(dark)-\(draft)-\(hovered)-\(pressed)-\(scale)x.png"))
          }
        }
        XCTAssertEqual(plus.frame, CGRect(x: 24, y: 24, width: 32, height: 32))
      } } }
      XCTAssertFalse(window.isVisible)
    }
  }

  func testPlusCenterMirrorsUpdateAndSharesTheDotBaselineAcrossWidths() {
    for width: CGFloat in [180, 181, 220, 299, 320, 601] {
      for height: CGFloat in [320, 700] { for downloads in [false, true] {
        let footer = RadiusNativeSpacesLayout.footer(width: width, height: height,
          addSpaceVisible: true, updateVisible: true, downloadsVisible: downloads)
        XCTAssertEqual(width - footer.addSpace.midX, 24)
        XCTAssertEqual(height - footer.addSpace.midY, 24)
        XCTAssertEqual(footer.addSpace.midY, footer.spaces.midY)
        XCTAssertEqual(width - footer.addSpace.midX, footer.update.midX)
        XCTAssertEqual(footer.spaces.midX, width / 2)
      } }
    }
  }
}
