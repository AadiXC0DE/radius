import {
  type GroupedTabRenderItem,
  type TabGroup,
} from '../groups/tab-groups.ts'
import { buildCanonicalStripModel } from './strip-model.ts'

export const HORIZONTAL_LAYOUT_METRICS = {
  addButtonGap: 4,
  addButtonWidth: 44,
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
  groupLayout?: HorizontalGroupSlotLayout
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

export type HorizontalGroupSlotLayout = {
  closeWidth: number
  labelWidth: number
  tabWidth: number
  visibleTabIds: number[]
}

export type HorizontalLayoutSnapshot<TabEntry> = {
  fixedWidth: number
  groupedItems: GroupedTabRenderItem<TabEntry>[]
  groupedItemsWithPhantom: Array<GroupedTabRenderItem<TabEntry> | { kind: 'phantom' }>
  phantomIndex: number
  slots: HorizontalLayoutSlot<TabEntry>[]
  tabWidth: number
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

type HorizontalSlotDraft<TabEntry> = Omit<HorizontalLayoutSlot<TabEntry>, 'layout'> & {
  baseWidth: number
  groupLayout?: HorizontalGroupSlotLayout
  visibleTabCount: number
}

export type PreparedHorizontalSlot = {
  groupId: string | null
  key: string
  kind: 'group' | 'tab'
  left: number
  midpoint: number
  right: number
  tabIds: readonly number[]
  width: number
}

export type PreparedHorizontalTabStripGeometry = {
  containerWidth: number
  fixedWidth: number
  groupWidths: ReadonlyMap<string, number>
  slotIds: readonly string[]
  slots: readonly PreparedHorizontalSlot[]
  tabIdToOrderIndex: ReadonlyMap<number, number>
  tabIds: readonly number[]
  tabWidth: number
  totalWidth: number
  visibleTabSlotCount: number
}

export type HorizontalReorderPreviewState = {
  draggedTabIds: readonly number[]
  targetIndex: number
}

function clampIndex(index: number, length: number): number {
  return Math.max(0, Math.min(length, index))
}

export function buildPreparedHorizontalTabStripGeometry(
  input: {
    containerWidth?: number
    fixedWidth?: number
    slots: readonly {
      groupId?: string | null
      key: string
      kind: 'group' | 'tab'
      left: number
      tabIds: readonly number[]
      width: number
    }[]
    tabWidth?: number
    totalWidth?: number
    visibleTabSlotCount?: number
  },
): PreparedHorizontalTabStripGeometry {
  const slots = input.slots.map((slot): PreparedHorizontalSlot => {
    const width = Math.max(0, slot.width)
    const left = slot.left
    const right = left + width
    return {
      groupId: slot.groupId ?? null,
      key: slot.key,
      kind: slot.kind,
      left,
      midpoint: left + width / 2,
      right,
      tabIds: [...slot.tabIds],
      width,
    }
  })
  const slotIds = slots.map((slot) => slot.key)
  const tabIds = slots.flatMap((slot) => [...slot.tabIds])
  const tabIdToOrderIndex = new Map<number, number>()
  let orderIndex = 0
  for (const slot of slots) {
    for (const tabId of slot.tabIds) {
      if (!tabIdToOrderIndex.has(tabId)) {
        tabIdToOrderIndex.set(tabId, orderIndex)
      }
      orderIndex += 1
    }
  }

  const groupWidths = new Map<string, number>()
  for (const slot of slots) {
    if (slot.kind === 'group' && slot.groupId) {
      groupWidths.set(slot.groupId, slot.width)
    }
  }

  const measuredTabSlots = slots.filter((slot) => slot.kind === 'tab' && slot.width > 0)
  const measuredTabWidth = measuredTabSlots.length === 0
    ? HORIZONTAL_LAYOUT_METRICS.maxTabWidth
    : measuredTabSlots.reduce((sum, slot) => sum + slot.width, 0) / measuredTabSlots.length
  const leftEdge = slots.length === 0
    ? 0
    : Math.min(...slots.map((slot) => slot.left))
  const rightEdge = slots.length === 0
    ? 0
    : Math.max(...slots.map((slot) => slot.right))
  const totalWidth = input.totalWidth ?? Math.max(0, rightEdge - leftEdge)
  const visibleTabSlotCount =
    input.visibleTabSlotCount ??
    slots.reduce((count, slot) => count + slot.tabIds.length, 0)
  const tabWidth = input.tabWidth ?? measuredTabWidth
  const fixedWidth = input.fixedWidth ?? Math.max(0, totalWidth - visibleTabSlotCount * tabWidth)

  return {
    containerWidth: input.containerWidth ?? totalWidth,
    fixedWidth,
    groupWidths,
    slotIds,
    slots,
    tabIdToOrderIndex,
    tabIds,
    tabWidth,
    totalWidth,
    visibleTabSlotCount,
  }
}

export function projectHorizontalReorderPreviewEntries<TabEntry>(
  entries: readonly TabEntry[],
  preview: HorizontalReorderPreviewState | null,
  getEntryTabIds: (entry: TabEntry) => readonly number[],
): TabEntry[] {
  if (!preview) return [...entries]

  const draggedTabIds = new Set(preview.draggedTabIds)
  const draggedEntries: TabEntry[] = []
  const remainingEntries: TabEntry[] = []
  for (const entry of entries) {
    if (getEntryTabIds(entry).some((tabId) => draggedTabIds.has(tabId))) {
      draggedEntries.push(entry)
    } else {
      remainingEntries.push(entry)
    }
  }
  if (draggedEntries.length === 0) return [...entries]

  const targetIndex = Math.max(0, preview.targetIndex)
  let tabsBeforeEntry = 0
  let insertionEntryIndex = remainingEntries.length
  for (let index = 0; index < remainingEntries.length; index += 1) {
    if (targetIndex <= tabsBeforeEntry) {
      insertionEntryIndex = index
      break
    }
    tabsBeforeEntry += getEntryTabIds(remainingEntries[index]).length
    if (targetIndex <= tabsBeforeEntry) {
      insertionEntryIndex = index + 1
      break
    }
  }

  return [
    ...remainingEntries.slice(0, insertionEntryIndex),
    ...draggedEntries,
    ...remainingEntries.slice(insertionEntryIndex),
  ]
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
  getEntryTabIds: (entry: TabEntry) => readonly number[] = (entry) => [getTabId(entry)],
): HorizontalTopLevelItem<TabEntry>[] {
  const strip = buildCanonicalStripModel({
    entries,
    getEntryTabIds,
    getPrimaryTabId: getTabId,
    groups,
  })

  return strip.items.map((item): HorizontalTopLevelItem<TabEntry> => {
    if (item.kind === 'entry') {
      return { kind: 'tab', entry: item.entry.entry, group: null }
    }
    return {
      kind: 'group-run',
      group: item.group,
      tabs: item.entries.map((entry) => entry.entry),
      representativeTab: item.representativeEntry?.entry ?? null,
    }
  })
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
    tabOrderIndex += getEntryTabIds(candidate).length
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
  getEntryTabIds: (entry: TabEntry) => readonly number[] = (entry) => [getTabId(entry)],
  side: HorizontalSourceGroupPlaceholderSide = 'before-dragged-tab',
): number {
  const draggedTabIds = new Set(placeholder.draggedTabIds)
  let tabsBeforePlaceholder = 0
  let afterLastCountedItemIndex = 0

  for (let index = 0; index < items.length; index++) {
    const item = items[index]
    const itemTabIds = item.kind === 'tab'
      ? getEntryTabIds(item.entry)
      : item.tabs.flatMap(getEntryTabIds)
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
  getEntryTabIds: (entry: TabEntry) => readonly number[] = (entry) => [getTabId(entry)],
  placeholder: HorizontalSourceGroupPlaceholder | null,
  side: HorizontalSourceGroupPlaceholderSide = 'before-dragged-tab',
): HorizontalTopLevelItem<TabEntry>[] {
  const items = buildHorizontalTopLevelItems(entries, groups, getTabId, getEntryTabIds)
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
    findHorizontalSourceGroupPlaceholderIndex(nextItems, placeholder, getTabId, getEntryTabIds, side),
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

function buildHorizontalSlotDrafts<TabEntry>(
  input: {
    getEntryTabIds: (entry: TabEntry) => readonly number[]
    getTabId: (entry: TabEntry) => number
    isEntryActive: (entry: TabEntry) => boolean
    metrics: HorizontalLayoutMetrics
    phantomIndex: number
    phantomWidth: number
    topLevelItems: readonly HorizontalTopLevelItem<TabEntry>[]
    useEstimatedGroupLabelWidth: boolean
  },
): HorizontalSlotDraft<TabEntry>[] {
  const drafts: HorizontalSlotDraft<TabEntry>[] = []

  for (const item of input.topLevelItems) {
    if (item.kind === 'tab') {
      drafts.push({
        baseWidth: input.metrics.maxTabWidth,
        entry: item.entry,
        key: `tab:${input.getTabId(item.entry)}`,
        kind: 'tab',
        motionKey: `tab:${input.getTabId(item.entry)}`,
        renderKey: `tab:${input.getTabId(item.entry)}`,
        tabIds: [...input.getEntryTabIds(item.entry)],
        visibleTabCount: 1,
      })
      continue
    }

    const visibleTabs = getVisibleHorizontalGroupTabs(item, input.isEntryActive)
    const visibleTabIds = visibleTabs.flatMap(input.getEntryTabIds)
    const tabsWidth = visibleTabs.length * input.metrics.maxTabWidth
    const internalGaps = Math.max(0, visibleTabs.length - 1) * input.metrics.gap
    const closeWidth = visibleTabs.length > 0 ? input.metrics.closeWidth : 0
    const labelWidth = input.useEstimatedGroupLabelWidth
      ? estimateHorizontalGroupLabelWidth(item.group, input.metrics)
      : input.metrics.groupLabelWidth
    drafts.push({
      baseWidth: labelWidth + tabsWidth + internalGaps + closeWidth,
      group: item.group,
      groupLayout: {
        closeWidth,
        labelWidth,
        tabWidth: input.metrics.maxTabWidth,
        visibleTabIds,
      },
      key: `group:${item.group.id}`,
      kind: 'group',
      motionKey: `group:${item.group.id}`,
      renderKey: `group:${item.group.id}`,
      tabIds: item.tabs.flatMap(input.getEntryTabIds),
      visibleTabCount: visibleTabs.length,
    })
  }

  if (input.phantomIndex >= 0) {
    const clampedIndex = clampIndex(input.phantomIndex, drafts.length)
    drafts.splice(clampedIndex, 0, {
      baseWidth: input.phantomWidth,
      key: 'phantom',
      kind: 'phantom',
      motionKey: 'phantom',
      renderKey: 'phantom',
      tabIds: [],
      visibleTabCount: 0,
    })
  }

  return drafts
}

function layoutHorizontalSlotDrafts<TabEntry>(
  drafts: readonly HorizontalSlotDraft<TabEntry>[],
  input: {
    containerWidth?: number | null
    metrics: HorizontalLayoutMetrics
  },
): Pick<HorizontalLayoutSnapshot<TabEntry>, 'fixedWidth' | 'slots' | 'tabWidth' | 'totalWidth' | 'visibleTabSlotCount'> {
  const metrics = input.metrics
  const visibleTabSlotCount = drafts.reduce((count, draft) => count + draft.visibleTabCount, 0)
  const gapWidth = metrics.gap * Math.max(0, drafts.length - 1)
  const fixedWidth = drafts.reduce((sum, draft) => {
    if (draft.kind === 'tab') return sum
    if (draft.kind === 'phantom') return sum + draft.baseWidth
    return sum +
      (draft.groupLayout?.labelWidth ?? metrics.groupLabelWidth) +
      (draft.groupLayout?.closeWidth ?? 0) +
      metrics.gap * Math.max(0, draft.visibleTabCount - 1)
  }, gapWidth)
  const rawTabWidth =
    input.containerWidth === null || input.containerWidth === undefined || visibleTabSlotCount === 0
      ? metrics.maxTabWidth
      : (Math.max(0, input.containerWidth - fixedWidth) / visibleTabSlotCount)
  const tabWidth = visibleTabSlotCount === 0
    ? metrics.maxTabWidth
    : Math.max(metrics.minTabWidth, Math.min(metrics.maxTabWidth, rawTabWidth))
  let left = 0
  const slots = drafts.map((draft): HorizontalLayoutSlot<TabEntry> => {
    const width = draft.kind === 'tab'
      ? tabWidth
      : draft.kind === 'phantom'
        ? draft.baseWidth
        : (
            (draft.groupLayout?.labelWidth ?? metrics.groupLabelWidth) +
            (draft.groupLayout?.closeWidth ?? 0) +
            metrics.gap * Math.max(0, draft.visibleTabCount - 1) +
            draft.visibleTabCount * tabWidth
          )
    const slot: HorizontalLayoutSlot<TabEntry> = {
      entry: draft.entry,
      group: draft.group,
      groupLayout: draft.groupLayout
        ? {
            ...draft.groupLayout,
            tabWidth,
          }
        : undefined,
      key: draft.key,
      kind: draft.kind,
      layout: { left, width },
      motionKey: draft.motionKey,
      renderKey: draft.renderKey,
      tabIds: [...draft.tabIds],
    }
    left += width + metrics.gap
    return slot
  })

  return {
    fixedWidth,
    slots,
    tabWidth,
    totalWidth: Math.max(0, left - metrics.gap),
    visibleTabSlotCount,
  }
}

export function buildHorizontalLayoutSnapshot<TabEntry>(
  input: {
    containerWidth?: number | null
    entries: readonly TabEntry[]
    getEntryTabIds?: (entry: TabEntry) => readonly number[]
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
  const getEntryTabIds = input.getEntryTabIds ?? ((entry: TabEntry) => [input.getTabId(entry)])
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
    getEntryTabIds,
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
  const laidOutSlots = layoutHorizontalSlotDrafts(
    buildHorizontalSlotDrafts({
      getTabId: input.getTabId,
      getEntryTabIds,
      isEntryActive,
      metrics,
      phantomIndex,
      phantomWidth: input.hoverInsertionState?.slotSizePx ?? metrics.phantomWidth,
      topLevelItems,
      useEstimatedGroupLabelWidth: input.containerWidth !== null && input.containerWidth !== undefined,
    }),
    {
      containerWidth: input.containerWidth,
      metrics,
    },
  )

  return {
    fixedWidth: laidOutSlots.fixedWidth,
    groupedItems,
    groupedItemsWithPhantom,
    phantomIndex,
    slots: laidOutSlots.slots,
    tabWidth: laidOutSlots.tabWidth,
    topLevelItems,
    totalWidth: laidOutSlots.totalWidth,
    visibleTabSlotCount: laidOutSlots.visibleTabSlotCount,
    visualGroups,
  }
}
