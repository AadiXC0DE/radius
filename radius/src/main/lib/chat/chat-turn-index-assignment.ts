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
function latestNonSteerUserIndex(messages: readonly ChatMessage[]): number {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i]
    if (message.role === 'user' && !isSteeringChatMessage(message)) return i
  }
  return -1
}

function withTurnStamp(message: ChatMessage, turnId: string, activeTurnIndex: number): ChatMessage {
  const metadata = (message.metadata ?? {}) as Record<string, unknown>
  if (metadata.turnId === turnId && metadata.activeTurnIndex === activeTurnIndex) return message
  return { ...message, metadata: { ...metadata, turnId, activeTurnIndex } } as ChatMessage
}

export function stampTurnOnLatestUserMessage(
  request: BrowserShellChatTurnStartRequest,
  turnId: string,
  activeTurnIndex: number,
): BrowserShellChatTurnStartRequest {
  const messages = request.request.messages
  if (!Array.isArray(messages)) return request
  const index = latestNonSteerUserIndex(messages)
  if (index < 0) return request
  const target = messages[index]
  const stampedTarget = withTurnStamp(target, turnId, activeTurnIndex)
  const stampedMessages = [...messages]
  stampedMessages[index] = stampedTarget
  // Normal sends also carry the full `historyMessages`, which the history
  // persistence prefers; stamp the same message there (matched by id, else
  // by position as the latest non-steer user message).
  const history = request.request.historyMessages
  let stampedHistory = history
  if (Array.isArray(history)) {
    let historyIndex = history.findIndex((message) => message.id === target.id)
    if (historyIndex < 0) historyIndex = latestNonSteerUserIndex(history)
    if (historyIndex >= 0) {
      stampedHistory = [...history]
      stampedHistory[historyIndex] = withTurnStamp(history[historyIndex], turnId, activeTurnIndex)
    }
  }
  if (stampedTarget === target && stampedHistory === history && request.request.activeTurnIndex === activeTurnIndex) {
    return request
  }
  return {
    ...request,
    request: {
      ...request.request,
      messages: stampedMessages,
      ...(stampedHistory !== undefined ? { historyMessages: stampedHistory } : {}),
      activeTurnIndex,
    },
  }
}

/**
 * The index the renderer is really talking about. A retry (`replace-active`)
 * re-sends a user message main already stamped, so its stamp outranks the
 * renderer's count-based proposal; a fresh message has no stamp yet.
 */
export function proposedActiveTurnIndex(request: BrowserShellChatTurnStartRequest): number | undefined {
  const stamped = stampedActiveTurnIndex(request)
  if (stamped !== undefined) return stamped
  const requested = request.request.activeTurnIndex
  return typeof requested === 'number' && Number.isFinite(requested) ? Math.max(0, Math.floor(requested)) : undefined
}

/** Main's stamp on the latest non-steer user message, if that message has one. */
export function stampedActiveTurnIndex(request: BrowserShellChatTurnStartRequest): number | undefined {
  const messages = request.request.messages
  if (!Array.isArray(messages)) return undefined
  const index = latestNonSteerUserIndex(messages)
  const stamped = index >= 0
    ? (messages[index].metadata as { activeTurnIndex?: unknown } | undefined)?.activeTurnIndex
    : undefined
  return typeof stamped === 'number' && Number.isFinite(stamped) ? Math.max(0, Math.floor(stamped)) : undefined
}

/** Count the full transcript so provider compaction cannot make a retry look like an earlier edit. */
export function countNonSteerUserMessages(request: BrowserShellChatTurnStartRequest): number {
  const messages = request.request.historyMessages ?? request.request.messages
  if (!Array.isArray(messages)) return 0
  return messages.filter((message) => message.role === 'user' && !isSteeringChatMessage(message)).length
}

/**
 * Which turn a replace-active request replaces. A stamped message says so
 * directly. Without a stamp (sent before stamps existed) two cases look alike:
 * a retry of the latest turn, whose count-based proposal can sit below the
 * real index once background turns created gaps, and an edit of an earlier
 * message, whose fresh copy has no stamp either. A retry re-sends every user
 * message the journal knows about, so its message count reaches the journal's
 * user-turn count and the latest user-originated turn is the one replaced; an
 * edit truncates the list and keeps its positional proposal.
 */
export function resolveReplaceActiveTurnIndex(input: {
  stamped: number | undefined
  requested: number
  latestUserTurnIndex: number | null
  userMessageCount: number
  userTurnCount: number
}): number {
  if (input.stamped !== undefined) return input.stamped
  const retriesLatestTurn = input.userTurnCount > 0 && input.userMessageCount >= input.userTurnCount
  if (retriesLatestTurn && input.latestUserTurnIndex !== null && input.latestUserTurnIndex > input.requested) {
    return input.latestUserTurnIndex
  }
  return input.requested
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
