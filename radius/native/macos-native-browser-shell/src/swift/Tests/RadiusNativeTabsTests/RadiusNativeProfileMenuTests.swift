import Foundation
import Testing

@testable import RadiusNativeTabs

@Suite("Native profile menu")
struct RadiusNativeProfileMenuTests {
  @Test("request decoding keeps unique valid profiles and bounds input")
  func requestDecoding() throws {
    let repeated = (0..<105).map { index in
      """
      {"id":"profile-\(index % 101)","name":" Profile \(index) ","isActive":\(index == 3),"colorHex":"#123456"}
      """
    }.joined(separator: ",")
    let data = "{\"profiles\":[\(repeated),{\"id\":\"\",\"name\":\"Ignored\"}]}".data(using: .utf8)!

    let request = try JSONDecoder().decode(RadiusNativeProfileMenuRequest.self, from: data)

    #expect(request.profiles.count == 100)
    #expect(request.profiles.first?.id == "profile-0")
    #expect(request.profiles[3].isActive)
    #expect(request.profiles[3].name == "Profile 3")
  }

  @Test("only the first nine profiles receive control-number shortcuts")
  func keyboardShortcuts() {
    #expect(RadiusNativeProfileMenuPresentation.shortcut(forProfileIndex: 0) == "1")
    #expect(RadiusNativeProfileMenuPresentation.shortcut(forProfileIndex: 8) == "9")
    #expect(RadiusNativeProfileMenuPresentation.shortcut(forProfileIndex: 9).isEmpty)
    #expect(RadiusNativeProfileMenuPresentation.shortcut(forProfileIndex: -1).isEmpty)
  }

  @Test("menu response vocabulary remains semantic")
  func responseVocabulary() throws {
    let response = RadiusNativeProfileMenuResponse(
      action: .selectProfile,
      profileId: "profile-next"
    )
    let encoded = try JSONEncoder().encode(response)
    let json = String(decoding: encoded, as: UTF8.self)

    #expect(json.contains("select-profile"))
    #expect(json.contains("profile-next"))
    #expect(RadiusNativeProfileMenuResponse.dismissed.action == .dismiss)
  }
}
