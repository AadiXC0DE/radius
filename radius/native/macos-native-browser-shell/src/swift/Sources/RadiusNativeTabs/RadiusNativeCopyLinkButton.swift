import AppKit
import QuartzCore

/// Copy confirmation lives in the existing button, without moving its hit target
/// or taking focus away from the page.
final class RadiusNativeCopyLinkButton: RadiusNativeSidebarActionButton {
  // This is readable confirmation dwell, not an animation or input delay.
  static let confirmationDuration: TimeInterval = 1.2
  // Core Animation stores CATransition under this key, regardless of forKey.
  private static let transitionKey = kCATransition
  private var resetWorkItem: DispatchWorkItem?
  private var tabId: Int?
  private var url = ""
  private var reducedMotion = false
  private(set) var showsCopyConfirmation = false

  var writeLink: (String) -> Bool = { url in
    NSPasteboard.general.clearContents()
    return NSPasteboard.general.setString(url, forType: .string)
  }

  override init(frame frameRect: NSRect) {
    super.init(frame: frameRect)
    image = NSImage(systemSymbolName: "link", accessibilityDescription: "Copy Link")
    imagePosition = .imageOnly
    imageScaling = .scaleProportionallyDown
    setAccessibilityLabel("Copy Link")
    setAccessibilityIdentifier("radius.sidebar.copy-link")
    RadiusNativeTooltip.install(on: self, title: "Copy Link", shortcut: "⌘⇧C")
    isEnabled = false
  }
  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
  deinit { resetWorkItem?.cancel() }

  func updateLink(tabId: Int?, url: String, reducedMotion: Bool) {
    self.reducedMotion = reducedMotion
    if self.tabId != tabId || self.url != url { resetCopyFeedback() }
    self.tabId = tabId
    self.url = url
    isEnabled = tabId != nil && !url.isEmpty
    if reducedMotion { layer?.removeAnimation(forKey: Self.transitionKey) }
  }

  @discardableResult
  func copyLink() -> Bool {
    guard isEnabled, !url.isEmpty else { return false }
    guard writeLink(url) else {
      resetCopyFeedback()
      return false
    }
    resetWorkItem?.cancel()
    presentConfirmation(true, animated: true)
    NSAccessibility.post(element: self, notification: .announcementRequested, userInfo: [
      .announcement: "Link copied",
      .priority: NSAccessibilityPriorityLevel.medium.rawValue,
    ])
    let reset = DispatchWorkItem { [weak self] in self?.resetCopyFeedback(animated: true) }
    resetWorkItem = reset
    DispatchQueue.main.asyncAfter(deadline: .now() + Self.confirmationDuration, execute: reset)
    return true
  }

  func resetCopyFeedback(animated: Bool = false) {
    resetWorkItem?.cancel()
    resetWorkItem = nil
    presentConfirmation(false, animated: animated)
    if !animated { layer?.removeAnimation(forKey: Self.transitionKey) }
  }

  private func presentConfirmation(_ copied: Bool, animated: Bool) {
    guard showsCopyConfirmation != copied else { return }
    showsCopyConfirmation = copied
    layer?.removeAnimation(forKey: Self.transitionKey)
    image = NSImage(systemSymbolName: copied ? "checkmark" : "link",
      accessibilityDescription: copied ? "Link copied" : "Copy Link")
    RadiusNativeTooltip.install(on: self, title: copied ? "Copied" : "Copy Link", shortcut: "⌘⇧C")
    setAccessibilityValue(copied ? "Copied" : nil)
    if animated, !reducedMotion, window != nil {
      let transition = CATransition()
      transition.type = .fade
      transition.duration = RadiusNativeMotionConfiguration.interactionDurationMilliseconds / 1_000
      transition.timingFunction = CAMediaTimingFunction(name: .easeOut)
      layer?.add(transition, forKey: Self.transitionKey)
    }
  }
}
