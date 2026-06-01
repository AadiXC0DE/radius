import * as React from 'react'

import { TaskToolPresentation } from './Presentation'
import type { ToolItem } from '@inspector/chat-core'
import { useToolHostContext } from '../ToolHostContext'

function extractDescription(payload: unknown): string {
  if (!payload || typeof payload !== 'object') return 'Running task'
  const p = payload as Record<string, unknown>
  const args = p.args as Record<string, unknown> | undefined
  return (args?.description as string) || 'Running task'
}

export const TaskTool: React.FC<{ item: ToolItem; payload: unknown }> = ({ item, payload }) => {
  const description = extractDescription(payload)
  const { isGlobalStreaming, compactMarkdownComponents, shimmerStyle } = useToolHostContext()
  const active = (item.status === 'started' || item.status === 'streaming') && isGlobalStreaming

  const wasCancelled =
    item.status === 'cancelled' ||
    ((item.status === 'started' || item.status === 'streaming') && !isGlobalStreaming)

  const activityText = active
    ? (item.streamingContent || 'Generating...')
    : wasCancelled
      ? 'Canceled'
      : (item.streamingContent || 'Completed')

  return (
    <TaskToolPresentation
      description={description}
      active={active}
      wasCancelled={wasCancelled}
      activityText={activityText}
      contentHistory={item.contentHistory}
      shimmerStyle={shimmerStyle}
      markdownComponents={compactMarkdownComponents}
    />
  )
}
