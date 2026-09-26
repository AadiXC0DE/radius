import CoreGraphics
import Foundation
import XCTest
@testable import RadiusNativeTabs

final class RadiusNativeChatPanelTests: XCTestCase {
  func testDockedPanelPartitionsBrowserAndRendererWithoutDuplicatingGeometryOwnership() {
    let layout = RadiusNativeChatPanelLayoutEngine.layout(
      windowContentBounds: CGRect(x: 0, y: 0, width: 1_200, height: 800),
      occupiedSidebarWidth: 248,
      presentation: presentation(mode: .docked),
      preferredWidth: 420
    )

    XCTAssertEqual(layout.browserContentBounds, CGRect(x: 248, y: 0, width: 526, height: 800))
    XCTAssertEqual(layout.panelFrame, CGRect(x: 780, y: 0, width: 420, height: 800))
    XCTAssertEqual(layout.mainRendererFrame, CGRect(x: 780, y: 37, width: 420, height: 763))
    XCTAssertEqual(layout.resizeHandleFrame, CGRect(x: 773, y: 0, width: 14, height: 800))
    XCTAssertEqual(layout.effectiveWidth, 420)
  }

  func testDockedPanelClampsWidthWithoutDestroyingTheBrowserMinimum() {
    let layout = RadiusNativeChatPanelLayoutEngine.layout(
      windowContentBounds: CGRect(x: 0, y: 0, width: 1_200, height: 800),
      occupiedSidebarWidth: 248,
      presentation: presentation(mode: .docked),
      preferredWidth: 10_000
    )

    XCTAssertEqual(layout.effectiveWidth, 666)
    XCTAssertEqual(layout.browserContentBounds.width, 280)
    XCTAssertEqual(layout.panelFrame?.minX, 534)
  }

  func testFullscreenChatUsesTheWholePostSidebarRendererRegionAndHasNoResizeHandle() {
    let layout = RadiusNativeChatPanelLayoutEngine.layout(
      windowContentBounds: CGRect(x: 0, y: 0, width: 1_200, height: 800),
      occupiedSidebarWidth: 248,
      presentation: presentation(mode: .fullscreen),
      preferredWidth: 420
    )

    XCTAssertEqual(layout.mainRendererFrame, CGRect(x: 248, y: 0, width: 952, height: 800))
    XCTAssertEqual(layout.panelFrame, layout.mainRendererFrame)
    XCTAssertNil(layout.resizeHandleFrame)
  }

  func testClosedChatLeavesTheRendererOnTheBrowserRegionForLifecycleHosting() {
    let layout = RadiusNativeChatPanelLayoutEngine.layout(
      windowContentBounds: CGRect(x: 0, y: 0, width: 1_200, height: 800),
      occupiedSidebarWidth: 248,
      presentation: .init(),
      preferredWidth: 420
    )

    XCTAssertEqual(layout.browserContentBounds, CGRect(x: 248, y: 0, width: 952, height: 800))
    XCTAssertEqual(layout.mainRendererFrame, layout.browserContentBounds)
    XCTAssertNil(layout.panelFrame)
    XCTAssertNil(layout.resizeHandleFrame)
  }

  func testInvalidOpenBindingDecodesAsClosedInsteadOfInventingSurfaceIdentity() throws {
    let data = try JSONSerialization.data(withJSONObject: [
      "mode": "docked",
      "surfaceId": "sidechat:other-view",
      "browserViewId": "browser-view-1",
      "conversationId": "conversation-1",
    ])

    let decoded = try JSONDecoder().decode(RadiusNativeChatPanelPresentation.self, from: data)
    XCTAssertEqual(decoded, .init())
  }

  func testNewConversationTransitionWaitsForAuthoritativeReplacement() {
    var transition = RadiusNativeChatPanelTransitionState()

    XCTAssertTrue(transition.begin(sourceConversationId: "conversation-1"))
    XCTAssertFalse(transition.begin(sourceConversationId: "conversation-2"))
    XCTAssertEqual(
      transition.phase,
      .fadingOut(sourceConversationId: "conversation-1")
    )
    XCTAssertFalse(transition.shouldReveal(for: presentation(mode: .docked)))

    XCTAssertTrue(transition.markCommandEmitted("command-1"))
    XCTAssertTrue(transition.matches(commandId: "command-1"))
    XCTAssertFalse(transition.matches(commandId: "command-2"))
    XCTAssertFalse(transition.shouldReveal(for: presentation(mode: .docked)))

    let replacement = RadiusNativeChatPanelPresentation(
      mode: .docked,
      surfaceId: "sidechat:browser-view-1",
      browserViewId: "browser-view-1",
      conversationId: "conversation-2"
    )
    XCTAssertTrue(transition.shouldReveal(for: replacement))
    XCTAssertTrue(transition.beginReveal())
    XCTAssertEqual(transition.phase, .fadingIn)
    XCTAssertFalse(transition.beginReveal())
    transition.finishReveal()
    XCTAssertEqual(transition.phase, .idle)
  }

  func testNewConversationTransitionRevealsWhenPanelCloses() {
    var transition = RadiusNativeChatPanelTransitionState()
    XCTAssertTrue(transition.begin(sourceConversationId: "conversation-1"))
    XCTAssertTrue(transition.shouldReveal(for: .init()))
    transition.reset()
    XCTAssertFalse(transition.isActive)
  }

  func testNativeNewConversationFadeMatchesLegacyDuration() {
    XCTAssertEqual(RadiusNativeChatPanelLayoutEngine.newConversationTransitionDuration, 0.52)
  }

  private func presentation(mode: RadiusNativeChatPanelMode) -> RadiusNativeChatPanelPresentation {
    RadiusNativeChatPanelPresentation(
      mode: mode,
      surfaceId: "sidechat:browser-view-1",
      browserViewId: "browser-view-1",
      conversationId: "conversation-1"
    )
  }
}
