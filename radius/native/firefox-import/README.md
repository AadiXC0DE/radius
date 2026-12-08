# Firefox credential native port: feasibility and remaining boundary

**Not implemented or advertised.** `Tests/Prerequisites.swift` is a synthetic
in-memory system-library probe, not a decryptor, addon, or production helper.
It does not open profiles, Keychain, files, or installed Firefox/NSS libraries.

## Evidence from this checkout

- Xcode's Swift 6.2.3 compiler is available on the development machine.
- The prerequisite test compiles against CommonCrypto, CryptoKit, and SQLite3,
  checks a PBKDF2-HMAC-SHA256 known-answer vector, checks AES-GCM authentication,
  and opens only an in-memory SQLite database. Run
  `node --test test/profiles/firefox-native-prerequisites.test.mjs` from `radius`.
- Ardia's Apache-2.0 `FirefoxLogins.swift` at
  `7680d16979b3df05ea568933516e5fe4bfdcd540` uses those system libraries directly.
  It does not require a Firefox NSS dylib on macOS. NSS's database format still
  needs a native, audited implementation. No installed browser was inspected.
- Radius's `scripts/rebuild-native-addons.cjs` discovers `native/*/binding.gyp`
  and fingerprints Swift/Clang. Its normal builds are N-API addons, not arbitrary
  standalone Swift executables. `electron-builder.yml` copies
  `*/build/Release/*.node` and `*.dylib`; it does not currently copy a new CLI
  executable. No NSS dependency or Firefox decrypt entry point is declared in
  the inspected importer/native build configuration.

## Why the complete credential port is not a bounded reader change

Copying `FirefoxLogins.swift` alone does not compile: it depends on `DER`,
`AES.cbc/unpadLeniently` from `ChromiumCrypto.swift`, `SQLiteSnapshot`, `SecretBytes`,
`Credential`, `Cancellation`, and `ImportError`. The source's convenience
`Data`/`String` secrets and raw failures need a hardened transport/cleanup design
before importing into Radius. It also silently skips individual decrypt failures
and merges sources by credential value in places; that conflicts with explicit
partial reporting and source-identity requirements here.

The current reader scope owns neither the password consent UI/native prompt nor
the parent secret-import writer/receipts. Adding a working native helper and
declaring support without these pieces would give a false capability signal.
The port remains feasible; it is not blocked by a missing system crypto library.
It is blocked on implementing and validating the following end-to-end boundary:

1. **Native binary contract and packaging.** A new `binding.gyp` N-API shim plus
   Swift/C interface (eligible for existing `.node`/`.dylib` filters), or a signed
   isolated helper with explicit build/package/runtime resolution changes.
   Runtime must not compile Swift or discover/load arbitrary installed NSS
   libraries. Validate arm64/x86_64 and a packaged signed artifact, including
   missing-binary capability reporting.
2. **Consent-bound input.** An API taking a caller-authorized immutable snapshot,
   per-import cancellation token and primary-password secret bytes obtained only
   after explicit native consent. No secret CLI arguments, environment variables,
   logging, source-wide scans, automatic primary-password retries, or Keychain
   fallback. Empty-primary-password policy must still honor password-store consent.
3. **Bounded key unwrap.** Read `key4.db` `metaData` password salt/check and
   `nssPrivate` key rows; validate key identifiers. Implement SHA1/3DES legacy and
   PBES2/PBKDF2-SHA256/AES256-CBC with strict bounded ASN.1/DER, OID/integer/padding
   checks, iteration/size caps, cancellation and memory cleanup. Ardia's direct
   DER integer/OID folding and UInt32 PBKDF2 conversion are not sufficiently
   bounded for untrusted input without additional guards.
4. **Both login stores.** Native decrypt of `logins.json` encrypted username/
   password DER (3DES/AES-CBC), plus `logins.db` `loginsL`/`loginsM`, local override/
   deletion rules and the `as-logins-key` label. Authenticate JWE `dir`/`A256GCM`
   protected headers and tags before emitting data. Preserve source GUIDs and
   account identities rather than coalescing by URL/username. Report skipped,
   locked, unsupported and malformed records separately without echoing secrets.
5. **Native destination bridge.** Transfer credential buffers to the existing
   approved native password writer with per-record acknowledgement, preserving
   `hostname`, form action vs HTTP auth realm, creation/use times and usage count.
   Prefer direct native-to-native transfer over serializing plaintext into JS.
   Release/zero native buffers on success, error and cancellation; never persist
   decrypted material in profile import receipts or temp files.
6. **Synthetic vectors.** Test empty/correct/incorrect primary passwords; both
   key PBE families; 3DES/AES login fields; JWE tamper/tag/header failures;
   local/mirror/tombstone ordering; duplicate source identities; malformed DER/
   SQLite; oversized iterations; cancellation, partial decrypts and missing
   native binary. The current prerequisite probe proves none of these end-to-end
   behaviors and is deliberately not used for capability advertisement.

Until that boundary is implemented, `firefoxPasswordCapability()` returns
`firefox_nss_native_unavailable` without opening `logins.json`, `logins.db`, or
`key4.db`. Bookmarks, history, sessions and opted-in cookies remain independent.
