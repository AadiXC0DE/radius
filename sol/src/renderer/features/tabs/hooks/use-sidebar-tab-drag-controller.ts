import { useCallback, useRef, type PointerEvent as ReactPointerEvent, type RefObject } from 'react'
import { flushSync } from 'react-dom'

import {
  createPressedSidebarTabDragSession,
  type SidebarTabDragSession,
} from '@renderer/features/tabs/lib/sidebar-drag-sessions'
import { buildSidebarDragSourceGroupPlaceholder } from '@renderer/features/tabs/lib/sidebar-drag-source-placeholder'
import type { TabSlotEntry } from '@renderer/features/tabs/lib/sidebar-tab-slot-entries'
import {
  getScreenPointFromPointer,
  getScreenRect,
} from '@renderer/features/tabs/lib/sidebar-screen-geometry'
import type { TabGroup } from '@renderer/features/tabs/groups/tab-groups'
import type { BrowserTab } from '@renderer/features/tabs/hooks/use-contentview-runtime'

type SidebarTabHoverController = {
  hide: () => void
}

type UseSidebarTabDragControllerOptions = {
  createSidebarDragPreviewSnapshot: (
    tabId: number,
    shape: 'normal',
    rect: { height: number; width: number },
  ) => Promise<string | undefined>
  normalTabHeight: number
  onBeforeDragStart: () => void
  primeTabTearOutPreview: () => Promise<void>
  readNormalSidebarSlotScreenRect: (top?: number) => { x: number; y: number; width: number; height: number } | null
  setActiveTab: (tabId: number) => Promise<void>
  tabElementRefs: RefObject<Map<number, HTMLElement>>
  tabHoverCard: SidebarTabHoverController
  tabs: readonly BrowserTab[]
}

export function useSidebarTabDragController({
  createSidebarDragPreviewSnapshot,
  normalTabHeight,
  onBeforeDragStart,
  primeTabTearOutPreview,
  readNormalSidebarSlotScreenRect,
  setActiveTab,
  tabElementRefs,
  tabHoverCard,
  tabs,
}: UseSidebarTabDragControllerOptions) {
  const dragSessionRef = useRef<SidebarTabDragSession | null>(null)
  const selectTabSynchronously = useCallback(
    (tabId: number) => {
      flushSync(() => {
        void setActiveTab(tabId)
      })
    },
    [setActiveTab],
  )

  const handleGroupTabPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>, group: TabGroup, entry: TabSlotEntry) => {
      if (event.button !== 0) return
      tabHoverCard.hide()
      const tab = entry.tab
      selectTabSynchronously(tab.tabId)
      const tabElement = tabElementRefs.current.get(tab.tabId) ?? null
      const tabRect =
        tabElement?.getBoundingClientRect() ??
        event.currentTarget.getBoundingClientRect()
      const sourceGroupPlaceholder = buildSidebarDragSourceGroupPlaceholder({
        group,
        leaves: entry.leaves,
        tab,
        tabs,
      })
      onBeforeDragStart()
      dragSessionRef.current = createPressedSidebarTabDragSession({
        latestScreenPoint: getScreenPointFromPointer(event),
        pointerId: event.pointerId,
        sourceGroupId: group.id,
        sourceGroupPlaceholder,
        sourceSlotEntry: entry,
        sourceTabOrderIndex: sourceGroupPlaceholder.tabOrderIndex,
        startX: event.clientX,
        startY: event.clientY,
        tabId: tab.tabId,
        tabRect,
      })
      const normalPreviewRect = readNormalSidebarSlotScreenRect(getScreenRect(tabRect).y)
      void createSidebarDragPreviewSnapshot(
        tab.tabId,
        'normal',
        normalPreviewRect ?? {
          height: normalTabHeight,
          width: tabRect.width,
        },
      )
        .then((tabSnapshotDataUrl) => {
          const currentDrag = dragSessionRef.current
          if (!currentDrag || currentDrag.pointerId !== event.pointerId || currentDrag.tabId !== tab.tabId) {
            return
          }
          currentDrag.normalSnapshotDataUrl = tabSnapshotDataUrl
        })
        .catch(() => {})
      void primeTabTearOutPreview()
    },
    [
      createSidebarDragPreviewSnapshot,
      normalTabHeight,
      onBeforeDragStart,
      primeTabTearOutPreview,
      readNormalSidebarSlotScreenRect,
      selectTabSynchronously,
      tabElementRefs,
      tabHoverCard,
      tabs,
    ],
  )

  const handleUngroupedTabPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>, entry: TabSlotEntry) => {
      if (event.button !== 0) return
      tabHoverCard.hide()
      const tab = entry.tab
      selectTabSynchronously(tab.tabId)
      const tabElement = tabElementRefs.current.get(tab.tabId) ?? null
      const tabRect =
        tabElement?.getBoundingClientRect() ??
        event.currentTarget.getBoundingClientRect()
      onBeforeDragStart()
      dragSessionRef.current = createPressedSidebarTabDragSession({
        latestScreenPoint: getScreenPointFromPointer(event),
        pointerId: event.pointerId,
        sourceGroupId: null,
        sourceSlotEntry: entry,
        sourceTabOrderIndex: Math.max(
          0,
          tabs.findIndex((candidate) => candidate.tabId === tab.tabId),
        ),
        startX: event.clientX,
        startY: event.clientY,
        sourcePinned: false,
        tabId: tab.tabId,
        tabRect,
      })
      void primeTabTearOutPreview()
    },
    [
      primeTabTearOutPreview,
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
      selectTabSynchronously(tab.tabId)
      const tabElement = tabElementRefs.current.get(tab.tabId) ?? null
      const tabRect =
        tabElement?.getBoundingClientRect() ??
        event.currentTarget.getBoundingClientRect()
      onBeforeDragStart()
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
      void primeTabTearOutPreview()
    },
    [
      primeTabTearOutPreview,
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
