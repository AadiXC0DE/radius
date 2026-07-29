import { useCallback, useRef, type PointerEvent as ReactPointerEvent, type RefObject } from 'react'
import { flushSync } from 'react-dom'

import {
  createPressedSidebarTabDragSession,
  type SidebarTabDragSession,
} from '@renderer/features/tabs/lib/sidebar-drag-sessions'
import { buildSidebarDragSourceGroupPlaceholder } from '@renderer/features/tabs/lib/sidebar-drag-source-placeholder'
import { beginSidebarDragPerformanceSession } from '@renderer/features/tabs/lib/sidebar-drag-performance'
import {
  narrowSidebarTabSlotEntryToLeaves,
  type TabSlotEntry,
} from '@renderer/features/tabs/lib/sidebar-tab-slot-entries'
import {
  getScreenPointFromPointer,
  getScreenRect,
} from '@renderer/features/tabs/lib/sidebar-screen-geometry'
import type { SidebarSourceGroupPlaceholder } from '@renderer/features/tabs/lib/sidebar-layout-model'
import type { TabGroup } from '@renderer/features/tabs/groups/tab-groups'
import type {
  BrowserTab,
  BrowserTabSelectionOptions,
} from '@renderer/features/tabs/hooks/use-contentview-runtime'
import { logSidebarDragDebug } from '@renderer/features/tabs/lib/sidebar-drag-debug-log'

type SidebarTabHoverController = {
  hide: () => void
}

function summarizeDomRect(rect: DOMRect) {
  return {
    bottom: Math.round(rect.bottom),
    height: Math.round(rect.height),
    left: Math.round(rect.left),
    right: Math.round(rect.right),
    top: Math.round(rect.top),
    width: Math.round(rect.width),
  }
}

function rectContainsPointer(rect: DOMRect, pointer: { x: number; y: number }) {
  return (
    pointer.x >= rect.left &&
    pointer.x <= rect.right &&
    pointer.y >= rect.top &&
    pointer.y <= rect.bottom
  )
}

function readPointerDownTabRect(
  event: ReactPointerEvent<HTMLElement>,
  tabElement: HTMLElement | null,
) {
  const pointer = { x: event.clientX, y: event.clientY }
  const tabElementRect = tabElement?.getBoundingClientRect() ?? null
  if (tabElementRect && rectContainsPointer(tabElementRect, pointer)) {
    return tabElementRect
  }
  return event.currentTarget.getBoundingClientRect()
}

type UseSidebarTabDragControllerOptions = {
  createSidebarDragPreviewSnapshot: (
    tabId: number,
    shape: 'normal',
    rect: { height: number; width: number },
  ) => Promise<string | undefined>
  normalTabHeight: number
  onBeforeDragStart: (options: {
    activeDrag: {
      draggedTabIds: readonly number[]
      sourceGroupId: string | null
    }
    dragSourceGroupPlaceholder?: SidebarSourceGroupPlaceholder | null
  }) => void
  readNormalSidebarSlotScreenRect: (top?: number) => { x: number; y: number; width: number; height: number } | null
  setActiveTab: (tabId: number, options?: BrowserTabSelectionOptions) => Promise<void>
  tabElementRefs: RefObject<Map<number, HTMLElement>>
  tabHoverCard: SidebarTabHoverController
  tabs: readonly BrowserTab[]
}

type SidebarTabPointerDownOptions = {
  draggedTabIds?: readonly number[]
  dragTabId?: number
  selectTab?: {
    options?: BrowserTabSelectionOptions
    tabId: number
  }
}

export function useSidebarTabDragController({
  createSidebarDragPreviewSnapshot,
  normalTabHeight,
  onBeforeDragStart,
  readNormalSidebarSlotScreenRect,
  setActiveTab,
  tabElementRefs,
  tabHoverCard,
  tabs,
}: UseSidebarTabDragControllerOptions) {
  const dragSessionRef = useRef<SidebarTabDragSession | null>(null)
  const selectTabSynchronously = useCallback(
    (tabId: number, options?: BrowserTabSelectionOptions) => {
      flushSync(() => {
        void setActiveTab(tabId, options)
      })
    },
    [setActiveTab],
  )

  const handleGroupTabPointerDown = useCallback(
    (
      event: ReactPointerEvent<HTMLElement>,
      group: TabGroup,
      entry: TabSlotEntry,
      options: SidebarTabPointerDownOptions = {},
    ) => {
      if (event.button !== 0) return
      tabHoverCard.hide()
      const tab = entry.tab
      const dragTabId = options.dragTabId ?? options.selectTab?.tabId ?? tab.tabId
      const dragTab = tabs.find((candidate) => candidate.tabId === dragTabId) ?? tab
      const draggedTabIds = options.draggedTabIds ?? entry.leaves.map((leaf) => leaf.tabId)
      const draggedTabIdSet = new Set(draggedTabIds)
      const draggedLeaves = entry.leaves.filter((leaf) => draggedTabIdSet.has(leaf.tabId))
      const selection = options.selectTab ?? { tabId: dragTab.tabId }
      const tabElement = tabElementRefs.current.get(dragTab.tabId) ?? tabElementRefs.current.get(tab.tabId) ?? null
      const tabRect = readPointerDownTabRect(event, tabElement)
      selectTabSynchronously(selection.tabId, selection.options)
      const sourceGroupPlaceholder = buildSidebarDragSourceGroupPlaceholder({
        group,
        leaves: draggedLeaves.length > 0 ? draggedLeaves : entry.leaves,
        tab: dragTab,
        tabs,
      })
      // A partial-leaf drag (one leaf grabbed out of a split row) drags only
      // the grabbed leaves: the ghost and native snapshot must render the
      // dragged leaves, not the whole split entry.
      const dragSourceSlotEntry = narrowSidebarTabSlotEntryToLeaves(
        entry,
        draggedTabIds,
        new Map(tabs.map((candidate) => [candidate.tabId, candidate])),
      )
      onBeforeDragStart({
        activeDrag: {
          draggedTabIds,
          sourceGroupId: group.id,
        },
        dragSourceGroupPlaceholder: sourceGroupPlaceholder,
      })
      logSidebarDragDebug('drag-start:group-tab', {
        entryLeaves: entry.leaves.map((leaf) => leaf.tabId),
        pointer: { x: event.clientX, y: event.clientY },
        sourceGroupId: group.id,
        sourceGroupTabIds: group.tabIds,
        sourcePlaceholder: {
          tabOrderIndex: sourceGroupPlaceholder.tabOrderIndex,
          draggedTabIds: sourceGroupPlaceholder.draggedTabIds,
        },
        tabElementFound: Boolean(tabElement),
        tabId: dragTab.tabId,
        selectedTabId: selection.tabId,
        tabIndexInTabs: tabs.findIndex((candidate) => candidate.tabId === dragTab.tabId),
        tabRect: summarizeDomRect(tabRect),
        totalTabs: tabs.length,
      })
      dragSessionRef.current = createPressedSidebarTabDragSession({
        draggedTabIds,
        latestScreenPoint: getScreenPointFromPointer(event),
        pointerId: event.pointerId,
        sourceGroupId: group.id,
        sourceGroupPlaceholder,
        sourceSlotEntry: dragSourceSlotEntry,
        sourceTabOrderIndex: sourceGroupPlaceholder.tabOrderIndex,
        startX: event.clientX,
        startY: event.clientY,
        tabId: dragTab.tabId,
        tabRect,
      })
      beginSidebarDragPerformanceSession('tab')
      const normalPreviewRect = readNormalSidebarSlotScreenRect(getScreenRect(tabRect).y)
      void createSidebarDragPreviewSnapshot(
        dragTab.tabId,
        'normal',
        normalPreviewRect ?? {
          height: normalTabHeight,
          width: tabRect.width,
        },
      )
        .then((tabSnapshotDataUrl) => {
          const currentDrag = dragSessionRef.current
          if (!currentDrag || currentDrag.pointerId !== event.pointerId || currentDrag.tabId !== dragTab.tabId) {
            return
          }
          currentDrag.normalSnapshotDataUrl = tabSnapshotDataUrl
        })
        .catch(() => {})
    },
    [
      createSidebarDragPreviewSnapshot,
      normalTabHeight,
      onBeforeDragStart,
      readNormalSidebarSlotScreenRect,
      selectTabSynchronously,
      tabElementRefs,
      tabHoverCard,
      tabs,
    ],
  )

  const handleUngroupedTabPointerDown = useCallback(
    (
      event: ReactPointerEvent<HTMLElement>,
      entry: TabSlotEntry,
      options: SidebarTabPointerDownOptions = {},
    ) => {
      if (event.button !== 0) return
      tabHoverCard.hide()
      const tab = entry.tab
      const dragTabId = options.dragTabId ?? options.selectTab?.tabId ?? tab.tabId
      const dragTab = tabs.find((candidate) => candidate.tabId === dragTabId) ?? tab
      const draggedTabIds = options.draggedTabIds ?? entry.leaves.map((leaf) => leaf.tabId)
      const selection = options.selectTab ?? { tabId: dragTab.tabId }
      const tabElement = tabElementRefs.current.get(dragTab.tabId) ?? tabElementRefs.current.get(tab.tabId) ?? null
      const tabRect = readPointerDownTabRect(event, tabElement)
      selectTabSynchronously(selection.tabId, selection.options)
      // See handleGroupTabPointerDown: partial-leaf drags must not present
      // the whole split entry as the dragged block.
      const dragSourceSlotEntry = narrowSidebarTabSlotEntryToLeaves(
        entry,
        draggedTabIds,
        new Map(tabs.map((candidate) => [candidate.tabId, candidate])),
      )
      onBeforeDragStart({
        activeDrag: {
          draggedTabIds,
          sourceGroupId: null,
        },
      })
      logSidebarDragDebug('drag-start:ungrouped-tab', {
        entryLeaves: entry.leaves.map((leaf) => leaf.tabId),
        pointer: { x: event.clientX, y: event.clientY },
        sourceOrderIndex: Math.max(
          0,
          tabs.findIndex((candidate) => candidate.tabId === dragTab.tabId),
        ),
        tabElementFound: Boolean(tabElement),
        tabId: dragTab.tabId,
        selectedTabId: selection.tabId,
        tabIndexInTabs: tabs.findIndex((candidate) => candidate.tabId === dragTab.tabId),
        tabRect: summarizeDomRect(tabRect),
        totalTabs: tabs.length,
      })
      dragSessionRef.current = createPressedSidebarTabDragSession({
        draggedTabIds,
        latestScreenPoint: getScreenPointFromPointer(event),
        pointerId: event.pointerId,
        sourceGroupId: null,
        sourceSlotEntry: dragSourceSlotEntry,
        sourceTabOrderIndex: Math.max(
          0,
          tabs.findIndex((candidate) => candidate.tabId === dragTab.tabId),
        ),
        startX: event.clientX,
        startY: event.clientY,
        sourcePinned: false,
        tabId: dragTab.tabId,
        tabRect,
      })
      beginSidebarDragPerformanceSession('tab')
    },
    [
      onBeforeDragStart,
      selectTabSynchronously,
      tabs,
      tabElementRefs,
      tabHoverCard,
    ],
  )

  const handlePinnedTabPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>, entry: TabSlotEntry) => {
      if (event.button !== 0) return
      tabHoverCard.hide()
      const tab = entry.tab
      const tabElement = tabElementRefs.current.get(tab.tabId) ?? null
      const tabRect = readPointerDownTabRect(event, tabElement)
      selectTabSynchronously(tab.tabId)
      onBeforeDragStart({
        activeDrag: {
          draggedTabIds: entry.leaves.map((leaf) => leaf.tabId),
          sourceGroupId: null,
        },
      })
      logSidebarDragDebug('drag-start:pinned-tab', {
        entryLeaves: entry.leaves.map((leaf) => leaf.tabId),
        pointer: { x: event.clientX, y: event.clientY },
        sourcePinned: true,
        tabElementFound: Boolean(tabElement),
        tabId: tab.tabId,
        tabRect: summarizeDomRect(tabRect),
      })
      dragSessionRef.current = createPressedSidebarTabDragSession({
        latestScreenPoint: getScreenPointFromPointer(event),
        pointerId: event.pointerId,
        sourceGroupId: null,
        sourcePinned: true,
        sourceSlotEntry: entry,
        startX: event.clientX,
        startY: event.clientY,
        tabId: tab.tabId,
        tabRect,
      })
      beginSidebarDragPerformanceSession('tab')
    },
    [
      onBeforeDragStart,
      selectTabSynchronously,
      tabElementRefs,
      tabHoverCard,
    ],
  )

  return {
    dragSessionRef,
    handleGroupTabPointerDown,
    handlePinnedTabPointerDown,
    handleUngroupedTabPointerDown,
  }
}
