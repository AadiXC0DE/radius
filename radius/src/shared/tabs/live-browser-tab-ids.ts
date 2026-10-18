import type { BrowserShellProfileTabSessionSnapshot } from './tab-session'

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

export function requirePersistedBrowserTabIds(
  snapshot: BrowserShellProfileTabSessionSnapshot | null,
): number[] {
  // The fork returns null for both missing files and read/parse failures. It
  // cannot prove the profile has no saved tabs, so never authorize cleanup.
  // Even a genuinely new profile may conservatively defer orphan cleanup.
  if (!snapshot) throw new Error('Saved browser tab session is unavailable; preserving per-tab state')
  return snapshot.windows.flatMap(window => window.tabs.flatMap(tab => (
    tab.browserTabId === undefined ? [] : [tab.browserTabId]
  )))
}
