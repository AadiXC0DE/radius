/**
 * Deterministic-height virtual list for the diff panel.
 *
 * One continuous list over the whole diff: rows carry height estimates that
 * are computable before content renders (monospace, fixed line height), so
 * total height and the scrollbar are stable from the first frame. Rendered
 * rows are measured with a ResizeObserver; when a measurement disagrees with
 * the estimate the row's height is corrected and the scroll position is
 * anchored by exact arithmetic — zero jump when estimates are right,
 * graceful when wrong. This replaces the previous paging ("Load 50 more"),
 * IntersectionObserver loading, and per-row scroll-preservation hacks.
 */
import * as React from 'react'

import {
  beginDiffVirtualListWork,
  recordDiffMeasurements,
  recordDiffScrollEvent,
  recordDiffVirtualListAnchor,
  recordDiffVirtualListCommit,
  recordDiffVirtualListLayout,
} from '../lib/project-git-diff-scroll-profile'

export type VirtualListRow = {
  key: string
  /** Height estimate used until the rendered row is measured. */
  estimatedHeight: number
  /** Changes whenever same-height row content should be remeasured. */
  measurementIdentity?: string
}

export type VirtualListMeasurementSnapshot = {
  estimatedHeight: number
  measurementIdentity: string
}

export type VirtualListHandle = {
  scrollToIndex: (index: number, options?: { align?: 'start' | 'center' }) => void
  scrollToTop: () => void
}

type VirtualListProps = {
  rows: VirtualListRow[]
  renderRow: (row: VirtualListRow, index: number) => React.ReactNode
  className?: string
  style?: React.CSSProperties
  /** Extra pixels rendered above and below the viewport. */
  overscanPx?: number
  /** Rendered after the last row, inside the scrolled content. */
  footer?: React.ReactNode
  onVisibleRangeChange?: (startIndex: number, endIndex: number) => void
  /** Fires whenever a rendered row's measured height is recorded. */
  onRowMeasured?: (measurement: {
    key: string
    measuredHeight: number
    estimatedHeight: number | null
    element: HTMLElement
  }) => void
}

const DEFAULT_OVERSCAN_PX = 600

export type VirtualListVisibleRange = {
  startIndex: number
  endIndex: number
}

export type VirtualListLayout = {
  offsets: number[]
  rowKeys: string[]
  rowIndexByKey: Map<string, number>
  estimatesByKey: Map<string, number>
  totalHeight: number
}

/** Prefix-sum offsets; result[i] is the top of row i, result[n] the total. */
export function computeRowOffsets(heights: number[]): number[] {
  const offsets = new Array<number>(heights.length + 1)
  offsets[0] = 0
  for (let index = 0; index < heights.length; index += 1) {
    offsets[index + 1] = offsets[index] + heights[index]
  }
  return offsets
}

/** Index of the row containing `top` (first row whose bottom is above it). */
export function findRowIndexAt(offsets: number[], top: number): number {
  const rowCount = offsets.length - 1
  if (rowCount <= 0) return 0
  let low = 0
  let high = rowCount - 1
  while (low < high) {
    const middle = (low + high) >> 1
    if (offsets[middle + 1] <= top) {
      low = middle + 1
    } else {
      high = middle
    }
  }
  return low
}

/**
 * A row whose estimate or measurement identity changed is re-rendering with
 * different content (placeholder → skeleton → loaded body), so its old
 * measured height describes content that no longer exists. Drop those
 * measurements before heights derive, so the fresh estimate positions the rows
 * below in the same render instead of painting the grown content underneath
 * them until a ResizeObserver round-trip lands. Also prunes both caches to the
 * live row set. Idempotent, so re-renders and StrictMode double-invokes
 * converge.
 * Returns whether anything was dropped.
 */
export function dropStaleMeasurements(
  rows: VirtualListRow[],
  previousMeasurements: Map<string, VirtualListMeasurementSnapshot>,
  measuredHeights: Map<string, number>,
): boolean {
  let dropped = false
  const liveKeys = new Set<string>()
  for (const row of rows) {
    liveKeys.add(row.key)
    const measurementIdentity = row.measurementIdentity ?? ''
    const previous = previousMeasurements.get(row.key)
    if (
      previous !== undefined
      && (
        previous.estimatedHeight !== row.estimatedHeight
        || previous.measurementIdentity !== measurementIdentity
      )
    ) {
      dropped = measuredHeights.delete(row.key) || dropped
    }
    previousMeasurements.set(row.key, {
      estimatedHeight: row.estimatedHeight,
      measurementIdentity,
    })
  }
  for (const key of Array.from(previousMeasurements.keys())) {
    if (!liveKeys.has(key)) previousMeasurements.delete(key)
  }
  for (const key of Array.from(measuredHeights.keys())) {
    if (!liveKeys.has(key)) measuredHeights.delete(key)
  }
  return dropped
}

export function findVisibleRange(
  offsets: number[],
  scrollTop: number,
  viewportHeight: number,
  overscanPx: number,
): { startIndex: number; endIndex: number } {
  const rowCount = offsets.length - 1
  if (rowCount <= 0) return { startIndex: 0, endIndex: -1 }
  const startIndex = findRowIndexAt(offsets, Math.max(0, scrollTop - overscanPx))
  const endIndex = findRowIndexAt(
    offsets,
    Math.min(offsets[rowCount], scrollTop + viewportHeight + overscanPx),
  )
  return { startIndex, endIndex: Math.min(endIndex, rowCount - 1) }
}

/**
 * Build the immutable list-wide layout snapshot. This is intentionally kept
 * separate from viewport state: callers cache it until rows or measurements
 * change, while scroll events only binary-search its offsets.
 */
export function createVirtualListLayout(
  rows: VirtualListRow[],
  measuredHeights: ReadonlyMap<string, number>,
): VirtualListLayout {
  const offsets = new Array<number>(rows.length + 1)
  const rowKeys = new Array<string>(rows.length)
  const rowIndexByKey = new Map<string, number>()
  const estimatesByKey = new Map<string, number>()
  offsets[0] = 0

  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index]
    const key = row.key
    rowKeys[index] = key
    rowIndexByKey.set(key, index)
    estimatesByKey.set(key, row.estimatedHeight)
    offsets[index + 1] = offsets[index]
      + (measuredHeights.get(key) ?? row.estimatedHeight)
  }

  return {
    offsets,
    rowKeys,
    rowIndexByKey,
    estimatesByKey,
    totalHeight: offsets[rows.length] ?? 0,
  }
}

export function areVisibleRangesEqual(
  left: VirtualListVisibleRange,
  right: VirtualListVisibleRange,
): boolean {
  return left.startIndex === right.startIndex && left.endIndex === right.endIndex
}

export function shouldRecordMeasuredHeight(
  knownHeight: number | undefined,
  estimatedHeight: number | undefined,
  measuredHeight: number,
): boolean {
  const expectedHeight = knownHeight ?? estimatedHeight
  return expectedHeight === undefined || Math.abs(expectedHeight - measuredHeight) > 0.5
}

/**
 * Preserve the row at the top of the viewport across a genuine layout
 * change. Scroll-only updates never call this function.
 */
export function resolveAnchoredScrollTop(
  previousLayout: Pick<VirtualListLayout, 'offsets' | 'rowKeys'>,
  nextLayout: Pick<VirtualListLayout, 'offsets' | 'rowIndexByKey'>,
  previousScrollTop: number,
): number | null {
  if (previousLayout.rowKeys.length === 0 || nextLayout.offsets.length <= 1) return null
  const anchorIndex = findRowIndexAt(previousLayout.offsets, previousScrollTop)
  const anchorKey = previousLayout.rowKeys[anchorIndex]
  const nextIndex = nextLayout.rowIndexByKey.get(anchorKey)
  if (nextIndex === undefined) return null
  const offsetWithinAnchor = previousScrollTop - previousLayout.offsets[anchorIndex]
  const nextHeight = nextLayout.offsets[nextIndex + 1] - nextLayout.offsets[nextIndex]
  return nextLayout.offsets[nextIndex] + Math.min(offsetWithinAnchor, nextHeight)
}

const VirtualListImpl = React.forwardRef<VirtualListHandle, VirtualListProps>(function VirtualList(
  {
    rows,
    renderRow,
    className,
    style,
    overscanPx = DEFAULT_OVERSCAN_PX,
    footer,
    onVisibleRangeChange,
    onRowMeasured,
  }: VirtualListProps,
  handleRef,
) {
  const commitStartedAt = beginDiffVirtualListWork()
  const containerRef = React.useRef<HTMLDivElement | null>(null)
  const measuredHeightsRef = React.useRef(new Map<string, number>())
  const scrollTopRef = React.useRef(0)
  const viewportHeightRef = React.useRef(0)
  const overscanPxRef = React.useRef(overscanPx)
  overscanPxRef.current = overscanPx
  const [measurementVersion, setMeasurementVersion] = React.useState(0)

  const previousMeasurementsRef = React.useRef(new Map<string, VirtualListMeasurementSnapshot>())
  // Content transitions invalidate measurements before the next immutable
  // layout is built. The O(N) work below runs only when rows or measurements
  // change, never from scroll position updates.
  const layout = React.useMemo(() => {
    void measurementVersion // ResizeObserver invalidation for the mutable height cache.
    const layoutStartedAt = beginDiffVirtualListWork()
    dropStaleMeasurements(rows, previousMeasurementsRef.current, measuredHeightsRef.current)
    const nextLayout = createVirtualListLayout(rows, measuredHeightsRef.current)
    const range = findVisibleRange(
      nextLayout.offsets,
      scrollTopRef.current,
      viewportHeightRef.current,
      overscanPxRef.current,
    )
    recordDiffVirtualListLayout({
      startedAt: layoutStartedAt,
      rowCount: rows.length,
      startIndex: range.startIndex,
      endIndex: range.endIndex,
      scrollTop: scrollTopRef.current,
    })
    return nextLayout
  }, [measurementVersion, rows])
  const layoutRef = React.useRef(layout)
  layoutRef.current = layout

  const [visibleRange, setVisibleRange] = React.useState<VirtualListVisibleRange>(() =>
    findVisibleRange(layout.offsets, 0, 0, overscanPx),
  )
  const visibleRangeRef = React.useRef(visibleRange)
  visibleRangeRef.current = visibleRange

  const publishVisibleRange = React.useCallback((nextScrollTop: number, nextViewportHeight: number) => {
    const nextRange = findVisibleRange(
      layoutRef.current.offsets,
      nextScrollTop,
      nextViewportHeight,
      overscanPxRef.current,
    )
    if (areVisibleRangesEqual(visibleRangeRef.current, nextRange)) return false
    visibleRangeRef.current = nextRange
    setVisibleRange(nextRange)
    return true
  }, [])

  React.useLayoutEffect(() => {
    recordDiffVirtualListCommit(commitStartedAt)
  })

  // Anchor preservation is keyed to the immutable layout identity. Visible
  // range commits during scrolling reuse the same layout and cannot enter
  // this effect or write scrollTop.
  const previousLayoutRef = React.useRef<{
    layout: VirtualListLayout
    scrollTop: number
  } | null>(null)
  React.useLayoutEffect(() => {
    const anchorStartedAt = beginDiffVirtualListWork()
    const container = containerRef.current
    const previous = previousLayoutRef.current
    let adjustedScrollTop = false
    if (container && previous) {
      const target = resolveAnchoredScrollTop(previous.layout, layout, previous.scrollTop)
      if (target !== null && Math.abs(target - container.scrollTop) > 0.5) {
        container.scrollTop = target
        scrollTopRef.current = container.scrollTop
        adjustedScrollTop = true
      }
    }
    previousLayoutRef.current = {
      layout,
      scrollTop: container?.scrollTop ?? 0,
    }
    if (container) {
      publishVisibleRange(container.scrollTop, container.clientHeight)
    }
    recordDiffVirtualListAnchor({
      startedAt: anchorStartedAt,
      rowCount: rows.length,
      adjustedScrollTop,
    })
  }, [layout, publishVisibleRange, rows.length])

  const estimatesByKeyRef = React.useRef(layout.estimatesByKey)
  estimatesByKeyRef.current = layout.estimatesByKey
  const onRowMeasuredRef = React.useRef(onRowMeasured)
  onRowMeasuredRef.current = onRowMeasured

  const rowObserverRef = React.useRef<ResizeObserver | null>(null)
  const getRowObserver = React.useCallback((): ResizeObserver | null => {
    if (rowObserverRef.current) return rowObserverRef.current
    if (typeof ResizeObserver === 'undefined') return null
    rowObserverRef.current = new ResizeObserver((entries) => {
      let changed = false
      const changedMeasurements: Array<{
        key: string
        expectedHeight: number
        measuredHeight: number
      }> = []
      for (const entry of entries) {
        const element = entry.target
        if (!(element instanceof HTMLElement)) continue
        const key = element.dataset.virtualRowKey
        if (!key) continue
        const measuredHeight = entry.borderBoxSize?.[0]?.blockSize
          ?? element.getBoundingClientRect().height
        if (measuredHeight <= 0) continue
        const known = measuredHeightsRef.current.get(key)
        const estimated = estimatesByKeyRef.current.get(key)
        if (!shouldRecordMeasuredHeight(known, estimated, measuredHeight)) continue
        const expected = known ?? estimated
        if (expected !== undefined) {
          changedMeasurements.push({ key, expectedHeight: expected, measuredHeight })
        }
        measuredHeightsRef.current.set(key, measuredHeight)
        onRowMeasuredRef.current?.({
          key,
          measuredHeight,
          estimatedHeight: estimated ?? null,
          element,
        })
        changed = true
      }
      if (changed) {
        recordDiffMeasurements(changedMeasurements)
        setMeasurementVersion((version) => version + 1)
      }
    })
    return rowObserverRef.current
  }, [])

  React.useEffect(() => () => {
    rowObserverRef.current?.disconnect()
    rowObserverRef.current = null
  }, [])

  const observeRow = React.useCallback((element: HTMLDivElement | null) => {
    if (!element) return
    getRowObserver()?.observe(element)
  }, [getRowObserver])

  React.useLayoutEffect(() => {
    const container = containerRef.current
    if (!container) return undefined
    const updateViewportHeight = () => {
      viewportHeightRef.current = container.clientHeight
      publishVisibleRange(container.scrollTop, container.clientHeight)
    }
    updateViewportHeight()
    if (typeof ResizeObserver === 'undefined') return undefined
    const viewportObserver = new ResizeObserver(() => {
      updateViewportHeight()
    })
    viewportObserver.observe(container)
    return () => viewportObserver.disconnect()
  }, [publishVisibleRange])

  React.useLayoutEffect(() => {
    const container = containerRef.current
    if (!container) return
    publishVisibleRange(container.scrollTop, container.clientHeight)
  }, [overscanPx, publishVisibleRange])

  const handleScroll = React.useCallback((event: React.UIEvent<HTMLDivElement>) => {
    const nextScrollTop = event.currentTarget.scrollTop
    recordDiffScrollEvent(nextScrollTop, rows.length)
    scrollTopRef.current = nextScrollTop
    if (previousLayoutRef.current) {
      previousLayoutRef.current.scrollTop = nextScrollTop
    }
    publishVisibleRange(nextScrollTop, viewportHeightRef.current)
  }, [publishVisibleRange, rows.length])

  const applyScrollTop = React.useCallback((value: number) => {
    const container = containerRef.current
    if (!container) return
    container.scrollTop = value
    scrollTopRef.current = container.scrollTop
    if (previousLayoutRef.current) {
      previousLayoutRef.current.scrollTop = container.scrollTop
    }
    publishVisibleRange(container.scrollTop, viewportHeightRef.current)
  }, [publishVisibleRange])

  React.useImperativeHandle(handleRef, () => ({
    scrollToIndex: (index: number, options: { align?: 'start' | 'center' } = {}) => {
      const currentOffsets = layoutRef.current.offsets
      const clamped = Math.max(0, Math.min(index, currentOffsets.length - 2))
      const rowTop = currentOffsets[clamped] ?? 0
      const rowBottom = currentOffsets[clamped + 1] ?? rowTop
      const target = options.align === 'center'
        ? rowTop - Math.max(0, (viewportHeightRef.current - (rowBottom - rowTop)) / 2)
        : rowTop
      applyScrollTop(target)
    },
    scrollToTop: () => applyScrollTop(0),
  }), [applyScrollTop])

  React.useEffect(() => {
    if (!onVisibleRangeChange || visibleRange.endIndex < visibleRange.startIndex) return
    onVisibleRangeChange(visibleRange.startIndex, visibleRange.endIndex)
  }, [onVisibleRangeChange, visibleRange.endIndex, visibleRange.startIndex])

  const visibleRows: React.ReactNode[] = []
  for (
    let index = visibleRange.startIndex;
    index <= visibleRange.endIndex && index < rows.length;
    index += 1
  ) {
    const row = rows[index]
    visibleRows.push(
      <div
        key={row.key}
        ref={observeRow}
        data-virtual-row-key={row.key}
        style={{ position: 'absolute', top: layout.offsets[index], left: 0, right: 0 }}
      >
        {renderRow(row, index)}
      </div>,
    )
  }

  return (
    <div
      ref={containerRef}
      className={className}
      style={style}
      onScroll={handleScroll}
      data-project-git-virtual-list=""
    >
      <div style={{ position: 'relative', height: layout.totalHeight, minWidth: 0 }}>
        {visibleRows}
      </div>
      {footer}
    </div>
  )
})

export const VirtualList = React.memo(VirtualListImpl)
