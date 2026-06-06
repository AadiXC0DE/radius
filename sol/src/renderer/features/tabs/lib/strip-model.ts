import type { TabGroup } from '../groups/tab-groups'

export type CanonicalStripEntry<TabEntry> = {
  entry: TabEntry
  id: string
  kind: 'single' | 'split'
  primaryTabId: number
  tabIds: number[]
}

export type CanonicalStripItem<TabEntry> =
  | {
      entry: CanonicalStripEntry<TabEntry>
      group: null
      kind: 'entry'
      tabIds: number[]
    }
  | {
      entries: CanonicalStripEntry<TabEntry>[]
      group: TabGroup
      kind: 'group'
      representativeEntry: CanonicalStripEntry<TabEntry> | null
      tabIds: number[]
    }

export type CanonicalStripModel<TabEntry> = {
  entries: CanonicalStripEntry<TabEntry>[]
  items: CanonicalStripItem<TabEntry>[]
  tabIds: number[]
}

function uniqueNumbers(values: readonly number[]): number[] {
  const seen = new Set<number>()
  const result: number[] = []
  for (const value of values) {
    if (!Number.isFinite(value) || seen.has(value)) continue
    seen.add(value)
    result.push(value)
  }
  return result
}

function entryGroup(
  entry: CanonicalStripEntry<unknown>,
  groupByTabId: ReadonlyMap<number, TabGroup>,
): TabGroup | null {
  for (const tabId of entry.tabIds) {
    const group = groupByTabId.get(tabId)
    if (group) return group
  }
  return null
}

function groupEntryOrder(
  entry: CanonicalStripEntry<unknown>,
  groupOrder: ReadonlyMap<number, number>,
): number {
  let order = Number.MAX_SAFE_INTEGER
  for (const tabId of entry.tabIds) {
    const tabOrder = groupOrder.get(tabId)
    if (tabOrder !== undefined) order = Math.min(order, tabOrder)
  }
  return order
}

export function buildCanonicalStripModel<TabEntry>(
  input: {
    entries: readonly TabEntry[]
    getEntryId?: (entry: TabEntry) => string
    getEntryTabIds?: (entry: TabEntry) => readonly number[]
    getPrimaryTabId: (entry: TabEntry) => number
    groups: readonly TabGroup[]
  },
): CanonicalStripModel<TabEntry> {
  const toTabIds = input.getEntryTabIds ?? ((entry: TabEntry) => [input.getPrimaryTabId(entry)])
  const entries = input.entries.map((entry): CanonicalStripEntry<TabEntry> => {
    const primaryTabId = input.getPrimaryTabId(entry)
    const tabIds = uniqueNumbers(toTabIds(entry))
    const normalizedTabIds = tabIds.length > 0 ? tabIds : [primaryTabId]
    return {
      entry,
      id: input.getEntryId?.(entry) ?? `tab:${primaryTabId}`,
      kind: normalizedTabIds.length > 1 ? 'split' : 'single',
      primaryTabId,
      tabIds: normalizedTabIds,
    }
  })

  const groupByTabId = new Map<number, TabGroup>()
  for (const group of input.groups) {
    for (const tabId of group.tabIds) {
      groupByTabId.set(tabId, group)
    }
  }

  const renderedGroups = new Set<string>()
  const items: CanonicalStripItem<TabEntry>[] = []
  for (const entry of entries) {
    const group = entryGroup(entry, groupByTabId)
    if (!group) {
      items.push({
        entry,
        group: null,
        kind: 'entry',
        tabIds: [...entry.tabIds],
      })
      continue
    }
    if (renderedGroups.has(group.id)) continue

    const groupOrder = new Map(group.tabIds.map((tabId, index) => [tabId, index]))
    const groupEntries = entries
      .filter((candidate) => entryGroup(candidate, groupByTabId)?.id === group.id)
      .sort((left, right) => groupEntryOrder(left, groupOrder) - groupEntryOrder(right, groupOrder))

    items.push({
      entries: groupEntries,
      group,
      kind: 'group',
      representativeEntry: groupEntries[0] ?? null,
      tabIds: groupEntries.flatMap((candidate) => candidate.tabIds),
    })
    renderedGroups.add(group.id)
  }

  return {
    entries,
    items,
    tabIds: items.flatMap((item) => item.tabIds),
  }
}
