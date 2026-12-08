# Live native NUX password fixture

This opt-in fixture loads a freshly compiled **production macos-settings addon**,
the production `NuxPasswordSetup` and typed import coordinator, and the actual
`handleNativeNuxPasswordSetupAction` function extracted from main. It does not
load main bootstrap, profile registries, browser import executors, auth, or provider
adapters. Subscription preparation returns an empty synthetic harness list.

Run from `radius/` after reading the virtual-display skill and running its
ColorSync dry-run preflight. The runner resolves `require('electron')` from this
worktree's `radius/package.json`, then walks three parent directories to the
installed `Electron.app`. It requires **44.2.0-sandbox.2.0.34** both in the package
and in the live process before creating UI. No shared lane or selector is used.
This fixture is deliberately
not part of unattended `test:profiles` because it creates a virtual display.

```sh
cd /Users/dev/.codex/worktrees/import-settings-next/inspector/radius
node test/profiles/fixtures/nux-password-setup/run.cjs
```

Prerequisites: macOS, Xcode/Clang/Swift, Node headers at
`/opt/homebrew/include/node`, this worktree's installed dependencies, and
existing permission for the launcher's window-only screenshots. The fixture
does not request or change permissions. No server, provider, real credentials,
Keychain prompt, or real profile is used. Renderer requests are cancelled and
counted; Chromium background networking and hostname resolution are disabled.
The runner forces `NODE_PATH` to this worktree's `radius/node_modules` and rejects
Electron/TypeScript paths resolving outside the worktree. The result records the
runtime version, executable, `NODE_PATH`, and resolved TypeScript path. Inherited
`NUX_FIXTURE_ELECTRON_APP` values cannot override the installed runtime.

## Isolation and cleanup

- The skill owns the pooled 1920×1080, 100 Hz virtual-display lease.
- A disposable `.app` shim preserves a hidden, non-activating `NSWorkspace`
  launch and redirects diagnostics before execing the exact Electron binary.
- Native environment bounds are explicitly serialized as **integers** because
  the production placement helper uses `sscanf("%d,%d,%d,%d")`.
- The test-only probe observes the live `NSScreen` by leased display ID and
  verifies the independently published AppKit bounds before loading the addon.
- A process-local `NSWindow` ordering guard aborts **before** any meaningful
  off-lease window can be ordered. It does not move windows or repair placement.
- Controls are driven through native `performClick:`/Back/close targets. No
  global keyboard or pointer input is sent. Unhide uses `unhideWithoutActivation`.
- The external launcher captures only a window whose owner matches the exact
  returned fixture PID. Physical desktop pixels are never captured.
- The launcher waits for fixture termination before returning to the display
  runner. It terminates its exact process on timeout/interruption. Generated
  app, addons, launcher, and temporary user/session data are removed in `finally`.
- JSON reports, six window-only PNGs, and logs remain in the printed ignored
  `native/macos-settings/build/nux-password-live-*` evidence directory.

The harness asserts pre-order containment and records start/end foreground
identity; it does **not** claim frame-by-frame physical-display recording or a
measured 100 fps animation cadence. The 100 Hz value is the display mode.

## Scenarios

1. Native import scene → acknowledged synthetic partial result → a new password
   setup session, as production does. Assert the native snapshot/action session
   matches the new coordinator.
2. In that same host and new session, select an unverified provider, inspect its
   explanation and disabled Continue, and keep agent access Off. Require the
   actual native callback to carry the new session ID and update the model.
3. Back must render read-only import results and never run another import.
4. Later must reach the native subscription scene exactly once; subscription
   Back must return to passwords without reimporting.
5. Close while synthetic subscription preparation is pending, then resolve it:
   the host must remain closed.
6. Replay and deliver an old session's callback: it must not advance the new host.

There is **no direct-entry fallback**. A stale after-import session or missing
native callback stops the test. The same native window must survive import →
selection → Back → Later without reopening. Other failed UI checks are reported
as failures; containment/capture failures stop immediately. Any failed assertion
makes the command exit nonzero.

## Version-matched live result — November 13, 2026

**32/32 live assertions pass on Electron 44.2.0-sandbox.2.0.34**, using only this
worktree's installed dependencies and a freshly compiled production addon.
Evidence: `native/macos-settings/build/nux-password-live-BRbWo6/` contains
`result.json`, display metadata, six screenshots, and process logs.

The report records:

- Executable: `inspector/node_modules/.pnpm/@sandbox-technologies+electron@44.2.0-sandbox.2.0.34/node_modules/@sandbox-technologies/electron/dist/Electron.app/Contents/MacOS/Electron`
- `NODE_PATH`: `/Users/dev/.codex/worktrees/import-settings-next/inspector/radius/node_modules`
- TypeScript: this worktree's `node_modules/.pnpm/typescript@6.0.3/node_modules/typescript/lib/typescript.js`

This supersedes the shared-v43 results below for version-matched validation.
No production source changes were needed for this rerun. The log contains an
AppKit constraint-limit warning; it did not fail any native control/navigation
assertion and is not evidence of provider support.

Cleanup is separately recorded in `cleanup.json`: fixture PID 68020 terminated
(forced termination required after `.34` stalled in exit), then leased display
1202 was released. The runner exited 0 only after verifying termination. All
three meaningful window orders were contained before showing. The temporary app,
addons, launcher, user data, and session data are absent; only evidence remains.
The launcher now waits on exact-PID liveness after bounded TERM/KILL cleanup,
rather than trusting an immediately stale `NSRunningApplication` termination flag.
The first `.34` attempt (`nux-password-live-ulWyGC`) also passed the UI checks but
failed automatic cleanup and is not the successful overall run.

## Historical fixed result — shared v43, not version-matched

**32/32 live assertions pass**, with six 2360×1440 screenshots from a freshly
rebuilt addon. Native provider selection, Back, and Later all emitted
`fixture-session-one` after replacing `fixture-before-import`. The same native
window remained open through the whole import-to-subscription sequence. The
provider explanation and disabled Continue, then the partial import summary
(Tabs: 3; password count unavailable), were also visually inspected.

Historical evidence: `native/macos-settings/build/nux-password-live-OaB8TZ/`
(`result.json`, `display.json`, and `01-…06-*.png`). PID 66404 exited; display
1197 was absent afterward. All three meaningful window orders were contained
before showing. The temporary app, addons, launcher, and user/session data were
removed. Concurrent display 1196 was left untouched. Exactly one synthetic import
ran, two stub subscription preparations ran, and zero renderer/network requests
were observed. No real provider/auth/profile operations were executed.

Production change: `mergeConfigurationWithData:` now copies a dictionary-valued
`passwordSetup` as a complete snapshot, including its new session identity;
unrelated and malformed updates cannot overwrite it. There are no main/index or
startup-recovery edits. Headless checks against the actual native translation
unit pass **18/18**, including replacement, Back, unrelated-key preservation,
and rejection of malformed snapshot types. Focused TypeScript tests pass
**123/123**; fixture ESLint, test Clang formatting, and `git diff --check` pass.

## Original failure, retained for regression history

Two complete runs each produced **26 passing assertions and 5 failures** and six
2360×1440 window screenshots. Electron was `43.0.0-sandbox.1.0.6`; the native
addon was rebuilt from the current worktree before launch.

The failure was in production
`native/macos-settings/src/controllers/nux/nux_window_controller.inc.mm`,
`mergeConfigurationWithData:` (around line 2762): it copies known configuration
fields but omitted `passwordSetup`. Updates therefore rendered the old snapshot.

Five reproduced failures:

- Post-import native configuration keeps `fixture-before-import` instead of the
  new `fixture-session-one` session ID.
- The native provider click emits that stale ID and cannot reach the new model.
- On direct entry, provider selection reaches the model but the visible
  explanation remains the initial Later explanation.
- Continue remains visually enabled for the unavailable provider (the main
  coordinator still rejects unsupported continuation).
- Back changes model state but does not render the read-only result view.

The direct-entry Later path, native close callback, late-completion rejection,
stale-replay rejection, and no-reimport assertions pass. Exactly one synthetic
import ran, two stub subscription preparations ran, and zero renderer/network
requests were observed. All four meaningful window orders were contained.

Pre-fix evidence:
`native/macos-settings/build/nux-password-live-Ddffcp/` (`result.json`,
`display.json`, and `01-…06-*.png`). PID 65725 exited; leased display 1193 was
absent afterward. The temporary app, addons, launcher, and user/session data are
absent from the evidence directory. Final display inspection showed only the
physical display (ID 6); other agents' displays were never modified.

Targeted fixture ESLint, Clang formatting, and `git diff --check` pass. The
existing focused NUX/import/provider TypeScript suites also pass **123/123**;
those unit tests did not catch this live native configuration-merge defect.

The user subsequently authorized the scoped native fix and regression above.
No main bootstrap or startup-recovery change was necessary.
