import type { AgentRunEntry } from '@inspector/chat-core'

/**
 * Determine the planning status text override for the PlanningView shimmer.
 *
 * Returns `'Summarizing chat history...'` when a manual /summarize command
 * is in progress or when the OpenCode server fires an auto-compaction event
 * during streaming. Returns `'Compacting context'` during the pre-event gap
 * of a user-initiated /compact turn (which goes straight to compaction, so
 * flashing "Thinking" would be wrong). Returns `undefined` to fall back to
 * the default "Thinking" text.
 */
export function computePlanningStatusOverride(
  isCompacting: boolean,
  isStreaming: boolean,
  agentRunEntries: AgentRunEntry[],
  opts?: {
    isAwaitingAgentEvent?: boolean
    /** Text of the transcript's latest user message. */
    lastUserMessageText?: string
  },
): string | undefined {
  if (isCompacting) return 'Summarizing chat history...'
  if (
    (isStreaming || opts?.isAwaitingAgentEvent) &&
    opts?.lastUserMessageText?.trim() === '/compact'
  ) {
    // Matches the CompactionTool row label that replaces this shimmer.
    return 'Compacting context'
  }
  if (!isStreaming || agentRunEntries.length === 0) return undefined
  const lastRun = agentRunEntries[agentRunEntries.length - 1]
  for (let i = lastRun.items.length - 1; i >= 0; i--) {
    const item = lastRun.items[i]
    if (item.kind === 'system' && item.message === '[compacting]') {
      return 'Summarizing chat history...'
    }
    if (item.kind === 'tool' || item.kind === 'assistant' || item.kind === 'thinking') {
      break
    }
  }
  return undefined
}
