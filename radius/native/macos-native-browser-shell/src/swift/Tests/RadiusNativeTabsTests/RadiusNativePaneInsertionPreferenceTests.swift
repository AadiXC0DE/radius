import Foundation
import XCTest
@testable import RadiusNativeTabs

final class RadiusNativePaneInsertionPreferenceTests: XCTestCase {
  func testWireDefaultAndExplicitDisabledValueSurviveSidebarProjection() throws {
    let decoder = JSONDecoder()
    let legacy = try decoder.decode(RadiusNativeBrowserShellState.self,
      from: Data(#"{"shellId":"pane-motion"}"#.utf8))
    XCTAssertTrue(legacy.animatePaneInsertion)
    for enabled in [true, false] {
      let state = RadiusNativeBrowserShellState(shellId: "pane-motion", animatePaneInsertion: enabled)
      let encoded = try JSONEncoder().encode(state)
      let decoded = try decoder.decode(RadiusNativeBrowserShellState.self, from: encoded)
      XCTAssertEqual(decoded.animatePaneInsertion, enabled)
      let projected = RadiusNativeSidebarPresentationState(sidebarWidth: 248).applying(to: decoded)
      XCTAssertEqual(projected.animatePaneInsertion, enabled)
    }
  }
}
