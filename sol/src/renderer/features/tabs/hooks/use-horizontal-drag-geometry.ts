import { useCallback, useEffect, useRef } from 'react'

import {
  resolveHorizontalReorderTargetIndex,
  type HorizontalGroupTabSlot,
  type HorizontalReorderSlot,
  type HorizontalRect,
} from '@renderer/features/tabs/lib/horizontal-drag-model'
import type { HorizontalTopLevelItem } from '@renderer/features/tabs/lib/horizontal-layout-model'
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

type UseHorizontalDragGeometryOptions = {
  horizontalTabItems: readonly HorizontalTopLevelItem<HorizontalTabSlotEntry>[]
  hoverInsertionState: unknown
  tabSlotEntries: readonly HorizontalTabSlotEntry[]
  tornOutTabId: number | null
}

export function useHorizontalDragGeometry({
  horizontalTabItems,
  hoverInsertionState,
  tabSlotEntries,
  tornOutTabId,
}: UseHorizontalDragGeometryOptions) {
  const tabStripRef = useRef<HTMLDivElement>(null)
  const tabElementRefs = useRef(new Map<number, HTMLElement>())
  const groupElementRefs = useRef(new Map<string, HTMLElement>())
  const horizontalSlotElementRefs = useRef(new Map<string, HTMLElement>())
  const horizontalGroupSurfaceElementRefs = useRef(new Map<string, HTMLElement>())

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
      rects.set(groupId, element.getBoundingClientRect())
    }
    return rects
  }, [])

  const readHorizontalGroupTabSlots = useCallback((group: TabGroup | null): HorizontalGroupTabSlot[] => {
    if (!group) return []
    const slots: HorizontalGroupTabSlot[] = []
    for (const tabId of group.tabIds) {
      const element = tabElementRefs.current.get(tabId)
      if (!element) continue
      const rect = element.getBoundingClientRect()
      if (rect.width < 4) continue
      slots.push({ left: rect.left, tabId, width: rect.width })
    }
    return slots
  }, [])

  const readDraggedTabSlotScreenRect = useCallback(
    (tabId: number): { x: number; y: number; width: number; height: number } | null => {
      const element = tabElementRefs.current.get(tabId)
      if (!element) return null
      return getScreenRect(element.getBoundingClientRect())
    },
    [],
  )

  const readDraggedTabClientRect = useCallback((tabId: number): DOMRect | null => {
    return tabElementRefs.current.get(tabId)?.getBoundingClientRect() ?? null
  }, [])

  const computeReorderTargetIndex = useCallback(
    (
      draggedBounds: { left: number; right: number },
      draggedTabId: number,
      direction: 'left' | 'right',
    ): number => {
      const slots: HorizontalReorderSlot[] = []
      const getEntryTabIds = (entry: HorizontalTabSlotEntry) =>
        entry.leaves.map((leaf) => leaf.tabId)

      for (const item of horizontalTabItems) {
        if (item.kind === 'tab') {
          const element = tabElementRefs.current.get(item.entry.tab.tabId)
          if (!element) continue
          const rect = element.getBoundingClientRect()
          slots.push({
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
          slots.push({
            left: rect.left,
            tabIds: item.tabs.flatMap(getEntryTabIds),
            width: rect.width,
          })
          continue
        }

        for (const entry of item.tabs) {
          const element = tabElementRefs.current.get(entry.tab.tabId)
          if (!element) continue
          const rect = element.getBoundingClientRect()
          slots.push({
            left: rect.left,
            tabIds: getEntryTabIds(entry),
            width: rect.width,
          })
        }
      }

      let currentIndex = 0
      let foundCurrentIndex = false
      for (const slot of slots) {
        const slotIndex = slot.tabIds.indexOf(draggedTabId)
        if (slotIndex >= 0) {
          currentIndex += slotIndex
          foundCurrentIndex = true
          break
        }
        currentIndex += slot.tabIds.length
      }

      return resolveHorizontalReorderTargetIndex({
        direction,
        draggedBounds,
        draggedTabIds: [draggedTabId],
        slots,
        startIndex: foundCurrentIndex ? Math.max(0, currentIndex) : 0,
      })
    },
    [horizontalTabItems],
  )

  const computeGroupReorderTargetIndex = useCallback(
    (
      draggedBounds: { left: number; right: number },
      draggedGroup: TabGroup,
      direction: 'left' | 'right',
    ): number => {
      let currentIndex = 0
      for (const item of horizontalTabItems) {
        if (item.kind === 'group-run' && item.group.id === draggedGroup.id) break
        currentIndex += item.kind === 'tab' ? 1 : item.tabs.length
      }
      const slots: HorizontalReorderSlot[] = []
      for (const item of horizontalTabItems) {
        const element = item.kind === 'tab'
          ? tabElementRefs.current.get(item.entry.tab.tabId)
          : groupElementRefs.current.get(item.group.id)
        if (!element) continue

        const rect = element.getBoundingClientRect()
        slots.push({
          left: rect.left,
          tabIds: item.kind === 'tab'
            ? [item.entry.tab.tabId]
            : item.tabs.map((entry) => entry.tab.tabId),
          width: rect.width,
        })
      }

      return resolveHorizontalReorderTargetIndex({
        direction,
        draggedBounds,
        draggedTabIds: draggedGroup.tabIds,
        slots,
        startIndex: currentIndex,
      })
    },
    [horizontalTabItems],
  )

  const publishTabSlotsRef = useRef(tabSlotEntries)
  publishTabSlotsRef.current = tabSlotEntries

  const publishLayoutNow = useCallback(() => {
    const strip = tabStripRef.current
    if (!strip) return
    const stripRect = strip.getBoundingClientRect()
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
  }, [])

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
    readStableGroupRects,
    setGroupElementRef,
    setGroupSurfaceElementRef,
    setTabElementRef,
    tabElementRefs,
    tabStripRef,
  }
}
