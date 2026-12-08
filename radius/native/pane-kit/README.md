# RadiusPaneKit

Internal, independently implemented native pane library for Radius. Inspired by the
architecture observed in Rex, without incorporating its binary, source, or assets.
This is the first usable library version, not a claim of complete Rex feature parity.

## Included

- Validated, versioned recursive layouts with stable IDs, arbitrary child counts,
  weighted splits, depth limits, and explicit layout revisions.
- Pure geometry with nested minimum sizes and constrained weighted allocation.
- Pure move previews: center swaps, edge insertion, empty-branch collapse, and
  preservation of unaffected sibling weights. Previews never increment revisions.
- Stable press-time drop geometry, spatial hysteresis, a movement threshold,
  click/drag distinction, cancellation, and stale-revision rejection.
- Retargetable, single-clock motion with insertion/removal fades and optional
  content-size pinning. Pointer tracking has no animation delay.
- An AppKit `PaneHostView` with persistent content views, explicit header grips,
  native drop feedback, display-linked motion, asynchronous accept/reject handling,
  live divider resizing, and accessibility move/resize actions.
- An executable four-pane lab with live editable AppKit content.

The model/math supports macOS 13+. The display-linked AppKit host requires macOS 14+.
No third-party dependencies. Swift 6.2 / language mode 6.

## Ownership

```text
accepted host snapshot -> geometry -> drag preview / motion -> AppKit presentation
                              |
                         semantic intent -> host validates/commits -> new snapshot
```

`PaneHostView` never accepts its own move or resize. Install `onMoveRequested` /
`onResizeRequested`, validate the request in the owning system, then call `apply`
with the accepted snapshot. For a rejected asynchronous move, call
`rejectMove(sessionID:)`. Unrelated/old rejection IDs cannot dismiss a later move.
The host must eventually answer every submitted move; this library deliberately
does not guess network/IPC timeout policy. The pending landing preview preserves
live content sizes until the answer arrives. Concurrent pane drags are rejected
while acceptance is pending.

For **browser panes**, keep native Electron/Chromium authoritative for tab identity,
membership, ordering, focus, and layout transactions. Translate the semantic move
intent to a native operation; do not write `PanePreview.project` output into a
browser layout store. Its algorithm exists for visual projection and for hosts
that genuinely own their own non-browser document layout (as the lab does).

## Radius integration

The existing `macos-native-browser-shell` package depends on this package:

- `RadiusNativeMotionConfiguration.interactionDurationMilliseconds` aliases
  `PaneTiming.interactionDurationMilliseconds` (**80 ms**).
- `RadiusNativeSplitResizeResolver` delegates to `PaneDividerResize`.
- `RadiusNativePaneKitAdapter` projects accepted slot/cell/tab IDs and revisions
  into the library, rejecting duplicate browser identities. There is intentionally
  no reverse adapter that could commit a preview as browser state.
- node-gyp tracks these library sources as native build inputs.

Browser-pane dragging is connected through `RadiusNativePaneDragPresenter` and
the Electron native C bridge. On macOS 14+, hovering a pane's title crossfades
its favicon to a four-direction move icon when the active slot contains
**2–16 panes** and the runtime advertises `CAP_PANE_DRAG_CHROME`. Drag either the title
or icon to rearrange it. Split/close buttons remain separate targets.
Set `RADIUS_PANE_DRAG=0` before launching to disable it. Older runtimes and ordinary
single-pane layouts retain their existing interaction.

- Press-time geometry stays fixed for hit testing; center swaps, edges insert.
- The browser retains Viz surface references once per drag, then moves/clips
  them natively without resizing Blink or sending per-frame renderer messages.
- Drop sends source ID, target ID, zone and revision fences. The native engine
  derives the new layout and reconciles its existing TabStripModel collection.
- Live pages are revealed only after final viewport bounds and activated surface
  metadata match. A bounded two-second readiness failure cancels presentation;
  it is not treated as successful frame presentation.
- Escape returns to the accepted geometry over the shared 80 ms duration.
  Stale state, navigation, window teardown and invalid geometry cancel safely.
- Native accessibility actions offer the same moves. The display link stops
  when geometry settles; idle has no animation timer.

`PaneHostView` remains for ordinary AppKit/SwiftUI views. Chromium guests are
never reparented into it. This first integration is same-window only; an
undersized edge target is rejected rather than changing native layout ratios.
See [BROWSER-INTEGRATION.md](BROWSER-INTEGRATION.md) for the build/test workflow.

## Basic use

```swift
import RadiusPaneKit

// AppKit host is macOS 14+. Keep all view work on MainActor.
let view = PaneHostView(frame: CGRect(x: 0, y: 0, width: 1000, height: 700))
view.contentProvider = { paneID in makeContentView(paneID) }
view.titleProvider = { paneID in titleForPane(paneID) }

let snapshot = try PaneSnapshot(layoutID: "workspace", revision: 1,
  root: .split(id: "row", axis: .horizontal,
    children: [.pane("editor"), .pane("terminal"), .pane("preview")],
    weights: [2, 1, 1]), focusedPaneID: "editor")
try view.apply(snapshot, animated: false)

view.onMoveRequested = { intent in
  // Send to the owning model. On acceptance, apply its NEW revision.
  // On rejection, view.rejectMove(sessionID: intent.sessionID).
}
```

The provider is invoked once per pane identity while that pane exists. It should
return a distinct view for each identity. The host owns its surrounding header
and clip; focus changes remain callback-driven. Header title clicks request focus;
the grip starts a drag. Expose parent window dragging separately.

For asynchronous browser ownership, capture the source layout/revision with the
intent, validate source/target identity again at commit, and publish one coherent
accepted revision. Incoming accepted state cancels any stale local interaction.

## Motion

`PaneMotion` is independent of AppKit. Feed a monotonic time value to `retarget`
and `sample`. Repeated identical targets do not restart animations. Retargeting
starts from the sampled visible frame, not an obsolete endpoint. Removed views
remain present through their exit and are cleaned up at settlement.

The default curve is a monotonic cubic ease-out over the shared 80 ms token.
Reduced Motion settles immediately. This version guarantees position continuity,
not spring-velocity continuity or Rex's undocumented exact curve. During pane
dragging the AppKit host pins content sizes across the entire hover session;
divider dragging intentionally resizes live content.

## Run and verify

From the Inspector root:

```sh
swift test --package-path radius/native/pane-kit
swift run --package-path radius/native/pane-kit RadiusPaneLab
swift test --package-path radius/native/macos-native-browser-shell/src/swift \
  --filter 'RadiusNativePaneKitAdapterTests|RadiusNativeSplitResizeTests|RadiusTabMotionTests'
```

The regular lab opens a window. Drag the grip, use center/edge targets, resize
dividers, type into panes, and press Escape to cancel a drag.

The automated lab requires a leased virtual display and exits on completion.
Use the `macos-virtual-display-lab` skill's ColorSync dry run first, then:

```sh
swift build --package-path radius/native/pane-kit -c release
.agents/skills/macos-virtual-display-lab/scripts/virtual-display-run \
  --name 'Radius PaneKit Lab' --refresh 100 --min-refresh 100 \
  --metadata /tmp/radius-pane-kit-display.json -- \
  env PANE_LAB_SCREENSHOT=/tmp/radius-pane-kit-smoke.png \
  radius/native/pane-kit/.build/release/RadiusPaneLab --smoke
```

The smoke runner verifies containment before showing, does not activate the app
or move the physical pointer, and sends native mouse events to the real grip for
the initial swap. Subsequent checks exercise the same host's edge-move, cancel,
retarget, and accessible-resize entrypoints. It asserts preserved content objects,
no hover commit, stable hover content sizes, and commit counts. The optional PNG
is a native view render, not a ScreenCaptureKit frame-rate measurement.

Tests include nested six-pane stress, minimum-size/geometry validation, versioned
persistence, stale and invalid moves, hysteresis, mid-motion retargeting, repeated
targets, reduced-motion cleanup, asynchronous rejection, content identity, host
deallocation, coordinate conversion, and the existing Radius resize/motion contracts.

## Deliberately not included yet

- Cross-window / cross-profile transfer and tear-out; no guessed ownership rules.
- Zoom/unzoom, shared-corner diagonal resizing, spring-loaded sidebar tab targets,
  multi-pane selection, or automatic layout balancing.
- A guarantee of a measured 100/120 FPS. A high-refresh display lease and passing
  state tests are not compositor frame pacing evidence.

Keep those extensions behind the same accepted-state/preview/presentation boundary.
