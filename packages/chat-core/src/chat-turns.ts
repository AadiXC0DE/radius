import type { ChatMessageLike } from '@inspector/contracts'

export function isSteeringUserMessage(message: ChatMessageLike): boolean {
  return (
    message.role === 'user' &&
    (message.metadata as { delivery?: unknown } | undefined)?.delivery === 'steer'
  )
}

/**
 * Index of the latest non-steer user message. Main is the authority for turn
 * indexes and stamps the one it assigned onto each persisted user message
 * (`metadata.activeTurnIndex`); a stamp anchors the count so later unstamped
 * messages continue from it. Without stamps this is the plain ordinal.
 */
export function getActiveUserTurnIndex(messages: readonly ChatMessageLike[]): number | null {
  let index: number | null = null
  for (const message of messages) {
    if (message.role !== 'user' || isSteeringUserMessage(message)) continue
    const stamped = (message.metadata as { activeTurnIndex?: unknown } | undefined)?.activeTurnIndex
    index = typeof stamped === 'number' && Number.isFinite(stamped)
      ? Math.max(0, Math.floor(stamped))
      : (index ?? -1) + 1
  }
  return index
}
