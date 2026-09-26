import AppKit
import XCTest

@testable import RadiusNativeTabs

@MainActor
final class RadiusNativeExtensionToolbarTests: XCTestCase {
  func testToolbarOrdersButtonsAndPublishesStableAccessibilityIdentifiers() {
    let toolbar = RadiusNativeExtensionToolbarView(frame: CGRect(x: 0, y: 0, width: 60, height: 28))
    toolbar.update(
      actions: [
        makeAction(id: "second", order: 2),
        makeAction(id: "first", order: 1),
      ],
      dark: false
    )
    toolbar.layoutSubtreeIfNeeded()

    XCTAssertEqual(
      toolbar.debugAccessibilityIdentifiers,
      ["radius.toolbar.extension.first", "radius.toolbar.extension.second"]
    )
  }

  func testToolbarExecutesTheSelectedStableExtensionIdentity() {
    let toolbar = RadiusNativeExtensionToolbarView(frame: CGRect(x: 0, y: 0, width: 28, height: 28))
    var executedExtensionId: String?
    toolbar.onExecute = { extensionId, _ in executedExtensionId = extensionId }
    toolbar.update(actions: [makeAction(id: "execute-me", order: 0)], dark: true)

    toolbar.debugPerformExecute(extensionId: "execute-me")

    XCTAssertEqual(executedExtensionId, "execute-me")
  }

  func testToolbarScopesSplitPaneAccessibilityIdentifiers() {
    let toolbar = RadiusNativeExtensionToolbarView(frame: CGRect(x: 0, y: 0, width: 28, height: 28))
    toolbar.update(
      actions: [makeAction(id: "scoped", order: 0)],
      dark: false,
      accessibilityScope: "cell-left"
    )

    XCTAssertEqual(
      toolbar.debugAccessibilityIdentifiers,
      ["radius.toolbar.extension.scoped.cell-left"]
    )
    XCTAssertEqual(toolbar.accessibilityIdentifier(), "radius.toolbar.extensions.cell-left")
  }

  func testExtensionActionUsesNameThenTitleForAccessibility() {
    XCTAssertEqual(
      makeAction(id: "named", order: 0, name: "Named Extension").accessibilityLabel,
      "Named Extension"
    )
    XCTAssertEqual(
      makeAction(id: "title", order: 0, name: "", title: "Action title").accessibilityLabel,
      "Action title"
    )
    XCTAssertEqual(
      makeAction(id: "fallback", order: 0, name: "", title: "").accessibilityLabel,
      "Extension"
    )
  }

  private func makeAction(
    id: String,
    order: Int,
    name: String = "Extension",
    title: String = "Action"
  ) -> RadiusNativeExtensionAction {
    RadiusNativeExtensionAction(
      extensionId: id,
      extensionName: name,
      title: title,
      toolbarOrder: order
    )
  }
}
