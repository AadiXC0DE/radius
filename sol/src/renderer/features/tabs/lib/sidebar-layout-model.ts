import {
  buildSidebarTabGroupSlots,
  type SidebarTabGroupSlot,
  type TabGroup,
} from '../groups/tab-groups.ts'

export const SIDEBAR_LAYOUT_METRICS = {
  closeSize: 22,
  faviconX: 10,
  faviconSize: 16,
  groupBackgroundBottomPadding: 8,
  groupedHeight: 34,
  groupedLeftInset: 32,
  groupedRightInset: 8,
  groupedRowGap: 4,
  groupListPaddingX: 8,
  groupSpacerHeight: 4,
  itemGap: 8,
  listGap: 4,
  listPaddingTop: 8,
  normalHeight: 34,
  paddingX: 8,
  radius: 8,
  splitFaviconSize: 14,
  splitFaviconX: 6,
  splitFocusPaddingLeft: 4,
  splitFocusPaddingRight: 2,
  splitGap: 2,
  splitInnerGap: 4,
  splitTextX: 24,
  textX: 34,
} as const

export type SidebarLayoutMetrics = typeof SIDEBAR_LAYOUT_METRICS

export type SidebarRowLayout = {
  height: number
  top: number
}

export type SidebarPendingDropLike = {
  tabId: number
  targetGroupId: string | null
}

export type SidebarSourceGroupPlaceholder = {
  draggedTabIds: readonly number[]
  group: TabGroup
  tabOrderIndex: number
}

export type SidebarSourceGroupPlaceholderSide = 'after-dragged-tab' | 'before-dragged-tab'

export type SidebarHoverInsertion = {
  insertionIndex: number
  slotSizePx: number
}

export type SidebarTabEntryWithLeaves = {
  leaves: readonly { tabId: number }[]
}

type SidebarRenderRowBase = {
  key: string
  layout: SidebarRowLayout
  motionKey: string
  renderKey: string
}

export type SidebarRenderRow<TabEntry extends { slotId: string }> =
  | (SidebarRenderRowBase & { kind: 'phantom' })
  | (SidebarRenderRowBase & { groupId: string; kind: 'group-spacer' })
  | (SidebarRenderRowBase & {
      kind: 'group-header'
      group: TabGroup
      representativeTab: TabEntry | null
      tabs: TabEntry[]
    })
  | (SidebarRenderRowBase & {
      kind: 'group-tab'
      entry: TabEntry
      group: TabGroup
      groupTabIndex: number
      isPendingDrop: boolean
      tabId: number
    })
  | (SidebarRenderRowBase & {
      kind: 'ungrouped-tab'
      entry: TabEntry
      tabId: number
    })

type SidebarRenderRowWithoutLayout<TabEntry extends { slotId: string }> =
  SidebarRenderRow<TabEntry> extends infer Row
    ? Row extends unknown
      ? Omit<Row, 'layout'>
      : never
    : never

export type SidebarLayoutSnapshot<TabEntry extends { slotId: string }> = {
  rows: SidebarRenderRow<TabEntry>[]
  totalHeight: number
}

export function sidebarSlotKey<TabEntry extends { slotId: string }>(slot: SidebarTabGroupSlot<TabEntry>): string {
  if (slot.kind === 'group-title-slot') return `group-title:${slot.group.id}`
  return `tab-slot:${slot.entry.slotId}`
}

export function sidebarRenderRowKey<TabEntry extends { slotId: string }>(row: SidebarRenderRow<TabEntry>): string {
  return row.renderKey
}

export function sidebarSlotTabIds<TabEntry extends { slotId: string }>(
  slot: SidebarTabGroupSlot<TabEntry>,
  getEntryTabIds: (entry: TabEntry) => readonly number[],
  allowedCollapsedGroupId: string | null = null,
): number[] {
  if (slot.kind === 'group-title-slot') {
    return slot.group.collapsed && slot.group.id !== allowedCollapsedGroupId
      ? [...slot.group.tabIds]
      : []
  }
  return [...getEntryTabIds(slot.entry)]
}

export function findSourceGroupPlaceholderSlotIndex<TabEntry extends { slotId: string }>(
  slots: readonly SidebarTabGroupSlot<TabEntry>[],
  placeholder: SidebarSourceGroupPlaceholder,
  getEntryTabIds: (entry: TabEntry) => readonly number[],
  side: SidebarSourceGroupPlaceholderSide = 'before-dragged-tab',
): number {
  const draggedTabIds = new Set(placeholder.draggedTabIds)
  let tabsBeforePlaceholder = 0
  let afterLastCountedSlotIndex = 0

  for (let index = 0; index < slots.length; index++) {
    const slot = slots[index]
    const slotTabIds = sidebarSlotTabIds(slot, getEntryTabIds)
    const containsDraggedTab = slotTabIds.some((tabId) => draggedTabIds.has(tabId))
    const countableTabCount = slotTabIds.filter((tabId) => !draggedTabIds.has(tabId)).length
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
    afterLastCountedSlotIndex = index + 1
  }

  return afterLastCountedSlotIndex
}

export function buildSidebarSlotsWithPlaceholder<TabEntry extends { slotId: string }>(
  entries: readonly TabEntry[],
  groups: readonly TabGroup[],
  getTabId: (entry: TabEntry) => number,
  getEntryTabIds: (entry: TabEntry) => readonly number[],
  placeholder: SidebarSourceGroupPlaceholder | null,
  side: SidebarSourceGroupPlaceholderSide = 'before-dragged-tab',
): SidebarTabGroupSlot<TabEntry>[] {
  const slots = buildSidebarTabGroupSlots(entries, groups, getTabId)
  if (!placeholder) return slots

  const placeholderGroup: TabGroup = {
    ...placeholder.group,
    collapsed: false,
    tabIds: [],
  }
  const nextSlots = [...slots]
  nextSlots.splice(
    findSourceGroupPlaceholderSlotIndex(nextSlots, placeholder, getEntryTabIds, side),
    0,
    {
      kind: 'group-title-slot',
      group: placeholderGroup,
      representativeTab: null,
      tabs: [],
    },
  )
  return nextSlots
}

export function filterSidebarEntriesForPinnedPreview<TabEntry extends SidebarTabEntryWithLeaves>(
  entries: readonly TabEntry[],
  previewTabIds: readonly (number | null | undefined)[],
): TabEntry[] {
  const previewIds = new Set(
    previewTabIds.filter((tabId): tabId is number => typeof tabId === 'number'),
  )
  if (previewIds.size === 0) return [...entries]

  return entries.filter((entry) =>
    !entry.leaves.some((leaf) => previewIds.has(leaf.tabId)),
  )
}

export function buildSidebarLayoutSnapshot<TabEntry extends { slotId: string }>(
  input: {
    hoverInsertionState?: SidebarHoverInsertion | null
    metrics?: SidebarLayoutMetrics
    pendingGroupDrop?: SidebarPendingDropLike | null
    slots: readonly SidebarTabGroupSlot<TabEntry>[]
  },
): SidebarLayoutSnapshot<TabEntry> {
  const metrics = input.metrics ?? SIDEBAR_LAYOUT_METRICS
  const rows: SidebarRenderRowWithoutLayout<TabEntry>[] = []

  for (let slotIndex = 0; slotIndex < input.slots.length; slotIndex++) {
    const slot = input.slots[slotIndex]
    if (slot.kind === 'group-title-slot') {
      rows.push({
        key: `group-header:${slot.group.id}`,
        kind: 'group-header',
        group: slot.group,
        motionKey: `group-header:${slot.group.id}`,
        representativeTab: slot.representativeTab,
        renderKey: `group-header:${slot.group.id}`,
        tabs: [...slot.tabs],
      })
      continue
    }
    if (slot.kind === 'group-tab-slot') {
      rows.push({
        key: `group-tab:${slot.group.id}:${slot.entry.slotId}`,
        kind: 'group-tab',
        entry: slot.entry,
        group: slot.group,
        groupTabIndex: slot.groupTabIndex,
        isPendingDrop:
          input.pendingGroupDrop?.tabId === slot.tabId &&
          input.pendingGroupDrop.targetGroupId === slot.group.id,
        motionKey: `tab:${slot.tabId}`,
        renderKey: `group-tab:${slot.group.id}:${slot.entry.slotId}`,
        tabId: slot.tabId,
      })
      const nextSlot = input.slots[slotIndex + 1]
      const nextSlotGroupId =
        nextSlot?.kind === 'group-title-slot' || nextSlot?.kind === 'group-tab-slot'
          ? nextSlot.group.id
          : null
      if (nextSlotGroupId !== slot.group.id) {
        rows.push({
          key: `group-spacer:${slot.group.id}`,
          kind: 'group-spacer',
          groupId: slot.group.id,
          motionKey: `group-spacer:${slot.group.id}`,
          renderKey: `group-spacer:${slot.group.id}`,
        })
      }
      continue
    }
    rows.push({
      key: `ungrouped-tab:${slot.entry.slotId}`,
      kind: 'ungrouped-tab',
      entry: slot.entry,
      motionKey: `tab:${slot.tabId}`,
      renderKey: `ungrouped-tab:${slot.entry.slotId}`,
      tabId: slot.tabId,
    })
  }

  const phantomIndex = input.hoverInsertionState
    ? Math.max(0, Math.min(rows.length, input.hoverInsertionState.insertionIndex))
    : -1
  if (phantomIndex >= 0) {
    rows.splice(phantomIndex, 0, {
      key: 'phantom',
      kind: 'phantom',
      motionKey: 'phantom',
      renderKey: 'phantom',
    })
  }

  let top = metrics.listPaddingTop
  const laidOutRows = rows.map((row): SidebarRenderRow<TabEntry> => {
    const height = row.kind === 'group-spacer'
      ? metrics.groupSpacerHeight
      : row.kind === 'phantom'
        ? input.hoverInsertionState?.slotSizePx || metrics.normalHeight
        : row.kind === 'group-header' || row.kind === 'group-tab'
          ? metrics.groupedHeight
          : metrics.normalHeight
    const laidOutRow = {
      ...row,
      layout: { height, top },
    } as SidebarRenderRow<TabEntry>
    top += height + metrics.listGap
    return laidOutRow
  })

  return {
    rows: laidOutRows,
    totalHeight: Math.max(0, top - metrics.listGap),
  }
}
