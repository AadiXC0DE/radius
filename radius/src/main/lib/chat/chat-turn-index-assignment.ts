import type { ChatMessage } from '@inspector/contracts'
import type { BrowserShellChatTurnStartRequest } from '@shared/chat/contracts'

/**
 * Main owns `active_turn_index`. The renderer proposes the next index from its
 * own count of non-steer user messages, but agent-initiated turns (background
 * task follow-ups) also take indexes in the same conversation, so the proposal
 * can collide with a turn the renderer never numbered. A collision pairs
 * restoration layouts, projections and rendered runs with the wrong user
 * message. Only an explicit replacement may reuse an existing index.
 */
export function resolveAssignedActiveTurnIndex(input: {
  requested: number
  /** Highest index already issued in the conversation, or -1 when none. */
  maxExisting: number
  replaceActive: boolean
}): number {
  const requested = Math.max(0, Math.floor(input.requested))
  if (input.replaceActive) return requested
  return requested > input.maxExisting ? requested : input.maxExisting + 1
}

export function isSteeringChatMessage(message: ChatMessage): boolean {
  return message.role === 'user' && message.metadata?.delivery === 'steer'
}

/**
 * Record the assigned turn on the user message that started it, so the page
 * can number entries from the same authority instead of counting messages.
 * Returns the same request when there is no user message to stamp.
 */
export function stampTurnOnLatestUserMessage(
  request: BrowserShellChatTurnStartRequest,
  turnId: string,
  activeTurnIndex: number,
): BrowserShellChatTurnStartRequest {
  const messages = request.request.messages
  if (!Array.isArray(messages)) return request
  let index = -1
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i]
    if (message.role === 'user' && !isSteeringChatMessage(message)) { index = i; break }
  }
  if (index < 0) return request
  const message = messages[index]
  const metadata = (message.metadata ?? {}) as Record<string, unknown>
  if (metadata.turnId === turnId && metadata.activeTurnIndex === activeTurnIndex) return request
  const stamped = [...messages]
  stamped[index] = { ...message, metadata: { ...metadata, turnId, activeTurnIndex } } as ChatMessage
  return {
    ...request,
    request: { ...request.request, messages: stamped, activeTurnIndex },
  }
}

/** Index of the latest non-steer user message, honoring main-assigned stamps. */
export function activeTurnIndexFromStampedMessages(messages: readonly ChatMessage[]): number {
  let index = -1
  for (const message of messages) {
    if (message.role !== 'user' || isSteeringChatMessage(message)) continue
    const stamped = (message.metadata as { activeTurnIndex?: unknown } | undefined)?.activeTurnIndex
    index = typeof stamped === 'number' && Number.isFinite(stamped)
      ? Math.max(0, Math.floor(stamped))
      : index + 1
  }
  return Math.max(0, index)
}
