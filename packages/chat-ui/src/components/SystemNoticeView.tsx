import * as React from 'react'

export type SharedSystemNoticeLevel = 'info' | 'warning' | 'error'

export type SharedSystemItem = {
  kind: 'system'
  key: string
  level: SharedSystemNoticeLevel
  message: string
  display?: 'notice' | 'status'
  presentation?: 'stopped' | 'provider-backoff' | 'steering'
  details?: Record<string, unknown>
  runId?: string
}

export function SystemNoticeView({ item }: { item: SharedSystemItem }) {
  if (item.display === 'status') {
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

  // The tone already conveys the level; a literal "[info]" prefix reads as
  // debug output next to the polished tool rows.
  return (
    <div className={`text-xs ${tone}`}>
      {item.message}
    </div>
  )
}
