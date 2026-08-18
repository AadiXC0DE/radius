// Renderer ↔ main IPC contract for the native chrome tooltip.
//
// Every hoverable button in the browser-shell chrome routes its
// tooltip through the native macOS NSPanel bridge (see
// `native/macos-tooltip/src/tooltip_bridge.mm`). An HTML tooltip
// can't render above the embedded Chromium contentview (which is
// its own native NSView and paints on top of the renderer) — the
// native pill can, and matches the style of the "Pin tab" sub-
// tooltip that already floats over the hover card.

export const NATIVE_TOOLTIP_SHOW_CHANNEL = 'browser-shell:tooltip:show'
export const NATIVE_TOOLTIP_HIDE_CHANNEL = 'browser-shell:tooltip:hide'

/**
 * `below` (default) drops the tooltip under the anchor with
 * centerlines aligned — used for the tab bar, address bar, and
 * every other chrome button that has room underneath it. `above`
 * is reserved for future space-constrained callers.
 */
export type NativeTooltipPlacement = 'below' | 'above'

export interface NativeTooltipShowRequest {
  /** Caller-supplied id paired with hide() for the same tooltip. */
  promptId: string
  /**
   * Anchor rect in the renderer window's content-local DOM coord
   * space (origin top-left). The native side handles the y-flip
   * when the source NSView is non-flipped.
   */
  anchorRect: { x: number; y: number; width: number; height: number }
  /** Primary text — always rendered in white. */
  title: string
  /**
   * Optional keyboard shortcut (e.g. `"⌘T"`, `"⇧⌘A"`). Rendered
   * dimmed on the same line, separated from the title by a small
   * gap. Omit for plain-text tooltips.
   */
  shortcut?: string | null
  /** Defaults to `'below'` when omitted. */
  placement?: NativeTooltipPlacement
  /**
   * Delay in milliseconds before the tooltip actually appears.
   * Defaults to 500ms so slow hovers trigger a tooltip but quick
   * sweeps across neighbouring buttons never flash one. Setting
   * this to 0 makes the tooltip appear immediately (useful for
   * debug / screenshot workflows).
   */
  delayMs?: number
}

export interface NativeTooltipHideRequest {
  promptId: string
}
