/**
 * Renderer → main query: every browser tab id that is live in any window.
 *
 * Chat host state persisted per tab (`tabExtrasById`,
 * `activeConversationIdByBrowserTabId`) is keyed by browser tab id and shared
 * by every window through localStorage. A single window cannot decide that a
 * key is stale from its own tab list, so it asks main, which sees all windows.
 */
export const LIVE_BROWSER_TAB_IDS_CHANNEL = 'browser-shell:tabs:live-browser-tab-ids'

export interface LiveBrowserTabIdsResponse {
  /** Browser tab ids (fork `getBrowserTabs()` / `getBrowserSurfaceTabs()` ids) across all windows. */
  ids: number[]
  /** Saved tabs, including inactive Spaces that have no live window yet. */
  persistedIds: number[]
  /** Live browser-shell windows consulted. */
  windowCount: number
}
