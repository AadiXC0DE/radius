import {
  type GroupedTabRenderItem,
  type TabGroup,
} from '../groups/tab-groups.ts'

export const HORIZONTAL_LAYOUT_METRICS = {
  closeWidth: 30,
  gap: 4,
  groupLabelWidth: 80,
  groupLabelCharWidth: 7,
  groupLabelChromeWidth: 28,
  groupLabelMaxWidth: 104,
  groupLabelMinWidth: 44,
  minTabWidth: 28,
  maxTabWidth: 180,
  phantomWidth: 180,
} as const

export type HorizontalLayoutMetrics = typeof HORIZONTAL_LAYOUT_METRICS

export type HorizontalPendingGroupDrop = {
  sourceGroupId?: string | null
  sourceGroupPlaceholderSide?: HorizontalSourceGroupPlaceholderSide | null
  tabId: number
  targetGroupId: string | null
  targetGroupTabIndex?: number | null
  targetOrderIndex?: number
}

export type HorizontalHoverInsertion = {
  insertionIndex: number
  slotSizePx?: number
}

export type HorizontalSourceGroupPlaceholder = {
  draggedTabIds: readonly number[]
  group: TabGroup
  tabOrderIndex: number
}

export type HorizontalSourceGroupPlaceholderSide = 'after-dragged-tab' | 'before-dragged-tab'

export type HorizontalTopLevelItem<TabEntry> =
  | { kind: 'tab'; entry: TabEntry; group: null }
  | { kind: 'group-run'; group: TabGroup; tabs: TabEntry[]; representativeTab: TabEntry | null }

export type HorizontalLayoutSlot<TabEntry> = {
  entry?: TabEntry
  group?: TabGroup
  key: string
  kind: 'group' | 'phantom' | 'tab'
  layout: {
    left: number
    width: number
  }
  motionKey: string
  renderKey: string
  tabIds: number[]
}

export type HorizontalLayoutSnapshot<TabEntry> = {
  groupedItems: GroupedTabRenderItem<TabEntry>[]
  groupedItemsWithPhantom: Array<GroupedTabRenderItem<TabEntry> | { kind: 'phantom' }>
  phantomIndex: number
  slots: HorizontalLayoutSlot<TabEntry>[]
  topLevelItems: HorizontalTopLevelItem<TabEntry>[]
  totalWidth: number
  visibleTabSlotCount: number
  visualGroups: TabGroup[]
}

export type HorizontalCssSizingSlot = {
  groupId: string | null
  kind: 'tab'
  tabId: number
  width: number
}

export type HorizontalCssGroupSizing = {
  closeWidth: number
  groupId: string
  labelWidth: number
  tabIds: number[]
  totalWidth: number
}

export type HorizontalCssSizingSimulation = {
  fixedWidth: number
  groups: HorizontalCssGroupSizing[]
  slots: HorizontalCssSizingSlot[]
  tabWidth: number
  totalWidth: number
  visibleTabSlotCount: number
}

function clampIndex(index: number, length: number): number {
  return Math.max(0, Math.min(length, index))
}

export function projectHorizontalTabGroupsForPreview(
  groups: readonly TabGroup[],
  pending: HorizontalPendingGroupDrop | null,
): TabGroup[] {
  if (!pending) return groups.map((group) => ({ ...group, tabIds: [...group.tabIds] }))

  return groups
    .map((group) => {
      const withoutDraggedTab = group.tabIds.filter((tabId) => tabId !== pending.tabId)
      if (group.id !== pending.targetGroupId) {
        return { ...group, tabIds: withoutDraggedTab }
      }
      const targetIndex = clampIndex(
        pending.targetGroupTabIndex ?? withoutDraggedTab.length,
        withoutDraggedTab.length,
      )
      return {
        ...group,
        collapsed: false,
        tabIds: [
          ...withoutDraggedTab.slice(0, targetIndex),
          pending.tabId,
          ...withoutDraggedTab.slice(targetIndex),
        ],
      }
    })
    .filter((group) => group.tabIds.length > 0)
}

export function buildHorizontalTopLevelItems<TabEntry>(
  entries: readonly TabEntry[],
  groups: readonly TabGroup[],
  getTabId: (entry: TabEntry) => number,
): HorizontalTopLevelItem<TabEntry>[] {
  const groupByTabId = new Map<number, TabGroup>()
  for (const group of groups) {
    for (const tabId of group.tabIds) {
      groupByTabId.set(tabId, group)
    }
  }

  const renderedGroups = new Set<string>()
  const items: HorizontalTopLevelItem<TabEntry>[] = []
  for (const entry of entries) {
    const group = groupByTabId.get(getTabId(entry)) ?? null
    if (!group) {
      items.push({ kind: 'tab', entry, group: null })
      continue
    }
    if (renderedGroups.has(group.id)) continue

    const groupOrder = new Map(group.tabIds.map((tabId, index) => [tabId, index]))
    const groupEntries = entries
      .filter((candidate) => group.tabIds.includes(getTabId(candidate)))
      .sort((left, right) =>
        (groupOrder.get(getTabId(left)) ?? Number.MAX_SAFE_INTEGER) -
        (groupOrder.get(getTabId(right)) ?? Number.MAX_SAFE_INTEGER)
      )

    items.push({
      kind: 'group-run',
      group,
      tabs: groupEntries,
      representativeTab: groupEntries[0] ?? null,
    })
    renderedGroups.add(group.id)
  }
  return items
}

export function buildHorizontalDragSourceGroupPlaceholder<TabEntry>(
  input: {
    entries: readonly TabEntry[]
    entry: TabEntry
    getEntryTabIds?: (entry: TabEntry) => readonly number[]
    getTabId: (entry: TabEntry) => number
    group: TabGroup
  },
): HorizontalSourceGroupPlaceholder {
  const getEntryTabIds = input.getEntryTabIds ?? ((entry: TabEntry) => [input.getTabId(entry)])
  const draggedTabIds = getEntryTabIds(input.entry)
  const draggedTabIdSet = new Set(draggedTabIds)
  const entryTabId = input.getTabId(input.entry)
  const entryIndex = input.entries.findIndex((candidate) => input.getTabId(candidate) === entryTabId)
  let tabOrderIndex = 0

  for (let index = 0; index < Math.max(0, entryIndex); index++) {
    const candidate = input.entries[index]
    if (!candidate) continue
    if (getEntryTabIds(candidate).some((tabId) => draggedTabIdSet.has(tabId))) {
      continue
    }
    tabOrderIndex += 1
  }

  return {
    draggedTabIds,
    group: input.group,
    tabOrderIndex,
  }
}

export function findHorizontalSourceGroupPlaceholderIndex<TabEntry>(
  items: readonly HorizontalTopLevelItem<TabEntry>[],
  placeholder: HorizontalSourceGroupPlaceholder,
  getTabId: (entry: TabEntry) => number,
  side: HorizontalSourceGroupPlaceholderSide = 'before-dragged-tab',
): number {
  const draggedTabIds = new Set(placeholder.draggedTabIds)
  let tabsBeforePlaceholder = 0
  let afterLastCountedItemIndex = 0

  for (let index = 0; index < items.length; index++) {
    const item = items[index]
    const itemTabIds = item.kind === 'tab'
      ? [getTabId(item.entry)]
      : item.tabs.map(getTabId)
    const containsDraggedTab = itemTabIds.some((tabId) => draggedTabIds.has(tabId))
    const countableTabCount = itemTabIds.filter((tabId) => !draggedTabIds.has(tabId)).length
    if (countableTabCount === 0) {
      if (containsDraggedTab && placeholder.tabOrderIndex <= tabsBeforePlaceholder) {
        return side === 'after-dragged-tab' ? index + 1 : index
      }
      continue
    }
    if (placeholder.tabOrderIndex <= tabsBeforePlaceholder) {
      return index
    }
    tabsBeforePlaceholder += countableTabCount
    afterLastCountedItemIndex = index + 1
  }

  return afterLastCountedItemIndex
}

export function buildHorizontalTopLevelItemsWithPlaceholder<TabEntry>(
  entries: readonly TabEntry[],
  groups: readonly TabGroup[],
  getTabId: (entry: TabEntry) => number,
  placeholder: HorizontalSourceGroupPlaceholder | null,
  side: HorizontalSourceGroupPlaceholderSide = 'before-dragged-tab',
): HorizontalTopLevelItem<TabEntry>[] {
  const items = buildHorizontalTopLevelItems(entries, groups, getTabId)
  if (!placeholder) return items
  if (items.some((item) => item.kind === 'group-run' && item.group.id === placeholder.group.id)) {
    return items
  }

  const placeholderGroup: TabGroup = {
    ...placeholder.group,
    collapsed: true,
    tabIds: [],
  }
  const nextItems = [...items]
  nextItems.splice(
    findHorizontalSourceGroupPlaceholderIndex(nextItems, placeholder, getTabId, side),
    0,
    {
      kind: 'group-run',
      group: placeholderGroup,
      representativeTab: null,
      tabs: [],
    },
  )
  return nextItems
}

export function buildHorizontalGroupedRenderItemsFromTopLevelItems<TabEntry>(
  items: readonly HorizontalTopLevelItem<TabEntry>[],
): GroupedTabRenderItem<TabEntry>[] {
  const groupedItems: GroupedTabRenderItem<TabEntry>[] = []

  for (const item of items) {
    if (item.kind === 'tab') {
      groupedItems.push({ kind: 'tab', entry: item.entry, group: null })
      continue
    }

    groupedItems.push({
      kind: 'group',
      group: item.group,
      representativeTab: item.representativeTab,
      tabs: item.tabs,
    })
    if (item.group.collapsed) {
      continue
    }
    for (const entry of item.tabs) {
      groupedItems.push({ kind: 'tab', entry, group: item.group })
    }
  }

  return groupedItems
}

export function getVisibleHorizontalGroupTabs<TabEntry>(
  item: Extract<HorizontalTopLevelItem<TabEntry>, { kind: 'group-run' }>,
  isEntryActive: (entry: TabEntry) => boolean,
): TabEntry[] {
  return item.group.collapsed
    ? item.tabs.filter(isEntryActive)
    : item.tabs
}

export function estimateHorizontalGroupLabelWidth(
  group: Pick<TabGroup, 'collapsed' | 'name'>,
  metrics: HorizontalLayoutMetrics = HORIZONTAL_LAYOUT_METRICS,
): number {
  const countWidth = group.collapsed ? 18 : 0
  const rawWidth = group.name.length * metrics.groupLabelCharWidth + countWidth + metrics.groupLabelChromeWidth
  return Math.max(metrics.groupLabelMinWidth, Math.min(metrics.groupLabelMaxWidth, rawWidth))
}

export function simulateHorizontalCssSizing<TabEntry>(
  input: {
    containerWidth: number
    getTabId: (entry: TabEntry) => number
    isEntryActive?: (entry: TabEntry) => boolean
    metrics?: HorizontalLayoutMetrics
    topLevelItems: readonly HorizontalTopLevelItem<TabEntry>[]
  },
): HorizontalCssSizingSimulation {
  const metrics = input.metrics ?? HORIZONTAL_LAYOUT_METRICS
  const isEntryActive = input.isEntryActive ?? (() => false)
  const groups: HorizontalCssGroupSizing[] = []
  const slots: HorizontalCssSizingSlot[] = []
  let fixedWidth = metrics.gap * Math.max(0, input.topLevelItems.length - 1)
  let visibleTabSlotCount = 0

  for (const item of input.topLevelItems) {
    if (item.kind === 'tab') {
      visibleTabSlotCount += 1
      continue
    }

    const visibleTabs = getVisibleHorizontalGroupTabs(item, isEntryActive)
    const labelWidth = estimateHorizontalGroupLabelWidth(item.group, metrics)
    const closeWidth = visibleTabs.length > 0 ? metrics.closeWidth : 0
    const internalGaps = metrics.gap * Math.max(0, visibleTabs.length - 1)
    fixedWidth += labelWidth + closeWidth + internalGaps
    visibleTabSlotCount += visibleTabs.length
    groups.push({
      closeWidth,
      groupId: item.group.id,
      labelWidth,
      tabIds: visibleTabs.map(input.getTabId),
      totalWidth: 0,
    })
  }

  const availableForTabs = Math.max(0, input.containerWidth - fixedWidth)
  const tabWidth = visibleTabSlotCount === 0
    ? metrics.maxTabWidth
    : Math.max(
        metrics.minTabWidth,
        Math.min(metrics.maxTabWidth, availableForTabs / visibleTabSlotCount),
      )

  for (const item of input.topLevelItems) {
    if (item.kind === 'tab') {
      slots.push({
        groupId: null,
        kind: 'tab',
        tabId: input.getTabId(item.entry),
        width: tabWidth,
      })
      continue
    }
    const visibleTabs = getVisibleHorizontalGroupTabs(item, isEntryActive)
    const group = groups.find((candidate) => candidate.groupId === item.group.id)
    if (group) {
      group.totalWidth =
        group.labelWidth +
        group.closeWidth +
        metrics.gap * Math.max(0, visibleTabs.length - 1) +
        visibleTabs.length * tabWidth
    }
    for (const entry of visibleTabs) {
      slots.push({
        groupId: item.group.id,
        kind: 'tab',
        tabId: input.getTabId(entry),
        width: tabWidth,
      })
    }
  }

  return {
    fixedWidth,
    groups,
    slots,
    tabWidth,
    totalWidth: fixedWidth + visibleTabSlotCount * tabWidth,
    visibleTabSlotCount,
  }
}

export function buildHorizontalLayoutSnapshot<TabEntry>(
  input: {
    entries: readonly TabEntry[]
    getTabId: (entry: TabEntry) => number
    groups: readonly TabGroup[]
    hoverInsertionState?: HorizontalHoverInsertion | null
    isEntryActive?: (entry: TabEntry) => boolean
    metrics?: HorizontalLayoutMetrics
    pendingGroupDrop?: HorizontalPendingGroupDrop | null
    sourceGroupPlaceholder?: HorizontalSourceGroupPlaceholder | null
  },
): HorizontalLayoutSnapshot<TabEntry> {
  const metrics = input.metrics ?? HORIZONTAL_LAYOUT_METRICS
  const isEntryActive = input.isEntryActive ?? (() => false)
  const visualGroups = projectHorizontalTabGroupsForPreview(input.groups, input.pendingGroupDrop ?? null)
  const sourceGroupBelongsToLayout = input.sourceGroupPlaceholder
    ? input.groups.some((group) => group.id === input.sourceGroupPlaceholder?.group.id)
    : false
  const targetGroupBelongsToLayout =
    !input.pendingGroupDrop?.targetGroupId ||
    input.groups.some((group) => group.id === input.pendingGroupDrop?.targetGroupId)
  const sourceGroupPlaceholder =
    input.pendingGroupDrop &&
    input.sourceGroupPlaceholder &&
    sourceGroupBelongsToLayout &&
    targetGroupBelongsToLayout &&
    input.sourceGroupPlaceholder.group.id === input.pendingGroupDrop.sourceGroupId &&
    !visualGroups.some((group) => group.id === input.sourceGroupPlaceholder?.group.id)
      ? input.sourceGroupPlaceholder
      : null
  const topLevelItems = buildHorizontalTopLevelItemsWithPlaceholder(
    input.entries,
    visualGroups,
    input.getTabId,
    sourceGroupPlaceholder,
    input.pendingGroupDrop?.sourceGroupPlaceholderSide ?? 'before-dragged-tab',
  )
  const groupedItems = buildHorizontalGroupedRenderItemsFromTopLevelItems(topLevelItems)
  const phantomIndex = input.hoverInsertionState
    ? clampIndex(input.hoverInsertionState.insertionIndex, groupedItems.length)
    : -1
  const groupedItemsWithPhantom: HorizontalLayoutSnapshot<TabEntry>['groupedItemsWithPhantom'] = []

  for (let index = 0; index < groupedItems.length; index++) {
    if (index === phantomIndex) groupedItemsWithPhantom.push({ kind: 'phantom' })
    groupedItemsWithPhantom.push(groupedItems[index])
  }
  if (phantomIndex === groupedItems.length) groupedItemsWithPhantom.push({ kind: 'phantom' })

  const slots: HorizontalLayoutSlot<TabEntry>[] = []
  let left = 0
  for (const item of topLevelItems) {
    if (item.kind === 'tab') {
      slots.push({
        entry: item.entry,
        key: `tab:${input.getTabId(item.entry)}`,
        kind: 'tab',
        layout: { left, width: metrics.maxTabWidth },
        motionKey: `tab:${input.getTabId(item.entry)}`,
        renderKey: `tab:${input.getTabId(item.entry)}`,
        tabIds: [input.getTabId(item.entry)],
      })
      left += metrics.maxTabWidth + metrics.gap
      continue
    }

    const visibleTabs = getVisibleHorizontalGroupTabs(item, isEntryActive)
    const tabsWidth = visibleTabs.length * metrics.maxTabWidth
    const internalGaps = Math.max(0, visibleTabs.length - 1) * metrics.gap
    const closeWidth = visibleTabs.length > 0 ? metrics.closeWidth : 0
    const width = metrics.groupLabelWidth + tabsWidth + internalGaps + closeWidth
    slots.push({
      group: item.group,
      key: `group:${item.group.id}`,
      kind: 'group',
      layout: { left, width },
      motionKey: `group:${item.group.id}`,
      renderKey: `group:${item.group.id}`,
      tabIds: item.tabs.map(input.getTabId),
    })
    left += width + metrics.gap
  }

  if (phantomIndex >= 0) {
    const width = input.hoverInsertionState?.slotSizePx ?? metrics.phantomWidth
    const clampedIndex = clampIndex(phantomIndex, slots.length)
    const phantomLeft = slots[clampedIndex]?.layout.left ?? left
    slots.splice(clampedIndex, 0, {
      key: 'phantom',
      kind: 'phantom',
      layout: { left: phantomLeft, width },
      motionKey: 'phantom',
      renderKey: 'phantom',
      tabIds: [],
    })
    for (let index = clampedIndex + 1; index < slots.length; index++) {
      slots[index].layout.left += width + metrics.gap
    }
    left += width + metrics.gap
  }

  const visibleTabSlotCount = topLevelItems.reduce((count, item) => {
    if (item.kind === 'tab') return count + 1
    return count + getVisibleHorizontalGroupTabs(item, isEntryActive).length
  }, 0)

  return {
    groupedItems,
    groupedItemsWithPhantom,
    phantomIndex,
    slots,
    topLevelItems,
    totalWidth: Math.max(0, left - metrics.gap),
    visibleTabSlotCount,
    visualGroups,
  }
}
