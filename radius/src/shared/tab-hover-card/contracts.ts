// Renderer ↔ main IPC contract for the native tab hover card.
//
// The renderer fires this when the user hovers a tab in the tab strip
// long enough to surface the rich preview card. The main process
// pops a real macOS NSPopover anchored to the tab's rect; the popover
// is the only way to render UI that floats above the embedded
// Chromium contentview, since the contentview is its own native
// NSView and paints on top of the React renderer.

export const TAB_HOVER_CARD_SHOW_CHANNEL = 'browser-shell:tab-hover-card:show'
export const TAB_HOVER_CARD_HIDE_CHANNEL = 'browser-shell:tab-hover-card:hide'
export const TAB_HOVER_CARD_UPDATE_CHANNEL = 'browser-shell:tab-hover-card:update'
export const TAB_HOVER_CARD_BUTTON_EVENT = 'browser-shell:tab-hover-card:button'
export const TAB_HOVER_CARD_HOVER_EVENT = 'browser-shell:tab-hover-card:hover'

export type TabHoverCardButtonAction =
  | 'click'
  | 'hover-enter'
  | 'hover-leave'

export type TabHoverCardButtonId =
  | 'pin'
  | 'bookmark'
  | 'split'
  | 'comment'

/**
 * Where the hover card sits relative to the tab anchor.
 *  - `below` (default): card hangs below the anchor with horizontal
 *    centerlines aligned. Used by the top-of-window tab strip where
 *    each tab has plenty of vertical space underneath it.
 *  - `right`: card sits to the right of the anchor, top-aligned with
 *    it. Used by the sidebar tabs layout — anchoring `below` would
 *    cover the next tab in the strip; anchoring `right` puts the card
 *    over the contentview area instead.
 */
export type TabHoverCardPlacement = 'below' | 'right'

export interface TabHoverCardPreviewItem {
  title: string
  url: string
  host?: string
  symbolName?: string
  /** Optional Radius glyph rendered immediately before the host/subtitle text. */
  hostIconName?: 'git-branch'
  diffStats?: {
    additions: number
    deletions: number
  }
}

export interface TabHoverCardShowRequest {
  /** Caller-supplied id paired with hide() / update() for the same card. */
  promptId: string
  /**
   * Anchor rect in the embedder window's content-view-local coordinate
   * space (DOM coords, origin top-left). The renderer passes the tab
   * element's `getBoundingClientRect()` directly — the native side
   * handles the y-flip when the source NSView is non-flipped.
   *
   * When `coordinateSpace` is `screen`, this rect is in Electron screen
   * coordinates (origin top-left). Sidebar tabs use this because their
   * visual geometry can diverge from the source view's local conversion.
   */
  anchorRect: { x: number; y: number; width: number; height: number }
  /** Coordinate space for `anchorRect`. Defaults to `view`. */
  coordinateSpace?: 'view' | 'screen'
  /** Display title (page <title>); falls back to "New Tab" when empty. */
  title: string
  /** Full URL — kept for future use; currently only host is rendered. */
  url: string
  /** Display host (e.g. `google.com`). Pre-computed by the renderer. */
  host: string
  /** Optional data: URI for the favicon. Only data: URIs render natively. */
  faviconDataUri?: string | null
  /** Optional stacked preview rows. Split-tab rows pass one item per leaf. */
  items?: TabHoverCardPreviewItem[]
  /** Whether the pin action should render as already pinned. */
  pinned?: boolean
  /** Whether to render the "Chat with this tab" action. Defaults to true. */
  showChatAction?: boolean
  /** Whether to render the bookmark action. Defaults to true. */
  showBookmarkAction?: boolean
  /** Whether the bookmark action should render as already bookmarked. */
  bookmarkFilled?: boolean
  /** Optional placement hint. Defaults to `below` when omitted. */
  placement?: TabHoverCardPlacement
  /** Routes native-sidebar cards through the owning Swift shell when available. */
  presentationTarget?: 'native-shell-sidebar'
}

export interface TabHoverCardHideRequest {
  promptId: string
}

export interface TabHoverCardUpdateRequest {
  promptId: string
  title: string
  url: string
  host: string
  faviconDataUri?: string | null
  items?: TabHoverCardPreviewItem[]
  pinned?: boolean
  bookmarkFilled?: boolean
}

export interface TabHoverCardButtonEvent {
  promptId: string
  /** Defaults to `click` for older native modules that only report button ids. */
  action?: TabHoverCardButtonAction
  buttonId: TabHoverCardButtonId | string
  /** Button rect in Electron screen coordinates, used to anchor follow-up native menus. */
  buttonAnchorRect?: { x: number; y: number; width: number; height: number }
}

export interface TabHoverCardHoverEvent {
  promptId: string
  /** True when the cursor enters the card body, false when it exits. */
  hovered: boolean
}
