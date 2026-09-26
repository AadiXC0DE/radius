import Foundation
import XCTest

@testable import RadiusNativeTabs

final class RadiusNativeDownloadsPopoverTests: XCTestCase {
  func testSnapshotDecodingClampsProgressAndSuppliesCapabilityDefaults() throws {
    let snapshot = try JSONDecoder().decode(
      RadiusNativeDownloadsSnapshot.self,
      from: Data(#"""
      {
        "downloads": [{
          "id": "download-1",
          "filename": "Radius.dmg",
          "secondaryText": "12.0 MB/24.0 MB • 4s",
          "status": "progressing",
          "progress": 4,
          "fileIconDataUrl": ""
        }]
      }
      """#.utf8)
    )

    XCTAssertEqual(snapshot.downloads.count, 1)
    XCTAssertEqual(snapshot.downloads[0].progress, 1)
    XCTAssertTrue(snapshot.downloads[0].canPause)
    XCTAssertTrue(snapshot.downloads[0].canCancel)
    XCTAssertFalse(snapshot.downloads[0].canOpen)
  }

  func testPopoverHeightIsDerivedOnlyFromVisibleRows() {
    XCTAssertEqual(RadiusNativeDownloadsPopoverLayout.contentHeight(downloadCount: 0), 85)
    XCTAssertEqual(RadiusNativeDownloadsPopoverLayout.contentHeight(downloadCount: 3), 205)
  }

  func testActionsEncodeToTheSharedDownloadsContract() throws {
    let encoded = try JSONEncoder().encode(
      RadiusNativeDownloadsAction.showInFolder(id: "download-1")
    )
    let object = try XCTUnwrap(
      JSONSerialization.jsonObject(with: encoded) as? [String: String]
    )
    XCTAssertEqual(object, [
      "type": "show-in-folder",
      "id": "download-1",
    ])
  }

  func testFilenamePresentationKeepsBothEndsOfLongNames() {
    let value = RadiusNativeDownloadsPopoverLayout.displayFilename(
      "a-very-long-radius-release-candidate-build-for-macos-arm64.dmg",
      maximumLength: 24
    )
    XCTAssertTrue(value.hasPrefix("a-very-long"))
    XCTAssertTrue(value.hasSuffix("arm64.dmg"))
    XCTAssertTrue(value.contains("…"))
  }

  func testOnlyExistingAbsoluteFilesCanBecomeNativeDragItems() throws {
    let temporaryDirectory = FileManager.default.temporaryDirectory
      .appendingPathComponent(UUID().uuidString, isDirectory: true)
    try FileManager.default.createDirectory(
      at: temporaryDirectory,
      withIntermediateDirectories: true
    )
    defer { try? FileManager.default.removeItem(at: temporaryDirectory) }
    let file = temporaryDirectory.appendingPathComponent("Radius.dmg")
    try Data("radius".utf8).write(to: file)

    XCTAssertEqual(
      RadiusNativeDownloadsPopoverLayout.draggableFileURL(file.path),
      file
    )
    XCTAssertNil(RadiusNativeDownloadsPopoverLayout.draggableFileURL("relative/file.dmg"))
    XCTAssertNil(RadiusNativeDownloadsPopoverLayout.draggableFileURL(temporaryDirectory.path))
    XCTAssertNil(RadiusNativeDownloadsPopoverLayout.draggableFileURL(
      temporaryDirectory.appendingPathComponent("missing.dmg").path
    ))
  }
}
