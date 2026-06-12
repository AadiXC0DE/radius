import * as React from 'react'

import { InlineToolStatusView } from '../../InlineToolStatusView'
import type { ToolItem } from '@inspector/chat-core'
import { useToolHostContext } from '../ToolHostContext'

function formatTokenCount(value: number): string {
  if (value >= 1_000_000) return `${Math.round(value / 100_000) / 10}M`
  if (value >= 1_000) return `${Math.round(value / 1_000)}K`
  return String(value)
}

export const CompactionTool: React.FC<{ item: ToolItem; payload: any }> = ({ item, payload }) => {
  const { isGlobalStreaming, shimmerStyle } = useToolHostContext()
  const active = (item.status === 'started' || item.status === 'streaming') && isGlobalStreaming

  const result = payload && typeof payload === 'object' ? payload.result : undefined
  const success = result && typeof result === 'object' ? result.success : undefined
  const error = result && typeof result === 'object' ? result.error : undefined
  const tokensBefore = success && typeof success === 'object' && typeof success.tokensBefore === 'number'
    ? success.tokensBefore
    : undefined

  const failed = item.status === 'cancelled' || (Boolean(error) && !success)
  const completedDetail = failed
    ? (typeof error === 'string' && error.trim() ? error.trim() : 'compaction failed')
    : tokensBefore !== undefined
      ? `summarized ~${formatTokenCount(tokensBefore)} tokens of earlier conversation`
      : 'summarized earlier conversation'

  return (
    <InlineToolStatusView
      active={active}
      shimmerStyle={shimmerStyle}
      activeLabel={
        <>
          <span className="shrink-0 text-neutral-500 dark:text-neutral-400">Compacting context</span>
          <span className="truncate text-neutral-400 dark:text-neutral-500">summarizing earlier conversation</span>
        </>
      }
      completedLabel={
        <>
          <span className="shrink-0 text-neutral-500 dark:text-neutral-400">
            {failed ? 'Context compaction failed' : 'Compacted context'}
          </span>
          <span className="truncate text-neutral-400 dark:text-neutral-500">{completedDetail}</span>
        </>
      }
    />
  )
}
