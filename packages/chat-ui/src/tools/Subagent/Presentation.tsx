import * as React from 'react'
import { Claude } from '@lobehub/icons'

export interface SubagentToolPresentationProps {
  active: boolean
  label: string
  hasError?: boolean
  wasCancelled?: boolean
  shimmerStyle?: React.CSSProperties
}

/**
 * One-line subagent row: a small mono Claude mark (matches the size/color of
 * the other tool-row glyphs) plus the live activity label
 * ("Running subagent: {description} · {last tool} · {n} tools · {s}s").
 */
export function SubagentToolPresentation({
  active,
  label,
  hasError,
  wasCancelled,
  shimmerStyle,
}: SubagentToolPresentationProps) {
  // A stopped row usually already carries a "Stopped background task" label
  // from the cancellation event; the suffix covers rows that never got one.
  const displayLabel = !active && wasCancelled && !label.startsWith('Stopped')
    ? `${label} · stopped`
    : label
  return (
    <div className="flex min-w-0 items-center gap-1.5 text-xs text-(--browser-chrome-icon)">
      <Claude size={14} className="shrink-0" />
      {active ? (
        <span style={shimmerStyle} className="min-w-0 truncate text-(--chat-browser-accent)">
          {label}
        </span>
      ) : (
        <span className={`min-w-0 truncate${hasError ? ' text-red-600 dark:text-red-400' : ''}`}>
          {displayLabel}
        </span>
      )}
    </div>
  )
}
