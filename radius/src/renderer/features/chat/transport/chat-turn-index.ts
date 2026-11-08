import type { ChatMessage, ChatRequest } from '@inspector/contracts'

function isSteeringUserMessage(message: ChatMessage): boolean {
  return message.role === 'user' && message.metadata?.delivery === 'steer'
}

/**
 * Index of the latest non-steer user message. Main stamps the index it
 * assigned onto each persisted user message (`metadata.activeTurnIndex`), so a
 * stamped message anchors the count and later unstamped messages continue from
 * it; without stamps this is the plain ordinal.
 */
export function getActiveTurnIndexFromMessages(messages: readonly ChatMessage[] = []): number {
  let index = -1
  for (const message of messages) {
    if (message.role !== 'user' || isSteeringUserMessage(message)) continue
    const stamped = (message.metadata as { activeTurnIndex?: unknown } | undefined)?.activeTurnIndex
    index = typeof stamped === 'number' && Number.isFinite(stamped)
      ? Math.max(0, Math.floor(stamped))
      : index + 1
  }
  return Math.max(0, index)
}

export function resolveChatRequestActiveTurnIndex(request: ChatRequest<ChatMessage>): number {
  return typeof request.activeTurnIndex === 'number' && Number.isFinite(request.activeTurnIndex)
    ? Math.max(0, Math.floor(request.activeTurnIndex))
    : getActiveTurnIndexFromMessages(request.messages)
}
