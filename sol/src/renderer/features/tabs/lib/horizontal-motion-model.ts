import type {
  HorizontalLayoutSlot,
  HorizontalLayoutSnapshot,
} from './horizontal-layout-model'

export const HORIZONTAL_MOTION_DEFAULTS = {
  durationMs: 200,
  easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
  epsilonPx: 0.5,
} as const

export type HorizontalMotionPoint = {
  x: number
  y: number
}

export type HorizontalMotionReason =
  | 'dragging-group'
  | 'layout-only'
  | 'removed-slot'
  | 'stable'

export type HorizontalMotionCommand =
  | {
      durationMs: number
      easing: string
      from: HorizontalMotionPoint
      fromRenderKey: string
      fromSlotKind: HorizontalLayoutSlot<unknown>['kind']
      kind: 'move'
      motionKey: string
      renderKey: string
      slotKey: string
      slotKind: HorizontalLayoutSlot<unknown>['kind']
      to: HorizontalMotionPoint
      toSlotKind: HorizontalLayoutSlot<unknown>['kind']
    }
  | {
      durationMs: number
      easing: string
      from: HorizontalMotionPoint
      initialOpacity: number
      kind: 'enter'
      motionKey: string
      renderKey: string
      slotKey: string
      slotKind: HorizontalLayoutSlot<unknown>['kind']
      to: HorizontalMotionPoint
      toSlotKind: HorizontalLayoutSlot<unknown>['kind']
    }
  | {
      durationMs: number
      easing: string
      finalOpacity: number
      from: HorizontalMotionPoint
      fromSlotKind: HorizontalLayoutSlot<unknown>['kind']
      kind: 'exit'
      motionKey: string
      renderKey: string
      reason: HorizontalMotionReason
      slotKey: string
      slotKind: HorizontalLayoutSlot<unknown>['kind']
      to: HorizontalMotionPoint
    }
  | {
      fromSlotKind?: HorizontalLayoutSlot<unknown>['kind']
      kind: 'hold'
      motionKey: string
      renderKey: string
      reason: HorizontalMotionReason
      slotKey: string
      slotKind: HorizontalLayoutSlot<unknown>['kind']
      toSlotKind: HorizontalLayoutSlot<unknown>['kind']
    }

export type HorizontalGhostMotionCommand = {
  durationMs: number
  easing: string
  from: HorizontalMotionRect
  kind: 'ghost'
  shapeChanged: boolean
  to: HorizontalMotionRect
}

export type HorizontalMotionPlan = {
  commands: HorizontalMotionCommand[]
  ghost: HorizontalGhostMotionCommand | null
}

export type HorizontalGroupResizeAnchor = 'left' | 'right'

export type HorizontalGroupSurfaceMotionCommand = {
  anchor: HorizontalGroupResizeAnchor
  durationMs: number
  easing: string
  from: {
    scaleX: number
    x: number
  }
  groupId: string
  kind: 'group-surface-resize'
  surfaceKey: string
  to: {
    scaleX: number
    x: number
  }
}

export function planHorizontalMeasuredMotion(
  previous: HorizontalMeasuredMotionSnapshot | null,
  next: HorizontalMeasuredMotionSnapshot,
  context: HorizontalMotionContext = {},
): HorizontalMeasuredMotionPlan {
  const durationMs = context.durationMs ?? HORIZONTAL_MOTION_DEFAULTS.durationMs
  const easing = context.easing ?? HORIZONTAL_MOTION_DEFAULTS.easing
  const previousSlots = new Map(previous?.slots.map((slot) => [slot.motionKey, slot]) ?? [])
  const nextSlots = new Map(next.slots.map((slot) => [slot.motionKey, slot]))
  const previousSurfaces = new Map(previous?.groupSurfaces.map((surface) => [surface.groupId, surface]) ?? [])
  const commands: HorizontalMotionCommand[] = []
  const groupSurfaces: HorizontalGroupSurfaceMotionCommand[] = []
  const resizingGroupIds = new Set<string>()
  const movingGroupIds = new Set<string>()

  for (const surface of next.groupSurfaces) {
    const previousSurface = previousSurfaces.get(surface.groupId)
    if (!previousSurface) continue
    const command = planHorizontalGroupSurfaceMotion({
      current: surface,
      durationMs,
      easing,
      previous: previousSurface,
    })
    if (!command) continue
    resizingGroupIds.add(surface.groupId)
    groupSurfaces.push(command)
  }

  for (const slot of next.slots) {
    if (slot.slotKind !== 'group' || !slot.groupId || resizingGroupIds.has(slot.groupId)) continue
    if (context.isDraggingGroupVisual && slot.groupId === (context.reorderingGroupId ?? null)) continue
    const previousSlot = previousSlots.get(slot.motionKey)
    if (!previousSlot) continue
    const delta = rectDelta(previousSlot.rect, slot.rect)
    if (
      Math.abs(delta.x) >= HORIZONTAL_MOTION_DEFAULTS.epsilonPx ||
      Math.abs(delta.y) >= HORIZONTAL_MOTION_DEFAULTS.epsilonPx
    ) {
      movingGroupIds.add(slot.groupId)
    }
  }

  for (const slot of next.slots) {
    const resizeHoldReason =
      slot.slotKind === 'group' && slot.groupId && resizingGroupIds.has(slot.groupId)
        ? 'layout-only'
        : null
    const movingGroupChildHoldReason =
      slot.slotKind === 'tab' && slot.groupId && movingGroupIds.has(slot.groupId)
        ? 'layout-only'
        : null
    const holdReason = resizeHoldReason ?? movingGroupChildHoldReason ?? shouldHoldMeasuredSlot(slot, {
      isDraggingGroupVisual: Boolean(context.isDraggingGroupVisual),
      reorderingGroupId: context.reorderingGroupId ?? null,
      reorderingTabId: context.reorderingTabId ?? null,
    })
    if (holdReason) {
      commands.push({
        fromSlotKind: previousSlots.get(slot.motionKey)?.slotKind,
        kind: 'hold',
        motionKey: slot.motionKey,
        renderKey: slot.renderKey,
        reason: holdReason,
        slotKey: slot.slotKey,
        slotKind: slot.slotKind,
        toSlotKind: slot.slotKind,
      })
      continue
    }

    const previousSlot = previousSlots.get(slot.motionKey)
    if (!previousSlot) {
      commands.push({
        durationMs,
        easing,
        from: { x: Math.min(slot.rect.width, 12), y: 0 },
        initialOpacity: 0,
        kind: 'enter',
        motionKey: slot.motionKey,
        renderKey: slot.renderKey,
        slotKey: slot.slotKey,
        slotKind: slot.slotKind,
        to: { x: 0, y: 0 },
        toSlotKind: slot.slotKind,
      })
      continue
    }

    const delta = rectDelta(previousSlot.rect, slot.rect)
    if (
      Math.abs(delta.x) < HORIZONTAL_MOTION_DEFAULTS.epsilonPx &&
      Math.abs(delta.y) < HORIZONTAL_MOTION_DEFAULTS.epsilonPx
    ) {
      commands.push({
        fromSlotKind: previousSlot.slotKind,
        kind: 'hold',
        motionKey: slot.motionKey,
        renderKey: slot.renderKey,
        reason: 'stable',
        slotKey: slot.slotKey,
        slotKind: slot.slotKind,
        toSlotKind: slot.slotKind,
      })
      continue
    }

    commands.push({
      durationMs,
      easing,
      from: delta,
      fromRenderKey: previousSlot.renderKey,
      fromSlotKind: previousSlot.slotKind,
      kind: 'move',
      motionKey: slot.motionKey,
      renderKey: slot.renderKey,
      slotKey: slot.slotKey,
      slotKind: slot.slotKind,
      to: { x: 0, y: 0 },
      toSlotKind: slot.slotKind,
    })
  }

  for (const slot of previous?.slots ?? []) {
    if (nextSlots.has(slot.motionKey)) continue
    commands.push({
      durationMs,
      easing,
      finalOpacity: 0,
      from: { x: 0, y: 0 },
      fromSlotKind: slot.slotKind,
      kind: 'exit',
      motionKey: slot.motionKey,
      renderKey: slot.renderKey,
      reason: 'removed-slot',
      slotKey: slot.slotKey,
      slotKind: slot.slotKind,
      to: { x: -Math.min(slot.rect.width, 12), y: 0 },
    })
  }

  return { commands, groupSurfaces }
}

export type HorizontalMotionRect = {
  height: number
  left: number
  top: number
  width: number
}

export type HorizontalMeasuredMotionSlot = {
  groupId?: string | null
  motionKey: string
  rect: HorizontalMotionRect
  renderKey: string
  slotKey: string
  slotKind: HorizontalLayoutSlot<unknown>['kind']
  tabIds: readonly number[]
}

export type HorizontalMeasuredGroupSurface = {
  groupId: string
  rect: HorizontalMotionRect
  surfaceKey: string
}

export type HorizontalMeasuredMotionSnapshot = {
  groupSurfaces: HorizontalMeasuredGroupSurface[]
  slots: HorizontalMeasuredMotionSlot[]
}

export type HorizontalMeasuredMotionPlan = {
  commands: HorizontalMotionCommand[]
  groupSurfaces: HorizontalGroupSurfaceMotionCommand[]
}

export type HorizontalMotionGhostState = HorizontalMotionRect & {
  shape: 'group' | 'tab'
}

export type HorizontalDragGhostFrameInput = {
  grabRatio: number
  pointerClientX: number
  stripLeft: number
  stripTop: number
  targetSlotRect: HorizontalMotionRect
}

export type HorizontalMotionContext = {
  durationMs?: number
  easing?: string
  ghost?: {
    current: HorizontalMotionGhostState | null
    previous: HorizontalMotionGhostState | null
  }
  isDraggingGroupVisual?: boolean
  reorderingGroupId?: string | null
  reorderingTabId?: number | null
}

function slotTabIds(slot: HorizontalLayoutSlot<unknown>): readonly number[] {
  return slot.tabIds
}

function slotGroupId(slot: HorizontalLayoutSlot<unknown>): string | null {
  return slot.group?.id ?? null
}

function measuredSlotGroupId(slot: HorizontalMeasuredMotionSlot): string | null {
  return slot.groupId ?? null
}

function shouldHoldSlot(
  slot: HorizontalLayoutSlot<unknown>,
  context: Pick<HorizontalMotionContext, 'isDraggingGroupVisual' | 'reorderingGroupId' | 'reorderingTabId'>,
): HorizontalMotionReason | null {
  const reorderingGroupId = context.reorderingGroupId ?? null
  if (context.isDraggingGroupVisual && slot.kind === 'group' && slotGroupId(slot) === reorderingGroupId) {
    return 'dragging-group'
  }
  if (slot.kind === 'phantom') return 'layout-only'
  if (slot.kind === 'group' && slotGroupId(slot) === reorderingGroupId) return 'layout-only'
  if (context.reorderingTabId !== null && context.reorderingTabId !== undefined) {
    if (slot.kind === 'tab' && slotTabIds(slot).includes(context.reorderingTabId)) return 'layout-only'
  }
  return null
}

function layoutDelta(
  previous: HorizontalLayoutSlot<unknown>['layout'],
  next: HorizontalLayoutSlot<unknown>['layout'],
): HorizontalMotionPoint {
  return {
    x: previous.left - next.left,
    y: 0,
  }
}

function rectDelta(
  previous: HorizontalMotionRect,
  next: HorizontalMotionRect,
): HorizontalMotionPoint {
  return {
    x: previous.left - next.left,
    y: previous.top - next.top,
  }
}

function rectRight(rect: HorizontalMotionRect): number {
  return rect.left + rect.width
}

function shouldHoldMeasuredSlot(
  slot: HorizontalMeasuredMotionSlot,
  context: Pick<HorizontalMotionContext, 'isDraggingGroupVisual' | 'reorderingGroupId' | 'reorderingTabId'>,
): HorizontalMotionReason | null {
  const reorderingGroupId = context.reorderingGroupId ?? null
  if (context.isDraggingGroupVisual && measuredSlotGroupId(slot) === reorderingGroupId) {
    return 'dragging-group'
  }
  if (slot.slotKind === 'phantom') return 'layout-only'
  if (slot.slotKind === 'group' && measuredSlotGroupId(slot) === reorderingGroupId) return 'layout-only'
  if (context.reorderingTabId !== null && context.reorderingTabId !== undefined) {
    if (slot.slotKind === 'tab' && slot.tabIds.includes(context.reorderingTabId)) return 'layout-only'
  }
  return null
}

export function resolveHorizontalGroupResizeAnchor(
  previous: HorizontalMotionRect,
  next: HorizontalMotionRect,
): HorizontalGroupResizeAnchor {
  const leftDelta = Math.abs(previous.left - next.left)
  const rightDelta = Math.abs(rectRight(previous) - rectRight(next))
  if (leftDelta < rightDelta) return 'left'
  if (rightDelta < leftDelta) return 'right'
  return next.left > previous.left ? 'right' : 'left'
}

export function planHorizontalGroupSurfaceMotion(input: {
  current: HorizontalMeasuredGroupSurface
  durationMs?: number
  easing?: string
  previous: HorizontalMeasuredGroupSurface
}): HorizontalGroupSurfaceMotionCommand | null {
  const widthDelta = Math.abs(input.previous.rect.width - input.current.rect.width)
  const leftDelta = Math.abs(input.previous.rect.left - input.current.rect.left)
  const rightDelta = Math.abs(rectRight(input.previous.rect) - rectRight(input.current.rect))
  if (
    widthDelta < HORIZONTAL_MOTION_DEFAULTS.epsilonPx ||
    (
      leftDelta < HORIZONTAL_MOTION_DEFAULTS.epsilonPx &&
      rightDelta < HORIZONTAL_MOTION_DEFAULTS.epsilonPx
    )
  ) {
    return null
  }

  const currentWidth = Math.max(1, input.current.rect.width)
  const anchor = resolveHorizontalGroupResizeAnchor(input.previous.rect, input.current.rect)
  const previousEdge = anchor === 'left'
    ? input.previous.rect.left
    : rectRight(input.previous.rect)
  const currentEdge = anchor === 'left'
    ? input.current.rect.left
    : rectRight(input.current.rect)

  return {
    anchor,
    durationMs: input.durationMs ?? HORIZONTAL_MOTION_DEFAULTS.durationMs,
    easing: input.easing ?? HORIZONTAL_MOTION_DEFAULTS.easing,
    from: {
      scaleX: Math.max(0, input.previous.rect.width / currentWidth),
      x: previousEdge - currentEdge,
    },
    groupId: input.current.groupId,
    kind: 'group-surface-resize',
    surfaceKey: input.current.surfaceKey,
    to: {
      scaleX: 1,
      x: 0,
    },
  }
}

export function resolveHorizontalGroupSurfaceStartFromVisual(input: {
  anchor: HorizontalGroupResizeAnchor
  base: HorizontalMotionRect
  visual: HorizontalMotionRect
}): HorizontalGroupSurfaceMotionCommand['from'] | null {
  const baseWidth = Math.max(1, input.base.width)
  const visualWidth = Math.max(0, input.visual.width)
  if (
    !Number.isFinite(input.base.left) ||
    !Number.isFinite(input.base.width) ||
    !Number.isFinite(input.visual.left) ||
    !Number.isFinite(input.visual.width)
  ) {
    return null
  }

  return {
    scaleX: visualWidth / baseWidth,
    x: input.anchor === 'left'
      ? input.visual.left - input.base.left
      : rectRight(input.visual) - rectRight(input.base),
  }
}

export function planHorizontalGhostMotion(input: {
  current: HorizontalMotionGhostState | null
  durationMs?: number
  easing?: string
  previous: HorizontalMotionGhostState | null
}): HorizontalGhostMotionCommand | null {
  if (!input.previous || !input.current) return null
  return {
    durationMs: input.durationMs ?? HORIZONTAL_MOTION_DEFAULTS.durationMs,
    easing: input.easing ?? HORIZONTAL_MOTION_DEFAULTS.easing,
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

export function planHorizontalDragGhostFrame(input: HorizontalDragGhostFrameInput): HorizontalMotionRect {
  const width = Math.max(0, input.targetSlotRect.width)
  const height = Math.max(0, input.targetSlotRect.height)
  const grabRatio = Math.max(0, Math.min(1, input.grabRatio))

  return {
    height,
    left: input.pointerClientX - input.stripLeft - width * grabRatio,
    top: input.targetSlotRect.top - input.stripTop,
    width,
  }
}

export function planHorizontalMotion<TabEntry>(
  previous: HorizontalLayoutSnapshot<TabEntry> | null,
  next: HorizontalLayoutSnapshot<TabEntry>,
  context: HorizontalMotionContext = {},
): HorizontalMotionPlan {
  const durationMs = context.durationMs ?? HORIZONTAL_MOTION_DEFAULTS.durationMs
  const easing = context.easing ?? HORIZONTAL_MOTION_DEFAULTS.easing
  const previousSlots = new Map(previous?.slots.map((slot) => [slot.motionKey, slot]) ?? [])
  const nextSlots = new Map(next.slots.map((slot) => [slot.motionKey, slot]))
  const commands: HorizontalMotionCommand[] = []

  for (const slot of next.slots) {
    const holdReason = shouldHoldSlot(slot as HorizontalLayoutSlot<unknown>, {
      isDraggingGroupVisual: Boolean(context.isDraggingGroupVisual),
      reorderingGroupId: context.reorderingGroupId ?? null,
      reorderingTabId: context.reorderingTabId ?? null,
    })
    if (holdReason) {
      commands.push({
        fromSlotKind: previousSlots.get(slot.motionKey)?.kind,
        kind: 'hold',
        motionKey: slot.motionKey,
        renderKey: slot.renderKey,
        reason: holdReason,
        slotKey: slot.renderKey,
        slotKind: slot.kind,
        toSlotKind: slot.kind,
      })
      continue
    }

    const previousSlot = previousSlots.get(slot.motionKey)
    if (!previousSlot) {
      commands.push({
        durationMs,
        easing,
        from: { x: Math.min(slot.layout.width, 12), y: 0 },
        initialOpacity: 0,
        kind: 'enter',
        motionKey: slot.motionKey,
        renderKey: slot.renderKey,
        slotKey: slot.renderKey,
        slotKind: slot.kind,
        to: { x: 0, y: 0 },
        toSlotKind: slot.kind,
      })
      continue
    }

    const delta = layoutDelta(previousSlot.layout, slot.layout)
    if (
      Math.abs(delta.x) < HORIZONTAL_MOTION_DEFAULTS.epsilonPx &&
      Math.abs(delta.y) < HORIZONTAL_MOTION_DEFAULTS.epsilonPx
    ) {
      commands.push({
        fromSlotKind: previousSlot.kind,
        kind: 'hold',
        motionKey: slot.motionKey,
        renderKey: slot.renderKey,
        reason: 'stable',
        slotKey: slot.renderKey,
        slotKind: slot.kind,
        toSlotKind: slot.kind,
      })
      continue
    }

    commands.push({
      durationMs,
      easing,
      from: delta,
      fromRenderKey: previousSlot.renderKey,
      fromSlotKind: previousSlot.kind,
      kind: 'move',
      motionKey: slot.motionKey,
      renderKey: slot.renderKey,
      slotKey: slot.renderKey,
      slotKind: slot.kind,
      to: { x: 0, y: 0 },
      toSlotKind: slot.kind,
    })
  }

  for (const slot of previous?.slots ?? []) {
    if (nextSlots.has(slot.motionKey)) continue
    commands.push({
      durationMs,
      easing,
      finalOpacity: 0,
      from: { x: 0, y: 0 },
      fromSlotKind: slot.kind,
      kind: 'exit',
      motionKey: slot.motionKey,
      renderKey: slot.renderKey,
      reason: 'removed-slot',
      slotKey: slot.renderKey,
      slotKind: slot.kind,
      to: { x: -Math.min(slot.layout.width, 12), y: 0 },
    })
  }

  return {
    commands,
    ghost: context.ghost
      ? planHorizontalGhostMotion({
          current: context.ghost.current,
          durationMs,
          easing,
          previous: context.ghost.previous,
        })
      : null,
  }
}
