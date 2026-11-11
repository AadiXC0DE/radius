import AppKit
import XCTest
@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeTabShortcutHintsTests: XCTestCase {
  private func descendants(_ view: NSView) -> [NSView] {
    view.subviews.flatMap { [$0] + descendants($0) }
  }

  private func state(ids: [Int] = Array(1...11), split: Bool = false, dark: Bool = false,
    collapsed: Bool = false) -> RadiusNativeBrowserShellState {
    .init(shellId: "shortcut-hints", dark: dark, activeTabId: 3, sidebarWidth: 260,
      tabs: ids.map { .init(tabId: $0, title: "Tab \($0)", active: $0 == 3, pinned: $0 <= 2) },
      tabGroups: [.init(id: "group", name: "Group", tabIds: [4, 5], collapsed: collapsed)],
      splitLayout: .init(slots: split ? [
        .init(id: "pair", root: .split(id: "pair", axis: .horizontal,
          children: [.leaf(id: "left", tabId: 6), .leaf(id: "right", tabId: 7)], sizes: nil)),
        .init(id: "stale", root: .leaf(id: "stale", tabId: 999)),
      ] : []))
  }

  func testNumberingIncludesPinsAndCollapsedGroupsAndOnlyRealShortcuts() {
    for collapsed in [false, true] {
      let numbers = RadiusNativeTabShortcutHints.numbers(state: state(collapsed: collapsed))
      for id in 1...8 { XCTAssertEqual(numbers[id], id) }
      XCTAssertNil(numbers[9]); XCTAssertNil(numbers[10]); XCTAssertEqual(numbers[11], 9)
    }
    XCTAssertEqual(RadiusNativeTabShortcutHints.numbers(state: state(ids: [1])), [1: 1])
    XCTAssertEqual(RadiusNativeTabShortcutHints.numbers(state: state(ids: [])), [:])
    XCTAssertEqual(RadiusNativeTabShortcutHints.numbers(state: state(ids: Array(1...9)))[9], 9)
  }

  func testSplitsFoldNativeTabOrderNotLayoutArrayOrder() {
    let numbers = RadiusNativeTabShortcutHints.numbers(state: state(split: true))
    XCTAssertEqual(numbers[6], 6); XCTAssertEqual(numbers[7], 6)
    XCTAssertEqual(numbers[8], 7); XCTAssertEqual(numbers[9], 8)
    XCTAssertNil(numbers[10]); XCTAssertEqual(numbers[11], 9); XCTAssertNil(numbers[999])
    let reordered = RadiusNativeTabShortcutHints.numbers(state: state(ids: [2, 1, 7, 6, 3], split: true))
    XCTAssertEqual(reordered, [2: 1, 1: 2, 7: 3, 6: 3, 3: 4])
  }

  func testOtherShortcutModifiersSuppressHintsButCapsLockDoesNot() {
    XCTAssertTrue(RadiusNativeTabShortcutHints.isHeld(.command))
    XCTAssertTrue(RadiusNativeTabShortcutHints.isHeld([.command, .capsLock]))
    for flags: NSEvent.ModifierFlags in [[], .shift, [.command, .shift], [.command, .option], [.command, .control]] {
      XCTAssertFalse(RadiusNativeTabShortcutHints.isHeld(flags))
    }
  }

  func testNativeRowsSwapOnlyFaviconsOrCloseControlsWithoutMovingContent() throws {
    for dark in [false, true] { for reducedMotion in [false, true] {
      let state = state(split: true, dark: dark)
      let scene = RadiusSidebarSceneBuilder.build(state: state)
      let numbers = RadiusNativeTabShortcutHints.numbers(state: state)
      for item in scene.pinnedRows + scene.rows where item.kind == .tab || item.kind == .pinnedTab {
        let host = NSView(frame: .init(x: 0, y: 0, width: 300, height: 1000))
        let row = RadiusNativeTabRowView(item: item)
        host.addSubview(row)
        row.applyPresentation(item: item, tab: state.tabs.first { item.tabIds.contains($0.tabId) },
          group: nil, accentColor: .systemBlue, dark: dark, metrics: .radiusDefaults,
          visualStyle: .radiusDefaults, motion: .radiusDefaults.respectingReducedMotion(reducedMotion))
        row.reconcilePointerHover(at: .zero)
        row.layoutSubtreeIfNeeded()
        let oldFrame = row.frame
        let titles = descendants(row).compactMap { $0 as? RadiusNativeInlineTabTitle }
        let titleFrames = titles.map(\.frame)
        let icons = descendants(row).compactMap { $0 as? RadiusNativeTabFaviconView }
        let iconVisibility = icons.map(\.isHidden)
        let closes = descendants(row).compactMap { $0 as? RadiusNativeTabChromeButton }
        let closeVisibility = closes.map { !$0.isHidden && $0.alphaValue > 0 }
        row.shortcutNumber = item.tabIds.first.flatMap { numbers[$0] }
        row.layoutSubtreeIfNeeded()
        let hints = descendants(row).compactMap { $0 as? RadiusNativeTabShortcutHintView }.filter { !$0.isHidden }
        XCTAssertEqual(hints.count, row.shortcutNumber == nil ? 0 : 1)
        if let hint = hints.first {
          XCTAssertEqual(hint.number, row.shortcutNumber)
          XCTAssertEqual(hint.font.pointSize, CGFloat(row.visualStyle.tabTitleFontSize))
          XCTAssertEqual(hint.dark, dark)
          XCTAssertEqual(hint.frame.size, hint.badgeSize)
          XCTAssertNil(hint.hitTest(.zero))
          XCTAssertFalse(hint.isAccessibilityElement())
          if item.kind == .pinnedTab {
            XCTAssertTrue(icons.allSatisfy(\.isHidden))
            XCTAssertEqual(hint.frame.midX, row.bounds.midX, accuracy: 0.01)
          } else {
            XCTAssertEqual(icons.map(\.isHidden), iconVisibility)
            for title in titles where title.superview === hint.superview && !title.isHidden {
              XCTAssertLessThanOrEqual(title.frame.maxX, hint.frame.minX - 4)
            }
            let point = hint.convert(.init(x: hint.bounds.midX, y: hint.bounds.midY), to: host)
            XCTAssertFalse(row.hitTest(point) is RadiusNativeTabChromeButton, "Hints must never close a tab")
          }
        }
        XCTAssertEqual(titles.map { $0.frame.origin }, titleFrames.map(\.origin))
        XCTAssertEqual(row.frame, oldFrame)
        row.shortcutNumber = nil
        row.layoutSubtreeIfNeeded()
        XCTAssertEqual(titles.map(\.frame), titleFrames)
        XCTAssertEqual(icons.map(\.isHidden), iconVisibility)
        XCTAssertEqual(closes.map { !$0.isHidden && $0.alphaValue > 0 }, closeVisibility)
      }
    } }
  }

  func testBadgeFitsTabSizedTextAndKeepsWidthAcrossDigits() {
    let hint = RadiusNativeTabShortcutHintView(frame: .zero)
    for size: CGFloat in [13, 16, 20] {
      hint.font = .systemFont(ofSize: size, weight: .regular)
      let badgeSize = hint.badgeSize
      for number in 1...9 {
        hint.number = number
        let textSize = ("⌘\(number)" as NSString).size(withAttributes: [.font: hint.font])
        XCTAssertGreaterThanOrEqual(badgeSize.width - textSize.width, 8)
        XCTAssertGreaterThanOrEqual(badgeSize.height - textSize.height, 4)
        hint.layoutBadge(anchor: .init(x: 100, y: 6, width: 22, height: 22))
        XCTAssertEqual(hint.frame.maxX, 118, "Trailing badges sit four points inside the close control")
        XCTAssertEqual(hint.frame.midY, 17)
        XCTAssertEqual(hint.frame.size, badgeSize)
        hint.layoutBadge(anchor: .init(x: 100, y: 6, width: 22, height: 22), centered: true)
        XCTAssertEqual(hint.frame.midX, 111, "Pinned badges remain centered")
      }
    }
  }

  func testHeldCommandRefreshesAfterReorderAndClearsOnReleaseFocusLossAndDetach() throws {
    _ = NSApplication.shared
    let window = RadiusNativeHoverTestWindow(contentRect: .init(x: -12000, y: -12000, width: 1000, height: 800),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    let root = try XCTUnwrap(window.contentView)
    let suite = "ShortcutHints.\(UUID().uuidString)"
    let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
    var intents: [[String: Any]] = []
    let controller = RadiusNativeBrowserShellController(sourceView: root, state: state(),
      intentHandler: { intents.append($0) }, sidebarPreferenceStore: .init(defaults: defaults),
      applicationIsActive: { true })
    controller.debugSetReducedMotion(true)
    XCTAssertTrue(controller.attach())
    defer { controller.detach(); window.close(); defaults.removePersistentDomain(forName: suite) }
    func send(_ flags: NSEvent.ModifierFlags, type: NSEvent.EventType = .flagsChanged) throws {
      let event = try XCTUnwrap(NSEvent.keyEvent(with: type, location: .zero, modifierFlags: flags,
        timestamp: 0, windowNumber: window.windowNumber, context: nil, characters: "",
        charactersIgnoringModifiers: "", isARepeat: false, keyCode: 55))
      controller.handleTabShortcutHintEvent(event)
    }
    func rows() -> [RadiusNativeTabRowView] {
      descendants(root).compactMap { $0 as? RadiusNativeTabRowView }
    }
    func hint(_ id: Int) -> Int? { rows().first { $0.item.tabIds == [id] }?.shortcutNumber }
    let initialIntents = intents.count
    XCTAssertEqual(RadiusNativeTabShortcutHints.holdDelay, 0.7)
    func wait(_ duration: TimeInterval) { RunLoop.current.run(until: Date().addingTimeInterval(duration)) }
    try send(.command)
    XCTAssertNil(hint(1), "No hint on initial press")
    wait(0.35)
    XCTAssertNil(hint(1), "No hint before the hold threshold")
    try send([])
    wait(0.4)
    XCTAssertNil(hint(1), "A short press must cancel the pending reveal")
    try send(.command)
    wait(0.35)
    try send(.command, type: .keyDown)
    XCTAssertNil(hint(1))
    wait(0.4)
    XCTAssertEqual(hint(1), 1); XCTAssertEqual(hint(3), 3); XCTAssertEqual(hint(11), 9)
    let updateCounts = rows().map(\.debugPresentationUpdateCount)
    try send(.command, type: .keyDown)
    XCTAssertEqual(rows().map(\.debugPresentationUpdateCount), updateCounts, "Held repeats do not rebuild chrome")
    XCTAssertEqual(intents.count, initialIntents, "Hints never dispatch tab commands")
    controller.update(state: state(ids: [2, 1, 11, 3, 4, 5, 6, 7, 8, 9, 10]), animated: false)
    XCTAssertEqual(hint(2), 1); XCTAssertEqual(hint(11), 3); XCTAssertEqual(hint(10), 9)
    try send([])
    XCTAssertTrue(rows().allSatisfy { $0.shortcutNumber == nil })
    try send(.command)
    window.reportsKey = false
    NotificationCenter.default.post(name: NSWindow.didResignKeyNotification, object: window)
    wait(0.75)
    XCTAssertTrue(rows().allSatisfy { $0.shortcutNumber == nil })
    try send(.command)
    XCTAssertTrue(rows().allSatisfy { $0.shortcutNumber == nil })
    window.reportsKey = true
    try send(.command)
    wait(0.75)
    XCTAssertEqual(hint(2), 1)
    NotificationCenter.default.post(name: NSApplication.didResignActiveNotification, object: NSApplication.shared)
    XCTAssertTrue(rows().allSatisfy { $0.shortcutNumber == nil })
    try send(.command)
    let retainedRows = rows()
    controller.detach()
    wait(0.75)
    XCTAssertTrue(retainedRows.allSatisfy { $0.shortcutNumber == nil })
    XCTAssertFalse(window.isVisible)
  }

  func testCaptureNativeHintsOnIsolatedDisplay() throws {
    guard let displayID = ProcessInfo.processInfo.environment["CODEX_VIRTUAL_DISPLAY_ID"].flatMap(UInt32.init),
      let directory = ProcessInfo.processInfo.environment["RADIUS_SHORTCUT_HINT_EVIDENCE_DIR"] else {
      throw XCTSkip("Use a leased display to capture native shortcut hints")
    }
    let screen = try XCTUnwrap(NSScreen.screens.first {
      ($0.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value == displayID
    })
    let foreground = NSWorkspace.shared.frontmostApplication?.processIdentifier
    let panel = NSPanel(contentRect: .init(x: screen.frame.minX + 40, y: screen.frame.minY + 40,
      width: 600, height: 510), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    panel.isReleasedWhenClosed = false
    defer { panel.close() }
    XCTAssertTrue(screen.frame.contains(panel.frame))
    let canvas = try XCTUnwrap(panel.contentView)
    canvas.wantsLayer = true
    try FileManager.default.createDirectory(atPath: directory, withIntermediateDirectories: true)
    for dark in [false, true] {
      canvas.subviews.forEach { $0.removeFromSuperview() }
      canvas.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
      canvas.layer?.backgroundColor = NSColor(white: dark ? 0.15 : 0.9, alpha: 1).cgColor
      let state = state(ids: Array(1...9), split: true, dark: dark)
      let scene = RadiusSidebarSceneBuilder.build(state: state)
      let numbers = RadiusNativeTabShortcutHints.numbers(state: state)
      for held in [false, true] {
        let x: CGFloat = held ? 310 : 20
        let label = NSTextField(labelWithString: held ? "Holding ⌘" : "Resting")
        label.font = .systemFont(ofSize: 13, weight: .semibold)
        label.textColor = dark ? .white : .black
        label.frame = .init(x: x, y: 467, width: 250, height: 22)
        canvas.addSubview(label)
        let items = scene.pinnedRows + scene.rows.filter { $0.kind == .tab }
        for (index, item) in items.enumerated() {
          let row = RadiusNativeTabRowView(item: item)
          canvas.addSubview(row)
          row.applyPresentation(item: item, tab: state.tabs.first { item.tabIds.contains($0.tabId) },
            group: nil, accentColor: .systemBlue, dark: dark, metrics: .radiusDefaults,
            visualStyle: .radiusDefaults, motion: .radiusDefaults.respectingReducedMotion(true))
          row.frame = item.kind == .pinnedTab
            ? .init(x: x + CGFloat(index) * 132, y: 405, width: 124, height: 40)
            : .init(x: x, y: 370 - CGFloat(index - 2) * 46, width: 256, height: 34)
          row.reconcilePointerHover(at: .zero)
          row.shortcutNumber = held ? item.tabIds.first.flatMap { numbers[$0] } : nil
        }
      }
      panel.orderFront(nil)
      canvas.layoutSubtreeIfNeeded(); canvas.displayIfNeeded()
      let bitmap = try XCTUnwrap(canvas.bitmapImageRepForCachingDisplay(in: canvas.bounds))
      canvas.cacheDisplay(in: canvas.bounds, to: bitmap)
      try XCTUnwrap(bitmap.representation(using: .png, properties: [:])).write(to:
        URL(fileURLWithPath: directory).appendingPathComponent(dark ? "hints-dark.png" : "hints-light.png"))
    }
    XCTAssertEqual(NSWorkspace.shared.frontmostApplication?.processIdentifier, foreground)
  }
}
