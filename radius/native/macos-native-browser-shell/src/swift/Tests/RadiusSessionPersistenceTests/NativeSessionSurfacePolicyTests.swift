import Foundation
import XCTest
@testable import RadiusSessionPersistence

final class NativeSessionSurfacePolicyTests: XCTestCase {
  struct ExpectedSurface: Decodable {
    let schemaVersion: Int; let extensionId: String; let surfaceName: String; let url: String
  }
  struct Case: Decodable {
    let input: String; let portable: String; let isChat: Bool
    let conversationID: String?; let coreSurface: ExpectedSurface?
  }
  struct Corpus: Decodable { let cases: [Case] }
  func testSyntheticURLCorpusMatchesActualRadiusHelpers() throws {
    let url = try XCTUnwrap(Bundle.module.url(forResource:"url-policy-corpus",withExtension:"json",subdirectory:"Fixtures"))
    let corpus = try JSONDecoder().decode(Corpus.self,from:Data(contentsOf:url))
    XCTAssertEqual(corpus.cases.count,340)
    let policy = try sessionSurfacePolicy()
    var differences: [String] = []
    func same(_ a: String?, _ b: String?) -> Bool { a.map { Data($0.utf8) } == b.map { Data($0.utf8) } }
    for row in corpus.cases {
      let portable = policy.portableURL(row.input), chat = policy.isChatPage(row.input)
      let conversation = policy.chatConversationID(row.input), core = policy.coreSurface(row.input)
      if !same(portable,row.portable) { differences.append("portable \(row.input): \(portable) != \(row.portable)") }
      if chat != row.isChat { differences.append("chat \(row.input)") }
      if !same(conversation,row.conversationID) { differences.append("conversation \(row.input): \(conversation ?? "nil") != \(row.conversationID ?? "nil")") }
      if core?.schemaVersion != row.coreSurface?.schemaVersion ||
        !same(core?.extensionId,row.coreSurface?.extensionId) || !same(core?.surfaceName,row.coreSurface?.surfaceName) ||
        !same(core?.url,row.coreSurface?.url) {
        differences.append("core \(row.input): \(core?.url ?? "nil") != \(row.coreSurface?.url ?? "nil")")
      }
    }
    XCTAssertTrue(differences.isEmpty,"\(differences.count) differences:\n"+differences.prefix(35).joined(separator:"\n"))
  }
  func testManifestRequiresCompleteUnambiguousRadiusConfiguration() throws {
    for data in [Data(),Data("{}".utf8),Data(repeating:32,count:256*1024+1)] {
      XCTAssertThrowsError(try NativeSessionSurfacePolicy(manifestData:data)) {
        XCTAssertEqual($0 as? NativeSessionPersistenceError,.invalidSurfaceManifest)
      }
    }
    XCTAssertEqual(try sessionSurfacePolicy().extensionID,"ipfpagldkkhnhogkiickbhfhealnoimd")
  }
}
