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
}
