import AppKit
import Foundation
import XCTest

@testable import RadiusNativeTabs

final class RadiusNativePasswordSavePromptTests: XCTestCase {
  func testRequestDecodingBoundsUntrustedStrings() throws {
    let request = try JSONDecoder().decode(
      RadiusNativePasswordSavePromptRequest.self,
      from: Data(#"""
      {
        "origin":"https://accounts.example.test/login",
        "host":"accounts.example.test",
        "username":"radius@example.test",
        "isUpdate":true,
        "appearance":"dark"
      }
      """#.utf8)
    )
    XCTAssertEqual(request.host, "accounts.example.test")
    XCTAssertEqual(request.username, "radius@example.test")
    XCTAssertTrue(request.isUpdate)
    XCTAssertEqual(request.appearance, .dark)
  }

  func testCardIsCenteredInTheAuthoritativeBrowserFrame() throws {
    let frame = try XCTUnwrap(RadiusNativePasswordSavePromptLayout.cardFrame(
      in: CGRect(x: 0, y: 0, width: 900, height: 700)
    ))
    XCTAssertEqual(frame, CGRect(x: 222, y: 247, width: 455, height: 206))
    XCTAssertNil(RadiusNativePasswordSavePromptLayout.cardFrame(
      in: CGRect(x: 0, y: 0, width: 490, height: 240)
    ))
  }

  @MainActor
  func testSessionOwnsOverlayLifetimeAndEmitsOneDecision() throws {
    let request = try JSONDecoder().decode(
      RadiusNativePasswordSavePromptRequest.self,
      from: Data(#"""
      {
        "origin":"https://example.test",
        "host":"example.test",
        "username":"user",
        "isUpdate":false,
        "appearance":"light"
      }
      """#.utf8)
    )
    let window = NSWindow(
      contentRect: CGRect(x: 0, y: 0, width: 900, height: 700),
      styleMask: [.borderless],
      backing: .buffered,
      defer: false
    )
    let root = NSView(frame: window.contentView?.bounds ?? .zero)
    window.contentView = root
    var decisions: [RadiusNativePasswordSavePromptDecision] = []
    let session = RadiusNativePasswordSavePromptSession(
      promptId: "prompt-1",
      request: request,
      rootView: root,
      overlayFrame: root.bounds,
      onResolve: { decisions.append($0) }
    )

    XCTAssertTrue(session.present())
    XCTAssertTrue(session.isVisible)
    XCTAssertEqual(session.debugOverlayFrame, root.bounds)
    session.debugResolve(.save)
    session.debugResolve(.never)
    XCTAssertFalse(session.isVisible)
    XCTAssertEqual(decisions, [.save])
  }
}
