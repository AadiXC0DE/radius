import type { ChatMessage } from '@inspector/contracts'

/** A history refresh may enrich cached messages, but never roll back a live send. */
export function mergeRestoredChatHistory(
  current: ChatMessage[],
  restored: ChatMessage[],
  canRestoreEmptyHistory: boolean,
): ChatMessage[] {
  if (!current.length) return canRestoreEmptyHistory ? restored : current
  const restoredById = new Map(restored.map((message) => [message.id, message]))
  let changed = false
  const messages = current.map((message) => {
    const persisted = restoredById.get(message.id)
    if (message.role !== 'assistant' || persisted?.role !== message.role
      || JSON.stringify(message.parts) !== JSON.stringify(persisted.parts)) return message
    const layout = persisted.metadata?.restoredTurnLayout
    const previousLayout = message.metadata?.restoredTurnLayout
    if (JSON.stringify(previousLayout) === JSON.stringify(layout)) return message
    changed = true
    const metadata = { ...message.metadata }
    if (layout) metadata.restoredTurnLayout = layout
    else delete metadata.restoredTurnLayout
    return { ...message, metadata }
  })
  return changed ? messages : current
}
