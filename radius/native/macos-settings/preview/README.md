# Native Settings preview: synthetic password manager

This is a **prototype inside the existing AppKit Settings harness**, not a new
vault, separate product window architecture, or production credential surface.
`main.mm` instantiates a preview-only `PreferencesWindowController` subclass;
the existing sidebar, page chrome, Back/Forward history, group styling, buttons,
system appearance, and window are reused. No production native file is changed.

## Safety boundary

- All accounts are deterministic synthetic fixtures. Passwords are generated
  `SYNTHETIC-ONLY-…` strings; users cannot type or paste a password. The editor's
  native `NSSecureTextField` is read-only. Editable metadata requires an
  `@example.test` username and a strictly validated HTTPS `example.test` origin
  (or subdomain), with no credentials, port, path, query, or fragment.
- Never enter real account information, even in the name field. The prototype
  is not a security-reviewed container for user secrets.
- No Keychain, browser discovery/database, real vault, OS authentication,
  network, file import/export, clipboard, or agent credential API is called by
  the password flow. Linking Security satisfies the **existing shared
  bridge's** dependencies; it does not invoke those frameworks for passwords.
- Prototype text controls use a native field editor that declines clipboard,
  services, contextual-menu, and drag transport. Password reveal uses generated
  fixture text; its accessibility value is masked. No copy button exists.
- Password actions/drafts never enter `StubAction`, the Settings JSON bridge,
  replay log, or fixture files. The existing harness may persist generic route,
  window, and view-frame diagnostics at its supplied state path. It does not
  persist password-model metadata or values. Restart/reset discards model edits.
- Lock, owner departure, and closing invalidate pending authorization, clear
  drafts/reveals and selection, and hide metadata. Provider failure locks the
  model. Queued completions use model identity, single-use tickets, and record
  versions; a late approval cannot undo a lock or overwrite a changed record.
- Synthetic import review/results expose allowlisted metadata only. Fixture
  value-comparison identifiers stay inside the model and are not a proposed
  production secret/hash transport. No canonical native service is connected.

## Build and checks (no UI presentation)

Run from `/Users/dev/.codex/worktrees/import-settings-next/inspector`:

```sh
node radius/native/macos-settings/preview/build-password-preview.mjs

radius/native/macos-settings/preview/.build/settings-password-preview \
  --password-model-checks

radius/native/macos-settings/preview/.build/settings-password-preview \
  radius/native/macos-settings/preview/fixture.json \
  radius/native/macos-settings/preview/.build/password-check-state.json \
  passwords light password-check

radius/native/macos-settings/preview/.build/settings-password-preview \
  radius/native/macos-settings/preview/fixture.json \
  radius/native/macos-settings/preview/.build/full-check-state.json \
  passwords light check
```

The build-only companion uses the existing `dev-native-settings.mjs` workflow:
the same `preview/main.mm`, ARC/C++20/macOS 13 flags, Node headers, and frameworks.
Set `RADIUS_NODE_HEADERS` to a directory containing `node_api.h` if discovery
fails. It requires no Electron installation, preserves both a bare binary and
`Radius Password Preview.app` in `.build/`, and runs the pure Foundation model
checks without creating `NSApplication`. The `.app` has bundle identifier
`com.radius.password-preview` for native app discovery; no codesign step runs.
Build/check happens at a temporary path, and atomic renames publish executables
without modifying a live process's executable inode in place.

Verified: 50 base model assertions, 527 import-model assertions, 98 base native
harness assertions, 160 import-harness assertions, and the existing
full fixture checks pass. The harness creates an unshown window but never orders
it onscreen, activates the application, or creates a display. Checks include
compact/wide control bounds, native field editing, history/selection, departure
cleanup, search, 10k fixtures, validation, stale records, delete/restore, and
cancel/refused/late authorization. A live-QA selection regression was fixed by
overriding the inherited chat delegate's `shouldSelectRow` and `heightOfRow` for
the password table. Tests now exercise selection eligibility, row height, and
native Up/Down key events instead of relying on programmatic selection alone.

Parent-reported live QA passed on the isolated bundled app in wide, light mode:

- Simulated unlock, cancellation, and approval worked.
- Clicking the first login selected demo1; Down selected the distinct same-site
  demo2 account and updated detail.
- Edit → Approve opened the native editor. Changing a synthetic name and then
  choosing Cancel restored the original name.
- Lock cleared visible account metadata.
- The wide screenshot showed no overlapping or clipped controls.

The parent also reran all 50 model checks, 98 harness checks, and the full fixture
suite successfully, then cleaned up the owned app process and virtual display.
That earlier session did not cover compact/dark mode or partial-failure retry;
the direct follow-up live verification is recorded below.
Other walkthrough flows below describe implemented behavior, not additional
claims of live-QA coverage.

Parent-reported live QA also passed the following synthetic import flow in
wide, light mode:

- Unlock → Bring In Demo → Review showed 1 new row, 1 duplicate, 1 conflict,
  and 2 unsupported rows, followed by a separate Approve simulation step.
- Results showed 1 added row, 1 differing-value variant preserved, 1 duplicate,
  2 unsupported rows, and 0 failed rows.
- Review saved conflicts showed 2 distinct rows with the same origin/username.
  Selecting the incoming variant displayed both masked candidates with no
  automatic preference.
- Lock hid the imported metadata.
- The results screenshot showed fitting top controls; remaining content scrolled.

The parent-reported coverage above is distinct from the direct follow-up below.
The prototype remains fixture-only, with **no production connection**.

### Direct isolated live QA — November 13, 2026 (Pacific)

Using the existing bundled binary and CUA app-window interactions only:

- **Dark + compact (760×540 points):** unlock, select a row to open detail,
  scroll to lower actions, and Back restoring the selected row passed. The
  inspected dark controls/text were readable; lower content remained reachable
  through the native scroll area rather than overlapping the fixed controls.
- **Partial import in dark/compact:** initial results showed 1 added, 0 variants
  preserved, 1 duplicate, 2 unsupported, and 1 failed. Review retry showed
  0 new, 2 duplicates, 1 conflict, and 2 unsupported. A fresh approval added only
  the missing variant: 0 new additions, 1 preserved variant, 2 duplicates,
  2 unsupported, and 0 failed. Done returned to 21 active logins (the original
  19 plus two successful additions; the existing deleted record is excluded).
- **Dark + wide (1120×720 points), fresh fixture:** list and selected masked
  detail displayed together. Simulate stale review → Confirm → Approve was
  rejected with “nothing from this attempt was imported” and required Refresh.
  Refresh still showed the original 1 new / 1 duplicate / 1 conflict / 2
  unsupported rows. Fresh confirmation/approval succeeded with 1 added,
  1 preserved variant, 1 duplicate, 2 unsupported, and 0 failed.
- Lock hid imported metadata in both sessions. Inspected summary/actions fit
  their viewport; long detail/result content scrolled. CUA screenshots were
  inspected inline and contained only synthetic app-window content.

Both owned app processes and their sequential pooled 100 Hz display leases were
cleaned up; display inventory returned to the baseline physical display only.
No other app/display was moved or terminated. No physical-screen capture,
clipboard operation, real credential source, or production connection was used.

**Still not live verified:** VoiceOver, high contrast, Reduced Motion, compact
light-mode presentation, and unreported paths such as complete write failure,
source-access refusal, or explicit Skip Incoming. CUA accessibility-tree reads
are not VoiceOver verification. No claim is made for every theme/size/path
combination; automated coverage remains separately reported above.

## Parent runtime entry point

Retained app (pass this directory to CUA `getApp`):

```text
/Users/dev/.codex/worktrees/import-settings-next/inspector/radius/native/macos-settings/preview/.build/Radius Password Preview.app
```

Run its executable through the parent's isolated-display wrapper:

```text
/Users/dev/.codex/worktrees/import-settings-next/inspector/radius/native/macos-settings/preview/.build/Radius Password Preview.app/Contents/MacOS/settings-password-preview
```

The same executable is also retained at the original bare path:

```text
/Users/dev/.codex/worktrees/import-settings-next/inspector/radius/native/macos-settings/preview/.build/settings-password-preview
```

Arguments (exact order):

```text
<absolute-fixture.json> <temporary-state.json> <pane> <light|dark> show
```

Use `passwords` for the overview, or `password-manager` to start directly at the
manager. `password-detail` is an internal Settings-history destination. A fresh
state path prevents a previously saved route/theme from overriding the args.
The password panes require no external assets, so the checked-in fixture can be
passed directly; `@assets/` expansion is needed only for unrelated fixture panes.

`RADIUS_PASSWORD_PREVIEW_LAYOUT=wide` gives a 1120×720 content window. Default
size is the existing 760×540 window. The preview alone enables resizing, bounded
by the existing minimum. At content-pane widths below 780 points, selection
navigates to detail and the existing Settings Back button restores the list,
query, selected row, and scroll position. Wide mode uses a 300-point list plus
detail. No second application sidebar is introduced.

Optional `RADIUS_PASSWORD_PREVIEW_SCENARIO` values:

| Value | Fixture |
| --- | --- |
| `standard` (default) | Locked, 20 total records including one deleted |
| `unlocked` | Same records, already-authorized browsing, no selected item |
| `empty` | Empty, locked library |
| `one` | One locked login |
| `10k` | 10,000 total records; table realizes visible rows |
| `deleted` | Locked, Recently Deleted category selected |
| `unavailable` | Missing provider, locked, explicit synthetic retry |
| `auth-refused` | Every approval refused; choose Standard to recover |

The visible fixture picker/reset button is destructive **only to in-memory demo
edits** and is clearly labeled. Scenario selection does not touch real settings.
Use the established virtual-display wrapper for parent-owned live QA; the
existing harness honors `CODEX_VIRTUAL_DISPLAY_ID` before showing its window.
Initial implementation used only non-presenting checks. Subsequent parent and
direct isolated live-QA sessions are separately documented above; their owned
app processes and display leases have been cleaned up.

## Interaction walkthrough and coverage

1. Passwords → Open Password Manager → Simulate Unlock → Cancel/Refuse/Approve.
   No metadata appears until approval; approval does not select the first row.
2. Search `studio`, choose either account, inspect full origin/username/source.
   Favorites and Recently Deleted are category filters, not Profile-owned vaults.
3. Edit → Approve simulation. Empty name, a real-domain username, and a URL path
   are rejected with explanatory messages and the draft retained. Generate demo
   value → Save updates memory only. Cancel/Escape/Lock/departure discards drafts.
4. Simulate concurrent update while editing → Save refuses the stale version.
   Cancel and reopen Edit to load current fixture state.
5. Simulate reveal → Cancel/Refuse leaves the value masked; Approve shows only a
   generated demo token. Hide/Lock/departure clears the presentation.
6. Delete → Move to Deleted → Recently Deleted → select → Restore. Counts and
   stable identities are preserved. No permanent-delete or fake retention timer.
7. Simulate provider failure → Restore synthetic provider → Unlock again.
   Agent-use-disabled explanation remains visible; there is no enabled-looking
   approval or credential-sharing toggle.

## Synthetic import, results, and conflict milestone

After unlocking the manager, use **Bring In Demo…** in the existing preview
toolbar. Everything stays in the Settings host, with a bounded scrolling native
detail surface at compact and wide sizes. No additional app or sidebar exists.

1. Choose **Demo browser export** or **Demo CSV file**. These are generated data,
   not actual browser/file access. The page distinguishes a one-time **import
   source** from an unsupported ongoing **provider connection**, and from an
   independently disabled **agent grant**. Import grants neither of the latter.
2. Select the synthetic outcome: complete, partial write failure, fail before
   writes, or source unavailable. **Review demo rows** stages a five-row batch
   without changing the library. In the Standard fixture it has one new login,
   one same-account/same-value duplicate, one same-account/different-value
   conflict, and two unsupported rows (a passkey and an invalid origin).
3. Compare the full origin, username, source and explicitly unverified source
   date; all values remain masked. **Keep Both** is the conflict default.
   **Skip Incoming; keep saved** explicitly rejects only that incoming variant.
   There is no newest-wins, replacement, preferred-password inference, or merge.
4. **Confirm demo import… → Approve simulation** performs the in-memory attempt
   through a one-use authorization ticket on the next queue turn. Refuse leaves
   review intact without writes; Cancel/Escape discards the pending import.
5. Results distinguish added, conflict-preserved, already present, explicitly
   skipped, unsupported, and failed rows. Partial success stays in memory.
   **Review retry** recomputes against that success before another confirmation;
   already-imported values become duplicates instead of being added again.
6. **Simulate stale review** invalidates the review revision. Confirmation writes
   nothing and requires **Refresh review**. Lock/provider loss/owner departure
   invalidate queued authorization and hide review metadata immediately.
7. **Review saved conflicts** opens a conditional Conflicts filter for accounts
   with the *same origin and username but differing values*. Distinct users on
   one site are not conflicts. Inspect both masked candidates and use **Keep
   Both · mark reviewed** to retain them without preferring either. Later record
   changes invalidate that acknowledgement. Deletion/restoration continues to
   preserve record identity; permanent deletion remains unsupported.

The source snapshot is never modified or deleted. Successful imports remain
independent in-memory Radius entries, not provider connections, Profile cookie
migrations, or agent grants. Results and acknowledgements vanish at reset/exit.
There is no crash-resume, real source permission, parser, secure write, or actual
native service transaction claim. See [IMPORT-METADATA-CONTRACT.md](IMPORT-METADATA-CONTRACT.md)
for the projection, command boundary, invariants, and unconnected integration seam.

Native table arrows navigate rows; compact selection opens detail immediately.
Cmd+F focuses manager search, Cmd+[ / Cmd+] reuse Settings history, and Escape
cancels a transient editor/auth/delete confirmation. Destructive buttons do not
receive Return as a default action. Native field responder behavior is retained.

This vertical slice covers D01, D03–D09 and an explicit D13 disabled
explanation. It does **not** claim completion of the entire product-design plan:
D06/D07 are fixture-only import/review/results and preservation workflows, not
production integration or a destructive merge. D02 setup, D10 site chooser,
D11 save/update prompt, D12 production generation, D14 backup, and D15 Autofill
remain absent rather than decorative controls. Same-site accounts are preserved;
no winner/newer-password inference or actual conflict merge is implemented.

The macOS HIG skill guided native responder/keyboard behavior, adaptive layout,
semantic colors, and opaque dense content. The overlay skill kept all controls
inside the native host and drove bounded scrollable details and cleanup. No
custom animation is added: input, cleanup, and transitions are immediate,
including Reduced Motion. Shared Settings controls continue using the existing
`RadiusInteractionDuration` (80 ms) token; no new one-off timing constants exist.
