// Renderer ↔ main IPC contract for the native tab-search popover.
//
// The renderer fires this when the user clicks the down-arrow chevron
// pinned to the right of the tabs bar. The main process pops a real
// macOS NSPopover anchored to the chevron's rect; the normal tab
// search popover shows a search field, open tabs, recently closed
// entries, and browser footer actions. Selection flows back as a
// single response payload which the renderer translates into the
// matching tab action.

export const TAB_SEARCH_SHOW_POPOVER_CHANNEL = 'browser-shell:tab-search:show-popover'
export const TAB_SEARCH_HIDE_POPOVER_CHANNEL = 'browser-shell:tab-search:hide-popover'
export const TAB_SEARCH_HOVER_PREVIEW_EVENT = 'browser-shell:tab-search:hover-preview'

export interface TabSearchHoverPreviewEvent {
  /** Prompt id of the open popover (paired with the show request). */
  promptId: string
  /**
   * tabId of the tab the menu is currently highlighting (mouse hover
   * or arrow-key navigation), or null when the highlight moves to a
   * non-tab row (search header, section label, empty state) or off
   * the menu entirely. The renderer mirrors this onto the React tab
   * strip's hover styling.
   */
  tabId: number | null
}

export interface TabSearchPopoverEntry {
  /** Tab id from the embedder runtime. */
  tabId: number
  /** Display title — falls back to the URL host when empty. */
  title: string
  /** Full URL — shown as the secondary line. */
  url: string
  /** Optional data: URI for the favicon. Only data: URIs render natively. */
  faviconDataUri?: string | null
  /** True iff this entry is the currently active tab in the source window. */
  active?: boolean
}

export type TabSearchRecentlyClosedEntryType = 'tab' | 'tabGroup' | 'window'

export interface TabSearchRecentlyClosedEntry {
  /** Recently-closed entry id from the profile store. */
  id: string
  /** Entry shape, used by the renderer to restore the selected item. */
  type: TabSearchRecentlyClosedEntryType
  /** Primary row label. */
  title: string
  /** Optional URL for matching icon/title fallback. */
  url?: string
  /** Optional data: URI for the favicon. Only data: URIs render natively. */
  faviconDataUri?: string | null
  /** Number of tabs represented by a window or group entry. */
  tabCount?: number
}

/**
 * Where the popover sits relative to the chevron anchor.
 *  - `below` (default): popover hangs down from the anchor with its
 *    RIGHT edge aligned to the anchor's right edge (extends leftward).
 *    Used by the top-of-window tab bar where the chevron lives at the
 *    right edge of the window chrome.
 *  - `left`: popover hangs down from the anchor with its LEFT edge
 *    aligned to the anchor's left edge (extends rightward). Used by
 *    the sidebar layout where the chevron lives in the top-left of
 *    the window.
 *  - `above`: popover opens UPWARD with its LEFT edge aligned to the
 *    anchor's left edge. Used by the bottom-of-sidebar tab-search button.
 */
export type TabSearchPopoverPlacement = 'below' | 'left' | 'above'

export interface TabSearchPopoverShowRequest {
  /** Caller-supplied id paired with hide() for programmatic dismissal. */
  promptId: string
  /**
   * Anchor rect in the embedder window's content-view-local coordinate
   * space (DOM coords, origin top-left). The renderer computes this from
   * the chevron button's `getBoundingClientRect()` — no screen-space
   * conversion needed. The native side handles the y-flip when the
   * source NSView isn't flipped.
   */
  anchorRect: { x: number; y: number; width: number; height: number }
  /** The window's open tabs, in tab-strip order. */
  tabs: TabSearchPopoverEntry[]
  /** Recently closed entries, newest first. */
  recentlyClosedEntries?: TabSearchRecentlyClosedEntry[]
  /** Optional placement hint. Defaults to `below` when omitted. */
  placement?: TabSearchPopoverPlacement
  /**
   * Integrated native-shell callers anchor to the AppKit tab-search control.
   * Omitted for legacy DOM and sidebar-overlay callers.
   */
  presentationTarget?: 'native-shell-tab-search-control'
}

export type TabSearchPopoverAction =
  | 'select'
  | 'new-tab'
  | 'restore-recently-closed'
  | 'open-history'
  | 'open-bookmarks'
  | 'cancel'
  | 'dismiss'

export interface TabSearchPopoverShowResponse {
  /**
   * - 'select'   user picked a tab (Enter or click): `tabId` is set.
   * - 'new-tab'  user picked the New Tab row.
   * - 'restore-recently-closed' user picked a recently closed row.
   * - 'open-history' / 'open-bookmarks' user picked the footer row.
   * - 'cancel'   user pressed Esc: no tab change.
   * - 'dismiss'  popover closed by outside click / focus loss.
   */
  action: TabSearchPopoverAction
  /** Selected tab id, or null when action !== 'select'. */
  tabId: number | null
  /** Recently closed entry id when action === 'restore-recently-closed'. */
  recentlyClosedEntryId?: string | null
  /** Recently closed entry type when action === 'restore-recently-closed'. */
  recentlyClosedEntryType?: TabSearchRecentlyClosedEntryType | null
}

export interface TabSearchPopoverHideRequest {
  promptId: string
}
