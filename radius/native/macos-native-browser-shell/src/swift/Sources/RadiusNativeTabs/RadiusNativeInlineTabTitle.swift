import AppKit

/// The resting label and its field editor share one row-owned geometry box.
/// Browser snapshots may refresh the label without replacing an in-flight draft.
@MainActor
final class RadiusNativeInlineTabTitle: RadiusNativeTabLabel, NSTextFieldDelegate {
  private var field: RadiusNativeTextField?
  var renameField: RadiusNativeTextField {
    if let field { return field }
    let field = makeRenameField()
    self.field = field
    addSubview(field)
    needsLayout = true
    return field
  }
  private(set) var isEditing = false
  // Keep the submitted text painted while its authoritative snapshot travels
  // back to AppKit. Hover/layout refreshes still update the underlying label.
  var pendingRenameValue: String? {
    didSet { if pendingRenameValue != oldValue { needsDisplay = true } }
  }
  override var stringValue: String {
    get { pendingRenameValue ?? super.stringValue }
    set { super.stringValue = newValue }
  }
  var onEditingChanged: (() -> Void)?
  private var completion: ((String?) -> Void)?
  private var outsideClickMonitor: Any?
  private var restoreFieldEditorStyle: (() -> Void)?

  private func makeRenameField() -> RadiusNativeTextField {
    let renameField = RadiusNativeTextField(frame: .zero)
    renameField.isEditable = true
    renameField.isSelectable = true
    renameField.isBordered = false
    renameField.isBezeled = false
    // Renaming stays part of the tab title, with AppKit retaining text editing,
    // selection, accessibility, and input-method handling.
    renameField.drawsBackground = false
    renameField.backgroundColor = .clear
    renameField.textColor = textColor
    renameField.focusRingType = .none
    renameField.usesSingleLineMode = true
    renameField.cell?.isScrollable = true
    renameField.delegate = self
    renameField.setAccessibilityLabel("Tab name")
    renameField.setAccessibilityIdentifier("radius.rename-tab.field")
    renameField.isHidden = true
    return renameField
  }

  override func draw(_ dirtyRect: NSRect) {
    if !isEditing { super.draw(dirtyRect) }
  }

  override func layout() {
    super.layout()
    guard let renameField = field else { return }
    let height = min(bounds.height, lineHeight)
    renameField.frame = CGRect(x: 0, y: floor((bounds.height - height) / 2),
      width: bounds.width, height: height)
    renameField.font = font
    renameField.textColor = textColor
  }

  @discardableResult
  func beginRename(value: String, completion: @escaping (String?) -> Void) -> Bool {
    guard let window, !isEditing else { return false }
    self.completion = completion
    isEditing = true
    renameField.stringValue = value
    renameField.isHidden = false
    needsLayout = true
    onEditingChanged?()
    superview?.layoutSubtreeIfNeeded()
    layoutSubtreeIfNeeded()
    guard !isHiddenOrHasHiddenAncestor, bounds.width > 0,
      window.makeFirstResponder(renameField) else {
      finishRename(commit: false)
      return false
    }
    if let editor = renameField.currentEditor() as? NSTextView {
      // AppKit shares this editor with other controls in the window.
      let originalParagraphStyle = editor.defaultParagraphStyle
      let originalPadding = editor.textContainer?.lineFragmentPadding ?? 0
      let originalTypingAttributes = editor.typingAttributes
      restoreFieldEditorStyle = { [weak editor] in
        editor?.defaultParagraphStyle = originalParagraphStyle
        editor?.textContainer?.lineFragmentPadding = originalPadding
        editor?.typingAttributes = originalTypingAttributes
      }
      // NSTextField's default two-point text inset is absent from the label.
      editor.textContainer?.lineFragmentPadding = 0
      editor.defaultParagraphStyle = titleParagraphStyle
      editor.textStorage?.addAttribute(.paragraphStyle, value: titleParagraphStyle,
        range: NSRange(location: 0, length: editor.string.utf16.count))
      editor.selectAll(nil)
      editor.typingAttributes[.paragraphStyle] = titleParagraphStyle
    }
    outsideClickMonitor = NSEvent.addLocalMonitorForEvents(
      matching: [.leftMouseDown, .rightMouseDown, .otherMouseDown]
    ) { [weak self] event in
      guard let self, self.isEditing else { return event }
      if event.window !== self.window ||
        !self.bounds.contains(self.convert(event.locationInWindow, from: nil)) {
        // End only our edit; the original event still reaches its destination.
        self.finishRename(commit: true)
      }
      return event
    }
    needsDisplay = true
    return true
  }

  // Keep submitted/pending names stable under the renderer's
  // normalizeTabTitleOverride (tab-title-override-metadata.ts). JavaScript's
  // whitespace set differs from Foundation's, and its limit counts UTF-16.
  private static let renameWhitespace = CharacterSet(charactersIn:
    "\u{0009}\u{000A}\u{000B}\u{000C}\u{000D}\u{0020}\u{00A0}\u{1680}" +
    "\u{2000}\u{2001}\u{2002}\u{2003}\u{2004}\u{2005}\u{2006}\u{2007}" +
    "\u{2008}\u{2009}\u{200A}\u{2028}\u{2029}\u{202F}\u{205F}\u{3000}\u{FEFF}")

  private static func normalizedRenameValue(_ value: String) -> String {
    let collapsed = value.components(separatedBy: renameWhitespace)
      .filter { !$0.isEmpty }.joined(separator: " ")
    var units = Array(collapsed.utf16.prefix(160))
    // Do not send a split surrogate; trim a space exposed by truncation so
    // repeated normalization by the metadata writer/reader is a no-op.
    if let last = units.last, (0xD800...0xDBFF).contains(last) { units.removeLast() }
    return String(decoding: units, as: UTF16.self).trimmingCharacters(in: CharacterSet(charactersIn: " "))
  }

  func finishRename(commit: Bool, restoreRowFocus: Bool = false) {
    guard isEditing else { return }
    let value = Self.normalizedRenameValue(renameField.currentEditor()?.string ?? renameField.stringValue)
    let completion = self.completion
    self.completion = nil
    if commit && !value.isEmpty { pendingRenameValue = value }
    isEditing = false // Reentrant end-edit notifications cannot submit twice.
    restoreFieldEditorStyle?()
    restoreFieldEditorStyle = nil
    if let outsideClickMonitor { NSEvent.removeMonitor(outsideClickMonitor) }
    outsideClickMonitor = nil
    if let editor = renameField.currentEditor(), window?.firstResponder === editor {
      if restoreRowFocus { window?.makeFirstResponder(superview) }
      else { _ = renameField.abortEditing() }
    }
    renameField.isHidden = true
    onEditingChanged?()
    needsDisplay = true
    completion?(commit && !value.isEmpty ? value : nil)
  }

  func controlTextDidEndEditing(_ notification: Notification) {
    finishRename(commit: true)
  }

  func control(_ control: NSControl, textView: NSTextView,
               doCommandBy commandSelector: Selector) -> Bool {
    // Let the input method consume Return/Escape while composing marked text.
    guard !textView.hasMarkedText() else { return false }
    if commandSelector == #selector(NSResponder.cancelOperation(_:)) {
      finishRename(commit: false, restoreRowFocus: true)
      return true
    }
    if commandSelector == #selector(NSResponder.insertNewline(_:)) {
      finishRename(commit: true, restoreRowFocus: true)
      return true
    }
    return false
  }

  override func viewWillMove(toWindow newWindow: NSWindow?) {
    if newWindow !== window { finishRename(commit: false) }
    super.viewWillMove(toWindow: newWindow)
  }

  override func removeFromSuperview() {
    finishRename(commit: false)
    super.removeFromSuperview()
  }
}
