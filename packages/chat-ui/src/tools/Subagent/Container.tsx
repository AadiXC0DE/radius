import * as React from 'react'

import { SubagentToolPresentation } from './Presentation'
import { resolveHarnessBrand, type ToolItem } from '@inspector/chat-core'
import { useToolHostContext } from '../ToolHostContext'
import { SubagentRow } from './SubagentRow'

/**
 * Subagent row (any harness — routed by `tool.kind === 'subagent'`). Unlike
 * the legacy Task card this is a single collapsed line — the label carries
 * the live activity summary and the row completes when the subagent finishes.
 */
export const SubagentTool: React.FC<{ item: ToolItem; payload: unknown }> = ({ item }) => {
  const { isGlobalStreaming, shimmerStyle, brandForProvider } = useToolHostContext()
  if (item.toolName === 'CodexSubagentActivity' || item.toolName === 'ClaudeSubagentActivity') return <SubagentRow item={item} />
  if (item.toolName === 'CodexCollabAgent' && item.status !== 'cancelled'
    && !(item.payload as { result?: { error?: unknown } })?.result?.error) return null
  const active = (item.status === 'started' || item.status === 'streaming') && isGlobalStreaming
  // A row stuck at started/streaming after the turn ended never got its
  // completion (stop/crash before the task_notification): render it stopped,
  // not silently frozen mid-run.
  const wasCancelled = item.status === 'cancelled' ||
    ((item.status === 'started' || item.status === 'streaming') && !isGlobalStreaming)
  // Provenance-declared brand resolves through the catalog only (a no-brand
  // provider stays generic); the legacy name map serves provider-less rows.
  const brand = resolveHarnessBrand(item.tool?.provider, item.toolName, brandForProvider)

  return (
    <SubagentToolPresentation
      active={active}
      label={item.label || 'Running subagent'}
      wasCancelled={wasCancelled}
      shimmerStyle={shimmerStyle}
      brand={brand}
    />
  )
}
