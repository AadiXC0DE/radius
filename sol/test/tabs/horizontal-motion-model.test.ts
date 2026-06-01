import assert from 'node:assert/strict'
import test from 'node:test'

import { buildHorizontalLayoutSnapshot } from '../../src/renderer/features/tabs/lib/horizontal-layout-model.ts'
import {
  planHorizontalDragGhostFrame,
  planHorizontalGroupSurfaceMotion,
  planHorizontalGhostMotion,
  planHorizontalMeasuredMotion,
  planHorizontalMotion,
  type HorizontalMeasuredMotionSnapshot,
  type HorizontalMotionCommand,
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

function group(id: string, tabIds: number[]): TabGroup {
  return {
    collapsed: false,
    createdAt: 1,
    id,
    name: id,
    tabIds,
  }
}

function layout(entries: Entry[], groups: TabGroup[] = []) {
  return buildHorizontalLayoutSnapshot({
    entries,
    getTabId: (candidate) => candidate.tabId,
    groups,
  })
}

function command(commands: readonly HorizontalMotionCommand[], slotKey: string): HorizontalMotionCommand {
  const found = commands.find((candidate) => candidate.slotKey === slotKey)
  assert.ok(found, `expected command for ${slotKey}`)
  return found
}

function rect(left: number, width: number, top = 0, height = 30): HorizontalMotionRect {
  return { height, left, top, width }
}

function measuredGroupSnapshot(groupId: string, groupRect: HorizontalMotionRect): HorizontalMeasuredMotionSnapshot {
  return {
    groupSurfaces: [
      {
        groupId,
        rect: groupRect,
        surfaceKey: `group:${groupId}`,
      },
    ],
    slots: [
      {
        groupId,
        motionKey: `group:${groupId}`,
        rect: groupRect,
        renderKey: `group:${groupId}`,
        slotKey: `group:${groupId}`,
        slotKind: 'group',
        tabIds: [1, 2],
      },
    ],
  }
}

test('horizontal motion moves stable tab identities by x delta', () => {
  const previous = layout([entry(1), entry(2), entry(3)])
  const next = layout([entry(2), entry(1), entry(3)])
  const plan = planHorizontalMotion(previous, next, { reorderingTabId: 1 })

  assert.deepEqual(command(plan.commands, 'tab:2'), {
    durationMs: 200,
    easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
    from: { x: 184, y: 0 },
    fromRenderKey: 'tab:2',
    fromSlotKind: 'tab',
    kind: 'move',
    motionKey: 'tab:2',
    renderKey: 'tab:2',
    slotKey: 'tab:2',
    slotKind: 'tab',
    to: { x: 0, y: 0 },
    toSlotKind: 'tab',
  })
  assert.equal(command(plan.commands, 'tab:1').kind, 'hold')
})

test('horizontal motion keeps group identity while grouped tabs change', () => {
  const previous = layout([entry(1), entry(2), entry(3)], [group('g', [2, 3])])
  const next = layout([entry(2), entry(1), entry(3)], [group('g', [1, 2, 3])])
  const plan = planHorizontalMotion(previous, next, { reorderingTabId: 1 })

  assert.equal(command(plan.commands, 'group:g').kind, 'move')
  assert.equal(command(plan.commands, 'group:g').motionKey, 'group:g')
})

test('horizontal motion declares phantom slots as layout-only holds', () => {
  const next = buildHorizontalLayoutSnapshot({
    entries: [entry(1), entry(2)],
    getTabId: (candidate) => candidate.tabId,
    groups: [],
    hoverInsertionState: { insertionIndex: 1, slotSizePx: 88 },
  })
  const plan = planHorizontalMotion(null, next)

  assert.deepEqual(command(plan.commands, 'phantom'), {
    fromSlotKind: undefined,
    kind: 'hold',
    motionKey: 'phantom',
    renderKey: 'phantom',
    reason: 'layout-only',
    slotKey: 'phantom',
    slotKind: 'phantom',
    toSlotKind: 'phantom',
  })
})

test('horizontal ghost motion reports shape changes and live rects', () => {
  assert.deepEqual(
    planHorizontalGhostMotion({
      current: { height: 30, left: 50, shape: 'group', top: 0, width: 320 },
      previous: { height: 30, left: 10, shape: 'tab', top: 0, width: 180 },
    }),
    {
      durationMs: 200,
      easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
      from: { height: 30, left: 10, top: 0, width: 180 },
      kind: 'ghost',
      shapeChanged: true,
      to: { height: 30, left: 50, top: 0, width: 320 },
    },
  )
})

test('horizontal group surface resize anchors to the stable left edge', () => {
  assert.deepEqual(
    planHorizontalGroupSurfaceMotion({
      current: {
        groupId: 'g',
        rect: rect(100, 220),
        surfaceKey: 'group:g',
      },
      previous: {
        groupId: 'g',
        rect: rect(100, 300),
        surfaceKey: 'group:g',
      },
    }),
    {
      anchor: 'left',
      durationMs: 200,
      easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
      from: { scaleX: 300 / 220, x: 0 },
      groupId: 'g',
      kind: 'group-surface-resize',
      surfaceKey: 'group:g',
      to: { scaleX: 1, x: 0 },
    },
  )
})

test('horizontal group surface resize anchors to the stable right edge', () => {
  assert.deepEqual(
    planHorizontalGroupSurfaceMotion({
      current: {
        groupId: 'g',
        rect: rect(180, 220),
        surfaceKey: 'group:g',
      },
      previous: {
        groupId: 'g',
        rect: rect(100, 300),
        surfaceKey: 'group:g',
      },
    }),
    {
      anchor: 'right',
      durationMs: 200,
      easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
      from: { scaleX: 300 / 220, x: 0 },
      groupId: 'g',
      kind: 'group-surface-resize',
      surfaceKey: 'group:g',
      to: { scaleX: 1, x: 0 },
    },
  )
})

test('horizontal measured motion holds resizing group shell and animates surface', () => {
  const previous = measuredGroupSnapshot('g', rect(100, 300))
  const next = measuredGroupSnapshot('g', rect(180, 220))
  const plan = planHorizontalMeasuredMotion(previous, next)

  assert.equal(command(plan.commands, 'group:g').kind, 'hold')
  assert.equal(plan.groupSurfaces.length, 1)
  assert.equal(plan.groupSurfaces[0].anchor, 'right')
})

test('horizontal drag ghost frame resizes to the live placeholder slot', () => {
  assert.deepEqual(
    planHorizontalDragGhostFrame({
      grabRatio: 0.5,
      pointerClientX: 360,
      stripLeft: 100,
      stripTop: 20,
      targetSlotRect: { height: 30, left: 240, top: 24, width: 106 },
    }),
    {
      height: 30,
      left: 207,
      top: 4,
      width: 106,
    },
  )
})
