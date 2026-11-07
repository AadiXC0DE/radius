import AppKit
import XCTest
@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeInlineTabRenameTests: XCTestCase {
  private func makeWindow() -> NSWindow {
    _ = NSApplication.shared
    let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 900, height: 650),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    return window // Never order a test window onto the user's display.
  }

  private func titles(in view: NSView) -> [RadiusNativeInlineTabTitle] {
    view.subviews.flatMap { child in
      (child as? RadiusNativeInlineTabTitle).map { [$0] } ?? titles(in: child)
    }
  }

  private func key(_ text: String, code: UInt16, window: NSWindow) throws {
    let event = try XCTUnwrap(NSEvent.keyEvent(with: .keyDown, location: .zero,
      modifierFlags: [], timestamp: 0, windowNumber: window.windowNumber, context: nil,
      characters: text, charactersIgnoringModifiers: text, isARepeat: false, keyCode: code))
    window.sendEvent(event)
  }

  @discardableResult
  private func capture(_ row: NSView, name: String) throws -> NSBitmapImageRep {
    let bitmap = try XCTUnwrap(NSBitmapImageRep(bitmapDataPlanes: nil,
      pixelsWide: Int(row.bounds.width) * 2, pixelsHigh: Int(row.bounds.height) * 2,
      bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
      colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0))
    bitmap.size = row.bounds.size
    row.cacheDisplay(in: row.bounds, to: bitmap)
    if let directory = ProcessInfo.processInfo.environment["RADIUS_INLINE_RENAME_CAPTURE_DIR"] {
      try FileManager.default.createDirectory(atPath: directory, withIntermediateDirectories: true)
      try XCTUnwrap(bitmap.representation(using: .png, properties: [:])).write(to:
        URL(fileURLWithPath: directory).appendingPathComponent(name + ".png"))
    }
    return bitmap
  }

  private func inkBounds(_ bitmap: NSBitmapImageRep) -> CGRect {
    var bounds = CGRect.null
    for y in 0..<bitmap.pixelsHigh {
      for x in 0..<bitmap.pixelsWide where (bitmap.colorAt(x: x, y: y)?.alphaComponent ?? 0) > 0.2 {
        bounds = bounds.union(CGRect(x: x, y: y, width: 1, height: 1))
      }
    }
    return bounds
  }

  func testUnselectedNativeEditorPreservesRestingTitleInkAndTransparency() throws {
    for dark in [false, true] {
      for fontSize: CGFloat in [12, 13] {
        let window = makeWindow()
        defer { window.close() }
        window.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
        let title = RadiusNativeInlineTabTitle(frame: .init(x: 20, y: 20, width: 240, height: 34))
        title.font = .systemFont(ofSize: fontSize)
        title.textColor = dark ? .white : .black
        title.stringValue = "Rename Sample"
        window.contentView?.addSubview(title)
        window.contentView?.layoutSubtreeIfNeeded()
        let name = "title-\(dark ? "dark" : "light")-\(Int(fontSize))"
        let resting = try capture(title, name: "\(name)-resting")
        XCTAssertTrue(title.beginRename(value: title.stringValue, completion: { _ in }))
        let editor = try XCTUnwrap(title.renameField.currentEditor() as? NSTextView)
        editor.insertText(title.stringValue, replacementRange: editor.selectedRange())
        editor.setSelectedRange(NSRange(location: editor.string.utf16.count, length: 0))
        let editing = try capture(title, name: "\(name)-editing")
        let restingInk = inkBounds(resting)
        let editingInk = inkBounds(editing)
        XCTAssertFalse(restingInk.isNull)
        // Compare real glyph placement, not NSTextField's frame: AppKit adds
        // text-container padding and otherwise uses a different line height.
        XCTAssertEqual(editingInk.minX, restingInk.minX, accuracy: 1)
        XCTAssertEqual(editingInk.minY, restingInk.minY, accuracy: 1)
        XCTAssertEqual(editingInk.width, restingInk.width, accuracy: 1)
        XCTAssertEqual(editingInk.height, restingInk.height, accuracy: 1)
        // Empty space must stay transparent, including all edges of the field.
        for y in 0..<editing.pixelsHigh {
          for x in 0..<editing.pixelsWide where !restingInk.insetBy(dx: -1, dy: -1)
            .contains(CGPoint(x: x, y: y)) {
            if (editing.colorAt(x: x, y: y)?.alphaComponent ?? 0) > 0.01 {
              XCTFail("Rename painted outside the title at \(x),\(y) (\(name))")
              return
            }
          }
        }
        title.finishRename(commit: false)
      }
    }
  }

  func testInlineEditingStaysInsideOrdinaryGroupedPinnedAndSplitRows() throws {
    for dark in [false, true] {
      for variant in ["normal", "grouped", "pinned", "split"] {
        let window = makeWindow()
        defer { window.close() }
        window.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
        let segments: [RadiusTabSegmentPresentation] = variant == "split" ? [
          .init(id: "a", tabId: 1, title: "New Chat", active: true,
            loading: false, audible: false, muted: false, favicons: []),
          .init(id: "b", tabId: 2, title: "Terminal", active: false,
            loading: false, audible: false, muted: false, favicons: [])
        ] : []
        let item = RadiusTabPresentationItem(id: "row", kind: variant == "pinned" ? .pinnedTab : .tab,
          tabIds: variant == "split" ? [1, 2] : [1], groupId: variant == "grouped" ? "group" : nil,
          title: "New Chat", active: true, pinned: variant == "pinned", collapsed: false,
          segments: segments, frame: .init(x: 20, y: 20, width: 320, height: 34))
        let row = RadiusNativeTabRowView(item: item)
        row.dark = dark
        window.contentView?.addSubview(row)
        window.contentView?.layoutSubtreeIfNeeded()
        let before = row.frame
        let title = try XCTUnwrap(row.inlineTitle(forTabId: variant == "split" ? 2 : 1))
        var values: [String?] = []
        let captureName = "\(variant)-\(dark ? "dark" : "light")"
        try capture(row, name: "\(captureName)-resting")
        XCTAssertTrue(title.beginRename(value: "New Chat", completion: { values.append($0) }))
        let editor = try XCTUnwrap(title.renameField.currentEditor() as? NSTextView)
        try capture(row, name: captureName)
        XCTAssertTrue(window.firstResponder === editor)
        XCTAssertEqual(editor.selectedRange(), NSRange(location: 0, length: 8))
        editor.setSelectedRange(NSRange(location: 8, length: 0))
        try capture(row, name: "\(captureName)-unselected")
        editor.selectAll(nil)
        XCTAssertEqual(row.frame, before)
        XCTAssertNil(window.attachedSheet)
        XCTAssertNil(title.layer?.mask)
        let fieldFrame = title.renameField.convert(title.renameField.bounds, to: row)
        XCTAssertGreaterThan(fieldFrame.width, 0)
        XCTAssertGreaterThan(fieldFrame.height, 0)
        XCTAssertTrue(row.bounds.contains(fieldFrame))
        let point = row.convert(CGPoint(x: fieldFrame.midX, y: fieldFrame.midY), to: row.superview)
        let hit = row.hitTest(point)
        XCTAssertTrue(hit === title.renameField || hit === editor,
          "\(variant): hit \(String(describing: hit)) instead of the field/editor")
        editor.insertText("  Work café 日本語  ", replacementRange: editor.selectedRange())
        // Streaming/page observations must not replace the draft or selection.
        title.stringValue = "Updated page title"
        row.dark.toggle()
        row.layoutSubtreeIfNeeded()
        XCTAssertEqual(editor.string, "  Work café 日本語  ")
        try key("\r", code: 36, window: window)
        XCTAssertFalse(title.isEditing)
        XCTAssertEqual(values.count, 1)
        XCTAssertEqual(values[0], "Work café 日本語")
        title.controlTextDidEndEditing(.init(name: NSControl.textDidEndEditingNotification))
        XCTAssertEqual(values.count, 1)
        XCTAssertFalse(window.isVisible)
      }
    }
  }

  func testEscapeBlankBlurAndRemovalHaveExactlyOneOutcome() throws {
    let window = makeWindow()
    defer { window.close() }
    let title = RadiusNativeInlineTabTitle(frame: .init(x: 20, y: 20, width: 240, height: 34))
    window.contentView?.addSubview(title)
    let other = NSTextField(frame: .init(x: 20, y: 80, width: 200, height: 24))
    window.contentView?.addSubview(other)
    XCTAssertTrue(window.makeFirstResponder(other))
    let otherEditor = try XCTUnwrap(other.currentEditor() as? NSTextView)
    let originalPadding = otherEditor.textContainer?.lineFragmentPadding
    let originalParagraph = otherEditor.defaultParagraphStyle
    var values: [String?] = []
    XCTAssertTrue(title.beginRename(value: "Old", completion: { values.append($0) }))
    try XCTUnwrap(title.renameField.currentEditor() as? NSTextView).insertText("Cancelled",
      replacementRange: NSRange(location: 0, length: 3))
    try key("\u{1b}", code: 53, window: window)
    XCTAssertEqual(values.count, 1)
    XCTAssertNil(values[0])
    XCTAssertTrue(title.beginRename(value: "  ", completion: { values.append($0) }))
    try key("\r", code: 36, window: window)
    XCTAssertNil(values[1])
    XCTAssertTrue(title.beginRename(value: "Blur saved", completion: { values.append($0) }))
    XCTAssertTrue(window.makeFirstResponder(other))
    XCTAssertEqual(values[2], "Blur saved")
    XCTAssertTrue(window.firstResponder === other.currentEditor())
    XCTAssertEqual(otherEditor.textContainer?.lineFragmentPadding, originalPadding)
    XCTAssertEqual(otherEditor.defaultParagraphStyle, originalParagraph)
    XCTAssertTrue(title.beginRename(value: "Removed", completion: { values.append($0) }))
    title.removeFromSuperview()
    XCTAssertFalse(title.isEditing)
    XCTAssertNil(values[3])
    XCTAssertEqual(values.count, 4)
  }

  func testControllerRenamesStableTargetWithoutSheetAcrossSnapshotUpdates() throws {
    let window = makeWindow()
    defer { window.close() }
    let source = NSView(frame: window.contentView!.bounds)
    window.contentView?.addSubview(source)
    let suite = "RadiusInlineRenameTests.\(UUID())"
    let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
    defer { defaults.removePersistentDomain(forName: suite) }
    var payloads: [[String: Any]] = []
    func state(_ revision: Int, includeTarget: Bool = true) -> RadiusNativeBrowserShellState {
      .init(revision: revision, nativeRevision: revision, nativeLayoutRevision: revision,
        shellId: "rename-shell", activeTabId: 1, sidebarWidth: 320,
        tabs: [.init(tabId: 1, title: "New Chat", active: true)] +
          (includeTarget ? [.init(tabId: 2, title: "Terminal")] : []))
    }
    let controller = RadiusNativeBrowserShellController(sourceView: source, state: state(1),
      intentHandler: { payloads.append($0) },
      sidebarPreferenceStore: .init(defaults: defaults))
    controller.debugSetReducedMotion(true)
    XCTAssertTrue(controller.attach())
    defer { controller.detach() }
    window.contentView?.layoutSubtreeIfNeeded()
    XCTAssertTrue(controller.presentRenameTab(tabId: 2))
    XCTAssertNil(window.attachedSheet)
    let title = try XCTUnwrap(titles(in: window.contentView!).first(where: \.isEditing))
    let editor = try XCTUnwrap(title.renameField.currentEditor() as? NSTextView)
    editor.insertText("My terminal", replacementRange: editor.selectedRange())
    controller.update(state: state(2), animated: false)
    XCTAssertTrue(title.isEditing)
    XCTAssertEqual(editor.string, "My terminal")
    XCTAssertTrue(window.firstResponder === editor)
    try key("\r", code: 36, window: window)
    RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.02))
    let commands = payloads.filter { $0["command"] as? String == "rename-tab" }
    XCTAssertEqual(commands.count, 1)
    XCTAssertEqual(commands.first?["tabId"] as? Int, 2)
    XCTAssertEqual(commands.first?["value"] as? String, "My terminal")
    XCTAssertEqual(commands.first?["sourceRevision"] as? Int, 2)
    XCTAssertTrue(controller.presentRenameTab(tabId: 2))
    controller.update(state: state(3, includeTarget: false), animated: false)
    XCTAssertFalse(title.isEditing)
    RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.02))
    XCTAssertEqual(payloads.filter { $0["command"] as? String == "rename-tab" }.count, 1)
    XCTAssertFalse(controller.presentRenameTab(tabId: 2))
    XCTAssertFalse(window.isVisible)
  }

  func testControllerRenamesGroupedTabsAndSplitMembersInsteadOfTheirGroupHeader() throws {
    for split in [false, true] {
      for pinnedGroup in [false, true] {
        let window = makeWindow()
        defer { window.close() }
        let source = NSView(frame: window.contentView!.bounds)
        window.contentView?.addSubview(source)
        let suite = "RadiusGroupedRenameTests.\(UUID())"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        var payloads: [[String: Any]] = []
        let state = RadiusNativeBrowserShellState(
          revision: 1, nativeRevision: 1, nativeLayoutRevision: 1,
          shellId: "grouped-rename-shell", activeTabId: 1, sidebarWidth: 320,
          tabs: [
            .init(tabId: 1, title: "Outside", active: true),
            .init(tabId: 2, title: "First member"),
            .init(tabId: 3, title: "Second member"),
          ],
          tabGroups: [.init(id: "work", name: "Work", tabIds: [2, 3], pinned: pinnedGroup)],
          splitLayout: split ? .init(slots: [
            .init(id: "outside", root: .leaf(id: "outside", tabId: 1)),
            .init(id: "pair", root: .split(id: "pair", axis: .horizontal,
              children: [.leaf(id: "first", tabId: 2), .leaf(id: "second", tabId: 3)],
              sizes: [0.5, 0.5])),
          ], activeSlotId: "outside", focusedCellId: "outside") : .init()
        )
        let controller = RadiusNativeBrowserShellController(sourceView: source, state: state,
          intentHandler: { payloads.append($0) },
          sidebarPreferenceStore: .init(defaults: defaults))
        controller.debugSetReducedMotion(true)
        XCTAssertTrue(controller.attach())
        defer { controller.detach() }
        window.contentView?.layoutSubtreeIfNeeded()

        // Both the header and its rows contain these IDs. Exercise the full
        // controller lookup, including the non-primary member of a split.
        for tabId in [2, 3] {
          XCTAssertTrue(controller.presentRenameTab(tabId: tabId),
            "split=\(split), pinnedGroup=\(pinnedGroup), tabId=\(tabId)")
          let title = try XCTUnwrap(titles(in: window.contentView!).first(where: \.isEditing))
          let editor = try XCTUnwrap(title.renameField.currentEditor() as? NSTextView)
          XCTAssertEqual(editor.string, tabId == 2 ? "First member" : "Second member")
          editor.insertText("Renamed \(tabId)", replacementRange: editor.selectedRange())
          try key("\r", code: 36, window: window)
          XCTAssertFalse(title.isEditing)
        }
        RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.02))
        let renames = payloads.filter { $0["command"] as? String == "rename-tab" }
        XCTAssertEqual(renames.compactMap { $0["tabId"] as? Int }, [2, 3])
        XCTAssertEqual(renames.compactMap { $0["value"] as? String }, ["Renamed 2", "Renamed 3"])
        XCTAssertNil(window.attachedSheet)
        XCTAssertFalse(window.isVisible)
      }
    }
  }

  func testMarkedTextIsNotSubmittedOrCancelledAndTabTraversalKeepsNewFocus() throws {
    let window = makeWindow()
    defer { window.close() }
    let title = RadiusNativeInlineTabTitle(frame: .init(x: 10, y: 10, width: 250, height: 34))
    let next = NSTextField(frame: .init(x: 10, y: 60, width: 250, height: 24))
    window.contentView?.addSubview(title)
    window.contentView?.addSubview(next)
    var values: [String?] = []
    XCTAssertTrue(title.beginRename(value: "Old", completion: { values.append($0) }))
    let editor = try XCTUnwrap(title.renameField.currentEditor() as? NSTextView)
    editor.setMarkedText("日本", selectedRange: .init(location: 2, length: 0),
      replacementRange: editor.selectedRange())
    for selector in [#selector(NSResponder.insertNewline(_:)), #selector(NSResponder.cancelOperation(_:))] {
      XCTAssertFalse(title.control(title.renameField, textView: editor, doCommandBy: selector))
      XCTAssertTrue(title.isEditing)
      XCTAssertTrue(values.isEmpty)
    }
    editor.unmarkText()
    title.renameField.nextKeyView = next
    try key("\t", code: 48, window: window)
    XCTAssertFalse(title.isEditing)
    XCTAssertEqual(values.count, 1)
    XCTAssertEqual(values[0], "日本")
    XCTAssertTrue(window.firstResponder === next.currentEditor())
  }

  private func withPendingRenameShell(split: Bool = false, pinnedGroup: Bool = false, pinnedTabs: Bool = false,
    _ body: (RadiusNativeBrowserShellController, NSWindow,
      (String, Int, String, Bool) -> Void, () -> [[String: Any]]) throws -> Void) throws {
    let window = makeWindow()
    defer { window.close() }
    let canvas = try XCTUnwrap(window.contentView)
    let source = NSView(frame: canvas.bounds)
    canvas.addSubview(source)
    let suite = "RadiusPendingRename.\(UUID())"
    let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
    defer { defaults.removePersistentDomain(forName: suite) }
    func state(_ title: String, _ revision: Int, _ shellId: String, _ include: Bool)
      -> RadiusNativeBrowserShellState {
      .init(revision: revision, nativeRevision: revision, nativeLayoutRevision: revision,
        shellId: shellId, activeTabId: 1, sidebarWidth: 320,
        tabs: [.init(tabId: 1, title: "Outside", active: true)] + (include ? [
          .init(tabId: 2, title: "First member", pinned: pinnedTabs),
          .init(tabId: 3, title: title, pinned: pinnedTabs)
        ] : []),
        tabGroups: include && !pinnedTabs ? [.init(id: "work", name: "Work", tabIds: [2, 3], pinned: pinnedGroup)] : [],
        splitLayout: include && split ? .init(slots: [
          .init(id: "pair", root: .split(id: "pair", axis: .horizontal,
            children: [.leaf(id: "first", tabId: 2), .leaf(id: "second", tabId: 3)], sizes: [0.5, 0.5]))
        ]) : .init())
    }
    var commands: [[String: Any]] = []
    let controller = RadiusNativeBrowserShellController(sourceView: source,
      state: state("Original title", 1, suite, true), intentHandler: { commands.append($0) },
      sidebarPreferenceStore: .init(defaults: defaults))
    controller.debugSetReducedMotion(true)
    XCTAssertTrue(controller.attach())
    defer { controller.detach() }
    canvas.layoutSubtreeIfNeeded()
    try body(controller, window, { title, revision, shellId, include in
      controller.update(state: state(title, revision, shellId.isEmpty ? suite : shellId, include), animated: false)
      canvas.layoutSubtreeIfNeeded()
    }, { commands.filter { $0["command"] as? String == "rename-tab" } })
    XCTAssertFalse(window.isVisible)
  }

  private func commitTitle(_ value: String, controller: RadiusNativeBrowserShellController,
    window: NSWindow, blur: Bool = false) throws -> RadiusNativeInlineTabTitle {
    XCTAssertTrue(controller.presentRenameTab(tabId: 3))
    let title = try XCTUnwrap(titles(in: try XCTUnwrap(window.contentView)).first(where: \.isEditing))
    let editor = try XCTUnwrap(title.renameField.currentEditor() as? NSTextView)
    editor.insertText(value, replacementRange: editor.selectedRange())
    if blur {
      let other = NSTextField(frame: .init(x: 500, y: 100, width: 200, height: 24))
      window.contentView?.addSubview(other)
      XCTAssertTrue(window.makeFirstResponder(other))
    } else {
      try key("\r", code: 36, window: window)
    }
    XCTAssertFalse(title.isEditing)
    XCTAssertTrue(title.renameField.isHidden)
    return title
  }

  private func acknowledgeRename(_ command: [String: Any], status: RadiusNativeCommandStatus,
    controller: RadiusNativeBrowserShellController) throws {
    XCTAssertTrue(controller.acknowledge(commandResult: .init(
      shellId: try XCTUnwrap(command["shellId"] as? String),
      commandId: try XCTUnwrap(command["commandId"] as? String),
      sourceRevision: try XCTUnwrap(command["sourceRevision"] as? Int),
      sourceNativeRevision: try XCTUnwrap(command["sourceNativeRevision"] as? Int),
      sourceNativeLayoutRevision: try XCTUnwrap(command["sourceNativeLayoutRevision"] as? Int),
      status: status, acceptedRevision: nil, acceptedLayoutRevision: nil, message: nil)))
  }

  func testCommittedTitleStaysVisibleUntilItsSnapshotArrives() throws {
    for split in [false, true] {
      for pinnedGroup in [false, true] {
        for blur in [false, true] {
          try withPendingRenameShell(split: split, pinnedGroup: pinnedGroup) { controller, window, publish, commands in
            let title = try commitTitle("  diagnostics  ", controller: controller, window: window, blur: blur)
            // The first resting frame must not expose the old label while the
            // command is crossing the renderer bridge.
            XCTAssertEqual(title.stringValue, "diagnostics")
            let pending = try capture(title, name: "pending-\(split)-\(pinnedGroup)-\(blur)")
            RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.02))
            let command = try XCTUnwrap(commands().last)
            XCTAssertEqual(commands().count, 1)
            XCTAssertEqual(command["value"] as? String, "diagnostics")
            XCTAssertEqual(controller.state.tabs.first { $0.tabId == 3 }?.title, "Original title")
            publish("Original title", 2, "", true)
            XCTAssertEqual(title.stringValue, "diagnostics", "Unrelated snapshots must not flash the old title")
            // A hover/style refresh also assigns the row's unchanged title.
            title.stringValue = "Original title"
            XCTAssertEqual(title.stringValue, "diagnostics")
            try acknowledgeRename(command, status: .accepted, controller: controller)
            XCTAssertEqual(title.stringValue, "diagnostics", "Acceptance may precede the title snapshot")
            publish("diagnostics", 3, "", true)
            let settled = try capture(title, name: "settled-\(split)-\(pinnedGroup)-\(blur)")
            XCTAssertEqual(pending.representation(using: .png, properties: [:]),
              settled.representation(using: .png, properties: [:]), "Pending and committed glyphs must match")
            publish("Later authoritative title", 4, "", true)
            XCTAssertEqual(title.stringValue, "Later authoritative title")
          }
        }
      }
    }
  }

  func testNormalizedRenameRetiresWhenStorageSnapshotArrives() throws {
    let cases: [(String, String)] = [
      ("  Work   notes  ", "Work notes"),
      ("\u{FEFF}Work\t\u{00A0}\u{2028}notes\u{FEFF}", "Work notes"),
      (String(repeating: "x", count: 170), String(repeating: "x", count: 160)),
      (String(repeating: "x", count: 159) + " end", String(repeating: "x", count: 159)),
      (String(repeating: "x", count: 159) + "😀", String(repeating: "x", count: 159)),
      (String(repeating: "😀", count: 81), String(repeating: "😀", count: 80)),
    ]
    for (input, expected) in cases {
      try withPendingRenameShell { controller, window, publish, commands in
        let title = try commitTitle(input, controller: controller, window: window)
        XCTAssertEqual(title.stringValue, expected)
        RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.02))
        let command = try XCTUnwrap(commands().last)
        XCTAssertEqual(command["value"] as? String, expected)
        publish("Original title", 2, "", true)
        XCTAssertEqual(title.stringValue, expected)
        try acknowledgeRename(command, status: .accepted, controller: controller)
        publish(expected, 3, "", true)
        XCTAssertNil(title.pendingRenameValue)
        publish("Later page title", 4, "", true)
        XCTAssertEqual(title.stringValue, "Later page title")
      }
    }
  }

  func testPinnedSplitEditorSeedsEachPaneFromItsOwnPendingRename() throws {
    try withPendingRenameShell(split: true, pinnedTabs: true) { controller, window, _, commands in
      let title = try commitTitle("Second renamed", controller: controller, window: window)
      XCTAssertTrue(controller.presentRenameTab(tabId: 2))
      let otherTitle = try XCTUnwrap(titles(in: window.contentView!).first(where: \.isEditing))
      XCTAssertTrue(otherTitle === title, "Exercise the pinned split's shared title surface")
      var editor = try XCTUnwrap(title.renameField.currentEditor() as? NSTextView)
      XCTAssertEqual(editor.string, "First member")
      // Committing an unchanged pane must not clear the other pane's pending title.
      try key("\r", code: 36, window: window)
      XCTAssertEqual(title.stringValue, "Second renamed")
      XCTAssertTrue(controller.presentRenameTab(tabId: 2))
      editor = try XCTUnwrap(title.renameField.currentEditor() as? NSTextView)
      editor.insertText("First renamed", replacementRange: editor.selectedRange())
      // Switching directly between panes commits the old editor and opens the
      // requested pane even though both use the same native label.
      XCTAssertTrue(controller.presentRenameTab(tabId: 3))
      editor = try XCTUnwrap(title.renameField.currentEditor() as? NSTextView)
      XCTAssertEqual(editor.string, "Second renamed")
      try key("\u{1b}", code: 53, window: window)
      XCTAssertEqual(title.stringValue, "First renamed")
      XCTAssertTrue(controller.presentRenameTab(tabId: 2))
      XCTAssertEqual(title.renameField.currentEditor()?.string, "First renamed")
      try key("\u{1b}", code: 53, window: window)
      RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.02))
      XCTAssertEqual(commands().compactMap { $0["tabId"] as? Int }, [3, 2, 2])
      XCTAssertEqual(commands().compactMap { $0["value"] as? String },
        ["Second renamed", "First member", "First renamed"])
    }
  }

  func testRejectedRenameRestoresTheLatestObservedTitle() throws {
    for status: RadiusNativeCommandStatus in [.failed, .rejected] {
      try withPendingRenameShell { controller, window, publish, commands in
        let title = try commitTitle("diagnostics", controller: controller, window: window)
        RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.02))
        let command = try XCTUnwrap(commands().last)
        publish("Updated page title", 2, "", true)
        XCTAssertEqual(title.stringValue, "diagnostics")
        try acknowledgeRename(command, status: status, controller: controller)
        XCTAssertEqual(title.stringValue, "Updated page title")
      }
    }
  }

  func testSecondRenameStartsFromThePendingTitleAndIgnoresTheFirstResult() throws {
    try withPendingRenameShell { controller, window, publish, commands in
      let title = try commitTitle("First rename", controller: controller, window: window)
      RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.02))
      let first = try XCTUnwrap(commands().last)
      XCTAssertTrue(controller.presentRenameTab(tabId: 3))
      let editor = try XCTUnwrap(title.renameField.currentEditor() as? NSTextView)
      XCTAssertEqual(editor.string, "First rename")
      editor.insertText("Second rename", replacementRange: editor.selectedRange())
      try key("\r", code: 36, window: window)
      RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.02))
      XCTAssertEqual(commands().count, 2)
      let second = try XCTUnwrap(commands().last)
      try acknowledgeRename(first, status: .failed, controller: controller)
      XCTAssertEqual(title.stringValue, "Second rename")
      publish("First rename", 2, "", true)
      XCTAssertEqual(title.stringValue, "Second rename")
      publish("Second rename", 3, "", true)
      try acknowledgeRename(second, status: .accepted, controller: controller)
      publish("Later title", 4, "", true)
      XCTAssertEqual(title.stringValue, "Later title")
    }
  }

  func testCancelledReeditKeepsPendingRenameAndRemovedTabsDoNotRetainIt() throws {
    try withPendingRenameShell { controller, window, publish, commands in
      let title = try commitTitle("diagnostics", controller: controller, window: window)
      XCTAssertTrue(controller.presentRenameTab(tabId: 3))
      let editor = try XCTUnwrap(title.renameField.currentEditor() as? NSTextView)
      editor.insertText("Cancelled", replacementRange: editor.selectedRange())
      try key("\u{1b}", code: 53, window: window)
      XCTAssertEqual(title.stringValue, "diagnostics")
      RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.02))
      XCTAssertEqual(commands().count, 1)
      publish("Original title", 2, "", false)
      publish("Recreated tab", 3, "", true)
      XCTAssertTrue(controller.presentRenameTab(tabId: 3))
      let recreated = try XCTUnwrap(titles(in: window.contentView!).first(where: \.isEditing))
      XCTAssertEqual(recreated.renameField.currentEditor()?.string, "Recreated tab")
      try key("\u{1b}", code: 53, window: window)
    }
  }

  func testNewShellCannotInheritPendingRename() throws {
    try withPendingRenameShell { controller, window, publish, _ in
      _ = try commitTitle("diagnostics", controller: controller, window: window)
      publish("Other shell title", 2, "different-shell", true)
      XCTAssertTrue(controller.presentRenameTab(tabId: 3))
      let title = try XCTUnwrap(titles(in: window.contentView!).first(where: \.isEditing))
      XCTAssertEqual(title.renameField.currentEditor()?.string, "Other shell title")
      try key("\u{1b}", code: 53, window: window)
    }
  }

  func testUnchangedRenameDoesNotWaitForANoopSnapshot() throws {
    try withPendingRenameShell { controller, window, publish, _ in
      let title = try commitTitle("Original title", controller: controller, window: window)
      XCTAssertNil(title.pendingRenameValue)
      publish("Later page title", 2, "", true)
      XCTAssertEqual(title.stringValue, "Later page title")
    }
  }

}
