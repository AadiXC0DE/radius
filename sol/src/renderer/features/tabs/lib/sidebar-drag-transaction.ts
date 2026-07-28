import { projectSidebarTabGroupsForPreview } from './sidebar-drag-model.ts'
import {
  buildSidebarLayoutSnapshot,
  buildSidebarRowTransformProjection,
  buildSidebarSlotsWithPlaceholder,
  projectSidebarEntriesForBlockReorderPreview,
  projectSidebarEntriesForPendingDrop,
  projectSidebarTabGroupsForBlockReorderPreview,
  SIDEBAR_LAYOUT_METRICS,
  type SidebarBlockReorderPreviewState,
  type SidebarHoverInsertion,
  type SidebarLayoutSnapshot,
  type SidebarOrderItemKind,
  type SidebarRowTransformProjection,
  type SidebarSourceGroupPlaceholder,
} from './sidebar-layout-model.ts'
import type { SidebarGroupSectionModel } from './sidebar-sections.ts'
import {
  resolveSidebarPendingGroupDropVisualGroupId,
  type SidebarPendingGroupDropProjection,
} from './sidebar-pending-group-drop.ts'
import {
  isProjectFolderTabGroup,
  type TabGroup,
} from '../groups/tab-groups.ts'

export type SidebarDragTransactionProjectionTarget =
  | {
      kind: 'block-reorder'
      previewState: SidebarBlockReorderPreviewState
    }
  | {
      kind: 'pending-drop'
      pendingGroupDrop: SidebarPendingGroupDropProjection
    }

export type SidebarDragTargetSignature = string

export type SidebarRuntimeTransformTargetLayout = {
  height: number
  top: number
}

export type SidebarRuntimeTransformCommand = {
  containerHeightPx?: number | null
  groupBackgroundHeights: ReadonlyMap<string, string>
  targetLayout: SidebarRuntimeTransformTargetLayout | null
  transforms: ReadonlyMap<string, string>
}

export const SIDEBAR_FOOTER_RUNTIME_ROW_KEY = 'sidebar-footer:new-tab'

export type PreparedSidebarDragTargetCommand = {
  runtimeCommand: SidebarRuntimeTransformCommand
  signature: SidebarDragTargetSignature
}

export type PreparedSidebarDragTargetTable = {
  commands: ReadonlyMap<SidebarDragTargetSignature, PreparedSidebarDragTargetCommand>
}

export type SidebarDragTransactionActiveDrag = {
  blockDraggedItemId?: string | null
  blockDraggedItemKind?: SidebarOrderItemKind | null
  draggedTabIds?: readonly number[]
  sourceGroupId?: string | null
}

export type SidebarDragTransactionLayoutScope = 'normal' | 'pinned-groups'

export type SidebarDragProjectedLayoutSnapshot<TabEntry extends { slotId: string }> = {
  layout: SidebarLayoutSnapshot<TabEntry>
  supplementalTransforms?: ReadonlyMap<string, { y: number }>
}

export type PreparedSidebarDragTransaction<TabEntry extends { slotId: string }> = {
  activeDrag: SidebarDragTransactionActiveDrag
  baseLayout: SidebarLayoutSnapshot<TabEntry>
  dragSourceGroupPlaceholder: SidebarSourceGroupPlaceholder | null
  entries: readonly TabEntry[]
  getEntryTabIds: (entry: TabEntry) => readonly number[]
  getTabId: (entry: TabEntry) => number
  hoverInsertionState: SidebarHoverInsertion | null
  layoutScope: SidebarDragTransactionLayoutScope
  normalGroups: readonly TabGroup[]
  pinningPreviewTabId: number | null
  pinningPreviewTabIsGrouped: boolean
  /** Projects raw row layout into the same visual coordinate space as baseLayout. */
  projectLayoutSnapshot?: (
    layout: SidebarLayoutSnapshot<TabEntry>,
  ) => SidebarDragProjectedLayoutSnapshot<TabEntry>
  sectionByGroupId: ReadonlyMap<string, SidebarGroupSectionModel>
  shouldUsePinnedPreviewPlaceholder: boolean
  sourceGroupBelongsToNormalLayout: boolean
  tabGroups: readonly TabGroup[]
  targetTable: PreparedSidebarDragTargetTable
}

export function prepareSidebarDragTransaction<TabEntry extends { slotId: string }>(
  input: Omit<PreparedSidebarDragTransaction<TabEntry>, 'layoutScope' | 'sectionByGroupId' | 'targetTable'> & {
    layoutScope?: SidebarDragTransactionLayoutScope
    sectionByGroupId?: ReadonlyMap<string, SidebarGroupSectionModel>
  },
): PreparedSidebarDragTransaction<TabEntry> {
  const transaction: PreparedSidebarDragTransaction<TabEntry> = {
    ...input,
    activeDrag: {
      ...input.activeDrag,
      draggedTabIds: input.activeDrag.draggedTabIds ? [...input.activeDrag.draggedTabIds] : undefined,
    },
    baseLayout: {
      rows: [...input.baseLayout.rows],
      totalHeight: input.baseLayout.totalHeight,
    },
    entries: [...input.entries],
    layoutScope: input.layoutScope ?? 'normal',
    normalGroups: input.normalGroups.map((group) => ({ ...group, tabIds: [...group.tabIds] })),
    sectionByGroupId: new Map(input.sectionByGroupId ?? []),
    tabGroups: input.tabGroups.map((group) => ({ ...group, tabIds: [...group.tabIds] })),
    targetTable: { commands: new Map() },
  }
  transaction.targetTable = prepareSidebarDragTargetTable(transaction)
  return transaction
}

function pendingDropSignature(pending: SidebarPendingGroupDropProjection): string {
  const preview = pending.previewState
  return [
    'pending',
    pending.tabId,
    pending.tabIds?.join(',') ?? pending.tabId,
    pending.sourceGroupId ?? 'none',
    pending.sourceGroupPlaceholderSide ?? 'none',
    pending.targetGroupId ?? 'none',
    pending.targetGroupTabIndex ?? 'none',
    pending.targetOrderIndex,
    preview?.kind ?? 'none',
    preview?.direction ?? 'none',
    preview?.sourceGroupId ?? 'none',
    preview?.targetGroupId ?? 'none',
    preview?.targetGroupTabIndex ?? 'none',
    preview?.targetOrderIndex ?? 'none',
  ].join(':')
}

function blockReorderSignature(preview: SidebarBlockReorderPreviewState): string {
  return [
    'block',
    preview.draggedItemId,
    preview.draggedTabIds.join(','),
    preview.targetOrderIndex,
  ].join(':')
}

export function sidebarDragTransactionTargetSignature(
  target: SidebarDragTransactionProjectionTarget,
): SidebarDragTargetSignature {
  return target.kind === 'pending-drop'
    ? pendingDropSignature(target.pendingGroupDrop)
    : blockReorderSignature(target.previewState)
}

function runtimeTransformTranslateY(y: number): string {
  return `translate3d(0, ${Math.round(y * 100) / 100}px, 0)`
}

function runtimeTransformY(transform: string): number | null {
  const match = /^translate3d\(0,\s*(-?\d+(?:\.\d+)?)px,\s*0\)$/.exec(transform)
  if (!match) return null
  const value = Number(match[1])
  return Number.isFinite(value) ? value : null
}

/**
 * A cross-section tab drag has one logical preview but two layout surfaces:
 * the source surface vacates the row while the target surface opens it. Merge
 * those prepared commands before mutating the DOM so shared rows receive the
 * net displacement exactly once. Pinned-group commands omit the inline footer
 * because their container-height override already moves it through layout;
 * only the transform-projected normal surface compensates the footer.
 */
export function mergeSidebarRuntimeTransformCommands(
  commands: readonly SidebarRuntimeTransformCommand[],
): SidebarRuntimeTransformCommand {
  const transformYs = new Map<string, number>()
  const passthroughTransforms = new Map<string, string>()
  const groupBackgroundHeights = new Map<string, string>()
  let containerHeightPx: number | null = null
  let targetLayout: SidebarRuntimeTransformTargetLayout | null = null

  for (const command of commands) {
    if (containerHeightPx === null && command.containerHeightPx !== null && command.containerHeightPx !== undefined) {
      containerHeightPx = command.containerHeightPx
    }
    if (targetLayout === null && command.targetLayout) {
      targetLayout = command.targetLayout
    }
    for (const [groupId, height] of command.groupBackgroundHeights) {
      groupBackgroundHeights.set(groupId, height)
    }
    for (const [rowKey, transform] of command.transforms) {
      const y = runtimeTransformY(transform)
      if (y === null) {
        passthroughTransforms.set(rowKey, transform)
        continue
      }
      transformYs.set(rowKey, (transformYs.get(rowKey) ?? 0) + y)
    }
  }

  const transforms = new Map<string, string>(passthroughTransforms)
  for (const [rowKey, y] of transformYs) {
    if (Math.abs(y) < 0.5) {
      transforms.delete(rowKey)
      continue
    }
    transforms.set(rowKey, runtimeTransformTranslateY(y))
  }

  return {
    containerHeightPx,
    groupBackgroundHeights,
    targetLayout,
    transforms,
  }
}

export function createSidebarRuntimeTransformCommand(
  projection: SidebarRowTransformProjection,
  targetLayout: SidebarRuntimeTransformTargetLayout | null = null,
  groupBackgroundHeights: ReadonlyMap<string, string> = new Map(),
  footerTransformY: number | null = null,
  containerHeightPx: number | null = null,
): SidebarRuntimeTransformCommand {
  const transforms = new Map<string, string>()
  for (const [rowKey, transform] of projection.transforms) {
    transforms.set(rowKey, runtimeTransformTranslateY(transform.y))
  }
  if (footerTransformY !== null && Math.abs(footerTransformY) >= 0.5) {
    transforms.set(SIDEBAR_FOOTER_RUNTIME_ROW_KEY, runtimeTransformTranslateY(footerTransformY))
  }
  return {
    containerHeightPx,
    groupBackgroundHeights: new Map(groupBackgroundHeights),
    targetLayout,
    transforms,
  }
}

function rowContainsDraggedTab(
  row: { entry?: unknown; tabId?: number },
  draggedTabIds: ReadonlySet<number>,
): boolean {
  if (row.tabId !== undefined && draggedTabIds.has(row.tabId)) return true
  const entry = row.entry as { leaves?: readonly { tabId: number }[] } | undefined
  return entry?.leaves?.some((leaf) => draggedTabIds.has(leaf.tabId)) ?? false
}

function resolvePendingDropTargetLayout<TabEntry extends { slotId: string }>(
  projectedLayout: SidebarLayoutSnapshot<TabEntry>,
  pendingGroupDrop: SidebarPendingGroupDropProjection | null,
): SidebarRuntimeTransformTargetLayout | null {
  if (!pendingGroupDrop) return null

  const draggedTabIds = new Set(pendingGroupDrop.tabIds ?? [pendingGroupDrop.tabId])
  const targetRow = projectedLayout.rows.find((row) => {
    if (pendingGroupDrop.targetGroupId) {
      return (
        row.kind === 'group-tab' &&
        row.group.id === pendingGroupDrop.targetGroupId &&
        rowContainsDraggedTab(row, draggedTabIds)
      )
    }
    return row.kind === 'ungrouped-tab' && rowContainsDraggedTab(row, draggedTabIds)
  })

  return targetRow
    ? {
        height: targetRow.layout.height,
        top: targetRow.layout.top,
      }
    : null
}

function resolveGroupBackgroundHeight<TabEntry extends { slotId: string }>(
  layout: SidebarLayoutSnapshot<TabEntry>,
  groupId: string,
): number | null {
  let headerTop: number | null = null
  let headerBottom: number | null = null
  let lastTabBottom: number | null = null

  for (const row of layout.rows) {
    if (row.kind === 'group-header' && row.group.id === groupId) {
      headerTop = row.layout.top
      headerBottom = row.layout.top + row.layout.height
      continue
    }
    if ((row.kind === 'group-tab' || row.kind === 'group-empty') && row.group.id === groupId) {
      lastTabBottom = row.layout.top + row.layout.height
    }
  }

  if (headerTop === null || headerBottom === null) return null
  const visualBottom = lastTabBottom ?? headerBottom
  return visualBottom - headerTop +
    (lastTabBottom === null ? 0 : SIDEBAR_LAYOUT_METRICS.groupBackgroundBottomPadding)
}

function resolveRuntimeGroupBackgroundHeights<TabEntry extends { slotId: string }>(
  baseLayout: SidebarLayoutSnapshot<TabEntry>,
  projectedLayout: SidebarLayoutSnapshot<TabEntry>,
  pendingGroupDrop: SidebarPendingGroupDropProjection | null,
): Map<string, string> {
  if (!pendingGroupDrop) return new Map()
  const groupIds = new Set<string>()
  const visualGroupId = resolveSidebarPendingGroupDropVisualGroupId(pendingGroupDrop)
  if (visualGroupId) groupIds.add(visualGroupId)

  const groupBackgroundHeights = new Map<string, string>()
  for (const groupId of groupIds) {
    const baseHeight = resolveGroupBackgroundHeight(baseLayout, groupId) ?? 0
    const projectedHeight = resolveGroupBackgroundHeight(projectedLayout, groupId) ?? 0
    const height = Math.max(baseHeight, projectedHeight)
    if (height > 0) {
      groupBackgroundHeights.set(groupId, `${Math.round(height * 100) / 100}px`)
    }
  }
  return groupBackgroundHeights
}

function buildSkippedMotionKeys(input: {
  blockReorderPreviewState?: SidebarBlockReorderPreviewState | null
  pendingGroupDrop?: SidebarPendingGroupDropProjection | null
}): Set<string> {
  const skippedMotionKeys = new Set<string>()
  if (input.pendingGroupDrop) {
    for (const tabId of input.pendingGroupDrop.tabIds ?? [input.pendingGroupDrop.tabId]) {
      skippedMotionKeys.add(`tab:${tabId}`)
    }
  }
  if (input.blockReorderPreviewState) {
    for (const tabId of input.blockReorderPreviewState.draggedTabIds) {
      skippedMotionKeys.add(`tab:${tabId}`)
    }
    if (input.blockReorderPreviewState.draggedItemId.startsWith('group:')) {
      const groupId = input.blockReorderPreviewState.draggedItemId.slice('group:'.length)
      skippedMotionKeys.add(`group-header:${groupId}`)
      skippedMotionKeys.add(`group-empty:${groupId}`)
      skippedMotionKeys.add(`group-spacer:${groupId}`)
    }
  }
  return skippedMotionKeys
}

function runtimeProjectionHasEquivalentMotionKeys<TabEntry extends { slotId: string }>(
  baseLayout: SidebarLayoutSnapshot<TabEntry>,
  projectedLayout: SidebarLayoutSnapshot<TabEntry>,
  skippedMotionKeys: ReadonlySet<string>,
): boolean {
  const baseMotionKeys = new Set(
    baseLayout.rows
      .map((row) => row.motionKey)
      .filter((motionKey) => !skippedMotionKeys.has(motionKey)),
  )
  const projectedMotionKeys = new Set(
    projectedLayout.rows
      .map((row) => row.motionKey)
      .filter((motionKey) => !skippedMotionKeys.has(motionKey)),
  )
  if (baseMotionKeys.size !== projectedMotionKeys.size) return false
  for (const motionKey of baseMotionKeys) {
    if (!projectedMotionKeys.has(motionKey)) return false
  }
  return true
}

function pendingDropTargetsTransactionLayout<TabEntry extends { slotId: string }>(
  transaction: PreparedSidebarDragTransaction<TabEntry>,
  pendingGroupDrop: SidebarPendingGroupDropProjection,
): boolean {
  const pendingTargetGroup = pendingGroupDrop.targetGroupId
    ? transaction.tabGroups.find((group) => group.id === pendingGroupDrop.targetGroupId) ?? null
    : null
  return transaction.layoutScope === 'pinned-groups'
    ? pendingTargetGroup?.pinned === true
    : !pendingGroupDrop.targetGroupId || pendingTargetGroup?.pinned !== true
}

function transactionBaseLayoutContainsDraggedTab<TabEntry extends { slotId: string }>(
  transaction: PreparedSidebarDragTransaction<TabEntry>,
  pendingGroupDrop: SidebarPendingGroupDropProjection,
): boolean {
  const draggedTabIds = new Set(pendingGroupDrop.tabIds ?? [pendingGroupDrop.tabId])
  return transaction.baseLayout.rows.some((row) => rowContainsDraggedTab(row, draggedTabIds))
}

function projectTransactionEntriesForPendingDrop<TabEntry extends { slotId: string }>(
  transaction: PreparedSidebarDragTransaction<TabEntry>,
  entries: readonly TabEntry[],
  pendingGroupDrop: SidebarPendingGroupDropProjection,
): TabEntry[] {
  if (!pendingGroupDrop.targetGroupId) {
    return projectSidebarEntriesForPendingDrop(
      entries,
      pendingGroupDrop,
      transaction.getEntryTabIds,
    )
  }

  const targetGroup = transaction.normalGroups.find(
    (group) => group.id === pendingGroupDrop.targetGroupId,
  )
  if (!targetGroup) {
    return projectSidebarEntriesForPendingDrop(
      entries,
      pendingGroupDrop,
      transaction.getEntryTabIds,
    )
  }

  const draggedTabIds = new Set(
    pendingGroupDrop.tabIds ?? [pendingGroupDrop.tabId],
  )
  const pendingEntry = entries.find((entry) =>
    transaction.getEntryTabIds(entry).some((tabId) => draggedTabIds.has(tabId)),
  )
  if (!pendingEntry) return [...entries]

  const remainingTargetTabIds = new Set(
    targetGroup.tabIds.filter((tabId) => !draggedTabIds.has(tabId)),
  )
  if (remainingTargetTabIds.size === 0) {
    return projectSidebarEntriesForPendingDrop(
      entries,
      pendingGroupDrop,
      transaction.getEntryTabIds,
    )
  }

  const entriesWithoutPending = entries.filter((entry) => entry.slotId !== pendingEntry.slotId)
  const targetGroupAnchorIndex = entriesWithoutPending.findIndex((entry) =>
    transaction.getEntryTabIds(entry).some((tabId) => remainingTargetTabIds.has(tabId)),
  )
  if (targetGroupAnchorIndex < 0) {
    return projectSidebarEntriesForPendingDrop(
      entries,
      pendingGroupDrop,
      transaction.getEntryTabIds,
    )
  }

  // The entry list chooses where a group block is emitted, while the projected
  // group's tabIds choose the order inside that block. Anchor an incoming entry
  // at the target group's existing block so a group-relative index of zero
  // cannot move the whole group (or its project section) to global index zero.
  return [
    ...entriesWithoutPending.slice(0, targetGroupAnchorIndex),
    pendingEntry,
    ...entriesWithoutPending.slice(targetGroupAnchorIndex),
  ]
}

type SidebarDragTransactionProjectionResult = {
  containerHeightPx: number | null
  footerTransformY: number | null
  groupBackgroundHeights: ReadonlyMap<string, string>
  projection: SidebarRowTransformProjection
  targetLayout: SidebarRuntimeTransformTargetLayout | null
}

function computeSidebarDragTransactionProjectionResult<TabEntry extends { slotId: string }>(
  transaction: PreparedSidebarDragTransaction<TabEntry>,
  target: SidebarDragTransactionProjectionTarget,
): SidebarDragTransactionProjectionResult | null {
  const pendingGroupDrop = target.kind === 'pending-drop' ? target.pendingGroupDrop : null
  const blockReorderPreviewState = target.kind === 'block-reorder' ? target.previewState : null
  const previewTabIds = new Set(
    [transaction.pinningPreviewTabId].filter((tabId): tabId is number =>
      typeof tabId === 'number'
    ),
  )
  const baseEntries = previewTabIds.size === 0
    ? [...transaction.entries]
    : transaction.entries.filter((entry) =>
        !transaction.getEntryTabIds(entry).some((tabId) => previewTabIds.has(tabId))
      )
  const pendingTargetsTransactionLayout = pendingGroupDrop
    ? pendingDropTargetsTransactionLayout(transaction, pendingGroupDrop)
    : false
  const draggedEntryInTransactionEntries = Boolean(
    pendingGroupDrop &&
    baseEntries.some((entry) =>
      transaction.getEntryTabIds(entry).some((tabId) =>
        (pendingGroupDrop.tabIds ?? [pendingGroupDrop.tabId]).includes(tabId),
      ),
    ),
  )
  const draggedEntryInBaseLayout = Boolean(
    pendingGroupDrop && transactionBaseLayoutContainsDraggedTab(transaction, pendingGroupDrop),
  )
  const canProjectPendingDrop = Boolean(
    pendingGroupDrop &&
    (
      (pendingTargetsTransactionLayout && draggedEntryInTransactionEntries) ||
      (!pendingTargetsTransactionLayout && draggedEntryInBaseLayout)
    ),
  )
  const canProjectBlockReorder = blockReorderPreviewState !== null
  if (!canProjectPendingDrop && !canProjectBlockReorder) {
    return null
  }

  const draggedTabIds = new Set(
    pendingGroupDrop?.tabIds ?? (pendingGroupDrop ? [pendingGroupDrop.tabId] : []),
  )
  const projectedEntries = pendingGroupDrop
    ? pendingTargetsTransactionLayout
      ? projectTransactionEntriesForPendingDrop(transaction, baseEntries, pendingGroupDrop)
      : baseEntries.filter((entry) =>
          !transaction.getEntryTabIds(entry).some((tabId) => draggedTabIds.has(tabId))
        )
    : baseEntries
  const projectedBlockEntries = projectSidebarEntriesForBlockReorderPreview(
    projectedEntries,
    blockReorderPreviewState,
    transaction.getEntryTabIds,
  )
  const projectedGroupsBase = projectSidebarTabGroupsForPreview(
    transaction.normalGroups,
    pendingGroupDrop,
  )
  const projectedPendingGroups =
    !transaction.pinningPreviewTabIsGrouped || transaction.pinningPreviewTabId === null
      ? projectedGroupsBase
      : projectedGroupsBase
          .map((group) => ({
            ...group,
            tabIds: group.tabIds.filter((tabId) => tabId !== transaction.pinningPreviewTabId),
          }))
          .filter((group) => group.tabIds.length > 0 || isProjectFolderTabGroup(group))
  const projectedGroups = projectSidebarTabGroupsForBlockReorderPreview(
    projectedPendingGroups,
    blockReorderPreviewState,
  )
  const targetGroupBelongsToNormalLayout =
    !pendingGroupDrop?.targetGroupId ||
    transaction.normalGroups.some((group) => group.id === pendingGroupDrop.targetGroupId)
  const projectedPlaceholderGroup =
    pendingGroupDrop &&
    transaction.dragSourceGroupPlaceholder &&
    transaction.sourceGroupBelongsToNormalLayout &&
    targetGroupBelongsToNormalLayout &&
    transaction.dragSourceGroupPlaceholder.group.id === pendingGroupDrop.sourceGroupId &&
    !projectedGroups.some((group) => group.id === transaction.dragSourceGroupPlaceholder?.group.id)
      ? transaction.dragSourceGroupPlaceholder
      : transaction.shouldUsePinnedPreviewPlaceholder
        ? transaction.dragSourceGroupPlaceholder
        : null
  const projectedSlots = buildSidebarSlotsWithPlaceholder(
    projectedBlockEntries,
    projectedGroups,
    transaction.getTabId,
    transaction.getEntryTabIds,
    projectedPlaceholderGroup,
    pendingGroupDrop?.sourceGroupPlaceholderSide ?? 'before-dragged-tab',
  )
  const rawProjectedLayout = buildSidebarLayoutSnapshot({
    hoverInsertionState: transaction.hoverInsertionState,
    pendingGroupDrop,
    sectionByGroupId: transaction.sectionByGroupId,
    slots: projectedSlots,
  })
  const projectedLayoutSnapshot = transaction.projectLayoutSnapshot
    ? transaction.projectLayoutSnapshot(rawProjectedLayout)
    : { layout: rawProjectedLayout }
  const projectedLayout = projectedLayoutSnapshot.layout
  const skippedMotionKeys = buildSkippedMotionKeys({
    blockReorderPreviewState,
    pendingGroupDrop,
  })
  // Transform-only projection cannot create or destroy non-dragged rows. Keep
  // empty-group, last-tab, and collapsed-group transitions on the structural
  // React fallback instead of leaving stale placeholders in either surface.
  if (!runtimeProjectionHasEquivalentMotionKeys(
    transaction.baseLayout,
    projectedLayout,
    skippedMotionKeys,
  )) {
    return null
  }
  const footerTransformY = transaction.layoutScope === 'pinned-groups'
    ? null
    : projectedLayout.totalHeight - transaction.baseLayout.totalHeight
  const rowProjection = buildSidebarRowTransformProjection({
    base: transaction.baseLayout,
    projected: projectedLayout,
    skippedMotionKeys,
  })
  const supplementalTransforms = projectedLayoutSnapshot.supplementalTransforms ?? new Map()
  const projection = supplementalTransforms.size === 0
    ? rowProjection
    : {
        active: rowProjection.active || [...supplementalTransforms.values()].some(({ y }) => Math.abs(y) >= 0.5),
        transforms: new Map([
          ...rowProjection.transforms,
          ...[...supplementalTransforms].filter(([, { y }]) => Math.abs(y) >= 0.5),
        ]),
      }
  return {
    containerHeightPx:
      transaction.layoutScope === 'pinned-groups' ? projectedLayout.totalHeight : null,
    footerTransformY,
    groupBackgroundHeights: resolveRuntimeGroupBackgroundHeights(
      transaction.baseLayout,
      projectedLayout,
      pendingGroupDrop,
    ),
    projection,
    targetLayout: pendingTargetsTransactionLayout
      ? resolvePendingDropTargetLayout(projectedLayout, pendingGroupDrop)
      : null,
  }
}

function computeSidebarDragTransactionProjection<TabEntry extends { slotId: string }>(
  transaction: PreparedSidebarDragTransaction<TabEntry>,
  target: SidebarDragTransactionProjectionTarget,
): SidebarRowTransformProjection | null {
  return computeSidebarDragTransactionProjectionResult(transaction, target)?.projection ?? null
}

function getTransactionDraggedTabIds<TabEntry extends { slotId: string }>(
  transaction: PreparedSidebarDragTransaction<TabEntry>,
): readonly number[] {
  if (transaction.activeDrag.draggedTabIds?.length) return transaction.activeDrag.draggedTabIds
  return transaction.entries[0] ? transaction.getEntryTabIds(transaction.entries[0]) : []
}

function getTransactionSourceGroupId<TabEntry extends { slotId: string }>(
  transaction: PreparedSidebarDragTransaction<TabEntry>,
  draggedTabIds: readonly number[],
): string | null {
  if (transaction.activeDrag.sourceGroupId !== undefined) {
    return transaction.activeDrag.sourceGroupId
  }
  return transaction.normalGroups.find((group) =>
    draggedTabIds.some((tabId) => group.tabIds.includes(tabId)),
  )?.id ?? null
}

function getNormalTabOrder<TabEntry extends { slotId: string }>(
  transaction: PreparedSidebarDragTransaction<TabEntry>,
): number[] {
  return transaction.entries.flatMap((entry) => transaction.getEntryTabIds(entry))
}

function getNormalBlockOrderLength<TabEntry extends { slotId: string }>(
  transaction: PreparedSidebarDragTransaction<TabEntry>,
): number {
  const emptyProjectGroupCount = transaction.normalGroups.filter((group) =>
    group.tabIds.length === 0 && isProjectFolderTabGroup(group)
  ).length
  return getNormalTabOrder(transaction).length + emptyProjectGroupCount
}

function getTargetGroupOrderIndex(input: {
  draggedTabIds: readonly number[]
  group: TabGroup
  normalTabOrder: readonly number[]
  targetGroupTabIndex: number
}): number {
  const draggedTabIdSet = new Set(input.draggedTabIds)
  const groupTabIdSet = new Set(input.group.tabIds)
  let groupTabIndex = 0
  let orderIndex = 0
  let firstGroupOrderIndex: number | null = null
  for (const tabId of input.normalTabOrder) {
    const isGroupTab = groupTabIdSet.has(tabId)
    if (isGroupTab && firstGroupOrderIndex === null) {
      firstGroupOrderIndex = orderIndex
    }
    if (draggedTabIdSet.has(tabId)) continue
    if (isGroupTab) {
      if (groupTabIndex >= input.targetGroupTabIndex) return orderIndex
      orderIndex += 1
      groupTabIndex += 1
      if (groupTabIndex >= input.targetGroupTabIndex) return orderIndex
      continue
    }
    orderIndex += 1
  }
	if (groupTabIndex === 0 && firstGroupOrderIndex !== null) {
	  return firstGroupOrderIndex
	}
	return orderIndex
}

function addPreparedTargetCandidate(
  candidates: Map<SidebarDragTargetSignature, SidebarDragTransactionProjectionTarget>,
  target: SidebarDragTransactionProjectionTarget,
) {
  const signature = sidebarDragTransactionTargetSignature(target)
  if (candidates.has(signature)) return
  candidates.set(signature, target)
}

function preparePendingDropTargets<TabEntry extends { slotId: string }>(
  candidates: Map<SidebarDragTargetSignature, SidebarDragTransactionProjectionTarget>,
  transaction: PreparedSidebarDragTransaction<TabEntry>,
) {
  const draggedTabIds = getTransactionDraggedTabIds(transaction)
  if (draggedTabIds.length === 0) return
  const tabId = draggedTabIds[0]
  if (tabId === undefined) return
  const sourceGroupId = getTransactionSourceGroupId(transaction, draggedTabIds)
  const normalTabOrder = getNormalTabOrder(transaction)
  const maxOrderIndex = normalTabOrder.length
  const directions = ['down', 'up'] as const
  const placeholderSides =
    sourceGroupId === null
      ? [null]
      : [null, 'before-dragged-tab', 'after-dragged-tab'] as const

  for (const direction of directions) {
    if (transaction.layoutScope === 'normal') {
      for (const sourceGroupPlaceholderSide of placeholderSides) {
        for (let targetOrderIndex = 0; targetOrderIndex <= maxOrderIndex; targetOrderIndex += 1) {
          addPreparedTargetCandidate(candidates, {
            kind: 'pending-drop',
            pendingGroupDrop: {
              previewState: {
                direction,
                kind: 'outside',
                sourceGroupId,
                targetGroupId: null,
                targetGroupTabIndex: null,
                targetOrderIndex,
              },
              sourceGroupId,
              sourceGroupPlaceholderSide,
              tabId,
              tabIds: draggedTabIds,
              targetGroupId: null,
              targetGroupTabIndex: null,
              targetOrderIndex,
            },
          })
        }
      }
    }

    if (transaction.layoutScope === 'normal' && sourceGroupId) {
      const sourceGroup = transaction.normalGroups.find((group) => group.id === sourceGroupId)
      const sourceGroupLength = sourceGroup?.tabIds.length ?? 0
      for (let targetOrderIndex = 0; targetOrderIndex <= maxOrderIndex; targetOrderIndex += 1) {
        for (let targetGroupTabIndex = 0; targetGroupTabIndex <= sourceGroupLength; targetGroupTabIndex += 1) {
          for (const sourceGroupPlaceholderSide of placeholderSides) {
            addPreparedTargetCandidate(candidates, {
              kind: 'pending-drop',
              pendingGroupDrop: {
                previewState: {
                  direction,
                  kind: 'exitingGroup',
                  sourceGroupId,
                  targetGroupId: sourceGroupId,
                  targetGroupTabIndex,
                  targetOrderIndex,
                },
                sourceGroupId,
                sourceGroupPlaceholderSide,
                tabId,
                tabIds: draggedTabIds,
                targetGroupId: null,
                targetGroupTabIndex: null,
                targetOrderIndex,
              },
            })
          }
        }
      }
    }

    for (const group of transaction.normalGroups) {
      const groupInScope = transaction.layoutScope === 'pinned-groups'
        ? group.pinned === true
        : group.pinned !== true
      if (!groupInScope) continue
      if (transaction.layoutScope === 'normal' && group.collapsed) continue
      if (transaction.layoutScope === 'normal' && group.id !== sourceGroupId) {
        const groupLengthWithoutDragged = group.tabIds.filter((tabId) => !draggedTabIds.includes(tabId)).length
        const exitGroupTabIndexes = new Set([0, groupLengthWithoutDragged])
        for (let targetOrderIndex = 0; targetOrderIndex <= maxOrderIndex; targetOrderIndex += 1) {
          for (const targetGroupTabIndex of exitGroupTabIndexes) {
            for (const sourceGroupPlaceholderSide of placeholderSides) {
              addPreparedTargetCandidate(candidates, {
                kind: 'pending-drop',
                pendingGroupDrop: {
                  previewState: {
                    direction,
                    kind: 'exitingGroup',
                    sourceGroupId,
                    targetGroupId: group.id,
                    targetGroupTabIndex,
                    targetOrderIndex,
                  },
                  sourceGroupId,
                  sourceGroupPlaceholderSide,
                  tabId,
                  tabIds: draggedTabIds,
                  targetGroupId: null,
                  targetGroupTabIndex: null,
                  targetOrderIndex,
                },
              })
            }
          }
        }
      }
      const groupLengthWithoutDragged = group.tabIds.filter((tabId) => !draggedTabIds.includes(tabId)).length
      const targetGroupTabIndexes = group.collapsed
        ? [0]
        : Array.from({ length: groupLengthWithoutDragged + 1 }, (_, index) => index)
      for (const targetGroupTabIndex of targetGroupTabIndexes) {
        const targetOrderIndex = getTargetGroupOrderIndex({
          draggedTabIds,
          group,
          normalTabOrder,
          targetGroupTabIndex,
        })
        addPreparedTargetCandidate(candidates, {
          kind: 'pending-drop',
          pendingGroupDrop: {
            previewState: {
              direction,
              kind: 'insideGroup',
              sourceGroupId,
              targetGroupId: group.id,
              targetGroupTabIndex,
              targetOrderIndex,
            },
            sourceGroupId,
            tabId,
            tabIds: draggedTabIds,
            targetGroupId: group.id,
            targetGroupTabIndex,
            targetOrderIndex,
          },
        })
      }
    }
  }
}

function prepareBlockReorderTargets<TabEntry extends { slotId: string }>(
  candidates: Map<SidebarDragTargetSignature, SidebarDragTransactionProjectionTarget>,
  transaction: PreparedSidebarDragTransaction<TabEntry>,
) {
  if (transaction.layoutScope !== 'normal') return
  const draggedTabIds = getTransactionDraggedTabIds(transaction)
  const draggedItemId = transaction.activeDrag.blockDraggedItemId ??
    (
      transaction.activeDrag.sourceGroupId
        ? `group:${transaction.activeDrag.sourceGroupId}`
        : null
    )
  if (!draggedItemId) return
  const draggedGroupId = draggedItemId.startsWith('group:')
    ? draggedItemId.slice('group:'.length)
    : null
  const draggedEmptyProjectGroup =
    draggedGroupId !== null
      ? transaction.normalGroups.find((group) =>
          group.id === draggedGroupId &&
          group.tabIds.length === 0 &&
          isProjectFolderTabGroup(group)
        ) ?? null
      : null
  const draggedItemKind: SidebarOrderItemKind =
    transaction.activeDrag.blockDraggedItemKind ??
    (draggedEmptyProjectGroup ? 'empty-folder-group' : draggedGroupId ? 'group' : 'tab-slot')
  const draggedIsEmptyProjectGroup = draggedItemKind === 'empty-folder-group' || Boolean(draggedEmptyProjectGroup)
  if (draggedTabIds.length === 0 && !draggedIsEmptyProjectGroup) return
  const draggedOrderSize = draggedIsEmptyProjectGroup ? 1 : Math.max(1, draggedTabIds.length)
  const maxOrderIndex = Math.max(0, getNormalBlockOrderLength(transaction) - draggedOrderSize)
  for (let targetOrderIndex = 0; targetOrderIndex <= maxOrderIndex; targetOrderIndex += 1) {
    addPreparedTargetCandidate(candidates, {
      kind: 'block-reorder',
      previewState: {
        draggedItemId,
        draggedItemKind,
        draggedTabIds,
        targetOrderIndex,
      },
    })
  }
}

function enumerateSidebarDragTargetCandidates<TabEntry extends { slotId: string }>(
  transaction: PreparedSidebarDragTransaction<TabEntry>,
): Map<SidebarDragTargetSignature, SidebarDragTransactionProjectionTarget> {
  const candidates = new Map<SidebarDragTargetSignature, SidebarDragTransactionProjectionTarget>()
  preparePendingDropTargets(candidates, transaction)
  prepareBlockReorderTargets(candidates, transaction)
  return candidates
}

// Baking the full target table eagerly at pointer-down costs
// O(tabs × groups × group-length) layout projections before the first drag
// frame can run. The table is instead resolved lazily: the candidate target
// set (signature strings only, no projections) is enumerated on the first
// lookup, and each candidate's transform command is computed once on its
// first hit and memoized into `targetTable.commands`. Candidate membership is
// identical to the old eager enumeration, so hit/miss semantics (including
// pinned/collapsed-group structural fallbacks) are unchanged.
type LazySidebarDragTargetTableState = {
  candidates: Map<SidebarDragTargetSignature, SidebarDragTransactionProjectionTarget> | null
  computeCommand: (
    target: SidebarDragTransactionProjectionTarget,
    signature: SidebarDragTargetSignature,
  ) => PreparedSidebarDragTargetCommand | null
  enumerateCandidates: () => Map<SidebarDragTargetSignature, SidebarDragTransactionProjectionTarget>
  nullSignatures: Set<SidebarDragTargetSignature>
}

const lazySidebarDragTargetTables = new WeakMap<
  PreparedSidebarDragTargetTable,
  LazySidebarDragTargetTableState
>()

export function prepareSidebarDragTargetTable<TabEntry extends { slotId: string }>(
  transaction: PreparedSidebarDragTransaction<TabEntry>,
): PreparedSidebarDragTargetTable {
  const table: PreparedSidebarDragTargetTable = { commands: new Map() }
  lazySidebarDragTargetTables.set(table, {
    candidates: null,
    computeCommand: (target, signature) => {
      const result = computeSidebarDragTransactionProjectionResult(transaction, target)
      if (!result) return null
      return {
        runtimeCommand: createSidebarRuntimeTransformCommand(
          result.projection,
          result.targetLayout,
          result.groupBackgroundHeights,
          result.footerTransformY,
          result.containerHeightPx,
        ),
        signature,
      }
    },
    enumerateCandidates: () => enumerateSidebarDragTargetCandidates(transaction),
    nullSignatures: new Set(),
  })
  return table
}

function isValidDynamicPendingDropTarget<TabEntry extends { slotId: string }>(
  transaction: PreparedSidebarDragTransaction<TabEntry>,
  pendingGroupDrop: SidebarPendingGroupDropProjection,
): boolean {
  if (!Number.isInteger(pendingGroupDrop.targetOrderIndex) || pendingGroupDrop.targetOrderIndex < 0) {
    return false
  }
  const maximumOrderIndex = Math.max(
    getNormalBlockOrderLength(transaction),
    getNormalTabOrder(transaction).length,
  )
  if (pendingGroupDrop.targetOrderIndex > maximumOrderIndex) return false

  if (!pendingGroupDrop.targetGroupId) {
    return (
      transaction.layoutScope === 'normal' &&
      pendingGroupDrop.targetGroupTabIndex === null
    )
  }

  const targetGroup = transaction.tabGroups.find((group) =>
    group.id === pendingGroupDrop.targetGroupId
  )
  if (!targetGroup || !pendingDropTargetsTransactionLayout(transaction, pendingGroupDrop)) {
    return false
  }
  const targetGroupTabIndex = pendingGroupDrop.targetGroupTabIndex
  if (!Number.isInteger(targetGroupTabIndex) || targetGroupTabIndex === null) return false
  const draggedTabIds = new Set(pendingGroupDrop.tabIds ?? [pendingGroupDrop.tabId])
  const maximumGroupTabIndex = targetGroup.tabIds.filter((tabId) => !draggedTabIds.has(tabId)).length
  return targetGroupTabIndex >= 0 && targetGroupTabIndex <= maximumGroupTabIndex
}

export function resolvePreparedSidebarDragTargetCommand<TabEntry extends { slotId: string }>(
  transaction: PreparedSidebarDragTransaction<TabEntry>,
  target: SidebarDragTransactionProjectionTarget,
): PreparedSidebarDragTargetCommand | null {
  const memoized =
    transaction.targetTable.commands.get(sidebarDragTransactionTargetSignature(target)) ?? null
  if (memoized) return memoized
  const lazy = lazySidebarDragTargetTables.get(transaction.targetTable)
  if (!lazy) return null
  const signature = sidebarDragTransactionTargetSignature(target)
  if (lazy.nullSignatures.has(signature)) return null
  if (!lazy.candidates) {
    lazy.candidates = lazy.enumerateCandidates()
  }
  // Compute from the enumerated candidate (not the live target object) so the
  // memoized command matches what the eager bake produced for this signature.
  const candidate = lazy.candidates.get(signature)
  const crossLayoutSourceCandidate =
    target.kind === 'pending-drop' &&
    (!target.pendingGroupDrop.targetGroupId || transaction.tabGroups.some((group) =>
      group.id === target.pendingGroupDrop.targetGroupId
    )) &&
    !pendingDropTargetsTransactionLayout(transaction, target.pendingGroupDrop) &&
    transactionBaseLayoutContainsDraggedTab(transaction, target.pendingGroupDrop)
  const dynamicInLayoutTargetCandidate =
    target.kind === 'pending-drop' &&
    isValidDynamicPendingDropTarget(transaction, target.pendingGroupDrop)
  if (!candidate && !crossLayoutSourceCandidate && !dynamicInLayoutTargetCandidate) return null
  // Cross-layout source vacancy is independent of the destination index. It is
  // resolved lazily from the live target signature rather than exploding the
  // pointer-down candidate table with every index in the other surface. A
  // validated in-layout target can also arrive with a section-aware global
  // order index that differs from the scene's local candidate arithmetic; use
  // that exact canonical target and memoize it instead of forcing React fallback.
  const command = lazy.computeCommand(candidate ?? target, signature)
  if (!command) {
    lazy.nullSignatures.add(signature)
    return null
  }
  ;(transaction.targetTable.commands as Map<SidebarDragTargetSignature, PreparedSidebarDragTargetCommand>)
    .set(signature, command)
  return command
}

export function resolveSidebarDragTransactionProjection<TabEntry extends { slotId: string }>(
  transaction: PreparedSidebarDragTransaction<TabEntry>,
  target: SidebarDragTransactionProjectionTarget,
): SidebarRowTransformProjection | null {
  return computeSidebarDragTransactionProjection(transaction, target)
}
