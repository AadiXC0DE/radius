# Firefox reader integration

Format references: Ardia `packages/import/ios/Core/Firefox.swift`,
`FirefoxLogins.swift`, and `packages/expo-windows/src/import/firefox.ts` at
`7680d16979b3df05ea568933516e5fe4bfdcd540`. Ardia own source is Apache-2.0,
Copyright 2026 Mantra Patel; no GPL Helium/engine code was used. Parent owns the
central license/NOTICE inclusion. Reader/decoder adaptations carry attribution.

## Entry points

Import from `@inspector/profile-extractor/src/firefox-reader.js` or re-export
these functions from the package index (parent-owned):

- `discoverFirefoxProfiles(root)` reads only that root's `profiles.ini`.
- `parseFirefoxProfilesIni(ini, root)` is pure; honors `IsRelative`, profile and
  installation defaults, and original profile order. Duplicate names/paths
  remain separate source section identities. Relative path traversal is rejected;
  an explicitly absolute external profile is allowed, but caller consent is
  required before reading it. No automatic home-directory scan occurs.
- `readFirefoxSession(profilePath)` returns `FirefoxReadResult<FirefoxSession>`.
  `data` is additive to the shared tab snapshot: it includes `windows`,
  `containers`, and the chosen `sourceFile`. Tabs use shared
  `navigationHistory`, `metadata`, `windowId`, `active`, `sourceRole` fields.
- `readFirefoxBookmarks/History/Cookies(profilePath, { sqliteReader? })` return
  corresponding typed arrays in `.data`. The injected reader must run all
  callback queries against one stable snapshot including WAL; it is **not** a
  per-query `querySqliteSnapshot` function.
- `firefoxBookmarksForDestination(nodes)` converts to shared bookmark nodes,
  explicitly reporting skipped separators, `place:` smart queries and tag roots.
- `readFirefoxProfile(profilePath, { stores, sqliteReader? })` reads only stores
  explicitly set `true`; missing flags mean **no read**, not defaults.
- `firefoxPasswordCapability()` reports unavailable without accessing credentials.
- Pure row/session/container/scope parsers and `decodeFirefoxMozLz4` are exported
  for tests and native-host integrations.

All results contain `status`, `warnings`, and `skippedCount`. `unavailable` is
not an empty successful surface. Reader status `partial` also covers retained
semantics requiring destination support, not just records already skipped.
Do not add reader skip counts to destination skip counts for the same records.

## Isolation and conversion requirements

1. Scope is NOT a cosmetic group. A tab/cookie with
   `requiresIsolatedDestination: true` must either map to an explicitly matching
   destination storage partition/container/private lifetime or be skipped with
   a warning. Never spread/cast those items into the default session. Metadata
   alone does not enforce account isolation. Unknown/malformed origin attributes
   fail closed. Raw attributes and parsed reasons remain available for receipts.
2. Firefox `partitionKey` is retained as source metadata, not guessed as Chromium
   CHIPS: nonce/cross-site/first-party/container semantics need native support.
3. Cookies use `sameSite: 'unspecified' | 'no_restriction' | 'lax' | 'strict'`.
   Firefox enum 0/1/2 must NOT pass through Chromium's integer converter. Times
   are Unix **milliseconds**. Native Electron expirationDate needs seconds.
4. Preserve tab/window/source order and source IDs, even for the same URL/title.
   On filtering tabs, remap group `tabIndexes`, windows' `tabIndexes` and global
   `activeTabIndex`. If selected tab is filtered, use null rather than silently
   declaring a different source tab selected. Each window's `active` is retained.
5. Group IDs are window-qualified; do not merge by group name. No catch-all
   groups are generated. A source group does not pin its member tabs.
6. Hidden tabs are retained and warned. If native hidden-state restoration is
   unsupported, skip rather than silently making them visible. Closed tabs/
   windows and frame/POST/structured navigation state are explicitly unsupported.
7. Bookmark roots retain source positions/names/roles; no synthetic import root
   or name-based replacement. The native converter skips unsupported semantics
   explicitly. History records retain every source visit and source place ID;
   transition numbers are Firefox values and must not be treated as Chromium.
8. Adapter/orchestrator must preserve warnings for partial/malformed sources,
   backups, scope skips, and native write failures in the final receipt.

## Native store writer

`radius/src/main/features/profiles/import/firefox-profile-import.ts` exports:

```ts
importFirefoxProfileToProfile({ sourceProfilePath, profile, stores }, dependencies?)
// Promise<{ imported, counts, skipped, warnings }>
```

`dependencies` optionally supplies `sqliteReader` and `getSession(partition)`
for synthetic tests. Production uses exactly `profile.partition`. Bookmarks and
history are independently consent-gated and independently fail; history writes
use chunks of 250 actual visits. It does not deduplicate URLs, create synthetic
visits/groups, overwrite by names, or implement renderer tab fallback.

Bookmark roles and metadata survive conversion. `importedBookmarkBatches` routes
toolbar/other/mobile contents to native root IDs `1`/`2`/`3` respectively via
`importBookmarks(nodes, { parentId })`; other special and user folders remain
whole under Other Bookmarks. Counts aggregate native acknowledgements across
batches, including explicit zero counts. Failed batches do not erase earlier
counts or redirect later batches into a default root.

Only native acknowledged counts are reported. Native missing/zero counts never
fall back to requested counts. An earlier acknowledged chunk remains counted
after a later failure. Failed/absent durable flush is reported. Native API
idempotency or exact duplicate retention must be verified in the chosen Electron
lane; this module does not claim that unsupported native behavior exists.
The current native history contract submits URL/title/time only, explicitly
warning that Firefox transition/referrer identities cannot be restored there.

Tabs go through the parent's preflight snapshot; cookies stay in the parent's
secret-import path. The password warning is independent and does not gate these
surfaces. Do not call the source reader twice for secrets merely to count them.

## Snapshot and platform limits

The default SQLite reader copies DB + WAL into a mode-0700 temp directory, checks
source identity/size/nanosecond timestamps before/after copying, opens only the
copy through `sqlite3 -readonly`, and cleans it in `finally`. A rollback journal
or visible rotation fails with a warning. This is a best-effort file snapshot,
not an atomic live-browser backup: request Firefox quit for reliable extraction.
SQLite CLI absence/timeouts/schema errors are explicit failures. No source SHM
is opened by SQLite. No data has been tested against real profiles or Keychain.

Credential prerequisites and remaining native work are documented at
`radius/native/firefox-import/README.md`.
