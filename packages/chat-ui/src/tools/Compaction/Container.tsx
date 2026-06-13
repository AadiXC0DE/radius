import * as React from 'react'
import { ChevronsDownUp } from 'lucide-react'

import type { ToolItem } from '@inspector/chat-core'
import { shimmerTextStyles } from '../../styles/shimmerStyles'
import { useToolHostContext } from '../ToolHostContext'

function formatTokenCount(value: number): string {
  if (value >= 1_000_000) return `${Math.round(value / 100_000) / 10}M`
  if (value >= 1_000) return `${Math.round(value / 1_000)}K`
  return String(value)
}

export const CompactionTool: React.FC<{ item: ToolItem; payload: any }> = ({ item, payload }) => {
  const { isGlobalStreaming } = useToolHostContext()
  const active = (item.status === 'started' || item.status === 'streaming') && isGlobalStreaming

  const result = payload && typeof payload === 'object' ? payload.result : undefined
  const success = result && typeof result === 'object' ? result.success : undefined
  const error = result && typeof result === 'object' ? result.error : undefined
  const tokensBefore = success && typeof success === 'object' && typeof success.tokensBefore === 'number'
    ? success.tokensBefore
    : undefined

  const failed = item.status === 'cancelled' || (Boolean(error) && !success)
  const title = active
    ? 'Compacting context'
    : failed
      ? 'Context compaction failed'
      : 'Compacted context'
  const detail = active
    ? 'summarizing earlier conversation'
    : failed
      ? (typeof error === 'string' && error.trim() ? error.trim() : 'compaction failed')
      : tokensBefore !== undefined
        ? `summarized ~${formatTokenCount(tokensBefore)} tokens of earlier conversation`
        : 'summarized earlier conversation'

  return (
    <div className="text-sm">
      <div className="inline-flex w-fit max-w-full items-center gap-1.5 self-start leading-5 text-neutral-400 dark:text-neutral-500">
        <ChevronsDownUp className="size-3.5 shrink-0 text-current opacity-75" strokeWidth={1.8} />
        <span
          className="flex min-w-0 max-w-[min(56rem,calc(100vw-10rem))] items-center gap-1.5 overflow-hidden truncate leading-5"
          style={active ? shimmerTextStyles : undefined}
        >
          <span className="shrink-0">{title}</span>
          <span className="min-w-0 truncate text-neutral-400/80 dark:text-neutral-500/80">{detail}</span>
        </span>
      </div>
    </div>
  )
}
