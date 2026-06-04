import type { SidebarOverlayTabEntry } from '../../../../shared/sidebar-overlay/contracts.ts'

import { getCachedFaviconDataUri } from '@renderer/shared/lib/favicon-cache'
import { getBrowserTabChromeTitle } from '../../tabs/lib/browser-tab-title.ts'
import type { BrowserTabDisplayTitleSource } from '../../tabs/lib/browser-tab-display-metadata.ts'
import type { TabSlotView } from '../../tabs/lib/tab-slots.ts'

/**
 * The slice of `BrowserTab` that the overlay payload depends on.
 * Kept narrow so this helper can be unit-tested without standing up
 * the full tab manager.
 */
export interface OverlaySourceTab {
  displayTitle?: string | null
  displayTitleSource?: BrowserTabDisplayTitleSource | null
  tabId: number
  title: string
  url: string
  favicons: string[]
}

/**
 * Build the `SidebarOverlayTabEntry[]` payload that gets handed to the
 * native overlay's `showSidebarOverlay` IPC.
 *
 * Two shapes are produced:
 *   - When `tabSlots` is non-empty (split layout in use), each slot
 *     becomes one entry whose `leaves` mirror the slot's leaves. The
 *     entry's surface fields (title/url/favicon) come from the first
 *     leaf so the native row has something to render before the user
 *     hovers a leaf.
 *   - When `tabSlots` is empty (no split layout), each tab becomes its
 *     own entry — flat list, no `leaves`.
 *
 * Pure function: only depends on the favicon cache for synchronous
 * data-URI lookup. Callers are expected to have pre-warmed the cache
 * via `ensureFaviconDataUri` before invoking.
 */
export function buildSidebarOverlayTabs(
  tabSlots: readonly TabSlotView[],
  tabs: readonly OverlaySourceTab[],
  activeTabId: number | null,
  activeCellId: string | null,
): SidebarOverlayTabEntry[] {
  if (tabSlots.length === 0) {
    return tabs.map((tab) => ({
      tabId: tab.tabId,
      title: getBrowserTabChromeTitle(tab),
      url: tab.url || '',
      faviconDataUri: getCachedFaviconDataUri(tab.favicons[0]) ?? null,
      active: tab.tabId === activeTabId,
    }))
  }

  const tabById = new Map(tabs.map((tab) => [tab.tabId, tab]))
  const entries: SidebarOverlayTabEntry[] = []

  for (const slot of tabSlots) {
    const leaves: NonNullable<SidebarOverlayTabEntry['leaves']> = []
    for (const leaf of slot.leaves) {
      const tab = tabById.get(leaf.tabId)
      if (!tab) continue
      leaves.push({
        cellId: leaf.id,
        tabId: tab.tabId,
        title: getBrowserTabChromeTitle(tab),
        url: tab.url || '',
        faviconDataUri: getCachedFaviconDataUri(tab.favicons[0]) ?? null,
        active: leaf.id === activeCellId || tab.tabId === activeTabId,
      })
    }
    const firstLeaf = leaves[0]
    if (!firstLeaf) continue

    entries.push({
      tabId: firstLeaf.tabId,
      title: firstLeaf.title,
      url: firstLeaf.url,
      faviconDataUri: firstLeaf.faviconDataUri,
      active: leaves.some((leaf) => leaf.active),
      split: leaves.length > 1,
      leaves,
    })
  }

  return entries
}
