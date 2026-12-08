# NUX native input regression

The onboarding root is a sibling of Electron's `contentView`, in the same
NSWindow. It must not be a child of Chromium's `BridgedContentView`: that view
checks renderer draggable regions **before** visiting native child controls.
A layer z-position cannot fix this input boundary. Keep the AppKit titlebar
above onboarding; put onboarding dialogs inside `currentSceneContainer`.

`nux-input-electron.cjs` loads the production Settings addon in a real Electron
window whose underlying renderer is entirely draggable. It uses process-local
AppKit pointer events, not `performClick`, DOM clicks, or global mouse input.
The original host fails immediately: the Google hit resolves to
`NativeWidgetMacNSWindowTitledFrame`. The corrected host resolves to
`RadiusSettingsAuthProviderButton` and dispatches the real `auth-oauth` callback.
OAuth callbacks are collected, without opening accounts or contacting providers.

Coverage includes both auth modes, provider edges/text-adjacent clicks, active
field editors, field padding, password reveal, disabled and cancelled presses,
a real modal scrim and Cancel button, resizing, traffic lights, hidden overlays,
completion, cancellation, and reuse of the original browser window.

Build the native addon first, then run from the repository root, with an exact
Electron executable and a fresh output directory:

```sh
node radius/scripts/rebuild-native-addons.cjs
RADIUS_NUX_INPUT_DIR=/tmp/radius-nux-input-unique \
RADIUS_NUX_ELECTRON=/absolute/path/to/Electron.app/Contents/MacOS/Electron \
BROWSER_SHELL_SUPPRESS_WINDOW_ACTIVATION=1 \
.agents/skills/macos-virtual-display-lab/scripts/virtual-display-run \
  --name 'Radius NUX Input' --refresh 100 --min-refresh 100 -- \
  bash radius/scripts/test-native-nux-electron.sh
```

The output contains `report.json` and an isolated `auth.png`. Follow the virtual
display skill's ColorSync hygiene checks before creating the display. The probe
refuses to operate outside the leased display. Standalone AppKit component tests
are complementary; they cannot prove routing through Chromium's native frame.

Pass `chrome` to the shell script to run the NUX-to-browser traffic-light
regression instead. It loads both production native addons, mounts browser
chrome behind onboarding, completes the NUX, and measures the real window
buttons relative to the sidebar. It checks titlebar redraw, resize, imported
Space ownership, replay cancellation and final detach, while asserting that
the window/content frame is never resized into a titlebar. Results are written
to `chrome-report.json` and `after-nux.png`.

The old positioner fails this test at x=9 / centerY=16 because Electron can put
buttons directly in the window frame. Correct placement is x=16 / centerY=26;
the lack of separate titlebar containers must not bypass button positioning.

`bash radius/scripts/test-native-window-chrome.sh` runs the existing
`RadiusNativeWindowChromeTests` independently against the two production
window-chrome sources. All windows remain unshown. This focused runner avoids
requiring unrelated browser-shell test targets to compile.
