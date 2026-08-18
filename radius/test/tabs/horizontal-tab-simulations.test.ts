import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildHorizontalDragSourceGroupPlaceholder,
  buildHorizontalLayoutSnapshot,
  getVisibleHorizontalGroupTabs,
  HORIZONTAL_LAYOUT_METRICS,
  projectHorizontalTabGroupsForPreview,
  simulateHorizontalCssSizing,
  type HorizontalPendingGroupDrop,
  type HorizontalSourceGroupPlaceholder,
} from '../../src/renderer/features/tabs/lib/horizontal-layout-model.ts'
import {
  projectHorizontalDraggedRect,
  resolveHorizontalGroupPreviewTabIndex,
  resolveHorizontalGroupPreviewTarget,
  resolveHorizontalReorderTargetIndex,
  type HorizontalRect,
} from '../../src/renderer/features/tabs/lib/horizontal-drag-model.ts'
import {
  planHorizontalMeasuredMotion,
  resolveHorizontalGroupSurfaceStartFromVisual,
  type HorizontalMeasuredMotionSnapshot,
  type HorizontalMotionRect,
} from '../../src/renderer/features/tabs/lib/horizontal-motion-model.ts'
import type { TabGroup } from '../../src/renderer/features/tabs/groups/tab-groups.ts'

type Entry = {
  leaves: { tabId: number }[]
  tabId: number
}

function entry(tabId: number): Entry {
  return {
    leaves: [{ tabId }],
    tabId,
  }
}

function entries(count: number): Entry[] {
  return Array.from({ length: count }, (_, index) => entry(index + 1))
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

function rect(left: number, width: number, top = 0, height = 30): HorizontalRect {
  return {
    bottom: top + height,
    height,
    left,
    right: left + width,
    top,
    width,
  }
}

function motionRect(left: number, width: number, top = 0, height = 30): HorizontalMotionRect {
  return { height, left, top, width }
}

function assertFiniteRect(candidate: HorizontalMotionRect) {
  assert.ok(Number.isFinite(candidate.left), 'left should be finite')
  assert.ok(Number.isFinite(candidate.top), 'top should be finite')
  assert.ok(Number.isFinite(candidate.width), 'width should be finite')
  assert.ok(Number.isFinite(candidate.height), 'height should be finite')
  assert.ok(candidate.width >= 0, 'width should be non-negative')
  assert.ok(candidate.height >= 0, 'height should be non-negative')
}

function assertGroupMembershipInvariant(groups: readonly TabGroup[], allTabIds: readonly number[]) {
  const groupedTabIds = groups.flatMap((candidate) => candidate.tabIds)
  const groupedSet = new Set(groupedTabIds)
  assert.equal(groupedSet.size, groupedTabIds.length, 'grouped tabs should not contain duplicates')
  for (const tabId of groupedTabIds) {
    assert.ok(allTabIds.includes(tabId), `grouped tab ${tabId} should exist in tab order`)
  }
}

function measuredSnapshot(
  tabEntries: Entry[],
  groups: TabGroup[],
  containerWidth: number,
  options: {
    pendingGroupDrop?: HorizontalPendingGroupDrop | null
    sourceGroupPlaceholder?: HorizontalSourceGroupPlaceholder | null
  } = {},
): HorizontalMeasuredMotionSnapshot {
  const layout = buildHorizontalLayoutSnapshot({
    entries: tabEntries,
    getTabId: (candidate) => candidate.tabId,
    groups,
    pendingGroupDrop: options.pendingGroupDrop ?? null,
    sourceGroupPlaceholder: options.sourceGroupPlaceholder ?? null,
  })
  const sizing = simulateHorizontalCssSizing({
    containerWidth,
    getTabId: (candidate) => candidate.tabId,
    topLevelItems: layout.topLevelItems,
  })
  const sizingGroups = new Map(sizing.groups.map((candidate) => [candidate.groupId, candidate]))
  const slots: HorizontalMeasuredMotionSnapshot['slots'] = []
  const groupSurfaces: HorizontalMeasuredMotionSnapshot['groupSurfaces'] = []
  let left = 0

  for (const item of layout.topLevelItems) {
    if (item.kind === 'tab') {
      const slotRect = motionRect(left, sizing.tabWidth)
      slots.push({
        motionKey: `tab:${item.entry.tabId}`,
        rect: slotRect,
        renderKey: `tab:${item.entry.tabId}`,
        slotKey: `tab:${item.entry.tabId}`,
        slotKind: 'tab',
        tabIds: [item.entry.tabId],
      })
      left += sizing.tabWidth + HORIZONTAL_LAYOUT_METRICS.gap
      continue
    }

    const groupSizing = sizingGroups.get(item.group.id)
    assert.ok(groupSizing, `expected sizing for group ${item.group.id}`)
    const groupRect = motionRect(left, groupSizing.totalWidth)
    slots.push({
      groupId: item.group.id,
      motionKey: `group:${item.group.id}`,
      rect: groupRect,
      renderKey: `group:${item.group.id}`,
      slotKey: `group:${item.group.id}`,
      slotKind: 'group',
      tabIds: item.tabs.map((entry) => entry.tabId),
    })
    groupSurfaces.push({
      groupId: item.group.id,
      rect: groupRect,
      surfaceKey: `group:${item.group.id}`,
    })

    const visibleGroupTabs = getVisibleHorizontalGroupTabs(item, () => false)
    let tabLeft = left + groupSizing.labelWidth
    for (const groupEntry of visibleGroupTabs) {
      const slotRect = motionRect(tabLeft, sizing.tabWidth)
      slots.push({
        groupId: item.group.id,
        motionKey: `tab:${groupEntry.tabId}`,
        rect: slotRect,
        renderKey: `tab:${groupEntry.tabId}`,
        slotKey: `tab:${groupEntry.tabId}`,
        slotKind: 'tab',
        tabIds: [groupEntry.tabId],
      })
      tabLeft += sizing.tabWidth + HORIZONTAL_LAYOUT_METRICS.gap
    }

    left += groupSizing.totalWidth + HORIZONTAL_LAYOUT_METRICS.gap
  }

  for (const slot of slots) assertFiniteRect(slot.rect)
  for (const surface of groupSurfaces) assertFiniteRect(surface.rect)
  return { groupSurfaces, slots }
}

function surfaceAnchor(
  previousGroups: TabGroup[],
  nextGroups: TabGroup[],
  containerWidth: number,
  groupId = 'g',
) {
  const tabEntries = entries(8)
  const previous = measuredSnapshot(tabEntries, previousGroups, containerWidth)
  const next = measuredSnapshot(tabEntries, nextGroups, containerWidth)
  const plan = planHorizontalMeasuredMotion(previous, next)
  const surface = plan.groupSurfaces.find((candidate) => candidate.groupId === groupId)
  assert.ok(surface, `expected group surface motion for ${groupId}`)
  assert.ok(Number.isFinite(surface.from.width), 'surface width should be finite')
  assert.ok(Number.isFinite(surface.from.x), 'surface x should be finite')
  return surface.anchor
}

for (const containerWidth of [520, 760, 980]) {
  for (const groupSize of [2, 3, 4]) {
    const groupTabs = Array.from({ length: groupSize }, (_, index) => index + 3)
    const rightExternalTabId = groupTabs[groupTabs.length - 1] + 1
    test(`simulation: right-side group grows from stable left edge width=${containerWidth} size=${groupSize}`, () => {
      const previousGroups = [group('g', groupTabs)]
      const nextGroups = [group('g', [...groupTabs, rightExternalTabId])]

      assert.equal(surfaceAnchor(previousGroups, nextGroups, containerWidth), 'left')
    })

    test(`simulation: left-side group grows from stable right edge width=${containerWidth} size=${groupSize}`, () => {
      const previousGroups = [group('g', groupTabs)]
      const nextGroups = [group('g', [2, ...groupTabs])]

      assert.equal(surfaceAnchor(previousGroups, nextGroups, containerWidth), 'right')
    })

    test(`simulation: right-side group shrinks from stable left edge width=${containerWidth} size=${groupSize}`, () => {
      const previousGroups = [group('g', [...groupTabs, rightExternalTabId])]
      const nextGroups = [group('g', groupTabs)]

      assert.equal(surfaceAnchor(previousGroups, nextGroups, containerWidth), 'left')
    })

    test(`simulation: left-side group shrinks from stable right edge width=${containerWidth} size=${groupSize}`, () => {
      const previousGroups = [group('g', [2, ...groupTabs])]
      const nextGroups = [group('g', groupTabs)]

      assert.equal(surfaceAnchor(previousGroups, nextGroups, containerWidth), 'right')
    })
  }
}

test('simulation: generated pending group previews preserve tab membership invariants', () => {
  const allTabIds = entries(8).map((candidate) => candidate.tabId)
  const baseGroups = [
    group('a', [2, 3]),
    group('b', [6, 7]),
  ]
  let cases = 0

  for (const tabId of allTabIds) {
    for (const targetGroupId of [null, 'a', 'b']) {
      for (const targetGroupTabIndex of [0, 1, 2, 3]) {
        const projectedGroups = projectHorizontalTabGroupsForPreview(baseGroups, {
          tabId,
          targetGroupId,
          targetGroupTabIndex,
        })
        assertGroupMembershipInvariant(projectedGroups, allTabIds)
        assert.ok(projectedGroups.every((candidate) => candidate.tabIds.length > 0))
        if (targetGroupId) {
          const targetGroup = projectedGroups.find((candidate) => candidate.id === targetGroupId)
          assert.ok(targetGroup?.tabIds.includes(tabId), `target group ${targetGroupId} should include ${tabId}`)
          assert.equal(targetGroup?.collapsed, false)
        }
        cases += 1
      }
    }
  }

  assert.equal(cases, 96)
})

test('simulation: reorder target is bounded and monotonic while dragging right', () => {
  const slotSets = [
    [
      { left: 0, tabIds: [1], width: 92 },
      { left: 96, tabIds: [2, 3], width: 196 },
      { left: 296, tabIds: [4], width: 128 },
      { left: 428, tabIds: [5, 6, 7], width: 292 },
    ],
    [
      { left: 0, tabIds: [1, 2], width: 172 },
      { left: 176, tabIds: [3], width: 84 },
      { left: 264, tabIds: [4, 5], width: 168 },
      { left: 436, tabIds: [6], width: 148 },
    ],
  ]
  let cases = 0

  for (const slots of slotSets) {
    let previousTarget = 0
    for (let right = -20; right <= 780; right += 20) {
      const target = resolveHorizontalReorderTargetIndex({
        direction: 'right',
        draggedBounds: { left: right - 100, right },
        draggedTabIds: [1],
        slots,
        startIndex: 0,
      })
      assert.ok(target >= previousTarget, `target should not move backwards while dragging right: ${target} < ${previousTarget}`)
      assert.ok(target >= 0 && target <= 6)
      previousTarget = target
      cases += 1
    }
  }

  assert.equal(cases, 82)
})

test('simulation: reorder target is bounded and monotonic while dragging left', () => {
  const slots = [
    { left: 0, tabIds: [1, 2], width: 172 },
    { left: 176, tabIds: [3], width: 84 },
    { left: 264, tabIds: [4, 5], width: 168 },
    { left: 436, tabIds: [6], width: 148 },
  ]
  let previousTarget = 6
  let cases = 0

  for (let left = 660; left >= -40; left -= 20) {
    const target = resolveHorizontalReorderTargetIndex({
      direction: 'left',
      draggedBounds: { left, right: left + 100 },
      draggedTabIds: [6],
      slots,
      startIndex: 5,
    })
    assert.ok(target <= previousTarget, `target should not move forwards while dragging left: ${target} > ${previousTarget}`)
    assert.ok(target >= 0 && target <= 5)
    previousTarget = target
    cases += 1
  }

  assert.equal(cases, 36)
})

test('simulation: group preview enters only after edge penetration from both sides', () => {
  const targetGroup = group('g', [3, 4, 5])
  const groupRect = rect(240, 360)
  const stableGroupRects = new Map([['g', groupRect]])
  let cases = 0

  for (let deltaX = 0; deltaX <= 360; deltaX += 8) {
    const startTabRect = rect(80, 100)
    const projected = projectHorizontalDraggedRect(startTabRect, deltaX, 0)
    const target = resolveHorizontalGroupPreviewTarget(projected, {
      deltaX,
      effectiveTargetGroupId: null,
      groups: [targetGroup],
      lastExitedGroupId: null,
      stableGroupRects,
      startTabRect,
    })
    const expected = projected.right >= groupRect.left + 22 ? 'g' : undefined
    assert.equal(target, expected)
    cases += 1
  }

  for (let deltaX = 0; deltaX >= -360; deltaX -= 8) {
    const startTabRect = rect(720, 100)
    const projected = projectHorizontalDraggedRect(startTabRect, deltaX, 0)
    const target = resolveHorizontalGroupPreviewTarget(projected, {
      deltaX,
      effectiveTargetGroupId: null,
      groups: [targetGroup],
      lastExitedGroupId: null,
      stableGroupRects,
      startTabRect,
    })
    const expected = projected.left <= groupRect.right - 22 ? 'g' : undefined
    assert.equal(target, expected)
    cases += 1
  }

  assert.equal(cases, 92)
})

test('simulation: right-side group preview appends until crossing tab midpoints', () => {
  const targetGroup = group('g', [3, 4])
  const groupRect = rect(340, 464)
  const groupTabSlots = [
    { left: 409, tabId: 3, width: 180 },
    { left: 593, tabId: 4, width: 180 },
  ]
  const startTabRect = rect(808, 180)

  assert.equal(resolveHorizontalGroupPreviewTabIndex({
    direction: 'left',
    draggedBounds: { left: 780, right: 960 },
    draggedTabId: 5,
    group: targetGroup,
    groupRect,
    groupTabSlots,
    startTabRect,
    targetGroupId: 'g',
  }), 2)

  assert.equal(resolveHorizontalGroupPreviewTabIndex({
    direction: 'left',
    draggedBounds: { left: 650, right: 830 },
    draggedTabId: 5,
    group: targetGroup,
    groupRect,
    groupTabSlots,
    startTabRect,
    targetGroupId: 'g',
  }), 1)

  assert.equal(resolveHorizontalGroupPreviewTabIndex({
    direction: 'left',
    draggedBounds: { left: 450, right: 630 },
    draggedTabId: 5,
    group: targetGroup,
    groupRect,
    groupTabSlots,
    startTabRect,
    targetGroupId: 'g',
  }), 0)
})

test('simulation: group preview exits at buffered edges and suppresses stale re-entry', () => {
  const targetGroup = group('g', [2, 3, 4])
  const groupRect = rect(200, 320)
  const stableGroupRects = new Map([['g', groupRect]])
  let cases = 0

  for (let deltaX = -220; deltaX <= 220; deltaX += 10) {
    const startTabRect = rect(300, 100)
    const projected = projectHorizontalDraggedRect(startTabRect, deltaX, 0)
    const target = resolveHorizontalGroupPreviewTarget(projected, {
      deltaX,
      effectiveTargetGroupId: 'g',
      groups: [targetGroup],
      lastExitedGroupId: null,
      stableGroupRects,
      startTabRect,
    })
    const exitedLeft = deltaX < 0 && projected.left <= groupRect.left - 8
    const exitedRight = deltaX >= 0 && projected.right >= groupRect.right + 8
    assert.equal(target, exitedLeft || exitedRight ? null : undefined)
    cases += 1
  }

  for (const deltaX of [-120, -80, 80, 120]) {
    const startTabRect = rect(260, 100)
    const projected = projectHorizontalDraggedRect(startTabRect, deltaX, 0)
    const target = resolveHorizontalGroupPreviewTarget(projected, {
      deltaX,
      effectiveTargetGroupId: null,
      groups: [targetGroup],
      lastExitedGroupId: 'g',
      stableGroupRects,
      startTabRect,
    })
    const stillPastExitedEdge =
      deltaX >= 0
        ? projected.right >= groupRect.right + 8
        : projected.left <= groupRect.left - 8
    assert.equal(target, stillPastExitedEdge ? undefined : 'g')
    cases += 1
  }

  assert.equal(cases, 49)
})

test('simulation: source group does not immediately re-enter after crossing into another group', () => {
  const sourceGroup = group('source', [1, 2])
  const targetGroup = group('target', [3])
  const sourceRect = rect(156.52, 464.36)
  const targetRect = rect(624.88, 278.77)
  const stableGroupRects = new Map([
    ['source', sourceRect],
    ['target', targetRect],
  ])
  const startTabRect = rect(411, 180)

  assert.equal(resolveHorizontalGroupPreviewTarget(
    {
      centerY: 15,
      left: 472.49,
      right: 652.49,
    },
    {
      deltaX: 61.62,
      effectiveTargetGroupId: 'target',
      groups: [sourceGroup, targetGroup],
      lastExitedGroupId: 'source',
      stableGroupRects,
      startTabRect,
    },
  ), undefined)

  assert.equal(resolveHorizontalGroupPreviewTarget(
    {
      centerY: 15,
      left: 445,
      right: 626,
    },
    {
      deltaX: 34,
      effectiveTargetGroupId: 'target',
      groups: [sourceGroup, targetGroup],
      lastExitedGroupId: 'source',
      stableGroupRects,
      startTabRect,
    },
  ), 'source')
})

test('simulation: measured motion commands stay finite through repeated tab churn', () => {
  const tabEntries = entries(8)
  const transitions: TabGroup[][] = [
    [group('g', [3, 4])],
    [group('g', [2, 3, 4])],
    [group('g', [2, 3, 4, 5])],
    [group('g', [3, 4, 5])],
    [group('g', [3, 5])],
    [group('g', [3, 5, 6])],
    [group('g', [5, 6])],
    [group('g', [5, 6]), group('h', [2, 3])],
    [group('g', [6]), group('h', [2, 3, 5])],
    [group('h', [2, 3, 5, 6])],
  ]
  let cases = 0

  for (const containerWidth of [480, 640, 960]) {
    let previous = measuredSnapshot(tabEntries, transitions[0], containerWidth)
    for (const groups of transitions.slice(1)) {
      const next = measuredSnapshot(tabEntries, groups, containerWidth)
      const plan = planHorizontalMeasuredMotion(previous, next)
      const motionKeys = new Set<string>()
      for (const command of plan.commands) {
        assert.ok(!motionKeys.has(command.motionKey), `duplicate command for ${command.motionKey}`)
        motionKeys.add(command.motionKey)
        if (command.kind !== 'hold') {
          assert.ok(Number.isFinite(command.from.x), 'command from.x should be finite')
          assert.ok(Number.isFinite(command.from.y), 'command from.y should be finite')
          assert.ok(Number.isFinite(command.to.x), 'command to.x should be finite')
          assert.ok(Number.isFinite(command.to.y), 'command to.y should be finite')
        }
      }
      for (const surface of plan.groupSurfaces) {
        assert.ok(surface.anchor === 'left' || surface.anchor === 'right')
        assert.ok(Number.isFinite(surface.from.width), 'surface width should be finite')
        assert.ok(Number.isFinite(surface.from.x), 'surface x should be finite')
      }
      previous = next
      cases += 1
    }
  }

  assert.equal(cases, 27)
})

test('simulation: repeated boundary churn can add/remove a dragged tab at each group index', () => {
  const tabEntries = entries(7)
  const sourceGroups = [group('g', [3, 4, 5])]
  let previous = measuredSnapshot(tabEntries, sourceGroups, 720)
  let cases = 0

  for (let cycle = 0; cycle < 12; cycle++) {
    for (const targetGroupTabIndex of [0, 1, 2, 3]) {
      const enteredGroups = projectHorizontalTabGroupsForPreview(sourceGroups, {
        tabId: 2,
        targetGroupId: 'g',
        targetGroupTabIndex,
      })
      const entered = measuredSnapshot(tabEntries, enteredGroups, 720)
      const enterPlan = planHorizontalMeasuredMotion(previous, entered)
      assert.ok(enterPlan.groupSurfaces.some((candidate) => candidate.groupId === 'g'))
      assertGroupMembershipInvariant(enteredGroups, tabEntries.map((entry) => entry.tabId))

      const exitedGroups = projectHorizontalTabGroupsForPreview(enteredGroups, {
        tabId: 2,
        targetGroupId: null,
        targetGroupTabIndex: null,
      })
      const exited = measuredSnapshot(tabEntries, exitedGroups, 720)
      const exitPlan = planHorizontalMeasuredMotion(entered, exited)
      assert.ok(exitPlan.groupSurfaces.some((candidate) => candidate.groupId === 'g'))
      assertGroupMembershipInvariant(exitedGroups, tabEntries.map((entry) => entry.tabId))

      previous = exited
      cases += 2
    }
  }

  assert.equal(cases, 96)
})

test('simulation: dragging the last tab out keeps a compact source group until release', () => {
  const tabEntries = entries(4)
  const sourceGroup = group('g', [2])
  const sourceGroups = [sourceGroup]
  const previous = measuredSnapshot(tabEntries, sourceGroups, 720)
  const sourceEntry = tabEntries[1]
  assert.ok(sourceEntry)
  const sourceGroupPlaceholder = buildHorizontalDragSourceGroupPlaceholder({
    entries: tabEntries,
    entry: sourceEntry,
    getEntryTabIds: (candidate) => candidate.leaves.map((leaf) => leaf.tabId),
    getTabId: (candidate) => candidate.tabId,
    group: sourceGroup,
  })
  const next = measuredSnapshot(tabEntries, sourceGroups, 720, {
    pendingGroupDrop: {
      sourceGroupId: 'g',
      sourceGroupPlaceholderSide: 'after-dragged-tab',
      tabId: 2,
      targetGroupId: null,
      targetGroupTabIndex: null,
    },
    sourceGroupPlaceholder,
  })
  const previousGroup = previous.groupSurfaces.find((candidate) => candidate.groupId === 'g')
  const nextGroup = next.groupSurfaces.find((candidate) => candidate.groupId === 'g')
  assert.ok(previousGroup)
  assert.ok(nextGroup)
  assert.ok(nextGroup.rect.width > 0, 'source group should remain visible while the drag is live')
  assert.ok(nextGroup.rect.width < previousGroup.rect.width, 'source group should shrink after its last tab leaves')
  assert.ok(nextGroup.rect.left > previousGroup.rect.left, 'source group should move to the right of the left-dragged tab')
  assert.deepEqual(next.slots.find((slot) => slot.motionKey === 'group:g')?.tabIds, [])

  const plan = planHorizontalMeasuredMotion(previous, next, { reorderingTabId: 2 })
  const surface = plan.groupSurfaces.find((candidate) => candidate.groupId === 'g')
  assert.ok(surface, 'source group surface should animate the collapse')
  assert.equal(surface.anchor, 'right')
  assert.ok(surface.from.width > surface.to.width)
})

test('simulation: live tab reordering animates group surface resize while holding resizing groups', () => {
  const tabEntries = entries(3)
  const previous = measuredSnapshot(tabEntries, [group('a', [1, 2]), group('b', [3])], 720)
  const next = measuredSnapshot(tabEntries, [group('a', [1]), group('b', [2, 3])], 720)
  const plan = planHorizontalMeasuredMotion(previous, next, { reorderingTabId: 2 })
  const groupCommands = plan.commands.filter((command) => command.slotKind === 'group')

  assert.equal(plan.groupSurfaces.length, 2)
  assert.equal(groupCommands.length, 2)
  assert.ok(groupCommands.every((command) => command.kind === 'hold' && command.reason === 'layout-only'))
})

test('simulation: live group reordering animates neighboring slots while holding dragged group', () => {
  const previous = measuredSnapshot([entry(1), entry(2), entry(3)], [group('a', [1]), group('b', [2])], 720)
  const next = measuredSnapshot([entry(2), entry(1), entry(3)], [group('a', [1]), group('b', [2])], 720)
  const plan = planHorizontalMeasuredMotion(previous, next, {
    isDraggingGroupVisual: true,
    reorderingGroupId: 'a',
  })

  const draggedGroupCommands = plan.commands.filter((command) => command.motionKey === 'group:a' || command.motionKey === 'tab:1')
  const neighborGroupCommand = plan.commands.find((command) => command.motionKey === 'group:b')
  const neighborGroupTabCommand = plan.commands.find((command) => command.motionKey === 'tab:2')

  assert.ok(draggedGroupCommands.every((command) => command.kind === 'hold' && command.reason === 'dragging-group'))
  assert.equal(neighborGroupCommand?.kind, 'move')
  assert.equal(neighborGroupTabCommand?.kind, 'hold')
  assert.equal(neighborGroupTabCommand?.reason, 'layout-only')
})

test('simulation: moving past a settled group animates only the crossed standalone tab', () => {
  const previous = measuredSnapshot([entry(2), entry(1), entry(3)], [group('a', [1]), group('b', [2])], 720)
  const next = measuredSnapshot([entry(2), entry(3), entry(1)], [group('a', [1]), group('b', [2])], 720)
  const plan = planHorizontalMeasuredMotion(previous, next, {
    isDraggingGroupVisual: true,
    reorderingGroupId: 'a',
  })

  const movingCommands = plan.commands.filter((command) => command.kind === 'move')

  assert.deepEqual(movingCommands.map((command) => command.motionKey), ['tab:3'])
})

test('simulation: interrupted group surface resize restarts from current left-anchored visual rect', () => {
  const start = resolveHorizontalGroupSurfaceStartFromVisual({
    anchor: 'left',
    base: motionRect(156.52, 280.36),
    visual: motionRect(156.52, 254.65),
  })

  assert.ok(start)
  assert.equal(Math.round(start.width * 100) / 100, 254.65)
  assert.equal(start.x, 0)
})

test('simulation: interrupted group surface resize restarts from current right-anchored visual rect', () => {
  const start = resolveHorizontalGroupSurfaceStartFromVisual({
    anchor: 'right',
    base: motionRect(624.88, 278.77),
    visual: motionRect(637.72, 265.92),
  })

  assert.ok(start)
  assert.equal(Math.round(start.width * 100) / 100, 265.92)
  assert.equal(Math.round(start.x * 100) / 100, -0.01)
})
