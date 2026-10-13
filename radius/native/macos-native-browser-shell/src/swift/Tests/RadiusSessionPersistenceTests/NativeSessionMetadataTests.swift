import Foundation
import XCTest
@testable import RadiusSessionPersistence

final class NativeSessionMetadataTests: XCTestCase {
  func testPatchesOnlyOwnedFieldsWithoutNormalizingUnknownTokens() throws {
    let raw = #"{"large":900719925474099312345,"é":1,"e\u0301":2,"electronPersistentTab":{"id":"owned","kind":"pinned"},"radius":{"unknown":1e+100,"chat":{"old":true}}}"#
    let result = try XCTUnwrap(NativeSessionMetadata(raw).applying(radius: [
      "chat": #"{"conversationId":"new"}"#, "coreSurface": nil]))
    XCTAssertTrue(result.contains(#""large":900719925474099312345"#))
    XCTAssertTrue(result.contains(#""é":1,"e\u0301":2"#))
    XCTAssertTrue(result.contains(#""unknown":1e+100"#))
    XCTAssertTrue(result.contains(#""electronPersistentTab":{"id":"owned","kind":"pinned"}"#))
    XCTAssertTrue(result.contains(#""chat":{"conversationId":"new"}"#))
    XCTAssertFalse(result.contains("old"))
  }
  func testRemovesOnlyStalePageBindingsAndEmptyOwnedContainers() throws {
    XCTAssertNil(try NativeSessionMetadata(#"{"radius":{"chat":1,"coreSurface":true}}"#)
      .applying(radius: ["chat":nil,"coreSurface":nil]))
    XCTAssertEqual(try NativeSessionMetadata(#"{"radius":{"other":null,"chat":1},"x":[1,2]}"#)
      .applying(radius:["chat":nil]), #"{"radius":{"other":null},"x":[1,2]}"#)
    XCTAssertEqual(try NativeSessionMetadata("null").applying(radius:["chat":nil]), "null")
    XCTAssertThrowsError(try NativeSessionMetadata("null").applying(radius:["chat":"{}"])) {
      XCTAssertEqual($0 as? NativeSessionPersistenceError, .nonObjectMetadata)
    }
    XCTAssertThrowsError(try NativeSessionMetadata(#"{"radius":3}"#).applying(radius:["chat":"{}"]))
    XCTAssertEqual(try NativeSessionMetadata(#"{"radius":3}"#).applying(radius:["chat":nil]), #"{"radius":3}"#)
  }
  func testMalformedAndAmbiguousJSONCannotBecomeWritableData() throws {
    for raw in ["", "[] trailing", #"{"x":01}"#, #"{"x":1.}"#, #"{"x":-}"#, #"{"x":1e+}"#,
                #"{"x":NaN}"#, #"{"x":truefalse}"#, #"{x:1}"#, #"{"x":"\q"}"#,
                #"{"x":[1,]}"#, #"{"x":1,}"#, #"{"x":"unterminated}"#] {
      XCTAssertThrowsError(try NativeSessionMetadata(raw), raw)
    }
    XCTAssertThrowsError(try NativeSessionMetadata(#"{"radius":{},"radi\u0075s":{}}"#)) {
      XCTAssertEqual($0 as? NativeSessionPersistenceError, .ambiguousMetadataKey)
    }
    _ = try NativeSessionMetadata(#"{"n":-0.23E+45,"list":[true,null,false,{"x":"ok"}]}"#)
  }
  func testDepthSizeAndNodeBudgetsAreExplicit() throws {
    XCTAssertThrowsError(try NativeSessionMetadata(String(repeating:"[",count:66)+"0"+String(repeating:"]",count:66))) {
      XCTAssertEqual($0 as? NativeSessionPersistenceError, .limitExceeded)
    }
    XCTAssertThrowsError(try NativeSessionMetadata("\"" + String(repeating:"x",count:4*1024*1024) + "\"")) {
      XCTAssertEqual($0 as? NativeSessionPersistenceError, .limitExceeded)
    }
    XCTAssertThrowsError(try NativeSessionMetadata("[" + Array(repeating:"0",count:32769).joined(separator:",") + "]"))
  }
}
