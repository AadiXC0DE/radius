import type { ScreenPoint } from '@shared/tabs/tab-tearout'

import type { SidebarTabPreviewShape } from '@renderer/features/tabs/lib/sidebar-drag-model'
import type { SidebarDragProjection } from '@renderer/features/tabs/lib/sidebar-drag-projection'
import type { PreparedSidebarDragRuntime } from '@renderer/features/tabs/lib/sidebar-drag-runtime'
import type {
  SidebarOrderItemKind,
  SidebarOrderItemReverseReleaseMode,
  SidebarSourceGroupPlaceholder,
} from '@renderer/features/tabs/lib/sidebar-layout-model'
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
  dragProjection: SidebarDragProjection | null
  handoffPending: boolean
  lastAlignmentHapticKey: string | null
  lastExitedGroupDirection: 'down' | 'up' | null
  lastExitedGroupId: string | null
  lastMainAxisDirection: 'down' | 'up'
  lastPinnedGroupPendingDrop: SidebarPendingGroupDropProjection | null
  latestClientY: number
  latestScreenPoint: ScreenPoint
  normalDropAcceptedClientY: number | null
  normalDropAcceptedTargetResolveDirection: 'down' | 'up' | null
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
  preparedDragRuntime: PreparedSidebarDragRuntime | null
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
  draggedOrderItemKind: SidebarOrderItemKind
  draggedOrderSize: number
  draggedReverseReleaseMode: SidebarOrderItemReverseReleaseMode
  draggedTabIds: readonly number[]
  grabOffsetY: number
  groupId: string
  groupRect: DOMRect
  lastClientY: number
  lastNormalTargetIndex: number | null
  lastPinnedCrossingLogKey: string | null
  lastPinnedGroupTargetIndex: number | null
  normalAcceptedTargetClientY: number | null
  normalAcceptedTargetIndex: number | null
  normalAcceptedTargetResolveDirection: 'down' | 'up' | null
  normalBlockMaxTargetOrderIndex: number | null
  normalGroupPreviewActive: boolean
  placementProjection: SidebarGroupPlacementProjection | null
  pinnedGroupPreviewActive: boolean
  lastTargetIndex: number | null
  latestScreenPoint: ScreenPoint
  pointerId: number
  previewBeginInFlight: boolean
  previewSessionId: string | null
  sourceOrderIndex: number | null
  startX: number
  startY: number
  visualOffsetY: number
}

export type SidebarGroupPlacementProjection =
  | { section: 'normal'; targetOrderIndex: number | null }
  | { section: 'pinned'; targetGroupIndex: number | null }

export type SidebarTabDragGroupReentryMemory = Pick<
  SidebarTabDragSession,
  'lastAlignmentHapticKey' | 'lastExitedGroupDirection' | 'lastExitedGroupId'
>

export type SidebarTabDragPinnedPreviewState = Pick<
  SidebarTabDragSession,
  'normalDropAcceptedClientY' | 'normalDropAcceptedTargetResolveDirection' | 'normalDropOrderIndex' | 'pinnedDropIndex' | 'sourceOrderRestoredForPinnedPreview'
>

export function resetSidebarTabDragGroupReentryMemory(
  session: SidebarTabDragGroupReentryMemory,
  dragBoundaryLineCache?: { clear: () => void },
) {
  session.lastExitedGroupDirection = null
  session.lastExitedGroupId = null
  session.lastAlignmentHapticKey = null
  dragBoundaryLineCache?.clear()
}

export function resetSidebarTabDragPinnedPreviewState(
  session: SidebarTabDragPinnedPreviewState,
) {
  if (session.sourceOrderRestoredForPinnedPreview) {
    session.normalDropAcceptedClientY = null
    session.normalDropAcceptedTargetResolveDirection = null
    session.normalDropOrderIndex = null
  }
  session.pinnedDropIndex = null
  session.sourceOrderRestoredForPinnedPreview = false
}

export function createPressedSidebarTabDragSession({
  draggedTabIds,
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
  draggedTabIds?: readonly number[]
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
  const sourceDraggedTabIds = draggedTabIds ??
    (sourcePinned
      ? [tabId]
      : sourceSlotEntry?.leaves.map((leaf) => leaf.tabId) ?? [tabId])
  return {
    draggedTabIds: sourceDraggedTabIds,
    dragStage: 'pressed',
    dragProjection: null,
    handoffPending: false,
    lastAlignmentHapticKey: null,
    lastExitedGroupDirection: null,
    lastExitedGroupId: null,
    lastMainAxisDirection: 'down',
    lastPinnedGroupPendingDrop: null,
    latestClientY: startY,
    latestScreenPoint,
    normalDropAcceptedClientY: null,
    normalDropAcceptedTargetResolveDirection: null,
    normalDropOrderIndex: null,
    normalSourceOrderIndex: null,
    pinnedDropIndex: null,
    pinnedGroupDropZoneRect: null,
    pinnedDropSurfaceLatched: false,
    preparedDragRuntime: null,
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
  draggedOrderItemKind,
  draggedOrderSize,
  draggedReverseReleaseMode,
  draggedTabIds,
  grabOffsetY,
  groupId,
  groupRect,
  latestScreenPoint,
  normalBlockMaxTargetOrderIndex = null,
  pointerId,
  startX,
  startY,
  sourceOrderIndex = null,
}: {
  draggedOrderItemKind: SidebarOrderItemKind
  draggedOrderSize: number
  draggedReverseReleaseMode: SidebarOrderItemReverseReleaseMode
  draggedTabIds: readonly number[]
  grabOffsetY: number
  groupId: string
  groupRect: DOMRect
  latestScreenPoint: ScreenPoint
  normalBlockMaxTargetOrderIndex?: number | null
  pointerId: number
  startX: number
  startY: number
  sourceOrderIndex?: number | null
}): SidebarGroupDragSession {
  return {
    dragStage: 'pressed',
    draggedOrderItemKind,
    draggedOrderSize,
    draggedReverseReleaseMode,
    draggedTabIds,
    grabOffsetY,
    groupId,
    groupRect,
    lastClientY: startY,
    lastNormalTargetIndex: null,
    lastPinnedCrossingLogKey: null,
    lastPinnedGroupTargetIndex: null,
    normalAcceptedTargetClientY: null,
    normalAcceptedTargetIndex: null,
    normalAcceptedTargetResolveDirection: null,
    normalBlockMaxTargetOrderIndex,
    normalGroupPreviewActive: false,
    placementProjection: null,
    pinnedGroupPreviewActive: false,
    lastTargetIndex: null,
    latestScreenPoint,
    pointerId,
    previewBeginInFlight: false,
    previewSessionId: null,
    sourceOrderIndex,
    startX,
    startY,
    visualOffsetY: 0,
  }
}
