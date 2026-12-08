# Browser Profile Extraction Notes

These notes capture the storage assumptions used by
`@inspector/profile-extractor`.

## Chromium Session Files

Chrome-compatible browsers store active/last-session browser state in SNSS
session files. Modern profiles usually keep active-session files under:

```text
<profile>/Sessions/Session_<timestamp>
```

The same directory can also contain:

```text
<profile>/Sessions/Tabs_<timestamp>
```

Chromium's current `Tabs_*` files are `TabRestore` command streams for closed or
restorable entries, not active-window snapshots. The package's active `tabs`
surface therefore reads `Session_*` for modern profiles and does not merge
`Tabs_*` into active tabs. The low-level parser still understands the
tab-restore command ids because they are useful for future "recently closed"
or debugging surfaces.

Older profiles can also have:

```text
<profile>/Current Session
<profile>/Last Session
```

The extractor parses the same command families Radius already imports:

- tab-to-window membership
- visual tab index
- selected navigation index
- selected tab per window
- active window
- pinned state
- tab groups and tab group metadata
- closed-tab/window commands

The parser only imports `http:`, `https:`, and `file:` URLs.

## Chrome

Default macOS root:

```text
~/Library/Application Support/Google/Chrome
```

Important files:

- `Local State`: profile list and last-used profile.
- `<profile>/Preferences`: profile settings.
- `<profile>/Bookmarks`: nested bookmark tree.
- `<profile>/History`: SQLite history, visit, download, and download URL-chain
  tables. The extractor returns URL-level history records with visit metadata
  and download records with file paths, timing, byte counts, referrers, MIME
  metadata, and URL chains when those columns exist.
- `<profile>/Sessions/Session_*`: restored tabs, pinned tabs, tab groups.
- `<profile>/Sessions/Tabs_*`: Chromium TabRestore entries; parsed by the
  low-level parser but not surfaced as active tabs.
- `<profile>/Web Data`: autofill/search-engine SQLite data. The extractor
  reports autofill table counts by default. It can decrypt and emit local
  credit-card records only when credit-card extraction and Keychain access are
  explicitly enabled.
- `<profile>/Favicons`: SQLite favicon mappings and bitmap data. The extractor
  returns page/icon mappings, bitmap dimensions, timestamps, and base64 bitmap
  payloads.
- `<profile>/Local Storage`, `<profile>/IndexedDB`, `<profile>/Service Worker`,
  `<profile>/Session Storage`, and related storage directories: the extractor
  returns file inventory and paths only. It does not emit storage values because
  those stores can contain credentials, tokens, and application-private data.

The package reports Radius-compatible `cookies`, `passwords`, and `creditCards`
availability with `requiresUserConsent: true` when the relevant source stores
exist. Selected extraction can decrypt those stores with Chromium Safe Storage
Keychain access. Chrome does not need to be open for profile extraction; saved
session, profile, history, bookmark, favicon, storage, and selected secret data
are read directly from the profile directory. Live AppleScript tabs are only a
best-effort overlay when Chrome is already running.

## Arc

Default macOS root:

```text
~/Library/Application Support/Arc
~/Library/Application Support/Arc/User Data
```

Arc uses Chromium profile folders for regular browser data and an Arc-owned
sidebar model for spaces, pinned tabs, and folders:

```text
~/Library/Application Support/Arc/StorableSidebar.json
```

The extractor maps Arc spaces to workspace profile candidates. Sidebar folders
become tab groups/folders, and Arc top apps or pinned containers become pinned
tabs.

Useful public references while building this package:

- https://supasidebar.com/blog/export-arc-browser-sidebar
- https://resources.arc.net/hc/en-us/articles/19228064149143-Spaces-Distinct-Browsing-Areas
- https://resources.arc.net/hc/en-us/articles/25583851606039-How-Do-I-Export-my-Pinned-and-Favorite-Tabs-in-Arc-to-Another-Browser

## Dia

Default macOS roots checked:

```text
~/Library/Application Support/Dia/User Data
~/Library/Application Support/Dia
~/Library/Application Support/The Browser Company/Dia/User Data
```

Dia is Chromium-compatible for profile directories, preferences, bookmarks,
history, downloads, and session files. Dia's visible pinned tabs can be stored
outside Chromium session files.
Dia's AppleScript dictionary exposes live window/tab objects, but tab object
specifiers can fail after being assigned to variables. The live-tab reader uses
direct property specifiers such as `URL of tab i of window j` to avoid that
runtime quirk.
Dia does not need to be open for normal extraction; disk-backed session data
and encrypted pinned tabs are sufficient for selected-profile imports. Live
Dia windows are included only when Dia is already running.

Cheap, non-Keychain source:

```text
~/Library/Application Support/Dia/StorableProfileContainers.json
```

Encrypted selected-profile source:

```text
~/Library/Application Support/Dia/User Data/<profile>/tabs.db
```

`tabs.db` is SQLCipher-encrypted. The package only reads it when explicitly
allowed by `--allow-keychain` / `allowKeychainAccess: true`. The derivation
matches the existing Radius notes:

1. Read the `Dia Safe Storage` Keychain generic password.
2. Derive Chromium macOS Safe Storage bytes with PBKDF2-HMAC-SHA1,
   salt `saltysalt`, 1003 iterations, 16 bytes.
3. Derive the per-database SQLCipher key for `profile/<profile>/tabs`.
4. Query root `favorites` / `pinned_container` nodes through Dia's bundled
   SQLCipher-capable GRDB framework.

Key material stays in memory and is never logged or persisted.
The Keychain lookup is bounded but allows enough time for macOS ACL checks on
real machines; timed-out lookups are retried once, successful Safe Storage
reads are cached in memory for the current extraction flow, and transient
failures are not cached across profile attempts.

## Radius Compatibility

Radius's native import flow currently accepts selected profile inputs with
`sourceBrowser`, `sourceProfilePath`, optional `sourceUserDataPath`, optional
workspace metadata, selected import stores, and `pendingImportedTabsSnapshot`.
The package's `radius-compat` helpers map discovered profiles into that shape
without importing Radius as a dependency and without requesting any additional
inputs from the user. Package-only surfaces such as `folders`, `liveTabs`, and
`diaPinnedTabs` are intentionally filtered out of Radius-compatible
`supportedSurfaces`; their data is represented through tabs, tab groups,
bookmarks, or warnings. Radius-native surfaces such as `cookies`, `passwords`, and
`creditCards` remain in `supportedSurfaces` when their stores are present. This
package only returns decrypted secret values from selected extraction calls that
explicitly request those surfaces.

Radius's `browser-import-discovery.ts` now calls this package for Arc, Dia,
Chrome, and Safari discovery, then merges those package-backed profiles with
Radius's existing Brave and Firefox discovery paths. This keeps the new package on
the requested browser sources without removing Radius's unrelated existing source
support.

## External Reference: HackBrowserData

[`moonD4rk/HackBrowserData`](https://github.com/moonD4rk/HackBrowserData) is a
well-structured Go CLI for browser data export. It is much broader than this
package and includes sensitive data categories that `@inspector/profile-extractor`
does not emit, but several non-secret architectural patterns are worth keeping:

- Browser support is declared through small per-platform configs that map a
  browser key to display name, engine kind, source root, and platform-specific
  metadata. Adding a new Chromium-like browser is mostly a config change.
- Discovery is separated from decryptor/key injection. Their `list` path can
  enumerate installations and profiles without setting up OS-backed secret
  readers. Radius should preserve this split: discover candidates first, then touch
  any protected source only after the user selected a source and surface.
- Engine source maps describe candidate files per category. Chromium cookies,
  for example, try `Network/Cookies` before legacy `Cookies`; categories that
  share SQLite files are modeled explicitly. A similar source-map layer would
  make our current monolithic extractor easier to extend and test.
- Extraction copies live browser files into a temporary session before parsing.
  SQLite sidecars (`-wal` and `-shm`) are copied with the main database, and
  LevelDB-like directories skip lock files. Our `copySqliteSnapshot()` already
  does the SQLite sidecar piece; a reusable acquisition/session helper would
  make the behavior consistent for favicons, history, Dia databases, and future
  directory-backed surfaces.
- Their extraction loop is collect-and-continue: one category or row failure
  produces a warning/empty slice without aborting the whole profile. This
  matches Radius's desired import UX and should remain the default for protected or
  partially unavailable browser stores.
- Safari profile discovery uses `SafariTabs.db` as the authoritative source for
  named Safari profiles, with a UUID-directory fallback only when the database is
  unreadable. If this package grows beyond Safari's default profile, that is the
  better model than blindly scanning profile directories.
- Output is routed through a writer abstraction that aggregates rows by category
  and writes restrictive files. We currently return structured JSON directly,
  which is right for Radius, but a writer layer would be useful if the CLI adds
  stable export formats beyond the current raw/summary JSON.

Patterns not to adopt by default:

- Do not emit plaintext passwords, cookies, credit cards, localStorage values,
  IndexedDB values, or other application-secret stores from passive discovery
  or default extraction.
- Do not add a passive "all browsers, all sensitive data" discovery command.
  Discovery and safe profile-state extraction should remain quiet; selected
  secret extraction is the opt-in path.
- Do not probe Keychain, Electron `safeStorage`, DPAPI, or Secret Service during
  discovery or availability checks. Protected reads belong only in an explicit,
  selected extraction path.
- Do not bundle cross-host key/archive restore workflows into this package
  unless Radius has a clear, consented product flow for them.

## Safari

Default macOS root:

```text
~/Library/Safari
```

Important files:

- `Bookmarks.plist`: bookmarks and bookmark folders.
- `History.db`: history SQLite database.
- `LastSession.plist`: restorable tabs on systems that still write it.
- `BrowserState.db`: open tabs, tab ordering, titles, URLs, and tab group
  associations on systems that expose a `tabs` table.
- `CloudTabs.db`: iCloud tab rows in the `cloud_tabs` table. The extractor only
  uses this as a final fallback because it can represent synced device tabs, not
  necessarily the local active Safari window state.
- `Cookies.binarycookies`: parsed when cookie extraction is explicitly
  requested.
- `Favicon Cache/favicons.db` or `WebpageIcons.db`: Safari favicon mappings and
  bitmap records, when the caller has filesystem access.
- `LocalStorage`, `IndexedDB`, `ServiceWorkers`, `CacheStorage`, and `Databases`:
  site-storage inventory paths and byte counts only; values are not emitted.

Radius's Safari flow can also pass a user-selected Safari export archive:

```text
Safari Export.zip
  Bookmarks.html
  History.json
  Passwords.csv
```

The package reads `Bookmarks.html` into the same bookmark/folder tree used by
other browsers and reads `History.json` into history entries. It parses
`Passwords.csv` only when password extraction is requested; otherwise the
extractor reports a recoverable `safari_archive_passwords_ignored` warning.

Safari files are commonly protected by macOS Full Disk Access. The extractor
returns warnings when the caller lacks access. Live Safari tabs can be read with
AppleScript only when `--include-live-tabs` / `includeLiveTabs: true` is set,
and that can trigger macOS Automation permission prompts.
Safari does not need to be open for normal extraction; bookmarks, history,
preferences, favicons, storage, and saved tab databases are read from disk when
available. Live Safari windows are best-effort and only present when Safari is
already running with URL-bearing windows.

Permission-related failures are classified for callers:

- `macos_full_disk_access_required` means a protected Safari file read failed
  with an OS authorization/permission denial.
- `macos_automation_permission_required` or `macos_automation_timed_out` means
  AppleScript live tab extraction was blocked or did not return before the
  configured timeout.
- `macos_keychain_access_required` means the Dia encrypted pinned-tab path could
  not retrieve the Dia Safe Storage Keychain item after explicit opt-in.
On this Mac, static Arc and Dia profile data were readable from the filesystem.
Static Chrome profiles were readable, but the saved active Chrome sessions only
contained non-importable internal pages at verification time, so Chrome returned
zero active tabs while still returning bookmarks/history/download summaries.
Safari filesystem reads returned macOS authorization errors from
`~/Library/Safari`. With live tabs enabled, Arc timed out under the current
Automation privacy state, Chrome was not running, Dia returned no importable
AppleScript tab rows, and Safari returned no importable AppleScript tab rows.
Dia encrypted pinned tabs timed out while trying to read the selected Keychain
item, so the package reports that as a recoverable Keychain consent failure
rather than failing the whole extraction.

The SQLite readers introspect table columns instead of depending on one exact
schema. For BrowserState, the reader looks for URL/title/group/order columns in
the `tabs` table. For CloudTabs, it looks for URL/title/device columns in the
`cloud_tabs` table and maps the device/group value as a tab group only when it
is present.

Useful public references while building this package:

- https://apple.stackexchange.com/questions/431888/where-safari-15-store-tabs-opened-in-groups
- https://support.apple.com/guide/safari/group-tabs-ibrwa2d73908/mac
