import { GETTING_STARTED_TAB_GROUP_NAME, GETTING_STARTED_TAB_URLS } from '@shared/tabs/getting-started-tabs'

interface NativeStarterWindow {
  isDestroyed(): boolean
  getBrowserTabs(): Array<{ id: number }>
  getBrowserTabGroups(): Array<{ id: number; tabIds: number[]; title: string; collapsed: boolean }>
  groupBrowserTabs(ids: number[]): unknown
  updateBrowserTabGroup(id: number, options: { title: string; collapsed: boolean }): unknown
  setBrowserTabHighlighted(id: number, highlighted: boolean): unknown
}

// Tracks only tabs created by this seed operation, never imported tabs with a
// matching URL/title. A failed handoff can retry without duplicating its work.
const seeds = new WeakMap<NativeStarterWindow, number[]>()

export function ensureGettingStartedTabGroup(
  window: NativeStarterWindow,
  createTab: (url: string) => { id?: number } | null,
): boolean {
  if (window.isDestroyed()) return false
  let ids = seeds.get(window)
  if (!ids) { ids = []; seeds.set(window, ids) }
  const live = new Set(window.getBrowserTabs().map(tab => tab.id))
  for (let index = 0; index < GETTING_STARTED_TAB_URLS.length; index++) {
    if (ids[index] && live.has(ids[index])) continue
    const tab = createTab(GETTING_STARTED_TAB_URLS[index])
    if (!tab || typeof tab.id !== 'number' || !Number.isInteger(tab.id) || tab.id <= 0) {
      throw new Error('Could not create a Getting Started tab.')
    }
    ids[index] = tab.id
  }
  const ownedIds = ids
  const findGroup = () => window.getBrowserTabGroups().find(group =>
    group.tabIds.length === ownedIds.length && ownedIds.every(id => group.tabIds.includes(id)))
  let group = findGroup()
  if (!group) {
    window.groupBrowserTabs(ids)
    // The mutation receipt can be null for separate host/content partitions
    // even after Chromium committed. Read the authoritative window snapshot;
    // never simulate membership or infer success from a title/URL match.
    group = findGroup()
  }
  if (!group) throw new Error('Could not group the Getting Started tabs.')
  window.updateBrowserTabGroup(group.id, { title: GETTING_STARTED_TAB_GROUP_NAME, collapsed: false })
  group = findGroup()
  if (!group || group.title !== GETTING_STARTED_TAB_GROUP_NAME || group.collapsed) {
    throw new Error('Could not name the Getting Started tab group.')
  }
  return Boolean(window.setBrowserTabHighlighted(ids[0], true))
}
