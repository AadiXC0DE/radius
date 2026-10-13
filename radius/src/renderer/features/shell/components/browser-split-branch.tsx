import * as React from 'react'

import { useDragHandle } from '@renderer/shared/hooks/use-drag-handle'
import {
  findLeafByTabId,
  type TabSlotNode,
} from '@renderer/features/tabs/lib/tab-slots'
import { useBrowserShellFrame } from '@renderer/features/shell/contexts/browser-shell-frame-context'
import { BrowserSplitResizeHandle } from '@renderer/features/shell/components/browser-split-resize-handle'
import { BrowserSplitLayout } from '@renderer/features/shell/components/browser-split-layout'
import {
  resolveSplitResize,
  resolveSplitResizeFocusedSide,
  type SplitResizeFocusedSide,
} from '@renderer/features/shell/lib/browser-split-resize'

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
  const { activeCellId, activeTabId } = useBrowserShellFrame()
  const containerRef = React.useRef<HTMLDivElement | null>(null)
  const childElementsRef = React.useRef<Array<HTMLDivElement | null>>([])
  const sizes = resolveSizes(node)
  const focusedCellId = activeCellId ?? (
    activeTabId === null ? null : findLeafByTabId(node, activeTabId)?.id ?? null
  )

  return (
    <div ref={containerRef} className="browser-split-node" data-axis={node.axis}>
      {node.children.map((child, index) => (
        <React.Fragment key={child.id}>
          {index > 0 ? (
            <LegacyBranchResizeAffordance
              axis={node.axis}
              splitId={node.id}
              containerRef={containerRef}
              childElementsRef={childElementsRef}
              sizes={sizes}
              beforeIndex={index - 1}
              focusedSide={resolveSplitResizeFocusedSide({
                axis: node.axis,
                beforeNode: node.children[index - 1],
                afterNode: child,
                focusedCellId,
              })}
            />
          ) : null}
          <div
            ref={(element) => {
              childElementsRef.current[index] = element
            }}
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

interface LegacyBranchResizeAffordanceProps {
  axis: SplitNode['axis']
  splitId: string
  containerRef: React.RefObject<HTMLDivElement | null>
  childElementsRef: React.RefObject<Array<HTMLDivElement | null>>
  sizes: number[]
  beforeIndex: number
  focusedSide: SplitResizeFocusedSide
}

/**
 * DOM pointer-resize ownership exists only for explicit fallback layouts.
 * Keeping the hook graph in a separate component prevents native AppKit panes
 * from mounting a second gesture recognizer or body-cursor lifecycle.
 */
function LegacyBranchResizeAffordance({
  axis,
  splitId,
  containerRef,
  childElementsRef,
  sizes,
  beforeIndex,
  focusedSide,
}: LegacyBranchResizeAffordanceProps) {
  const { setSplitSizes } = useBrowserShellFrame()
  const startSizesRef = React.useRef<number[] | null>(null)
  const startFlexSpacePxRef = React.useRef<number>(0)
  const pendingSizesRef = React.useRef<number[] | null>(null)
  const resizeFrameRef = React.useRef<number | null>(null)

  const applyPendingResize = React.useCallback(() => {
    const nextSizes = pendingSizesRef.current
    if (!nextSizes) return

    for (const [index, size] of nextSizes.entries()) {
      const element = childElementsRef.current[index]
      if (element) element.style.flexGrow = String(size)
    }
  }, [childElementsRef])

  const scheduleLiveResize = React.useCallback((nextSizes: number[]) => {
    pendingSizesRef.current = nextSizes
    if (resizeFrameRef.current !== null) return
    resizeFrameRef.current = window.requestAnimationFrame(() => {
      resizeFrameRef.current = null
      applyPendingResize()
    })
  }, [applyPendingResize])

  const flushPendingResize = React.useCallback(() => {
    if (resizeFrameRef.current !== null) {
      window.cancelAnimationFrame(resizeFrameRef.current)
      resizeFrameRef.current = null
    }
    applyPendingResize()
  }, [applyPendingResize])

  const captureStart = React.useCallback(() => {
    const container = containerRef.current
    if (!container) return 0
    startFlexSpacePxRef.current = childElementsRef.current
      .slice(0, sizes.length)
      .reduce((total, element) => {
        if (!element) return total
        const childRect = element.getBoundingClientRect()
        return total + (axis === 'horizontal' ? childRect.width : childRect.height)
      }, 0)
    startSizesRef.current = sizes.slice()
    pendingSizesRef.current = sizes.slice()
    flushPendingResize()
    return 0
  }, [axis, childElementsRef, containerRef, flushPendingResize, sizes])

  const handleChange = React.useCallback(
    (deltaPx: number) => {
      const startSizes = startSizesRef.current
      if (!startSizes) return
      const resolved = resolveSplitResize({
        startSizes,
        beforeIndex,
        deltaPx,
        flexSpacePx: startFlexSpacePxRef.current,
        minPaneFraction: MIN_PANE_FRACTION,
      })
      if (!resolved) return
      scheduleLiveResize(resolved.sizes)
    },
    [beforeIndex, scheduleLiveResize],
  )

  const commitPendingSizes = React.useCallback(() => {
    flushPendingResize()
    const next = pendingSizesRef.current
    const start = startSizesRef.current
    pendingSizesRef.current = null
    startSizesRef.current = null
    if (!next || (start && next.every((size, index) => size === start[index]))) return
    setSplitSizes(splitId, next)
  }, [flushPendingResize, setSplitSizes, splitId])

  const { isDragging, onPointerDown } = useDragHandle({
    axis: axis === 'horizontal' ? 'x' : 'y',
    getCurrentValue: captureStart,
    onChange: handleChange,
    onDragEnd: commitPendingSizes,
  })

  useDragBodyCursor(isDragging, axis === 'horizontal' ? 'col-resize' : 'row-resize')

  return (
    <BrowserSplitResizeHandle
      axis={axis}
      isDragging={isDragging}
      focusedSide={focusedSide}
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
