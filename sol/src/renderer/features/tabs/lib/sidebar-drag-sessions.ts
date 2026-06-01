import type { ScreenPoint } from '@shared/tabs/tab-tearout'

import type { SidebarTabPreviewShape } from '@renderer/features/tabs/lib/sidebar-drag-model'
import type { SidebarSourceGroupPlaceholder } from '@renderer/features/tabs/lib/sidebar-layout-model'
import type { SidebarPendingGroupDropProjection } from '@renderer/features/tabs/lib/sidebar-pending-group-drop'
import type { TabSlotEntry } from '@renderer/features/tabs/lib/sidebar-tab-slot-entries'

export type SidebarDragStage = 'lifting' | 'pressed' | 'reordering'

export type SidebarTabDragSession = {
  draggedTabIds: readonly number[]
  /**
   * Drag stage. Drives the gesture state machine — same shape as
   * `tabs-bar.tsx`'s, axes swapped:
   *  - `pressed`: pointer down, no preview yet, awaiting threshold.
   *  - `reordering`: vertical drag inside the strip's X band; panel
   *    sits at docked size, slides Y with the pointer.
   *  - `lifting`: tear-out path; pointer left the strip's X band
   *    laterally and the panel grew to a floating preview card.
   */
  dragStage: SidebarDragStage
  handoffPending: boolean
  lastAlignmentHapticKey: string | null
  lastExitedGroupDirection: 'down' | 'up' | null
  lastExitedGroupId: string | null
  lastMainAxisDirection: 'down' | 'up'
  lastPinnedGroupPendingDrop: SidebarPendingGroupDropProjection | null
  latestClientY: number
  latestScreenPoint: ScreenPoint
  normalDropOrderIndex: number | null
  normalSourceOrderIndex: number | null
  normalSnapshotDataUrl?: string
  pinnedDropIndex: number | null
  pinnedGroupDropZoneRect: {
    bottom: number
    left: number
    right: number
    top: number
  } | null
  pinnedDropSurfaceLatched: boolean
  pointerId: number
  previewBeginInFlight: boolean
  previewSessionId: string | null
  previewSnapshotShape?: SidebarTabPreviewShape
  previewSnapshotWidth?: number
  sourceGroupId: string | null
  sourceGroupPlaceholder: SidebarSourceGroupPlaceholder | null
  sourceSlotEntry: TabSlotEntry | null
  sourceOrderRestoredForPinnedPreview: boolean
  sourcePinned: boolean
  sourceTabOrderIndex: number | null
  startX: number
  startY: number
  tabId: number
  tabRect: DOMRect
  visitedPinnedDropSurface: boolean
  visualUpdateVersion: number
}

export type SidebarGroupDragSession = {
  dragStage: SidebarDragStage
  grabOffsetY: number
  groupId: string
  groupRect: DOMRect
  lastClientY: number
  lastTargetIndex: number | null
  latestScreenPoint: ScreenPoint
  pointerId: number
  previewBeginInFlight: boolean
  previewSessionId: string | null
  startX: number
  startY: number
  visualOffsetY: number
}

export function createPressedSidebarTabDragSession({
  latestScreenPoint,
  pointerId,
  sourceGroupId,
  sourceGroupPlaceholder = null,
  sourceSlotEntry = null,
  sourcePinned = false,
  sourceTabOrderIndex = null,
  startX,
  startY,
  tabId,
  tabRect,
}: {
  latestScreenPoint: ScreenPoint
  pointerId: number
  sourceGroupId: string | null
  sourceGroupPlaceholder?: SidebarSourceGroupPlaceholder | null
  sourceSlotEntry?: TabSlotEntry | null
  sourcePinned?: boolean
  sourceTabOrderIndex?: number | null
  startX: number
  startY: number
  tabId: number
  tabRect: DOMRect
}): SidebarTabDragSession {
  return {
    draggedTabIds: sourcePinned
      ? [tabId]
      : sourceSlotEntry?.leaves.map((leaf) => leaf.tabId) ?? [tabId],
    dragStage: 'pressed',
    handoffPending: false,
    lastAlignmentHapticKey: null,
    lastExitedGroupDirection: null,
    lastExitedGroupId: null,
    lastMainAxisDirection: 'down',
    lastPinnedGroupPendingDrop: null,
    latestClientY: startY,
    latestScreenPoint,
    normalDropOrderIndex: null,
    normalSourceOrderIndex: null,
    pinnedDropIndex: null,
    pinnedGroupDropZoneRect: null,
    pinnedDropSurfaceLatched: false,
    pointerId,
    previewBeginInFlight: false,
    previewSessionId: null,
    sourceGroupId,
    sourceGroupPlaceholder,
    sourceSlotEntry,
    sourceOrderRestoredForPinnedPreview: false,
    sourcePinned,
    sourceTabOrderIndex,
    startX,
    startY,
    tabId,
    tabRect,
    visitedPinnedDropSurface: false,
    visualUpdateVersion: 0,
  }
}

export function createPressedSidebarGroupDragSession({
  grabOffsetY,
  groupId,
  groupRect,
  latestScreenPoint,
  pointerId,
  startX,
  startY,
}: {
  grabOffsetY: number
  groupId: string
  groupRect: DOMRect
  latestScreenPoint: ScreenPoint
  pointerId: number
  startX: number
  startY: number
}): SidebarGroupDragSession {
  return {
    dragStage: 'pressed',
    grabOffsetY,
    groupId,
    groupRect,
    lastClientY: startY,
    lastTargetIndex: null,
    latestScreenPoint,
    pointerId,
    previewBeginInFlight: false,
    previewSessionId: null,
    startX,
    startY,
    visualOffsetY: 0,
  }
}
