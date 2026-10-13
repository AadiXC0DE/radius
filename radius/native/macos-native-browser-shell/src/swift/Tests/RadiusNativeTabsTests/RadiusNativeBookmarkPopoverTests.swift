import Foundation
import XCTest

@testable import RadiusNativeTabs

final class RadiusNativeBookmarkPopoverTests: XCTestCase {
  func testRequestBoundsAndDeduplicatesFolders() throws {
    let data = """
      {
        "sourceTabId": 11,
        "sourceCellId": "cell-primary",
        "title": "Bookmark added",
        "name": "Example",
        "folders": [
          { "id": "1", "title": "Bookmarks Bar" },
          { "id": "1", "title": "Duplicate" },
          { "id": "2", "title": "Other Bookmarks" },
          { "id": "", "title": "Invalid" }
        ],
        "currentFolderId": "2"
      }
      """.data(using: .utf8)!

    let request = try JSONDecoder().decode(RadiusNativeBookmarkPopoverRequest.self, from: data)
    XCTAssertEqual(request.sourceTabId, 11)
    XCTAssertEqual(request.sourceCellId, "cell-primary")
    XCTAssertEqual(request.folders.map(\.id), ["1", "2"])
    XCTAssertEqual(
      RadiusNativeBookmarkPopoverPresentation.folderLabel(
        selectedFolderId: request.currentFolderId,
        folders: request.folders
      ),
      "Other Bookmarks"
    )
  }

  func testDoneResponseUsesNewFolderOnlyWhenNonEmpty() {
    XCTAssertEqual(
      RadiusNativeBookmarkPopoverPresentation.doneResponse(
        name: "Renamed",
        selectedFolderId: "1",
        creatingNewFolder: true,
        newFolderName: "  New Folder  "
      ),
      .init(action: .done, name: "Renamed", folderId: nil, newFolderName: "New Folder")
    )
    XCTAssertEqual(
      RadiusNativeBookmarkPopoverPresentation.doneResponse(
        name: "Renamed",
        selectedFolderId: "1",
        creatingNewFolder: true,
        newFolderName: "   "
      ),
      .init(action: .done, name: "Renamed", folderId: "1", newFolderName: nil)
    )
  }

  func testDismissCommitsExistingFolderWithoutNewFolder() {
    XCTAssertEqual(
      RadiusNativeBookmarkPopoverPresentation.dismissResponse(
        name: "Edited",
        selectedFolderId: "2"
      ),
      .init(action: .dismiss, name: "Edited", folderId: "2", newFolderName: nil)
    )
  }

  func testResponseEncodesSharedContract() throws {
    let response = RadiusNativeBookmarkPopoverResponse(
      action: .remove,
      name: "",
      folderId: nil,
      newFolderName: nil
    )
    let object = try XCTUnwrap(
      JSONSerialization.jsonObject(with: JSONEncoder().encode(response)) as? [String: Any]
    )
    XCTAssertEqual(object["action"] as? String, "remove")
  }
}
