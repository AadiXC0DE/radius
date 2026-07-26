import type { CanonicalSolAgentEvent } from '@inspector/chat-core'
import * as canonicalSolEventsModule from '@inspector/chat-core/agent/canonical-sol-events'
import type {
  BrowserShellPlanReplyPayload,
  BrowserShellPlanReplyResponse,
} from '@shared/chat/contracts'

type CanonicalSolEventsModule = typeof import('@inspector/chat-core/agent/canonical-sol-events')

function unwrapModuleNamespace<T extends object>(module: T): T {
  const defaultExport = Reflect.get(module, 'default')
  return defaultExport && typeof defaultExport === 'object' ? defaultExport as T : module
}

const { createCanonicalSolAgentEvent } =
  unwrapModuleNamespace(canonicalSolEventsModule) as CanonicalSolEventsModule

export interface PersistedPlanTurn {
  id: string
  conversationId: string
  requestId: string
  events: readonly CanonicalSolAgentEvent[]
}

/** Build the durable resolution row for an after-turn plan, if it is still open. */
export function buildPostTurnPlanResolutionEvent(
  turns: readonly PersistedPlanTurn[],
  payload: BrowserShellPlanReplyPayload,
  response: Extract<BrowserShellPlanReplyResponse, { ok: true }>,
): CanonicalSolAgentEvent | null {
  const turn = [...turns].reverse().find((entry) => entry.requestId === payload.requestId)
  if (!turn) return null
  const proposalEvent = [...turn.events].reverse().find((event) => {
    const proposal = event.payload.planProposal as { proposalId?: unknown } | undefined
    return proposal?.proposalId === payload.proposalId
  })
  if (!proposalEvent || proposalEvent.source !== payload.provider) return null
  const previousProposal = proposalEvent.payload.planProposal as Record<string, unknown>
  if (previousProposal.state !== 'awaiting-response') return null
  const args = proposalEvent.payload.args && typeof proposalEvent.payload.args === 'object'
    ? proposalEvent.payload.args as Record<string, unknown>
    : {}
  const markdown = payload.editedMarkdown?.trim() || payload.markdown
  const nextSeq = turn.events.reduce((maximum, event) => Math.max(maximum, event.seq), 0) + 1
  return createCanonicalSolAgentEvent({
    conversationId: turn.conversationId,
    turnId: turn.id,
    seq: nextSeq,
    eventId: `${turn.id}:plan-resolution:${payload.proposalId}`,
    kind: 'tool.completed',
    status: response.resolution === 'accepted' ? 'completed' : 'cancelled',
    source: proposalEvent.source,
    runId: proposalEvent.runId,
    parentId: typeof proposalEvent.payload.toolId === 'string'
      ? proposalEvent.payload.toolId
      : payload.proposalId,
    payload: {
      ...proposalEvent.payload,
      args: { ...args, markdown },
      result: { success: { markdown, title: 'Plan' } },
      planProposal: { ...previousProposal, state: response.resolution },
    },
  })
}
