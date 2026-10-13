import {
  buildSidebarTabGroupSlots,
  isProjectFolderTabGroup,
  resolveSidebarSlotDropTarget,
  type SidebarTabGroupSlot,
  type SidebarTabGroupSlotRect,
  type TabGroup,
  type TabGroupMembershipTarget,
} from '../groups/tab-groups.ts'
import type { SidebarGroupSectionModel } from './sidebar-sections.ts'

export const SIDEBAR_LAYOUT_METRICS = {
  closeSize: 22,
  faviconX: 10,
  faviconSize: 16,
  groupBackgroundBottomPadding: 8,
  groupHeaderRightInset: 2,
  groupedHeight: 34,
  groupEmptyHeight: 34,
  groupedLeftInset: 40,
  groupedRightInset: 10,
  groupedRowLeftInset: 32,
  // Ordinary-row trailing edge plus six points inside the group container.
  groupedRowRightInset: 8,
  groupedRowGap: 4,
  groupSpacerHeight: 4,
  itemGap: 8,
  listGap: 4,
  listPaddingTop: 8,
  listPaddingTopAfterPinned: 4,
  normalHeight: 34,
  normalLeftInset: 8,
  normalRightInset: 2,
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

export function resolveSidebarListPaddingTop(hasPinnedContentBeforeList: boolean): number {
  return hasPinnedContentBeforeList
    ? SIDEBAR_LAYOUT_METRICS.listPaddingTopAfterPinned
    : SIDEBAR_LAYOUT_METRICS.listPaddingTop
}

export function alignSidebarLayoutTopToRenderedList(
  layoutTop: number,
  renderedListPaddingTop: number,
): number {
  return layoutTop - SIDEBAR_LAYOUT_METRICS.listPaddingTop + renderedListPaddingTop
}

export function resolveSidebarTabHorizontalGeometry(input: {
  base: 'group-row' | 'section'
  baseWidth: number
  baseX: number
  shape: 'grouped' | 'normal'
}): {
  leftInset: number
  rightInset: number
  width: number
  x: number
} {
  const usesGroupedRowBase = input.shape === 'grouped' && input.base === 'group-row'
  const leftInset = input.shape === 'grouped'
    ? usesGroupedRowBase
      ? SIDEBAR_LAYOUT_METRICS.groupedRowLeftInset
      : SIDEBAR_LAYOUT_METRICS.groupedLeftInset
    : SIDEBAR_LAYOUT_METRICS.normalLeftInset
  const rightInset = input.shape === 'grouped'
    ? usesGroupedRowBase
      ? SIDEBAR_LAYOUT_METRICS.groupedRowRightInset
      : SIDEBAR_LAYOUT_METRICS.groupedRightInset
    : SIDEBAR_LAYOUT_METRICS.normalRightInset

  return {
    leftInset,
    rightInset,
    width: Math.max(1, input.baseWidth - leftInset - rightInset),
    x: input.baseX + leftInset,
  }
}

export type SidebarRowLayout = {
  height: number
  top: number
}

export type SidebarPendingDropLike = {
  tabId: number
  tabIds?: readonly number[]
  targetGroupId: string | null
  targetOrderIndex?: number
}

export type PreparedSidebarRect = SidebarTabGroupSlotRect & {
  left: number
  right: number
  width: number
  x: number
  y: number
}

export type PreparedSidebarSlot<TabEntry extends { slotId: string }> =
  SidebarTabGroupSlot<TabEntry> & {
    key: string
    rect: PreparedSidebarRect
    tabIds: readonly number[]
  }

export type SidebarOrderItemKind = 'empty-folder-group' | 'group' | 'tab-slot'

export type SidebarOrderItemReverseReleaseMode = 'adjacent' | 'source'

export type SidebarOrderItem = {
  id: string
  kind: SidebarOrderItemKind
  orderSize: number
  reverseReleaseMode: SidebarOrderItemReverseReleaseMode
  tabIds: readonly number[]
}

export type PreparedSidebarBlockItem = SidebarOrderItem & {
  orderMidpointY: number
  rect: PreparedSidebarRect
}

export type PreparedSidebarGroupRect = PreparedSidebarRect & {
  tabsY: number
}

export type PreparedSidebarDragGeometry<TabEntry extends { slotId: string }> = {
  allSlots: readonly PreparedSidebarSlot<TabEntry>[]
  blockItems: readonly PreparedSidebarBlockItem[]
  groupRects: ReadonlyMap<string, PreparedSidebarGroupRect>
  listRect: PreparedSidebarRect | null
  normalSlots: readonly PreparedSidebarSlot<TabEntry>[]
  pinnedGroupSlots: readonly PreparedSidebarSlot<TabEntry>[]
  tabIdToOrderIndex: ReadonlyMap<number, number>
}

export type SidebarBlockReorderPreviewState = {
  draggedItemId: string
  draggedItemKind?: SidebarOrderItemKind
  draggedTabIds: readonly number[]
  targetOrderIndex: number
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
  | (SidebarRenderRowBase & {
      kind: 'section-header'
      section: SidebarGroupSectionModel
    })
  | (SidebarRenderRowBase & { groupId: string; kind: 'group-spacer' })
  | (SidebarRenderRowBase & {
      kind: 'group-header'
      group: TabGroup
      representativeTab: TabEntry | null
      tabs: TabEntry[]
    })
  | (SidebarRenderRowBase & {
      kind: 'group-empty'
      group: TabGroup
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

type MutableSidebarGroupSectionModel = Omit<SidebarGroupSectionModel, 'groupIds' | 'tabIds'> & {
  groupIds: string[]
  tabIds: number[]
}

type SidebarSlotBlock<TabEntry> = {
  sectionId: string | null
  slots: SidebarTabGroupSlot<TabEntry>[]
}

export type SidebarLayoutSnapshot<TabEntry extends { slotId: string }> = {
  rows: SidebarRenderRow<TabEntry>[]
  totalHeight: number
}

export type SidebarRowTransformProjection = {
  active: boolean
  transforms: ReadonlyMap<string, { y: number }>
}

export function sidebarSlotKey<TabEntry extends { slotId: string }>(slot: SidebarTabGroupSlot<TabEntry>): string {
  if (slot.kind === 'group-title-slot') return `group-title:${slot.group.id}`
  return `tab-slot:${slot.entry.slotId}`
}

export function sidebarRenderRowKey<TabEntry extends { slotId: string }>(row: SidebarRenderRow<TabEntry>): string {
  return row.renderKey
}

export function isSidebarGroupOrderItemKind(
  kind: SidebarOrderItemKind,
): kind is 'empty-folder-group' | 'group' {
  return kind === 'empty-folder-group' || kind === 'group'
}

export function sidebarOrderItemKindForGroup(
  group: Pick<TabGroup, 'kind' | 'projectId' | 'tabIds'>,
): SidebarOrderItemKind {
  return group.tabIds.length === 0 && isProjectFolderTabGroup(group)
    ? 'empty-folder-group'
    : 'group'
}

export function sidebarOrderItemReverseReleaseMode(
  kind: SidebarOrderItemKind,
): SidebarOrderItemReverseReleaseMode {
  return kind === 'empty-folder-group' ? 'adjacent' : 'source'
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

export function buildPreparedSidebarDragGeometry<TabEntry extends { slotId: string }>(
  input: {
    blockItems?: readonly PreparedSidebarBlockItem[]
    groupRects?: ReadonlyMap<string, PreparedSidebarGroupRect>
    listRect?: PreparedSidebarRect | null
    normalSlots: readonly PreparedSidebarSlot<TabEntry>[]
    pinnedGroupSlots?: readonly PreparedSidebarSlot<TabEntry>[]
  },
): PreparedSidebarDragGeometry<TabEntry> {
  const pinnedGroupSlots = [...(input.pinnedGroupSlots ?? [])]
  const normalSlots = [...input.normalSlots]
  const allSlots = [...pinnedGroupSlots, ...normalSlots]
  const tabIdToOrderIndex = new Map<number, number>()
  let orderIndex = 0

  for (const slot of allSlots) {
    for (const tabId of slot.tabIds) {
      if (!tabIdToOrderIndex.has(tabId)) {
        tabIdToOrderIndex.set(tabId, orderIndex)
      }
      orderIndex += 1
    }
  }

  return {
    allSlots,
    blockItems: [...(input.blockItems ?? [])],
    groupRects: new Map(input.groupRects ?? []),
    listRect: input.listRect ?? null,
    normalSlots,
    pinnedGroupSlots,
    tabIdToOrderIndex,
  }
}

export function resolvePreparedSidebarSlotDropTarget<TabEntry extends { slotId: string }>(
  input: {
    allowedCollapsedGroupId?: string | null
    bottomExitBufferPx: number
    bottomExitGroupId?: string | null
    canDropOnGroupTitle?: (slot: Extract<PreparedSidebarSlot<TabEntry>, { kind: 'group-title-slot' }>) => boolean
    draggedSlotBoundaryOffsetPx: number
    draggedTabIds: readonly number[]
    groupTitleTopEntryInsetPx: number
    pointerClientY: number
    slots: readonly PreparedSidebarSlot<TabEntry>[]
  },
): { orderIndex: number; targetGroup: TabGroupMembershipTarget } {
  const allowedCollapsedGroupId = input.allowedCollapsedGroupId ?? null
  return resolveSidebarSlotDropTarget(
    input.slots,
    input.draggedTabIds,
    input.pointerClientY,
    input.bottomExitBufferPx,
    (slot) => {
      if (
        slot.kind === 'group-title-slot' &&
        slot.group.collapsed &&
        slot.group.id === allowedCollapsedGroupId
      ) {
        return []
      }
      return slot.tabIds
    },
    (slot) => slot.rect,
    {
      bottomExitGroupId: input.bottomExitGroupId ?? null,
      canDropOnGroupTitle: (slot) =>
        input.canDropOnGroupTitle?.(slot) ??
        (!slot.group.collapsed || slot.group.id === allowedCollapsedGroupId),
      draggedSlotBoundaryOffsetPx: input.draggedSlotBoundaryOffsetPx,
      groupTitleTopEntryInsetPx: input.groupTitleTopEntryInsetPx,
    },
  )
}

export function findPreparedCollapsedGroupTitleAtPointer<TabEntry extends { slotId: string }>(
  slots: readonly PreparedSidebarSlot<TabEntry>[],
  pointerClientY: number,
): string | null {
  for (const slot of slots) {
    if (slot.kind !== 'group-title-slot' || !slot.group.collapsed) continue
    if (pointerClientY >= slot.rect.top && pointerClientY <= slot.rect.bottom) {
      return slot.group.id
    }
  }
  return null
}

export type PreparedSidebarBlockDragComparison = {
  draggedComparisonY: number
  draggedLeadingEdgeY: number
  draggedOrderMidpointY: number
  draggedUsesOrderMidpoint: boolean
}

export function resolvePreparedSidebarBlockDragComparison(
  input: {
    blockItems: readonly PreparedSidebarBlockItem[]
    direction: 'down' | 'up'
    draggedBounds: { bottom: number; top: number }
    draggedItemId: string
    fallbackDraggedItem?: PreparedSidebarBlockItem | null
  },
): PreparedSidebarBlockDragComparison {
  const draggedItem =
    input.blockItems.find((item) => item.id === input.draggedItemId) ??
    input.fallbackDraggedItem ??
    null
  const draggedUsesOrderMidpoint = false
  const draggedOrderMidpointY = draggedItem && isSidebarGroupOrderItemKind(draggedItem.kind)
    ? input.draggedBounds.top + (draggedItem.orderMidpointY - draggedItem.rect.top)
    : input.direction === 'up'
      ? input.draggedBounds.top
      : input.draggedBounds.bottom
  const draggedLeadingEdgeY = input.direction === 'up'
    ? input.draggedBounds.top
    : input.draggedBounds.bottom
  return {
    draggedComparisonY: draggedUsesOrderMidpoint
      ? draggedOrderMidpointY
      : draggedLeadingEdgeY,
    draggedLeadingEdgeY,
    draggedOrderMidpointY,
    draggedUsesOrderMidpoint,
  }
}

export function resolvePreparedSidebarBlockTargetIndex(
  input: {
    blockItems: readonly PreparedSidebarBlockItem[]
    direction: 'down' | 'up'
    draggedBounds: { bottom: number; top: number }
    draggedItemId: string
    fallbackDraggedItem?: PreparedSidebarBlockItem | null
  },
): number {
  let targetIndex = 0
  let slotsBeforePointer = 0
  const dragComparison = resolvePreparedSidebarBlockDragComparison(input)

  for (const item of input.blockItems) {
    if (item.id === input.draggedItemId) continue
    const itemOrderSize = item.orderSize
    const itemMidpointY = item.rect.top + item.rect.height / 2
    if (input.direction === 'up' && dragComparison.draggedLeadingEdgeY < itemMidpointY) {
      return slotsBeforePointer
    }
    if (input.direction === 'down' && dragComparison.draggedLeadingEdgeY > itemMidpointY) {
      targetIndex = slotsBeforePointer + itemOrderSize
    }
    slotsBeforePointer += itemOrderSize
  }

  return input.direction === 'up' ? slotsBeforePointer : targetIndex
}

export function readPreparedSidebarGroupTopClientY<TabEntry extends { slotId: string }>(
  geometry: PreparedSidebarDragGeometry<TabEntry>,
  groupId: string,
): number | null {
  return geometry.groupRects.get(groupId)?.top ?? null
}

export function readPreparedSidebarGroupBottomClientY<TabEntry extends { slotId: string }>(
  geometry: PreparedSidebarDragGeometry<TabEntry>,
  groupId: string,
  excludedTabIds: ReadonlySet<number>,
): number | null {
  let bottom: number | null = null
  for (const slot of geometry.allSlots) {
    if (slot.kind === 'group-title-slot' && slot.group.id === groupId) {
      bottom = Math.max(bottom ?? Number.NEGATIVE_INFINITY, slot.rect.bottom)
      continue
    }
    if (slot.kind !== 'group-tab-slot' || slot.group.id !== groupId) continue
    if (excludedTabIds.has(slot.tabId)) continue
    bottom = Math.max(bottom ?? Number.NEGATIVE_INFINITY, slot.rect.bottom)
  }
  return bottom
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
    const countableTabCount =
      slot.kind === 'group-title-slot' &&
      sidebarOrderItemKindForGroup(slot.group) === 'empty-folder-group'
        ? 1
        : slotTabIds.filter((tabId) => !draggedTabIds.has(tabId)).length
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

export function appendSidebarEntriesForMissingTabIds<TabEntry extends { slotId: string }>(
  entries: readonly TabEntry[],
  sourceEntries: readonly TabEntry[],
  tabIds: readonly number[],
  getEntryTabIds: (entry: TabEntry) => readonly number[],
): TabEntry[] {
  if (tabIds.length === 0) return [...entries]

  const presentTabIds = new Set<number>()
  const presentSlotIds = new Set<string>()
  for (const entry of entries) {
    presentSlotIds.add(entry.slotId)
    for (const tabId of getEntryTabIds(entry)) {
      presentTabIds.add(tabId)
    }
  }

  const missingTabIds = new Set(tabIds.filter((tabId) => !presentTabIds.has(tabId)))
  if (missingTabIds.size === 0) return [...entries]

  const nextEntries = [...entries]
  for (const entry of sourceEntries) {
    if (presentSlotIds.has(entry.slotId)) continue
    if (!getEntryTabIds(entry).some((tabId) => missingTabIds.has(tabId))) continue
    nextEntries.push(entry)
    presentSlotIds.add(entry.slotId)
    for (const tabId of getEntryTabIds(entry)) {
      missingTabIds.delete(tabId)
    }
    if (missingTabIds.size === 0) break
  }

  return nextEntries
}

export function projectSidebarEntriesForPendingDrop<TabEntry extends { slotId: string }>(
  entries: readonly TabEntry[],
  pending: SidebarPendingDropLike | null,
  getEntryTabIds: (entry: TabEntry) => readonly number[],
): TabEntry[] {
  if (!pending || typeof pending.targetOrderIndex !== 'number') return [...entries]
  const draggedTabIds = new Set(pending.tabIds ?? [pending.tabId])
  const pendingEntry = entries.find((entry) =>
    getEntryTabIds(entry).some((tabId) => draggedTabIds.has(tabId)),
  )
  if (!pendingEntry) return [...entries]

  const nextEntries = entries.filter((entry) => entry.slotId !== pendingEntry.slotId)
  const targetOrderIndex = Math.max(0, Math.floor(pending.targetOrderIndex))
  let tabsBeforeEntry = 0

  for (let index = 0; index < nextEntries.length; index++) {
    const entry = nextEntries[index]
    if (!entry) continue
    if (targetOrderIndex <= tabsBeforeEntry) {
      return [
        ...nextEntries.slice(0, index),
        pendingEntry,
        ...nextEntries.slice(index),
      ]
    }
    tabsBeforeEntry += Math.max(1, getEntryTabIds(entry).length)
  }

  return [...nextEntries, pendingEntry]
}

export function projectSidebarEntriesForBlockReorderPreview<TabEntry extends { slotId: string }>(
  entries: readonly TabEntry[],
  preview: SidebarBlockReorderPreviewState | null,
  getEntryTabIds: (entry: TabEntry) => readonly number[],
): TabEntry[] {
  if (!preview) return [...entries]
  const draggedTabIds = new Set(preview.draggedTabIds)
  if (draggedTabIds.size === 0) return [...entries]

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

  const targetOrderIndex = Math.max(0, Math.floor(preview.targetOrderIndex))
  let tabsBeforeEntry = 0
  for (let index = 0; index < remainingEntries.length; index++) {
    const entry = remainingEntries[index]
    if (!entry) continue
    if (targetOrderIndex <= tabsBeforeEntry) {
      return [
        ...remainingEntries.slice(0, index),
        ...draggedEntries,
        ...remainingEntries.slice(index),
      ]
    }
    tabsBeforeEntry += Math.max(1, getEntryTabIds(entry).length)
  }

  return [...remainingEntries, ...draggedEntries]
}

export function projectSidebarTabGroupsForBlockReorderPreview(
  groups: readonly TabGroup[],
  preview: SidebarBlockReorderPreviewState | null,
): TabGroup[] {
  if (!preview?.draggedItemId.startsWith('group:')) return [...groups]
  const groupId = preview.draggedItemId.slice('group:'.length)
  if (preview.draggedItemKind && preview.draggedItemKind !== 'empty-folder-group') {
    return [...groups]
  }
  let projected = false
  const targetOrderIndex = Math.max(0, Math.floor(preview.targetOrderIndex))
  const nextGroups = groups.map((group) => {
    if (
      group.id !== groupId ||
      group.tabIds.length > 0 ||
      !isProjectFolderTabGroup(group)
    ) {
      return group
    }
    projected = true
    return {
      ...group,
      emptyGroupOrderIndex: targetOrderIndex,
    }
  })
  return projected ? nextGroups : [...groups]
}

function sidebarSlotBlockSectionId<TabEntry>(
  slot: SidebarTabGroupSlot<TabEntry>,
  sectionByGroupId?: ReadonlyMap<string, SidebarGroupSectionModel>,
): string | null {
  if (slot.kind !== 'group-title-slot' && slot.kind !== 'group-tab-slot') return null
  return sectionByGroupId?.get(slot.group.id)?.id ?? null
}

function collectSidebarSlotBlocks<TabEntry>(
  slots: readonly SidebarTabGroupSlot<TabEntry>[],
  sectionByGroupId?: ReadonlyMap<string, SidebarGroupSectionModel>,
): SidebarSlotBlock<TabEntry>[] {
  const blocks: SidebarSlotBlock<TabEntry>[] = []

  for (let slotIndex = 0; slotIndex < slots.length; slotIndex++) {
    const slot = slots[slotIndex]
    if (slot.kind === 'group-title-slot') {
      const groupId = slot.group.id
      const blockSlots: SidebarTabGroupSlot<TabEntry>[] = [slot]
      while (slotIndex + 1 < slots.length) {
        const nextSlot = slots[slotIndex + 1]
        if (nextSlot?.kind !== 'group-tab-slot' || nextSlot.group.id !== groupId) break
        slotIndex += 1
        blockSlots.push(nextSlot)
      }
      blocks.push({
        sectionId: sidebarSlotBlockSectionId(slot, sectionByGroupId),
        slots: blockSlots,
      })
      continue
    }

    blocks.push({
      sectionId: sidebarSlotBlockSectionId(slot, sectionByGroupId),
      slots: [slot],
    })
  }

  return blocks
}

export function coalesceRepeatedSidebarSectionSlots<TabEntry>(
  slots: readonly SidebarTabGroupSlot<TabEntry>[],
  sectionByGroupId?: ReadonlyMap<string, SidebarGroupSectionModel>,
): readonly SidebarTabGroupSlot<TabEntry>[] {
  if (!sectionByGroupId || sectionByGroupId.size === 0) return slots

  // Source projects can own multiple groups, such as the root project and its worktrees.
  // Keep those blocks together so one logical section renders one header.
  const blocks = collectSidebarSlotBlocks(slots, sectionByGroupId)
  const blocksBySectionId = new Map<string, SidebarSlotBlock<TabEntry>[]>()
  const seenSectionIds = new Set<string>()
  let hasRepeatedSection = false

  for (const block of blocks) {
    if (!block.sectionId) continue
    const sectionBlocks = blocksBySectionId.get(block.sectionId) ?? []
    sectionBlocks.push(block)
    blocksBySectionId.set(block.sectionId, sectionBlocks)
    if (seenSectionIds.has(block.sectionId)) {
      hasRepeatedSection = true
    } else {
      seenSectionIds.add(block.sectionId)
    }
  }

  if (!hasRepeatedSection) return slots

  const emittedSectionIds = new Set<string>()
  const coalescedBlocks: SidebarSlotBlock<TabEntry>[] = []
  for (const block of blocks) {
    if (!block.sectionId) {
      coalescedBlocks.push(block)
      continue
    }
    if (emittedSectionIds.has(block.sectionId)) continue
    coalescedBlocks.push(...(blocksBySectionId.get(block.sectionId) ?? [block]))
    emittedSectionIds.add(block.sectionId)
  }

  return coalescedBlocks.flatMap((block) => block.slots)
}

export function buildSidebarLayoutSnapshot<TabEntry extends { slotId: string }>(
  input: {
    hoverInsertionState?: SidebarHoverInsertion | null
    metrics?: SidebarLayoutMetrics
    pendingGroupDrop?: SidebarPendingDropLike | null
    sectionByGroupId?: ReadonlyMap<string, SidebarGroupSectionModel>
    slots: readonly SidebarTabGroupSlot<TabEntry>[]
  },
): SidebarLayoutSnapshot<TabEntry> {
  const metrics = input.metrics ?? SIDEBAR_LAYOUT_METRICS
  const slots = coalesceRepeatedSidebarSectionSlots(input.slots, input.sectionByGroupId)
  const rows: SidebarRenderRowWithoutLayout<TabEntry>[] = []
  let currentSectionId: string | null = null
  let currentSectionSegment: MutableSidebarGroupSectionModel | null = null
  const sectionHeaderOccurrenceById = new Map<string, number>()

  for (let slotIndex = 0; slotIndex < slots.length; slotIndex++) {
    const slot = slots[slotIndex]
    if (slot.kind === 'group-title-slot') {
      const section = input.sectionByGroupId?.get(slot.group.id) ?? null
      if (section && currentSectionId !== section.id) {
        const occurrence = sectionHeaderOccurrenceById.get(section.id) ?? 0
        sectionHeaderOccurrenceById.set(section.id, occurrence + 1)
        const sectionHeaderKey = occurrence === 0
          ? `section-header:${section.id}`
          : `section-header:${section.id}:${occurrence}`
        currentSectionSegment = {
          ...section,
          empty: true,
          groupIds: [],
          rowCount: 0,
          tabIds: [],
        }
        rows.push({
          key: sectionHeaderKey,
          kind: 'section-header',
          motionKey: sectionHeaderKey,
          renderKey: sectionHeaderKey,
          section: currentSectionSegment,
        })
      }
      currentSectionId = section?.id ?? null
      if (!section) {
        currentSectionSegment = null
      } else if (currentSectionSegment) {
        currentSectionSegment.empty = false
        currentSectionSegment.groupIds.push(slot.group.id)
        currentSectionSegment.rowCount = currentSectionSegment.groupIds.length
        currentSectionSegment.tabIds.push(...slot.group.tabIds)
      }
      if (section?.collapsed) {
        continue
      }
      rows.push({
        key: `group-header:${slot.group.id}`,
        kind: 'group-header',
        group: slot.group,
        motionKey: `group-header:${slot.group.id}`,
        representativeTab: slot.representativeTab,
        renderKey: `group-header:${slot.group.id}`,
        tabs: [...slot.tabs],
      })
      if (
        !slot.group.collapsed &&
        slot.group.tabIds.length === 0 &&
        isProjectFolderTabGroup(slot.group)
      ) {
        rows.push({
          key: `group-empty:${slot.group.id}`,
          kind: 'group-empty',
          group: slot.group,
          motionKey: `group-empty:${slot.group.id}`,
          renderKey: `group-empty:${slot.group.id}`,
        })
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
    if (slot.kind === 'group-tab-slot') {
      const section = input.sectionByGroupId?.get(slot.group.id) ?? null
      if (section?.collapsed) {
        continue
      }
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
      const nextSlot = slots[slotIndex + 1]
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
    currentSectionId = null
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
        : row.kind === 'group-empty'
          ? metrics.groupEmptyHeight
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

export function buildSidebarRowTransformProjection<TabEntry extends { slotId: string }>(
  input: {
    base: SidebarLayoutSnapshot<TabEntry>
    projected: SidebarLayoutSnapshot<TabEntry>
    skippedMotionKeys?: ReadonlySet<string>
  },
): SidebarRowTransformProjection {
  const projectedRowsByMotionKey = new Map(
    input.projected.rows.map((row) => [row.motionKey, row]),
  )
  const skippedMotionKeys = input.skippedMotionKeys ?? new Set<string>()
  const transforms = new Map<string, { y: number }>()

  for (const row of input.base.rows) {
    if (skippedMotionKeys.has(row.motionKey)) continue
    const projectedRow = projectedRowsByMotionKey.get(row.motionKey)
    if (!projectedRow) continue
    const y = projectedRow.layout.top - row.layout.top
    if (Math.abs(y) < 0.5) continue
    transforms.set(row.renderKey, { y })
  }

  return {
    active: transforms.size > 0,
    transforms,
  }
}
