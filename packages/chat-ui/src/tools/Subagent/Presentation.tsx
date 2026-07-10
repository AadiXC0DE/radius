import * as React from 'react'

import { brandMarkFor } from '../brandMarks'

export interface SubagentToolPresentationProps {
  active: boolean
  label: string
  hasError?: boolean
  wasCancelled?: boolean
  shimmerStyle?: React.CSSProperties
  /**
   * Harness brand mark id shown on the row (resolved via the brand mark
   * registry; unknown ids get the generic agent glyph). Defaults to the
   * Claude mark for rows that predate provider provenance.
   */
  brand?: string
}

/**
 * One-line subagent row styled like every other tool row (see
 * Write/Presentation.tsx for the shared recipe: text-sm/leading-5, neutral
 * gray, size-3.5 glyph at opacity-75, shimmer only while active). The brand
 * mark is the row's identity; everything else must not diverge.
 */
export function SubagentToolPresentation({
  active,
  label,
  hasError,
  wasCancelled,
  shimmerStyle,
  brand = 'claude',
}: SubagentToolPresentationProps) {
  // A stopped row usually already carries a "Stopped background task" label
  // from the cancellation event; the suffix covers rows that never got one.
  const displayLabel = !active && wasCancelled && !label.startsWith('Stopped')
    ? `${label} · stopped`
    : label
  const BrandMark = brandMarkFor(brand)
  return (
    <div className="inline-flex w-fit max-w-full items-center gap-1 self-start text-left leading-5 text-neutral-400 dark:text-neutral-500">
      <BrandMark size={14} className="size-3.5 shrink-0 text-current opacity-75" />
      <span className="flex min-w-0 max-w-[min(56rem,calc(100vw-10rem))] items-center overflow-hidden truncate text-sm leading-5">
        {active ? (
          <span className="min-w-0 truncate text-current" style={shimmerStyle}>
            {label}
          </span>
        ) : (
          <span className={`min-w-0 truncate${hasError ? ' text-red-600 dark:text-red-400' : ''}`}>
            {displayLabel}
          </span>
        )}
      </span>
    </div>
  )
}
