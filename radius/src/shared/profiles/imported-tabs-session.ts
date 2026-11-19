import type { BrowserShellImportedTabsSnapshot } from './types'
import {
  normalizeBrowserShellTabSessionSnapshot,
  browserShellTabSessionSnapshotForNativeRestore,
  type BrowserShellPersistedTabLayoutLeaf,
  type BrowserShellPersistedTabLayoutSlot,
  type BrowserShellPersistedTabLayoutState,
  type BrowserShellPersistedTabGroup,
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

  // A split occupies its first source tab's position, not the start of the sidebar.
  const sourceOrder = [...tabIdByIndex.values()]
  slots.sort((left, right) =>
    sourceOrder.findIndex(id => layoutSlotContainsTab(left, id)) -
    sourceOrder.findIndex(id => layoutSlotContainsTab(right, id)),
  )

  if (slots.length === 0) return undefined
  // Split construction must not move every split ahead of ordinary/pinned
  // tabs. Place each compound slot at its first source member's position.
  const order = new Map([...tabIdByIndex.values()].map((id, index) => [id, index]))
  const position = (node: BrowserShellPersistedTabLayoutSlot['root']): number => node.kind === 'leaf'
    ? order.get(node.tabId) ?? Number.MAX_SAFE_INTEGER
    : Math.min(...node.children.map(position))
  slots.sort((a, b) => position(a.root) - position(b.root))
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
  if (!snapshot || (!snapshot.tabs.length && !snapshot.groups.length)) return null

  const validImportedTabs = snapshot.tabs
    .map((tab, sourceIndex) => ({ tab, sourceIndex }))
    .filter((entry) => typeof entry.tab.url === 'string' && entry.tab.url.length > 0)

  const tabIdByIndex = new Map(validImportedTabs.map(({ sourceIndex }) => [sourceIndex, importedTabId(sourceIndex)]))
  const pinnedTabIds = new Set(
    validImportedTabs
      .filter(({ tab }) => tab.pinned === true)
      .map(({ sourceIndex }) => importedTabId(sourceIndex)),
  )
  const tabGroupIdByTabId = new Map<string, string>()
  let pinnedGroupOrder = 0
  const groups: BrowserShellPersistedTabGroup[] = snapshot.groups
    .map((group) => {
      const tabIds = group.tabIndexes
        .map((tabIndex) => tabIdByIndex.get(tabIndex))
        .filter((tabId): tabId is string => typeof tabId === 'string' && !pinnedTabIds.has(tabId))
      for (const tabId of tabIds) {
        tabGroupIdByTabId.set(tabId, group.id)
      }
      return {
        id: group.id,
        name: group.name,
        collapsed: group.collapsed,
        createdAt: group.createdAt,
        tabIds,
        ...(group.color ? { color: group.color } : {}),
        ...(group.orderIndex != null ? { orderIndex: group.orderIndex } : {}),
        ...(tabIds.length === 0 ? { preserveWhenEmpty: true } : {}),
        ...((group.sourceId || group.parentId || group.icon || group.pinned || group.metadata || !tabIds.length) ? { metadata: {
          ...(group.metadata ? { browserImport: structuredClone(group.metadata) } : {}),
          ...(group.pinned ? { electronPersistentTabGroupPlacement: {
            sectionRank: 1, sectionOrder: pinnedGroupOrder++,
          } } : {}),
          radius: { group: {
            id: group.id, name: group.name, createdAt: group.createdAt,
            ...(group.pinned ? { pinned: true } : {}),
            ...(tabIds.length === 0 ? { preserveWhenEmpty: true } : {}),
          }, import: {
            sourceId: group.sourceId ?? group.id,
            ...(group.parentId ? { parentId: group.parentId } : {}),
            ...(group.icon ? { icon: group.icon } : {}),
          } },
        } } : {}),
      }
    })

  const tabs = validImportedTabs.map(({ tab, sourceIndex }) => {
    const id = importedTabId(sourceIndex)
    const groupId = tabGroupIdByTabId.get(id)
    return {
      id,
      url: tab.url,
      ...(tab.customTitle || tab.title ? { title: tab.customTitle || tab.title } : {}),
      ...(tab.favicons?.length ? { favicons: [...tab.favicons] } : {}),
      ...(tab.navigationHistory ? { navigationHistory: structuredClone(tab.navigationHistory) } : {}),
      ...((tab.sourceId || tab.windowId || tab.sourceRole || tab.customTitle || tab.metadata || tab.sourceSection || tab.sourceSessionId != null) ? {
        metadata: { radius: { import: {
          ...(tab.sourceId ? { sourceId: tab.sourceId } : {}),
          ...(tab.sourceSection ? { sourceSection: tab.sourceSection } : {}),
          ...(tab.sourceSessionId != null ? { sourceSessionId: tab.sourceSessionId } : {}),
        } }, browserImport: {
          ...(tab.metadata ? structuredClone(tab.metadata) : {}),
          ...(tab.sourceId ? { sourceId: tab.sourceId } : {}),
          ...(tab.windowId ? { windowId: tab.windowId } : {}),
          ...(tab.sourceRole ? { sourceRole: tab.sourceRole } : {}),
          ...(tab.customTitle ? { customTitle: tab.customTitle } : {}),
        } },
      } : {}),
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

  const normalized = normalizeBrowserShellTabSessionSnapshot({
    version: 3,
    tabs,
    groups,
    activeTabId,
    layout: activeTabId ? importedTabsLayout(snapshot, tabIdByIndex, activeTabId) : undefined,
  })
  // The native store persists this policy on write. Supply it at the import
  // boundary too so strict readback verifies the actual expected snapshot.
  return normalized ? browserShellTabSessionSnapshotForNativeRestore(normalized) : null
}
