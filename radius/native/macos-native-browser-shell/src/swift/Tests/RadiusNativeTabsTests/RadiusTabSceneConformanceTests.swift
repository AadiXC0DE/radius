import Foundation
import XCTest
@testable import RadiusNativeTabs

private struct SceneFixture: Decodable {
  struct Scenario: Decodable {
    struct ExpectedRow: Decodable {
      let id: String
      let kind: RadiusTabPresentationKind
      let x: Double
      let y: Double
      let width: Double
      let height: Double
    }

    struct ExpectedSurface: Decodable {
      let id: String
      let x: Double
      let y: Double
      let width: Double
      let height: Double
    }

    let name: String
    let state: RadiusNativeBrowserShellState
    let expectedRows: [ExpectedRow]
    let expectedSurfaces: [ExpectedSurface]
    let expectedContentHeight: Double
  }

  let version: Int
  let scenarios: [Scenario]
}

final class RadiusTabSceneConformanceTests: XCTestCase {
  func testNativeSceneMatchesSharedConformanceFixtures() throws {
    let url = try XCTUnwrap(Bundle.module.resourceURL)
      .appendingPathComponent("Fixtures/tab-scene-conformance.json")
    let fixture = try JSONDecoder().decode(SceneFixture.self, from: Data(contentsOf: url))
    XCTAssertEqual(fixture.version, 1)

    for scenario in fixture.scenarios {
      let scene = RadiusTabSceneBuilder.build(state: scenario.state)
      XCTAssertEqual(scene.rows.count, scenario.expectedRows.count, scenario.name)
      for (row, expected) in zip(scene.rows, scenario.expectedRows) {
        XCTAssertEqual(row.id, expected.id, scenario.name)
        XCTAssertEqual(row.kind, expected.kind, scenario.name)
        XCTAssertEqual(row.frame.origin.x, expected.x, accuracy: 0.001, scenario.name)
        XCTAssertEqual(row.frame.origin.y, expected.y, accuracy: 0.001, scenario.name)
        XCTAssertEqual(row.frame.width, expected.width, accuracy: 0.001, scenario.name)
        XCTAssertEqual(row.frame.height, expected.height, accuracy: 0.001, scenario.name)
      }
      XCTAssertEqual(scene.groupSurfaces.count, scenario.expectedSurfaces.count, scenario.name)
      for (surface, expected) in zip(scene.groupSurfaces, scenario.expectedSurfaces) {
        XCTAssertEqual(surface.id, expected.id, scenario.name)
        XCTAssertEqual(surface.frame.origin.x, expected.x, accuracy: 0.001, scenario.name)
        XCTAssertEqual(surface.frame.origin.y, expected.y, accuracy: 0.001, scenario.name)
        XCTAssertEqual(surface.frame.width, expected.width, accuracy: 0.001, scenario.name)
        XCTAssertEqual(surface.frame.height, expected.height, accuracy: 0.001, scenario.name)
      }
      XCTAssertEqual(
        scene.contentHeight,
        scenario.expectedContentHeight,
        accuracy: 0.001,
        scenario.name
      )
    }
  }
}
