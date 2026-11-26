/** Keep a native click across activation of a discarded / not-yet-mounted chat. */
const listeners = new Map<string, Set<() => void>>()
const pending = new Map<string, number>()
export function requestChatInspectorOpen(conversationId: string): void {
  const current = listeners.get(conversationId)
  if (current?.size) {
    pending.delete(conversationId)
    for (const listener of current) listener()
  } else {
    if (pending.size >= 64) {
      const oldest = pending.keys().next().value
      if (oldest !== undefined) pending.delete(oldest)
    }
    pending.set(conversationId, Date.now() + 30_000)
  }
}
export function subscribeChatInspectorOpen(conversationId: string, listener: () => void): () => void {
  let current = listeners.get(conversationId)
  if (!current) { current = new Set(); listeners.set(conversationId, current) }
  current.add(listener)
  const expires = pending.get(conversationId)
  if (expires !== undefined) {
    pending.delete(conversationId)
    if (expires > Date.now()) listener()
  }
  return () => { current.delete(listener); if (!current.size) listeners.delete(conversationId) }
}
