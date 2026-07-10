import * as React from 'react'

import { SubagentToolPresentation } from './Presentation'
import type { ToolItem } from '@inspector/chat-core'
import { subagentToolBrand } from '../helpers'
import { useToolHostContext } from '../ToolHostContext'

/**
 * Subagent row (Claude Code `Agent`, Cursor `CursorAgent`). Unlike the legacy
 * Task card this is a single collapsed line — the label carries the live
 * activity summary and the row completes when the subagent finishes.
 */
export const SubagentTool: React.FC<{ item: ToolItem; payload: any }> = ({ item, payload }) => {
  const { isGlobalStreaming, shimmerStyle } = useToolHostContext()
  const active = (item.status === 'started' || item.status === 'streaming') && isGlobalStreaming
  // A row stuck at started/streaming after the turn ended never got its
  // completion (stop/crash before the task_notification): render it stopped,
  // not silently frozen mid-run.
  const wasCancelled = item.status === 'cancelled' ||
    ((item.status === 'started' || item.status === 'streaming') && !isGlobalStreaming)
  const result = payload && typeof payload === 'object' ? payload.result : undefined
  const hasError = Boolean(result && typeof result === 'object' && 'error' in result)

  return (
    <SubagentToolPresentation
      active={active}
      label={item.label || 'Running subagent'}
      hasError={hasError}
      wasCancelled={wasCancelled}
      shimmerStyle={shimmerStyle}
      brand={subagentToolBrand(item.toolName)}
    />
  )
}
