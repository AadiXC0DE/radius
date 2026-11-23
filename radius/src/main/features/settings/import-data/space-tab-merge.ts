import type { BrowserShellProfileWindowSession, BrowserShellTabSessionSnapshot } from '@shared/tabs/tab-session'

/** Saved windows of one Space. Imported Spaces only ever use `space:<id>:…`
 * session ids, so the prefix is their complete membership test. */
export function savedSpaceWindows(
  windows: readonly BrowserShellProfileWindowSession[],
  spaceId: string,
): BrowserShellProfileWindowSession[] {
  const prefix = `space:${encodeURIComponent(spaceId)}:`
  return windows.filter(window => window.id.startsWith(prefix))
}

/** Bringing a Space in again adds the tabs it does not have yet. Nothing that
 * is already there is moved, reloaded, renamed or closed, and a tab whose URL
 * the Space already holds in any of its windows is not added a second time.
 * New tabs go at the end; one that belonged to a source folder joins the
 * folder of that name if the Space still has it. */
export function appendMissingImportedTabs(
  window: BrowserShellProfileWindowSession,
  incoming: BrowserShellTabSessionSnapshot,
  knownUrls: ReadonlySet<string>,
  now: number,
): { window: BrowserShellProfileWindowSession; added: number } {
  const seen = new Set(knownUrls)
  const fresh = incoming.tabs.filter(tab => {
    if (seen.has(tab.url)) return false
    seen.add(tab.url)
    return true
  })
  if (!fresh.length) return { window, added: 0 }
  const takenIds = new Set(window.tabs.map(tab => tab.id))
  const groups = window.groups.map(group => ({ ...group, tabIds: [...group.tabIds] }))
  const stamp = now.toString(36)
  const tabs = [...window.tabs]
  for (const [index, tab] of fresh.entries()) {
    let id = `imported-tab-${stamp}-${index}`
    for (let attempt = 1; takenIds.has(id); attempt++) id = `imported-tab-${stamp}-${index}-${attempt}`
    takenIds.add(id)
    const source = tab.groupId ? incoming.groups.find(group => group.id === tab.groupId) : undefined
    let group = source && (groups.find(existing => existing.id === source.id) ?? groups.find(existing => existing.name === source.name))
    if (source && !group) {
      group = { ...source, tabIds: [] }
      delete group.preserveWhenEmpty
      groups.push(group)
    }
    group?.tabIds.push(id)
    const { groupId: _groupId, ...rest } = tab
    tabs.push({ ...rest, id, ...(group ? { groupId: group.id } : {}) })
  }
  return {
    window: { ...window, tabs, groups, activeTabId: window.activeTabId ?? tabs[0]?.id ?? null, updatedAt: now },
    added: fresh.length,
  }
}
