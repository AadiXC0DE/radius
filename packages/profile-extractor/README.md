# @inspector/profile-extractor

Reusable browser profile discovery and extraction for Radius.

The package is a TypeScript library with a compiled CLI. It currently targets
macOS profile data for:

- Google Chrome
- Dia
- Arc
- Safari

It extracts non-secret browser state: profiles, workspaces/spaces, preferences,
bookmarks, bookmark folders, restored tabs, pinned tabs, tab groups, history
records, download records, favicon records, site-storage inventory, Chromium
autofill counts, and optional live
windows/tabs. Safari tabs are read from `LastSession.plist`,
`BrowserState.db`, then `CloudTabs.db` when those files are available to the
caller. Safari bookmarks/history can also be read from the user-selected Safari
export `.zip` that Radius already asks for.

Browsers do not need to be open for normal extraction. The extractor reads
profile stores from disk first. `--include-live-tabs` is only a best-effort
overlay for currently open app windows; closed browsers or browsers with no
URL-bearing windows simply return no live windows.

Discovery does not decrypt or emit secrets. Selected extraction can decrypt and
emit Chromium cookies, saved passwords, and local credit cards when
`allowKeychainAccess` / `--allow-keychain` is set and the caller explicitly
requests those surfaces. Safari passwords can be emitted from the user-selected
Safari export archive when password extraction is requested. Dia's encrypted
`tabs.db` pinned-tab reader follows the same selected-flow Keychain rule.

## Commands

From the repo root:

```sh
pnpm --filter @inspector/profile-extractor run build
pnpm --filter @inspector/profile-extractor run discover
pnpm --filter @inspector/profile-extractor run extract -- --summary
```

After build, the CLI is:

```sh
node packages/profile-extractor/dist/cli.js discover
node packages/profile-extractor/dist/cli.js discover --radius
node packages/profile-extractor/dist/cli.js extract --browser chrome,arc --summary
node packages/profile-extractor/dist/cli.js extract --browser chrome --browser arc --summary
node packages/profile-extractor/dist/cli.js extract --browser dia --allow-keychain --out /tmp/dia-profile.json
node packages/profile-extractor/dist/cli.js extract --browser chrome --include-secrets --out /tmp/chrome-secrets.json
node packages/profile-extractor/dist/cli.js extract --browser safari --safari-archive ~/Downloads/Safari\\ Export.zip
node packages/profile-extractor/dist/cli.js extract --browser safari --safari-archive ~/Downloads/Safari\\ Export.zip --include-passwords
node packages/profile-extractor/dist/cli.js extract --browser safari --include-live-tabs --timeout-ms 1500
node packages/profile-extractor/dist/cli.js extract --browser chrome --no-site-storage --no-favicons
```

## Library API

```ts
import {
  discoverBrowserProfiles,
  extractBrowserProfiles,
  extractProfile,
  toRadiusImportBrowserProfileInput,
} from '@inspector/profile-extractor'

const discovery = discoverBrowserProfiles({ browsers: ['chrome', 'arc'] })
const result = extractBrowserProfiles({
  browsers: ['dia'],
  profileIds: [discovery.profiles[0].id],
  allowKeychainAccess: true,
})
const radiusInput = toRadiusImportBrowserProfileInput(discovery.profiles[0], { tabs: true })

const safari = extractBrowserProfiles({
  browsers: ['safari'],
  safariArchivePath: '/Users/me/Downloads/Safari Export.zip',
})
```

The Radius compatibility helpers mirror Radius's current browser import contract
without importing Radius as a dependency. They map discovered profiles to
`sourceBrowser`, `sourceProfilePath`, optional workspace fields, selected import
stores, and `pendingImportedTabsSnapshot`.

`discover --radius` includes consent-gated `cookies`, `passwords`, and
`creditCards` availability when source stores exist. The package returns
decrypted values only from selected extraction calls that explicitly request
those surfaces.

Radius's main-process browser import discovery now consumes this package for Arc,
Dia, Chrome, and Safari. Radius keeps its existing Brave and Firefox discovery
paths outside this package.

Safari archive extraction reads `Bookmarks.html` and `History.json` by default.
`Passwords.csv` is parsed only when password extraction is requested.

## Prompt Hygiene

Discovery is non-secret by design. It reads filenames, JSON metadata, plist
metadata, Chromium session files, and SQLite summaries. It should not call
`security find-generic-password`, Electron `safeStorage`, or password/cookie
decryption paths.

Extraction may read protected sources only for an explicitly selected flow:

- CLI: `--allow-keychain`
- Library: `{ allowKeychainAccess: true }`

Secret surfaces are also opt-in:

- CLI: `--include-secrets`, or individual `--include-cookies`,
  `--include-passwords`, `--include-credit-cards`
- Library: `{ includeCookies: true }`, `{ includePasswords: true }`,
  `{ includeCreditCards: true }`

Live browser tabs are also explicit:

- CLI: `--include-live-tabs`
- Library: `{ includeLiveTabs: true }`

Live tabs use AppleScript and can trigger macOS Automation permission prompts.
The CLI and library bound these reads with `osascriptTimeoutMs`. Within one
`extractBrowserProfiles()` run, each browser's live tabs are read at most once
and shared across extracted profiles.

## Safari Permissions

Safari keeps important files in `~/Library/Safari`, which macOS may protect
from terminal tools unless the calling app has Full Disk Access. When access is
missing, extraction returns recoverable warnings rather than throwing the whole
run away. Permission-related warnings include `permission`,
`requiresUserConsent`, and `suggestedAction` fields. The main macOS consent
codes are:

- `macos_full_disk_access_required`: protected Safari files were unreadable.
- `macos_automation_permission_required` / `macos_automation_timed_out`: live
  tab AppleScript was denied or did not return before the timeout.
- `macos_keychain_access_required`: Dia encrypted pinned tabs need the selected
  user's Keychain approval.
AppleScript live tabs are separate from Full Disk Access and can be blocked by
Automation privacy.

## Outputs

`extractBrowserProfiles()` returns:

- `profiles`: full extracted profile objects
- `discovery`: the discovery snapshot used to choose profiles
- `warnings`: flattened warnings from discovery and extraction

Each extracted profile includes:

- `tabs`: active/last-session tabs with `activeTabIndex`, `pinned`, and `groupId`
- `bookmarks`: nested bookmark/folder tree
- `bookmarkFolders`: flattened folders from bookmarks and tab groups
- `preferences`: source browser preferences when readable
- `history` and `downloadHistory`: summaries plus extracted URL/download records
- `autofill`: Chromium `Web Data` counts only, not form values or card data
- `cookies`, `passwords`, and `creditCards`: decrypted entries only when the
  selected extraction requested them and Keychain access is allowed
- `favicons`: page/icon mappings with bitmap metadata and base64 image data
- `siteStorage`: file inventory and source paths only; it does not emit Local
  Storage, IndexedDB, CacheStorage, or service-worker values because those can
  include credentials or application secrets
- `supportedSurfaces` / `availability`: includes consent-gated Radius surfaces
  such as `cookies`, `passwords`, and `creditCards` when source stores are present
- `liveWindows`: optional live tabs grouped by app window
- `raw`: raw non-secret source structures useful for migration experiments

## Tests

```sh
pnpm --filter @inspector/profile-extractor run test
pnpm --filter @inspector/profile-extractor run typecheck
```
