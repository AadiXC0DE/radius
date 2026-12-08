# Opt-in native pane handoff runtime regression

`pane-handoff-runtime.mjs` drives a full, already-built Radius app through real native pane headers using the test-only `split-frame-clock.mm` fixture. It never posts global input or activates the app. This is app-local AppKit/NSEvent input, not proof of a physical mouse gesture.

The scenario covers an ordinary reorder, a size-changing drop while owned local pages are busy, Escape cancellation while those pages are busy, subsequent drags, and guest identity/input retention. A baseline run expects the false `staleRevision` toast; a fixed run requires no toast **and** native timeout trace entries for both `drop` and `return`. Restore mode checks a completed owned session, another drag, and navigation cancellation without layout mutation. Optional grouping verifies the native group survives.

## Prerequisites and isolation

- Read `.entire/graph-agent.md`, `radius-local-electron`, `macos-virtual-display-lab`, and `attach-pr-visual-evidence` before use. Run the ColorSync dry run before display-heavy work.
- Use an isolated Radius worktree with built main/renderer, internal pages, core extension/WebUI resources and native addons. Run `make radius-electron-env`; pin an exact runtime, never a mutable selector. The harness asserts `process.versions.electron` equals this checkout's exact package dependency (nightly `.63` uses `.41`, not `.38`). Verify its receipt and matching headers before launch.
- Pass an absolute fresh `RADIUS_PANE_RUN_DIR`, explicit runtime/header paths, and an owned `RADIUS_AGENT_RUNTIME_ROOT` cache. No install, download or native rebuild is performed by the harness except its tiny test-only input bridge. Never build through another worktree's native build symlink.
- Use the pooled display wrapper below. Never use a main/physical display. Every gesture checks the current exact lease bounds; topology changes abort the run. The caller coordinates overlapping captures with other workers.
- Existing Screen Recording permission is needed only for capture; the harness does not change security settings. Synthetic local auth is created in a disposable owned profile; real profiles/credentials are neither accepted nor discovered. Every child receives an explicit allowlist of PATH/TMPDIR/LANG/LC_ALL/TZ plus named fixture/runtime/display controls. Provider secrets, NODE_OPTIONS/NODE_PATH, loader injection, inherited homes/profiles and development URLs are excluded. Keep logs/profiles private.
- Missing/relative run directories and invalid controls fail before mkdir, profile writes, compilation, server startup or app launch. Runtime/header/restore/recorder paths must be absolute and available; output must not already exist.

## Run a hidden fixed case

From the repository root, after setting verified absolute runtime/header paths:

```sh
export RADIUS_ELECTRON_EXEC_PATH=/absolute/exact/Electron.app/Contents/MacOS/Electron
export RADIUS_ELECTRON_NODE_HEADERS=/absolute/verified/headers/include/node
export RADIUS_AGENT_RUNTIME_ROOT=/absolute/owned/test-agent-runtime-cache
export RADIUS_PANE_RUN_DIR="$PWD/tmp/pane-handoff-after-4"
export RADIUS_PANE_EXPECT_RECOVERY=1
export RADIUS_PANE_STRESS_COUNT=4
export RADIUS_PANE_STALL_MS=4000
export RADIUS_PANE_HIDDEN=1
export RADIUS_PANE_CAPTURE=0
.agents/skills/macos-virtual-display-lab/scripts/virtual-display-run \
  --name 'Pane handoff regression' --refresh 100 --min-refresh 100 \
  -- node radius/test/native-shell/pane-handoff-runtime.mjs
```

Pane counts are2,4,8. Eight panes use a larger1800×960 window with a4×2 layout to keep native title hit regions accessible. Larger cases press within the favicon/title region, never the window-drag background. Use `RADIUS_PANE_GROUPED=1` for a native tab group. Restore a successful **owned** run using `RADIUS_PANE_RESTORE_FROM=/absolute/completed/run`; no unrelated profile is copied.

`RADIUS_PANE_MULTI_SPACE=1` is diagnostic: it creates a second Space and routes the switch-back through the active runtime's existing production accessor. In initial exact `.41` hidden runs, switch-back succeeded but the next app-local drag failed to enter preview. Do not count it as passing or bypass native input guards to make it pass.

For baseline, use unchanged baseline app/native artifacts and `RADIUS_PANE_EXPECT_RECOVERY=0`, with identical pane geometry and stall duration. `result.json` records checkout revision, native library hashes, runtime version, input scope and outcomes. If verifying a receipt-backed baseline library in a newer checkout, explicitly set `RADIUS_PANE_NATIVE_SOURCE_REVISION` and record its provenance; never mislabel the source revision of a substituted binary.

## Record matched before/after evidence

Compile the test recorder into an owned temporary directory:

```sh
xcrun swiftc -parse-as-library \
  radius/test/native-shell/fixtures/pane-handoff-capture.swift \
  -framework AppKit -framework ScreenCaptureKit -o "$PWD/tmp/pane-handoff-capture"
export RADIUS_PANE_CAPTURE_BINARY="$PWD/tmp/pane-handoff-capture"
export RADIUS_PANE_CAPTURE=1
export RADIUS_PANE_HIDDEN=0
```

Then launch with a fresh run directory through the display wrapper. The recorder includes only observed window IDs from the owned PID; menu bar, unrelated apps, cursor and audio are excluded. It rejects topology changes, escaped windows and black complete frames. This is not a whole-desktop recording.

Outputs are `drop-movie` and `cancel-movie` (movie and manifest), native trees/trace, logs and `result.json`. A recorder that reaches its60-second bound without observing the stop marker fails instead of producing a valid success manifest. Validate each with the evidence skill's `validate-capture.sh`, fully decode, and visually review frames around every transition before uploading. A valid manifest alone is not visual proof. Retain failed takes but exclude them from final evidence. The harness quits only its owned process, closes debugging clients before waiting, and records any forced cleanup as a failure.

Run non-GUI quality checks from `radius/`:

```sh
node --test test/native-shell/pane-handoff-options.test.mjs
pnpm exec eslint test/native-shell/pane-handoff-{runtime,options,options.test}.mjs --max-warnings=0
```

The compiled recorder also supports `--self-test-timeout-policy`; this performs no screen capture, permission request or app launch.
