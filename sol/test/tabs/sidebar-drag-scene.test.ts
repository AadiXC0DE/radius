import assert from 'node:assert/strict'
import test from 'node:test'

import {
  prepareSidebarDragScene,
  rebasePreparedSidebarDragScenePlacementClientY,
  readPreparedSidebarDragScenePlacementGeometry,
  readPreparedSidebarDragScenePlacementOffsetY,
  readPreparedSidebarDragScenePlacementTable,
  resolvePreparedSidebarDragScenePlacementClientY,
  resolvePreparedSidebarDragScenePlacementSlot,
  resolvePreparedSidebarDragSceneTargetCommand,
  sidebarDragScenePlacementGeometryKey,
  writePreparedSidebarDragScenePlacementTable,
} from '../../src/renderer/features/tabs/lib/sidebar-drag-scene.ts'
import { buildPreparedSidebarDragGeometry } from '../../src/renderer/features/tabs/lib/sidebar-layout-model.ts'
import {
  prepareSidebarDragTransaction,
  sidebarDragTransactionTargetSignature,
  type PreparedSidebarDragTargetCommand,
} from '../../src/renderer/features/tabs/lib/sidebar-drag-transaction.ts'
import type {
  PreparedSidebarDragPlacementSlot,
  PreparedSidebarDragPlacementSlotTable,
} from '../../src/renderer/features/tabs/lib/sidebar-drag-placement.ts'
import type { SidebarPendingGroupDropProjection } from '../../src/renderer/features/tabs/lib/sidebar-pending-group-drop.ts'

type Entry = {
  slotId: string
  tabId: number
}

function emptyTransaction() {
  return prepareSidebarDragTransaction<Entry>({
    activeDrag: { draggedTabIds: [1] },
    baseLayout: { rows: [], totalHeight: 0 },
    dragSourceGroupPlaceholder: null,
    entries: [],
    getEntryTabIds: (entry) => [entry.tabId],
    getTabId: (entry) => entry.tabId,
    hoverInsertionState: null,
    normalGroups: [],
    pinningPreviewTabId: null,
    pinningPreviewTabIsGrouped: false,
    shouldUsePinnedPreviewPlaceholder: false,
    sourceGroupBelongsToNormalLayout: false,
    tabGroups: [],
  })
}

function emptyGeometry() {
  return buildPreparedSidebarDragGeometry<Entry>({ normalSlots: [] })
}

function rect(top: number, height = 32) {
  return {
    bottom: top + height,
    height,
    left: 0,
    right: 260,
    top,
    width: 260,
    x: 0,
    y: top,
  }
}

function tabSlot(slotId: string, top: number) {
  const entry = { slotId, tabId: Number(slotId.replace(/\D/g, '')) || 1 }
  return {
    entry,
    key: `tab-slot:${slotId}`,
    kind: 'ungrouped-tab-slot' as const,
    rect: rect(top),
    tabId: entry.tabId,
    tabIds: [entry.tabId],
  }
}

test('prepared sidebar drag scene owns placement target tables', () => {
  const scene = prepareSidebarDragScene(emptyTransaction(), emptyGeometry())
  const slot: PreparedSidebarDragPlacementSlot = {
    band: 'outside',
    dropTarget: { orderIndex: 2, targetGroup: null },
    fromY: 10,
    key: 'normal:2',
    placement: { kind: 'normal', orderIndex: 2 },
    region: { kind: 'outside' },
    sampleY: 20,
    toY: 30,
  }
  const table: PreparedSidebarDragPlacementSlotTable = {
    draggedTabIds: [1],
    slots: [slot],
  }

  writePreparedSidebarDragScenePlacementTable(scene, 'normal|drag-1', table)

  assert.equal(readPreparedSidebarDragScenePlacementTable(scene, 'normal|drag-1'), table)
  assert.equal(resolvePreparedSidebarDragScenePlacementSlot(scene, 'normal|drag-1', 24), slot)
  assert.equal(resolvePreparedSidebarDragScenePlacementSlot(scene, 'normal|missing', 24), null)
})

test('prepared sidebar drag scene keeps placement geometry stable across preview reflows', () => {
  const gestureGeometry = emptyGeometry()
  const previewReflowGeometry = emptyGeometry()
  const scene = prepareSidebarDragScene(emptyTransaction(), gestureGeometry)

  assert.equal(sidebarDragScenePlacementGeometryKey(scene, 4), 'gesture')
  assert.equal(sidebarDragScenePlacementGeometryKey(scene, 5), 'gesture')
  assert.equal(sidebarDragScenePlacementGeometryKey(null, 4), 'geometry:4')
  assert.equal(sidebarDragScenePlacementGeometryKey(null, 5), 'geometry:5')
  assert.equal(
    readPreparedSidebarDragScenePlacementGeometry(scene, previewReflowGeometry),
    gestureGeometry,
  )
  assert.equal(
    readPreparedSidebarDragScenePlacementGeometry(null, previewReflowGeometry),
    previewReflowGeometry,
  )
})

test('prepared sidebar drag scene rebases stable normal placement geometry to the live list origin', () => {
  const gestureGeometry = buildPreparedSidebarDragGeometry<Entry>({
    listRect: rect(100, 300),
    normalSlots: [tabSlot('1', 120)],
  })
  const previewReflowGeometry = buildPreparedSidebarDragGeometry<Entry>({
    listRect: rect(60, 300),
    normalSlots: [tabSlot('1', 240)],
  })
  const scene = prepareSidebarDragScene(emptyTransaction(), gestureGeometry)

  assert.equal(readPreparedSidebarDragScenePlacementOffsetY(scene, previewReflowGeometry, 'normal'), -40)
  assert.equal(resolvePreparedSidebarDragScenePlacementClientY(scene, previewReflowGeometry, 'normal', 80), 120)
  assert.equal(rebasePreparedSidebarDragScenePlacementClientY(scene, previewReflowGeometry, 'normal', 150), 110)
  assert.equal(readPreparedSidebarDragScenePlacementGeometry(scene, previewReflowGeometry), gestureGeometry)
})

test('pinned placement rebases from the matching pinned slot instead of normal-list reflow', () => {
  const gestureGeometry = buildPreparedSidebarDragGeometry<Entry>({
    listRect: rect(200, 300),
    normalSlots: [tabSlot('1', 220)],
    pinnedGroupSlots: [tabSlot('2', 40)],
  })
  const previewReflowGeometry = buildPreparedSidebarDragGeometry<Entry>({
    listRect: rect(260, 300),
    normalSlots: [tabSlot('1', 280)],
    pinnedGroupSlots: [tabSlot('2', 55)],
  })
  const scene = prepareSidebarDragScene(emptyTransaction(), gestureGeometry)

  assert.equal(readPreparedSidebarDragScenePlacementOffsetY(scene, previewReflowGeometry, 'normal'), 60)
  assert.equal(readPreparedSidebarDragScenePlacementOffsetY(scene, previewReflowGeometry, 'pinned-group'), 15)
  assert.equal(resolvePreparedSidebarDragScenePlacementClientY(scene, previewReflowGeometry, 'pinned-group', 75), 60)
})

test('prepared sidebar drag scene owns transform command lookup', () => {
  const pendingGroupDrop: SidebarPendingGroupDropProjection = {
    previewState: {
      direction: 'down',
      kind: 'outside',
      sourceGroupId: null,
      targetGroupId: null,
      targetGroupTabIndex: null,
      targetOrderIndex: 1,
    },
    sourceGroupId: null,
    tabId: 1,
    tabIds: [1],
    targetGroupId: null,
    targetGroupTabIndex: null,
    targetOrderIndex: 1,
  }
  const target = {
    kind: 'pending-drop' as const,
    pendingGroupDrop,
  }
  const signature = sidebarDragTransactionTargetSignature(target)
  const command: PreparedSidebarDragTargetCommand = {
    runtimeCommand: {
      groupBackgroundHeights: new Map(),
      targetLayout: null,
      transforms: new Map([['tab:2', 'translate3d(0, 34px, 0)']]),
    },
    signature,
  }
  const transaction = emptyTransaction()
  transaction.targetTable = {
    commands: new Map([[signature, command]]),
  }
  const scene = prepareSidebarDragScene(transaction, emptyGeometry())

  assert.equal(resolvePreparedSidebarDragSceneTargetCommand(scene, target), command)
})
