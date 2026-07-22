import {
  resolvePreparedSidebarDragPlacementSlot,
  type PreparedSidebarDragPlacementSlot,
  type PreparedSidebarDragPlacementSlotTable,
} from './sidebar-drag-placement.ts'
import type { PreparedSidebarDragGeometry } from './sidebar-layout-model.ts'
import {
  resolvePreparedSidebarDragTargetCommand,
  type PreparedSidebarDragTargetCommand,
  type PreparedSidebarDragTransaction,
  type SidebarDragTransactionProjectionTarget,
} from './sidebar-drag-transaction.ts'

export type SidebarDragScenePlacementTableKey = string
export type SidebarDragScenePlacementScope = 'normal' | 'pinned-group'

export type PreparedSidebarDragScene<TabEntry extends { slotId: string }> = {
  placementGeometry: PreparedSidebarDragGeometry<TabEntry>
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
  placementGeometry: PreparedSidebarDragGeometry<TabEntry>,
): PreparedSidebarDragScene<TabEntry> {
  return {
    placementGeometry,
    placementTables: new Map(),
    transaction,
  }
}

export function readPreparedSidebarDragScenePlacementGeometry<TabEntry extends { slotId: string }>(
  scene: PreparedSidebarDragScene<TabEntry> | null,
  liveGeometry: PreparedSidebarDragGeometry<TabEntry>,
): PreparedSidebarDragGeometry<TabEntry> {
  return scene?.placementGeometry ?? liveGeometry
}

function readNormalPlacementAnchorY<TabEntry extends { slotId: string }>(
  geometry: PreparedSidebarDragGeometry<TabEntry>,
): number | null {
  return geometry.listRect?.top ?? geometry.normalSlots[0]?.rect.top ?? null
}

function readPinnedGroupPlacementAnchorY<TabEntry extends { slotId: string }>(
  capturedGeometry: PreparedSidebarDragGeometry<TabEntry>,
  liveGeometry: PreparedSidebarDragGeometry<TabEntry>,
): { captured: number; live: number } | null {
  const capturedSlot = capturedGeometry.pinnedGroupSlots[0]
  if (!capturedSlot) return null
  const liveSlot = liveGeometry.pinnedGroupSlots.find((slot) => slot.key === capturedSlot.key)
  if (!liveSlot) return null
  return {
    captured: capturedSlot.rect.top,
    live: liveSlot.rect.top,
  }
}

export function readPreparedSidebarDragScenePlacementOffsetY<TabEntry extends { slotId: string }>(
  scene: PreparedSidebarDragScene<TabEntry> | null,
  liveGeometry: PreparedSidebarDragGeometry<TabEntry>,
  scope: SidebarDragScenePlacementScope,
): number {
  if (!scene) return 0
  if (scope === 'pinned-group') {
    const pinnedAnchor = readPinnedGroupPlacementAnchorY(scene.placementGeometry, liveGeometry)
    if (pinnedAnchor) return pinnedAnchor.live - pinnedAnchor.captured
  }
  const capturedAnchor = readNormalPlacementAnchorY(scene.placementGeometry)
  const liveAnchor = readNormalPlacementAnchorY(liveGeometry)
  return capturedAnchor === null || liveAnchor === null ? 0 : liveAnchor - capturedAnchor
}

export function resolvePreparedSidebarDragScenePlacementClientY<TabEntry extends { slotId: string }>(
  scene: PreparedSidebarDragScene<TabEntry> | null,
  liveGeometry: PreparedSidebarDragGeometry<TabEntry>,
  scope: SidebarDragScenePlacementScope,
  clientY: number,
): number {
  return clientY - readPreparedSidebarDragScenePlacementOffsetY(scene, liveGeometry, scope)
}

export function rebasePreparedSidebarDragScenePlacementClientY<TabEntry extends { slotId: string }>(
  scene: PreparedSidebarDragScene<TabEntry> | null,
  liveGeometry: PreparedSidebarDragGeometry<TabEntry>,
  scope: SidebarDragScenePlacementScope,
  capturedClientY: number,
): number {
  return capturedClientY + readPreparedSidebarDragScenePlacementOffsetY(scene, liveGeometry, scope)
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
