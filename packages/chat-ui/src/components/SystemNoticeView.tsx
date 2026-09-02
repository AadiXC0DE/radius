import * as React from 'react'
import { WifiOff } from 'lucide-react'

import { shimmerTextStyles } from '../styles/shimmerStyles'

export type SharedSystemNoticeLevel = 'info' | 'warning' | 'error'

export type SharedSystemItem = {
  kind: 'system'
  key: string
  level: SharedSystemNoticeLevel
  message: string
  display?: 'notice' | 'status'
  presentation?: 'stopped' | 'provider-backoff' | 'reconnecting' | 'steering'
  details?: Record<string, unknown>
  runId?: string
}

export function SystemNoticeView({
  item,
  isStreaming = false,
}: {
  item: SharedSystemItem
  isStreaming?: boolean
}) {
  if (item.display === 'status') {
    if (item.details?.projectionPending === true) {
      return (
        <div
          role="status"
          data-chat-projection-pending="true"
          data-chat-projection-height-aware="true"
          data-chat-projection-structural={
            [1, 2].includes(Number(
              (item.details?.projectionPendingRenderManifest as { version?: unknown } | undefined)?.version,
            ))
              ? 'true'
              : 'false'
          }
          aria-label={item.message}
          className="relative min-h-14 animate-pulse overflow-hidden py-1 text-neutral-200/80 dark:text-neutral-800/80"
          style={{ minHeight: 'var(--chat-projection-placeholder-height, 3.5rem)' }}
        >
          <span
            aria-hidden="true"
            className="absolute inset-y-1 left-0 w-[72%] rounded"
            style={{
              backgroundImage: 'repeating-linear-gradient(to bottom, currentColor 0 0.75rem, transparent 0.75rem 3rem)',
            }}
          />
          <span
            aria-hidden="true"
            className="absolute bottom-1 left-0 top-7 w-[54%] rounded opacity-80"
            style={{
              backgroundImage: 'repeating-linear-gradient(to bottom, currentColor 0 0.75rem, transparent 0.75rem 3rem)',
            }}
          />
          <span className="sr-only">{item.message}</span>
        </div>
      )
    }

    if (item.presentation === 'stopped') {
      return (
        <output className="block border-b border-neutral-200/80 pb-2 text-right text-[15px] font-normal leading-6 text-neutral-500 dark:border-neutral-800/80 dark:text-neutral-400">
          {item.message}
        </output>
      )
    }

    if (item.presentation === 'reconnecting') {
      return (
        <div
          role="status"
          data-streaming-style-part="reconnecting-status"
          className="inline-flex max-w-full items-center gap-1 text-sm leading-5 text-neutral-400 dark:text-neutral-500"
        >
          <WifiOff
            data-streaming-style-part="reconnecting-status-icon"
            className="size-3.5 shrink-0 text-current opacity-75"
            strokeWidth={1.8}
            aria-hidden="true"
          />
          <span
            data-streaming-style-part="reconnecting-status-text"
            className="min-w-0 truncate font-normal"
            style={isStreaming ? shimmerTextStyles : undefined}
          >
            {item.message}
          </span>
        </div>
      )
    }

    return (
      <div className="text-sm leading-6 text-neutral-400 dark:text-neutral-500">
        {item.message}
      </div>
    )
  }

  const tone =
    item.level === 'error'
      ? 'text-red-600 dark:text-red-400'
      : item.level === 'warning'
        ? 'text-amber-600 dark:text-amber-400'
        : 'text-neutral-500 dark:text-neutral-400'

  // The tone already conveys the level; a literal "[info]" prefix reads as
  // debug output next to the polished tool rows.
  return (
    <div className={`text-xs ${tone}`}>
      {item.message}
    </div>
  )
}
