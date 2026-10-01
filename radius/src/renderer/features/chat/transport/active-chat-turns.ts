/**
 * Host-renderer view of which conversations currently have a live turn with a
 * mounted surface. Fed by the turn observer / control-attachment lifecycles in
 * `browser-shell-chat-turn-subscription.ts`, so it needs no extra IPC: a
 * conversation counts as active from the moment a surface asks to observe or
 * control one of its turns until that surface releases.
 *
 * Consumers use it for UI policy only (for example: a page-forwarded Escape
 * must not close the side chat while its agent is mid-turn). Authority still
 * lives in main's control lease.
 */
const activeTurnRefsByConversation = new Map<string, Map<string, number>>()
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) listener()
}

export function retainActiveChatTurn(conversationId: string, turnId: string): () => void {
  if (!conversationId || !turnId) return () => {}
  let turns = activeTurnRefsByConversation.get(conversationId)
  if (!turns) {
    turns = new Map()
    activeTurnRefsByConversation.set(conversationId, turns)
  }
  const wasActive = turns.size > 0
  turns.set(turnId, (turns.get(turnId) ?? 0) + 1)
  if (!wasActive) emit()
  let released = false
  return () => {
    if (released) return
    released = true
    const current = activeTurnRefsByConversation.get(conversationId)
    if (!current) return
    const count = current.get(turnId) ?? 0
    if (count <= 1) current.delete(turnId)
    else current.set(turnId, count - 1)
    if (current.size === 0) {
      activeTurnRefsByConversation.delete(conversationId)
      emit()
    }
  }
}

export function hasActiveChatTurn(conversationId: string | null | undefined): boolean {
  if (!conversationId) return false
  const turns = activeTurnRefsByConversation.get(conversationId)
  return Boolean(turns && turns.size > 0)
}

export function subscribeActiveChatTurns(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function resetActiveChatTurnsForTest(): void {
  activeTurnRefsByConversation.clear()
}
