import type { BrowserShellImportedTabsSnapshot } from './types'
import {
  normalizeBrowserShellTabSessionSnapshot,
  type BrowserShellPersistedTabLayoutLeaf,
  type BrowserShellPersistedTabLayoutSlot,
  type BrowserShellPersistedTabLayoutState,
  type BrowserShellTabSessionSnapshot,
} from '../tabs/tab-session'

export const IMPORTED_STARTUP_WINDOW_ID = 'imported-startup-window'

function importedTabId(index: number): string {
  return `imported-tab-${index}`
}

function importedSplitLeaf(tabId: string): BrowserShellPersistedTabLayoutLeaf {
  return {
    kind: 'leaf',
    id: `cell-${tabId}`,
    tabId,
  }
}

function layoutSlotContainsTab(slot: BrowserShellPersistedTabLayoutSlot, tabId: string): boolean {
  const visit = (node: BrowserShellPersistedTabLayoutSlot['root']): boolean => {
    if (node.kind === 'leaf') return node.tabId === tabId
    return node.children.some(visit)
  }
  return visit(slot.root)
}

function importedTabsLayout(
  snapshot: BrowserShellImportedTabsSnapshot,
  tabIdByIndex: ReadonlyMap<number, string>,
  activeTabId: string,
): BrowserShellPersistedTabLayoutState | undefined {
  const emittedTabIds = new Set<string>()
  const slots: BrowserShellPersistedTabLayoutSlot[] = []

  for (const [index, split] of (snapshot.splits ?? []).entries()) {
    const leaves = split.tabIndexes
      .map((tabIndex) => tabIdByIndex.get(tabIndex))
      .filter((tabId): tabId is string => typeof tabId === 'string' && !emittedTabIds.has(tabId))
      .map((tabId) => {
        emittedTabIds.add(tabId)
        return importedSplitLeaf(tabId)
      })

    if (leaves.length === 0) continue
    if (leaves.length === 1) {
      slots.push({
        id: `slot-${split.id || index}`,
        root: leaves[0],
      })
      continue
    }

    slots.push({
      id: `slot-${split.id || index}`,
      root: {
        kind: 'split',
        id: `split-${split.id || index}`,
        axis: split.axis,
        children: leaves,
        ...(split.sizes?.length === leaves.length ? { sizes: [...split.sizes] } : {}),
      },
    })
  }

  for (const tabId of tabIdByIndex.values()) {
    if (emittedTabIds.has(tabId)) continue
    slots.push({
      id: `slot-${tabId}`,
      root: importedSplitLeaf(tabId),
    })
  }

  if (slots.length === 0) return undefined
  const activeSlot = slots.find((slot) => layoutSlotContainsTab(slot, activeTabId)) ?? slots[0]
  return {
    slots,
    activeSlotId: activeSlot.id,
    focusedCellId: `cell-${activeTabId}`,
  }
}

export function importedTabsSnapshotToTabSessionSnapshot(
  snapshot: BrowserShellImportedTabsSnapshot | null | undefined,
): BrowserShellTabSessionSnapshot | null {
  if (!snapshot?.tabs.length) return null

  const validImportedTabs = snapshot.tabs
    .map((tab, sourceIndex) => ({ tab, sourceIndex }))
    .filter((entry) => typeof entry.tab.url === 'string' && entry.tab.url.length > 0)
  if (validImportedTabs.length === 0) return null

  const tabIdByIndex = new Map(validImportedTabs.map(({ sourceIndex }) => [sourceIndex, importedTabId(sourceIndex)]))
  const pinnedTabIds = new Set(
    validImportedTabs
      .filter(({ tab }) => tab.pinned === true)
      .map(({ sourceIndex }) => importedTabId(sourceIndex)),
  )
  const tabGroupIdByTabId = new Map<string, string>()
  type ImportedSessionGroup = {
    id: string
    name: string
    collapsed: boolean
    createdAt: number
    tabIds: string[]
  }
  const groups = snapshot.groups
    .map((group) => {
      const tabIds = group.tabIndexes
        .map((tabIndex) => tabIdByIndex.get(tabIndex))
        .filter((tabId): tabId is string => typeof tabId === 'string' && !pinnedTabIds.has(tabId))
      if (tabIds.length === 0) return null
      for (const tabId of tabIds) {
        tabGroupIdByTabId.set(tabId, group.id)
      }
      return {
        id: group.id,
        name: group.name,
        collapsed: group.collapsed,
        createdAt: group.createdAt,
        tabIds,
      }
    })
    .filter((group): group is ImportedSessionGroup => Boolean(group))

  const tabs = validImportedTabs.map(({ tab, sourceIndex }) => {
    const id = importedTabId(sourceIndex)
    const groupId = tabGroupIdByTabId.get(id)
    return {
      id,
      url: tab.url,
      ...(tab.title ? { title: tab.title } : {}),
      ...(tab.favicons?.length ? { favicons: [...tab.favicons] } : {}),
      ...(groupId ? { groupId } : {}),
      ...(tab.pinned === true ? { pinned: true } : {}),
      ...(tab.frozen === true ? { frozen: true } : {}),
      ...(tab.discarded === true ? { discarded: true } : {}),
      ...(tab.autoDiscardable === false ? { autoDiscardable: false } : {}),
    }
  })

  const requestedActiveTabId = typeof snapshot.activeTabIndex === 'number'
    ? tabIdByIndex.get(snapshot.activeTabIndex)
    : undefined
  const activeTabId = requestedActiveTabId ?? tabs[0]?.id ?? null
  if (!activeTabId) return null

  return normalizeBrowserShellTabSessionSnapshot({
    version: 3,
    tabs,
    groups,
    activeTabId,
    layout: importedTabsLayout(snapshot, tabIdByIndex, activeTabId),
  })
}
