import AppKit
import XCTest
@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeTabHoverSelectionTests: XCTestCase {
  private func request(count: Int, hovered: Int = 1, image: String? = nil) -> RadiusNativeTabHoverCardRequest {
    .init(anchorRect: .init(x: 8, y: 100, width: 330, height: 34), coordinateSpace: "view",
      title: "Pane \(hovered)", url: "https://pane\(hovered).test", host: "pane\(hovered).test",
      faviconDataUri: nil, items: (1...count).map {
        .init(title: "Pane \($0)", url: "https://pane\($0).test", host: "Host \($0)",
          symbolName: nil, hostIconName: nil, diffStats: nil)
      }, pinned: false, showBookmarkAction: true, bookmarkFilled: false, placement: "right",
      previewPanes: count > 1 ? (1...count).map {
        .init(tabId: $0, title: "Pane \($0)",
          rect: .init(x: Double($0 - 1) / Double(count), y: 0, width: 1 / Double(count), height: 1),
          previewDataUri: image)
      } : nil)
  }

  private func text(_ card: NSView) -> [String] {
    card.subviews.compactMap { ($0 as? NSTextField)?.stringValue }.filter { !$0.isEmpty }
  }

  private func raster() throws -> String {
    let bitmap = try XCTUnwrap(NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: 32, pixelsHigh: 32,
      bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
      colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0))
    for x in 0..<32 { for y in 0..<32 { bitmap.setColor(.systemBlue, atX: x, y: y) } }
    return "data:image/png;base64," + (try XCTUnwrap(bitmap.representation(using: .png, properties: [:]))).base64EncodedString()
  }

  func testRecencyUsesOnlyCommittedActivationsAndPrunesClosedTabs() {
    var selection = RadiusNativeTabHoverSelection()
    XCTAssertNil(selection.lastActive(in: [1, 2, 3]))
    for id in [2, 1, 3, 9, 9] { selection.observe(activeTabID: id, liveTabIDs: [1, 2, 3, 9]) }
    XCTAssertEqual(selection.lastActive(in: [1, 2, 3]), 3, "Unrelated active tab cannot rename a split")
    XCTAssertEqual(selection.lastActive(in: [1, 2]), 1)
    selection.observe(activeTabID: 9, liveTabIDs: [1, 2, 9])
    XCTAssertEqual(selection.lastActive(in: [1, 2, 3]), 1)
    selection.observe(activeTabID: 999, liveTabIDs: [1, 2, 9])
    XCTAssertEqual(selection.lastActive(in: [1, 2, 3]), 1)
    selection.observe(activeTabID: nil, liveTabIDs: [])
    selection.observe(activeTabID: 9, liveTabIDs: [1, 2, 3, 9])
    XCTAssertNil(selection.lastActive(in: [1, 2, 3]), "Reused IDs must not revive closed-tab recency")
  }

  func testFaviconStackUsesTheTwoMostRecentlyFocusedLivePanes() {
    let panes = [1, 2, 3, 4, 5]
    var selection = RadiusNativeTabHoverSelection()
    XCTAssertEqual(selection.stackedTabIDs(in: panes), [1, 2])
    for id in [3, 2, 5, 9] { selection.observe(activeTabID: id, liveTabIDs: panes + [9]) }
    XCTAssertEqual(selection.stackedTabIDs(in: panes), [5, 2])
    selection.observe(activeTabID: 2, liveTabIDs: panes)
    XCTAssertEqual(selection.stackedTabIDs(in: panes), [2, 5])
    selection.observe(activeTabID: 2, liveTabIDs: [1, 2, 3, 4])
    XCTAssertEqual(selection.stackedTabIDs(in: [1, 2, 3, 4]), [2, 3])
  }

  func testThreeOrMorePanesShowOnlyTheLastActiveTitleAndKeepTheWholeImage() throws {
    let image = try raster()
    for dark in [false, true] {
      for count in [3, 5, 32] {
        var selection = RadiusNativeTabHoverSelection()
        selection.observe(activeTabID: count, liveTabIDs: Array(1...count) + [99])
        selection.observe(activeTabID: 99, liveTabIDs: Array(1...count) + [99])
        let card = RadiusNativeTabHoverCardContentView(request: request(count: count, image: image),
          lastActiveTabID: { selection.lastActive(in: $0) })
        card.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
        defer { card.prepareForRemoval() }
        let initialSize = card.preferredSize
        let preview = try XCTUnwrap(card.subviews.first { $0.accessibilityRole() == .image })
        let composite = try XCTUnwrap(preview.layer?.contents) as AnyObject
        for hovered in 1...count {
          card.apply(request(count: count, hovered: hovered, image: image))
          XCTAssertEqual(text(card), ["Pane \(count)"])
          XCTAssertEqual(card.preferredSize, initialSize)
          XCTAssertLessThan(card.preferredSize.height, 270)
          let current = try XCTUnwrap(card.subviews.first { $0.accessibilityRole() == .image })
          XCTAssertTrue((current.layer?.contents as AnyObject?) === composite)
          XCTAssertEqual(current.accessibilityLabel(), "Preview of " + (1...count).map { "Pane \($0)" }.joined(separator: ", "))
          XCTAssertEqual(card.debugActionButtonIDs, ["pin", "bookmark", "split"])
        }
        var clicks: [String] = []
        card.onButtonClick = { id, _ in clicks.append(id) }
        for button in card.subviews where button.accessibilityRole() == .button {
          XCTAssertTrue(card.bounds.contains(button.frame))
          XCTAssertTrue(button.accessibilityPerformPress())
        }
        XCTAssertEqual(clicks, ["pin", "bookmark", "split"])
      }
    }
  }

  func testOneAndTwoPaneCardsKeepTheirExistingRows() {
    for count in [1, 2] {
      let input = request(count: count)
      XCTAssertEqual(RadiusNativeTabHoverSelection.displayItems(for: input, lastActiveTabID: 2), input.items)
      let card = RadiusNativeTabHoverCardContentView(request: input, lastActiveTabID: { _ in 2 })
      XCTAssertEqual(text(card), (1...count).flatMap { ["Pane \($0)", "Host \($0)"] })
      card.prepareForRemoval()
    }
  }

  func testUnknownHistoryIsStableAndMissingImagesStillUseOneTitle() {
    let card = RadiusNativeTabHoverCardContentView(request: request(count: 5), lastActiveTabID: { _ in 99 })
    defer { card.prepareForRemoval() }
    for hovered in 1...5 {
      card.apply(request(count: 5, hovered: hovered))
      XCTAssertEqual(text(card), ["Pane 1"])
      XCTAssertEqual(card.preferredSize.height, 100)
      XCTAssertFalse(card.subviews.contains { $0.accessibilityRole() == .image })
    }
  }

  func testLateImageUpdatesCannotRestoreTheFullListOrChangeItsSelectedTitle() throws {
    var active = 3
    let card = RadiusNativeTabHoverCardContentView(request: request(count: 5), lastActiveTabID: { _ in active })
    defer { card.prepareForRemoval() }
    XCTAssertEqual(text(card), ["Pane 3"])
    let panes = try XCTUnwrap(request(count: 5, image: raster()).previewPanes)
    let data = try JSONSerialization.data(withJSONObject: [
      "title": "Pane 1", "url": "https://pane1.test", "host": "pane1.test",
      "items": (1...5).map { ["title": "Wrong hover title \($0)", "url": "", "host": "Host \($0)"] },
      "previewPanes": try JSONSerialization.jsonObject(with: JSONEncoder().encode(panes)),
    ])
    card.apply(try JSONDecoder().decode(RadiusNativeTabHoverCardUpdate.self, from: data))
    XCTAssertEqual(text(card), ["Pane 3"])
    XCTAssertTrue(card.subviews.contains { $0.accessibilityRole() == .image })
    active = 2
    XCTAssertTrue(card.refreshSelection())
    XCTAssertEqual(text(card), ["Pane 2"])
    XCTAssertFalse(card.refreshSelection(), "Unchanged snapshots must not rebuild the card")
  }

  func testShellRemembersTheLastActivePaneEvenWithoutPriorHoverAndRefreshesTheVisibleCard() throws {
    _ = NSApplication.shared
    let window = RadiusNativeHoverTestWindow(contentRect: .init(x: -12000, y: -12000, width: 1100, height: 700),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    let canvas = try XCTUnwrap(window.contentView), source = NSView(frame: window.contentView!.bounds)
    canvas.addSubview(source)
    let suite = "HoverSelection.\(UUID().uuidString)"
    let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
    func state(_ active: Int, shell: String = "summary") -> RadiusNativeBrowserShellState {
      .init(shellId: shell, activeTabId: active, sidebarWidth: 340,
        tabs: (1...6).map { .init(tabId: $0, title: "Pane \($0)", active: $0 == active) },
        splitLayout: .init(slots: [.init(id: "split", root: .split(id: "root", axis: .horizontal,
          children: (1...5).map { .leaf(id: "cell-\($0)", tabId: $0) }, sizes: nil)),
          .init(id: "solo", root: .leaf(id: "cell-6", tabId: 6))],
          activeSlotId: active == 6 ? "solo" : "split", focusedCellId: "cell-\(active)"))
    }
    let controller = RadiusNativeBrowserShellController(sourceView: source, state: state(1),
      intentHandler: { _ in }, sidebarPreferenceStore: .init(defaults: defaults), applicationIsActive: { true })
    controller.debugSetReducedMotion(true)
    XCTAssertTrue(controller.attach())
    defer { controller.detach(); window.close(); defaults.removePersistentDomain(forName: suite) }
    controller.update(state: state(3), animated: false)
    controller.update(state: state(6), animated: false)
    XCTAssertTrue(controller.showTabHoverCard(promptId: "summary", request: request(count: 5), eventHandler: { _ in }))
    let panel = try XCTUnwrap(window.childWindows?.first)
    let scroll = try XCTUnwrap(panel.contentView as? NSScrollView)
    let card = try XCTUnwrap(scroll.documentView)
    XCTAssertEqual(text(card), ["Pane 3"])
    for hovered in 1...5 {
      XCTAssertTrue(controller.showTabHoverCard(promptId: "summary", request: request(count: 5, hovered: hovered), eventHandler: { _ in }))
      XCTAssertEqual(text(card), ["Pane 3"])
      XCTAssertTrue(window.childWindows?.first === panel)
    }
    controller.update(state: state(4), animated: false)
    XCTAssertEqual(text(card), ["Pane 4"], "A committed activation refreshes an already-visible summary")
    controller.update(state: state(6), animated: false)
    XCTAssertEqual(text(card), ["Pane 4"])
    XCTAssertTrue(controller.hideTabHoverCard(promptId: "summary"))
    XCTAssertTrue(controller.showTabHoverCard(promptId: "again", request: request(count: 5, hovered: 2), eventHandler: { _ in }))
    let reopened = try XCTUnwrap((window.childWindows?.first?.contentView as? NSScrollView)?.documentView)
    XCTAssertEqual(text(reopened), ["Pane 4"])
    XCTAssertTrue(NSScreen.screens.allSatisfy { !$0.frame.intersects(window.frame) })
  }
}
