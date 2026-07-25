import type { AgentRunEntry } from '@inspector/chat-core'

/**
 * Determine the planning status text override for the PlanningView shimmer.
 *
 * Returns `'Summarizing chat history...'` when a manual /summarize command
 * is in progress or when the OpenCode server fires an auto-compaction event
 * during streaming. Returns `undefined` to fall back to the default
 * "Thinking" text. (A pending user /compact turn takes a different path
 * entirely: `isAwaitingCompaction` renders the compaction divider.)
 */
export function computePlanningStatusOverride(
  isCompacting: boolean,
  isStreaming: boolean,
  agentRunEntries: AgentRunEntry[],
): string | undefined {
  if (isCompacting) return 'Summarizing chat history...'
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
