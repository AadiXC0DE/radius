import assert from 'node:assert/strict'
import test from 'node:test'

import {
  prepareSidebarDragScene,
  readPreparedSidebarDragScenePlacementTable,
  resolvePreparedSidebarDragScenePlacementSlot,
  resolvePreparedSidebarDragSceneTargetCommand,
  sidebarDragScenePlacementGeometryKey,
  writePreparedSidebarDragScenePlacementTable,
} from '../../src/renderer/features/tabs/lib/sidebar-drag-scene.ts'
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

test('prepared sidebar drag scene owns placement target tables', () => {
  const scene = prepareSidebarDragScene(emptyTransaction())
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
  const scene = prepareSidebarDragScene(emptyTransaction())

  assert.equal(sidebarDragScenePlacementGeometryKey(scene, 4), 'gesture')
  assert.equal(sidebarDragScenePlacementGeometryKey(scene, 5), 'gesture')
  assert.equal(sidebarDragScenePlacementGeometryKey(null, 4), 'geometry:4')
  assert.equal(sidebarDragScenePlacementGeometryKey(null, 5), 'geometry:5')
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
  const scene = prepareSidebarDragScene(transaction)

  assert.equal(resolvePreparedSidebarDragSceneTargetCommand(scene, target), command)
})
