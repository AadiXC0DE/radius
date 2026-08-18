import { browserShellRadiusTurnStore } from './browser-shell-radius-turn-store'

export interface BrowserShellChatTurnSessionRef {
  scopeId: string
  sessionId: string
}

export interface BrowserShellChatTurnHydrationRef extends BrowserShellChatTurnSessionRef {
  conversationId: string
  projectPath?: string | null
  shouldHydrate?: () => boolean
  /** Hydrate only the most-recent N turns; earlier turns load on demand. */
  recentTurnLimit?: number
}

export function subscribeHydratedBrowserShellActiveTurn({
  scopeId,
  sessionId,
}: BrowserShellChatTurnSessionRef): (() => void) | null {
  const snapshot = browserShellRadiusTurnStore.getSnapshot(scopeId, sessionId)
  const activeTurnId = snapshot.activeTurnId
  if (!snapshot.activeTurnHydrated || !snapshot.isStreaming || !activeTurnId) return null

  let disposed = false
  const latestSeq = () => {
    const current = browserShellRadiusTurnStore.getSnapshot(scopeId, sessionId)
    return current.state.events.reduce((max, event) => (
      event.turnId === activeTurnId ? Math.max(max, event.seq) : max
    ), 0)
  }
  const applyEvents = (
    events: Parameters<typeof browserShellRadiusTurnStore.applyEvents>[0]['events'],
  ) => {
    if (disposed || events.length === 0) return
    browserShellRadiusTurnStore.applyEvents({
      scopeId,
      sessionId,
      turnId: activeTurnId,
      events,
      isStreaming: true,
    })
  }
  const endTurn = (
    end: Parameters<typeof browserShellRadiusTurnStore.endTurn>[0]['end'],
  ) => {
    if (disposed) return
    browserShellRadiusTurnStore.endTurn({
      scopeId,
      sessionId,
      turnId: activeTurnId,
      end,
    })
  }
  const resume = async () => {
    try {
      const response = await window.browserShell.chatTurnResume({
        turnId: activeTurnId,
        afterSeq: latestSeq(),
      })
      if (!response.ok || disposed) return
      applyEvents(response.events)
      if (response.end) endTurn(response.end)
    } catch {
      // The normal transport path owns user-facing errors. Resume only keeps
      // recovered active turns live after a renderer or internal-page refresh.
    }
  }

  const offEvents = window.browserShell.onChatTurnEvents(activeTurnId, (payload) => {
    applyEvents(payload.events)
  })
  const offEnd = window.browserShell.onChatTurnEnd(activeTurnId, endTurn)
  const poll = window.setInterval(() => {
    void resume()
  }, 2_000)
  void resume()

  return () => {
    disposed = true
    offEvents()
    offEnd()
    window.clearInterval(poll)
  }
}

export async function hydrateBrowserShellChatTurnJournal({
  conversationId,
  projectPath,
  shouldHydrate,
  scopeId,
  sessionId,
  recentTurnLimit,
}: BrowserShellChatTurnHydrationRef): Promise<boolean> {
  const existingTurnSnapshot = browserShellRadiusTurnStore.getSnapshot(scopeId, sessionId)
  if (existingTurnSnapshot.isStreaming || existingTurnSnapshot.state.events.length > 0) {
    return false
  }

  const response = await window.browserShell.chatTurnHydrate({ conversationId, recentTurnLimit })
  if (!response.ok || response.turns.length === 0) return false
  if (shouldHydrate && !shouldHydrate()) return false

  browserShellRadiusTurnStore.hydrateSession({
    scopeId,
    sessionId,
    conversationId,
    projectPath: projectPath?.trim() || null,
    turns: response.turns.map((turn) => ({
      turnId: turn.turnId,
      requestId: turn.requestId,
      status: turn.status,
      activeTurnIndex: turn.activeTurnIndex,
      events: turn.events,
      end: turn.end,
    })),
  })
  return true
}

/**
 * Re-hydrate a conversation with ALL turns (used when the user reveals earlier
 * turns that the bounded initial hydration left on disk). Safe to call
 * repeatedly; it no-ops while a turn is streaming.
 */
export async function expandBrowserShellChatTurnHydration({
  conversationId,
  projectPath,
  scopeId,
  sessionId,
}: BrowserShellChatTurnSessionRef & { conversationId: string; projectPath?: string | null }): Promise<boolean> {
  const snapshot = browserShellRadiusTurnStore.getSnapshot(scopeId, sessionId)
  if (snapshot.isStreaming) return false

  const response = await window.browserShell.chatTurnHydrate({ conversationId })
  if (!response.ok || response.turns.length === 0) return false

  // A turn may have begun streaming during the hydrate round-trip (e.g. the user
  // sent a message while "show earlier" was in flight). Re-check before applying
  // the on-disk snapshot so we don't clobber live in-flight events — mirrors the
  // post-await `shouldHydrate` guard in `hydrateBrowserShellChatTurnJournal`.
  const postAwaitSnapshot = browserShellRadiusTurnStore.getSnapshot(scopeId, sessionId)
  if (postAwaitSnapshot.isStreaming) return false

  // If every on-disk turn is already loaded there's nothing earlier to reveal, so
  // skip the reset+replay: re-applying the same snapshot would momentarily blank
  // and rebuild the whole transcript (and discard any active-turn resume state)
  // for no gain. Only the genuine "more on disk than in memory" case does work.
  const loadedTurnCount = new Set(
    postAwaitSnapshot.state.events.map((event) => event.turnId),
  ).size
  if (response.turns.length <= loadedTurnCount) return false

  browserShellRadiusTurnStore.hydrateSession({
    scopeId,
    sessionId,
    conversationId,
    projectPath: projectPath?.trim() || null,
    turns: response.turns.map((turn) => ({
      turnId: turn.turnId,
      requestId: turn.requestId,
      status: turn.status,
      activeTurnIndex: turn.activeTurnIndex,
      events: turn.events,
      end: turn.end,
    })),
  })
  return true
}
