import AppKit
import XCTest

@testable import RadiusNativeTabs

final class RadiusNativeBookmarksBarLayoutTests: XCTestCase {
  func testLayoutPreservesAVisiblePrefixAndReservesOverflow() {
    let layout = RadiusNativeBookmarksBarLayoutEngine.layout(
      bounds: CGRect(x: 0, y: 0, width: 260, height: 36),
      itemWidths: [84, 90, 92]
    )

    XCTAssertEqual(layout.visibleCount, 2)
    XCTAssertEqual(layout.itemFrames, [
      CGRect(x: 12, y: 5.5, width: 84, height: 24),
      CGRect(x: 102, y: 5.5, width: 90, height: 24),
    ])
    XCTAssertEqual(layout.overflowFrame, CGRect(x: 198, y: 5.5, width: 26, height: 24))
  }

  func testLayoutCapsWideItemsAtRadiusMaximum() {
    let layout = RadiusNativeBookmarksBarLayoutEngine.layout(
      bounds: CGRect(x: 0, y: 0, width: 500, height: 36),
      itemWidths: [900, 40]
    )

    XCTAssertEqual(layout.visibleCount, 2)
    XCTAssertEqual(layout.itemFrames[0].width, 180)
    XCTAssertNil(layout.overflowFrame)
  }

  func testSplitBookmarksFrameMatchesTheSharedChromeStack() {
    XCTAssertEqual(
      RadiusNativeSplitPaneChromeGeometry.bookmarksFrame(
        paneFrame: CGRect(x: 100, y: 40, width: 420, height: 300)
      ),
      CGRect(x: 101, y: 78, width: 418, height: 36)
    )
  }
}

@MainActor
final class RadiusNativeBookmarksBarViewTests: XCTestCase {
  func testRenderedBarHasNoTopRuleWithEmptyOrPopulatedBookmarks() throws {
    // Render only owned native views in an unshown window. This catches paint
    // outside the card chrome plan (including the formerly separate top rule).
    let window = NSWindow(contentRect: CGRect(x: 0, y: 0, width: 600, height: 36),
      styleMask: [.borderless], backing: .buffered, defer: true)
    window.isReleasedWhenClosed = false
    defer { window.close() }
    let view = RadiusNativeBookmarksBarView(frame: CGRect(x: 0, y: 0, width: 600, height: 36))
    window.contentView = view
    for dark in [false, true] {
      view.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
      for populated in [false, true] {
        view.update(presentation: .init(revision: 1, visibility: .newtab,
          items: populated ? [.init(type: .bookmark, id: "owned", title: "Example",
            url: "https://example.invalid/")] : []),
          dark: dark, commandsEnabled: true, accessibilityScope: nil)
        for width in [260, 600] {
          window.setContentSize(CGSize(width: width, height: 36))
          view.layoutSubtreeIfNeeded()
          for scale in [1, 2] {
            let bitmap = try XCTUnwrap(NSBitmapImageRep(bitmapDataPlanes: nil,
              pixelsWide: width * scale, pixelsHigh: 36 * scale, bitsPerSample: 8,
              samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
              colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0))
            bitmap.size = view.bounds.size
            view.cacheDisplay(in: view.bounds, to: bitmap)
            let x = (width - 6) * scale
            let ground = try XCTUnwrap(bitmap.colorAt(x: x, y: 18 * scale)?.usingColorSpace(.deviceRGB))
            XCTAssertEqual(ground.alphaComponent, 1, accuracy: 1.0 / 255)
            XCTAssertEqual(ground.redComponent, dark ? 0.102 : 1, accuracy: 1.0 / 255)
            // Both bitmap orientations and the complete 1-point edge band.
            for y in Array(0..<(2 * scale)) + Array((34 * scale)..<(36 * scale)) {
              let edge = try XCTUnwrap(bitmap.colorAt(x: x, y: y)?.usingColorSpace(.deviceRGB))
              XCTAssertEqual(edge.redComponent, ground.redComponent, accuracy: 1.0 / 255,
                "Unwanted rule: dark=\(dark) populated=\(populated) width=\(width) scale=\(scale) y=\(y)")
              XCTAssertEqual(edge.greenComponent, ground.greenComponent, accuracy: 1.0 / 255)
              XCTAssertEqual(edge.blueComponent, ground.blueComponent, accuracy: 1.0 / 255)
            }
            if let directory = ProcessInfo.processInfo.environment["RADIUS_TOOLBAR_SEAM_IMAGES"],
              width == 600, scale == 2 {
              let png = try XCTUnwrap(bitmap.representation(using: .png, properties: [:]))
              try png.write(to: URL(fileURLWithPath: directory).appendingPathComponent(
                "bookmarks-\(dark ? "dark" : "light")-\(populated ? "populated" : "empty").png"),
                options: .withoutOverwriting)
            }
          }
        }
      }
    }
    XCTAssertFalse(window.isVisible)
  }

  func testViewUsesStableIdsForOpeningAndCommands() {
    let view = RadiusNativeBookmarksBarView(
      frame: CGRect(x: 0, y: 0, width: 260, height: 36)
    )
    let items = [
      RadiusNativeBookmarkBarItem(
        type: .bookmark,
        id: "bookmark-a",
        title: "Alpha",
        url: "https://alpha.example/"
      ),
      RadiusNativeBookmarkBarItem(
        type: .bookmark,
        id: "bookmark-b",
        title: String(repeating: "B", count: 40),
        url: "https://beta.example/"
      ),
      RadiusNativeBookmarkBarItem(
        type: .folder,
        id: "folder-c",
        title: "Folder",
        children: []
      ),
    ]
    var opened: String?
    var command: (String?, RadiusNativeBookmarkBarCommand, String?)?
    view.onOpenItem = { opened = $0 }
    view.onCommand = { command = ($0, $1, $2) }
    view.update(
      presentation: .init(revision: 1, visibility: .always, items: items),
      dark: false,
      commandsEnabled: true,
      accessibilityScope: "cell-a"
    )
    view.layoutSubtreeIfNeeded()

    XCTAssertEqual(view.debugVisibleItemIds.first, "bookmark-a")
    XCTAssertFalse(view.debugOverflowItemIds.isEmpty)
    view.debugPerformOpen(itemId: "bookmark-a")
    XCTAssertEqual(opened, "bookmark-a")
    view.debugPerformCommand(bookmarkId: "bookmark-a", command: .rename, value: "Renamed")
    XCTAssertEqual(command?.0, "bookmark-a")
    XCTAssertEqual(command?.1, .rename)
    XCTAssertEqual(command?.2, "Renamed")
  }
}
