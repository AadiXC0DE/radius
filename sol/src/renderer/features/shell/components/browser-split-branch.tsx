import * as React from 'react'

import { useDragHandle } from '@renderer/shared/hooks/use-drag-handle'
import { type TabSlotNode } from '@renderer/features/tabs/lib/tab-slots'
import { useBrowserShellFrame } from '@renderer/features/shell/contexts/browser-shell-frame-context'
import { BrowserSplitResizeHandle } from '@renderer/features/shell/components/browser-split-resize-handle'
import { BrowserSplitLayout } from '@renderer/features/shell/components/browser-split-layout'

const MIN_PANE_FRACTION = 0.12

type SplitNode = Extract<TabSlotNode, { kind: 'split' }>

interface BrowserSplitBranchProps {
  node: SplitNode
}

/**
 * Resolve the per-child flex weights for a split node. Uses the
 * persisted `node.sizes` when present and well-formed; otherwise
 * derives equal fractions for the current child count. Pure function
 * called during render so the resize-state lives in `TabSlotSplit`
 * instead of branch-local React state.
 */
function resolveSizes(node: SplitNode): number[] {
  const childCount = node.children.length
  if (childCount === 0) return []
  if (node.sizes && node.sizes.length === childCount) {
    return node.sizes.slice()
  }
  return new Array(childCount).fill(1 / childCount)
}

/**
 * One level of the split tree's recursion: lays out the branch's
 * children with flex-grow weights and renders a resize affordance
 * between each pair. The `sizes` array is derived from `node.sizes`
 * during render and persisted through the frame context's
 * `setSplitSizes`, so resize results survive re-renders, HMR, and
 * tear-out/recombine without a sync effect.
 */
export const BrowserSplitBranch = React.memo(function BrowserSplitBranch({
  node,
}: BrowserSplitBranchProps) {
  const containerRef = React.useRef<HTMLDivElement | null>(null)
  const sizes = resolveSizes(node)

  return (
    <div ref={containerRef} className="browser-split-node" data-axis={node.axis}>
      {node.children.map((child, index) => (
        <React.Fragment key={child.id}>
          {index > 0 ? (
            <BranchResizeAffordance
              axis={node.axis}
              splitId={node.id}
              containerRef={containerRef}
              sizes={sizes}
              beforeIndex={index - 1}
            />
          ) : null}
          <div
            className="browser-split-child"
            style={{
              flexGrow: sizes[index] ?? 1,
              flexShrink: 1,
              flexBasis: 0,
            }}
          >
            <BrowserSplitLayout node={child} />
          </div>
        </React.Fragment>
      ))}
    </div>
  )
})

interface BranchResizeAffordanceProps {
  axis: SplitNode['axis']
  splitId: string
  containerRef: React.RefObject<HTMLDivElement | null>
  sizes: number[]
  beforeIndex: number
}

function BranchResizeAffordance({
  axis,
  splitId,
  containerRef,
  sizes,
  beforeIndex,
}: BranchResizeAffordanceProps) {
  const { setSplitSizes } = useBrowserShellFrame()
  const startSizesRef = React.useRef<number[] | null>(null)
  const startTotalPxRef = React.useRef<number>(0)

  const captureStart = React.useCallback(() => {
    const container = containerRef.current
    if (!container) return 0
    const rect = container.getBoundingClientRect()
    startTotalPxRef.current = axis === 'horizontal' ? rect.width : rect.height
    startSizesRef.current = sizes.slice()
    return 0
  }, [axis, containerRef, sizes])

  const handleChange = React.useCallback(
    (deltaPx: number) => {
      const startSizes = startSizesRef.current
      const totalPx = startTotalPxRef.current
      if (!startSizes || totalPx <= 0) return
      const delta = deltaPx / totalPx
      const before = Math.max(MIN_PANE_FRACTION, startSizes[beforeIndex] + delta)
      const after = Math.max(MIN_PANE_FRACTION, startSizes[beforeIndex + 1] - delta)
      const pairTotal = startSizes[beforeIndex] + startSizes[beforeIndex + 1]
      if (before + after > pairTotal) return
      const next = startSizes.slice()
      next[beforeIndex] = before
      next[beforeIndex + 1] = after
      setSplitSizes(splitId, next)
    },
    [beforeIndex, setSplitSizes, splitId],
  )

  const { isDragging, onPointerDown } = useDragHandle({
    axis: axis === 'horizontal' ? 'x' : 'y',
    getCurrentValue: captureStart,
    onChange: handleChange,
  })

  useDragBodyCursor(isDragging, axis === 'horizontal' ? 'col-resize' : 'row-resize')

  return (
    <BrowserSplitResizeHandle
      axis={axis}
      onPointerDown={(event) => {
        event.preventDefault()
        onPointerDown(event)
      }}
    />
  )
}

function useDragBodyCursor(active: boolean, cursor: 'col-resize' | 'row-resize'): void {
  React.useEffect(() => {
    if (!active) return
    const previousCursor = document.body.style.cursor
    const previousUserSelect = document.body.style.userSelect
    document.body.style.cursor = cursor
    document.body.style.userSelect = 'none'
    return () => {
      document.body.style.cursor = previousCursor
      document.body.style.userSelect = previousUserSelect
    }
  }, [active, cursor])
}
