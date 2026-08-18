export type StickyPageSnapshot = {
  tabId: number
  url: string
  title: string
  favicon: string | undefined
}

export type PageSnapshotCandidate = {
  tabId: number
  url?: string | null
  title?: string | null
  favicons?: readonly string[] | null
}

export function livePageSnapshot(tab: PageSnapshotCandidate): StickyPageSnapshot {
  return {
    tabId: tab.tabId,
    url: tab.url ?? '',
    title: tab.title ?? '',
    favicon: tab.favicons?.[0],
  }
}

export function stickySnapshotForTab(
  sticky: StickyPageSnapshot | null,
  tabId: number | null | undefined,
): StickyPageSnapshot | null {
  if (!sticky) return null
  if (tabId == null || sticky.tabId !== tabId) return null
  return sticky
}

export function nextStickyPageSnapshot(
  prev: StickyPageSnapshot | null,
  tab: PageSnapshotCandidate,
): StickyPageSnapshot | null {
  const title = tab.title?.trim() || ''
  const favicon = tab.favicons?.[0]

  // First snapshot: wait until both visible card fields are ready.
  if (!prev) {
    if (!title || !favicon) return prev
    return { tabId: tab.tabId, url: tab.url ?? '', title, favicon }
  }

  // Same URL refinement: keep the known-good favicon through transient empty
  // favicon updates, and merge title/favicons as they arrive.
  if (prev.tabId === tab.tabId && prev.url === tab.url) {
    const nextTitle = title || prev.title
    const nextFavicon = favicon ?? prev.favicon
    if (nextTitle === prev.title && nextFavicon === prev.favicon) return prev
    return { ...prev, title: nextTitle, favicon: nextFavicon }
  }

  // Cross-URL commit: wait for a new title and favicon so navigation does not
  // flash stale title/fallback-icon combinations on the card.
  if (!title || !favicon) return prev
  if (title === prev.title) return prev
  return { tabId: tab.tabId, url: tab.url ?? '', title, favicon }
}
