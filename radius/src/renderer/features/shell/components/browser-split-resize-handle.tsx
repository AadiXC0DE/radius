import * as React from 'react'

interface BrowserSplitResizeHandleProps {
  axis: 'horizontal' | 'vertical'
  onPointerDown: (event: React.PointerEvent<HTMLDivElement>) => void
}

/**
 * Visual + interactive resize handle between two `BrowserSplitBranch`
 * children. Pointer-down propagation is handled by the parent branch,
 * which owns the size accumulator + cursor styling.
 */
export function BrowserSplitResizeHandle({
  axis,
  onPointerDown,
}: BrowserSplitResizeHandleProps) {
  return (
    <div
      className="browser-split-resize-handle"
      data-axis={axis}
      aria-hidden="true"
      onPointerDown={onPointerDown}
    >
      <div className="browser-split-resize-affordance" />
    </div>
  )
}
