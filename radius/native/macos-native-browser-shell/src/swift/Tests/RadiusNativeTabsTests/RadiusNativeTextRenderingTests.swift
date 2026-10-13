import AppKit
import XCTest
@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeTextRenderingTests: XCTestCase {
  private final class BackingWindow: NSWindow {
    var testScale: CGFloat = 1
    override var backingScaleFactor: CGFloat { testScale }
  }
  private func descendants(_ view: NSView) -> [NSView] {
    view.subviews.flatMap { [$0] + descendants($0) }
  }

  func testPopupTextBackingAudit() throws {
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 1001, height: 701),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    defer { window.close() }
    let editor = RadiusNativeOmniboxEditorView(frame: .zero)
    window.contentView?.addSubview(editor)
    editor.commandPalette = true
    XCTAssertTrue(editor.show(request: .init(promptId: "sharp-text",
      anchorRect: .init(x: 100.25, y: 180.25, width: 720, height: 456), initialValue: "",
      suggestions: [
        .init(id: "terminal", title: "New Terminal", paletteAction: "new-terminal", type: "radius-action", affordance: "Hold ⌘ to split"),
        .init(id: "chat", title: "New Chat", paletteAction: "new-chat", type: "radius-action", affordance: "Hold ⌘ to split")]),
      onInput: { _ in }, onResolve: { _ in }))
    defer { editor.dismissActiveSession() }
    window.contentView?.layoutSubtreeIfNeeded()
    for view in descendants(editor).filter({ $0 is NSTextField && !$0.isHiddenOrHasHiddenAncestor }) {
      let text = view as! NSTextField
      let rect = view.convertToBacking(view.bounds)
      XCTAssertTrue(text is RadiusNativeTextField)
      XCTAssertEqual(view.layer?.contentsScale, window.backingScaleFactor)
      XCTAssertEqual(view.layer?.shouldRasterize, false)
      XCTAssertEqual(rect.minX, rect.minX.rounded(), accuracy: 0.001, "Text origin must land on a backing pixel")
      XCTAssertEqual(rect.minY, rect.minY.rounded(), accuracy: 0.001, "Text origin must land on a backing pixel")
    }
    XCTAssertFalse(window.isVisible)
  }

  func testSharedTextBackingTracksDisplayChangesWithoutChangingFontOrEditorState() throws {
    let window = BackingWindow(contentRect: .init(x: 0, y: 0, width: 400, height: 300),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    defer { window.close() }
    let field = RadiusNativeTextField(string: "Search café 日本語")
    field.font = .systemFont(ofSize: 16)
    field.frame = .init(x: 20.25, y: 30.25, width: 300.5, height: 26)
    let label = RadiusNativeTabLabel(frame: .init(x: 20.25, y: 80.25, width: 200, height: 18))
    label.stringValue = "Sidebar title"
    window.contentView?.addSubview(field)
    window.contentView?.addSubview(label)
    XCTAssertTrue(window.makeFirstResponder(field))
    let editor = try XCTUnwrap(field.currentEditor() as? NSTextView)
    editor.setSelectedRange(.init(location: 7, length: 4))
    let initialFont = field.font
    for scale: CGFloat in [2, 1, 2] {
      window.testScale = scale
      field.viewDidChangeBackingProperties()
      label.viewDidChangeBackingProperties()
      XCTAssertEqual(field.layer?.contentsScale, scale)
      XCTAssertEqual(label.layer?.contentsScale, scale)
      XCTAssertTrue(field.layerContentsRedrawPolicy == .duringViewResize)
      XCTAssertTrue(label.layerContentsPlacement == .topLeft)
      XCTAssertFalse(field.layer?.shouldRasterize ?? true)
      XCTAssertFalse(label.layer?.shouldRasterize ?? true)
      XCTAssertEqual(field.font, initialFont)
      XCTAssertTrue(field.currentEditor() === editor)
      XCTAssertEqual(editor.selectedRange(), .init(location: 7, length: 4))
      XCTAssertEqual(field.stringValue, "Search café 日本語")
    }
    XCTAssertFalse(window.isVisible)
  }

  func testNestedFractionalTextFramesAreAlignedAtEveryLayout() throws {
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 400, height: 300),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    defer { window.close() }
    let parent = NSView(frame: .init(x: 10.25, y: 10.25, width: 360, height: 240))
    window.contentView?.addSubview(parent)
    let fields: [NSView] = [RadiusNativeTextField(labelWithString: "Projects"),
      RadiusNativeTextField(wrappingLabelWithString: "A longer dialog description"),
      RadiusNativeTabLabel(frame: .zero), RadiusNativeSplitTitleLabel(labelWithString: "Page title")]
    for (index, view) in fields.enumerated() {
      parent.addSubview(view)
      for offset: CGFloat in [0.25, 0.5, 0.75] {
        view.frame = .init(x: 12 + offset, y: CGFloat(index) * 40 + offset, width: 200.25, height: 24.5)
        let rect = view.convertToBacking(view.bounds)
        for edge in [rect.minX, rect.minY, rect.maxX, rect.maxY] {
          XCTAssertEqual(edge, edge.rounded(), accuracy: 0.001)
        }
      }
    }
    XCTAssertFalse(window.isVisible)
  }

  func testPopupTextDoesNotInheritScaleAnimationsAndRendersAtBothPixelDensities() throws {
    for dark in [false, true] {
      let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 900, height: 650),
        styleMask: [.borderless], backing: .buffered, defer: false)
      window.isReleasedWhenClosed = false
      defer { window.close() }
      let editor = RadiusNativeOmniboxEditorView(frame: .zero)
      editor.commandPalette = true
      window.contentView?.addSubview(editor)
      XCTAssertTrue(editor.show(request: .init(promptId: "pixel-render", anchorRect: .init(x: 80.5, y: 160.5, width: 720, height: 456),
        initialValue: "", placeholder: "Search or Enter URL…", appearance: dark ? "dark" : "light",
        suggestions: [.init(id: "terminal", title: "New Terminal", paletteAction: "new-terminal", type: "radius-action", affordance: "Hold ⌘ to split"),
          .init(id: "chat", title: "New Chat", paletteAction: "new-chat", type: "radius-action", affordance: "Hold ⌘ to split")]),
        onInput: { _ in }, onResolve: { _ in }))
      defer { editor.dismissActiveSession() }
      editor.layoutSubtreeIfNeeded()
      for view in descendants(editor).filter({ $0 is NSTextField && !$0.isHiddenOrHasHiddenAncestor }) {
        var ancestor: NSView? = view
        while let current = ancestor {
          if let layer = current.layer {
            XCTAssertTrue(CATransform3DIsIdentity(layer.transform), "Text must not be scaled as a cached bitmap")
            XCTAssertFalse(layer.shouldRasterize)
          }
          ancestor = current.superview
        }
      }
      if let directory = ProcessInfo.processInfo.environment["RADIUS_TEXT_RENDER_DIR"] {
        for scale in [1, 2] {
          let bitmap = try XCTUnwrap(NSBitmapImageRep(bitmapDataPlanes: nil,
            pixelsWide: Int(editor.bounds.width) * scale, pixelsHigh: Int(editor.bounds.height) * scale,
            bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
            colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0))
          bitmap.size = editor.bounds.size
          editor.cacheDisplay(in: editor.bounds, to: bitmap)
          try XCTUnwrap(bitmap.representation(using: .png, properties: [:])).write(to:
            URL(fileURLWithPath: directory).appendingPathComponent("popup-\(dark ? "dark" : "light")-\(scale)x.png"))
        }
      }
      XCTAssertFalse(window.isVisible)
    }
  }
}
