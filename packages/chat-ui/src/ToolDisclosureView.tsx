import * as React from 'react'

export interface ToolDisclosureViewProps {
  active: boolean
  activeLabel: React.ReactNode
  summaryLabel: React.ReactNode
  details?: React.ReactNode
  className?: string
  detailsClassName?: string
  shimmerStyle?: React.CSSProperties
}

export function ToolDisclosureView({
  active,
  activeLabel,
  summaryLabel,
  details,
  className,
  detailsClassName,
  shimmerStyle,
}: ToolDisclosureViewProps) {
  if (active) {
    return (
      <div className={className ?? 'flex items-center gap-1.5 text-xs text-neutral-600 dark:text-neutral-300'}>
        <span style={shimmerStyle}>{activeLabel}</span>
      </div>
    )
  }

  if (!details) {
    return (
      <div className={className ?? 'flex items-center gap-1.5 text-xs text-neutral-600 dark:text-neutral-300'}>
        {summaryLabel}
      </div>
    )
  }

  return (
    <details
      className="group border border-transparent bg-transparent open:bg-transparent dark:bg-transparent open:dark:bg-transparent focus-within:bg-transparent focus:bg-transparent hover:bg-transparent active:bg-transparent"
      style={{ backgroundColor: 'transparent' }}
    >
      <summary
        className="cursor-pointer list-none bg-transparent hover:bg-transparent focus:outline-none focus-visible:outline-none focus:bg-transparent focus-visible:bg-transparent active:bg-transparent group-open:bg-transparent"
        style={{ backgroundColor: 'transparent' }}
      >
        <header className={className ?? 'flex items-center gap-1.5 text-xs text-neutral-600 dark:text-neutral-300'}>
          {summaryLabel}
        </header>
      </summary>
      <div className={detailsClassName ?? 'mt-2 text-xs text-neutral-800 dark:text-neutral-100'} style={{ backgroundColor: 'transparent' }}>
        {details}
      </div>
    </details>
  )
}
