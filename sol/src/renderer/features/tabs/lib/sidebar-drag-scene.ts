import {
  resolvePreparedSidebarDragPlacementSlot,
  type PreparedSidebarDragPlacementSlot,
  type PreparedSidebarDragPlacementSlotTable,
} from './sidebar-drag-placement.ts'
import {
  resolvePreparedSidebarDragTargetCommand,
  type PreparedSidebarDragTargetCommand,
  type PreparedSidebarDragTransaction,
  type SidebarDragTransactionProjectionTarget,
} from './sidebar-drag-transaction.ts'

export type SidebarDragScenePlacementTableKey = string

export type PreparedSidebarDragScene<TabEntry extends { slotId: string }> = {
  placementTables: Map<SidebarDragScenePlacementTableKey, PreparedSidebarDragPlacementSlotTable>
  transaction: PreparedSidebarDragTransaction<TabEntry>
}

export function sidebarDragScenePlacementGeometryKey<TabEntry extends { slotId: string }>(
  scene: PreparedSidebarDragScene<TabEntry> | null,
  geometryVersion: number,
): string {
  return scene ? 'gesture' : `geometry:${geometryVersion}`
}

export function prepareSidebarDragScene<TabEntry extends { slotId: string }>(
  transaction: PreparedSidebarDragTransaction<TabEntry>,
): PreparedSidebarDragScene<TabEntry> {
  return {
    placementTables: new Map(),
    transaction,
  }
}

export function readPreparedSidebarDragScenePlacementTable<TabEntry extends { slotId: string }>(
  scene: PreparedSidebarDragScene<TabEntry> | null,
  key: SidebarDragScenePlacementTableKey,
): PreparedSidebarDragPlacementSlotTable | null {
  return scene?.placementTables.get(key) ?? null
}

export function writePreparedSidebarDragScenePlacementTable<TabEntry extends { slotId: string }>(
  scene: PreparedSidebarDragScene<TabEntry> | null,
  key: SidebarDragScenePlacementTableKey,
  table: PreparedSidebarDragPlacementSlotTable,
): PreparedSidebarDragPlacementSlotTable {
  scene?.placementTables.set(key, table)
  return table
}

export function resolvePreparedSidebarDragScenePlacementSlot<TabEntry extends { slotId: string }>(
  scene: PreparedSidebarDragScene<TabEntry> | null,
  key: SidebarDragScenePlacementTableKey,
  pointerClientY: number,
): PreparedSidebarDragPlacementSlot | null {
  const table = readPreparedSidebarDragScenePlacementTable(scene, key)
  return table ? resolvePreparedSidebarDragPlacementSlot(table, pointerClientY) : null
}

export function resolvePreparedSidebarDragSceneTargetCommand<TabEntry extends { slotId: string }>(
  scene: PreparedSidebarDragScene<TabEntry> | null,
  target: SidebarDragTransactionProjectionTarget,
): PreparedSidebarDragTargetCommand | null {
  return scene ? resolvePreparedSidebarDragTargetCommand(scene.transaction, target) : null
}
