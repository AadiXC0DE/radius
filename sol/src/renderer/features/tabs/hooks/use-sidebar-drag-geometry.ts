import { useCallback, useEffect, useRef, type RefObject } from 'react'

import type { BrowserTab } from '@renderer/features/tabs/hooks/use-contentview-runtime'
import {
  SIDEBAR_LAYOUT_METRICS,
  sidebarSlotKey as getSidebarSlotKey,
  sidebarSlotTabIds as getSidebarSlotTabIds,
} from '@renderer/features/tabs/lib/sidebar-layout-model'
import type { SidebarPendingGroupDropProjection } from '@renderer/features/tabs/lib/sidebar-pending-group-drop'
import {
  getScreenRect,
  readSidebarRowLayoutRect,
  type SidebarScreenRect,
} from '@renderer/features/tabs/lib/sidebar-screen-geometry'
import { setRefMapValue } from '@renderer/features/tabs/lib/sidebar-ref-map'
import type { TabSlotEntry } from '@renderer/features/tabs/lib/sidebar-tab-slot-entries'
import {
  resolveSidebarSlotDropTarget,
  type SidebarTabGroupSlot,
  type TabGroup,
} from '@renderer/features/tabs/groups/tab-groups'
import type { TabSlotView } from '@renderer/features/tabs/lib/tab-slots'

type SidebarDragGeometryCache = {
  groupRects: Map<string, SidebarScreenRect & { tabsY: number }>
  listRect: Pick<SidebarScreenRect, 'width' | 'x' | 'y'> | null
}

type SidebarDragFrameGeometryCache = {
  rafId: number | null
  stableGroupBottoms: Map<string, number | null>
  stableGroupTops: Map<string, number | null>
  stableSlotRects: Map<string, DOMRect | null>
  slotRects: Map<string, DOMRect | null>
}

type SidebarDragItem = {
  id: string
  kind: 'group' | 'tab-slot'
  tabIds: number[]
}

function readStableElementClientRect(element: HTMLElement): DOMRect {
  const layoutRect = readSidebarRowLayoutRect(element)
  const measuredRect = element.getBoundingClientRect()
  const width = element.offsetWidth || measuredRect.width
  const height = element.offsetHeight || measuredRect.height
  return {
    ...measuredRect,
    bottom: layoutRect.top + height,
    height,
    left: layoutRect.left,
    right: layoutRect.left + width,
    top: layoutRect.top,
    width,
    x: layoutRect.left,
    y: layoutRect.top,
  } as DOMRect
}

function getStableScreenRect(element: HTMLElement): SidebarScreenRect {
  const rect = readStableElementClientRect(element)
  return {
    height: Math.round(rect.height),
    width: Math.round(rect.width),
    x: Math.round(window.screenX + rect.left),
    y: Math.round(window.screenY + rect.top),
  }
}

type UseSidebarDragGeometryOptions = {
  hoverInsertionState: unknown
  pendingGroupDrop: SidebarPendingGroupDropProjection | null
  pendingGroupDropRef: RefObject<SidebarPendingGroupDropProjection | null>
  pinnedGroupSidebarSlots?: readonly SidebarTabGroupSlot<TabSlotEntry>[]
  sidebarSlots: readonly SidebarTabGroupSlot<TabSlotEntry>[]
  sidebarWidth: number
  tabGroupIdByTabIdRef: RefObject<Map<number, string | null>>
  tabGroups: readonly TabGroup[]
  tabs: readonly BrowserTab[]
  tabSlotEntries: readonly TabSlotEntry[]
  tabSlots: readonly TabSlotView[]
  tornOutGroupId: string | null
  tornOutTabId: number | null
}

export function useSidebarDragGeometry({
  hoverInsertionState,
  pendingGroupDrop,
  pendingGroupDropRef,
  pinnedGroupSidebarSlots = [],
  sidebarSlots,
  sidebarWidth,
  tabGroupIdByTabIdRef,
  tabGroups,
  tabs,
  tabSlotEntries,
  tabSlots,
  tornOutGroupId,
  tornOutTabId,
}: UseSidebarDragGeometryOptions) {
  const stripRef = useRef<HTMLUListElement>(null)
  const tabElementRefs = useRef(new Map<number, HTMLElement>())
  const sidebarRowElementRefs = useRef(new Map<string, HTMLElement>())
  const sidebarItemElementRefs = useRef(new Map<string, HTMLElement>())
  const sidebarSlotElementRefs = useRef(new Map<string, HTMLElement>())
  const sidebarSlotsRef = useRef<SidebarTabGroupSlot<TabSlotEntry>[]>([])
  const allSidebarSlotsRef = useRef<SidebarTabGroupSlot<TabSlotEntry>[]>([])
  const pinnedGroupSidebarSlotsRef = useRef<SidebarTabGroupSlot<TabSlotEntry>[]>([])
  const tabSlotEntriesRef = useRef<TabSlotEntry[]>([])
  const sidebarDragGeometryRef = useRef<SidebarDragGeometryCache>({
    groupRects: new Map(),
    listRect: null,
  })
  const sidebarDragFrameGeometryRef = useRef<SidebarDragFrameGeometryCache>({
    rafId: null,
    stableGroupBottoms: new Map(),
    stableGroupTops: new Map(),
    stableSlotRects: new Map(),
    slotRects: new Map(),
  })
  const publishTabsRef = useRef(tabs)

  sidebarSlotsRef.current = [...sidebarSlots]
  pinnedGroupSidebarSlotsRef.current = [...pinnedGroupSidebarSlots]
  allSidebarSlotsRef.current = [...pinnedGroupSidebarSlots, ...sidebarSlots]
  tabSlotEntriesRef.current = [...tabSlotEntries]
  publishTabsRef.current = tabs

  const setTabElementRef = useCallback((tabId: number, element: HTMLElement | null) => {
    setRefMapValue(tabElementRefs.current, tabId, element)
  }, [])
  const setSidebarRowElementRef = useCallback((rowId: string, element: HTMLElement | null) => {
    setRefMapValue(sidebarRowElementRefs.current, rowId, element)
  }, [])
  const setSidebarItemElementRef = useCallback((itemId: string, element: HTMLElement | null) => {
    setRefMapValue(sidebarItemElementRefs.current, itemId, element)
  }, [])
  const setSidebarSlotElementRef = useCallback((slotId: string, element: HTMLElement | null) => {
    setRefMapValue(sidebarSlotElementRefs.current, slotId, element)
  }, [])

  const clearSidebarDragFrameGeometry = useCallback(() => {
    const frameCache = sidebarDragFrameGeometryRef.current
    frameCache.rafId = null
    frameCache.slotRects.clear()
    frameCache.stableSlotRects.clear()
    frameCache.stableGroupTops.clear()
    frameCache.stableGroupBottoms.clear()
  }, [])

  const scheduleSidebarDragFrameGeometryClear = useCallback(() => {
    const frameCache = sidebarDragFrameGeometryRef.current
    if (frameCache.rafId !== null) return
    frameCache.rafId = window.requestAnimationFrame(clearSidebarDragFrameGeometry)
  }, [clearSidebarDragFrameGeometry])

  const readCachedSlotClientRect = useCallback((key: string): DOMRect | null => {
    const frameCache = sidebarDragFrameGeometryRef.current
    if (frameCache.slotRects.has(key)) {
      return frameCache.slotRects.get(key) ?? null
    }
    scheduleSidebarDragFrameGeometryClear()
    const element = sidebarSlotElementRefs.current.get(key)
    const rect = element?.getBoundingClientRect() ?? null
    frameCache.slotRects.set(key, rect)
    return rect
  }, [scheduleSidebarDragFrameGeometryClear])

  const readCachedStableSlotClientRect = useCallback((key: string): DOMRect | null => {
    const frameCache = sidebarDragFrameGeometryRef.current
    if (frameCache.stableSlotRects.has(key)) {
      return frameCache.stableSlotRects.get(key) ?? null
    }
    scheduleSidebarDragFrameGeometryClear()
    const element = sidebarSlotElementRefs.current.get(key)
    const rect = element ? readStableElementClientRect(element) : null
    frameCache.stableSlotRects.set(key, rect)
    return rect
  }, [scheduleSidebarDragFrameGeometryClear])

  const refreshSidebarDragGeometry = useCallback(() => {
    const listClientRect = stripRef.current?.getBoundingClientRect() ?? null
    const listRect = listClientRect ? getScreenRect(listClientRect) : null
    const groupRects: SidebarDragGeometryCache['groupRects'] = new Map()
    for (const slot of allSidebarSlotsRef.current) {
      if (slot.kind !== 'group-title-slot') continue
      const titleElement = sidebarSlotElementRefs.current.get(`group-title:${slot.group.id}`)
      if (!titleElement) continue
      const titleRect = getStableScreenRect(titleElement)
      const tabRects: SidebarScreenRect[] = []
      for (const entry of slot.tabs) {
        const element = sidebarSlotElementRefs.current.get(`tab-slot:${entry.slotId}`) ?? null
        if (element) {
          tabRects.push(getStableScreenRect(element))
        }
      }
      const allRects = [titleRect, ...tabRects]
      const left = Math.min(...allRects.map((rect) => rect.x))
      const top = Math.min(...allRects.map((rect) => rect.y))
      const right = Math.max(...allRects.map((rect) => rect.x + rect.width))
      const bottom = Math.max(...allRects.map((rect) => rect.y + rect.height))
      const tabsY = tabRects[0]?.y ?? titleRect.y + titleRect.height + SIDEBAR_LAYOUT_METRICS.groupedRowGap
      groupRects.set(slot.group.id, {
        height: bottom - top,
        tabsY,
        width: right - left,
        x: left,
        y: top,
      })
    }
    sidebarDragGeometryRef.current = {
      groupRects,
      listRect,
    }
  }, [])

  const publishLayoutNow = useCallback(() => {
    const strip = stripRef.current
    if (!strip) return
    const stripRect = strip.getBoundingClientRect()
    const tabBarRect = getScreenRect(stripRect)
    const slots: Array<{ tabId: number; rect: ReturnType<typeof getScreenRect> }> = []
    for (const tab of publishTabsRef.current) {
      const element = tabElementRefs.current.get(tab.tabId)
      if (!element) continue
      const rect = element.getBoundingClientRect()
      if (rect.height < 4) continue
      slots.push({ tabId: tab.tabId, rect: getScreenRect(rect) })
    }
    window.browserShell.publishTearOutTargetBarLayout({
      tabBarRect,
      slots,
      orientation: 'vertical',
    })
  }, [])

  useEffect(() => {
    const strip = stripRef.current
    if (!strip) return
    const frameCache = sidebarDragFrameGeometryRef.current
    const updateLayoutCaches = () => {
      publishLayoutNow()
      refreshSidebarDragGeometry()
    }
    updateLayoutCaches()
    const ro = new ResizeObserver(updateLayoutCaches)
    ro.observe(strip)
    window.addEventListener('resize', updateLayoutCaches)
    let lastScreenX = window.screenX
    let lastScreenY = window.screenY
    const pollIntervalId = window.setInterval(() => {
      if (window.screenX !== lastScreenX || window.screenY !== lastScreenY) {
        lastScreenX = window.screenX
        lastScreenY = window.screenY
        updateLayoutCaches()
      }
    }, 200)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', updateLayoutCaches)
      window.clearInterval(pollIntervalId)
      if (frameCache.rafId !== null) {
        window.cancelAnimationFrame(frameCache.rafId)
        frameCache.rafId = null
      }
    }
  }, [publishLayoutNow, refreshSidebarDragGeometry])

  useEffect(() => {
    publishLayoutNow()
    window.requestAnimationFrame(refreshSidebarDragGeometry)
  }, [
    hoverInsertionState,
    pendingGroupDrop,
    publishLayoutNow,
    refreshSidebarDragGeometry,
    sidebarWidth,
    tabGroups,
    tabs,
    tornOutGroupId,
    tornOutTabId,
  ])

  const readDraggedTabSlotScreenRect = useCallback(
    (tabId: number): { x: number; y: number; width: number; height: number } | null => {
      const element = tabElementRefs.current.get(tabId)
      if (!element) return null
      const rect = element.getBoundingClientRect()
      return getScreenRect(rect)
    },
    [],
  )

  const readGroupedDropSlotScreenRect = useCallback(
    (
      groupId: string,
      slotIndex = 0,
    ): { x: number; y: number; width: number; height: number } | null => {
      const groupRect = sidebarDragGeometryRef.current.groupRects.get(groupId)
      if (!groupRect) return null
      return {
        x: Math.round(groupRect.x + SIDEBAR_LAYOUT_METRICS.groupedLeftInset),
        y: Math.round(
          groupRect.tabsY +
          slotIndex * (SIDEBAR_LAYOUT_METRICS.groupedHeight + SIDEBAR_LAYOUT_METRICS.groupedRowGap),
        ),
        width: Math.round(Math.max(
          1,
          groupRect.width - SIDEBAR_LAYOUT_METRICS.groupedLeftInset - SIDEBAR_LAYOUT_METRICS.groupedRightInset,
        )),
        height: SIDEBAR_LAYOUT_METRICS.groupedHeight,
      }
    },
    [],
  )

  const readNormalSidebarSlotScreenRect = useCallback(
    (top?: number): { x: number; y: number; width: number; height: number } | null => {
      const listRect = sidebarDragGeometryRef.current.listRect
      if (!listRect) return null
      return {
        x: Math.round(listRect.x + SIDEBAR_LAYOUT_METRICS.groupListPaddingX),
        y: Math.round(top ?? listRect.y),
        width: Math.round(Math.max(1, listRect.width - SIDEBAR_LAYOUT_METRICS.groupListPaddingX * 2)),
        height: SIDEBAR_LAYOUT_METRICS.normalHeight,
      }
    },
    [],
  )

  const readStableDraggedTabSlotScreenRect = useCallback(
    (tabId: number): { x: number; y: number; width: number; height: number } | null => {
      const liveRect = readDraggedTabSlotScreenRect(tabId)
      const groupId = tabGroupIdByTabIdRef.current.get(tabId) ?? null
      const stableRect = groupId
        ? readGroupedDropSlotScreenRect(
          groupId,
          Math.max(
            0,
            tabGroups.find((group) => group.id === groupId)?.tabIds.filter((candidate) => candidate !== tabId).length ?? 0,
          ),
        )
        : readNormalSidebarSlotScreenRect(liveRect?.y)
      return stableRect ?? liveRect
    },
    [readDraggedTabSlotScreenRect, readGroupedDropSlotScreenRect, readNormalSidebarSlotScreenRect, tabGroupIdByTabIdRef, tabGroups],
  )

  const readDragPreviewTargetScreenRect = useCallback(
    (tabId: number): { x: number; y: number; width: number; height: number } | null => {
      const pending = pendingGroupDropRef.current
      if (pending?.tabId !== tabId) {
        return readStableDraggedTabSlotScreenRect(tabId)
      }
      if (pending.targetGroupId) {
        return (
          pending.targetGroupTabIndex !== null
            ? readGroupedDropSlotScreenRect(pending.targetGroupId, pending.targetGroupTabIndex)
            : null
        ) ?? pending.targetRect ?? readGroupedDropSlotScreenRect(pending.targetGroupId)
      }

      const liveRect = readDraggedTabSlotScreenRect(tabId)
      return pending.targetRect ?? readNormalSidebarSlotScreenRect(liveRect?.y) ?? liveRect
    },
    [pendingGroupDropRef, readDraggedTabSlotScreenRect, readGroupedDropSlotScreenRect, readNormalSidebarSlotScreenRect, readStableDraggedTabSlotScreenRect],
  )

  const sidebarSlotKey = useCallback((slot: SidebarTabGroupSlot<TabSlotEntry>): string => {
    return getSidebarSlotKey(slot)
  }, [])

  const sidebarSlotTabIds = useCallback(
    (
      slot: SidebarTabGroupSlot<TabSlotEntry>,
      allowedCollapsedGroupId: string | null = null,
    ): number[] => {
      return getSidebarSlotTabIds(
        slot,
        (entry) => entry.leaves.map((leaf) => leaf.tabId),
        allowedCollapsedGroupId,
      )
    },
    [],
  )

  const findCollapsedGroupTitleAtPointer = useCallback(
    (pointerClientY: number): string | null => {
      for (const slot of sidebarSlotsRef.current) {
        if (slot.kind !== 'group-title-slot' || !slot.group.collapsed) continue
        const element = sidebarSlotElementRefs.current.get(sidebarSlotKey(slot))
        if (!element) continue
        const rect = element.getBoundingClientRect()
        if (pointerClientY >= rect.top && pointerClientY <= rect.bottom) {
          return slot.group.id
        }
      }
      return null
    },
    [sidebarSlotKey],
  )

  const computeSidebarSlotDropTarget = useCallback(
    (
      pointerClientY: number,
      draggedTabIds: readonly number[],
      options: {
        allowedCollapsedGroupId?: string | null
        bottomExitGroupId?: string | null
        bottomExitBufferPx: number
        draggedSlotBoundaryOffsetPx: number
        groupTitleTopEntryInsetPx: number
      },
    ) => {
      const allowedCollapsedGroupId = options.allowedCollapsedGroupId ?? null
      return resolveSidebarSlotDropTarget(
        sidebarSlotsRef.current,
        draggedTabIds,
        pointerClientY,
        options.bottomExitBufferPx,
        (slot) => sidebarSlotTabIds(slot, allowedCollapsedGroupId),
        (slot) => {
          const key = sidebarSlotKey(slot)
          return readCachedSlotClientRect(key)
        },
        {
          bottomExitGroupId: options.bottomExitGroupId ?? null,
          canDropOnGroupTitle: (slot) =>
            !slot.group.collapsed || slot.group.id === allowedCollapsedGroupId,
          draggedSlotBoundaryOffsetPx: options.draggedSlotBoundaryOffsetPx,
          groupTitleTopEntryInsetPx: options.groupTitleTopEntryInsetPx,
        },
      )
    },
    [readCachedSlotClientRect, sidebarSlotKey, sidebarSlotTabIds],
  )

  const readGroupClientRect = useCallback((groupId: string): DOMRect | null => {
    const groupSlot = allSidebarSlotsRef.current.find(
      (slot) => slot.kind === 'group-title-slot' && slot.group.id === groupId,
    )
    if (!groupSlot || groupSlot.kind !== 'group-title-slot') return null
    const titleRect = sidebarSlotElementRefs.current.get(`group-title:${groupId}`)?.getBoundingClientRect() ?? null
    if (!titleRect) return null
    const tabRects: DOMRect[] = []
    for (const entry of groupSlot.tabs) {
      const rect = sidebarSlotElementRefs.current.get(`tab-slot:${entry.slotId}`)?.getBoundingClientRect() ?? null
      if (rect) {
        tabRects.push(rect)
      }
    }
    const allRects = [titleRect, ...tabRects]
    const left = Math.min(...allRects.map((rect) => rect.left))
    const top = Math.min(...allRects.map((rect) => rect.top))
    const right = Math.max(...allRects.map((rect) => rect.right))
    const bottom = Math.max(...allRects.map((rect) => rect.bottom))
    return {
      ...titleRect,
      bottom,
      height: bottom - top,
      left,
      right,
      top,
      width: right - left,
      x: left,
      y: top,
    } as DOMRect
  }, [])

  const readStableGroupBottomClientY = useCallback((groupId: string, excludedTabIds: ReadonlySet<number>): number | null => {
    const cacheKey = `${groupId}:${Array.from(excludedTabIds).join(',')}`
    const frameCache = sidebarDragFrameGeometryRef.current
    if (frameCache.stableGroupBottoms.has(cacheKey)) {
      return frameCache.stableGroupBottoms.get(cacheKey) ?? null
    }
    scheduleSidebarDragFrameGeometryClear()
    const groupSlot = allSidebarSlotsRef.current.find(
      (slot) => slot.kind === 'group-title-slot' && slot.group.id === groupId,
    )
    if (!groupSlot || groupSlot.kind !== 'group-title-slot') {
      frameCache.stableGroupBottoms.set(cacheKey, null)
      return null
    }
    const titleElement = sidebarSlotElementRefs.current.get(`group-title:${groupId}`) ?? null
    if (!titleElement) {
      frameCache.stableGroupBottoms.set(cacheKey, null)
      return null
    }
    const titleLayoutRect = readSidebarRowLayoutRect(titleElement)
    let bottom = titleLayoutRect.top + titleElement.offsetHeight
    for (const slot of allSidebarSlotsRef.current) {
      if (slot.kind !== 'group-tab-slot' || slot.group.id !== groupId || excludedTabIds.has(slot.tabId)) {
        continue
      }
      const element = sidebarSlotElementRefs.current.get(`tab-slot:${slot.entry.slotId}`) ?? null
      if (!element) continue
      const layoutRect = readSidebarRowLayoutRect(element)
      bottom = Math.max(bottom, layoutRect.top + element.offsetHeight)
    }
    frameCache.stableGroupBottoms.set(cacheKey, bottom)
    return bottom
  }, [scheduleSidebarDragFrameGeometryClear])

  const readStableGroupTopClientY = useCallback((groupId: string): number | null => {
    const groupSlot = allSidebarSlotsRef.current.find(
      (slot) => slot.kind === 'group-title-slot' && slot.group.id === groupId,
    )
    if (!groupSlot || groupSlot.kind !== 'group-title-slot') return null
    const frameCache = sidebarDragFrameGeometryRef.current
    if (frameCache.stableGroupTops.has(groupId)) {
      return frameCache.stableGroupTops.get(groupId) ?? null
    }
    scheduleSidebarDragFrameGeometryClear()
    const element = sidebarSlotElementRefs.current.get(`group-title:${groupId}`) ?? null
    const top = element ? readSidebarRowLayoutRect(element).top : null
    frameCache.stableGroupTops.set(groupId, top)
    return top
  }, [scheduleSidebarDragFrameGeometryClear])

  const computePinnedGroupSlotDropTarget = useCallback(
    (
      pointerClientY: number,
      draggedTabIds: readonly number[],
      options: {
        allowedCollapsedGroupId?: string | null
        bottomExitGroupId?: string | null
        bottomExitBufferPx: number
        draggedSlotBoundaryOffsetPx: number
        groupTitleTopEntryInsetPx: number
      },
    ) => {
      const allowedCollapsedGroupId = options.allowedCollapsedGroupId ?? null
      const resolved = resolveSidebarSlotDropTarget(
        pinnedGroupSidebarSlotsRef.current,
        draggedTabIds,
        pointerClientY,
        options.bottomExitBufferPx,
        (slot) => getSidebarSlotTabIds(
          slot,
          (entry) => entry.leaves.map((leaf) => leaf.tabId),
          allowedCollapsedGroupId,
        ),
        (slot) => {
          const key = getSidebarSlotKey(slot)
          return readCachedStableSlotClientRect(key)
        },
        {
          bottomExitGroupId: options.bottomExitGroupId ?? null,
          canDropOnGroupTitle: () => true,
          draggedSlotBoundaryOffsetPx: options.draggedSlotBoundaryOffsetPx,
          groupTitleTopEntryInsetPx: options.groupTitleTopEntryInsetPx,
        },
      )
      if (resolved.targetGroup || pinnedGroupSidebarSlotsRef.current.length === 0) {
        return resolved
      }

      const groupSlots = pinnedGroupSidebarSlotsRef.current
        .filter((slot): slot is Extract<SidebarTabGroupSlot<TabSlotEntry>, { kind: 'group-title-slot' }> =>
          slot.kind === 'group-title-slot',
        )
      const firstGroupSlot = groupSlots[0]
      if (!firstGroupSlot) return resolved

      let nearestGroupSlot = firstGroupSlot
      let nearestDistance = Number.POSITIVE_INFINITY
      for (const slot of groupSlots) {
        const rect = readCachedStableSlotClientRect(getSidebarSlotKey(slot))
        const centerY = rect ? rect.top + rect.height / 2 : Number.POSITIVE_INFINITY
        const distance = Math.abs(pointerClientY - centerY)
        if (distance < nearestDistance) {
          nearestDistance = distance
          nearestGroupSlot = slot
        }
      }
      const orderIndex = pinnedGroupSidebarSlotsRef.current
        .slice(0, pinnedGroupSidebarSlotsRef.current.indexOf(nearestGroupSlot))
        .reduce((count, slot) => {
          if (slot.kind === 'group-title-slot') return count
          return count + slot.entry.leaves.length
        }, 0)
      return {
        orderIndex,
        targetGroup: {
          groupId: nearestGroupSlot.group.id,
          tabIndex: 0,
        },
      }
    },
    [readCachedStableSlotClientRect],
  )

  const getSidebarDragItems = useCallback((): SidebarDragItem[] => {
    const visibleTabIdsForDrag = new Set(tabs.map((tab) => tab.tabId))
    const groupByTabId = new Map<number, TabGroup>()
    const pinnedGroupTabIds = new Set<number>()
    for (const group of tabGroups) {
      if (group.pinned) {
        for (const tabId of group.tabIds) pinnedGroupTabIds.add(tabId)
        continue
      }
      for (const tabId of group.tabIds) {
        groupByTabId.set(tabId, group)
      }
    }

    const visitedGroupIds = new Set<string>()
    const items: SidebarDragItem[] = []
    for (const slot of tabSlots) {
      const primaryTabId = slot.leaves[0]?.tabId
      if (primaryTabId === undefined) continue
      if (!visibleTabIdsForDrag.has(primaryTabId)) continue
      if (pinnedGroupTabIds.has(primaryTabId)) continue
      const group = groupByTabId.get(primaryTabId)
      if (group) {
        if (visitedGroupIds.has(group.id)) continue
        visitedGroupIds.add(group.id)
        const groupTabIdSet = new Set(group.tabIds)
        const liveGroupTabIds: number[] = []
        for (const tab of tabs) {
          if (groupTabIdSet.has(tab.tabId)) {
            liveGroupTabIds.push(tab.tabId)
          }
        }
        if (liveGroupTabIds.length > 0) {
          items.push({
            id: `group:${group.id}`,
            kind: 'group',
            tabIds: liveGroupTabIds,
          })
        }
        continue
      }

      items.push({
        id: `slot:${slot.slotId}`,
        kind: 'tab-slot',
        tabIds: slot.leaves
          .map((leaf) => leaf.tabId)
          .filter((tabId) => visibleTabIdsForDrag.has(tabId)),
      })
    }
    return items
  }, [tabGroups, tabSlots, tabs])

  const computeSidebarBlockTargetIndex = useCallback(
    (
      draggedBounds: { bottom: number; top: number },
      draggedItemId: string,
      direction: 'down' | 'up',
    ): number => {
      const items = getSidebarDragItems()
      let targetIndex = 0
      let slotsBeforePointer = 0

      for (const item of items) {
        if (item.id === draggedItemId) continue
        const rect = item.kind === 'group'
          ? readGroupClientRect(item.id.slice('group:'.length))
          : sidebarItemElementRefs.current.get(item.id)?.getBoundingClientRect() ?? null
        if (!rect) continue
        const midpoint = rect.top + rect.height / 2
        if (direction === 'up' && draggedBounds.top < midpoint) {
          return slotsBeforePointer
        }
        if (direction === 'down' && draggedBounds.bottom > midpoint) {
          targetIndex = slotsBeforePointer + item.tabIds.length
        }
        slotsBeforePointer += item.tabIds.length
      }

      return targetIndex
    },
    [getSidebarDragItems, readGroupClientRect],
  )

  return {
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
    readStableDraggedTabSlotScreenRect,
    readStableGroupBottomClientY,
    readStableGroupTopClientY,
    refreshSidebarDragGeometry,
    setSidebarItemElementRef,
    setSidebarRowElementRef,
    setSidebarSlotElementRef,
    setTabElementRef,
    sidebarItemElementRefs,
    sidebarRowElementRefs,
    stripRef,
    tabElementRefs,
    tabSlotEntriesRef,
  }
}
