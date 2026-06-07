import * as React from 'react'
import { CircleX, FileText, PencilLine, X } from 'lucide-react'
import { GradientSpinner } from '../../components/GradientSpinner'

export interface WriteToolPresentationProps {
  active: boolean
  wasCancelled: boolean
  hasError: boolean
  fileName?: string
  bytesWritten?: number
  isNewFile?: boolean
  shimmerStyle?: React.CSSProperties
  leading?: React.ReactNode
}

function getWriteStatusLabel({
  active,
  hasError,
  wasCancelled,
  isNewFile,
}: {
  active: boolean
  hasError: boolean
  wasCancelled: boolean
  isNewFile: boolean
}) {
  if (active) return 'Creating'
  if (hasError) return 'Failed'
  if (wasCancelled) return 'Cancelled'
  return isNewFile ? 'Created' : 'Wrote'
}

export function WriteToolPresentation({
  active,
  wasCancelled,
  hasError,
  fileName,
  bytesWritten,
  isNewFile = true,
  shimmerStyle,
  leading,
}: WriteToolPresentationProps) {
  const displayName = fileName || 'file'
  const statusLabel = getWriteStatusLabel({ active, hasError, wasCancelled, isNewFile })
  const compact = !active && !wasCancelled && !hasError

  if (compact) {
    return (
      <div className="inline-flex w-fit max-w-full items-center gap-1 self-start text-left leading-5 text-neutral-400 dark:text-neutral-500">
        <PencilLine className="size-3.5 shrink-0 text-current opacity-75" strokeWidth={1.8} />
        <span className="flex min-w-0 max-w-[min(56rem,calc(100vw-10rem))] items-center gap-1.5 overflow-hidden truncate text-sm leading-5">
          <span className="shrink-0 text-current">{statusLabel}</span>
          <span className="truncate text-current">{displayName}</span>
        </span>
      </div>
    )
  }

  return (
    <div className="overflow-hidden rounded-lg border border-(--chat-surface-border) text-xs">
      <header className="flex items-center gap-1.5 px-2 py-1.5 text-xs leading-3.5">
        {active ? (
          <GradientSpinner size={14} className="shrink-0 text-(--browser-chrome-icon)" />
        ) : hasError ? (
          <X className="size-3.5 shrink-0 text-red-400 dark:text-red-500" />
        ) : wasCancelled ? (
          <CircleX className="size-3.5 shrink-0 text-(--browser-chrome-icon)" />
        ) : leading ? (
          <span className="flex size-4 shrink-0 translate-y-[0.5px] items-center justify-center leading-none">{leading}</span>
        ) : (
          <FileText className="size-4 shrink-0 translate-y-[0.5px] text-(--browser-chrome-icon)" />
        )}

        <span
          className="flex min-w-0 translate-y-[0.5px] items-center gap-1 font-medium leading-3.5 text-(--browser-chrome-icon)"
          style={active ? shimmerStyle : undefined}
        >
          <span className={hasError ? 'shrink-0 text-red-500 dark:text-red-400' : 'shrink-0 text-(--browser-chrome-icon)'}>
            {statusLabel}
          </span>
          <span className="truncate font-normal text-(--browser-chrome-icon)">{displayName}</span>
        </span>

        {!active && typeof bytesWritten === 'number' ? (
          <span className="shrink-0 text-[9px] text-(--browser-chrome-icon)">
            {bytesWritten.toLocaleString()} bytes
          </span>
        ) : null}
      </header>
    </div>
  )
}
