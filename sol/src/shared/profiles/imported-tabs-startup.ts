import type {
  BrowserShellImportedTabEntry,
  BrowserShellImportedTabGroup,
  BrowserShellImportedTabSplit,
  BrowserShellImportedTabsSnapshot,
} from './types'

export const DEFAULT_IMPORTED_TABS_STARTUP_CAP = 13
export const DEFAULT_IMPORTED_TABS_PINNED_CAP = 9

export const IMPORTED_STARTUP_GROUP_ID = 'imported-from-source'

export type ImportedTabsStartupPlanOptions = {
  maxTabs?: number
  maxPinnedTabs?: number
  sourceLabel?: string
  createdAtMs?: number
}

export type ImportedTabsStartupPlan = {
  archiveSnapshot?: BrowserShellImportedTabsSnapshot
  startupSnapshot?: BrowserShellImportedTabsSnapshot
}

function boundedInteger(value: number | undefined, fallback: number, minimum: number): number {
  return Number.isInteger(value) && typeof value === 'number'
    ? Math.max(minimum, value)
    : fallback
}

function importedGroupName(sourceLabel: string | undefined): string {
  const label = sourceLabel?.trim() || 'Browser'
  return `Imported from ${label}`
}

function cloneImportedTab(tab: BrowserShellImportedTabEntry): BrowserShellImportedTabEntry {
  return {
    url: tab.url,
    ...(tab.title ? { title: tab.title } : {}),
    ...(tab.sourceId ? { sourceId: tab.sourceId } : {}),
    ...(tab.groupId ? { groupId: tab.groupId } : {}),
    ...(tab.pinned === true ? { pinned: true } : {}),
    ...(tab.frozen === true ? { frozen: true } : {}),
    ...(tab.discarded === true ? { discarded: true } : {}),
    ...(typeof tab.autoDiscardable === 'boolean' ? { autoDiscardable: tab.autoDiscardable } : {}),
    ...(tab.favicons?.length ? { favicons: [...tab.favicons] } : {}),
  }
}

function cloneImportedGroup(group: BrowserShellImportedTabGroup): BrowserShellImportedTabGroup {
  return {
    id: group.id,
    name: group.name,
    collapsed: group.collapsed,
    createdAt: group.createdAt,
    ...(group.pinned === true ? { pinned: true } : {}),
    tabIndexes: [...group.tabIndexes],
  }
}

function cloneImportedSplit(split: BrowserShellImportedTabSplit): BrowserShellImportedTabSplit {
  return {
    id: split.id,
    axis: split.axis,
    tabIndexes: [...split.tabIndexes],
    ...(split.sizes?.length ? { sizes: [...split.sizes] } : {}),
    ...(typeof split.activeTabIndex === 'number' || split.activeTabIndex === null
      ? { activeTabIndex: split.activeTabIndex }
      : {}),
  }
}

function cloneImportedTabsSnapshot(
  snapshot: BrowserShellImportedTabsSnapshot,
): BrowserShellImportedTabsSnapshot {
  return {
    version: 1,
    tabs: snapshot.tabs.map(cloneImportedTab),
    groups: snapshot.groups.map(cloneImportedGroup),
    ...(snapshot.splits?.length ? { splits: snapshot.splits.map(cloneImportedSplit) } : {}),
    activeTabIndex: snapshot.activeTabIndex,
  }
}

function tabHasUrl(tab: BrowserShellImportedTabEntry | undefined): boolean {
  return typeof tab?.url === 'string' && tab.url.trim().length > 0
}

function activeImportedTabIndex(
  snapshot: BrowserShellImportedTabsSnapshot,
  validIndexes: readonly number[],
): number {
  return typeof snapshot.activeTabIndex === 'number' &&
      validIndexes.includes(snapshot.activeTabIndex)
    ? snapshot.activeTabIndex
    : validIndexes[0] ?? 0
}

function activeGroupTabIndexes(
  snapshot: BrowserShellImportedTabsSnapshot,
  activeIndex: number,
  validIndexes: ReadonlySet<number>,
): number[] {
  const activeGroupId = snapshot.tabs[activeIndex]?.groupId ??
    snapshot.groups.find((group) => group.tabIndexes.includes(activeIndex))?.id
  if (!activeGroupId) return []

  const explicitGroupIndexes = snapshot.groups.find((group) => group.id === activeGroupId)?.tabIndexes
  const groupIndexes = explicitGroupIndexes ??
    snapshot.tabs.flatMap((tab, index) => tab.groupId === activeGroupId ? [index] : [])

  return groupIndexes
    .filter((index) => validIndexes.has(index))
    .sort((left, right) => Math.abs(left - activeIndex) - Math.abs(right - activeIndex) || left - right)
}

function selectedStartupIndexes(
  snapshot: BrowserShellImportedTabsSnapshot,
  maxTabs: number,
  maxPinnedTabs: number,
): number[] {
  const validIndexes = snapshot.tabs.flatMap((tab, index) => tabHasUrl(tab) ? [index] : [])
  if (validIndexes.length === 0) return []

  const validIndexSet = new Set(validIndexes)
  const selected = new Set<number>()
  const activeIndex = activeImportedTabIndex(snapshot, validIndexes)

  const addIndex = (index: number): boolean => {
    if (selected.size >= maxTabs) return false
    if (!validIndexSet.has(index)) return false
    selected.add(index)
    return true
  }

  addIndex(activeIndex)

  let selectedPinnedCount = [...selected]
    .filter((index) => snapshot.tabs[index]?.pinned === true)
    .length
  for (const index of validIndexes) {
    if (selected.size >= maxTabs || selectedPinnedCount >= maxPinnedTabs) break
    if (snapshot.tabs[index]?.pinned !== true) continue
    if (selected.has(index)) continue
    if (addIndex(index)) selectedPinnedCount += 1
  }

  for (const index of activeGroupTabIndexes(snapshot, activeIndex, validIndexSet)) {
    if (selected.size >= maxTabs) break
    addIndex(index)
  }

  for (const index of validIndexes) {
    if (selected.size >= maxTabs) break
    addIndex(index)
  }

  return [...selected].sort((left, right) => left - right)
}

function remapStartupSplits(
  snapshot: BrowserShellImportedTabsSnapshot,
  indexBySourceIndex: ReadonlyMap<number, number>,
): BrowserShellImportedTabSplit[] {
  return (snapshot.splits ?? [])
    .flatMap((split) => {
      const tabIndexes = split.tabIndexes
        .map((tabIndex) => indexBySourceIndex.get(tabIndex))
        .filter((tabIndex): tabIndex is number => typeof tabIndex === 'number')
      if (tabIndexes.length < 2) return []
      const activeTabIndex = typeof split.activeTabIndex === 'number'
        ? indexBySourceIndex.get(split.activeTabIndex) ?? null
        : split.activeTabIndex ?? undefined
      return [{
        id: split.id,
        axis: split.axis,
        tabIndexes,
        ...(split.sizes?.length === split.tabIndexes.length && tabIndexes.length === split.tabIndexes.length
          ? { sizes: [...split.sizes] }
          : {}),
        ...(typeof activeTabIndex === 'number' || activeTabIndex === null ? { activeTabIndex } : {}),
      }]
    })
}

function startupSnapshotFromIndexes(
  snapshot: BrowserShellImportedTabsSnapshot,
  selectedIndexes: readonly number[],
  options: ImportedTabsStartupPlanOptions,
): BrowserShellImportedTabsSnapshot | undefined {
  if (selectedIndexes.length === 0) return undefined

  const selectedTabs = selectedIndexes
    .map((sourceIndex) => ({ sourceIndex, tab: snapshot.tabs[sourceIndex] }))
    .filter((entry): entry is { sourceIndex: number; tab: BrowserShellImportedTabEntry } => Boolean(entry.tab))
  if (selectedTabs.length === 0) return undefined

  const indexBySourceIndex = new Map(selectedTabs.map(({ sourceIndex }, index) => [sourceIndex, index]))
  const activeTabIndex = typeof snapshot.activeTabIndex === 'number'
    ? indexBySourceIndex.get(snapshot.activeTabIndex) ?? 0
    : 0
  const tabs = selectedTabs.map(({ tab: sourceTab }, index) => {
    const tab = cloneImportedTab(sourceTab)
    if (index === activeTabIndex) {
      delete tab.frozen
      delete tab.discarded
      delete tab.autoDiscardable
    } else {
      tab.frozen = true
      tab.discarded = true
      tab.autoDiscardable = true
    }
    if (tab.pinned === true) {
      delete tab.groupId
      return tab
    }
    return {
      ...tab,
      groupId: IMPORTED_STARTUP_GROUP_ID,
    }
  })
  const unpinnedTabIndexes = tabs.flatMap((tab, index) => tab.pinned === true ? [] : [index])
  const groups = unpinnedTabIndexes.length === 0
    ? []
    : [{
        id: IMPORTED_STARTUP_GROUP_ID,
        name: importedGroupName(options.sourceLabel),
        collapsed: true,
        createdAt: options.createdAtMs ?? Date.now(),
        tabIndexes: unpinnedTabIndexes,
      }]

  return {
    version: 1,
    tabs,
    groups,
    ...(snapshot.splits?.length ? { splits: remapStartupSplits(snapshot, indexBySourceIndex) } : {}),
    activeTabIndex,
  }
}

export function planImportedTabsForStartup(
  snapshot: BrowserShellImportedTabsSnapshot | null | undefined,
  options: ImportedTabsStartupPlanOptions = {},
): ImportedTabsStartupPlan {
  if (!snapshot?.tabs.length) return {}

  const maxTabs = boundedInteger(options.maxTabs, DEFAULT_IMPORTED_TABS_STARTUP_CAP, 1)
  const maxPinnedTabs = Math.min(
    maxTabs,
    boundedInteger(options.maxPinnedTabs, DEFAULT_IMPORTED_TABS_PINNED_CAP, 0),
  )
  const archiveSnapshot = cloneImportedTabsSnapshot(snapshot)
  const selectedIndexes = selectedStartupIndexes(snapshot, maxTabs, maxPinnedTabs)
  const startupSnapshot = startupSnapshotFromIndexes(snapshot, selectedIndexes, options)

  return {
    archiveSnapshot,
    ...(startupSnapshot ? { startupSnapshot } : {}),
  }
}
