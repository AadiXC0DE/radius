// Synthetic toolchain probe only. This is NOT a credential importer or an addon.
// Never opens files, browser profiles, Keychain, or NSS databases.
import Foundation
import CommonCrypto
import CryptoKit
import SQLite3

let password = Data("password".utf8)
let salt = Data("salt".utf8)
var derived = Data(count: 32)
let status = derived.withUnsafeMutableBytes { output in
  password.withUnsafeBytes { input in
    salt.withUnsafeBytes { saltBytes in
      CCKeyDerivationPBKDF(CCPBKDFAlgorithm(kCCPBKDF2), input.bindMemory(to: Int8.self).baseAddress,
                          input.count, saltBytes.bindMemory(to: UInt8.self).baseAddress, saltBytes.count,
                          CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA256), 1,
                          output.bindMemory(to: UInt8.self).baseAddress, 32)
    }
  }
}
precondition(status == kCCSuccess)
precondition(derived.map { String(format: "%02x", $0) }.joined() ==
  "120fb6cffcf8b32c43e7225256c4f837a86548c92ccc35480805987cb70be17b")
let key = SymmetricKey(data: Data(repeating: 7, count: 32))
let message = Data("synthetic-only".utf8)
let nonce = try AES.GCM.Nonce(data: Data(repeating: 3, count: 12))
let aad = Data("synthetic-header".utf8)
let sealed = try AES.GCM.seal(message, using: key, nonce: nonce, authenticating: aad)
let opened = try AES.GCM.open(sealed, using: key, authenticating: aad)
precondition(opened == message)
do {
  _ = try AES.GCM.open(sealed, using: key, authenticating: Data("wrong".utf8))
  fatalError("Authentication must fail")
} catch { /* expected */ }
var database: OpaquePointer?
precondition(sqlite3_open(":memory:", &database) == SQLITE_OK)
precondition(sqlite3_exec(database, "CREATE TABLE synthetic (id INTEGER)", nil, nil, nil) == SQLITE_OK)
precondition(sqlite3_close(database) == SQLITE_OK)
print("firefox-native-prerequisites: CommonCrypto PBKDF2, CryptoKit AES-GCM, SQLite3 OK; importer NOT implemented")
