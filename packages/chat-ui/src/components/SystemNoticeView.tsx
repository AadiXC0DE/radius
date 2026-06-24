import * as React from 'react'

export type SharedSystemNoticeLevel = 'info' | 'warning' | 'error'

export type SharedSystemItem = {
  kind: 'system'
  key: string
  level: SharedSystemNoticeLevel
  message: string
  display?: 'notice' | 'status'
  presentation?: 'stopped' | 'provider-backoff' | 'steering' | 'steer-anchor'
  details?: Record<string, unknown>
  runId?: string
}

export function SystemNoticeView({ item }: { item: SharedSystemItem }) {
  if (item.display === 'status') {
    // The steer-anchor only positions the steer bubble in the stream; it has no
    // visible row of its own (the "Steered conversation" marker is a separate
    // item rendered at the pivot).
    if (item.presentation === 'steer-anchor') return null
    if (item.presentation === 'stopped') {
      return (
        <output className="block border-b border-neutral-200/80 pb-2 text-right text-[15px] font-normal leading-6 text-neutral-500 dark:border-neutral-800/80 dark:text-neutral-400">
          {item.message}
        </output>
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

  return (
    <div className={`text-xs ${tone}`}>
      [{item.level}] {item.message}
    </div>
  )
}
