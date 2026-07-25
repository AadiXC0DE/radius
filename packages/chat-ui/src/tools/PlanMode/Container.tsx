import * as React from 'react'

import { InlineToolStatusView } from '../../InlineToolStatusView'
import type { ToolItem } from '@inspector/chat-core'
import { useToolHostContext } from '../ToolHostContext'

export const PlanModeTool: React.FC<{ item: ToolItem; payload: any }> = ({ item }) => {
  const { isGlobalStreaming, shimmerStyle } = useToolHostContext()
  const active = (item.status === 'started' || item.status === 'streaming') && isGlobalStreaming

  // Enter/ExitPlanMode keep their canonical labels; a kind-declared plan row
  // from another harness falls back to whatever label its normalizer stamped.
  const isEntering = item.toolName === 'EnterPlanMode'
  const isExiting = item.toolName === 'ExitPlanMode'
  const activeLabel = isEntering ? 'Entering plan mode' : isExiting ? 'Exiting plan mode' : (item.label || 'Planning')
  const completedLabel = isEntering ? 'Entered plan mode' : isExiting ? 'Exited plan mode' : (item.label || 'Planned')

  return (
    <InlineToolStatusView
      active={active}
      shimmerStyle={shimmerStyle}
      activeLabel={
        <span className="shrink-0 text-neutral-500 dark:text-neutral-400">{activeLabel}</span>
      }
      completedLabel={
        <span className="shrink-0 text-neutral-500 dark:text-neutral-400">{completedLabel}</span>
      }
    />
  )
}
