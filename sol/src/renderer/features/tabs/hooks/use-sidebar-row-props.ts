import { useMemo } from 'react'

import type {
  TabsSidebarRowActions,
  TabsSidebarRowDragHandlers,
  TabsSidebarRowRefs,
  TabsSidebarRowState,
} from '@renderer/features/tabs/components/tabs-sidebar-row-types'
import type { BrowserTab } from '@renderer/features/tabs/hooks/use-contentview-runtime'
import type { SidebarPendingGroupDropProjection } from '@renderer/features/tabs/lib/sidebar-pending-group-drop'

type UseSidebarRowPropsOptions = {
  activeCellId: string | null
  activeTabId: number | null
  agentClaimedGroupIds: ReadonlySet<string>
  agentClaimedTabIds: ReadonlySet<number>
  draggedLeafTabIds: ReadonlySet<number> | null
  draggingGroupVisual: { groupId: string; offsetY: number } | null
  draggingTabId: number | null
  editingTabGroupId: string | null
  editingTabTitle: TabsSidebarRowState['editingTabTitle']
  hoveredGroupId: string | null
  normalGroupDragPreviewGroupId: string | null
  pendingGroupDrop: SidebarPendingGroupDropProjection | null
  phantomGhostRef: TabsSidebarRowRefs['phantomGhostRef']
  phantomSlotRef: TabsSidebarRowRefs['phantomSlotRef']
  popoverPreviewTabId: number | null
  reorderingTabId: number | null
  rowActions: TabsSidebarRowActions
  tabSwitcherHighlightedTabId: number | null
  setSidebarItemElementRef: TabsSidebarRowRefs['setSidebarItemElementRef']
  setSidebarRowElementRef: TabsSidebarRowRefs['setSidebarRowElementRef']
  setSidebarSlotElementRef: TabsSidebarRowRefs['setSidebarSlotElementRef']
  setTabElementRef: TabsSidebarRowRefs['setTabElementRef']
  tabById: ReadonlyMap<number, BrowserTab>
  tornOutGroupId: string | null
  tornOutTabId: number | null
  groupHeaderPointerDown: TabsSidebarRowDragHandlers['groupHeaderPointerDown']
  groupTabPointerDown: TabsSidebarRowDragHandlers['groupTabPointerDown']
  ungroupedTabPointerDown: TabsSidebarRowDragHandlers['ungroupedTabPointerDown']
}

export function useSidebarRowProps({
  activeCellId,
  activeTabId,
  agentClaimedGroupIds,
  agentClaimedTabIds,
  draggedLeafTabIds,
  draggingGroupVisual,
  draggingTabId,
  editingTabGroupId,
  editingTabTitle,
  hoveredGroupId,
  normalGroupDragPreviewGroupId,
  pendingGroupDrop,
  phantomGhostRef,
  phantomSlotRef,
  popoverPreviewTabId,
  reorderingTabId,
  rowActions,
  tabSwitcherHighlightedTabId,
  setSidebarItemElementRef,
  setSidebarRowElementRef,
  setSidebarSlotElementRef,
  setTabElementRef,
  tabById,
  tornOutGroupId,
  tornOutTabId,
  groupHeaderPointerDown,
  groupTabPointerDown,
  ungroupedTabPointerDown,
}: UseSidebarRowPropsOptions) {
  const isTabDragInProgress = draggingTabId !== null

  const sidebarRowState: TabsSidebarRowState = useMemo(() => ({
    activeCellId,
    activeTabId,
    agentClaimedGroupIds,
    agentClaimedTabIds,
    draggedLeafTabIds,
    draggingGroupVisual,
    draggingTabId,
    editingTabGroupId,
    editingTabTitle,
    hoveredGroupId,
    isTabDragInProgress,
    normalGroupDragPreviewGroupId,
    pendingGroupDrop,
    popoverPreviewTabId,
    reorderingTabId,
    tabSwitcherHighlightedTabId,
    tabById,
    tornOutGroupId,
    tornOutTabId,
  }), [
    activeCellId,
    activeTabId,
    agentClaimedGroupIds,
    agentClaimedTabIds,
    draggedLeafTabIds,
    draggingGroupVisual,
    draggingTabId,
    editingTabGroupId,
    editingTabTitle,
    hoveredGroupId,
    isTabDragInProgress,
    normalGroupDragPreviewGroupId,
    pendingGroupDrop,
    popoverPreviewTabId,
    reorderingTabId,
    tabSwitcherHighlightedTabId,
    tabById,
    tornOutGroupId,
    tornOutTabId,
  ])

  const sidebarRowRefs: TabsSidebarRowRefs = useMemo(() => ({
    phantomGhostRef,
    phantomSlotRef,
    setSidebarItemElementRef,
    setSidebarRowElementRef,
    setSidebarSlotElementRef,
    setTabElementRef,
  }), [
    phantomGhostRef,
    phantomSlotRef,
    setSidebarItemElementRef,
    setSidebarRowElementRef,
    setSidebarSlotElementRef,
    setTabElementRef,
  ])

  const sidebarRowDragHandlers: TabsSidebarRowDragHandlers = useMemo(() => ({
    groupHeaderPointerDown,
    groupTabPointerDown,
    ungroupedTabPointerDown,
  }), [
    groupHeaderPointerDown,
    groupTabPointerDown,
    ungroupedTabPointerDown,
  ])

  return {
    isTabDragInProgress,
    sidebarRowActions: rowActions,
    sidebarRowDragHandlers,
    sidebarRowRefs,
    sidebarRowState,
  }
}
