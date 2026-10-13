import Foundation
import XCTest

@testable import RadiusNativeTabs

final class RadiusNativePermissionPopoverTests: XCTestCase {
  func testRequestDecodingIgnoresLegacyGeometryAndPreservesSemanticState() throws {
    let data = """
      {
        "sourceTabId": 11,
        "sourceCellId": "cell-primary",
        "sourcePromptId": "permission-source",
        "host": " example.com ",
        "kind": "geolocation",
        "anchorRect": { "x": 1, "y": 2, "width": 24, "height": 24 },
        "browserSurface": { "type": "permission-prompt" }
      }
      """.data(using: .utf8)!
    let request = try JSONDecoder().decode(RadiusNativePermissionPopoverRequest.self, from: data)
    XCTAssertEqual(request.sourceTabId, 11)
    XCTAssertEqual(request.sourceCellId, "cell-primary")
    XCTAssertEqual(request.sourcePromptId, "permission-source")
    XCTAssertEqual(request.host, "example.com")
    XCTAssertEqual(request.kind, .geolocation)
  }

  func testPresentationMatchesPermissionCopyAndSymbols() {
    XCTAssertEqual(
      RadiusNativePermissionPopoverPresentation.title(
        host: "browserleaks.com",
        kind: .geolocation
      ),
      "Allow browserleaks.com to access your location?"
    )
    XCTAssertEqual(
      RadiusNativePermissionPopoverPresentation.title(host: "", kind: .camera),
      "Allow This site to use your camera?"
    )
    XCTAssertEqual(
      RadiusNativePermissionPopoverPresentation.symbolName(kind: .microphone),
      "mic.fill"
    )
  }

  func testEverySharedPermissionKindDecodes() throws {
    let kinds = [
      "geolocation", "notifications", "camera", "microphone", "display-capture",
      "clipboard-read", "local-fonts", "window-management", "persistent-storage",
      "storage-access", "automatic-fullscreen", "keyboard-lock", "protocol-handler",
      "midi-sysex", "idle-detection", "wake-lock-screen", "sensors",
      "background-sync", "background-fetch",
    ]
    for kind in kinds {
      let data = "{\"host\":\"example.com\",\"kind\":\"\(kind)\"}".data(using: .utf8)!
      XCTAssertNoThrow(
        try JSONDecoder().decode(RadiusNativePermissionPopoverRequest.self, from: data),
        kind
      )
    }
    XCTAssertEqual(RadiusNativePermissionKind.allCases.count, kinds.count)
  }

  func testDecisionVocabularyMatchesRendererContract() {
    XCTAssertEqual(RadiusNativePermissionDecision.allow.rawValue, "allow")
    XCTAssertEqual(RadiusNativePermissionDecision.notNow.rawValue, "not-now")
    XCTAssertEqual(RadiusNativePermissionDecision.dismiss.rawValue, "dismiss")
  }
}
