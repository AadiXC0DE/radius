# Chromium reader integration and fidelity

The entry point is `chromium-reader.ts`. This module performs read-only extraction
from the explicitly supplied profile path. It does not discover a user's home
directory, read Keychain/DPAPI keys, open a live browser, or write a target profile.
Tests use only generated temporary fixtures.

## Return values

All readers return `{ status, value, warnings, sourcePath? }`. `complete` means
the supported source representation was read without detected loss; it does not
mean the target browser imported it. `partial` includes recovered data and must
retain every warning in the import result. `locked`, `unsupported`, `error`, and
`missing` must not be reported as successful imports. An empty **complete** session
is authoritative, unlike a missing or corrupt session.

`readChromiumSession(profilePath, options?)` selects the newest recoverable session.
Newer recoverable partial data wins over older complete data. When a newer file
cannot recover any tabs, an older candidate may be used, with all earlier errors
and an explicit fallback warning. Independent snapshots are never merged.

## Supported session representation

- SessionService `SNSS` version 1, version 3 (completion marker required), and
  version 5 (32-bit encrypted-record lengths and injected `decryptRecord`).
- Numeric `Session_*` files in both `Sessions` and `Sessions_Encrypted`, sorted
  using bigint timestamps. Equal timestamps prefer cleartext, then encrypted.
  Legacy `Current Session` / `Last Session` remain fallback candidates.
- Command IDs 0, 2, 5, 6, 7, 8, 9, 11, 12, 16, 17, 20, 21, 24, 25, 27, 36, 37 and 255:
  tab/window ownership, visual order, navigation updates/pruning/current index,
  selected tab, window type, pinned state, closes, active window/time, group
  membership, title/color/collapsed metadata, native split membership/divider
  orientation/ratio, initial-state completion.
- Navigation URL/title history uses the shared `{ activeIndex, entries }` shape.
  Source navigation indexes and visual position remain in `tab.metadata`.
- Window source order is first occurrence in the command stream. Tabs use their
  visual indexes with source occurrence order as a stable tie break. Native IDs
  are namespaced by the caller's profile identity. Identical URLs are distinct.

All other command IDs produce explicit unsupported-command warnings. This
includes window bounds, app/user-agent/extra-data metadata,
and any later command extensions. Extra fields after the supported URL/title
navigation prefix are not restored (page-state blobs, referrers, transitions,
serialized credentials or POST data). This is URL/title back-forward history,
not byte-for-byte Chromium NavigationEntry restoration.

`Tabs_*`, `Current Tabs`, and `Last Tabs` use TabRestoreService's different command
dialect. They are not replayed or mixed into SessionService state. Tabs-only
profiles emit an unsupported warning. Popup/app window types are preserved in
the extra `windows` metadata rather than silently discarded; consumers decide
whether their target native APIs can retain those window semantics.

Source URLs are preserved, including `chrome://newtab/`, so current-navigation
selection cannot accidentally revive an older web page. Radius import policy
must subsequently exclude unsupported current URLs with warnings, remap group/
split indexes, and return null when nothing is importable. Policy exclusions
must never trigger a fallback to an older session or a `Tabs_*` file.

Split commands 36/37 carry forward Radius's existing split decoder: zero token
clears membership; divider orientation maps to the perpendicular layout axis;
valid two-pane ratios become `[ratio, 1-ratio]`; source pane order and active
index are retained. Missing/invalid metadata preserves source membership with
explicit diagnostics. Closed or cross-window members never cause invented panes.

The v5 decryptor receives only a record and its source/index context. No built-in
key discovery occurs. CBC sources are **not authenticated**. Providers must
strictly check supported cipher prefixes, lengths and padding; this parser
checks command/Pickle framing and the initial-state marker, but cannot promise
cryptographic integrity. Failed records stop replay and keep recovered prefixes
explicitly partial. Future versions are unsupported, not guessed.

## Bookmarks and data inventory

`readChromiumBookmarks` reads `Bookmarks` and `AccountBookmarks` independently.
One malformed store does not hide the other. Real root and folder order, empty
folders, names, and duplicate URLs are retained. Local and account roots remain
separate, with no synthetic catch-all, name-based merge, or URL deduplication.
IDs prefer source GUID/ID, namespaced by profile/store; source positions are a
fallback only. Corrupt repeated IDs get distinct occurrences and warnings.
Known root roles are toolbar/other/mobile; unknown roots are retained with a
custom role and diagnostic. Explicit schema versions other than 1 are rejected.
Dates retain Chromium's original `date_added` string in the existing contract.

`discoverChromiumDataFiles` inventories History, Archived History, Login Data,
Login Data For Account, Network/Cookies, legacy Cookies, Web Data, Favicons and
both bookmark files. SQLite WAL/SHM/journal companions are recorded. Inventory
does **not** inspect schemas, decrypt rows, count successful records, create
SQLite snapshots, or copy/write any store. It must not be used as an import
receipt. Parent-owned database readers must validate schema and consistent
snapshots, preserve source store/row identities, and report row-level failures.

`chromiumChromeChannelRoots` constructs stable/beta/dev/canary roots from an
explicit Application Support/LOCALAPPDATA/XDG_CONFIG_HOME base. Linux has no
Canary entry. It performs no filesystem reads or profile-name matching.

## Native boundary still owned by the caller

Consent-gated key acquisition, cookie partition/source attributes, password
store insertion, autofill and credit-card insertion, and source-to-target schema
conversion are not provided here. These require target APIs with per-record
success/failure results; raw profile-file copying cannot stand in for them.
The caller must also apply window/group metadata, navigation history, role and
pin semantics through supported native APIs, never a renderer tab-state fallback.

## Attribution

Adapted from Ardia's own Apache-2.0 import sources at revision
`7680d16979b3df05ea568933516e5fe4bfdcd540`, Copyright 2026 Mantra Patel:
`packages/import/ios/Core/{ChromiumSessions,ChromiumBookmarks,ChromiumSecrets,Discovery}.swift`
and `packages/expo-windows/src/import/{sessions,chromium}.ts`.
Ardia's NOTICE distinguishes its Apache-2.0 own source from its GPL engine
distribution. No Helium/GPL engine code was used. Parent owns the central license
and notice integration.
