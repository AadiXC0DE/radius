# Browser pane integration

## Architecture

The shipping native header routes favicon/title presses to
`RadiusNativePaneDragPresenter`. `PaneDragSession` owns pointer interpretation;
`PanePreview` and `PaneMotion` own only temporary presentation.

`NativeBrowserPaneDrag` is an actor-confined C-ABI lease. It opens against the
same native source view as the shell, checks the accepted layout revision and
keeps its own browser model revision fence. Neither Radius's JSON projection nor
its preview tree is installed as browser truth.

The paired fork adds `move_pane` and `present_pane_drag` at the end of the
versioned ABI table. Move requests have replayable command IDs. Preflight is a
pure operation over the current engine tree; complete leaves, metadata, siblings'
weights, other slots and the active tab survive the move. The existing
`SetTabLayoutJson` / TabStripModel reconciliation commits the engine-derived
result under notification suppression.

Presentation retains existing Viz surfaces once, uses a clipped compositor
layer per visible pane, and leaves all WebContents and their viewports alive.
Updates are bounded to at most 16 visible panes. Background tabs do not enter
the display-tick path. Original content dimensions stay pinned; newly exposed
space uses the document background until the final resized surface is ready.
The final geometry still travels through Radius's normal viewport owner.

Each moving pane's header, border, highlight and retained page share one rounded
compositor subtree. AppKit supplies one immutable small title-strip image at
gesture start; it does not repaint or move a second pane rectangle above Viz.
The remaining AppKit drag overlay owns only input shielding and the pointer
miniature. It reuses the tab tear-out card renderer, with one asynchronous
420px thumbnail captured through the existing ownership/privacy-checked path.
The thumbnail is not recaptured while tracking; gesture tokens reject late
responses. This avoids cross-compositor header/page animation skew without copying
page pixels or rasterizing full panes during tracking.

The existing native backdrop moves below the compositor for the gesture.
The host renderer's delegated layer is hidden with a scoped opacity restore.
Preparation readiness (phase 4) waits asynchronously for that hidden-host frame
before lifting the normal chrome; release/Escape during preparation is supported.

There is one transient presentation owner per browser session. Session IDs,
window identity, model/layout revisions, document tokens, and matching original
viewport bounds prevent stale gestures from acquiring or retaining pixels.
Cleanup restores guest opacity and removes retained layers, monitors, observers
and timers. An abandoned Swift lease also cancels on release.

## Product behavior and boundaries

- Enabled on macOS 14+ with the new fork capability and 2–16 panes in one slot.
- `RADIUS_PANE_DRAG=0` is the launch-time kill switch.
- Hover the title area to crossfade its favicon to a four-direction move icon;
  leave to restore the original favicon. Both occupy the same geometry.
- Drag anywhere in the favicon/title area. Clicking without dragging focuses
  the pane; split and close buttons remain independent. A busy/rejected drag
  cannot fall through into moving the window.
- A center drop swaps complete leaves; an edge drop inserts beside its target.
- Original hit regions remain stable while previews move.
- Native header accessibility actions provide the same operations.
- Invalid/small targets do not commit. Stale model/document state cancels.
- No cross-window transfer, zooming, balancing, or multi-selection in this change.
- No claim of universal 100/120 FPS or zero regressions on untested content.

## Validation

Resolve the lane with `make radius-electron-env`, rebuild it with the emitted
canonical Make command, and rebuild Radius's native addons using that exact
`RADIUS_ELECTRON_EXEC_PATH`. No installed /Applications app is replaced.

Focused tests:

```sh
swift test --package-path radius/native/pane-kit -c release
swift test --package-path radius/native/macos-native-browser-shell/src/swift \
  --filter 'NativeBrowserPaneDragTests|RadiusNativePaneDragTests|RadiusNativePaneKitAdapterTests|RadiusNativeSplitTitleHeaderTests|RadiusNativeSplitResizeTests|NativeBrowserViewportTests'
```

The fork's `NativeBrowserPaneMoveTest` is in `electron_unittests`. Build it with
the worktree's pinned build-tools environment, not the machine's global `e`.
On macOS the executable needs `DYLD_FRAMEWORK_PATH` set to that exact output.

The full-product regression runner is
`radius/scripts/pane-drag-runtime-smoke.mjs`. Run it through the virtual-display
skill wrapper with `RADIUS_ELECTRON_EXEC_PATH`,
`RADIUS_ELECTRON_NODE_HEADERS` and a new `RADIUS_PANE_RUN_DIR`. It launches the
built Radius app with an isolated home/profile and suppressed activation, drives
process-local AppKit pointer events, and captures only its own window.
`RADIUS_PANE_RESTORE_FROM` can reference an earlier successful owned run to test
the persisted eight-pane layout after restart and navigation during a held drag.

Set `RADIUS_PANE_STRESS_COUNT=16` for the upper-bound run. It also exercises
rapid retargeting, Escape, window resize during a held drag, and closing the
dragged page followed by another successful gesture. Its saved profile contains
15 remaining panes; the restart runner reads that count from the result file.

The fixture checks two-pane title hover, title-drag swap, edge insertion and
Escape before the four-pane swap, edge insertion, Escape cancellation, and 40
eight-pane swaps with 100 background tabs, preserved documents/forms, no hover
viewport batches or guest resize events, one accepted layout revision per drop,
and stopped display-link work at idle. One page includes a live canvas/video.
Interaction capture stops before stress timing; a separate settled-result capture
runs after timing and idle checks so new-pane first paints can be inspected.

`RADIUS_NATIVE_PERFORMANCE_TRACE=1` adds bounded in-memory
`paneDragPrepare`, `paneDragFrame`, and `paneDragCommit` spans to the existing
native trace. No JSON or disk IO happens on the animation path. These spans
measure synchronous UI work, **not displayed frame latency**. Use
`analyze-pane-drag-capture.swift` on the fixture's ScreenCaptureKit frames to
measure delivered content changes separately.

Fractional layouts use the same shared-edge rounding as the permanent viewport
projection. The native `PaneDragFrameBounds` helper is used for acquisition,
preview placement and final readiness; independently rounding width/height can
otherwise reject valid three-row layouts by one DIP.

## Local packaged validation

After the normal production build, `radius/scripts/package-pane-validation.mjs`
packages the exact `RADIUS_ELECTRON_EXEC_PATH` into a fresh
`RADIUS_PANE_PACKAGE_DIR`. It checks the lane receipt, disables signing/publishing,
reuses the repository's packaging hooks and records the ASAR/native-addon hashes.
The package must still pass `verify-packaged-runtime.mjs`; a local Testing build
is not automatically a size-qualified release artifact.

The pane runtime runner also accepts `RADIUS_PANE_PACKAGED_APP`. It launches the
actual app without a development app-path argument, removes development scheme
registration and auth bypass, verifies `app.isPackaged`, and requires the native
addon to load from the package. If login is required, it records that blocker.
Only an explicitly authorized `RADIUS_PACKAGED_SMOKE_AUTH_STORE` can seed the
disposable profile; the runner never discovers or fabricates a login session.
Mock keychains are rejected for an authorized store or a restored packaged
profile before any profile is copied. Test directories are private. After the
last restart test, delete copied `workos-auth-session.json` files from every
owned test profile; never edit or remove the source session. Do not copy account
sync enrollment into these fixture profiles.

The local package recipe removes only local symbols from the copied Electron
framework (`strip -x`), leaving the source lane intact for debugging. It verifies
all file-backed Mach-O sections and exported symbols before/after stripping and
records their fingerprints in the manifest. This is not Developer ID signing or
notarization. The unchanged package-size/native-runtime gates still apply.

Restored native selection can precede viewport binding. The fork's background
freeze policy protects all selected split members during that gap, and its
existing retry timer defers freezing while a capture lease needs rendering.
Last-frame previews copy the retained surface without acquiring a new
visibility-changing capture lease. This prevents restored panes from being
frozen while Blink still considers their captured content visible. The normal
Electron spec covers delayed viewport attachment plus repeated freeze/thaw and
retained-preview availability; the full-product runner verifies a real restart.
