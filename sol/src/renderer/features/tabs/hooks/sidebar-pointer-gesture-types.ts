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
import type { SidebarSourceGroupPlaceholder } from '@renderer/features/tabs/lib/sidebar-layout-model'
import type { SidebarPendingGroupDropProjection } from '@renderer/features/tabs/lib/sidebar-pending-group-drop'
import type { TabSlotEntry } from '@renderer/features/tabs/lib/sidebar-tab-slot-entries'
import type { TabGroup, TabGroupMembershipTarget } from '@renderer/features/tabs/groups/tab-groups'
import type { ScreenPoint, ScreenRect } from '@shared/tabs/tab-tearout'

export type MutableRef<T> = {
  current: T
}

export type SidebarDragItem = {
  id: string
  tabIds: number[]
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
  clearPendingGroupDrop: () => void
  clearLocalHoverInsertionState: () => void
  collapsedGroupDragOpenRef: MutableRef<{
    groupId: string
    pointerId: number
    timeoutId: number
  } | null>
  commitPendingGroupDrop: (tabId: number) => void
  commitTabGroupTearOut: (previewSessionId: string, groupId: string) => Promise<void>
  commitTabTearOut: (previewSessionId: string, tabId: number) => Promise<void>
  computeSidebarBlockTargetIndex: (
    draggedBounds: { bottom: number; top: number },
    draggedItemId: string,
    dragDirection: 'down' | 'up',
  ) => number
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
  dragSessionRef: MutableRef<SidebarTabDragSession | null>
  findCollapsedGroupTitleAtPointer: (clientY: number) => string | null
  getSidebarDragItems: () => SidebarDragItem[]
  groupDragSessionRef: MutableRef<SidebarGroupDragSession | null>
  hoveredTabId: number | null
  pendingGroupDropRef: MutableRef<SidebarPendingGroupDropProjection | null>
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
  readPinnedDropInsertionIndex: (
    pointer: { clientX: number; clientY: number },
    options?: { sourcePinned?: boolean; zoneRect?: DOMRect | null },
  ) => number | null
  readPinnedPreviewLayout: (
    pointer: { clientX: number; clientY: number },
    options?: { sourcePinned?: boolean; zoneRect?: DOMRect | null },
  ) => { index: number; rect: ScreenRect } | null
  readPinnedPreviewTargetScreenRect: (
    pointer: { clientX: number; clientY: number },
    options?: { sourcePinned?: boolean; zoneRect?: DOMRect | null },
  ) => ScreenRect | null
  readSidebarDropInsertionIndex: (
    targetOrderIndex: number,
    targetGroup: TabGroupMembershipTarget,
  ) => number | null
  readSidebarInsertionSlotScreenRect: (
    insertionIndex: number,
    shape?: SidebarTabPreviewShape,
  ) => ScreenRect | null
  readDragPreviewTargetScreenRect: (tabId: number) => ScreenRect | null
  readDraggedTabSlotScreenRect: (tabId: number) => ScreenRect | null
  readGroupedDropSlotScreenRect: (groupId: string, tabIndex?: number) => ScreenRect | null
  readGroupClientRect: (groupId: string) => DOMRect | null
  readStableGroupBottomClientY: (groupId: string, draggedTabIds: ReadonlySet<number>) => number | null
  readStableGroupTopClientY: (groupId: string) => number | null
  rendererDragGhost: SidebarRendererDragGhost | null
  reorderTabBlock: (tabIds: readonly number[], newIndex: number) => void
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
  setActiveTab: (tabId: number) => Promise<void>
  setDragSourceGroupPlaceholder: Dispatch<SetStateAction<SidebarSourceGroupPlaceholder | null>>
  setDraggingGroupVisual: Dispatch<SetStateAction<{ groupId: string; offsetY: number } | null>>
  setDraggingTabId: Dispatch<SetStateAction<number | null>>
  setHoveredTabId: Dispatch<SetStateAction<number | null>>
  setPinnedDropPreviewIndex: Dispatch<SetStateAction<number | null>>
  setPinnedDropTargetActive: Dispatch<SetStateAction<boolean>>
  setTabPinned: (
    tabId: number,
    pinned: boolean,
    options?: { index?: number | null; order?: readonly number[] },
  ) => void
  setRendererDragGhost: Dispatch<SetStateAction<SidebarRendererDragGhost | null>>
  setReorderingTabId: Dispatch<SetStateAction<number | null>>
  setTornOutGroupId: Dispatch<SetStateAction<string | null>>
  setTornOutTabId: Dispatch<SetStateAction<number | null>>
  splitTabWithTab: (tabId: number, direction?: 'left' | 'right') => Promise<void>
  stripRef: RefObject<HTMLElement | null>
  tabElementRefs: MutableRef<Map<number, HTMLElement>>
  tabGroupIdByTabIdRef: MutableRef<Map<number, string | null>>
  tabGroups: readonly TabGroup[]
  tabs: readonly BrowserTab[]
  tabSlotEntriesRef: MutableRef<TabSlotEntry[]>
  updatePendingGroupDrop: (next: SidebarPendingGroupDropProjection | null) => void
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
  sourceHoverActiveRef: MutableRef<boolean>
}
