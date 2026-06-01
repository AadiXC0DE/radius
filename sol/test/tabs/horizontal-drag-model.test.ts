import assert from 'node:assert/strict'
import test from 'node:test'

import {
  projectHorizontalDraggedRect,
  resolvePreparedHorizontalReorderTargetIndex,
  resolveHorizontalGroupPreviewTabIndex,
  resolveHorizontalGroupPreviewTarget,
  resolveHorizontalReorderTargetIndex,
  type HorizontalRect,
} from '../../src/renderer/features/tabs/lib/horizontal-drag-model.ts'
import {
  buildPreparedHorizontalTabStripGeometry,
} from '../../src/renderer/features/tabs/lib/horizontal-layout-model.ts'
import type { TabGroup } from '../../src/renderer/features/tabs/groups/tab-groups.ts'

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

function group(id: string, tabIds: number[]): TabGroup {
  return {
    collapsed: false,
    createdAt: 1,
    id,
    name: id,
    tabIds,
  }
}

test('horizontal reorder uses live slot midpoints and dragged right edge', () => {
  const target = resolveHorizontalReorderTargetIndex({
    direction: 'right',
    draggedBounds: { left: 10, right: 260 },
    draggedTabIds: [1],
    slots: [
      { left: 0, tabIds: [1], width: 100 },
      { left: 104, tabIds: [2], width: 150 },
      { left: 258, tabIds: [3], width: 90 },
    ],
    startIndex: 0,
  })

  assert.equal(target, 1)
})

test('horizontal reorder counts grouped slots by visible tab ids', () => {
  const target = resolveHorizontalReorderTargetIndex({
    direction: 'right',
    draggedBounds: { left: 0, right: 500 },
    draggedTabIds: [1, 2],
    slots: [
      { left: 0, tabIds: [1, 2], width: 220 },
      { left: 224, tabIds: [3, 4, 5], width: 320 },
      { left: 548, tabIds: [6], width: 120 },
    ],
    startIndex: 0,
  })

  assert.equal(target, 3)
})

test('prepared horizontal reorder resolves target from cached geometry only', () => {
  const geometry = buildPreparedHorizontalTabStripGeometry({
    slots: [
      { key: 'tab:1', kind: 'tab', left: 0, tabIds: [1], width: 96 },
      { groupId: 'g', key: 'group:g', kind: 'group', left: 100, tabIds: [2, 3], width: 210 },
      { key: 'tab:4', kind: 'tab', left: 314, tabIds: [4], width: 96 },
    ],
  })

  const target = resolvePreparedHorizontalReorderTargetIndex({
    direction: 'right',
    draggedBounds: { left: 0, right: 380 },
    draggedTabIds: [1],
    geometry,
  })

  assert.equal(target, 3)
})

test('prepared horizontal reorder ignores the dragged tab slot when moving left', () => {
  const geometry = buildPreparedHorizontalTabStripGeometry({
    slots: [
      { key: 'tab:1', kind: 'tab', left: 0, tabIds: [1], width: 96 },
      { key: 'tab:2', kind: 'tab', left: 100, tabIds: [2], width: 96 },
      { key: 'tab:3', kind: 'tab', left: 200, tabIds: [3], width: 96 },
    ],
  })

  const target = resolvePreparedHorizontalReorderTargetIndex({
    direction: 'left',
    draggedBounds: { left: 40, right: 136 },
    draggedTabIds: [3],
    geometry,
  })

  assert.equal(target, 0)
})

test('group preview enters a neighboring group after edge penetration', () => {
  const groups = [group('g', [2, 3])]
  const stableGroupRects = new Map([['g', rect(200, 220)]])
  const projected = projectHorizontalDraggedRect(rect(0, 100), 270, 0)

  const target = resolveHorizontalGroupPreviewTarget(projected, {
    deltaX: 270,
    effectiveTargetGroupId: null,
    groups,
    lastExitedGroupId: null,
    stableGroupRects,
    startTabRect: rect(0, 100),
  })

  assert.equal(target, 'g')
})

test('group preview entering from the left reserves the first group tab slot', () => {
  const groupRect = rect(200, 220)
  const targetIndex = resolveHorizontalGroupPreviewTabIndex({
    draggedTabId: 1,
    group: group('g', [2, 3]),
    groupRect,
    startTabRect: rect(0, 100),
    targetGroupId: 'g',
  })

  assert.equal(targetIndex, 0)
})

test('group preview from outside can reorder between tabs inside the group', () => {
  const groupRect = rect(200, 320)
  const targetIndex = resolveHorizontalGroupPreviewTabIndex({
    direction: 'right',
    draggedBounds: { left: 250, right: 390 },
    draggedTabId: 1,
    group: group('g', [2, 3, 4]),
    groupRect,
    groupTabSlots: [
      { left: 220, tabId: 2, width: 100 },
      { left: 324, tabId: 3, width: 100 },
      { left: 428, tabId: 4, width: 100 },
    ],
    startTabRect: rect(0, 100),
    targetGroupId: 'g',
  })

  assert.equal(targetIndex, 2)
})

test('group preview from outside can move back toward the start of the group', () => {
  const groupRect = rect(200, 320)
  const targetIndex = resolveHorizontalGroupPreviewTabIndex({
    direction: 'left',
    draggedBounds: { left: 300, right: 406 },
    draggedTabId: 1,
    group: group('g', [2, 3, 4]),
    groupRect,
    groupTabSlots: [
      { left: 220, tabId: 2, width: 100 },
      { left: 324, tabId: 3, width: 100 },
      { left: 428, tabId: 4, width: 100 },
    ],
    startTabRect: rect(0, 100),
    targetGroupId: 'g',
  })

  assert.equal(targetIndex, 1)
})

test('group preview entering from the right reserves a trailing group tab slot', () => {
  const groupRect = rect(200, 220)
  const targetIndex = resolveHorizontalGroupPreviewTabIndex({
    draggedTabId: 4,
    group: group('g', [2, 3]),
    groupRect,
    startTabRect: rect(460, 100),
    targetGroupId: 'g',
  })

  assert.equal(targetIndex, 2)
})

test('group preview exits the current group after crossing the buffered edge', () => {
  const groups = [group('g', [1, 2])]
  const stableGroupRects = new Map([['g', rect(100, 200)]])
  const projected = projectHorizontalDraggedRect(rect(140, 80), 190, 0)

  const target = resolveHorizontalGroupPreviewTarget(projected, {
    deltaX: 190,
    effectiveTargetGroupId: 'g',
    groups,
    lastExitedGroupId: null,
    stableGroupRects,
    startTabRect: rect(140, 80),
  })

  assert.equal(target, null)
})

test('group preview exits left when live drag direction reverses after entering from the left', () => {
  const groups = [group('g', [1, 2])]
  const stableGroupRects = new Map([['g', rect(200, 220)]])
  const projected = {
    centerY: 15,
    left: 188,
    right: 320,
  }

  const target = resolveHorizontalGroupPreviewTarget(projected, {
    deltaX: -1,
    effectiveTargetGroupId: 'g',
    groups,
    lastExitedGroupId: null,
    stableGroupRects,
    startTabRect: rect(0, 100),
  })

  assert.equal(target, null)
})

test('group preview uses the shifted group rect after a pinned tab becomes a normal preview', () => {
  const groups = [group('g', [3])]
  const shiftedGroupRects = new Map([['g', rect(320, 180)]])
  const projected = {
    centerY: 15,
    left: 120,
    right: 248,
  }

  const target = resolveHorizontalGroupPreviewTarget(projected, {
    deltaX: 1,
    effectiveTargetGroupId: null,
    groups,
    lastExitedGroupId: null,
    stableGroupRects: shiftedGroupRects,
    startTabRect: rect(0, 30),
  })

  assert.equal(target, undefined)
})

test('group preview ignores stale re-entry until the dragged edge returns inside the group', () => {
  const groups = [group('g', [2, 3])]
  const stableGroupRects = new Map([['g', rect(100, 200)]])
  const projected = projectHorizontalDraggedRect(rect(120, 80), 210, 0)

  const target = resolveHorizontalGroupPreviewTarget(projected, {
    deltaX: 210,
    effectiveTargetGroupId: null,
    groups,
    lastExitedGroupId: 'g',
    stableGroupRects,
    startTabRect: rect(120, 80),
  })

  assert.equal(target, undefined)
})
