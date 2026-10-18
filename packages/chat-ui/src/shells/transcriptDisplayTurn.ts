import type { AgentRunEntry } from '@inspector/chat-core'
import type { ChatTranscriptUserEntry } from '../contexts/ChatTranscriptUserEntry'

/** Resolve presentation membership without changing a message's execution id/index. */
export function createTranscriptDisplayTurns(
  users: readonly ChatTranscriptUserEntry[],
  runs: readonly AgentRunEntry[],
) {
  const userTurnIndexes = users
    .filter(entry => entry.delivery !== 'steer')
    .map(entry => entry.turnIndex)
    .sort((a, b) => a - b)
  const agent = (run: AgentRunEntry): number => {
    if (run.origin !== 'agent') return run.turnIndex
    if (run.parentTurnIndex !== undefined) return run.parentTurnIndex
    // Legacy continuations have no parent stamp. Match the same preceding
    // ordinary user turn for their content and for messages steering them.
    for (let index = userTurnIndexes.length - 1; index >= 0; index -= 1) {
      if (userTurnIndexes[index] < run.turnIndex) return userTurnIndexes[index]
    }
    return run.turnIndex
  }
  const byTurnId = new Map<string, number>()
  for (const run of runs) {
    if (run.turnId) byTurnId.set(run.turnId, agent(run))
  }
  return {
    agent,
    user: (entry: ChatTranscriptUserEntry): number =>
      entry.delivery === 'steer' && entry.turnId
        ? byTurnId.get(entry.turnId) ?? entry.turnIndex
        : entry.turnIndex,
  }
}
