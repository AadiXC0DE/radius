import { useCallback, useEffect, useRef } from 'react'

import {
  isSidebarPinnedGroupDropGeometryCacheValid,
  prepareSidebarPinnedTargetTable,
  resolvePreparedSidebarPinnedTarget,
  resolveSidebarPinnedSectionAnchorMarginPx,
  resolveSidebarPinnedBoundaryClientRect,
  resolveSidebarPinnedDropZoneClientRect,
  resolveVisibleSidebarPinnedGroupDropZoneClientRect,
  type PreparedSidebarPinnedTargetTable,
  type SidebarPinnedDropZoneRect,
  type SidebarPinnedPreviewMetrics,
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
  /** Prepared tile-target table for transform-only pinned previews. */
  readPinnedPreviewTargetTable: (
    sourcePinned: boolean,
    zoneRect?: DOMRect | null,
  ) => PreparedSidebarPinnedTargetTable | null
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

type SidebarPinnedDropGeometryClientRects = {
  boundaryRect: DOMRect | null
  dropZoneRect: DOMRect | null
  groupDropZoneRect: DOMRect | null
}

type PreparedSidebarPinnedTargetTables = {
  sourcePinned: PreparedSidebarPinnedTargetTable | null
  sourceUnpinned: PreparedSidebarPinnedTargetTable | null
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
  const cachedPinnedDropGeometryRef = useRef<{
    geometry: SidebarPinnedDropGeometryClientRects | null
    signature: string
  }>({
    geometry: null,
    signature: '',
  })
  const pinnedPreviewMetricsRef = useRef<SidebarPinnedPreviewMetrics>({
    paddingLeft: 8,
    paddingRight: 8,
    paddingTop: 8,
  })
  const preparedPinnedTargetTablesRef = useRef<PreparedSidebarPinnedTargetTables>({
    sourcePinned: null,
    sourceUnpinned: null,
  })
  const geometrySignature = `${pinnedTabSlotEntriesLength}:${pinnedGroupRowsLength}:${shouldCollapseSinglePinnedDragOut ? '1' : '0'}`

  const setPinnedSectionElement = useCallback((element: HTMLDivElement | null) => {
    pinnedSectionRef.current = element
  }, [])
  const setPinnedGroupsSectionElement = useCallback((element: HTMLUListElement | null) => {
    pinnedGroupsSectionRef.current = element
    cachedPinnedDropGeometryRef.current = {
      geometry: null,
      signature: '',
    }
  }, [])

  const readPinnedBaseClientRects = useCallback(() => {
    const strip = stripRef.current
    const pinnedGroupsSection = pinnedGroupsSectionRef.current
    const scrollViewport = strip?.parentElement ?? pinnedGroupsSection?.parentElement ?? null
    return {
      listRect: strip?.getBoundingClientRect() ?? null,
      pinnedGroupsRect: pinnedGroupsSection?.getBoundingClientRect() ?? null,
      scrollViewportRect: scrollViewport?.getBoundingClientRect() ?? null,
      sectionRect: pinnedSectionRef.current?.getBoundingClientRect() ?? null,
    }
  }, [stripRef])

  const hasRenderedPinnedGroupRows = useCallback(() => {
    return pinnedGroupsSectionRef.current?.querySelector(
      '[data-row-kind="group-header"], [data-row-kind="group-tab"], [data-row-kind="group-empty"]',
    ) !== null
  }, [])

  const refreshPinnedDropGeometryClientRects = useCallback((): SidebarPinnedDropGeometryClientRects => {
    const {
      listRect,
      pinnedGroupsRect,
      scrollViewportRect,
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
      pinnedTabSlotEntriesLength,
      sectionRect,
      shouldCollapseSinglePinnedDragOut,
    })
    const visiblePinnedGroupsRect = resolveVisibleSidebarPinnedGroupDropZoneClientRect({
      pinnedGroupsRect,
      scrollViewportRect,
    })

    const section = pinnedSectionRef.current
    if (section) {
      const sectionStyles = window.getComputedStyle(section)
      pinnedPreviewMetricsRef.current = {
        paddingLeft: Number.parseFloat(sectionStyles.paddingLeft) || 0,
        paddingRight: Number.parseFloat(sectionStyles.paddingRight) || 0,
        paddingTop: Number.parseFloat(sectionStyles.paddingTop) || 0,
      }
    }

    const sourcePinnedTargetTable = prepareSidebarPinnedTargetTable({
      metrics: pinnedPreviewMetricsRef.current,
      pinnedTabSlotEntriesLength,
      sourcePinned: true,
      zoneRect: zoneRect
        ? {
            bottom: zoneRect.bottom,
            left: zoneRect.left,
            right: zoneRect.right,
            top: zoneRect.top,
          }
        : null,
    })
    if (
      section &&
      pinnedTabSlotEntriesLength > 0 &&
      !shouldCollapseSinglePinnedDragOut &&
      sourcePinnedTargetTable
    ) {
      section.style.setProperty(
        '--tabs-sidebar-pinned-anchor-margin',
        `${resolveSidebarPinnedSectionAnchorMarginPx(sourcePinnedTargetTable.rowCount)}px`,
      )
    } else {
      section?.style.removeProperty('--tabs-sidebar-pinned-anchor-margin')
    }

    const geometry = {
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
      groupDropZoneRect:
        visiblePinnedGroupsRect && hasRenderedPinnedGroupRows()
          ? new DOMRect(
              visiblePinnedGroupsRect.left,
              visiblePinnedGroupsRect.top,
              visiblePinnedGroupsRect.right - visiblePinnedGroupsRect.left,
              visiblePinnedGroupsRect.bottom - visiblePinnedGroupsRect.top,
            )
          : null,
    }
    preparedPinnedTargetTablesRef.current = {
      sourcePinned: sourcePinnedTargetTable,
      sourceUnpinned: prepareSidebarPinnedTargetTable({
        metrics: pinnedPreviewMetricsRef.current,
        pinnedTabSlotEntriesLength,
        sourcePinned: false,
        zoneRect: geometry.dropZoneRect,
      }),
    }
    cachedPinnedDropGeometryRef.current = {
      geometry,
      signature: geometrySignature,
    }
    return geometry
  }, [
    geometrySignature,
    hasRenderedPinnedGroupRows,
    pinnedTabSlotEntriesLength,
    readPinnedBaseClientRects,
    shouldCollapseSinglePinnedDragOut,
  ])

  const readPinnedDropGeometryClientRects = useCallback((): SidebarPinnedDropGeometryClientRects => {
    const cached = cachedPinnedDropGeometryRef.current
    if (
      cached.geometry &&
      cached.signature === geometrySignature &&
      isSidebarPinnedGroupDropGeometryCacheValid({
        hasCachedGroupDropZoneRect: cached.geometry.groupDropZoneRect !== null,
        hasRenderedPinnedGroupRows: hasRenderedPinnedGroupRows(),
      })
    ) {
      return cached.geometry
    }
    return refreshPinnedDropGeometryClientRects()
  }, [geometrySignature, hasRenderedPinnedGroupRows, refreshPinnedDropGeometryClientRects])

  const readPinnedDropZoneClientRect = useCallback((): DOMRect | null => {
    return readPinnedDropGeometryClientRects().dropZoneRect
  }, [readPinnedDropGeometryClientRects])

  const readPinnedBoundaryClientRect = useCallback((): DOMRect | null => {
    return readPinnedDropGeometryClientRects().boundaryRect
  }, [readPinnedDropGeometryClientRects])

  const readPinnedGroupDropZoneClientRect = useCallback((): DOMRect | null => {
    return readPinnedDropGeometryClientRects().groupDropZoneRect
  }, [readPinnedDropGeometryClientRects])

  useEffect(() => {
    refreshPinnedDropGeometryClientRects()

    const strip = stripRef.current
    const pinnedSection = pinnedSectionRef.current
    const pinnedGroupsSection = pinnedGroupsSectionRef.current
    const ro = new ResizeObserver(refreshPinnedDropGeometryClientRects)
    if (strip) ro.observe(strip)
    if (pinnedSection) ro.observe(pinnedSection)
    if (pinnedGroupsSection) ro.observe(pinnedGroupsSection)
    const scrollParent = strip?.parentElement ?? null
    scrollParent?.addEventListener('scroll', refreshPinnedDropGeometryClientRects, { passive: true })
    window.addEventListener('resize', refreshPinnedDropGeometryClientRects)

    return () => {
      ro.disconnect()
      scrollParent?.removeEventListener('scroll', refreshPinnedDropGeometryClientRects)
      window.removeEventListener('resize', refreshPinnedDropGeometryClientRects)
    }
  }, [refreshPinnedDropGeometryClientRects, stripRef])

  const readPreparedPinnedTargetTable = useCallback(
    (
      sourcePinned: boolean,
      zoneRect: SidebarPinnedDropZoneRect | null,
    ): PreparedSidebarPinnedTargetTable | null => {
      if (!zoneRect) return null
      const preparedTable = sourcePinned
        ? preparedPinnedTargetTablesRef.current.sourcePinned
        : preparedPinnedTargetTablesRef.current.sourceUnpinned
      if (
        preparedTable &&
        preparedTable.zoneRect.left === zoneRect.left &&
        preparedTable.zoneRect.right === zoneRect.right &&
        preparedTable.zoneRect.top === zoneRect.top &&
        preparedTable.zoneRect.bottom === zoneRect.bottom
      ) {
        return preparedTable
      }
      return prepareSidebarPinnedTargetTable({
        metrics: pinnedPreviewMetricsRef.current,
        pinnedTabSlotEntriesLength,
        sourcePinned,
        zoneRect,
      })
    },
    [pinnedTabSlotEntriesLength],
  )

  const readPinnedPreviewLayout = useCallback(
    (
      pointer: { clientX: number; clientY: number },
      options: { sourcePinned?: boolean; zoneRect?: DOMRect | null } = {},
    ) => {
      const zoneRect = options.zoneRect ?? readPinnedDropZoneClientRect()
      const target = resolvePreparedSidebarPinnedTarget(
        readPreparedPinnedTargetTable(Boolean(options.sourcePinned), zoneRect),
        pointer,
      )
      if (!target) return null

      return {
        index: target.index,
        rect: getScreenRect(new DOMRect(
          target.rect.left,
          target.rect.top,
          target.rect.width,
          target.rect.height,
        )),
      }
    },
    [readPinnedDropZoneClientRect, readPreparedPinnedTargetTable],
  )

  const readPinnedPreviewTargetTable = useCallback(
    (
      sourcePinned: boolean,
      zoneRect: DOMRect | null = null,
    ) => {
      const resolvedZoneRect = zoneRect ?? readPinnedDropZoneClientRect()
      return readPreparedPinnedTargetTable(sourcePinned, resolvedZoneRect)
    },
    [readPinnedDropZoneClientRect, readPreparedPinnedTargetTable],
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
    readPinnedPreviewTargetTable,
    readPinnedPreviewTargetScreenRect,
    readPinnedDropInsertionIndex,
  }
}
