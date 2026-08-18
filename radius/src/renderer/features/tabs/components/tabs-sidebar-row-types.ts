import type {
  CSSProperties,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
  Ref,
} from 'react'

import type {
  BrowserTab,
  BrowserTabSelectionOptions,
} from '@renderer/features/tabs/hooks/use-contentview-runtime'
import type { SidebarLayoutSnapshot } from '@renderer/features/tabs/lib/sidebar-layout-model'
import type { SidebarPendingGroupDropProjection } from '@renderer/features/tabs/lib/sidebar-pending-group-drop'
import type { TabGroup } from '@renderer/features/tabs/groups/tab-groups'
import type { TabSlotEntry } from '@renderer/features/tabs/lib/sidebar-tab-slot-entries'
import type { TabHoverCardPreviewItem } from '@shared/tab-hover-card/contracts'

export type SidebarStyle = CSSProperties & Record<`--${string}`, string | number | undefined>

export type TabsSidebarRenderRow = SidebarLayoutSnapshot<TabSlotEntry>['rows'][number]
export type TabsSidebarSectionHeaderRowItem = Extract<TabsSidebarRenderRow, { kind: 'section-header' }>
export type TabsSidebarGroupEmptyRowItem = Extract<TabsSidebarRenderRow, { kind: 'group-empty' }>
export type TabsSidebarGroupHeaderRowItem = Extract<TabsSidebarRenderRow, { kind: 'group-header' }>
export type TabsSidebarGroupSpacerRowItem = Extract<TabsSidebarRenderRow, { kind: 'group-spacer' }>
export type TabsSidebarGroupTabRowItem = Extract<TabsSidebarRenderRow, { kind: 'group-tab' }>
export type TabsSidebarUngroupedTabRowItem = Extract<TabsSidebarRenderRow, { kind: 'ungrouped-tab' }>

export type TabsSidebarEditingTabTitle = {
  tabId: number
  value: string
}

export type TabsSidebarRowState = {
  activeCellId: string | null
  activeTabId: number | null
  agentClaimedGroupIds: ReadonlySet<string>
  agentClaimedTabIds: ReadonlySet<number>
  /**
   * Leaf tab ids carried by the active tab drag (from the renderer drag
   * ghost). For split rows this distinguishes a whole-row drag (hide the
   * whole origin row) from a partial-leaf drag (hide only the dragged
   * segment; residual leaves stay visible at origin).
   */
  draggedLeafTabIds: ReadonlySet<number> | null
  draggingGroupVisual: { groupId: string; offsetY: number } | null
  draggingTabId: number | null
  editingTabGroupId: string | null
  editingTabTitle: TabsSidebarEditingTabTitle | null
  hoveredGroupId: string | null
  isTabDragInProgress: boolean
  normalGroupDragPreviewGroupId: string | null
  pendingGroupDrop: SidebarPendingGroupDropProjection | null
  popoverPreviewTabId: number | null
  reorderingTabId: number | null
  tabSwitcherHighlightedTabId: number | null
  tabById: ReadonlyMap<number, BrowserTab>
  tornOutGroupId: string | null
  tornOutTabId: number | null
}

export type TabsSidebarRowRefs = {
  phantomGhostRef: Ref<HTMLDivElement>
  phantomSlotRef: Ref<HTMLLIElement>
  setSidebarItemElementRef: (itemId: string, element: HTMLElement | null) => void
  setSidebarRowElementRef: (rowId: string, element: HTMLElement | null) => void
  setSidebarSlotElementRef: (slotId: string, element: HTMLElement | null) => void
  setTabElementRef: (tabId: number, element: HTMLElement | null) => void
}

export type TabsSidebarRowActions = {
  addTabToGroupRight: (groupId: string) => Promise<number | null>
  cancelEditingTabTitle: (tabId: number) => void
  cancelGroupEditing: () => void
  changeEditingTabTitle: (tabId: number, value: string) => void
  closeTab: (tabId: number, event: ReactMouseEvent<HTMLButtonElement>) => void
  commitEditingTabTitle: (tabId: number, value: string) => void
  deleteGroup: (group: TabGroup) => void
  groupMouseEnter: (groupId: string) => void
  groupMouseLeave: (groupId: string) => void
  groupNameCommit: (group: TabGroup, value: string) => void
  consumeGroupHeaderClickSuppression: (groupId: string) => boolean
  renameTab: (tabId: number) => void
  selectTab: (tabId: number, options?: BrowserTabSelectionOptions) => void
  showGroupContextMenu: (event: ReactMouseEvent<HTMLElement>, group: TabGroup) => void
  showTabContextMenu: (event: ReactMouseEvent<HTMLElement>, tabId: number, group: TabGroup | null) => void
  tabMouseEnter: (
    element: HTMLElement,
    tab: BrowserTab,
    options?: {
      anchorOffsetX?: number
      anchorOffsetY?: number | 'anchor-height'
      anchorOrigin?: 'bottom-right' | 'element'
      items?: TabHoverCardPreviewItem[]
    },
  ) => void
  tabMouseLeave: (tabId: number) => void
  toggleGroupCollapsed: (groupId: string) => void
  toggleTabMuted: (tabId: number, muted: boolean) => void
}

export type TabsSidebarRowDragHandlers = {
  groupHeaderPointerDown: (event: ReactPointerEvent<HTMLElement>, group: TabGroup) => void
  groupTabPointerDown: (
    event: ReactPointerEvent<HTMLElement>,
    group: TabGroup,
    entry: TabSlotEntry,
    options?: {
      draggedTabIds?: readonly number[]
      dragTabId?: number
      selectTab?: { tabId: number; options?: BrowserTabSelectionOptions }
    },
  ) => void
  ungroupedTabPointerDown: (
    event: ReactPointerEvent<HTMLElement>,
    entry: TabSlotEntry,
    options?: {
      draggedTabIds?: readonly number[]
      dragTabId?: number
      selectTab?: { tabId: number; options?: BrowserTabSelectionOptions }
    },
  ) => void
}
