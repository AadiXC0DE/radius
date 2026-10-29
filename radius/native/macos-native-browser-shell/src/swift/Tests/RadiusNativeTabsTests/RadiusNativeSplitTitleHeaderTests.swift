import AppKit
import XCTest
@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeSplitTitleHeaderTests: XCTestCase {
  func testGeometryKeepsTitleLeftAndOrderedButtonsRightWithoutOverlap() {
    for width: CGFloat in [0, 40, 96, 140, 240, 480, 900] {
      let bounds = CGRect(x: 0, y: 0, width: width, height: 31)
      let g = RadiusNativeSplitTitleHeaderGeometry.layout(in: bounds)
      for frame in [g.favicon, g.title, g.sideways, g.down, g.close] {
        XCTAssertGreaterThanOrEqual(frame.minX, 0)
        XCTAssertLessThanOrEqual(frame.maxX, width)
        XCTAssertGreaterThanOrEqual(frame.width, 0)
      }
      XCTAssertEqual(g.close.maxX, width)
      XCTAssertLessThanOrEqual(g.sideways.maxX, g.down.minX + 0.000001)
      XCTAssertLessThanOrEqual(g.down.maxX, g.close.minX)
      if !g.title.isEmpty { XCTAssertLessThanOrEqual(g.title.maxX + 8, g.sideways.minX) }
      if width >= 140 {
        XCTAssertEqual(g.favicon.minX, 0)
        XCTAssertEqual(g.favicon.width, 18)
        XCTAssertEqual(g.title.minX, 26)
        XCTAssertEqual(g.close.width, 28)
      }
    }
  }

  func testNativeButtonsHaveIndependentActionsAndNoAddressInput() throws {
    _ = NSApplication.shared
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 420, height: 44),
      styleMask: [.borderless], backing: .buffered, defer: false)
    let header = RadiusNativeSplitTitleHeader(frame: .init(x: 8, y: 6, width: 404, height: 31))
    window.contentView?.addSubview(header)
    var actions: [RadiusNativeSplitTitleHeader.Action] = []
    header.onAction = { actions.append($0) }
    for dark in [false, true] {
      header.update(tab: .init(tabId: 7, title: "A page title, not an address", url: "https://example.test/path"),
        cellId: "pane-7", dark: dark, splitEnabled: true, closeEnabled: true)
      header.layoutSubtreeIfNeeded()
      XCTAssertEqual(header.titleLabel.stringValue, "A page title, not an address")
      XCTAssertFalse(header.titleLabel.isEditable)
      XCTAssertFalse(header.titleLabel.isSelectable)
      XCTAssertEqual(header.subviews.compactMap { $0 as? NSTextField }.count, 1)
      let frames = header.subviews.map(\.frame)
      for action in RadiusNativeSplitTitleHeader.Action.allCases { XCTAssertTrue(header.perform(action)) }
      XCTAssertEqual(header.subviews.map(\.frame), frames)
      if let directory = ProcessInfo.processInfo.environment["RADIUS_SPLIT_HEADER_RENDER_DIR"] {
        let rep = try XCTUnwrap(header.bitmapImageRepForCachingDisplay(in: header.bounds))
        header.cacheDisplay(in: header.bounds, to: rep)
        try XCTUnwrap(rep.representation(using: .png, properties: [:]))
          .write(to: URL(fileURLWithPath: directory).appendingPathComponent(dark ? "dark.png" : "light.png"))
      }
    }
    XCTAssertEqual(actions, [.sideways, .down, .close, .sideways, .down, .close])
    header.update(tab: .init(tabId: 7, title: ""), cellId: "pane-7", dark: false,
      splitEnabled: false, closeEnabled: false)
    XCTAssertEqual(header.titleLabel.stringValue, "Untitled")
    for action in RadiusNativeSplitTitleHeader.Action.allCases { XCTAssertFalse(header.perform(action)) }
    XCTAssertEqual(actions.count, 6)
    header.removeFromSuperview()
    XCTAssertFalse(header.perform(.close))
    XCTAssertFalse(window.isVisible)
  }

  func testHeaderTitleUsesSemiboldTypeAndCenteredFaviconWithoutGrowingChrome() throws {
    let header = RadiusNativeSplitTitleHeader(frame: .init(x: 0, y: 0, width: 404, height: 31))
    header.update(tab: .init(tabId: 1, title: "New Tab"), cellId: "pane", dark: false,
      splitEnabled: true, closeEnabled: true)
    header.layoutSubtreeIfNeeded()
    XCTAssertEqual(header.titleLabel.font?.pointSize, 14)
    XCTAssertEqual(header.titleLabel.font, NSFont.systemFont(ofSize: 14, weight: .semibold))
    XCTAssertEqual(header.favicon.frame.size, CGSize(width: 18, height: 18))
    XCTAssertEqual(header.favicon.frame.midY, header.bounds.midY)
    XCTAssertEqual(header.titleLabel.frame.midY, header.favicon.frame.midY)
    XCTAssertEqual(header.titleLabel.frame.minX - header.favicon.frame.maxX, 8)
    XCTAssertEqual(header.frame.height, 31)
  }

  func testEveryHeaderButtonHasVisibleNeutralHoverAndPressedFeedback() throws {
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 420, height: 44),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    defer { window.close() }
    let header = RadiusNativeSplitTitleHeader(frame: .init(x: 8, y: 6, width: 404, height: 31))
    window.contentView?.addSubview(header)
    for dark in [false, true] {
      header.update(tab: .init(tabId: 1, title: "New Tab"), cellId: "pane", dark: dark,
        splitEnabled: true, closeEnabled: true)
      window.contentView?.wantsLayer = true
      window.contentView?.layer?.backgroundColor = NSColor(calibratedWhite: dark ? 0.12 : 0.98, alpha: 1).cgColor
      header.layoutSubtreeIfNeeded()
      for button in [header.sidewaysButton, header.downButton, header.closeButton] {
        let frame = button.frame
        let event = try XCTUnwrap(NSEvent.enterExitEvent(with: .mouseEntered, location: .zero,
          modifierFlags: [], timestamp: 1, windowNumber: window.windowNumber, context: nil,
          eventNumber: 1, trackingNumber: 1, userData: nil))
        button.mouseExited(with: event)
        XCTAssertEqual(button.layer?.backgroundColor?.alpha, 0)
        button.mouseEntered(with: event)
        let hover = try XCTUnwrap(button.layer?.backgroundColor)
        if !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion {
          XCTAssertEqual(button.layer?.animation(forKey: "toolbar-hover")?.duration,
            RadiusNativeMotionConfiguration.interactionDurationMilliseconds / 1_000)
        }
        if let directory = ProcessInfo.processInfo.environment["RADIUS_SPLIT_HEADER_RENDER_DIR"] {
          button.layer?.removeAnimation(forKey: "toolbar-hover")
          let canvas = try XCTUnwrap(window.contentView)
          let rep = try XCTUnwrap(canvas.bitmapImageRepForCachingDisplay(in: canvas.bounds))
          canvas.cacheDisplay(in: canvas.bounds, to: rep)
          let name = "\(dark ? "dark" : "light")-hover-\(button.accessibilityLabel() ?? "action").png"
          try XCTUnwrap(rep.representation(using: .png, properties: [:]))
            .write(to: URL(fileURLWithPath: directory).appendingPathComponent(name))
        }
        let hoverColor = try XCTUnwrap(NSColor(cgColor: hover)?.usingColorSpace(.sRGB))
        XCTAssertEqual(hoverColor.redComponent, dark ? 1 : 0, accuracy: 0.01,
          "Light-header hover needs dark ink, not white on white")
        XCTAssertGreaterThanOrEqual(hoverColor.alphaComponent, 0.07)
        XCTAssertLessThanOrEqual(hoverColor.alphaComponent, 0.16)
        button.highlight(true)
        XCTAssertGreaterThan(try XCTUnwrap(button.layer?.backgroundColor).alpha, hover.alpha)
        button.highlight(false)
        XCTAssertEqual(button.layer?.backgroundColor, hover)
        button.mouseExited(with: event)
        XCTAssertEqual(button.layer?.backgroundColor?.alpha, 0)
        XCTAssertEqual(button.frame, frame)
        XCTAssertEqual(frame.size, CGSize(width: 28, height: 28))
        button.isEnabled = false
        button.mouseEntered(with: event)
        XCTAssertEqual(button.layer?.backgroundColor?.alpha, 0, "Disabled actions must not look actionable")
        button.isEnabled = true
        button.mouseExited(with: event)
      }
    }
    XCTAssertFalse(window.isVisible)
  }

  func testRenderedCapHeightIsCenteredAndLongTitlesRemainInsideTheirLane() throws {
    let header = RadiusNativeSplitTitleHeader(frame: .init(x: 0, y: 0, width: 404, height: 31))
    header.update(tab: .init(tabId: 1, title: "H"), cellId: "pane", dark: false,
      splitEnabled: true, closeEnabled: true)
    header.layoutSubtreeIfNeeded()
    let title = header.titleLabel
    let bitmap = try XCTUnwrap(NSBitmapImageRep(bitmapDataPlanes: nil,
      pixelsWide: Int(title.bounds.width * 2), pixelsHigh: Int(title.bounds.height * 2),
      bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
      colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0))
    bitmap.size = title.bounds.size
    title.cacheDisplay(in: title.bounds, to: bitmap)
    var inkRows: [Int] = []
    for y in 0..<bitmap.pixelsHigh {
      if (0..<bitmap.pixelsWide).contains(where: {
        (bitmap.colorAt(x: $0, y: y)?.alphaComponent ?? 0) > 0.25
      }) { inkRows.append(y) }
    }
    let top = CGFloat(try XCTUnwrap(inkRows.first)) / 2
    let bottom = CGFloat(try XCTUnwrap(inkRows.last) + 1) / 2
    XCTAssertEqual((top + bottom) / 2, title.bounds.midY, accuracy: 0.5,
      "Visible capital ink, not the text-field cell, must be vertically centered")
    XCTAssertEqual(bottom - top, try XCTUnwrap(title.font).capHeight, accuracy: 1)

    let longTitle = String(repeating: "A long page title with descenders gyp — 日本語 ", count: 8)
    header.update(tab: .init(tabId: 1, title: longTitle), cellId: "pane", dark: true,
      splitEnabled: true, closeEnabled: true)
    header.frame.size.width = 200
    header.layoutSubtreeIfNeeded()
    XCTAssertLessThanOrEqual(title.frame.maxX + 8, header.sidewaysButton.frame.minX)
    XCTAssertEqual(title.stringValue, longTitle.trimmingCharacters(in: .whitespacesAndNewlines))
    XCTAssertEqual(title.toolTip, title.stringValue)
    XCTAssertEqual(title.lineBreakMode, .byTruncatingTail)
    XCTAssertFalse(title.isEditable)
    XCTAssertFalse(title.isSelectable)
  }

  func testTitleAndFaviconKeepPaneFocusSeparateFromTheActionButtons() throws {
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 420, height: 44),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false; defer { window.close() }
    let header = RadiusNativeSplitTitleHeader(frame: .init(x: 8, y: 6, width: 404, height: 31))
    window.contentView?.addSubview(header)
    header.update(tab: .init(tabId: 1, title: "New Tab"), cellId: "pane", dark: false,
      splitEnabled: true, closeEnabled: true)
    header.layoutSubtreeIfNeeded()
    var focusCount = 0
    var actions: [RadiusNativeSplitTitleHeader.Action] = []
    header.onFocus = { focusCount += 1 }; header.onAction = { actions.append($0) }
    for view in [header.titleLabel, header.favicon] {
      let local = CGPoint(x: view.bounds.midX, y: view.bounds.midY)
      let hit = header.hitTest(view.convert(local, to: header.superview))
      XCTAssertTrue(hit === header)
      hit?.mouseDown(with: try XCTUnwrap(NSEvent.mouseEvent(with: .leftMouseDown,
        location: view.convert(local, to: nil), modifierFlags: [], timestamp: 1,
        windowNumber: window.windowNumber, context: nil, eventNumber: 1, clickCount: 1, pressure: 1)))
    }
    XCTAssertEqual(focusCount, 2)
    XCTAssertTrue(actions.isEmpty)
    for action in RadiusNativeSplitTitleHeader.Action.allCases { XCTAssertTrue(header.perform(action)) }
    XCTAssertEqual(actions, [.sideways, .down, .close])
    XCTAssertEqual(focusCount, 2)
  }

  func testFaviconsKeepTheirColorAndMalformedPayloadsFallBack() throws {
    _ = NSApplication.shared
    let header = RadiusNativeSplitTitleHeader(frame: .init(x: 0, y: 0, width: 360, height: 31))
    let bitmap = try XCTUnwrap(NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: 16, pixelsHigh: 16,
      bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
      colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0))
    bitmap.setColor(NSColor(srgbRed: 1, green: 0, blue: 0, alpha: 1), atX: 8, y: 8)
    let data = try XCTUnwrap(bitmap.representation(using: .png, properties: [:]))
    let uri = "DATA:IMAGE/PNG;base64," + data.base64EncodedString()
    header.update(tab: .init(tabId: 1, title: "Page", favicons: [uri]), cellId: "a", dark: false,
      splitEnabled: true, closeEnabled: true)
    let image = try XCTUnwrap(header.favicon.image)
    XCTAssertFalse(image.isTemplate)
    XCTAssertNil(header.favicon.contentTintColor)
    header.update(tab: .init(tabId: 1, title: "Updated", favicons: [uri]), cellId: "a", dark: true,
      splitEnabled: true, closeEnabled: true)
    XCTAssertTrue(header.favicon.image === image, "Metadata/layout updates must not decode the favicon again")
    XCTAssertNil(header.favicon.contentTintColor)
    header.update(tab: .init(tabId: 1, title: "Page", favicons: ["data:image/png;base64,broken"]),
      cellId: "a", dark: true, splitEnabled: true, closeEnabled: true)
    XCTAssertNotNil(header.favicon.image)
    XCTAssertNotNil(header.favicon.contentTintColor)
  }
}
