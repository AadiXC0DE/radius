import type {
  SidebarLayoutSnapshot,
  SidebarRenderRow,
  SidebarRowLayout,
} from './sidebar-layout-model'

export const SIDEBAR_MOTION_DEFAULTS = {
  durationMs: 200,
  easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
  epsilonPx: 0.5,
} as const

export type SidebarMotionPoint = {
  x: number
  y: number
}

export type SidebarMotionReason =
  | 'active-preview-scope'
  | 'dragging-group'
  | 'layout-only'
  | 'pinned-tab-handoff'
  | 'no-previous-row'
  | 'pinned-group-entry'
  | 'pinned-group-exit-top'
  | 'removed-row'
  | 'stable'

export type SidebarMotionCommand =
  | {
      durationMs: number
      easing: string
      fromRenderKey: string
      fromRowKind: SidebarRenderRowKind
      from: SidebarMotionPoint
      kind: 'move'
      motionKey: string
      renderKey: string
      rowKey: string
      rowKind: SidebarRenderRowKind
      to: SidebarMotionPoint
      toRowKind: SidebarRenderRowKind
    }
  | {
      durationMs: number
      easing: string
      from: SidebarMotionPoint
      initialOpacity: number
      kind: 'enter'
      motionKey: string
      renderKey: string
      rowKey: string
      rowKind: SidebarRenderRowKind
      to: SidebarMotionPoint
      toRowKind: SidebarRenderRowKind
    }
  | {
      durationMs: number
      easing: string
      finalOpacity: number
      from: SidebarMotionPoint
      fromRowKind: SidebarRenderRowKind
      kind: 'exit'
      motionKey: string
      renderKey: string
      rowKey: string
      rowKind: SidebarRenderRowKind
      reason: SidebarMotionReason
      to: SidebarMotionPoint
    }
  | {
      fromRowKind?: SidebarRenderRowKind
      kind: 'hold'
      motionKey: string
      renderKey: string
      reason: SidebarMotionReason
      rowKey: string
      rowKind: SidebarRenderRowKind
      toRowKind: SidebarRenderRowKind
    }

export type SidebarGhostMotionCommand = {
  durationMs: number
  easing: string
  from: SidebarMotionRect
  kind: 'ghost'
  shapeChanged: boolean
  to: SidebarMotionRect
}

export type SidebarMotionPlan = {
  commands: SidebarMotionCommand[]
  ghost: SidebarGhostMotionCommand | null
}

export type SidebarMotionRect = {
  height: number
  left: number
  top: number
  width: number
}

export type SidebarMotionGhostState = SidebarMotionRect & {
  shape: 'grouped' | 'normal'
}

export type SidebarMotionContext = {
  activePreviewGroupId?: string | null
  animateRowsDuringGroupDrag?: boolean
  containerOffsetY?: number
  /**
   * During a group pin/unpin preview, the normal list container can move while
   * the dragged group is structurally removed/inserted inside that same list.
   * Rows before the source group should ride the container; rows at/after the
   * source need the measured offset to cancel local compaction.
   */
  containerOffsetSplitGroupId?: string | null
  durationMs?: number
  draggingGroupId?: string | null
  easing?: string
  ghost?: {
    current: SidebarMotionGhostState | null
    previous: SidebarMotionGhostState | null
  }
  holdRowsForPinnedTabHandoff?: boolean
  holdRowsForPinnedGroupEntry?: boolean
  holdRowsForPinnedGroupExitToTop?: boolean
  holdRemovedGroupId?: string | null
  isDraggingGroupVisual?: boolean
  pendingPreviewTabId?: number | null
  reorderingTabId?: number | null
  /**
   * When a container's screen motion is animated externally, FLIP deltas can
   * stay container-relative: rows ride that external transition while transforms
   * animate only their relative displacement.
   */
  suppressMeasuredContainerOffsetY?: boolean
}

type SidebarRenderRowKind = SidebarRenderRow<{ slotId: string }>['kind']

function rowGroupId<TabEntry extends { slotId: string }>(row: SidebarRenderRow<TabEntry>): string | null {
  if (row.kind === 'group-header' || row.kind === 'group-tab' || row.kind === 'group-empty') return row.group.id
  if (row.kind === 'group-spacer') return row.groupId
  return null
}

function rowTabId<TabEntry extends { slotId: string }>(row: SidebarRenderRow<TabEntry>): number | null {
  if (row.kind === 'group-tab' || row.kind === 'ungrouped-tab') return row.tabId
  return null
}

function shouldEnterGroupedTabFromEmptyPlaceholder<TabEntry extends { slotId: string }>(
  previous: SidebarLayoutSnapshot<TabEntry> | null,
  previousRow: SidebarRenderRow<TabEntry> | undefined,
  row: SidebarRenderRow<TabEntry>,
): boolean {
  return (
    previousRow?.kind === 'ungrouped-tab' &&
    row.kind === 'group-tab' &&
    previous?.rows.some((candidate) =>
      candidate.kind === 'group-empty' && candidate.group.id === row.group.id) === true
  )
}

function shouldHoldEmptyPlaceholderReplacingLastGroupTab<TabEntry extends { slotId: string }>(
  previous: SidebarLayoutSnapshot<TabEntry> | null,
  previousRow: SidebarRenderRow<TabEntry> | undefined,
  row: SidebarRenderRow<TabEntry>,
): boolean {
  return (
    !previousRow &&
    row.kind === 'group-empty' &&
    previous?.rows.some((candidate) =>
      candidate.kind === 'group-tab' && candidate.group.id === row.group.id) === true &&
    previous.rows.some((candidate) =>
      candidate.kind === 'group-empty' && candidate.group.id === row.group.id) === false
  )
}

function shouldHoldRow(
  row: SidebarRenderRow<{ slotId: string }>,
  context: Required<Pick<SidebarMotionContext, 'isDraggingGroupVisual'>> &
    Pick<
      SidebarMotionContext,
      | 'activePreviewGroupId'
      | 'animateRowsDuringGroupDrag'
      | 'draggingGroupId'
      | 'holdRowsForPinnedTabHandoff'
      | 'holdRowsForPinnedGroupEntry'
      | 'holdRowsForPinnedGroupExitToTop'
      | 'pendingPreviewTabId'
      | 'reorderingTabId'
    >,
): SidebarMotionReason | null {
  if (context.isDraggingGroupVisual) {
    if (!context.animateRowsDuringGroupDrag) return 'dragging-group'
    if (context.draggingGroupId && rowGroupId(row) === context.draggingGroupId) {
      return 'dragging-group'
    }
  }
  if (context.holdRowsForPinnedTabHandoff) {
    return 'pinned-tab-handoff'
  }
  if (
    row.kind === 'phantom' ||
    row.kind === 'group-spacer' ||
    (row.kind === 'group-tab' && row.isPendingDrop) ||
    (
      context.reorderingTabId !== null &&
      context.reorderingTabId !== undefined &&
      rowTabId(row) === context.reorderingTabId
    )
  ) {
    return 'layout-only'
  }

  if (context.holdRowsForPinnedGroupExitToTop) {
    return 'pinned-group-exit-top'
  }
  if (context.holdRowsForPinnedGroupEntry) {
    return 'pinned-group-entry'
  }

  const isPendingGroupPreviewReorder =
    context.activePreviewGroupId &&
    context.reorderingTabId !== null &&
    context.reorderingTabId !== undefined &&
    context.pendingPreviewTabId === context.reorderingTabId

  if (
    isPendingGroupPreviewReorder &&
    (
      row.kind === 'ungrouped-tab' ||
      (rowGroupId(row) !== null && rowGroupId(row) !== context.activePreviewGroupId)
    )
  ) {
    return 'active-preview-scope'
  }

  return null
}

function layoutDelta(
  previous: SidebarRowLayout,
  next: SidebarRowLayout,
  containerOffsetY = 0,
): SidebarMotionPoint {
  return {
    x: 0,
    y: previous.top - next.top + containerOffsetY,
  }
}

function isPinnedGroupSoftHoldReason(reason: SidebarMotionReason): boolean {
  return reason === 'pinned-group-entry' || reason === 'pinned-group-exit-top'
}

function resolveContainerOffsetSplitTop<TabEntry extends { slotId: string }>(
  previous: SidebarLayoutSnapshot<TabEntry> | null,
  next: SidebarLayoutSnapshot<TabEntry>,
  groupId: string | null | undefined,
): number | null {
  if (!groupId) return null
  let top: number | null = null
  const readRows = (rows: readonly SidebarRenderRow<TabEntry>[]) => {
    for (const row of rows) {
      if (rowGroupId(row) !== groupId) continue
      top = top === null ? row.layout.top : Math.min(top, row.layout.top)
    }
  }
  readRows(previous?.rows ?? [])
  readRows(next.rows)
  return top
}

function resolveRowContainerOffsetY<TabEntry extends { slotId: string }>(
  row: SidebarRenderRow<TabEntry>,
  previousRow: SidebarRenderRow<TabEntry> | undefined,
  containerOffsetY: number,
  splitTop: number | null,
): number {
  if (splitTop === null) return containerOffsetY
  const rowTop = previousRow?.layout.top ?? row.layout.top
  return rowTop >= splitTop - SIDEBAR_MOTION_DEFAULTS.epsilonPx
    ? containerOffsetY
    : 0
}

export function planSidebarGhostMotion(input: {
  current: SidebarMotionGhostState | null
  durationMs?: number
  easing?: string
  previous: SidebarMotionGhostState | null
}): SidebarGhostMotionCommand | null {
  if (!input.previous || !input.current) return null
  return {
    durationMs: input.durationMs ?? SIDEBAR_MOTION_DEFAULTS.durationMs,
    easing: input.easing ?? SIDEBAR_MOTION_DEFAULTS.easing,
    from: {
      height: input.previous.height,
      left: input.previous.left,
      top: input.previous.top,
      width: input.previous.width,
    },
    kind: 'ghost',
    shapeChanged: input.previous.shape !== input.current.shape,
    to: {
      height: input.current.height,
      left: input.current.left,
      top: input.current.top,
      width: input.current.width,
    },
  }
}

export function planSidebarMotion<TabEntry extends { slotId: string }>(
  previous: SidebarLayoutSnapshot<TabEntry> | null,
  next: SidebarLayoutSnapshot<TabEntry>,
  context: SidebarMotionContext = {},
): SidebarMotionPlan {
  const durationMs = context.durationMs ?? SIDEBAR_MOTION_DEFAULTS.durationMs
  const easing = context.easing ?? SIDEBAR_MOTION_DEFAULTS.easing
  const containerOffsetY = context.containerOffsetY ?? 0
  const containerOffsetSplitTop = resolveContainerOffsetSplitTop(
    previous,
    next,
    context.containerOffsetSplitGroupId,
  )
  const previousRows = new Map(previous?.rows.map((row) => [row.motionKey, row]) ?? [])
  const previousRowsByRenderKey = new Map(previous?.rows.map((row) => [row.renderKey, row]) ?? [])
  const nextRows = new Map(next.rows.map((row) => [row.motionKey, row]))
  const matchedPreviousMotionKeys = new Set<string>()
  const commands: SidebarMotionCommand[] = []

  for (const row of next.rows) {
    const previousRow =
      previousRows.get(row.motionKey) ??
      previousRowsByRenderKey.get(row.renderKey)
    if (previousRow) {
      matchedPreviousMotionKeys.add(previousRow.motionKey)
    }
    const rowContainerOffsetY = resolveRowContainerOffsetY(
      row,
      previousRow,
      containerOffsetY,
      containerOffsetSplitTop,
    )
    const holdReason = shouldHoldRow(row, {
      activePreviewGroupId: context.activePreviewGroupId ?? null,
      animateRowsDuringGroupDrag: context.animateRowsDuringGroupDrag ?? false,
      draggingGroupId: context.draggingGroupId ?? null,
      holdRowsForPinnedTabHandoff: context.holdRowsForPinnedTabHandoff ?? false,
      holdRowsForPinnedGroupEntry: context.holdRowsForPinnedGroupEntry ?? false,
      holdRowsForPinnedGroupExitToTop: context.holdRowsForPinnedGroupExitToTop ?? false,
      isDraggingGroupVisual: Boolean(context.isDraggingGroupVisual),
      pendingPreviewTabId: context.pendingPreviewTabId ?? null,
      reorderingTabId: context.reorderingTabId ?? null,
    })
    let softHoldDelta: SidebarMotionPoint | null = null
    if (holdReason) {
      const hasContainerMotion =
        Math.abs(rowContainerOffsetY) >= SIDEBAR_MOTION_DEFAULTS.epsilonPx
      const canPromoteSoftHoldToMove =
        previousRow && hasContainerMotion && isPinnedGroupSoftHoldReason(holdReason)
      if (canPromoteSoftHoldToMove) {
        softHoldDelta = layoutDelta(previousRow.layout, row.layout, rowContainerOffsetY)
      }
      if (
        !softHoldDelta ||
        (
          Math.abs(softHoldDelta.x) < SIDEBAR_MOTION_DEFAULTS.epsilonPx &&
          Math.abs(softHoldDelta.y) < SIDEBAR_MOTION_DEFAULTS.epsilonPx
        )
      ) {
        commands.push({
          fromRowKind: previousRow?.kind,
          kind: 'hold',
          motionKey: row.motionKey,
          renderKey: row.renderKey,
          reason: holdReason,
          rowKey: row.renderKey,
          rowKind: row.kind,
          toRowKind: row.kind,
        })
        continue
      }
    }

    if (!previousRow) {
      if (shouldHoldEmptyPlaceholderReplacingLastGroupTab(previous, previousRow, row)) {
        commands.push({
          kind: 'hold',
          motionKey: row.motionKey,
          renderKey: row.renderKey,
          reason: 'stable',
          rowKey: row.renderKey,
          rowKind: row.kind,
          toRowKind: row.kind,
        })
        continue
      }

      commands.push({
        durationMs,
        easing,
        from: { x: 0, y: Math.min(row.layout.height, 12) },
        initialOpacity: 0,
        kind: 'enter',
        motionKey: row.motionKey,
        renderKey: row.renderKey,
        rowKey: row.renderKey,
        rowKind: row.kind,
        to: { x: 0, y: 0 },
        toRowKind: row.kind,
      })
      continue
    }

    if (shouldEnterGroupedTabFromEmptyPlaceholder(previous, previousRow, row)) {
      commands.push({
        durationMs,
        easing,
        from: { x: 0, y: Math.min(row.layout.height, 12) },
        initialOpacity: 0,
        kind: 'enter',
        motionKey: row.motionKey,
        renderKey: row.renderKey,
        rowKey: row.renderKey,
        rowKind: row.kind,
        to: { x: 0, y: 0 },
        toRowKind: row.kind,
      })
      continue
    }

    const delta =
      softHoldDelta ?? layoutDelta(previousRow.layout, row.layout, rowContainerOffsetY)
    if (
      Math.abs(delta.x) < SIDEBAR_MOTION_DEFAULTS.epsilonPx &&
      Math.abs(delta.y) < SIDEBAR_MOTION_DEFAULTS.epsilonPx
    ) {
      commands.push({
        fromRowKind: previousRow.kind,
        kind: 'hold',
        motionKey: row.motionKey,
        renderKey: row.renderKey,
        reason: 'stable',
        rowKey: row.renderKey,
        rowKind: row.kind,
        toRowKind: row.kind,
      })
      continue
    }

    commands.push({
      durationMs,
      easing,
      from: delta,
      fromRenderKey: previousRow.renderKey,
      fromRowKind: previousRow.kind,
      kind: 'move',
      motionKey: row.motionKey,
      renderKey: row.renderKey,
      rowKey: row.renderKey,
      rowKind: row.kind,
      to: { x: 0, y: 0 },
      toRowKind: row.kind,
    })
  }

  for (const row of previous?.rows ?? []) {
    if (nextRows.has(row.motionKey)) continue
    if (matchedPreviousMotionKeys.has(row.motionKey)) continue
    if (rowGroupId(row) === context.holdRemovedGroupId) {
      commands.push({
        fromRowKind: row.kind,
        kind: 'hold',
        motionKey: row.motionKey,
        renderKey: row.renderKey,
        reason: 'dragging-group',
        rowKey: row.renderKey,
        rowKind: row.kind,
        toRowKind: row.kind,
      })
      continue
    }
    commands.push({
      durationMs,
      easing,
      finalOpacity: 0,
      from: { x: 0, y: 0 },
      fromRowKind: row.kind,
      kind: 'exit',
      motionKey: row.motionKey,
      renderKey: row.renderKey,
      reason: 'removed-row',
      rowKey: row.renderKey,
      rowKind: row.kind,
      to: { x: 0, y: -Math.min(row.layout.height, 12) },
    })
  }

  return {
    commands,
    ghost: context.ghost
      ? planSidebarGhostMotion({
          current: context.ghost.current,
          durationMs,
          easing,
          previous: context.ghost.previous,
        })
      : null,
  }
}
