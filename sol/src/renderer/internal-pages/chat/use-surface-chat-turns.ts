import * as React from 'react'

import {
  SolAgentEventReducer,
  type AgentRunEntry,
  type CanonicalSolAgentEvent,
} from '@inspector/chat-core'
import type {
  BrowserShellChatEndPayload,
  BrowserShellChatTurnActiveForConversationResponse,
  BrowserShellChatTurnEventsPayload,
  BrowserShellChatTurnHydrateResponse,
  BrowserShellChatTurnResumeResponse,
} from '@shared/chat/contracts'
import {
  isSurfaceStreaming,
  resolveSurfaceActiveTurnId,
} from './surface-chat-turn-lifecycle'

/**
 * Surface-owned chat turn runtime.
 *
 * The internal-page chat surface reduces agent runs locally from the RAW turn
 * event stream that main fans out and the host relays synchronously
 * (chrome.sol.chat.onTurnEvents). This is what lets agent events render live
 * without depending on the host renderer pushing a reduced snapshot — the
 * dependency that froze streaming whenever the host stopped painting.
 *
 * Ownership split:
 *  - main      : source of truth (journal) + raw-event fan-out + resume.
 *  - host      : starts/aborts turns, relays raw events, owns durable message
 *                history + tab chrome (favicon/title/project/git).
 *  - surface   : reduces raw events into agent runs and renders them (here).
 */

const RESUME_POLL_INTERVAL_MS = 2_000

export interface SurfaceChatTurns {
  agentRuns: AgentRunEntry[]
  isStreaming: boolean
  end: BrowserShellChatEndPayload | null
}

interface SolCoreChatTurnApi {
  onTurnEvents(turnId: string, callback: (payload: unknown) => void): () => void
  onTurnEnd(turnId: string, callback: (payload: unknown) => void): () => void
  resumeTurn(request: { turnId: string; afterSeq: number }): Promise<unknown>
  activeTurnForConversation(request: {
    conversationId: string
    sessionId?: string
  }): Promise<unknown>
  hydrateConversation(request: { conversationId: string }): Promise<unknown>
}

function getSolCoreChatTurnApi(): SolCoreChatTurnApi | null {
  const chat = (window as Window & {
    chrome?: { sol?: { chat?: Partial<SolCoreChatTurnApi> } }
  }).chrome?.sol?.chat
  if (
    !chat ||
    typeof chat.onTurnEvents !== 'function' ||
    typeof chat.onTurnEnd !== 'function' ||
    typeof chat.resumeTurn !== 'function' ||
    typeof chat.activeTurnForConversation !== 'function' ||
    typeof chat.hydrateConversation !== 'function'
  ) {
    return null
  }
  return chat as SolCoreChatTurnApi
}

function maxSeqForTurn(events: readonly CanonicalSolAgentEvent[], turnId: string): number {
  let max = 0
  for (const event of events) {
    if (event.turnId === turnId && event.seq > max) max = event.seq
  }
  return max
}

function asEventsPayload(payload: unknown): BrowserShellChatTurnEventsPayload | null {
  if (!payload || typeof payload !== 'object') return null
  const candidate = payload as Partial<BrowserShellChatTurnEventsPayload>
  if (!Array.isArray(candidate.events)) return null
  return { turnId: String(candidate.turnId ?? ''), events: candidate.events }
}

function asEndPayload(payload: unknown): BrowserShellChatEndPayload | null {
  if (!payload || typeof payload !== 'object') return null
  const candidate = payload as Partial<BrowserShellChatEndPayload>
  if (typeof candidate.ok !== 'boolean') return null
  return candidate as BrowserShellChatEndPayload
}

/**
 * @param chatId          The conversation the surface is rendering, or null.
 * @param activeTurnIdHint The active turn id the host surfaced via snapshot, if
 *                         any. Lets a turn that starts after mount attach
 *                         immediately without polling.
 * @param sessionId       The runtime session the host bound this surface to.
 *                         Scopes active-turn discovery so the surface never
 *                         attaches to another window's run for the same
 *                         conversation.
 */
export function useSurfaceChatTurns(
  chatId: string | null,
  activeTurnIdHint: string | null | undefined,
  sessionId: string | null | undefined,
): SurfaceChatTurns {
  const [agentRuns, setAgentRuns] = React.useState<AgentRunEntry[]>([])
  const [end, setEnd] = React.useState<BrowserShellChatEndPayload | null>(null)
  const [discoveredTurnId, setDiscoveredTurnId] = React.useState<string | null>(null)
  // The last turn we observed end for. Used to (a) stop the resume poll once a
  // turn ends and (b) avoid resurrecting an ended turn: after a stop the host
  // nulls activeTurnId, so the hint falls back to a stale discoveredTurnId —
  // guarding on endedTurnId keeps the turn from re-attaching/re-streaming.
  const [endedTurnId, setEndedTurnId] = React.useState<string | null>(null)

  const reducerRef = React.useRef<SolAgentEventReducer | null>(null)
  if (reducerRef.current === null) reducerRef.current = new SolAgentEventReducer()

  // Latest host-provided session id, captured for the async hydrate effect
  // without being one of its dependencies — adding it would reset the reducer
  // mid-stream when the session id arrives a frame after the conversation id.
  const sessionIdRef = React.useRef<string | null>(sessionId ?? null)
  sessionIdRef.current = sessionId ?? null

  const publish = React.useCallback(() => {
    const reducer = reducerRef.current
    if (reducer) setAgentRuns(reducer.getState().agentRuns)
  }, [])

  // Reset + hydrate history whenever the conversation changes.
  React.useEffect(() => {
    let disposed = false
    const reducer = new SolAgentEventReducer()
    reducerRef.current = reducer
    setAgentRuns([])
    setEnd(null)
    setDiscoveredTurnId(null)
    setEndedTurnId(null)
    if (!chatId) return () => { disposed = true }

    const api = getSolCoreChatTurnApi()
    if (!api) return () => { disposed = true }

    void (async () => {
      try {
        const response = (await api.hydrateConversation({ conversationId: chatId })) as
          | BrowserShellChatTurnHydrateResponse
          | undefined
        if (disposed || !response?.ok) return
        // Hydration backfills history (events) and the last end state. It is
        // scoped only by conversationId — the journal rows carry no sessionId —
        // so we must NOT adopt its `running` turn as the live one: a turn that
        // is live in another session sharing this conversation would surface
        // here. (A hydrated `running` turn is already known-live in main, since
        // hydrateConversation downgrades stale ones; it just isn't session-
        // scoped.) The live turn is resolved below from session-scoped sources.
        let latestEnd: BrowserShellChatEndPayload | null = null
        for (const turn of response.turns) {
          if (turn.events.length > 0) reducer.apply(turn.events, { isStreaming: false })
          if (turn.end) latestEnd = turn.end
        }
        setAgentRuns(reducer.getState().agentRuns)

        // Discover the live turn to attach to from this surface's own session,
        // so we never render another session's run for the same conversation.
        // Without a session, rely on the host-pushed activeTurnId hint instead
        // of an unscoped query.
        const scopedSessionId = sessionIdRef.current
        if (scopedSessionId) {
          const active = (await api.activeTurnForConversation({
            conversationId: chatId,
            sessionId: scopedSessionId,
          })) as BrowserShellChatTurnActiveForConversationResponse | undefined
          if (disposed) return
          if (active?.ok && active.turnId) setDiscoveredTurnId(active.turnId)
          else if (latestEnd) setEnd(latestEnd)
        } else if (latestEnd) {
          setEnd(latestEnd)
        }
      } catch {
        // Hydration is best-effort; live subscription still recovers state.
      }
    })()

    return () => { disposed = true }
  }, [chatId])

  // Resolve the turn to attach to, guarding against resurrecting an ended turn
  // (see resolveSurfaceActiveTurnId). Treating an ended id as "no active turn"
  // also tears down the resume poll via the subscribe effect's cleanup.
  const activeTurnId = resolveSurfaceActiveTurnId(activeTurnIdHint, discoveredTurnId, endedTurnId)

  // Subscribe to the active turn's raw event stream + backfill via resume.
  React.useEffect(() => {
    if (!chatId || !activeTurnId) return undefined
    const api = getSolCoreChatTurnApi()
    if (!api) return undefined
    const reducer = reducerRef.current
    if (!reducer) return undefined

    let disposed = false
    setEnd(null)

    const applyEvents = (events: CanonicalSolAgentEvent[]) => {
      if (disposed || events.length === 0) return
      reducer.apply(events, { isStreaming: true })
      publish()
    }

    const backfill = async () => {
      try {
        const afterSeq = maxSeqForTurn(reducer.getState().events, activeTurnId)
        const response = (await api.resumeTurn({ turnId: activeTurnId, afterSeq })) as
          | BrowserShellChatTurnResumeResponse
          | undefined
        if (disposed || !response?.ok) return
        applyEvents(response.events)
        if (response.end) {
          setEnd(response.end)
          setEndedTurnId(activeTurnId)
        }
      } catch {
        // Live subscription remains the primary path.
      }
    }

    // Marking a turn ended trips the resurrection guard, which tears this
    // effect (and its resume poll) down. So before ending, drain any journaled
    // events we have not applied yet — a surface that attached after the final
    // event batch was broadcast but before `end` would otherwise lose the last
    // deltas and turn.completed, leaving an incomplete run. Main journals those
    // and completes the turn before broadcasting end, so one resume here is
    // enough; the live payload stays authoritative even if the resume fails.
    const finalizeEnd = async (endPayload: BrowserShellChatEndPayload) => {
      try {
        const afterSeq = maxSeqForTurn(reducer.getState().events, activeTurnId)
        const response = (await api.resumeTurn({ turnId: activeTurnId, afterSeq })) as
          | BrowserShellChatTurnResumeResponse
          | undefined
        if (!disposed && response?.ok) applyEvents(response.events)
      } catch {
        // Fall through to the live end payload below.
      }
      if (disposed) return
      setEnd(endPayload)
      setEndedTurnId(activeTurnId)
    }

    const offEvents = api.onTurnEvents(activeTurnId, (payload) => {
      const parsed = asEventsPayload(payload)
      if (parsed && parsed.events.length > 0) applyEvents(parsed.events)
    })
    const offEnd = api.onTurnEnd(activeTurnId, (payload) => {
      const parsed = asEndPayload(payload)
      if (parsed) void finalizeEnd(parsed)
    })
    void backfill()
    const poll = window.setInterval(() => { void backfill() }, RESUME_POLL_INTERVAL_MS)

    return () => {
      disposed = true
      offEvents()
      offEnd()
      window.clearInterval(poll)
    }
  }, [chatId, activeTurnId, publish])

  const isStreaming = isSurfaceStreaming(activeTurnId, end)

  return { agentRuns, isStreaming, end }
}
