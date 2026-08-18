import { useCallback, useEffect, useLayoutEffect, useRef } from 'react'

import {
  resolvePreparedHorizontalReorderTargetIndex,
  resolveHorizontalReorderTargetIndex,
  type HorizontalGroupTabSlot,
  type HorizontalReorderSlot,
  type HorizontalRect,
} from '@renderer/features/tabs/lib/horizontal-drag-model'
import {
  buildPreparedHorizontalTabStripGeometry,
  HORIZONTAL_LAYOUT_METRICS,
  type HorizontalTopLevelItem,
  type PreparedHorizontalTabStripGeometry,
} from '@renderer/features/tabs/lib/horizontal-layout-model'
import { logHorizontalStripDebug } from '@renderer/features/tabs/lib/horizontal-strip-debug-log'
import { isSidebarDragDebugEnabled, logSidebarDragDebug } from '@renderer/features/tabs/lib/sidebar-drag-debug-log'
import type { HorizontalTabSlotEntry } from '@renderer/features/tabs/lib/horizontal-tab-slot-entries'
import type { TabGroup } from '@renderer/features/tabs/groups/tab-groups'

function getScreenRect(rect: DOMRect) {
  return {
    height: Math.round(rect.height),
    width: Math.round(rect.width),
    x: Math.round(window.screenX + rect.left),
    y: Math.round(window.screenY + rect.top),
  }
}

type FrameRectCache = {
  clearRafId: number | null
  rects: Map<string, DOMRect>
}

type UseHorizontalDragGeometryOptions = {
  horizontalTabItems: readonly HorizontalTopLevelItem<HorizontalTabSlotEntry>[]
  hoverInsertionState: unknown
  onLayoutContainerWidthChange?: (width: number) => void
  tabSlotEntries: readonly HorizontalTabSlotEntry[]
  tornOutTabId: number | null
}

type HorizontalStripDebugRect = {
  bottom: number
  height: number
  left: number
  midpoint: number
  right: number
  top: number
  width: number
}

function debugRect(rect: DOMRect | null): HorizontalStripDebugRect | null {
  if (!rect) return null
  return {
    bottom: Math.round(rect.bottom * 100) / 100,
    height: Math.round(rect.height * 100) / 100,
    left: Math.round(rect.left * 100) / 100,
    midpoint: Math.round((rect.left + rect.width / 2) * 100) / 100,
    right: Math.round(rect.right * 100) / 100,
    top: Math.round(rect.top * 100) / 100,
    width: Math.round(rect.width * 100) / 100,
  }
}

export function useHorizontalDragGeometry({
  horizontalTabItems,
  hoverInsertionState,
  onLayoutContainerWidthChange,
  tabSlotEntries,
  tornOutTabId,
}: UseHorizontalDragGeometryOptions) {
  const tabStripRef = useRef<HTMLDivElement>(null)
  const tabElementRefs = useRef(new Map<number, HTMLElement>())
  const groupElementRefs = useRef(new Map<string, HTMLElement>())
  const horizontalSlotElementRefs = useRef(new Map<string, HTMLElement>())
  const horizontalGroupSurfaceElementRefs = useRef(new Map<string, HTMLElement>())
  const preparedHorizontalGeometryRef = useRef<PreparedHorizontalTabStripGeometry | null>(null)
  const horizontalTabItemsRef = useRef(horizontalTabItems)
  horizontalTabItemsRef.current = horizontalTabItems
  const frameRectCacheRef = useRef<FrameRectCache>({
    clearRafId: null,
    rects: new Map(),
  })

  const clearFrameRectCache = useCallback(() => {
    frameRectCacheRef.current.clearRafId = null
    frameRectCacheRef.current.rects.clear()
  }, [])

  const scheduleFrameRectCacheClear = useCallback(() => {
    if (frameRectCacheRef.current.clearRafId !== null) return
    frameRectCacheRef.current.clearRafId = window.requestAnimationFrame(clearFrameRectCache)
  }, [clearFrameRectCache])

  const readCachedClientRect = useCallback(
    (key: string, element: HTMLElement): DOMRect => {
      const cached = frameRectCacheRef.current.rects.get(key)
      if (cached) return cached
      const rect = element.getBoundingClientRect()
      frameRectCacheRef.current.rects.set(key, rect)
      scheduleFrameRectCacheClear()
      return rect
    },
    [scheduleFrameRectCacheClear],
  )

  useEffect(() => {
    const cache = frameRectCacheRef.current
    return () => {
      if (cache.clearRafId !== null) {
        window.cancelAnimationFrame(cache.clearRafId)
        cache.clearRafId = null
      }
      cache.rects.clear()
    }
  }, [])

  const setTabElementRef = useCallback((tabId: number, element: HTMLElement | null) => {
    const slotKey = `tab:${tabId}`
    if (element) {
      tabElementRefs.current.set(tabId, element)
      horizontalSlotElementRefs.current.set(slotKey, element)
    } else {
      tabElementRefs.current.delete(tabId)
      horizontalSlotElementRefs.current.delete(slotKey)
    }
  }, [])

  const setGroupElementRef = useCallback((groupId: string, element: HTMLElement | null) => {
    const slotKey = `group:${groupId}`
    if (element) {
      groupElementRefs.current.set(groupId, element)
      horizontalSlotElementRefs.current.set(slotKey, element)
    } else {
      groupElementRefs.current.delete(groupId)
      horizontalSlotElementRefs.current.delete(slotKey)
    }
  }, [])

  const setGroupSurfaceElementRef = useCallback((groupId: string, element: HTMLElement | null) => {
    const slotKey = `group:${groupId}`
    if (element) {
      horizontalGroupSurfaceElementRefs.current.set(slotKey, element)
    } else {
      horizontalGroupSurfaceElementRefs.current.delete(slotKey)
    }
  }, [])

  const readStableGroupRects = useCallback((): Map<string, HorizontalRect> => {
    const rects = new Map<string, HorizontalRect>()
    for (const [groupId, element] of groupElementRefs.current) {
      rects.set(groupId, readCachedClientRect(`group:${groupId}`, element))
    }
    return rects
  }, [readCachedClientRect])

  const readHorizontalGroupTabSlots = useCallback((group: TabGroup | null): HorizontalGroupTabSlot[] => {
    if (!group) return []
    const slots: HorizontalGroupTabSlot[] = []
    for (const tabId of group.tabIds) {
      const element = tabElementRefs.current.get(tabId)
      if (!element) continue
      const rect = readCachedClientRect(`tab:${tabId}`, element)
      if (rect.width < 4) continue
      slots.push({ left: rect.left, tabId, width: rect.width })
    }
    return slots
  }, [readCachedClientRect])

  const readDraggedTabSlotScreenRect = useCallback(
    (tabId: number): { x: number; y: number; width: number; height: number } | null => {
      const element = tabElementRefs.current.get(tabId)
      if (!element) return null
      return getScreenRect(readCachedClientRect(`tab:${tabId}`, element))
    },
    [readCachedClientRect],
  )

  const readDraggedTabClientRect = useCallback((tabId: number): DOMRect | null => {
    const element = tabElementRefs.current.get(tabId)
    return element ? readCachedClientRect(`tab:${tabId}`, element) : null
  }, [readCachedClientRect])

  const readHorizontalStripDebugSnapshot = useCallback(
    (reason: string, extra: Record<string, unknown> = {}) => {
      const stripRect = tabStripRef.current?.getBoundingClientRect() ?? null
      const geometry = preparedHorizontalGeometryRef.current
      const tabIdToOrderIndex = geometry
        ? Array.from(geometry.tabIdToOrderIndex.entries()).map(([tabId, orderIndex]) => ({ orderIndex, tabId }))
        : []
      let topLevelOrderIndex = 0
      const items = horizontalTabItemsRef.current.map((item, itemIndex) => {
        if (item.kind === 'tab') {
          const tabIds = item.entry.leaves.map((leaf) => leaf.tabId)
          const rect = tabElementRefs.current.get(item.entry.tab.tabId)?.getBoundingClientRect() ?? null
          const orderStart = topLevelOrderIndex
          topLevelOrderIndex += tabIds.length
          return {
            groupId: null,
            itemIndex,
            kind: 'tab',
            orderEnd: topLevelOrderIndex,
            orderStart,
            primaryTabId: item.entry.tab.tabId,
            rect: debugRect(rect),
            slotId: item.entry.slotId,
            split: item.entry.kind === 'split',
            tabIds,
          }
        }

        const tabIds = item.tabs.flatMap((entry) => entry.leaves.map((leaf) => leaf.tabId))
        const rect = groupElementRefs.current.get(item.group.id)?.getBoundingClientRect() ?? null
        const orderStart = topLevelOrderIndex
        topLevelOrderIndex += tabIds.length
        return {
          collapsed: item.group.collapsed,
          groupId: item.group.id,
          groupMembershipTabIds: [...item.group.tabIds],
          itemIndex,
          kind: 'group',
          orderEnd: topLevelOrderIndex,
          orderStart,
          pinned: Boolean(item.group.pinned),
          rect: debugRect(rect),
          representativeTabId: item.representativeTab?.tab.tabId ?? null,
          tabIds,
          tabs: item.tabs.map((entry, groupEntryIndex) => ({
            groupEntryIndex,
            primaryTabId: entry.tab.tabId,
            rect: debugRect(tabElementRefs.current.get(entry.tab.tabId)?.getBoundingClientRect() ?? null),
            slotId: entry.slotId,
            split: entry.kind === 'split',
            tabIds: entry.leaves.map((leaf) => leaf.tabId),
          })),
        }
      })

      return {
        ...extra,
        geometry: geometry
          ? {
              fixedWidth: geometry.fixedWidth,
              slotIds: geometry.slotIds,
              slots: geometry.slots.map((slot, slotIndex) => ({
                groupId: slot.groupId,
                key: slot.key,
                kind: slot.kind,
                left: Math.round(slot.left * 100) / 100,
                midpoint: Math.round(slot.midpoint * 100) / 100,
                right: Math.round(slot.right * 100) / 100,
                slotIndex,
                tabIds: [...slot.tabIds],
                width: Math.round(slot.width * 100) / 100,
              })),
              tabIdToOrderIndex,
              tabIds: geometry.tabIds,
              tabWidth: geometry.tabWidth,
              totalWidth: geometry.totalWidth,
              visibleTabSlotCount: geometry.visibleTabSlotCount,
            }
          : null,
        items,
        reason,
        stripRect: debugRect(stripRect),
        topLevelTabIds: items.flatMap((item) => item.tabIds as number[]),
      }
    },
    [],
  )

  const logHorizontalStripSnapshot = useCallback(
    (event: string, reason: string, extra: Record<string, unknown> = {}) => {
      logHorizontalStripDebug(event, readHorizontalStripDebugSnapshot(reason, extra))
    },
    [readHorizontalStripDebugSnapshot],
  )

  const refreshPreparedHorizontalGeometry = useCallback((): PreparedHorizontalTabStripGeometry => {
    const strip = tabStripRef.current
    const getEntryTabIds = (entry: HorizontalTabSlotEntry) =>
      entry.leaves.map((leaf) => leaf.tabId)
    const slots: Array<Parameters<typeof buildPreparedHorizontalTabStripGeometry>[0]['slots'][number]> = []

    for (const item of horizontalTabItemsRef.current) {
      if (item.kind === 'tab') {
        const tabId = item.entry.tab.tabId
        const element = tabElementRefs.current.get(tabId)
        if (!element) continue
        const rect = element.getBoundingClientRect()
        if (rect.width < 4) continue
        slots.push({
          groupId: null,
          key: `tab:${tabId}`,
          kind: 'tab',
          left: rect.left,
          tabIds: getEntryTabIds(item.entry),
          width: rect.width,
        })
        continue
      }

      if (item.group.collapsed) {
        const element = groupElementRefs.current.get(item.group.id)
        if (!element) continue
        const rect = element.getBoundingClientRect()
        if (rect.width < 4) continue
        slots.push({
          groupId: item.group.id,
          key: `group:${item.group.id}`,
          kind: 'group',
          left: rect.left,
          tabIds: item.tabs.flatMap(getEntryTabIds),
          width: rect.width,
        })
        continue
      }

      for (const entry of item.tabs) {
        const tabId = entry.tab.tabId
        const element = tabElementRefs.current.get(tabId)
        if (!element) continue
        const rect = element.getBoundingClientRect()
        if (rect.width < 4) continue
        slots.push({
          groupId: item.group.id,
          key: `tab:${tabId}`,
          kind: 'tab',
          left: rect.left,
          tabIds: getEntryTabIds(entry),
          width: rect.width,
        })
      }
    }

    const geometry = buildPreparedHorizontalTabStripGeometry({
      containerWidth: strip?.getBoundingClientRect().width,
      slots,
    })
    preparedHorizontalGeometryRef.current = geometry
    logHorizontalStripSnapshot('geometry.refresh', 'refreshPreparedHorizontalGeometry')
    return geometry
  }, [logHorizontalStripSnapshot])

  const computeReorderTargetIndex = useCallback(
    (
      draggedBounds: { left: number; right: number },
      draggedTabId: number,
      direction: 'left' | 'right',
    ): number => {
      const preparedGeometry =
        preparedHorizontalGeometryRef.current ??
        refreshPreparedHorizontalGeometry()
      const targetIndex = resolvePreparedHorizontalReorderTargetIndex({
        direction,
        draggedBounds,
        draggedTabIds: [draggedTabId],
        geometry: preparedGeometry,
      })
      logHorizontalStripSnapshot('reorder.target.tab', 'computeReorderTargetIndex', {
        direction,
        draggedBounds,
        draggedTabId,
        targetIndex,
      })
      return targetIndex
    },
    [logHorizontalStripSnapshot, refreshPreparedHorizontalGeometry],
  )

  const readPreparedHorizontalTabOrderIndex = useCallback((tabId: number): number | null => {
    const geometry = preparedHorizontalGeometryRef.current ?? refreshPreparedHorizontalGeometry()
    return geometry?.tabIdToOrderIndex.get(tabId) ?? null
  }, [refreshPreparedHorizontalGeometry])

  const computeGroupReorderTargetIndex = useCallback(
    (
      draggedBounds: { left: number; right: number },
      draggedGroup: TabGroup,
      direction: 'left' | 'right',
    ): number => {
      const getEntryTabIds = (entry: HorizontalTabSlotEntry) =>
        entry.leaves.map((leaf) => leaf.tabId)
      const draggedGroupTabIds =
        horizontalTabItemsRef.current
          .find((item) => item.kind === 'group-run' && item.group.id === draggedGroup.id)
          ?.tabs.flatMap(getEntryTabIds) ?? draggedGroup.tabIds
      let currentIndex = 0
      for (const item of horizontalTabItemsRef.current) {
        if (item.kind === 'group-run' && item.group.id === draggedGroup.id) break
        currentIndex += item.kind === 'tab'
          ? getEntryTabIds(item.entry).length
          : item.tabs.flatMap(getEntryTabIds).length
      }
      const slots: HorizontalReorderSlot[] = []
      for (const item of horizontalTabItemsRef.current) {
        const element = item.kind === 'tab'
          ? tabElementRefs.current.get(item.entry.tab.tabId)
          : groupElementRefs.current.get(item.group.id)
        if (!element) continue

        const rect = readCachedClientRect(
          item.kind === 'tab' ? `tab:${item.entry.tab.tabId}` : `group:${item.group.id}`,
          element,
        )
        slots.push({
          left: rect.left,
          tabIds: item.kind === 'tab'
            ? getEntryTabIds(item.entry)
            : item.tabs.flatMap(getEntryTabIds),
          width: rect.width,
        })
      }

      const targetIndex = resolveHorizontalReorderTargetIndex({
        direction,
        draggedBounds,
        draggedTabIds: draggedGroupTabIds,
        slots,
        startIndex: currentIndex,
      })
      logHorizontalStripSnapshot('reorder.target.group', 'computeGroupReorderTargetIndex', {
        direction,
        draggedBounds,
        draggedGroupId: draggedGroup.id,
        draggedTabIds: draggedGroupTabIds,
        slots: slots.map((slot, slotIndex) => ({
          left: Math.round(slot.left * 100) / 100,
          right: Math.round((slot.left + slot.width) * 100) / 100,
          slotIndex,
          tabIds: [...slot.tabIds],
          width: Math.round(slot.width * 100) / 100,
        })),
        startIndex: currentIndex,
        targetIndex,
      })
      return targetIndex
    },
    [logHorizontalStripSnapshot, readCachedClientRect],
  )

  const publishTabSlotsRef = useRef(tabSlotEntries)
  publishTabSlotsRef.current = tabSlotEntries
  const lastPublishedLayoutDebugSignatureRef = useRef<string | null>(null)

  const publishLayoutNow = useCallback(() => {
    const strip = tabStripRef.current
    if (!strip) return
    const stripRect = strip.getBoundingClientRect()
    onLayoutContainerWidthChange?.(Math.max(
      0,
      stripRect.width -
        HORIZONTAL_LAYOUT_METRICS.addButtonWidth -
        HORIZONTAL_LAYOUT_METRICS.addButtonGap,
    ))
    const tabBarRect = getScreenRect(stripRect)
    const slots: Array<{ tabId: number; rect: ReturnType<typeof getScreenRect> }> = []
    for (const entry of publishTabSlotsRef.current) {
      const element = tabElementRefs.current.get(entry.tab.tabId)
      if (!element) continue
      const rect = element.getBoundingClientRect()
      if (rect.width < 4) continue
      slots.push({ tabId: entry.tab.tabId, rect: getScreenRect(rect) })
    }
    window.browserShell.publishTearOutTargetBarLayout({
      orientation: 'horizontal',
      slots,
      tabBarRect,
    })
    if (isSidebarDragDebugEnabled()) {
      const publishedTabIds = slots.map((slot) => slot.tabId)
      const expectedTabIds = publishTabSlotsRef.current.map((entry) => entry.tab.tabId)
      const missingTabIds = expectedTabIds.filter((tabId) => !publishedTabIds.includes(tabId))
      const signature = JSON.stringify({
        missingTabIds,
        publishedTabIds,
        tabBarRect,
      })
      if (signature !== lastPublishedLayoutDebugSignatureRef.current || missingTabIds.length > 0) {
        lastPublishedLayoutDebugSignatureRef.current = signature
        logSidebarDragDebug('horizontal-geometry:publish-target-layout', {
          expectedTabIds: {
            count: expectedTabIds.length,
            first: expectedTabIds.slice(0, 10),
            last: expectedTabIds.length > 10 ? expectedTabIds.slice(-10) : [],
          },
          missingTabIds: {
            count: missingTabIds.length,
            first: missingTabIds.slice(0, 10),
            last: missingTabIds.length > 10 ? missingTabIds.slice(-10) : [],
          },
          orientation: 'horizontal',
          publishedSlots: slots.slice(0, 16),
          publishedTabIds: {
            count: publishedTabIds.length,
            first: publishedTabIds.slice(0, 10),
            last: publishedTabIds.length > 10 ? publishedTabIds.slice(-10) : [],
          },
          tabBarRect,
        })
      }
    }
    refreshPreparedHorizontalGeometry()
  }, [onLayoutContainerWidthChange, refreshPreparedHorizontalGeometry])

  useLayoutEffect(() => {
    refreshPreparedHorizontalGeometry()
  }, [hoverInsertionState, refreshPreparedHorizontalGeometry, tabSlotEntries, tornOutTabId])

  useEffect(() => {
    const strip = tabStripRef.current
    if (!strip) return
    publishLayoutNow()
    const ro = new ResizeObserver(publishLayoutNow)
    ro.observe(strip)
    window.addEventListener('resize', publishLayoutNow)
    let lastScreenX = window.screenX
    let lastScreenY = window.screenY
    const pollIntervalId = window.setInterval(() => {
      if (window.screenX !== lastScreenX || window.screenY !== lastScreenY) {
        lastScreenX = window.screenX
        lastScreenY = window.screenY
        publishLayoutNow()
      }
    }, 200)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', publishLayoutNow)
      window.clearInterval(pollIntervalId)
    }
  }, [publishLayoutNow])

  useEffect(() => {
    publishLayoutNow()
  }, [hoverInsertionState, publishLayoutNow, tabSlotEntries, tornOutTabId])

  return {
    computeGroupReorderTargetIndex,
    computeReorderTargetIndex,
    groupElementRefs,
    horizontalGroupSurfaceElementRefs,
    horizontalSlotElementRefs,
    readDraggedTabClientRect,
    readDraggedTabSlotScreenRect,
    readHorizontalGroupTabSlots,
    readHorizontalStripDebugSnapshot,
    readPreparedHorizontalTabOrderIndex,
    readStableGroupRects,
    refreshPreparedHorizontalGeometry,
    setGroupElementRef,
    setGroupSurfaceElementRef,
    setTabElementRef,
    tabElementRefs,
    tabStripRef,
  }
}
