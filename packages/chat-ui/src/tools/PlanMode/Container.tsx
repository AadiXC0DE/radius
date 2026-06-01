import * as React from 'react'

import { InlineToolStatusView } from '../../InlineToolStatusView'
import type { ToolItem } from '@inspector/chat-core'
import { useToolHostContext } from '../ToolHostContext'

export const PlanModeTool: React.FC<{ item: ToolItem; payload: any }> = ({ item }) => {
  const { isGlobalStreaming, shimmerStyle } = useToolHostContext()
  const active = (item.status === 'started' || item.status === 'streaming') && isGlobalStreaming

  const isEntering = item.toolName === 'EnterPlanMode'
  const activeLabel = isEntering ? 'Entering plan mode' : 'Exiting plan mode'
  const completedLabel = isEntering ? 'Entered plan mode' : 'Exited plan mode'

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
