import AppKit
import Foundation

enum RadiusNativeRenameTarget: Equatable, Sendable {
  case tab(tabId: Int, currentValue: String)
  case group(groupId: String, currentValue: String)

  var messageText: String {
    switch self {
    case .tab: "Rename Tab"
    case .group: "Rename Tab Group"
    }
  }

  var informativeText: String {
    switch self {
    case .tab: "Enter a name for this tab."
    case .group: "Enter a name for this tab group."
    }
  }

  var currentValue: String {
    switch self {
    case .tab(_, let currentValue), .group(_, let currentValue): currentValue
    }
  }

  var accessibilityNamespace: String {
    switch self {
    case .tab: "radius.rename-tab"
    case .group: "radius.rename-group"
    }
  }

  func intent(submittedValue: String) -> RadiusNativeShellIntent? {
    let value = submittedValue.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !value.isEmpty else { return nil }
    switch self {
    case .tab(let tabId, _):
      return .tabCommand(tabId: tabId, command: .renameTab, value: value)
    case .group(let groupId, _):
      return .groupCommand(groupId: groupId, command: .renameGroup, value: value)
    }
  }
}

@MainActor
final class RadiusNativeRenameSheetSession {
  let alert: NSAlert
  let field: NSTextField

  private let target: RadiusNativeRenameTarget
  private let commit: (RadiusNativeShellIntent) -> Void
  private let finish: () -> Void
  private weak var parentWindow: NSWindow?
  private(set) var isPresented = false

  init(
    target: RadiusNativeRenameTarget,
    commit: @escaping (RadiusNativeShellIntent) -> Void,
    finish: @escaping () -> Void
  ) {
    self.target = target
    self.commit = commit
    self.finish = finish

    let alert = NSAlert()
    alert.messageText = target.messageText
    alert.informativeText = target.informativeText
    let renameButton = alert.addButton(withTitle: "Rename")
    let cancelButton = alert.addButton(withTitle: "Cancel")
    renameButton.setAccessibilityIdentifier("\(target.accessibilityNamespace).submit")
    cancelButton.setAccessibilityIdentifier("\(target.accessibilityNamespace).cancel")

    let field = RadiusNativeTextField(string: target.currentValue)
    field.frame = CGRect(x: 0, y: 0, width: 280, height: 24)
    field.setAccessibilityIdentifier("\(target.accessibilityNamespace).field")
    alert.accessoryView = field
    alert.window.initialFirstResponder = field

    self.alert = alert
    self.field = field
  }

  @discardableResult
  func present(on parentWindow: NSWindow) -> Bool {
    guard !isPresented else { return false }
    self.parentWindow = parentWindow
    isPresented = true
    alert.beginSheetModal(for: parentWindow) { [weak self] response in
      guard let self else { return }
      self.isPresented = false
      self.parentWindow = nil
      defer { self.finish() }
      guard response == .alertFirstButtonReturn,
        let intent = self.target.intent(submittedValue: self.field.stringValue)
      else { return }
      self.commit(intent)
    }
    DispatchQueue.main.async { [weak field] in field?.selectText(nil) }
    return true
  }

  func dismiss() {
    guard isPresented else { return }
    if let parentWindow, parentWindow.attachedSheet === alert.window {
      parentWindow.endSheet(alert.window, returnCode: .cancel)
    } else {
      alert.window.orderOut(nil)
      isPresented = false
      parentWindow = nil
      finish()
    }
  }
}
