import {
  type CSSProperties,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'

import {
  TabsSidebarFooter,
  TabsSidebarHeader,
  TabsSidebarResizeHandle,
} from '@renderer/features/tabs/components/tabs-sidebar-chrome'
import { TabsSidebarRows } from '@renderer/features/tabs/components/tabs-sidebar-rows'
import {
  TabsSidebarDragGhost,
  type SidebarRendererDragGhost,
} from '@renderer/features/tabs/components/tabs-sidebar-drag-ghost'
import { TabsSidebarPinnedSection } from '@renderer/features/tabs/components/tabs-sidebar-pinned-section'
import { useTabs } from '@renderer/features/tabs/context/tabs-context'
import { useTabHoverCard } from '@renderer/features/tabs/hooks/use-tab-hover-card'
import { useSidebarCollapsedGroupDwell } from '@renderer/features/tabs/hooks/use-sidebar-collapsed-group-dwell'
import { useSidebarDragGeometry } from '@renderer/features/tabs/hooks/use-sidebar-drag-geometry'
import { useSidebarGroupDragController } from '@renderer/features/tabs/hooks/use-sidebar-group-drag-controller'
import { useSidebarHoverInsertion } from '@renderer/features/tabs/hooks/use-sidebar-hover-insertion'
import { useSidebarLayoutState } from '@renderer/features/tabs/hooks/use-sidebar-layout-state'
import { useSidebarPendingGroupDrop } from '@renderer/features/tabs/hooks/use-sidebar-pending-group-drop'
import { useSidebarPinnedSectionLayout } from '@renderer/features/tabs/hooks/use-sidebar-pinned-section-layout'
import { useSidebarPointerGestureController } from '@renderer/features/tabs/hooks/use-sidebar-pointer-gesture-controller'
import { useRafCoalescedPreviewUpdate } from '@renderer/features/tabs/hooks/use-raf-coalesced-preview-update'
import { useSidebarRowActions } from '@renderer/features/tabs/hooks/use-sidebar-row-actions'
import { useSidebarRowProps } from '@renderer/features/tabs/hooks/use-sidebar-row-props'
import { useSidebarTabDragController } from '@renderer/features/tabs/hooks/use-sidebar-tab-drag-controller'
import { useSidebarTabReorderShims } from '@renderer/features/tabs/hooks/use-sidebar-tab-reorder-shims'
import {
  useSidebarMeasuredVerticalMotion,
  useSidebarMotionController,
} from '@renderer/features/tabs/hooks/use-sidebar-motion-controller'
import { useSidebarWidth } from '@renderer/features/tabs/hooks/use-sidebar-width'
import {
  buildSidebarLayoutSnapshot,
  buildSidebarSlotsWithPlaceholder,
  type SidebarSourceGroupPlaceholder,
} from '@renderer/features/tabs/lib/sidebar-layout-model'
import {
  projectSidebarTabGroupsForPreview,
  type SidebarTabPreviewShape,
} from '@renderer/features/tabs/lib/sidebar-drag-model'
import {
  createSidebarTabPreviewDataUrl,
} from '@renderer/features/tabs/lib/sidebar-preview-renderer'
import {
  buildSidebarTabGroupIdByTabId,
} from '@renderer/features/tabs/lib/sidebar-tab-groups'
import {
  shouldFadeSidebarPinnedGroupDivider,
} from '@renderer/features/tabs/lib/sidebar-pinned-section-layout'
import type { TabSlotEntry } from '@renderer/features/tabs/lib/sidebar-tab-slot-entries'
import {
  type TabGroupMembershipTarget,
} from '@renderer/features/tabs/groups/tab-groups'
import {
  SIDEBAR_TAB_GEOMETRY,
} from '@renderer/features/tabs/lib/sidebar-drag-constants'
import { getScreenRect } from '@renderer/features/tabs/lib/sidebar-screen-geometry'

type SidebarStyle = CSSProperties & Record<`--${string}`, string | number | undefined>

/**
 * Vertical-tabs sidebar layout. Activated by Settings → Tabs → Sidebar.
 *
 * Composition (top → bottom) — mirrors the user-facing screenshot:
 *   1. Header row sitting just to the right of the macOS traffic lights:
 *      profile-switcher button on the left, tab-search chevron pinned to
 *      the right edge.
 *   2. Scrollable list of vertical tab rows (favicon + title + close).
 *   3. "+ New Tab" affordance in the footer below the tab list.
 *   4. Vertical drag handle pinned to the right edge — pointer-resizes
 *      the sidebar between `MIN_SIDEBAR_WIDTH_PX` and
 *      `MAX_SIDEBAR_WIDTH_PX`. Width persists across sessions via
 *      localStorage so the user's preferred size sticks.
 *
 * Drag / tear-out / reorder behavior mirrors `tabs-bar.tsx` with axes
 * swapped. The state machine is identical (`pressed` → `reordering` /
 * `lifting`); the only difference is which axis triggers each
 * transition: vertical motion drives in-strip reorder, horizontal
 * motion outside the sidebar's X band escalates to a full tear-out
 * lift. Cross-window hover IPC + same-profile hit-test in main are
 * shared with the horizontal layout — the orientation flag in the
 * shared contracts tells main and the receiving renderer which axis
 * to use.
 */
interface TabsSidebarProps {
  collapsed?: boolean
}

export function TabsSidebar({ collapsed = false }: TabsSidebarProps = {}) {
  const {
    tabs,
    tabGroups,
    editingTabGroupId,
    tabSlots,
    activeTabId,
    activeCellId,
    addTab,
    addTabToRight,
    addTabToGroupRight,
    beginTabGroupTearOutPreview,
    beginTabTearOutLift,
    beginTabTearOutPreview,
    cancelTabTearOutPreview,
    commitTabTearOut,
    discardTabTearOutPrime,
    primeTabTearOutPreview,
    reorderTabBlock,
    returnTabTearOutToDockedReplica,
    setActiveTab,
    splitTabWithTab,
    focusSplitCell,
    removeTab,
    commitTabGroupTearOut,
    closeOtherTabs,
    closeTabsOutsideGroup,
    closeTabsToRight,
    closeTabsToRightOfGroup,
    createGroupWithTab,
    duplicateTab,
    moveTabToSidebarSlot,
    renameTabGroup,
    reload,
    restoreLastRecentlyClosedEntry,
    toggleTabGroupCollapsed,
    setTabGroupPinned,
    setTabMuted,
    ungroupTab,
    ungroupTabGroup,
    setTabPinned,
    stopTabMediaCapture,
    deleteTabGroup,
    setEditingTabGroupId,
    updateTabTearOutPreview,
    popoverPreviewTabId,
    setPopoverPreviewTabId,
  } = useTabs()
  const tabHoverCard = useTabHoverCard()
  // Managed project groups are auto-pinned by `reconcileProjectChatTabGroups`
  // and rendered through the same pinned-groups section as user-pinned
  // groups. Drag/rename/unpin are gated on `!group.managed` at the action
  // sites (see `useSidebarRowActions`, `pinnedGroupRowDragHandlers`).
  const sidebarTabGroups = tabGroups

  // ---------- Resizable sidebar width ----------
  const {
    handleResizePointerDown,
    isResizingSidebar,
    setSidebarWidth,
    sidebarWidth,
  } = useSidebarWidth()

  // ---------- rAF-coalesced preview update ----------
  const scheduleUpdatePreview = useRafCoalescedPreviewUpdate(updateTabTearOutPreview)

  // ---------- Hover / drag state ----------
  const [hoveredTabId, setHoveredTabId] = useState<number | null>(null)
  const [hoveredGroupId, setHoveredGroupId] = useState<string | null>(null)
  const [draggingTabId, setDraggingTabId] = useState<number | null>(null)
  const [draggingGroupVisual, setDraggingGroupVisual] = useState<{ groupId: string; offsetY: number } | null>(null)
  const [tornOutGroupId, setTornOutGroupId] = useState<string | null>(null)
  const [tornOutTabId, setTornOutTabId] = useState<number | null>(null)
  const [reorderingTabId, setReorderingTabId] = useState<number | null>(null)
  const [pinnedDropTargetActive, setPinnedDropTargetActive] = useState(false)
  const [pinnedDropPreviewIndex, setPinnedDropPreviewIndex] = useState<number | null>(null)
  const [rendererDragGhost, setRendererDragGhost] = useState<SidebarRendererDragGhost | null>(null)
  const [dragSourceGroupPlaceholder, setDragSourceGroupPlaceholder] = useState<SidebarSourceGroupPlaceholder | null>(null)
  const [holdNormalRowsForPinnedTabHandoff, setHoldNormalRowsForPinnedTabHandoff] = useState(false)
  const {
    moveTabToUnpinnedSidebarSlot,
    reorderUnpinnedTabBlock,
  } = useSidebarTabReorderShims({
    tabs,
    tabGroups: sidebarTabGroups,
    moveTabToSidebarSlot,
    reorderTabBlock,
  })
  const {
    clearPendingGroupDrop,
    commitPendingGroupDrop,
    pendingGroupDrop,
    pendingGroupDropRef,
    updatePendingGroupDrop,
  } = useSidebarPendingGroupDrop({ moveTabToSidebarSlot: moveTabToUnpinnedSidebarSlot })
  const suppressSidebarHoverInsertion =
    pinnedDropTargetActive ||
    Boolean(
      pendingGroupDrop?.targetGroupId &&
      sidebarTabGroups.some((group) =>
        group.id === pendingGroupDrop.targetGroupId &&
        group.pinned,
      ),
    )
  const pinningPreviewTabId = pinnedDropTargetActive ? draggingTabId : null

  const {
    clearLocalHoverInsertionState,
    hoverInsertionState,
    phantomGhostRef,
    phantomSlotRef,
  } = useSidebarHoverInsertion({
    suppressHoverInsertion: suppressSidebarHoverInsertion,
  })

  const tabGroupIdByTabId = useMemo(
    () => buildSidebarTabGroupIdByTabId(tabs, sidebarTabGroups),
    [sidebarTabGroups, tabs],
  )
  const tabById = useMemo(() => new Map(tabs.map((tab) => [tab.tabId, tab])), [tabs])
  const unpinnedTabs = useMemo(() => tabs.filter((tab) => !tab.pinned), [tabs])

  const tabGroupIdByTabIdRef = useRef(tabGroupIdByTabId)
  const dragBoundaryLineCacheRef = useRef(new Map<string, number>())
  const pinnedTabHandoffHoldTokenRef = useRef(0)
  tabGroupIdByTabIdRef.current = tabGroupIdByTabId

  const {
    hoverPhantomSlotHeight,
    renderRows,
    sidebarLayout,
    sidebarMotionContext,
    sidebarSlots,
    pinnedTabSlotEntries,
    tabSlotEntries,
  } = useSidebarLayoutState({
    draggingGroupVisual,
    dragSourceGroupPlaceholder,
    hoverInsertionState,
    pendingGroupDrop,
    pinningPreviewTabId,
    reorderingTabId,
    tabById,
    tabGroups: sidebarTabGroups,
    tabs,
    tabSlots,
  })
  const draggedOutPinnedTabId =
    pendingGroupDrop?.tabId !== undefined &&
    pinnedTabSlotEntries.some((entry) =>
      entry.leaves.some((leaf) => leaf.tabId === pendingGroupDrop.tabId),
    )
      ? pendingGroupDrop.tabId
      : null
  const shouldCollapseSinglePinnedDragOut =
    pinnedTabSlotEntries.length === 1 &&
    draggedOutPinnedTabId !== null
  const pinnedTabGroups = useMemo(
    () => sidebarTabGroups.filter((group) => group.pinned),
    [sidebarTabGroups],
  )
  const visualPinnedTabGroups = useMemo(
    () => projectSidebarTabGroupsForPreview(pinnedTabGroups, pendingGroupDrop),
    [pendingGroupDrop, pinnedTabGroups],
  )
  const pinnedGroupTabIds = useMemo(
    () => new Set(visualPinnedTabGroups.flatMap((group) => group.tabIds)),
    [visualPinnedTabGroups],
  )
  const pendingPinnedGroupTabId = useMemo(() => {
    if (!pendingGroupDrop?.targetGroupId) return null
    return visualPinnedTabGroups.some((group) => group.id === pendingGroupDrop.targetGroupId)
      ? pendingGroupDrop.tabId
      : null
  }, [pendingGroupDrop, visualPinnedTabGroups])
  const pinnedSourceGroupPlaceholder = useMemo(
    () =>
      pendingGroupDrop &&
      dragSourceGroupPlaceholder?.group.pinned &&
      dragSourceGroupPlaceholder.group.id === pendingGroupDrop.sourceGroupId &&
      !visualPinnedTabGroups.some((group) => group.id === dragSourceGroupPlaceholder.group.id)
        ? dragSourceGroupPlaceholder
        : null,
    [dragSourceGroupPlaceholder, pendingGroupDrop, visualPinnedTabGroups],
  )
  const pinnedGroupTabSlotEntries = useMemo(
    () => tabSlotEntries.filter((entry) =>
      (
        !entry.tab.pinned ||
        entry.leaves.some((leaf) => leaf.tabId === pendingPinnedGroupTabId)
      ) &&
      entry.leaves.some((leaf) => pinnedGroupTabIds.has(leaf.tabId)),
    ),
    [pendingPinnedGroupTabId, pinnedGroupTabIds, tabSlotEntries],
  )
  const pinnedGroupSidebarSlots = useMemo(
    () => buildSidebarSlotsWithPlaceholder(
      pinnedGroupTabSlotEntries,
      visualPinnedTabGroups,
      (entry) => entry.tab.tabId,
      (entry) => entry.leaves.map((leaf) => leaf.tabId),
      pinnedSourceGroupPlaceholder,
      pendingGroupDrop?.sourceGroupPlaceholderSide ?? 'before-dragged-tab',
    ),
    [
      pendingGroupDrop?.sourceGroupPlaceholderSide,
      pinnedGroupTabSlotEntries,
      pinnedSourceGroupPlaceholder,
      visualPinnedTabGroups,
    ],
  )
  const pinnedGroupLayout = useMemo(
    () => buildSidebarLayoutSnapshot({
      pendingGroupDrop,
      slots: pinnedGroupSidebarSlots,
    }),
    [pendingGroupDrop, pinnedGroupSidebarSlots],
  )
  const pinnedGroupRows = pinnedGroupLayout.rows
  const pinnedGroupMotionContext = useMemo(() => {
    const pendingTargetGroupId =
      pendingGroupDrop?.previewState?.kind === 'insideGroup'
        ? pendingGroupDrop.previewState.targetGroupId
        : pendingGroupDrop?.targetGroupId ?? null
    const activePreviewGroupId =
      pendingTargetGroupId && pinnedTabGroups.some((group) => group.id === pendingTargetGroupId)
        ? pendingTargetGroupId
        : null
    return {
      activePreviewGroupId,
      isDraggingGroupVisual: Boolean(draggingGroupVisual),
      pendingPreviewTabId: pendingGroupDrop?.tabId ?? null,
      reorderingTabId,
    }
  }, [draggingGroupVisual, pendingGroupDrop, pinnedTabGroups, reorderingTabId])

  const {
    computeSidebarBlockTargetIndex,
    computePinnedGroupSlotDropTarget,
    computeSidebarSlotDropTarget,
    findCollapsedGroupTitleAtPointer,
    getSidebarDragItems,
    readDragPreviewTargetScreenRect,
    readDraggedTabSlotScreenRect,
    readGroupedDropSlotScreenRect,
    readGroupClientRect,
    readNormalSidebarSlotScreenRect,
    readStableGroupBottomClientY,
    readStableGroupTopClientY,
    setSidebarItemElementRef,
    setSidebarRowElementRef,
    setSidebarSlotElementRef,
    setTabElementRef,
    sidebarRowElementRefs,
    stripRef,
    tabElementRefs,
    tabSlotEntriesRef,
  } = useSidebarDragGeometry({
    hoverInsertionState,
    pendingGroupDrop,
    pendingGroupDropRef,
    pinnedGroupSidebarSlots,
    sidebarSlots,
    sidebarWidth,
    tabGroupIdByTabIdRef,
    tabGroups: sidebarTabGroups,
    tabs: unpinnedTabs,
    tabSlotEntries,
    tabSlots,
    tornOutGroupId,
    tornOutTabId,
  })
  const pinnedSectionRefs = useMemo(() => ({
    setSidebarItemElementRef,
    setSidebarSlotElementRef,
    setTabElementRef,
  }), [
    setSidebarItemElementRef,
    setSidebarSlotElementRef,
    setTabElementRef,
  ])
  const {
    setPinnedSectionElement,
    setPinnedGroupsSectionElement,
    readPinnedDropZoneClientRect,
    readPinnedGroupDropZoneClientRect,
    readPinnedBoundaryClientRect,
    readPinnedDropGeometryClientRects,
    readPinnedPreviewTargetScreenRect,
    readPinnedPreviewLayout,
    readPinnedDropInsertionIndex,
  } = useSidebarPinnedSectionLayout({
    pinnedTabSlotEntriesLength: pinnedTabSlotEntries.length,
    shouldCollapseSinglePinnedDragOut,
    pinnedGroupRowsLength: pinnedGroupRows.length,
    stripRef,
  })
  const pinnedGroupsSectionRef = useRef<HTMLUListElement | null>(null)
  const footerRef = useRef<HTMLDivElement | null>(null)
  const previousPinnedGroupsDividerBottomRef = useRef<number | null>(null)
  const pinnedGroupsDividerFadeTimeoutRef = useRef<number | null>(null)
  const pinnedGroupsDividerSignature = pinnedGroupRows
    .map((row) => `${row.motionKey}:${row.layout.top}:${row.layout.height}`)
    .join('|')
  const holdNormalRowsDuringPinnedTabHandoff = useCallback(() => {
    const token = pinnedTabHandoffHoldTokenRef.current + 1
    pinnedTabHandoffHoldTokenRef.current = token
    setHoldNormalRowsForPinnedTabHandoff(true)
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        if (pinnedTabHandoffHoldTokenRef.current !== token) return
        setHoldNormalRowsForPinnedTabHandoff(false)
      })
    })
  }, [])
  const setPinnedGroupsSectionRefs = useCallback(
    (element: HTMLUListElement | null) => {
      pinnedGroupsSectionRef.current = element
      setPinnedGroupsSectionElement(element)
      if (!element) {
        previousPinnedGroupsDividerBottomRef.current = null
      }
    },
    [setPinnedGroupsSectionElement],
  )

  useLayoutEffect(() => {
    const element = pinnedGroupsSectionRef.current
    if (!element) return

    const nextBottom = element.getBoundingClientRect().bottom
    const previousBottom = previousPinnedGroupsDividerBottomRef.current
    previousPinnedGroupsDividerBottomRef.current = nextBottom
    if (!shouldFadeSidebarPinnedGroupDivider({ nextBottom, previousBottom })) {
      return
    }

    element.dataset.dividerMotion = 'fading'
    if (pinnedGroupsDividerFadeTimeoutRef.current !== null) {
      window.clearTimeout(pinnedGroupsDividerFadeTimeoutRef.current)
    }
    pinnedGroupsDividerFadeTimeoutRef.current = window.setTimeout(() => {
      if (element.dataset.dividerMotion === 'fading') {
        delete element.dataset.dividerMotion
      }
      pinnedGroupsDividerFadeTimeoutRef.current = null
    }, 140)
  }, [pinnedGroupsDividerSignature])

  useEffect(() => {
    return () => {
      if (pinnedGroupsDividerFadeTimeoutRef.current !== null) {
        window.clearTimeout(pinnedGroupsDividerFadeTimeoutRef.current)
      }
    }
  }, [])

  const createSidebarDragPreviewSnapshot = useCallback(
    (
      tabId: number,
      shape: SidebarTabPreviewShape,
      rect: { height: number; width: number },
    ): Promise<string | undefined> => {
      const entry = tabSlotEntriesRef.current.find((candidate: TabSlotEntry) =>
        candidate.leaves.some((leaf) => leaf.tabId === tabId),
      )
      if (!entry) return Promise.resolve(undefined)
      return createSidebarTabPreviewDataUrl(entry, tabs, {
        activeCellId,
        activeTabId,
        height: rect.height,
        shape,
        width: rect.width,
      })
    },
    [activeCellId, activeTabId, tabSlotEntriesRef, tabs],
  )

  const {
    groupDragSessionRef,
    handleGroupHeaderPointerDown,
  } = useSidebarGroupDragController({
    readGroupClientRect,
  })

  const {
    dragSessionRef,
    handleGroupTabPointerDown,
    handlePinnedTabPointerDown,
    handleUngroupedTabPointerDown,
  } = useSidebarTabDragController({
    createSidebarDragPreviewSnapshot: (tabId, shape, rect) =>
      createSidebarDragPreviewSnapshot(tabId, shape, rect),
    normalTabHeight: SIDEBAR_TAB_GEOMETRY.normalHeight,
    onBeforeDragStart: () => {
      dragBoundaryLineCacheRef.current.clear()
    },
    primeTabTearOutPreview,
    readNormalSidebarSlotScreenRect,
    setActiveTab,
    tabElementRefs,
    tabHoverCard,
    tabs: unpinnedTabs,
  })

  const readSidebarDropInsertionIndex = useCallback(
    (
      targetOrderIndex: number,
      targetGroup: TabGroupMembershipTarget,
    ): number | null => {
      const rows = renderRows.filter((row) => row.kind !== 'phantom')
      if (targetGroup) {
        const groupHeaderIndex = rows.findIndex((row) =>
          row.kind === 'group-header' && row.group.id === targetGroup.groupId
        )
        if (groupHeaderIndex < 0) return null

        const targetGroupTabIndex = Math.max(0, Math.floor(targetGroup.tabIndex ?? 0))
        let insertionIndex = groupHeaderIndex + 1
        for (let rowIndex = groupHeaderIndex + 1; rowIndex < rows.length; rowIndex++) {
          const row = rows[rowIndex]
          if (row.kind !== 'group-tab' || row.group.id !== targetGroup.groupId) break
          if (row.groupTabIndex >= targetGroupTabIndex) {
            return rowIndex
          }
          insertionIndex = rowIndex + 1
        }
        return insertionIndex
      }

      let orderIndex = 0
      for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
        const row = rows[rowIndex]
        if (row.kind === 'group-spacer') continue
        if (row.kind === 'group-header') {
          if (targetOrderIndex <= orderIndex) return rowIndex
          if (row.group.collapsed) {
            orderIndex += row.group.tabIds.length
            if (targetOrderIndex <= orderIndex) return rowIndex + 1
          }
          continue
        }
        if (row.kind === 'group-tab' || row.kind === 'ungrouped-tab') {
          if (targetOrderIndex <= orderIndex) return rowIndex
          orderIndex += Math.max(1, row.entry.leaves.length)
          if (targetOrderIndex <= orderIndex) return rowIndex + 1
        }
      }
      return rows.length
    },
    [renderRows],
  )

  const readSidebarInsertionSlotScreenRect = useCallback(
    (
      insertionIndex: number,
      shape: SidebarTabPreviewShape = 'normal',
    ) => {
      const listRect = stripRef.current?.getBoundingClientRect() ?? null
      if (!listRect) return null

      const rows = renderRows.filter((row) => row.kind !== 'phantom')
      const clampedInsertionIndex = Math.max(0, Math.min(insertionIndex, rows.length))
      const localTop = rows
        .slice(0, clampedInsertionIndex)
        .reduce<number>(
          (top, row) => top + row.layout.height + SIDEBAR_TAB_GEOMETRY.listGap,
          SIDEBAR_TAB_GEOMETRY.listPaddingTop,
        )
      const grouped = shape === 'grouped'
      const leftInset = grouped
        ? SIDEBAR_TAB_GEOMETRY.groupedLeftInset
        : SIDEBAR_TAB_GEOMETRY.groupListPaddingX
      const rightInset = grouped
        ? SIDEBAR_TAB_GEOMETRY.groupedRightInset
        : SIDEBAR_TAB_GEOMETRY.groupListPaddingX
      const height = grouped
        ? SIDEBAR_TAB_GEOMETRY.groupedHeight
        : SIDEBAR_TAB_GEOMETRY.normalHeight

      return getScreenRect(new DOMRect(
        listRect.left + leftInset,
        listRect.top + localTop,
        Math.max(1, listRect.width - leftInset - rightInset),
        height,
      ))
    },
    [renderRows, stripRef],
  )

  const {
    allowedCollapsedGroupDropRef,
    collapsedGroupDragOpenRef,
    resetCollapsedGroupDragOpenDwell,
  } = useSidebarCollapsedGroupDwell()

  useSidebarPointerGestureController({
    allowedCollapsedGroupDropRef,
    beginTabGroupTearOutPreview,
    beginTabTearOutLift,
    beginTabTearOutPreview,
    cancelTabTearOutPreview,
    clearLocalHoverInsertionState,
    clearPendingGroupDrop,
    collapsedGroupDragOpenRef,
    commitPendingGroupDrop,
    commitTabGroupTearOut,
    commitTabTearOut,
    computeSidebarBlockTargetIndex,
    computePinnedGroupSlotDropTarget,
    computeSidebarSlotDropTarget,
    createSidebarDragPreviewSnapshot,
    discardTabTearOutPrime,
    dragBoundaryLineCacheRef,
    dragSessionRef,
    findCollapsedGroupTitleAtPointer,
    getSidebarDragItems,
    groupDragSessionRef,
    holdNormalRowsForPinnedTabHandoff: holdNormalRowsDuringPinnedTabHandoff,
    hoveredTabId,
    pendingGroupDropRef,
    readPinnedGroupDropZoneClientRect,
    readPinnedBoundaryClientRect,
    readPinnedDropGeometryClientRects,
    readPinnedDropInsertionIndex,
    readPinnedDropZoneClientRect,
    readPinnedPreviewLayout,
    readPinnedPreviewTargetScreenRect,
    readSidebarDropInsertionIndex,
    readSidebarInsertionSlotScreenRect,
    readDragPreviewTargetScreenRect,
    readDraggedTabSlotScreenRect,
    readGroupedDropSlotScreenRect,
    readGroupClientRect,
    readStableGroupBottomClientY,
    readStableGroupTopClientY,
    rendererDragGhost,
    reorderTabBlock: reorderUnpinnedTabBlock,
    resetCollapsedGroupDragOpenDwell,
    returnTabTearOutToDockedReplica,
    scheduleUpdatePreview,
    setActiveTab,
    setDragSourceGroupPlaceholder,
    setDraggingGroupVisual,
    setDraggingTabId,
    setHoveredTabId,
    setPinnedDropPreviewIndex,
    setPinnedDropTargetActive,
    setTabPinned,
    setRendererDragGhost,
    setReorderingTabId,
    setTornOutGroupId,
    setTornOutTabId,
    splitTabWithTab,
    stripRef,
    tabElementRefs,
    tabGroupIdByTabIdRef,
    tabGroups: sidebarTabGroups,
    tabs: unpinnedTabs,
    tabSlotEntriesRef,
    updatePendingGroupDrop,
    updateTabTearOutPreview,
  })

  const {
    handleNewTab,
    rowActions,
  } = useSidebarRowActions({
    addTab,
    addTabToRight,
    addTabToGroupRight,
    closeOtherTabs,
    closeTabsOutsideGroup,
    closeTabsToRight,
    closeTabsToRightOfGroup,
    createGroupWithTab,
    deleteTabGroup,
    dragSessionRef,
    duplicateTab,
    focusSplitCell,
    removeTab,
    renameTabGroup,
    reload,
    restoreLastRecentlyClosedEntry,
    setActiveTab,
    setEditingTabGroupId,
    setTabGroupPinned,
    setTabMuted,
    setTabPinned,
    setHoveredGroupId,
    setHoveredTabId,
    stopTabMediaCapture,
    tabById,
    tabHoverCard,
    toggleTabGroupCollapsed,
    ungroupTab,
    ungroupTabGroup,
  })

  const effectiveSidebarMotionContext = useMemo(() => ({
    ...sidebarMotionContext,
    holdRowsForPinnedTabHandoff: holdNormalRowsForPinnedTabHandoff,
  }), [holdNormalRowsForPinnedTabHandoff, sidebarMotionContext])

  useSidebarMotionController({
    containerRef: stripRef,
    context: effectiveSidebarMotionContext,
    layout: sidebarLayout,
    rowElementsRef: sidebarRowElementRefs,
  })
  useSidebarMotionController({
    containerRef: pinnedGroupsSectionRef,
    context: pinnedGroupMotionContext,
    layout: pinnedGroupLayout,
    rowElementsRef: sidebarRowElementRefs,
  })
  useSidebarMeasuredVerticalMotion({
    elementRef: footerRef,
    motionKey: 'sidebar-footer:new-tab',
  })

  const {
    isTabDragInProgress,
    sidebarRowActions,
    sidebarRowDragHandlers,
    sidebarRowRefs,
    sidebarRowState,
  } = useSidebarRowProps({
    activeCellId,
    activeTabId,
    draggingGroupVisual,
    draggingTabId,
    editingTabGroupId,
    groupHeaderPointerDown: handleGroupHeaderPointerDown,
    groupTabPointerDown: handleGroupTabPointerDown,
    hoveredGroupId,
    hoveredTabId,
    pendingGroupDrop,
    phantomGhostRef,
    phantomSlotRef,
    popoverPreviewTabId,
    reorderingTabId,
    rowActions,
    setSidebarItemElementRef,
    setSidebarRowElementRef,
    setSidebarSlotElementRef,
    setTabElementRef,
    tabById,
    tornOutGroupId,
    tornOutTabId,
    ungroupedTabPointerDown: handleUngroupedTabPointerDown,
  })
  const pinnedGroupRowDragHandlers = useMemo<typeof sidebarRowDragHandlers>(() => ({
    ...sidebarRowDragHandlers,
    groupHeaderPointerDown: (event) => {
      event.stopPropagation()
    },
  }), [sidebarRowDragHandlers])
  return (
    <aside
      className="tabs-sidebar"
      data-collapsed={collapsed ? 'true' : 'false'}
      data-resizing={isResizingSidebar ? 'true' : 'false'}
      data-tab-dragging={isTabDragInProgress ? 'true' : 'false'}
      aria-hidden={collapsed}
      style={{
        '--tabs-sidebar-width': collapsed ? '0px' : `${sidebarWidth}px`,
      } as SidebarStyle}
    >
      <TabsSidebarHeader
        activeTabId={activeTabId}
        collapsed={collapsed}
        onPopoverPreviewTab={setPopoverPreviewTabId}
        onSelectTab={setActiveTab}
        sidebarWidth={sidebarWidth}
        tabs={tabs}
      />

      <div className="tabs-sidebar__scroll-area">
        <TabsSidebarPinnedSection
          activeCellId={activeCellId}
          activeTabId={activeTabId}
          actions={sidebarRowActions}
          collapseSingleDraggedOut={shouldCollapseSinglePinnedDragOut}
          draggedOutTabId={draggedOutPinnedTabId}
          draggingTabId={draggingTabId}
          isDropTargetActive={pinnedDropTargetActive}
          isTabDragInProgress={isTabDragInProgress}
          onPinnedTabPointerDown={handlePinnedTabPointerDown}
          pinnedEntries={pinnedTabSlotEntries}
          popoverPreviewTabId={popoverPreviewTabId}
          previewInsertionIndex={pinnedDropPreviewIndex}
          refs={pinnedSectionRefs}
          reorderingTabId={reorderingTabId}
          sectionRef={setPinnedSectionElement}
          tabById={tabById}
          tornOutTabId={tornOutTabId}
        />

        {pinnedGroupRows.length > 0 ? (
          <ul
            ref={setPinnedGroupsSectionRefs}
            className="tabs-sidebar__pinned-groups-section"
            data-pending-drop={
              pendingGroupDrop?.targetGroupId &&
              pinnedTabGroups.some((group) => group.id === pendingGroupDrop.targetGroupId)
                ? 'true'
                : 'false'
            }
          >
            <TabsSidebarRows
              actions={sidebarRowActions}
              dragHandlers={pinnedGroupRowDragHandlers}
              hoverInsertionState={null}
              hoverPhantomSlotHeight={hoverPhantomSlotHeight}
              refs={sidebarRowRefs}
              renderRows={pinnedGroupRows}
              state={sidebarRowState}
            />
          </ul>
        ) : null}

        <ul ref={stripRef} className="tabs-sidebar__list">
          <TabsSidebarRows
            actions={sidebarRowActions}
            dragHandlers={sidebarRowDragHandlers}
            hoverInsertionState={hoverInsertionState}
            hoverPhantomSlotHeight={hoverPhantomSlotHeight}
            refs={sidebarRowRefs}
            renderRows={renderRows}
            state={sidebarRowState}
          />
        </ul>

        <TabsSidebarFooter footerRef={footerRef} onNewTab={handleNewTab} />
      </div>

      <TabsSidebarDragGhost
        activeCellId={activeCellId}
        activeTabId={activeTabId}
        dragGhost={rendererDragGhost}
        tabById={tabById}
      />

      <TabsSidebarResizeHandle
        collapsed={collapsed}
        onResizePointerDown={handleResizePointerDown}
        onResetWidth={setSidebarWidth}
        sidebarWidth={sidebarWidth}
      />
    </aside>
  )
}
