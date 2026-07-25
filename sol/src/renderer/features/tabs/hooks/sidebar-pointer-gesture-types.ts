import type {
  Dispatch,
  RefObject,
  SetStateAction,
} from 'react'

import type { SidebarRendererDragGhost } from '@renderer/features/tabs/components/tabs-sidebar-drag-ghost'
import type { BrowserTab } from '@renderer/features/tabs/hooks/use-contentview-runtime'
import type {
  SidebarDropTarget,
  SidebarTabPreviewShape,
} from '@renderer/features/tabs/lib/sidebar-drag-model'
import type {
  SidebarGroupDragSession,
  SidebarTabDragSession,
} from '@renderer/features/tabs/lib/sidebar-drag-sessions'
import type { SidebarDragProjection } from '@renderer/features/tabs/lib/sidebar-drag-projection'
import type { PreparedSidebarDragPlacementSlot } from '@renderer/features/tabs/lib/sidebar-drag-placement'
import type {
  SidebarBlockReorderPreviewState,
  SidebarOrderItem,
  SidebarSourceGroupPlaceholder,
} from '@renderer/features/tabs/lib/sidebar-layout-model'
import type { SidebarPendingGroupDropProjection } from '@renderer/features/tabs/lib/sidebar-pending-group-drop'
import type { PreparedSidebarPinnedTargetTable } from '@renderer/features/tabs/lib/sidebar-pinned-section-layout'
import type { SidebarPinnedRuntimePreviewState } from '@renderer/features/tabs/lib/sidebar-pinned-runtime-preview'
import type { TabSlotEntry } from '@renderer/features/tabs/lib/sidebar-tab-slot-entries'
import type { TabGroup, TabGroupMembershipTarget } from '@renderer/features/tabs/groups/tab-groups'
import type { ScreenPoint, ScreenRect } from '@shared/tabs/tab-tearout'

export type MutableRef<T> = {
  current: T
}

export type SidebarPointerMoveFrame = {
  benchmarkSample: import('@renderer/features/tabs/lib/sidebar-drag-frame-benchmark').SidebarDragFrameBenchmarkSample | null
  clientX: number
  clientY: number
  pointerId: number
}

export type UseSidebarPointerGestureControllerOptions = {
  allowedCollapsedGroupDropRef: MutableRef<string | null>
  beginTabGroupTearOutPreview: (
    groupId: string,
    pointer: ScreenPoint,
    groupRect: ScreenRect,
    options?: {
      alphaOverride?: number
      initialPhase?: 'lifting' | 'reordering'
      orientation?: 'vertical'
      tabSnapshotDataUrl?: string
    },
  ) => Promise<{ previewSessionId: string } | null>
  beginTabTearOutLift: (previewSessionId: string) => Promise<void>
  beginTabTearOutPreview: (
    tabId: number,
    pointer: ScreenPoint,
    tabRect: ScreenRect,
    options?: {
      alphaOverride?: number
      initialPhase?: 'lifting' | 'reordering'
      orientation?: 'vertical'
      tabSnapshotDataUrl?: string
    },
  ) => Promise<{ previewSessionId: string } | null>
  cancelTabTearOutPreview: (
    previewSessionId: string,
    options?: { mode?: 'cancel' | 'discard' },
  ) => Promise<void>
  clearSidebarBlockReorderPreview: () => void
  clearSidebarDragScene: () => void
  clearSidebarDragGhostLanding: () => void
  clearSidebarPinnedRuntimePreview: () => void
  clearSidebarRuntimeReorderPreview: () => void
  clearPendingGroupDrop: () => void
  clearLocalHoverInsertionState: () => void
  collapsedGroupDragOpenRef: MutableRef<{
    groupId: string
    pointerId: number
    timeoutId: number
  } | null>
  commitPendingGroupDrop: (
    tabId: number,
    options?: { onBeforeAuthoritativeSnapshotFold?: () => void },
  ) => Promise<boolean>
  commitTabGroupTearOut: (previewSessionId: string, groupId: string) => Promise<void>
  commitTabTearOut: (previewSessionId: string, tabId: number) => Promise<void>
  computeSidebarBlockTargetIndex: (
    draggedBounds: { bottom: number; top: number },
    draggedItemId: string,
    dragDirection: 'down' | 'up',
    draggedItem?: SidebarOrderItem | null,
  ) => {
    draggedComparisonClientY: number
    draggedLeadingEdgeClientY: number
    draggedOrderMidpointClientY: number
    draggedUsesOrderMidpoint: boolean
    targetIndex: number
  }
  computeSidebarPlacementSlot: (
    pointerClientY: number,
    draggedTabIds: readonly number[],
    options: {
      allowedCollapsedGroupId?: string | null
      bottomExitBufferPx: number
      bottomExitGroupId?: string | null
      draggedSlotBoundaryOffsetPx: number
      groupTitleTopEntryInsetPx: number
    },
  ) => PreparedSidebarDragPlacementSlot
  computeSidebarSlotDropTarget: (
    pointerClientY: number,
    draggedTabIds: readonly number[],
    options: {
      allowedCollapsedGroupId?: string | null
      bottomExitBufferPx: number
      bottomExitGroupId?: string | null
      draggedSlotBoundaryOffsetPx: number
      groupTitleTopEntryInsetPx: number
    },
  ) => SidebarDropTarget
  createSidebarDragPreviewSnapshot: (
    tabId: number,
    shape: SidebarTabPreviewShape,
    rect: { height: number; width: number },
  ) => Promise<string | undefined>
  discardTabTearOutPrime: () => Promise<void>
  holdNormalRowsForPinnedTabHandoff: () => void
  dragBoundaryLineCacheRef: MutableRef<Map<string, number>>
  dragGestureGenerationRef: MutableRef<number>
  dragSessionRef: MutableRef<SidebarTabDragSession | null>
  findCollapsedGroupTitleAtPointer: (clientY: number) => string | null
  groupDragSessionRef: MutableRef<SidebarGroupDragSession | null>
  pendingGroupDropRef: MutableRef<SidebarPendingGroupDropProjection | null>
  pinnedTabSlotEntriesLength: number
  computePinnedGroupPlacementSlot: (
    pointerClientY: number,
    draggedTabIds: readonly number[],
    options: {
      allowedCollapsedGroupId?: string | null
      bottomExitBufferPx: number
      bottomExitGroupId?: string | null
      draggedSlotBoundaryOffsetPx: number
      groupTitleTopEntryInsetPx: number
    },
  ) => PreparedSidebarDragPlacementSlot
  computePinnedGroupSlotDropTarget: (
    pointerClientY: number,
    draggedTabIds: readonly number[],
    options: {
      allowedCollapsedGroupId?: string | null
      bottomExitBufferPx: number
      bottomExitGroupId?: string | null
      draggedSlotBoundaryOffsetPx: number
      groupTitleTopEntryInsetPx: number
    },
  ) => SidebarDropTarget
  readPinnedGroupDropZoneClientRect: () => DOMRect | null
  readPinnedBoundaryClientRect: () => DOMRect | null
  readPinnedDropGeometryClientRects: () => {
    boundaryRect: DOMRect | null
    dropZoneRect: DOMRect | null
    groupDropZoneRect: DOMRect | null
  }
  readPinnedDropZoneClientRect: () => DOMRect | null
  readPinnedGroupSectionBoundaryModelClientYs: () => {
    baseY: number | null
    currentY: number | null
  }
  readPinnedDropInsertionIndex: (
    pointer: { clientX: number; clientY: number },
    options?: { sourcePinned?: boolean; zoneRect?: DOMRect | null },
  ) => number | null
  readPinnedPreviewLayout: (
    pointer: { clientX: number; clientY: number },
    options?: { sourcePinned?: boolean; zoneRect?: DOMRect | null },
  ) => { index: number; rect: ScreenRect } | null
  readPinnedPreviewTargetTable: (
    sourcePinned: boolean,
    zoneRect?: DOMRect | null,
  ) => PreparedSidebarPinnedTargetTable | null
  readPinnedPreviewTargetScreenRect: (
    pointer: { clientX: number; clientY: number },
    options?: { sourcePinned?: boolean; zoneRect?: DOMRect | null },
  ) => ScreenRect | null
  readRendererDragGhost: () => SidebarRendererDragGhost | null
  readSidebarListClientRect: () => DOMRect | null
  readSidebarDropInsertionIndex: (
    targetOrderIndex: number,
    targetGroup: TabGroupMembershipTarget,
  ) => number | null
  readSidebarInsertionSlotScreenRect: (
    insertionIndex: number,
    shape?: SidebarTabPreviewShape,
  ) => ScreenRect | null
  readSidebarRuntimePendingDropTargetScreenRect: (
    pendingGroupDrop: SidebarPendingGroupDropProjection,
    shape: SidebarTabPreviewShape,
  ) => ScreenRect | null
  readDragPreviewTargetScreenRect: (tabId: number) => ScreenRect | null
  readDraggedTabSlotScreenRect: (tabId: number) => ScreenRect | null
  readGroupedDropSlotScreenRect: (groupId: string, tabIndex?: number) => ScreenRect | null
  readGroupClientRect: (groupId: string) => DOMRect | null
  readStableGroupBottomClientY: (groupId: string, draggedTabIds: ReadonlySet<number>) => number | null
  readStableGroupTopClientY: (groupId: string) => number | null
  rendererDragGhost: SidebarRendererDragGhost | null
  reorderTabBlock: (tabIds: readonly number[], newIndex: number) => void
  reorderTabGroup: (groupId: string, tabIds: readonly number[], newIndex: number) => void
  reorderPinnedTabGroup: (groupId: string, newGroupIndex: number) => void
  resetCollapsedGroupDragOpenDwell: () => void
  returnTabTearOutToDockedReplica: (
    previewSessionId: string,
    pointer: ScreenPoint,
    options?: { alphaOverride?: number },
  ) => Promise<void>
  scheduleUpdatePreview: (
    previewSessionId: string,
    pointer: ScreenPoint,
    options?: {
      alphaOverride?: number
      phase?: 'lifting' | 'reordering'
      tabRect?: ScreenRect
      tabSnapshotDataUrl?: string
    },
  ) => void
  settleSidebarRuntimeReorderPreviewAfterCommit: () => void
  settleSidebarDragGhostToTarget: (targetRect: ScreenRect | null) => Promise<boolean>
  setActiveTab: (tabId: number) => Promise<void>
  setDragSourceGroupPlaceholder: Dispatch<SetStateAction<SidebarSourceGroupPlaceholder | null>>
  setDraggingGroupVisual: Dispatch<SetStateAction<{ groupId: string; offsetY: number } | null>>
  setDraggingTabId: Dispatch<SetStateAction<number | null>>
  setNormalGroupDragPreviewGroupId: Dispatch<SetStateAction<string | null>>
  setPinnedDropPreviewIndex: Dispatch<SetStateAction<number | null>>
  setPinnedDropTargetActive: Dispatch<SetStateAction<boolean>>
  setPinnedGroupDragPreviewGroupId: Dispatch<SetStateAction<string | null>>
  setPinnedGroupReorderPreview: Dispatch<SetStateAction<{ groupId: string; targetGroupIndex: number } | null>>
  setTabGroupPinned: (groupId: string, pinned: boolean) => void
  setTabPinned: (
    tabId: number,
    pinned: boolean,
    options?: {
      anchorPosition?: 'after' | 'before'
      anchorTabId?: number | null
      index?: number | null
      order?: readonly number[]
      preserveOrder?: boolean
    },
  ) => void
  setRendererDragGhost: Dispatch<SetStateAction<SidebarRendererDragGhost | null>>
  setReorderingTabId: Dispatch<SetStateAction<number | null>>
  setTornOutGroupId: Dispatch<SetStateAction<string | null>>
  setTornOutTabId: Dispatch<SetStateAction<number | null>>
  suppressNextGroupHeaderClick: (groupId: string) => void
  splitTabWithTab: (
    tabId: number,
    direction?: 'left' | 'right',
    options?: {
      createNewTabForSameSplitDrop?: boolean
      createNewTabOnSelfDrop?: boolean
      targetClientPoint?: { x: number; y: number } | null
    },
  ) => Promise<void>
  stripRef: RefObject<HTMLElement | null>
  tabElementRefs: MutableRef<Map<number, HTMLElement>>
  tabGroupIdByTabIdRef: MutableRef<Map<number, string | null>>
  tabGroups: readonly TabGroup[]
  tabs: readonly BrowserTab[]
  tabSlotEntriesRef: MutableRef<TabSlotEntry[]>
  updatePendingGroupDrop: (next: SidebarPendingGroupDropProjection | null) => void
  updatePendingGroupDropCommitIntent: (next: SidebarPendingGroupDropProjection | null) => void
  updateSidebarPinnedRuntimePreview: (next: SidebarPinnedRuntimePreviewState | null) => boolean
  updateSidebarRuntimeBlockReorderPreview: (next: SidebarBlockReorderPreviewState | null) => boolean
  updateSidebarRuntimeDragProjectionPreview: (next: SidebarDragProjection | null) => boolean
  updateSidebarRuntimeReorderPreview: (next: SidebarPendingGroupDropProjection | null) => boolean
  updateSidebarBlockReorderPreview: (next: SidebarBlockReorderPreviewState | null) => void
  updateTabTearOutPreview: (
    previewSessionId: string,
    pointer: ScreenPoint,
    options?: {
      alphaOverride?: number
      phase?: 'lifting' | 'reordering'
      tabRect?: ScreenRect
      tabSnapshotDataUrl?: string
    },
  ) => Promise<void>
}

export type SidebarPointerGestureFlowContext = UseSidebarPointerGestureControllerOptions & {
  pointerMoveFrameActiveRef: MutableRef<boolean>
  sourceHoverActiveRef: MutableRef<boolean>
}
