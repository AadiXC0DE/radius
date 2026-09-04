import * as React from 'react'

import type { SplitResizeFocusedSide } from '@renderer/features/shell/lib/browser-split-resize'

interface BrowserSplitResizeHandleProps {
  axis: 'horizontal' | 'vertical'
  isDragging: boolean
  focusedSide: SplitResizeFocusedSide
  onPointerDown: (event: React.PointerEvent<HTMLDivElement>) => void
}

/**
 * Visual + interactive resize handle between two `BrowserSplitBranch`
 * children. Pointer-down propagation is handled by the parent branch,
 * which owns the size accumulator + cursor styling.
 */
export function BrowserSplitResizeHandle({
  axis,
  isDragging,
  focusedSide,
  onPointerDown,
}: BrowserSplitResizeHandleProps) {
  return (
    <div
      className="browser-split-resize-handle"
      data-axis={axis}
      data-dragging={isDragging ? 'true' : 'false'}
      data-focused-side={focusedSide}
      aria-hidden="true"
      onPointerDown={onPointerDown}
    >
      <div className="browser-split-resize-affordance" />
    </div>
  )
}
