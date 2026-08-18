import type { ChatMessage, ChatRequest } from '@inspector/contracts'

function isSteeringUserMessage(message: ChatMessage): boolean {
  return message.role === 'user' && message.metadata?.delivery === 'steer'
}

export function getActiveTurnIndexFromMessages(messages: readonly ChatMessage[] = []): number {
  const userTurnCount = messages.filter(
    (message) => message.role === 'user' && !isSteeringUserMessage(message),
  ).length

  return Math.max(0, userTurnCount - 1)
}

export function resolveChatRequestActiveTurnIndex(request: ChatRequest<ChatMessage>): number {
  return typeof request.activeTurnIndex === 'number' && Number.isFinite(request.activeTurnIndex)
    ? Math.max(0, Math.floor(request.activeTurnIndex))
    : getActiveTurnIndexFromMessages(request.messages)
}
