import * as React from 'react'
import { Map } from 'lucide-react'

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
  const label = active ? activeLabel : completedLabel

  return (
    <div className="inline-flex w-fit max-w-full items-center gap-1.5 self-start text-left text-sm leading-5 text-neutral-400 dark:text-neutral-500">
      <Map aria-hidden="true" className="size-3.5 shrink-0 text-current opacity-75" strokeWidth={1.8} />
      <span className="min-w-0 truncate" style={active ? shimmerStyle : undefined}>
        {label}
      </span>
    </div>
  )
}
