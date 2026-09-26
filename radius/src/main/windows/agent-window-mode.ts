import type { BrowserWindow } from 'electron'

import type { BrowserShellPersistedWindowBounds } from '@shared/tabs/tab-session'

// Agent-drive window mode. Automation harnesses drive Radius on a headless
// virtual display (see the drive-radius-on-virtual-display agent skill); windows
// must then open on that display and never activate the app over whatever the
// user is working in. The same env vars gate the native (AppKit) windows in
// native/macos-settings/src/common/agent_window_mode.inc.mm.

export function windowActivationSuppressed(): boolean {
  return process.env.BROWSER_SHELL_SUPPRESS_WINDOW_ACTIVATION === '1'
}

// View-free integration probes must never order a window onto the user's
// desktop. This is separate from visible virtual-display verification and
// requires both test flags; it cannot silently alter a normal launch.
export function testWindowsMustRemainHidden(): boolean {
  return process.env.BSHELL_TEST_BRIDGE === '1' &&
    process.env.BROWSER_SHELL_KEEP_WINDOWS_HIDDEN === '1'
}

let warnedInvalidBounds = false

// Parses BROWSER_SHELL_INITIAL_WINDOW_BOUNDS="x,y,w,h" (global CG
// coordinates, e.g. the virtual display bounds). Null when unset or invalid.
export function initialWindowBoundsOverride(): BrowserShellPersistedWindowBounds | null {
  const raw = process.env.BROWSER_SHELL_INITIAL_WINDOW_BOUNDS?.trim()
  if (!raw) return null
  const parts = raw.split(',').map((part) => Number.parseInt(part.trim(), 10))
  const [x, y, width, height] = parts
  if (parts.length !== 4 || parts.some((value) => !Number.isFinite(value)) || width <= 0 || height <= 0) {
    if (!warnedInvalidBounds) {
      warnedInvalidBounds = true
      console.warn('[browser-shell] ignoring invalid BROWSER_SHELL_INITIAL_WINDOW_BOUNDS', { raw })
    }
    return null
  }
  return { x, y, width, height }
}

export function showWindowRespectingActivationMode(window: BrowserWindow): void {
  if (window.isDestroyed()) return
  if (testWindowsMustRemainHidden()) return
  if (windowActivationSuppressed()) {
    window.showInactive()
  } else {
    window.show()
  }
}
