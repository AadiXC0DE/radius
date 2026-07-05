import assert from 'node:assert/strict'
import test from 'node:test'

import {
  applySidebarMotionCommands,
  planSidebarMeasuredVerticalMotion,
  type SidebarActiveMotion,
} from '../../src/renderer/features/tabs/hooks/use-sidebar-motion-controller.ts'
import { projectSidebarTabGroupsForPreview } from '../../src/renderer/features/tabs/lib/sidebar-drag-model.ts'
import {
  buildSidebarLayoutSnapshot,
  buildSidebarSlotsWithPlaceholder,
  type SidebarSourceGroupPlaceholder,
} from '../../src/renderer/features/tabs/lib/sidebar-layout-model.ts'
import {
  planSidebarGhostMotion,
  planSidebarMotion,
  type SidebarMotionCommand,
} from '../../src/renderer/features/tabs/lib/sidebar-motion-model.ts'
import type { TabGroup } from '../../src/renderer/features/tabs/groups/tab-groups.ts'

type Entry = {
  leaves: { tabId: number }[]
  slotId: string
  tabId: number
}

function entry(tabId: number): Entry {
  return {
    leaves: [{ tabId }],
    slotId: `e${tabId}`,
    tabId,
  }
}

function splitEntry(slotId: string, tabIds: number[], representativeTabId = tabIds[0] ?? 0): Entry {
  return {
    leaves: tabIds.map((tabId) => ({ tabId })),
    slotId,
    tabId: representativeTabId,
  }
}

function group(id: string, tabIds: number[], collapsed = false): TabGroup {
  return {
    collapsed,
    createdAt: 1,
    id,
    name: id,
    tabIds,
  }
}

function layout(
  entries: Entry[],
  groups: TabGroup[],
  pendingGroupDrop: {
    sourceGroupPlaceholderSide?: 'after-dragged-tab' | 'before-dragged-tab' | null
    tabId: number
    targetGroupId: string | null
  } | null = null,
  placeholder: SidebarSourceGroupPlaceholder | null = null,
) {
  const slots = buildSidebarSlotsWithPlaceholder(
    entries,
    groups,
    (candidate) => candidate.tabId,
    (candidate) => candidate.leaves.map((leaf) => leaf.tabId),
    placeholder,
    pendingGroupDrop?.sourceGroupPlaceholderSide ?? 'before-dragged-tab',
  )
  return buildSidebarLayoutSnapshot({
    pendingGroupDrop,
    slots,
  })
}

function command(commands: readonly SidebarMotionCommand[], rowKey: string): SidebarMotionCommand {
  const found = commands.find((candidate) => candidate.rowKey === rowKey)
  assert.ok(found, `expected command for ${rowKey}`)
  return found
}

function commandByMotionKey(commands: readonly SidebarMotionCommand[], motionKey: string): SidebarMotionCommand {
  const found = commands.find((candidate) => candidate.motionKey === motionKey)
  assert.ok(found, `expected command for ${motionKey}`)
  return found
}

function commandsByMotionKey(commands: readonly SidebarMotionCommand[], motionKey: string): SidebarMotionCommand[] {
  return commands.filter((candidate) => candidate.motionKey === motionKey)
}

function assertSingleLogicalCommand(commands: readonly SidebarMotionCommand[], motionKey: string): SidebarMotionCommand {
  const matches = commandsByMotionKey(commands, motionKey)
  assert.equal(matches.length, 1, `expected one logical command for ${motionKey}`)
  return matches[0]
}

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, reject, resolve }
}

function fakeMotionElement(animationFactory: () => Animation) {
  const calls: unknown[] = []
  const style = {
    values: new Map<string, string>(),
    removeProperty(name: string) {
      this.values.delete(name)
    },
    setProperty(name: string, value: string, priority?: string) {
      void priority
      this.values.set(name, value)
    },
  }
  const element = {
    animate(keyframes: unknown, options: unknown) {
      calls.push({ keyframes, options })
      return animationFactory()
    },
    dataset: {} as Record<string, string>,
    style,
  }
  return { calls, element, style }
}

function fakeAnimation(finished: Promise<void> = new Promise<void>(() => {})) {
  return {
    cancelCalled: false,
    cancel() {
      this.cancelCalled = true
    },
    finished,
  }
}

function asAnimation(animation: ReturnType<typeof fakeAnimation>): Animation {
  return animation as unknown as Animation
}

test('pinned tab handoff holds normal rows instead of animating a correction', () => {
  const previous = layout([entry(1), entry(2), entry(3)], [])
  const next = layout([entry(2), entry(3)], [])
  const plan = planSidebarMotion(previous, next, {
    holdRowsForPinnedTabHandoff: true,
  })

  assert.deepEqual(command(plan.commands, 'ungrouped-tab:e2'), {
    fromRowKind: 'ungrouped-tab',
    kind: 'hold',
    motionKey: 'tab:2',
    renderKey: 'ungrouped-tab:e2',
    reason: 'pinned-tab-handoff',
    rowKey: 'ungrouped-tab:e2',
    rowKind: 'ungrouped-tab',
    toRowKind: 'ungrouped-tab',
  })
  assert.deepEqual(command(plan.commands, 'ungrouped-tab:e3'), {
    fromRowKind: 'ungrouped-tab',
    kind: 'hold',
    motionKey: 'tab:3',
    renderKey: 'ungrouped-tab:e3',
    reason: 'pinned-tab-handoff',
    rowKey: 'ungrouped-tab:e3',
    rowKind: 'ungrouped-tab',
    toRowKind: 'ungrouped-tab',
  })
})

test('pinned group preview holds removed source group rows instead of exit animating them', () => {
  const previous = layout([entry(1), entry(2)], [group('g', [1])])
  const next = layout([entry(2)], [])
  const plan = planSidebarMotion(previous, next, {
    holdRemovedGroupId: 'g',
  })

  assert.deepEqual(command(plan.commands, 'group-header:g'), {
    fromRowKind: 'group-header',
    kind: 'hold',
    motionKey: 'group-header:g',
    renderKey: 'group-header:g',
    reason: 'dragging-group',
    rowKey: 'group-header:g',
    rowKind: 'group-header',
    toRowKind: 'group-header',
  })
  assert.deepEqual(command(plan.commands, 'group-tab:g:e1'), {
    fromRowKind: 'group-tab',
    kind: 'hold',
    motionKey: 'tab:1',
    renderKey: 'group-tab:g:e1',
    reason: 'dragging-group',
    rowKey: 'group-tab:g:e1',
    rowKind: 'group-tab',
    toRowKind: 'group-tab',
  })
})

test('pinned group drag-out animates normal sibling rows during structural reorder', () => {
  const previous = layout([entry(1), entry(2), entry(3), entry(4)], [group('g', [1, 2])])
  const next = layout([entry(3), entry(1), entry(2), entry(4)], [group('g', [1, 2])])
  const defaultPlan = planSidebarMotion(previous, next, {
    isDraggingGroupVisual: true,
  })
  const animatedPlan = planSidebarMotion(previous, next, {
    animateRowsDuringGroupDrag: true,
    draggingGroupId: 'g',
    isDraggingGroupVisual: true,
  })

  assert.equal(command(defaultPlan.commands, 'ungrouped-tab:e3').kind, 'hold')
  assert.deepEqual(command(animatedPlan.commands, 'group-header:g'), {
    fromRowKind: 'group-header',
    kind: 'hold',
    motionKey: 'group-header:g',
    renderKey: 'group-header:g',
    reason: 'dragging-group',
    rowKey: 'group-header:g',
    rowKind: 'group-header',
    toRowKind: 'group-header',
  })
  assert.equal(command(animatedPlan.commands, 'ungrouped-tab:e3').kind, 'move')
})

test('pinned group reorder animates pinned sibling group rows during structural reorder', () => {
  const groups = [group('g1', [1, 2]), group('g2', [3, 4])]
  const previous = layout([entry(1), entry(2), entry(3), entry(4)], groups)
  const next = layout([entry(3), entry(4), entry(1), entry(2)], groups)
  const defaultPlan = planSidebarMotion(previous, next, {
    isDraggingGroupVisual: true,
  })
  const animatedPlan = planSidebarMotion(previous, next, {
    animateRowsDuringGroupDrag: true,
    draggingGroupId: 'g1',
    isDraggingGroupVisual: true,
  })

  assert.equal(command(defaultPlan.commands, 'group-header:g2').kind, 'hold')
  assert.deepEqual(command(animatedPlan.commands, 'group-header:g1'), {
    fromRowKind: 'group-header',
    kind: 'hold',
    motionKey: 'group-header:g1',
    renderKey: 'group-header:g1',
    reason: 'dragging-group',
    rowKey: 'group-header:g1',
    rowKind: 'group-header',
    toRowKind: 'group-header',
  })
  assert.equal(command(animatedPlan.commands, 'group-header:g2').kind, 'move')
  assert.equal(command(animatedPlan.commands, 'group-tab:g2:e3').kind, 'move')
})

test('add-to-group preview declares exact row movement paths', () => {
  const groups = [group('g', [2, 3])]
  const pending = {
    sourceGroupId: null,
    tabId: 1,
    targetGroupId: 'g',
    targetGroupTabIndex: 1,
    targetOrderIndex: 1,
  }
  const previous = layout([entry(1), entry(2), entry(3)], groups)
  const next = layout(
    [entry(2), entry(1), entry(3)],
    projectSidebarTabGroupsForPreview(groups, pending),
    pending,
  )

  const plan = planSidebarMotion(previous, next, {
    activePreviewGroupId: 'g',
    pendingPreviewTabId: 1,
    reorderingTabId: 1,
  })

  assert.deepEqual(command(plan.commands, 'group-header:g'), {
    durationMs: 200,
    easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
    from: { x: 0, y: 38 },
    fromRenderKey: 'group-header:g',
    fromRowKind: 'group-header',
    kind: 'move',
    motionKey: 'group-header:g',
    renderKey: 'group-header:g',
    rowKey: 'group-header:g',
    rowKind: 'group-header',
    to: { x: 0, y: 0 },
    toRowKind: 'group-header',
  })
  assert.deepEqual(command(plan.commands, 'group-tab:g:e2'), {
    durationMs: 200,
    easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
    from: { x: 0, y: 38 },
    fromRenderKey: 'group-tab:g:e2',
    fromRowKind: 'group-tab',
    kind: 'move',
    motionKey: 'tab:2',
    renderKey: 'group-tab:g:e2',
    rowKey: 'group-tab:g:e2',
    rowKind: 'group-tab',
    to: { x: 0, y: 0 },
    toRowKind: 'group-tab',
  })
  assert.deepEqual(command(plan.commands, 'group-tab:g:e1'), {
    fromRowKind: 'ungrouped-tab',
    kind: 'hold',
    motionKey: 'tab:1',
    renderKey: 'group-tab:g:e1',
    reason: 'layout-only',
    rowKey: 'group-tab:g:e1',
    rowKind: 'group-tab',
    toRowKind: 'group-tab',
  })
  assert.deepEqual(command(plan.commands, 'group-tab:g:e3'), {
    fromRowKind: 'group-tab',
    kind: 'hold',
    motionKey: 'tab:3',
    renderKey: 'group-tab:g:e3',
    reason: 'stable',
    rowKey: 'group-tab:g:e3',
    rowKind: 'group-tab',
    toRowKind: 'group-tab',
  })
})

test('same-group reorder moves siblings but holds the dragged tab row', () => {
  const previous = layout([entry(1), entry(2), entry(3)], [group('g', [1, 2, 3])])
  const pending = {
    sourceGroupId: 'g',
    tabId: 1,
    targetGroupId: 'g',
    targetGroupTabIndex: 1,
    targetOrderIndex: 1,
  }
  const next = layout(
    [entry(2), entry(1), entry(3)],
    projectSidebarTabGroupsForPreview([group('g', [1, 2, 3])], pending),
    pending,
  )
  const plan = planSidebarMotion(previous, next, {
    activePreviewGroupId: 'g',
    pendingPreviewTabId: 1,
    reorderingTabId: 1,
  })

  assert.equal(command(plan.commands, 'group-tab:g:e2').kind, 'move')
  assert.deepEqual(command(plan.commands, 'group-tab:g:e1'), {
    fromRowKind: 'group-tab',
    kind: 'hold',
    motionKey: 'tab:1',
    renderKey: 'group-tab:g:e1',
    reason: 'layout-only',
    rowKey: 'group-tab:g:e1',
    rowKind: 'group-tab',
    toRowKind: 'group-tab',
  })
})

test('collapsed-group dwell-open preview declares member row enters', () => {
  const previous = layout([entry(2), entry(3), entry(4)], [group('g', [2, 3], true)])
  const pending = {
    sourceGroupId: null,
    tabId: 4,
    targetGroupId: 'g',
    targetGroupTabIndex: 2,
    targetOrderIndex: 2,
  }
  const next = layout(
    [entry(2), entry(3), entry(4)],
    projectSidebarTabGroupsForPreview([group('g', [2, 3], true)], pending),
    pending,
  )
  const plan = planSidebarMotion(previous, next, {
    activePreviewGroupId: 'g',
    pendingPreviewTabId: 4,
    reorderingTabId: 4,
  })

  assert.equal(command(plan.commands, 'group-header:g').kind, 'hold')
  assert.equal(command(plan.commands, 'group-tab:g:e2').kind, 'enter')
  assert.equal(command(plan.commands, 'group-tab:g:e3').kind, 'enter')
  assert.deepEqual(command(plan.commands, 'group-tab:g:e4'), {
    fromRowKind: 'ungrouped-tab',
    kind: 'hold',
    motionKey: 'tab:4',
    renderKey: 'group-tab:g:e4',
    reason: 'layout-only',
    rowKey: 'group-tab:g:e4',
    rowKind: 'group-tab',
    toRowKind: 'group-tab',
  })
})

test('first tab added to an empty group enters from the placeholder instead of moving from its temporary row', () => {
  const emptyProjectGroup: TabGroup = {
    collapsed: false,
    createdAt: 1,
    emptyGroupOrderIndex: 3,
    id: 'g',
    kind: 'project-chat',
    name: 'Project',
    projectId: 'project:g',
    tabIds: [],
  }
  const filledProjectGroup: TabGroup = {
    ...emptyProjectGroup,
    tabIds: [12],
  }
  const previous = layout(
    [entry(1), entry(2), entry(3), entry(5), entry(6), entry(7), entry(12)],
    [emptyProjectGroup],
  )
  const next = layout(
    [entry(1), entry(2), entry(3), entry(12), entry(5), entry(6), entry(7)],
    [filledProjectGroup],
  )

  assert.deepEqual(commandByMotionKey(planSidebarMotion(previous, next).commands, 'tab:12'), {
    durationMs: 200,
    easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
    from: { x: 0, y: 12 },
    initialOpacity: 0,
    kind: 'enter',
    motionKey: 'tab:12',
    renderKey: 'group-tab:g:e12',
    rowKey: 'group-tab:g:e12',
    rowKind: 'group-tab',
    to: { x: 0, y: 0 },
    toRowKind: 'group-tab',
  })
})

test('empty group placeholder does not enter-animate when replacing the last closed group tab', () => {
  const filledProjectGroup: TabGroup = {
    collapsed: false,
    createdAt: 1,
    id: 'g',
    kind: 'project-chat',
    name: 'Project',
    projectId: 'project:g',
    tabIds: [12],
  }
  const emptyProjectGroup: TabGroup = {
    ...filledProjectGroup,
    emptyGroupOrderIndex: 1,
    tabIds: [],
  }
  const previous = layout(
    [entry(1), entry(12), entry(2)],
    [filledProjectGroup],
  )
  const next = layout(
    [entry(1), entry(2)],
    [emptyProjectGroup],
  )

  assert.deepEqual(command(planSidebarMotion(previous, next).commands, 'group-empty:g'), {
    kind: 'hold',
    motionKey: 'group-empty:g',
    renderKey: 'group-empty:g',
    reason: 'stable',
    rowKey: 'group-empty:g',
    rowKind: 'group-empty',
    toRowKind: 'group-empty',
  })
})

test('exiting a group preserves tab motion identity across grouped and ungrouped rows', () => {
  const previous = layout([entry(1), entry(2)], [group('g', [1, 2])])
  const next = layout([entry(1), entry(2)], [])
  const plan = planSidebarMotion(previous, next)

  assert.equal(command(plan.commands, 'group-header:g').kind, 'exit')
  assert.deepEqual(commandByMotionKey(plan.commands, 'tab:1'), {
    durationMs: 200,
    easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
    from: { x: 0, y: 38 },
    fromRenderKey: 'group-tab:g:e1',
    fromRowKind: 'group-tab',
    kind: 'move',
    motionKey: 'tab:1',
    renderKey: 'ungrouped-tab:e1',
    rowKey: 'ungrouped-tab:e1',
    rowKind: 'ungrouped-tab',
    to: { x: 0, y: 0 },
    toRowKind: 'ungrouped-tab',
  })
  assert.deepEqual(commandByMotionKey(plan.commands, 'tab:2'), {
    durationMs: 200,
    easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
    from: { x: 0, y: 38 },
    fromRenderKey: 'group-tab:g:e2',
    fromRowKind: 'group-tab',
    kind: 'move',
    motionKey: 'tab:2',
    renderKey: 'ungrouped-tab:e2',
    rowKey: 'ungrouped-tab:e2',
    rowKind: 'ungrouped-tab',
    to: { x: 0, y: 0 },
    toRowKind: 'ungrouped-tab',
  })
})

test('active group previews hold rows outside the preview group', () => {
  const previous = layout([entry(1), entry(2), entry(3), entry(4)], [
    group('g1', [1, 2]),
    group('g2', [3]),
  ])
  const pending = {
    sourceGroupId: 'g1',
    tabId: 1,
    targetGroupId: 'g2',
    targetGroupTabIndex: 1,
    targetOrderIndex: 2,
  }
  const next = layout(
    [entry(2), entry(3), entry(1), entry(4)],
    projectSidebarTabGroupsForPreview([group('g1', [1, 2]), group('g2', [3])], pending),
    pending,
  )
  const plan = planSidebarMotion(previous, next, {
    activePreviewGroupId: 'g2',
    pendingPreviewTabId: 1,
    reorderingTabId: 1,
  })

  assert.deepEqual(command(plan.commands, 'group-header:g1'), {
    fromRowKind: 'group-header',
    kind: 'hold',
    motionKey: 'group-header:g1',
    renderKey: 'group-header:g1',
    reason: 'active-preview-scope',
    rowKey: 'group-header:g1',
    rowKind: 'group-header',
    toRowKind: 'group-header',
  })
})

test('pinned group exit into top normal slot holds existing normal rows', () => {
  const previous = layout([entry(2), entry(3)], [])
  const pending = {
    sourceGroupId: 'pinned-source',
    tabId: 1,
    targetGroupId: null,
    targetGroupTabIndex: null,
    targetOrderIndex: 0,
  }
  const next = layout([entry(1), entry(2), entry(3)], [], pending)
  const defaultPlan = planSidebarMotion(previous, next, {
    pendingPreviewTabId: 1,
    reorderingTabId: 1,
  })
  assert.equal(commandByMotionKey(defaultPlan.commands, 'tab:2').kind, 'move')

  const heldPlan = planSidebarMotion(previous, next, {
    holdRowsForPinnedGroupExitToTop: true,
    pendingPreviewTabId: 1,
    reorderingTabId: 1,
  })

  assert.deepEqual(commandByMotionKey(heldPlan.commands, 'tab:2'), {
    fromRowKind: 'ungrouped-tab',
    kind: 'hold',
    motionKey: 'tab:2',
    renderKey: 'ungrouped-tab:e2',
    reason: 'pinned-group-exit-top',
    rowKey: 'ungrouped-tab:e2',
    rowKind: 'ungrouped-tab',
    toRowKind: 'ungrouped-tab',
  })
  assert.deepEqual(commandByMotionKey(heldPlan.commands, 'tab:3'), {
    fromRowKind: 'ungrouped-tab',
    kind: 'hold',
    motionKey: 'tab:3',
    renderKey: 'ungrouped-tab:e3',
    reason: 'pinned-group-exit-top',
    rowKey: 'ungrouped-tab:e3',
    rowKind: 'ungrouped-tab',
    toRowKind: 'ungrouped-tab',
  })
  const draggedTabCommand = commandByMotionKey(heldPlan.commands, 'tab:1')
  assert.equal(draggedTabCommand.kind, 'hold')
  if (draggedTabCommand.kind === 'hold') {
    assert.equal(draggedTabCommand.reason, 'layout-only')
  }

  const measuredHeldPlan = planSidebarMotion(previous, next, {
    containerOffsetY: 38,
    holdRowsForPinnedGroupExitToTop: true,
    pendingPreviewTabId: 1,
    reorderingTabId: 1,
  })
  const measuredTab2Command = commandByMotionKey(measuredHeldPlan.commands, 'tab:2')
  const measuredTab3Command = commandByMotionKey(measuredHeldPlan.commands, 'tab:3')
  assert.equal(measuredTab2Command.kind, 'hold')
  assert.equal(measuredTab3Command.kind, 'hold')
  if (measuredTab2Command.kind === 'hold') {
    assert.equal(measuredTab2Command.reason, 'pinned-group-exit-top')
  }
  if (measuredTab3Command.kind === 'hold') {
    assert.equal(measuredTab3Command.reason, 'pinned-group-exit-top')
  }
})

test('simulation: normal rows hold when pinned group entry cancels local compaction', () => {
  const pending = {
    sourceGroupId: null,
    tabId: 2,
    targetGroupId: 'pinned-group',
    targetGroupTabIndex: 1,
    targetOrderIndex: 1,
  }
  const previous = layout([entry(2), entry(3), entry(4)], [])
  const next = layout([entry(3), entry(4)], [], pending)
  const defaultPlan = planSidebarMotion(previous, next, {
    pendingPreviewTabId: 2,
    reorderingTabId: 2,
  })
  assert.equal(commandByMotionKey(defaultPlan.commands, 'tab:3').kind, 'move')
  assert.equal(commandByMotionKey(defaultPlan.commands, 'tab:4').kind, 'move')

  const heldPlan = planSidebarMotion(previous, next, {
    holdRowsForPinnedGroupEntry: true,
    pendingPreviewTabId: 2,
    reorderingTabId: 2,
  })

  assert.deepEqual(commandByMotionKey(heldPlan.commands, 'tab:3'), {
    fromRowKind: 'ungrouped-tab',
    kind: 'hold',
    motionKey: 'tab:3',
    renderKey: 'ungrouped-tab:e3',
    reason: 'pinned-group-entry',
    rowKey: 'ungrouped-tab:e3',
    rowKind: 'ungrouped-tab',
    toRowKind: 'ungrouped-tab',
  })
  assert.deepEqual(commandByMotionKey(heldPlan.commands, 'tab:4'), {
    fromRowKind: 'ungrouped-tab',
    kind: 'hold',
    motionKey: 'tab:4',
    renderKey: 'ungrouped-tab:e4',
    reason: 'pinned-group-entry',
    rowKey: 'ungrouped-tab:e4',
    rowKind: 'ungrouped-tab',
    toRowKind: 'ungrouped-tab',
  })

  const measuredHeldPlan = planSidebarMotion(previous, next, {
    containerOffsetY: -38,
    holdRowsForPinnedGroupEntry: true,
    pendingPreviewTabId: 2,
    reorderingTabId: 2,
  })
  const measuredTab3Command = commandByMotionKey(measuredHeldPlan.commands, 'tab:3')
  const measuredTab4Command = commandByMotionKey(measuredHeldPlan.commands, 'tab:4')
  assert.equal(measuredTab3Command.kind, 'hold')
  assert.equal(measuredTab4Command.kind, 'hold')
  if (measuredTab3Command.kind === 'hold') {
    assert.equal(measuredTab3Command.reason, 'pinned-group-entry')
  }
  if (measuredTab4Command.kind === 'hold') {
    assert.equal(measuredTab4Command.reason, 'pinned-group-entry')
  }
})

test('simulation: normal group pin preview splits container motion at the source group', () => {
  const sourceGroup = group('source', [1, 2])
  const previous = layout([entry(0), entry(1), entry(2), entry(3)], [sourceGroup])
  const next = layout([entry(0), entry(3)], [])
  const splitPlan = planSidebarMotion(previous, next, {
    animateRowsDuringGroupDrag: true,
    containerOffsetSplitGroupId: sourceGroup.id,
    containerOffsetY: -122,
    draggingGroupId: sourceGroup.id,
    holdRemovedGroupId: sourceGroup.id,
    isDraggingGroupVisual: true,
  })

  assert.deepEqual(commandByMotionKey(splitPlan.commands, 'tab:0'), {
    fromRowKind: 'ungrouped-tab',
    kind: 'hold',
    motionKey: 'tab:0',
    renderKey: 'ungrouped-tab:e0',
    reason: 'stable',
    rowKey: 'ungrouped-tab:e0',
    rowKind: 'ungrouped-tab',
    toRowKind: 'ungrouped-tab',
  })
  assert.deepEqual(commandByMotionKey(splitPlan.commands, 'tab:3'), {
    fromRowKind: 'ungrouped-tab',
    kind: 'hold',
    motionKey: 'tab:3',
    renderKey: 'ungrouped-tab:e3',
    reason: 'stable',
    rowKey: 'ungrouped-tab:e3',
    rowKind: 'ungrouped-tab',
    toRowKind: 'ungrouped-tab',
  })
})

test('simulation: normal group pin preview clear keeps above-source rows on the container', () => {
  const sourceGroup = group('source', [1, 2])
  const previous = layout([entry(0), entry(3)], [])
  const next = layout([entry(0), entry(1), entry(2), entry(3)], [sourceGroup])
  const splitPlan = planSidebarMotion(previous, next, {
    animateRowsDuringGroupDrag: true,
    containerOffsetSplitGroupId: sourceGroup.id,
    containerOffsetY: 122,
    draggingGroupId: sourceGroup.id,
    holdRemovedGroupId: sourceGroup.id,
    isDraggingGroupVisual: true,
  })

  assert.deepEqual(commandByMotionKey(splitPlan.commands, 'tab:0'), {
    fromRowKind: 'ungrouped-tab',
    kind: 'hold',
    motionKey: 'tab:0',
    renderKey: 'ungrouped-tab:e0',
    reason: 'stable',
    rowKey: 'ungrouped-tab:e0',
    rowKind: 'ungrouped-tab',
    toRowKind: 'ungrouped-tab',
  })
  assert.deepEqual(commandByMotionKey(splitPlan.commands, 'tab:3'), {
    fromRowKind: 'ungrouped-tab',
    kind: 'hold',
    motionKey: 'tab:3',
    renderKey: 'ungrouped-tab:e3',
    reason: 'stable',
    rowKey: 'ungrouped-tab:e3',
    rowKind: 'ungrouped-tab',
    toRowKind: 'ungrouped-tab',
  })
})

test('simulation: normal rows animate when a pinned group shrink moves the list container', () => {
  const previous = layout([entry(3), entry(4)], [])
  const next = layout([entry(3), entry(4)], [])
  const defaultPlan = planSidebarMotion(previous, next)

  assert.equal(commandByMotionKey(defaultPlan.commands, 'tab:3').kind, 'hold')
  assert.equal(commandByMotionKey(defaultPlan.commands, 'tab:4').kind, 'hold')

  const shiftedPlan = planSidebarMotion(previous, next, {
    containerOffsetY: 38,
  })

  assert.deepEqual(commandByMotionKey(shiftedPlan.commands, 'tab:3'), {
    durationMs: 200,
    easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
    from: { x: 0, y: 38 },
    fromRenderKey: 'ungrouped-tab:e3',
    fromRowKind: 'ungrouped-tab',
    kind: 'move',
    motionKey: 'tab:3',
    renderKey: 'ungrouped-tab:e3',
    rowKey: 'ungrouped-tab:e3',
    rowKind: 'ungrouped-tab',
    to: { x: 0, y: 0 },
    toRowKind: 'ungrouped-tab',
  })
  assert.deepEqual(commandByMotionKey(shiftedPlan.commands, 'tab:4'), {
    durationMs: 200,
    easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
    from: { x: 0, y: 38 },
    fromRenderKey: 'ungrouped-tab:e4',
    fromRowKind: 'ungrouped-tab',
    kind: 'move',
    motionKey: 'tab:4',
    renderKey: 'ungrouped-tab:e4',
    rowKey: 'ungrouped-tab:e4',
    rowKind: 'ungrouped-tab',
    to: { x: 0, y: 0 },
    toRowKind: 'ungrouped-tab',
  })
})

test('simulation: pinned group tab promoted to pinned tab animates normal rows below it', () => {
  const previous = layout([entry(3), entry(4)], [])
  const next = layout([entry(3), entry(4)], [])
  const plan = planSidebarMotion(previous, next, {
    containerOffsetY: 38,
    holdRowsForPinnedGroupExitToTop: true,
    pendingPreviewTabId: 2,
    reorderingTabId: 2,
  })

  assert.deepEqual(commandByMotionKey(plan.commands, 'tab:3'), {
    durationMs: 200,
    easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
    from: { x: 0, y: 38 },
    fromRenderKey: 'ungrouped-tab:e3',
    fromRowKind: 'ungrouped-tab',
    kind: 'move',
    motionKey: 'tab:3',
    renderKey: 'ungrouped-tab:e3',
    rowKey: 'ungrouped-tab:e3',
    rowKind: 'ungrouped-tab',
    to: { x: 0, y: 0 },
    toRowKind: 'ungrouped-tab',
  })
  assert.deepEqual(commandByMotionKey(plan.commands, 'tab:4'), {
    durationMs: 200,
    easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
    from: { x: 0, y: 38 },
    fromRenderKey: 'ungrouped-tab:e4',
    fromRowKind: 'ungrouped-tab',
    kind: 'move',
    motionKey: 'tab:4',
    renderKey: 'ungrouped-tab:e4',
    rowKey: 'ungrouped-tab:e4',
    rowKind: 'ungrouped-tab',
    to: { x: 0, y: 0 },
    toRowKind: 'ungrouped-tab',
  })
})

test('simulation: new tab footer animates when standalone pinning shrinks the normal list', () => {
  const previous = layout([entry(3), entry(4)], [])
  const next = layout([entry(4)], [])
  const listBottomPadding = 4
  const footerCommand = planSidebarMeasuredVerticalMotion({
    motionKey: 'sidebar-footer:new-tab',
    nextTop: next.totalHeight + listBottomPadding,
    previousTop: previous.totalHeight + listBottomPadding,
  })

  assert.deepEqual(commandByMotionKey(
    planSidebarMotion(previous, next, {
      pendingPreviewTabId: 3,
      reorderingTabId: 3,
    }).commands,
    'tab:4',
  ), {
    durationMs: 200,
    easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
    from: { x: 0, y: 38 },
    fromRenderKey: 'ungrouped-tab:e4',
    fromRowKind: 'ungrouped-tab',
    kind: 'move',
    motionKey: 'tab:4',
    renderKey: 'ungrouped-tab:e4',
    rowKey: 'ungrouped-tab:e4',
    rowKind: 'ungrouped-tab',
    to: { x: 0, y: 0 },
    toRowKind: 'ungrouped-tab',
  })
  assert.deepEqual(footerCommand, {
    durationMs: 200,
    easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
    from: { x: 0, y: 38 },
    kind: 'move',
    motionKey: 'sidebar-footer:new-tab',
    to: { x: 0, y: 0 },
  })
})

test('ungrouped tab moving through multiple groups keeps one logical tab command', () => {
  const groups = [
    group('g1', [2]),
    group('g2', [3]),
    group('g3', [4]),
  ]
  const pending = {
    sourceGroupId: null,
    tabId: 1,
    targetGroupId: 'g3',
    targetGroupTabIndex: 1,
    targetOrderIndex: 3,
  }
  const previous = layout([entry(1), entry(2), entry(3), entry(4), entry(5)], groups)
  const next = layout(
    [entry(2), entry(3), entry(4), entry(1), entry(5)],
    projectSidebarTabGroupsForPreview(groups, pending),
    pending,
  )
  const plan = planSidebarMotion(previous, next, {
    activePreviewGroupId: 'g3',
    pendingPreviewTabId: 1,
    reorderingTabId: 1,
  })

  assert.deepEqual(assertSingleLogicalCommand(plan.commands, 'tab:1'), {
    fromRowKind: 'ungrouped-tab',
    kind: 'hold',
    motionKey: 'tab:1',
    renderKey: 'group-tab:g3:e1',
    reason: 'layout-only',
    rowKey: 'group-tab:g3:e1',
    rowKind: 'group-tab',
    toRowKind: 'group-tab',
  })
})

test('tab moving from group one to group N does not exit and enter as separate rows', () => {
  const groups = [
    group('g1', [1, 2]),
    group('g2', [3]),
    group('g3', [4]),
    group('g4', [5]),
  ]
  const pending = {
    sourceGroupId: 'g1',
    tabId: 1,
    targetGroupId: 'g4',
    targetGroupTabIndex: 1,
    targetOrderIndex: 4,
  }
  const previous = layout([entry(1), entry(2), entry(3), entry(4), entry(5), entry(6)], groups)
  const next = layout(
    [entry(2), entry(3), entry(4), entry(5), entry(1), entry(6)],
    projectSidebarTabGroupsForPreview(groups, pending),
    pending,
  )
  const plan = planSidebarMotion(previous, next, {
    activePreviewGroupId: 'g4',
    pendingPreviewTabId: 1,
    reorderingTabId: 1,
  })
  const tabCommand = assertSingleLogicalCommand(plan.commands, 'tab:1')

  assert.equal(tabCommand.kind, 'hold')
  assert.equal(tabCommand.rowKey, 'group-tab:g4:e1')
  assert.equal(tabCommand.fromRowKind, 'group-tab')
  assert.equal(tabCommand.toRowKind, 'group-tab')
  assert.equal(plan.commands.some((candidate) => candidate.motionKey === 'tab:1' && candidate.kind === 'exit'), false)
  assert.equal(plan.commands.some((candidate) => candidate.motionKey === 'tab:1' && candidate.kind === 'enter'), false)
})

test('neutral cross-group frame moves a grouped tab to normal shape as one entity', () => {
  const previous = layout([entry(1), entry(2), entry(3)], [group('g1', [1]), group('g2', [2])])
  const next = layout([entry(1), entry(2), entry(3)], [group('g2', [2])])
  const plan = planSidebarMotion(previous, next)
  const tabCommand = assertSingleLogicalCommand(plan.commands, 'tab:1')

  assert.equal(tabCommand.kind, 'move')
  assert.equal(tabCommand.fromRowKind, 'group-tab')
  assert.equal(tabCommand.toRowKind, 'ungrouped-tab')
  assert.equal(tabCommand.rowKey, 'ungrouped-tab:e1')
})

test('collapsed target group dwell opens without splitting source tab identity', () => {
  const groups = [
    group('source', [1]),
    group('collapsed', [2, 3], true),
    group('after', [4]),
  ]
  const pending = {
    sourceGroupId: 'source',
    tabId: 1,
    targetGroupId: 'collapsed',
    targetGroupTabIndex: 2,
    targetOrderIndex: 2,
  }
  const previous = layout([entry(1), entry(2), entry(3), entry(4)], groups)
  const next = layout(
    [entry(2), entry(3), entry(1), entry(4)],
    projectSidebarTabGroupsForPreview(groups, pending),
    pending,
  )
  const plan = planSidebarMotion(previous, next, {
    activePreviewGroupId: 'collapsed',
    pendingPreviewTabId: 1,
    reorderingTabId: 1,
  })

  assert.equal(assertSingleLogicalCommand(plan.commands, 'tab:1').rowKey, 'group-tab:collapsed:e1')
  assert.equal(commandByMotionKey(plan.commands, 'tab:2').kind, 'enter')
  assert.equal(commandByMotionKey(plan.commands, 'tab:3').kind, 'enter')
})

test('empty source placeholder is explicit during cross-group drag', () => {
  const previous = layout([entry(1), entry(2)], [group('source', [1]), group('target', [2])])
  const pending = {
    sourceGroupId: 'source',
    tabId: 1,
    targetGroupId: 'target',
    targetGroupTabIndex: 1,
    targetOrderIndex: 1,
  }
  const visualGroups = projectSidebarTabGroupsForPreview([group('source', [1]), group('target', [2])], pending)
  const next = layout(
    [entry(2), entry(1)],
    visualGroups,
    pending,
    {
      draggedTabIds: [1],
      group: group('source', [1]),
      tabOrderIndex: 0,
    },
  )
  const plan = planSidebarMotion(previous, next, {
    activePreviewGroupId: 'target',
    pendingPreviewTabId: 1,
    reorderingTabId: 1,
  })

  assert.equal(commandByMotionKey(plan.commands, 'group-header:source').kind, 'hold')
  assert.equal(assertSingleLogicalCommand(plan.commands, 'tab:1').rowKey, 'group-tab:target:e1')
})

test('simulation: neutral last-tab drag moves the empty source group below the dragged slot', () => {
  const sourceGroup = group('source', [1])
  const previous = layout([entry(0), entry(1), entry(2)], [sourceGroup])
  const pending = {
    sourceGroupId: sourceGroup.id,
    sourceGroupPlaceholderSide: 'after-dragged-tab' as const,
    tabId: 1,
    targetGroupId: null,
    targetGroupTabIndex: null,
    targetOrderIndex: 1,
  }
  const next = layout(
    [entry(0), entry(1), entry(2)],
    projectSidebarTabGroupsForPreview([sourceGroup], pending),
    pending,
    {
      draggedTabIds: [1],
      group: sourceGroup,
      tabOrderIndex: 1,
    },
  )
  const plan = planSidebarMotion(previous, next, {
    pendingPreviewTabId: 1,
    reorderingTabId: 1,
  })

  assert.deepEqual(command(plan.commands, 'group-header:source'), {
    durationMs: 200,
    easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
    from: { x: 0, y: -38 },
    fromRenderKey: 'group-header:source',
    fromRowKind: 'group-header',
    kind: 'move',
    motionKey: 'group-header:source',
    renderKey: 'group-header:source',
    rowKey: 'group-header:source',
    rowKind: 'group-header',
    to: { x: 0, y: 0 },
    toRowKind: 'group-header',
  })
  assert.deepEqual(assertSingleLogicalCommand(plan.commands, 'tab:1'), {
    fromRowKind: 'group-tab',
    kind: 'hold',
    motionKey: 'tab:1',
    renderKey: 'ungrouped-tab:e1',
    reason: 'layout-only',
    rowKey: 'ungrouped-tab:e1',
    rowKind: 'ungrouped-tab',
    toRowKind: 'ungrouped-tab',
  })
})

test('simulation: downward last-tab drag keeps the empty source group above the dragged slot', () => {
  const sourceGroup = group('source', [1])
  const previous = layout([entry(0), entry(1), entry(2)], [sourceGroup])
  const pending = {
    sourceGroupId: sourceGroup.id,
    sourceGroupPlaceholderSide: 'before-dragged-tab' as const,
    tabId: 1,
    targetGroupId: null,
    targetGroupTabIndex: null,
    targetOrderIndex: 1,
  }
  const next = layout(
    [entry(0), entry(1), entry(2)],
    projectSidebarTabGroupsForPreview([sourceGroup], pending),
    pending,
    {
      draggedTabIds: [1],
      group: sourceGroup,
      tabOrderIndex: 1,
    },
  )
  const plan = planSidebarMotion(previous, next, {
    pendingPreviewTabId: 1,
    reorderingTabId: 1,
  })

  assert.deepEqual(command(plan.commands, 'group-header:source'), {
    fromRowKind: 'group-header',
    kind: 'hold',
    motionKey: 'group-header:source',
    renderKey: 'group-header:source',
    reason: 'stable',
    rowKey: 'group-header:source',
    rowKind: 'group-header',
    toRowKind: 'group-header',
  })
  assert.deepEqual(assertSingleLogicalCommand(plan.commands, 'tab:1'), {
    fromRowKind: 'group-tab',
    kind: 'hold',
    motionKey: 'tab:1',
    renderKey: 'ungrouped-tab:e1',
    reason: 'layout-only',
    rowKey: 'ungrouped-tab:e1',
    rowKind: 'ungrouped-tab',
    toRowKind: 'ungrouped-tab',
  })
})

test('delete/cancel states are explicit', () => {
  const previous = layout([entry(1), entry(2)], [group('g', [2])])
  const deleted = layout([entry(1)], [])
  const deletePlan = planSidebarMotion(previous, deleted)
  assert.equal(command(deletePlan.commands, 'group-header:g').kind, 'exit')

  const cancelPlan = planSidebarMotion(previous, previous)
  assert.ok(cancelPlan.commands.every((candidate) => candidate.kind === 'hold'))
  assert.ok(cancelPlan.commands.every((candidate) => candidate.kind !== 'hold' || candidate.reason === 'stable' || candidate.reason === 'layout-only'))
})

test('closing the first leaf of a grouped split slot does not animate the survivor as a new row', () => {
  const previous = layout([splitEntry('split-a', [1, 2])], [group('g', [1, 2])])
  const next = layout([splitEntry('split-a', [2], 2)], [group('g', [2])])
  const plan = planSidebarMotion(previous, next)

  assert.equal(
    previous.rows.find((row) => row.renderKey === 'group-tab:g:split-a')?.motionKey,
    'tab:1',
  )
  assert.equal(
    next.rows.find((row) => row.renderKey === 'group-tab:g:split-a')?.motionKey,
    'tab:2',
  )
  assert.deepEqual(command(plan.commands, 'group-tab:g:split-a'), {
    fromRowKind: 'group-tab',
    kind: 'hold',
    motionKey: 'tab:2',
    renderKey: 'group-tab:g:split-a',
    reason: 'stable',
    rowKey: 'group-tab:g:split-a',
    rowKind: 'group-tab',
    toRowKind: 'group-tab',
  })
  assert.equal(
    plan.commands.some((candidate) => candidate.kind === 'enter' || candidate.kind === 'exit'),
    false,
  )
})

test('ghost motion records path and shape changes', () => {
  assert.deepEqual(planSidebarGhostMotion({
    current: { height: 34, left: 40, shape: 'grouped', top: 20, width: 180 },
    previous: { height: 34, left: 8, shape: 'normal', top: 20, width: 220 },
  }), {
    durationMs: 200,
    easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
    from: { height: 34, left: 8, top: 20, width: 220 },
    kind: 'ghost',
    shapeChanged: true,
    to: { height: 34, left: 40, top: 20, width: 180 },
  })
})

test('motion adapter applies generated keyframes and tracks cancellation', () => {
  const animation = fakeAnimation()
  const { calls, element, style } = fakeMotionElement(() => asAnimation(animation))
  const activeAnimations = new Map<string, SidebarActiveMotion>()

  applySidebarMotionCommands([
    {
      durationMs: 200,
      easing: 'ease',
      from: { x: 0, y: 38 },
      fromRenderKey: 'old-row',
      fromRowKind: 'ungrouped-tab',
      kind: 'move',
      motionKey: 'tab:1',
      renderKey: 'row',
      rowKey: 'row',
      rowKind: 'group-tab',
      to: { x: 0, y: 0 },
      toRowKind: 'group-tab',
    },
  ], new Map([['row', element as never]]), activeAnimations)

  assert.equal(calls.length, 1)
  assert.equal(style.values.get('will-change'), 'transform, opacity')
  assert.equal(activeAnimations.get('tab:1')?.animation, animation)
  assert.equal(activeAnimations.get('tab:1')?.carryRetarget, true)
  assert.deepEqual(calls[0], {
    keyframes: [
      { opacity: 1, transform: 'translate3d(0px, 38px, 0)' },
      { opacity: 1, transform: 'translate3d(0px, 0px, 0)' },
    ],
    options: { duration: 200, easing: 'ease', fill: 'none' },
  })

  applySidebarMotionCommands([
    {
      kind: 'hold',
      motionKey: 'tab:1',
      renderKey: 'row',
      reason: 'stable',
      rowKey: 'row',
      rowKind: 'group-tab',
      toRowKind: 'group-tab',
    },
  ], new Map([['row', element as never]]), activeAnimations)

  assert.equal(animation.cancelCalled, false)
  assert.equal(activeAnimations.get('tab:1')?.animation, animation)
})

test('motion adapter preserves drag overlay source opacity during dragging holds', () => {
  const animation = fakeAnimation()
  const { element, style } = fakeMotionElement(() => asAnimation(animation))
  const activeAnimations = new Map<string, SidebarActiveMotion>([
    ['group-header:g', {
      animation: asAnimation(animation),
      carryRetarget: true,
      element: element as never,
      renderKey: 'group-header:g',
    }],
  ])

  element.dataset.dragOverlaySource = 'true'
  style.values.set('opacity', '0')
  style.values.set('transform', 'translate3d(0, 8px, 0)')
  style.values.set('will-change', 'transform, opacity')

  applySidebarMotionCommands([
    {
      kind: 'hold',
      motionKey: 'group-header:g',
      renderKey: 'group-header:g',
      reason: 'dragging-group',
      rowKey: 'group-header:g',
      rowKind: 'group-header',
      toRowKind: 'group-header',
    },
  ], new Map([['group-header:g', element as never]]), activeAnimations)

  assert.equal(animation.cancelCalled, true)
  assert.equal(activeAnimations.has('group-header:g'), false)
  assert.equal(style.values.get('opacity'), '0')
  assert.equal(style.values.has('transform'), false)
  assert.equal(style.values.has('will-change'), false)
})

test('motion adapter cancels stale ownership when a stable row changes motion key', () => {
  const animation = fakeAnimation()
  const { element, style } = fakeMotionElement(() => asAnimation(animation))
  const activeAnimations = new Map<string, SidebarActiveMotion>([
    ['tab:1', {
      animation: asAnimation(animation),
      carryRetarget: false,
      element: element as never,
      renderKey: 'group-tab:g:split-a',
    }],
  ])

  style.values.set('transform', 'translate3d(0, 12px, 0)')
  style.values.set('will-change', 'transform, opacity')

  applySidebarMotionCommands([
    {
      fromRowKind: 'group-tab',
      kind: 'hold',
      motionKey: 'tab:2',
      renderKey: 'group-tab:g:split-a',
      reason: 'stable',
      rowKey: 'group-tab:g:split-a',
      rowKind: 'group-tab',
      toRowKind: 'group-tab',
    },
  ], new Map([['group-tab:g:split-a', element as never]]), activeAnimations)

  assert.equal(animation.cancelCalled, true)
  assert.equal(activeAnimations.has('tab:1'), false)
  assert.equal(activeAnimations.has('tab:2'), false)
  assert.equal(style.values.has('transform'), false)
  assert.equal(style.values.has('will-change'), false)
})

test('motion adapter hands animation ownership across render row changes by motion key', () => {
  const firstAnimation = fakeAnimation()
  const secondAnimation = fakeAnimation()
  const first = fakeMotionElement(() => asAnimation(firstAnimation))
  const second = fakeMotionElement(() => asAnimation(secondAnimation))
  const activeAnimations = new Map<string, SidebarActiveMotion>()

  applySidebarMotionCommands([
    {
      durationMs: 200,
      easing: 'ease',
      from: { x: 0, y: 38 },
      fromRenderKey: 'group-tab:g1:e1',
      fromRowKind: 'group-tab',
      kind: 'move',
      motionKey: 'tab:1',
      renderKey: 'ungrouped-tab:e1',
      rowKey: 'ungrouped-tab:e1',
      rowKind: 'ungrouped-tab',
      to: { x: 0, y: 0 },
      toRowKind: 'ungrouped-tab',
    },
  ], new Map([['ungrouped-tab:e1', first.element as never]]), activeAnimations)

  applySidebarMotionCommands([
    {
      durationMs: 200,
      easing: 'ease',
      from: { x: 0, y: 76 },
      fromRenderKey: 'ungrouped-tab:e1',
      fromRowKind: 'ungrouped-tab',
      kind: 'move',
      motionKey: 'tab:1',
      renderKey: 'group-tab:g2:e1',
      rowKey: 'group-tab:g2:e1',
      rowKind: 'group-tab',
      to: { x: 0, y: 0 },
      toRowKind: 'group-tab',
    },
  ], new Map([['group-tab:g2:e1', second.element as never]]), activeAnimations)

  assert.equal(firstAnimation.cancelCalled, true)
  assert.equal(first.style.values.has('will-change'), false)
  assert.equal(activeAnimations.get('tab:1')?.animation, secondAnimation)
  assert.equal(activeAnimations.get('tab:1')?.renderKey, 'group-tab:g2:e1')
  assert.equal(second.calls.length, 1)
})

test('motion adapter does not use enter animations as retarget carry sources', () => {
  const animation = fakeAnimation()
  const { calls, element } = fakeMotionElement(() => asAnimation(animation))
  const activeAnimations = new Map<string, SidebarActiveMotion>()

  applySidebarMotionCommands([
    {
      durationMs: 200,
      easing: 'ease',
      from: { x: 0, y: 12 },
      initialOpacity: 0,
      kind: 'enter',
      motionKey: 'tab:1',
      renderKey: 'group-tab:g:e1',
      rowKey: 'group-tab:g:e1',
      rowKind: 'group-tab',
      to: { x: 0, y: 0 },
      toRowKind: 'group-tab',
    },
  ], new Map([['group-tab:g:e1', element as never]]), activeAnimations)

  assert.equal(calls.length, 1)
  assert.equal(activeAnimations.get('tab:1')?.animation, animation)
  assert.equal(activeAnimations.get('tab:1')?.carryRetarget, false)
})

test('motion adapter ignores stale finished callbacks after a logical handoff', async () => {
  const firstFinished = deferred()
  const firstAnimation = fakeAnimation(firstFinished.promise)
  const secondAnimation = fakeAnimation()
  const first = fakeMotionElement(() => asAnimation(firstAnimation))
  const second = fakeMotionElement(() => asAnimation(secondAnimation))
  const activeAnimations = new Map<string, SidebarActiveMotion>()

  applySidebarMotionCommands([
    {
      durationMs: 200,
      easing: 'ease',
      from: { x: 0, y: 38 },
      fromRenderKey: 'group-tab:g1:e1',
      fromRowKind: 'group-tab',
      kind: 'move',
      motionKey: 'tab:1',
      renderKey: 'ungrouped-tab:e1',
      rowKey: 'ungrouped-tab:e1',
      rowKind: 'ungrouped-tab',
      to: { x: 0, y: 0 },
      toRowKind: 'ungrouped-tab',
    },
  ], new Map([['ungrouped-tab:e1', first.element as never]]), activeAnimations)

  applySidebarMotionCommands([
    {
      durationMs: 200,
      easing: 'ease',
      from: { x: 0, y: 76 },
      fromRenderKey: 'ungrouped-tab:e1',
      fromRowKind: 'ungrouped-tab',
      kind: 'move',
      motionKey: 'tab:1',
      renderKey: 'group-tab:g2:e1',
      rowKey: 'group-tab:g2:e1',
      rowKind: 'group-tab',
      to: { x: 0, y: 0 },
      toRowKind: 'group-tab',
    },
  ], new Map([['group-tab:g2:e1', second.element as never]]), activeAnimations)

  firstFinished.resolve()
  await firstFinished.promise
  await new Promise((resolve) => setTimeout(resolve, 0))

  assert.equal(activeAnimations.get('tab:1')?.animation, secondAnimation)
})
