import AppKit
import Foundation
import XCTest

@testable import RadiusNativeTabs

final class RadiusNativeSiteMenuTests: XCTestCase {
  func testRequestDecodingPreservesBrowserOwnedState() throws {
    let data = """
      {
        "sourceTabId": 11,
        "sourceCellId": "cell-primary",
        "url": "https://example.com/path",
        "host": "example.com",
        "secure": true,
        "adsBlocked": true,
        "autoPip": false,
        "threatProtection": {
          "enabled": true,
          "threatRuleCount": 4,
          "allowRuleCount": 2,
          "lookalikeTargetCount": 3,
          "visitedLookalikeTargetCount": 1
        }
      }
      """.data(using: .utf8)!
    let request = try JSONDecoder().decode(RadiusNativeSiteMenuRequest.self, from: data)
    XCTAssertEqual(request.sourceTabId, 11)
    XCTAssertEqual(request.sourceCellId, "cell-primary")
    XCTAssertEqual(request.host, "example.com")
    XCTAssertEqual(request.secure, true)
    XCTAssertEqual(request.adsBlocked, true)
    XCTAssertEqual(request.autoPip, false)
    XCTAssertEqual(
      request.threatProtection.map(RadiusNativeSiteMenuPresentation.threatDetail),
      "4 blocked, 2 allowed, 4 lookalike"
    )
  }

  func testResponseEncodesSemanticAction() throws {
    let response = RadiusNativeSiteMenuResponse(action: .clearCookies)
    let object = try XCTUnwrap(
      JSONSerialization.jsonObject(with: JSONEncoder().encode(response)) as? [String: Any]
    )
    XCTAssertEqual(object["action"] as? String, "clear-cookies")
  }

  func testDismissResponseEncodesExplicitNullAction() throws {
    let response = RadiusNativeSiteMenuResponse(action: nil)
    let object = try XCTUnwrap(
      JSONSerialization.jsonObject(with: JSONEncoder().encode(response)) as? [String: Any]
    )
    XCTAssertTrue(object.keys.contains("action"))
    XCTAssertTrue(object["action"] is NSNull)
  }

  func testAnchorUsesNativeControlInsteadOfRendererScreenCoordinates() {
    let flipped = FlippedSiteMenuTestView(frame: CGRect(x: 0, y: 0, width: 24, height: 24))
    XCTAssertEqual(
      RadiusNativeSiteMenuPresentation.anchorPoint(sourceView: flipped),
      CGPoint(x: 0, y: 28)
    )
  }
}

private final class FlippedSiteMenuTestView: NSView {
  override var isFlipped: Bool { true }
}
