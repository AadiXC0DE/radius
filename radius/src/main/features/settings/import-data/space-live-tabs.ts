import type { BrowserShellPersistedTabEntry } from '@shared/tabs/tab-session'

export type LiveSpaceTabCreator = (tab: { url: string; title?: string; pinned?: boolean }) => boolean

/** Adds tabs to a Space through the window that currently owns it. Writing to
 * the Space's saved tabs instead would be undone by that window's next save.
 * The tabs open right now decide what is new, because the saved copy may be
 * behind. New tabs go at the end, in the background, and load when first
 * shown; nothing already open is moved, reloaded or closed. They arrive
 * ungrouped: a folder they had in the source is not recreated here. */
export function addMissingTabsToLiveWindow(
  openUrls: Iterable<string | undefined>,
  incoming: readonly BrowserShellPersistedTabEntry[],
  createTab: LiveSpaceTabCreator,
): number {
  const open = new Set([...openUrls].filter((url): url is string => Boolean(url)))
  let added = 0
  for (const tab of incoming) {
    if (!tab.url || open.has(tab.url)) continue
    open.add(tab.url)
    if (createTab({ url: tab.url, ...(tab.title ? { title: tab.title } : {}), ...(tab.pinned ? { pinned: true } : {}) })) added++
  }
  return added
}

/** Supplied by the window layer at startup. Given the prefix every session id
 * of one Space starts with, returns how many tabs were added to a window that
 * has the Space open, or null when no window can take them, in which case the
 * Space is left exactly as it is. */
export type LiveSpaceTabAdder = (sessionIdPrefix: string, tabs: readonly BrowserShellPersistedTabEntry[]) => number | null
let adder: LiveSpaceTabAdder | undefined
export function setLiveSpaceTabAdder(next: LiveSpaceTabAdder | undefined): void { adder = next }
export function addTabsToLiveSpace(spaceId: string, tabs: readonly BrowserShellPersistedTabEntry[]): number | null {
  try { return adder ? adder(`space:${encodeURIComponent(spaceId)}:`, tabs) : null } catch { return null }
}
