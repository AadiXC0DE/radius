import AppKit
import QuartzCore
import XCTest
@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeCopyLinkButtonTests: XCTestCase {
  private func makeButton(reducedMotion: Bool = true) -> RadiusNativeCopyLinkButton {
    let button = RadiusNativeCopyLinkButton(frame: CGRect(x: 8, y: 8, width: 24, height: 24))
    button.writeLink = { _ in true }
    button.updateLink(tabId: 11, url: "https://example.test/", reducedMotion: reducedMotion)
    return button
  }

  func testSuccessfulCopyConfirmsTheExactLinkWithoutChangingTheHitTarget() throws {
    // Never read or replace the user's clipboard during verification.
    let pasteboard = NSPasteboard(name: .init("RadiusCopyLinkTests.\(UUID().uuidString)"))
    defer { pasteboard.releaseGlobally() }
    let button = makeButton()
    button.writeLink = { url in
      pasteboard.clearContents()
      return pasteboard.setString(url, forType: .string)
    }
    let originalFrame = button.frame
    let originalImage = try XCTUnwrap(button.image)
    XCTAssertTrue(button.copyLink())
    XCTAssertEqual(pasteboard.string(forType: .string), "https://example.test/")
    XCTAssertTrue(button.showsCopyConfirmation)
    XCTAssertFalse(button.image === originalImage)
    XCTAssertEqual(RadiusNativeTooltip.content(for: button)?.title, "Copied")
    XCTAssertEqual(button.accessibilityValue() as? String, "Copied")
    XCTAssertEqual(button.accessibilityLabel(), "Copy Link")
    XCTAssertNil(button.toolTip)
    XCTAssertEqual(RadiusNativeTooltip.content(for: button)?.shortcut, "⌘⇧C")
    XCTAssertEqual(button.frame, originalFrame)
    button.resetCopyFeedback()
    XCTAssertFalse(button.showsCopyConfirmation)
    XCTAssertEqual(RadiusNativeTooltip.content(for: button)?.shortcut, "⌘⇧C")
    XCTAssertEqual(RadiusNativeTooltip.content(for: button)?.title, "Copy Link")
    XCTAssertNil(button.accessibilityValue())
    XCTAssertEqual(button.frame, originalFrame)
  }

  func testFailedWriteDoesNotShowSuccessOrLeaveAnOldConfirmation() {
    let button = makeButton()
    XCTAssertTrue(button.copyLink())
    button.writeLink = { _ in false }
    XCTAssertFalse(button.copyLink())
    XCTAssertFalse(button.showsCopyConfirmation)
    XCTAssertEqual(RadiusNativeTooltip.content(for: button)?.shortcut, "⌘⇧C")
    XCTAssertEqual(RadiusNativeTooltip.content(for: button)?.title, "Copy Link")
    XCTAssertNil(button.accessibilityValue())
  }

  func testMissingTabOrEmptyURLNeverWritesToTheClipboard() {
    let button = makeButton()
    button.writeLink = { _ in XCTFail("An unavailable link must not clear the clipboard"); return false }
    for (id, url) in [(nil as Int?, "https://example.test/"), (11, ""), (nil, "")] {
      button.updateLink(tabId: id, url: url, reducedMotion: true)
      XCTAssertFalse(button.isEnabled)
      XCTAssertFalse(button.copyLink())
      XCTAssertFalse(button.showsCopyConfirmation)
    }
  }

  func testConfirmationSurvivesRepaintButResetsForAnotherTabOrNavigation() {
    let button = makeButton()
    XCTAssertTrue(button.copyLink())
    for dark in [true, false] {
      button.update(dark: dark)
      button.updateLink(tabId: 11, url: "https://example.test/", reducedMotion: true)
      XCTAssertTrue(button.showsCopyConfirmation)
    }
    button.updateLink(tabId: 12, url: "https://example.test/", reducedMotion: true)
    XCTAssertFalse(button.showsCopyConfirmation, "Even another tab with the same URL is a new target")
    XCTAssertTrue(button.copyLink())
    button.updateLink(tabId: 12, url: "https://example.test/next", reducedMotion: true)
    XCTAssertFalse(button.showsCopyConfirmation)
    XCTAssertTrue(button.copyLink())
    button.updateLink(tabId: nil, url: "", reducedMotion: true)
    XCTAssertFalse(button.showsCopyConfirmation)
  }

  func testConfirmationUsesSharedTimingAndReducedMotionIsImmediate() throws {
    let window = NSWindow(contentRect: CGRect(x: 0, y: 0, width: 80, height: 80),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    defer { window.close() }
    let button = makeButton(reducedMotion: false)
    let canvas = NSView(frame: CGRect(x: 0, y: 0, width: 80, height: 80))
    window.contentView = canvas
    canvas.addSubview(button)
    canvas.layoutSubtreeIfNeeded()
    XCTAssertTrue(button.window === window)
    XCTAssertNotNil(button.layer)
    // Freeze the layer clock so an 80 ms transition cannot finish while AppKit
    // delivers the accessibility announcement on a loaded test machine.
    button.layer?.speed = 0
    XCTAssertTrue(button.copyLink())
    let checkmark = try XCTUnwrap(button.layer?.sublayers?.first { $0.name == "radius.copy-link.checkmark" } as? CAShapeLayer)
    XCTAssertNil(button.image)
    XCTAssertFalse(checkmark.isHidden)
    XCTAssertEqual(checkmark.strokeEnd, 1)
    if !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion {
      let draw = try XCTUnwrap(checkmark.animation(forKey: "radius.copy-link.draw") as? CABasicAnimation)
      XCTAssertEqual(draw.keyPath, "strokeEnd")
      XCTAssertEqual(draw.fromValue as? Int, 0)
      XCTAssertEqual(draw.toValue as? Int, 1)
      XCTAssertEqual(draw.duration, RadiusNativeMotionConfiguration.interactionDurationMilliseconds / 1_000)
    }
    XCTAssertNil(button.layer?.animation(forKey: kCATransition))
    button.updateLink(tabId: 11, url: "https://example.test/", reducedMotion: true)
    XCTAssertNil(checkmark.animation(forKey: "radius.copy-link.draw"))
    XCTAssertNil(button.layer?.animation(forKey: kCATransition))
    XCTAssertTrue(button.showsCopyConfirmation)
    button.resetCopyFeedback(animated: true)
    XCTAssertTrue(button.copyLink())
    XCTAssertTrue(button.showsCopyConfirmation)
    XCTAssertNil(button.layer?.animation(forKey: kCATransition))
    XCTAssertNil(checkmark.animation(forKey: "radius.copy-link.draw"))
    button.removeFromSuperview()
    XCTAssertFalse(button.showsCopyConfirmation)
    XCTAssertTrue(checkmark.isHidden)
    XCTAssertFalse(window.isVisible)
  }

  func testHoverMatchesSiteSettingsInBothAppearances() throws {
    let window = NSWindow(contentRect: CGRect(x: 0, y: 0, width: 80, height: 80),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    defer { window.close() }
    let button = makeButton()
    window.contentView?.addSubview(button)
    window.contentView?.layoutSubtreeIfNeeded()
    let enter = try XCTUnwrap(NSEvent.enterExitEvent(with: .mouseEntered,
      location: .zero, modifierFlags: [], timestamp: 0, windowNumber: 0,
      context: nil, eventNumber: 0, trackingNumber: 0, userData: nil))
    for dark in [false, true] {
      button.update(dark: dark)
      button.mouseEntered(with: enter)
      let sitePaint = RadiusNativeURLBarActionPaint.resolve(kind: .site,
        theme: .init(dark: dark), enabled: true, hovered: true, menuOpen: false, bookmarked: false)
      let actual = try XCTUnwrap(button.layer?.backgroundColor)
      let expected = try XCTUnwrap(NSColor(cgColor: sitePaint.background.chromeCGColor))
      XCTAssertEqual(NSColor(cgColor: actual), expected)
      button.mouseExited(with: enter)
      XCTAssertEqual(button.layer?.backgroundColor?.alpha, 0)
    }
  }

  func testCheckmarkPointsUpAndSharesTheLinkTint() throws {
    let button = makeButton()
    XCTAssertTrue(button.isFlipped)
    for dark in [false, true] {
      button.update(dark: dark)
      let linkTint = try XCTUnwrap(button.contentTintColor)
      XCTAssertTrue(button.copyLink())
      let checkmark = try XCTUnwrap(button.layer?.sublayers?.first { $0.name == "radius.copy-link.checkmark" } as? CAShapeLayer)
      XCTAssertEqual(checkmark.strokeColor, linkTint.cgColor)
      var points: [CGPoint] = []
      try XCTUnwrap(checkmark.path).applyWithBlock { element in
        points.append(element.pointee.points[0])
      }
      XCTAssertEqual(points.count, 3)
      XCTAssertGreaterThan(points[1].y, points[0].y, "The elbow must descend in flipped coordinates")
      XCTAssertLessThan(points[2].y, points[0].y, "The long stroke must rise above the start")
      button.resetCopyFeedback()
      XCTAssertEqual(button.contentTintColor, linkTint)
    }
  }

  func testRepeatedCopyRestartsConfirmationDwellAndThenRestoresLink() async throws {
    let button = makeButton()
    XCTAssertTrue(button.copyLink())
    try await Task.sleep(nanoseconds: 700_000_000)
    XCTAssertTrue(button.copyLink())
    try await Task.sleep(nanoseconds: 700_000_000)
    XCTAssertTrue(button.showsCopyConfirmation, "The first click's timer must not clear the second click")
    try await Task.sleep(nanoseconds: 800_000_000)
    XCTAssertFalse(button.showsCopyConfirmation)
    XCTAssertEqual(RadiusNativeTooltip.content(for: button)?.shortcut, "⌘⇧C")
    XCTAssertEqual(RadiusNativeTooltip.content(for: button)?.title, "Copy Link")
  }
}
