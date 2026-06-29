import type {
  TabSearchPopoverEntry,
  TabSearchPopoverShowResponse,
  TabSearchRecentlyClosedEntry,
} from '@shared/tab-search/contracts'
import {
  orderedBrowserShellRecentlyClosedEntries,
  type BrowserShellRecentlyClosedEntry,
  type BrowserShellRecentlyClosedEntryType,
  type BrowserShellRecentlyClosedTabsSnapshot,
} from '@shared/tabs/recently-closed'
import {
  CHROME_BOOKMARKS_URL,
  CHROME_HISTORY_URL,
} from '@shared/internal-pages/urls'
import {
  ensureFaviconDataUri,
  getCachedFaviconDataUri,
} from '@renderer/shared/lib/favicon-cache'
import type { BrowserTab } from '@renderer/features/tabs/hooks/use-contentview-runtime'
import { getBrowserTabChromeTitle } from '@renderer/features/tabs/lib/browser-tab-title'

type TabSearchTabLike = Pick<BrowserTab, 'favicons' | 'tabId' | 'title' | 'url'> &
  Partial<Pick<BrowserTab, 'displayTitle' | 'displayTitleSource'>>

const TAB_SEARCH_RECENTLY_CLOSED_LIMIT = 14

function fallbackTitleFromUrl(url: string | undefined): string {
  const value = url?.trim()
  if (!value) return ''
  try {
    const parsed = new URL(value)
    return parsed.host || parsed.hostname || value
  } catch {
    return value
  }
}

function firstWindowTab(
  entry: Extract<BrowserShellRecentlyClosedEntry, { type: 'window' }>,
) {
  const tabs = entry.entry.window.tabs
  return tabs.find((tab) => tab.id === entry.entry.window.activeTabId) ?? tabs[0] ?? null
}

function tabSearchRecentlyClosedTitle(entry: BrowserShellRecentlyClosedEntry): string {
  if (entry.type === 'tab') {
    return entry.entry.title?.trim() ||
      fallbackTitleFromUrl(entry.entry.url) ||
      'Untitled'
  }
  if (entry.type === 'tabGroup') {
    return entry.entry.title?.trim() || 'Tab Group'
  }
  return 'Window'
}

function tabSearchRecentlyClosedUrl(entry: BrowserShellRecentlyClosedEntry): string {
  if (entry.type === 'tab') return entry.entry.url
  if (entry.type === 'tabGroup') return entry.entry.tabs[0]?.url ?? ''
  return firstWindowTab(entry)?.url ?? ''
}

function tabSearchRecentlyClosedTabCount(entry: BrowserShellRecentlyClosedEntry): number {
  if (entry.type === 'tab') return 1
  if (entry.type === 'tabGroup') return entry.entry.tabs.length
  return entry.entry.window.tabs.length
}

function toTabSearchRecentlyClosedEntry(
  entry: BrowserShellRecentlyClosedEntry,
): TabSearchRecentlyClosedEntry {
  return {
    id: entry.id,
    type: entry.type,
    title: tabSearchRecentlyClosedTitle(entry),
    url: tabSearchRecentlyClosedUrl(entry),
    tabCount: tabSearchRecentlyClosedTabCount(entry),
  }
}

export async function prefetchTabSearchFavicons(tabs: readonly TabSearchTabLike[]): Promise<void> {
  await Promise.all(tabs.map((tab) => ensureFaviconDataUri(tab.favicons[0])))
}

export function buildTabSearchPopoverEntries(
  tabs: readonly TabSearchTabLike[],
  activeTabId: number | null,
): TabSearchPopoverEntry[] {
  return tabs.map((tab) => ({
    tabId: tab.tabId,
    title: getBrowserTabChromeTitle(tab),
    url: tab.url || '',
    faviconDataUri: getCachedFaviconDataUri(tab.favicons[0]) ?? null,
    active: tab.tabId === activeTabId,
  }))
}

export async function loadTabSearchRecentlyClosedEntries(): Promise<TabSearchRecentlyClosedEntry[]> {
  try {
    const snapshot: BrowserShellRecentlyClosedTabsSnapshot =
      await window.browserShell.listRecentlyClosedTabs({
        maxEntries: TAB_SEARCH_RECENTLY_CLOSED_LIMIT,
      })
    return orderedBrowserShellRecentlyClosedEntries(snapshot)
      .slice(0, TAB_SEARCH_RECENTLY_CLOSED_LIMIT)
      .map(toTabSearchRecentlyClosedEntry)
  } catch (error) {
    console.warn('[browser-shell] failed to load tab-search recently closed entries', error)
    return []
  }
}

export async function applyTabSearchPopoverResponse(
  response: TabSearchPopoverShowResponse,
  handlers: {
    addTab: (url?: string) => Promise<unknown> | unknown
    restoreRecentlyClosedEntry?: (
      target: { id: string; type?: BrowserShellRecentlyClosedEntryType },
    ) => Promise<unknown> | unknown
    selectTab: (tabId: number) => Promise<unknown> | unknown
  },
): Promise<void> {
  if (response.action === 'select' && typeof response.tabId === 'number') {
    await handlers.selectTab(response.tabId)
    return
  }

  if (response.action === 'new-tab') {
    await handlers.addTab()
    return
  }

  if (response.action === 'restore-recently-closed') {
    const id = response.recentlyClosedEntryId
    const type = response.recentlyClosedEntryType
    if (id && type && handlers.restoreRecentlyClosedEntry) {
      await handlers.restoreRecentlyClosedEntry({ id, type })
    }
    return
  }

  if (response.action === 'open-history') {
    await handlers.addTab(CHROME_HISTORY_URL)
    return
  }

  if (response.action === 'open-bookmarks') {
    await handlers.addTab(CHROME_BOOKMARKS_URL)
  }
}
