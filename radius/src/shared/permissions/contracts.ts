// Renderer ↔ main IPC contract for the native permission popover.
//
// The renderer listens on `cv.permissions.addEventListener('<kind>', ...)`,
// computes the indicator-icon's screen rect, then asks the main process
// to surface a real macOS NSPopover anchored to that rect. The main
// process replies with the user's decision; the renderer translates that
// into a `respond('grant' | 'deny' | 'ask-again-later')` on the original
// `cv.permissions` event.
//
// Catalog reference: CONTENTVIEW-EMBEDDER-PROMPTS.md §2.

import type { BrowserShellBrowserSurface } from '@shared/browser-surfaces/contracts'

export const PERMISSIONS_SHOW_PROMPT_CHANNEL = 'browser-shell:permissions:show'
export const PERMISSIONS_HIDE_PROMPT_CHANNEL = 'browser-shell:permissions:hide'

export const PERMISSION_POPOVER_KINDS = [
  'geolocation',
  'notifications',
  'camera',
  'microphone',
  'display-capture',
  'clipboard-read',
  'local-fonts',
  'window-management',
  'persistent-storage',
  'storage-access',
  'automatic-fullscreen',
  'keyboard-lock',
  'protocol-handler',
  'midi-sysex',
  'idle-detection',
  'wake-lock-screen',
  'sensors',
  'background-sync',
  'background-fetch',
] as const

export type PermissionPopoverKind = (typeof PERMISSION_POPOVER_KINDS)[number]

export type PermissionPopoverDecision = 'allow' | 'not-now' | 'dismiss'

export interface PermissionPromptBrowserSurface extends BrowserShellBrowserSurface {
  type: 'permission-prompt'
  permissionKind?: PermissionPopoverKind
  anchorHint?: 'permission-chip'
  focusMode?: 'popover'
}

export interface PermissionPopoverRequest {
  /** Exact native-shell source identity; omitted by legacy DOM callers. */
  sourceTabId?: number
  sourceCellId?: string | null
  /** Chromium prompt identity, distinct from the main-process presentation ID. */
  sourcePromptId?: string
  /**
   * Display hostname to render in the popover label
   * (e.g. 'browserleaks.com'). Computed from the renderer-side
   * `event.requestingOrigin` URL.
   */
  host: string
  /** Catalog kind (without the `permission-` prefix). */
  kind: PermissionPopoverKind
  /**
   * Anchor rect in the embedder window's content-view-local coordinate
   * space, with origin top-left (DOM coords). The renderer computes this
   * from the indicator icon's `getBoundingClientRect()` — no screen-space
   * conversion needed. The native side handles the y-flip when the
   * source NSView isn't flipped.
   */
  anchorRect: { x: number; y: number; width: number; height: number }
  /**
   * BrowserSurface descriptor emitted by contentview. Radius supplies the
   * concrete anchor rect from its address-bar indicator while preserving the
   * fork-owned owner tab/window identity and lifecycle hints.
   */
  browserSurface?: PermissionPromptBrowserSurface
}
