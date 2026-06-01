import { useCallback, useRef } from 'react'

import {
  resolveSidebarPinnedBoundaryClientRect,
  resolveSidebarPinnedDropZoneClientRect,
} from '@renderer/features/tabs/lib/sidebar-pinned-section-layout'
import { getScreenRect } from '@renderer/features/tabs/lib/sidebar-screen-geometry'

interface UseSidebarPinnedSectionLayoutArgs {
  /** Number of currently rendered pinned tile slots. */
  pinnedTabSlotEntriesLength: number
  /**
   * `true` when the only pinned tab is being dragged out, so the
   * pinned section visually collapses. The drop zone calculation
   * uses this to decide whether a tile-shaped or section-edge zone
   * is the target.
   */
  shouldCollapseSinglePinnedDragOut: boolean
  /** Number of currently rendered pinned-group rows. */
  pinnedGroupRowsLength: number
  /**
   * Ref to the unpinned tab list (`<ul ref={stripRef}>`); used as a
   * fallback anchor when the pinned section hasn't been mounted yet.
   */
  stripRef: React.RefObject<HTMLUListElement | null>
}

export interface SidebarPinnedSectionLayout {
  /** Element setter for the pinned tile section (`<section ref=...>`). */
  setPinnedSectionElement: (element: HTMLDivElement | null) => void
  /** Element setter for the pinned-groups list (`<ul ref=...>`). */
  setPinnedGroupsSectionElement: (element: HTMLUListElement | null) => void
  /** Total client rect of the pinned-tile drop zone, or `null` if unmounted. */
  readPinnedDropZoneClientRect: () => DOMRect | null
  /** Stable client rect for the line separating pinned and normal tabs. */
  readPinnedBoundaryClientRect: () => DOMRect | null
  /** Drop-zone, boundary, and pinned-group rects read in one layout pass. */
  readPinnedDropGeometryClientRects: () => {
    boundaryRect: DOMRect | null
    dropZoneRect: DOMRect | null
    groupDropZoneRect: DOMRect | null
  }
  /** Client rect of the pinned-group drop zone, only when groups exist. */
  readPinnedGroupDropZoneClientRect: () => DOMRect | null
  /** Insert-index + screen rect for a tile drop at the pointer position. */
  readPinnedPreviewLayout: (
    pointer: { clientX: number; clientY: number },
    options?: { sourcePinned?: boolean; zoneRect?: DOMRect | null },
  ) => { index: number; rect: ReturnType<typeof getScreenRect> } | null
  /** Insert-index + screen rect for a tile drop at the pointer position. */
  readPinnedPreviewTargetScreenRect: (
    pointer: { clientX: number; clientY: number },
    options?: { sourcePinned?: boolean; zoneRect?: DOMRect | null },
  ) => ReturnType<typeof getScreenRect> | null
  /** Insert-index for a tile drop at the pointer position. */
  readPinnedDropInsertionIndex: (
    pointer: { clientX: number; clientY: number },
    options?: { sourcePinned?: boolean; zoneRect?: DOMRect | null },
  ) => number | null
}

/**
 * Geometry helpers for the sidebar's pinned-tile section.
 *
 * Lifted out of `tabs-sidebar.tsx` so the component reads as
 * composition: the wiring at the top of the sidebar shrinks by the
 * five callbacks + two refs + two setters this hook owns. The
 * pointer-gesture controller and pinned-area drop math now have a
 * single home; future pinned-section UX (e.g. multi-row tiles or a
 * different pinned-groups layout) only changes this file.
 */
export function useSidebarPinnedSectionLayout({
  pinnedTabSlotEntriesLength,
  shouldCollapseSinglePinnedDragOut,
  pinnedGroupRowsLength,
  stripRef,
}: UseSidebarPinnedSectionLayoutArgs): SidebarPinnedSectionLayout {
  const pinnedSectionRef = useRef<HTMLDivElement | null>(null)
  const pinnedGroupsSectionRef = useRef<HTMLUListElement | null>(null)

  const setPinnedSectionElement = useCallback((element: HTMLDivElement | null) => {
    pinnedSectionRef.current = element
  }, [])
  const setPinnedGroupsSectionElement = useCallback((element: HTMLUListElement | null) => {
    pinnedGroupsSectionRef.current = element
  }, [])

  const readPinnedBaseClientRects = useCallback(() => ({
    listRect: stripRef.current?.getBoundingClientRect() ?? null,
    pinnedGroupsRect: pinnedGroupsSectionRef.current?.getBoundingClientRect() ?? null,
    sectionRect: pinnedSectionRef.current?.getBoundingClientRect() ?? null,
  }), [stripRef])

  const readPinnedDropGeometryClientRects = useCallback((): {
    boundaryRect: DOMRect | null
    dropZoneRect: DOMRect | null
    groupDropZoneRect: DOMRect | null
  } => {
    const {
      listRect,
      pinnedGroupsRect,
      sectionRect,
    } = readPinnedBaseClientRects()
    const zoneRect = resolveSidebarPinnedDropZoneClientRect({
      listRect,
      pinnedGroupsRect,
      pinnedTabSlotEntriesLength,
      sectionRect,
      shouldCollapseSinglePinnedDragOut,
    })
    const boundary = resolveSidebarPinnedBoundaryClientRect({
      listRect,
      pinnedGroupsRect,
      sectionRect,
    })

    return {
      boundaryRect: boundary
        ? new DOMRect(
            boundary.left,
            boundary.y,
            Math.max(1, boundary.right - boundary.left),
            1,
          )
        : null,
      dropZoneRect: zoneRect
        ? new DOMRect(
            zoneRect.left,
            zoneRect.top,
            Math.max(1, zoneRect.right - zoneRect.left),
            Math.max(1, zoneRect.bottom - zoneRect.top),
          )
        : null,
      groupDropZoneRect: pinnedGroupRowsLength === 0 ? null : pinnedGroupsRect,
    }
  }, [
    pinnedGroupRowsLength,
    pinnedTabSlotEntriesLength,
    readPinnedBaseClientRects,
    shouldCollapseSinglePinnedDragOut,
  ])

  const readPinnedDropZoneClientRect = useCallback((): DOMRect | null => {
    const {
      listRect,
      pinnedGroupsRect,
      sectionRect,
    } = readPinnedBaseClientRects()
    const zoneRect = resolveSidebarPinnedDropZoneClientRect({
      listRect,
      pinnedGroupsRect,
      pinnedTabSlotEntriesLength,
      sectionRect,
      shouldCollapseSinglePinnedDragOut,
    })
    if (!zoneRect) return null

    return new DOMRect(
      zoneRect.left,
      zoneRect.top,
      Math.max(1, zoneRect.right - zoneRect.left),
      Math.max(1, zoneRect.bottom - zoneRect.top),
    )
  }, [pinnedTabSlotEntriesLength, readPinnedBaseClientRects, shouldCollapseSinglePinnedDragOut])

  const readPinnedBoundaryClientRect = useCallback((): DOMRect | null => {
    const {
      listRect,
      pinnedGroupsRect,
      sectionRect,
    } = readPinnedBaseClientRects()
    const boundary = resolveSidebarPinnedBoundaryClientRect({
      listRect,
      pinnedGroupsRect,
      sectionRect,
    })
    if (!boundary) return null

    return new DOMRect(
      boundary.left,
      boundary.y,
      Math.max(1, boundary.right - boundary.left),
      1,
    )
  }, [readPinnedBaseClientRects])

  const readPinnedGroupDropZoneClientRect = useCallback((): DOMRect | null => {
    if (pinnedGroupRowsLength === 0) return null
    return pinnedGroupsSectionRef.current?.getBoundingClientRect() ?? null
  }, [pinnedGroupRowsLength])

  const readPinnedPreviewLayout = useCallback(
    (
      pointer: { clientX: number; clientY: number },
      options: { sourcePinned?: boolean; zoneRect?: DOMRect | null } = {},
    ) => {
      const zoneRect = options.zoneRect ?? readPinnedDropZoneClientRect()
      if (!zoneRect) return null

      const section = pinnedSectionRef.current
      const sectionStyles = section ? window.getComputedStyle(section) : null
      const paddingLeft = sectionStyles ? Number.parseFloat(sectionStyles.paddingLeft) || 0 : 8
      const paddingRight = sectionStyles ? Number.parseFloat(sectionStyles.paddingRight) || 0 : 8
      const paddingTop = sectionStyles ? Number.parseFloat(sectionStyles.paddingTop) || 8 : 8
      const innerLeft = zoneRect.left + paddingLeft
      const innerTop = zoneRect.top + paddingTop
      const innerWidth = Math.max(50, zoneRect.width - paddingLeft - paddingRight)
      const gap = 6
      const minTileWidth = 50
      const tileHeight = 40
      const nextPinnedCount = Math.max(
        1,
        pinnedTabSlotEntriesLength + (options.sourcePinned ? 0 : 1),
      )
      const maxColumns = Math.max(1, Math.floor((innerWidth + gap) / (minTileWidth + gap)))
      const columns = Math.max(1, Math.min(nextPinnedCount, maxColumns))
      const tileWidth = Math.max(
        minTileWidth,
        Math.round((innerWidth - gap * (columns - 1)) / columns),
      )
      const rowCount = Math.max(1, Math.ceil(nextPinnedCount / columns))
      const column = Math.max(
        0,
        Math.min(columns - 1, Math.floor((pointer.clientX - innerLeft) / (tileWidth + gap))),
      )
      const row = Math.max(
        0,
        Math.min(rowCount - 1, Math.floor((pointer.clientY - innerTop) / (tileHeight + gap))),
      )
      const index = Math.max(0, Math.min(nextPinnedCount - 1, row * columns + column))
      const targetColumn = index % columns
      const targetRow = Math.floor(index / columns)
      const left = innerLeft + targetColumn * (tileWidth + gap)
      const top = innerTop + targetRow * (tileHeight + gap)

      return {
        index,
        rect: getScreenRect(new DOMRect(left, top, tileWidth, tileHeight)),
      }
    },
    [pinnedTabSlotEntriesLength, readPinnedDropZoneClientRect],
  )

  const readPinnedPreviewTargetScreenRect = useCallback(
    (
      pointer: { clientX: number; clientY: number },
      options: { sourcePinned?: boolean; zoneRect?: DOMRect | null } = {},
    ) => readPinnedPreviewLayout(pointer, options)?.rect ?? null,
    [readPinnedPreviewLayout],
  )

  const readPinnedDropInsertionIndex = useCallback(
    (
      pointer: { clientX: number; clientY: number },
      options: { sourcePinned?: boolean; zoneRect?: DOMRect | null } = {},
    ) => readPinnedPreviewLayout(pointer, options)?.index ?? null,
    [readPinnedPreviewLayout],
  )

  return {
    setPinnedSectionElement,
    setPinnedGroupsSectionElement,
    readPinnedBoundaryClientRect,
    readPinnedDropGeometryClientRects,
    readPinnedDropZoneClientRect,
    readPinnedGroupDropZoneClientRect,
    readPinnedPreviewLayout,
    readPinnedPreviewTargetScreenRect,
    readPinnedDropInsertionIndex,
  }
}
