import * as React from 'react'
import { Claude } from '@lobehub/icons'

export interface SubagentToolPresentationProps {
  active: boolean
  label: string
  hasError?: boolean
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
  shimmerStyle,
}: SubagentToolPresentationProps) {
  return (
    <div className="flex min-w-0 items-center gap-1.5 text-xs text-(--browser-chrome-icon)">
      <Claude size={14} className="shrink-0" />
      {active ? (
        <span style={shimmerStyle} className="min-w-0 truncate text-(--chat-browser-accent)">
          {label}
        </span>
      ) : (
        <span className={`min-w-0 truncate${hasError ? ' text-red-600 dark:text-red-400' : ''}`}>
          {label}
        </span>
      )}
    </div>
  )
}
