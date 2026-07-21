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

export const VirtualList = React.forwardRef(function VirtualList(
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
  handleRef: React.ForwardedRef<VirtualListHandle>,
) {
  const containerRef = React.useRef<HTMLDivElement | null>(null)
  const measuredHeightsRef = React.useRef(new Map<string, number>())
  const scrollTopRef = React.useRef(0)
  const [scrollTop, setScrollTop] = React.useState(0)
  const [viewportHeight, setViewportHeight] = React.useState(0)
  const viewportHeightRef = React.useRef(0)
  const [, setMeasurementVersion] = React.useState(0)

  // Content transitions invalidate measurements during render, before heights
  // derive: the rows below an expanding row move down in this same render
  // instead of after an effect-driven second commit.
  const previousMeasurementsRef = React.useRef<Map<string, VirtualListMeasurementSnapshot> | null>(null)
  previousMeasurementsRef.current ??= new Map<string, VirtualListMeasurementSnapshot>()
  dropStaleMeasurements(rows, previousMeasurementsRef.current, measuredHeightsRef.current)

  const heights = rows.map((row) =>
    measuredHeightsRef.current.get(row.key) ?? row.estimatedHeight,
  )
  const offsets = computeRowOffsets(heights)
  const totalHeight = offsets[rows.length] ?? 0
  const { startIndex, endIndex } = findVisibleRange(offsets, scrollTop, viewportHeight, overscanPx)

  // Anchor preservation: whenever layout inputs change, keep the row at the
  // top of the viewport at the same on-screen position by exact arithmetic.
  const previousLayoutRef = React.useRef<{
    offsets: number[]
    rowKeys: string[]
    scrollTop: number
  } | null>(null)
  const rowKeys = rows.map((row) => row.key)
  React.useLayoutEffect(() => {
    const container = containerRef.current
    const previous = previousLayoutRef.current
    if (container && previous && previous.rowKeys.length > 0 && rows.length > 0) {
      const anchorIndex = findRowIndexAt(previous.offsets, previous.scrollTop)
      const anchorKey = previous.rowKeys[anchorIndex]
      const offsetWithinAnchor = previous.scrollTop - previous.offsets[anchorIndex]
      const nextIndex = rowKeys.indexOf(anchorKey)
      if (nextIndex >= 0) {
        const nextHeight = offsets[nextIndex + 1] - offsets[nextIndex]
        const target = offsets[nextIndex] + Math.min(offsetWithinAnchor, nextHeight)
        if (Math.abs(target - container.scrollTop) > 0.5) {
          container.scrollTop = target
          scrollTopRef.current = container.scrollTop
          setScrollTop(container.scrollTop)
        }
      }
    }
    previousLayoutRef.current = {
      offsets,
      rowKeys,
      scrollTop: container?.scrollTop ?? 0,
    }
  }, [offsets, rowKeys, rows.length])

  const estimatesByKeyRef = React.useRef(new Map<string, number>())
  estimatesByKeyRef.current = new Map(rows.map((row) => [row.key, row.estimatedHeight]))
  const onRowMeasuredRef = React.useRef(onRowMeasured)
  onRowMeasuredRef.current = onRowMeasured

  const rowObserverRef = React.useRef<ResizeObserver | null>(null)
  const getRowObserver = React.useCallback((): ResizeObserver | null => {
    if (rowObserverRef.current) return rowObserverRef.current
    if (typeof ResizeObserver === 'undefined') return null
    rowObserverRef.current = new ResizeObserver((entries) => {
      let changed = false
      for (const entry of entries) {
        const element = entry.target
        if (!(element instanceof HTMLElement)) continue
        const key = element.dataset.virtualRowKey
        if (!key) continue
        const measuredHeight = entry.borderBoxSize?.[0]?.blockSize
          ?? element.getBoundingClientRect().height
        if (measuredHeight <= 0) continue
        const known = measuredHeightsRef.current.get(key)
        if (known !== undefined && Math.abs(known - measuredHeight) <= 0.5) continue
        measuredHeightsRef.current.set(key, measuredHeight)
        onRowMeasuredRef.current?.({
          key,
          measuredHeight,
          estimatedHeight: estimatesByKeyRef.current.get(key) ?? null,
          element,
        })
        changed = true
      }
      if (changed) setMeasurementVersion((version) => version + 1)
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
      setViewportHeight(container.clientHeight)
    }
    updateViewportHeight()
    if (typeof ResizeObserver === 'undefined') return undefined
    const viewportObserver = new ResizeObserver(() => {
      updateViewportHeight()
    })
    viewportObserver.observe(container)
    return () => viewportObserver.disconnect()
  }, [])

  const handleScroll = React.useCallback((event: React.UIEvent<HTMLDivElement>) => {
    const nextScrollTop = event.currentTarget.scrollTop
    scrollTopRef.current = nextScrollTop
    setScrollTop(nextScrollTop)
    if (previousLayoutRef.current) {
      previousLayoutRef.current.scrollTop = nextScrollTop
    }
  }, [])

  const applyScrollTop = React.useCallback((value: number) => {
    const container = containerRef.current
    if (!container) return
    container.scrollTop = value
    scrollTopRef.current = container.scrollTop
    setScrollTop(container.scrollTop)
    if (previousLayoutRef.current) {
      previousLayoutRef.current.scrollTop = container.scrollTop
    }
  }, [])

  const offsetsRef = React.useRef(offsets)
  offsetsRef.current = offsets
  React.useImperativeHandle(handleRef, () => ({
    scrollToIndex: (index: number, options: { align?: 'start' | 'center' } = {}) => {
      const currentOffsets = offsetsRef.current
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
    if (!onVisibleRangeChange || endIndex < startIndex) return
    onVisibleRangeChange(startIndex, endIndex)
  }, [onVisibleRangeChange, startIndex, endIndex])

  const visibleRows: React.ReactNode[] = []
  for (let index = startIndex; index <= endIndex && index < rows.length; index += 1) {
    const row = rows[index]
    visibleRows.push(
      <div
        key={row.key}
        ref={observeRow}
        data-virtual-row-key={row.key}
        style={{ position: 'absolute', top: offsets[index], left: 0, right: 0 }}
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
      <div style={{ position: 'relative', height: totalHeight, minWidth: 0 }}>
        {visibleRows}
      </div>
      {footer}
    </div>
  )
})
