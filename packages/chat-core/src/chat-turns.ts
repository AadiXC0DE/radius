import type { ChatMessageLike } from '@inspector/contracts'

export function isSteeringUserMessage(message: ChatMessageLike): boolean {
  return (
    message.role === 'user' &&
    (message.metadata as { delivery?: unknown } | undefined)?.delivery === 'steer'
  )
}

export function getActiveUserTurnIndex(messages: readonly ChatMessageLike[]): number | null {
  const userTurnCount = messages.filter(
    (message) => message.role === 'user' && !isSteeringUserMessage(message),
  ).length

  return userTurnCount > 0 ? userTurnCount - 1 : null
}
