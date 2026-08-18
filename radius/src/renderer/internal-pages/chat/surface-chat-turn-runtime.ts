import type {
  AgentRunEntry,
  CanonicalRadiusAgentEvent,
  RadiusReducedPlanProgress,
} from '@inspector/chat-core'
import * as radiusEventReducerModule from '../../../../../packages/chat-core/src/agent/radius-event-reducer.ts'
import type {
  BrowserShellChatEndPayload,
  BrowserShellChatTurnActiveForConversationResponse,
  BrowserShellChatTurnEventsPayload,
  BrowserShellChatTurnHydrateResponse,
  BrowserShellChatTurnResumeResponse,
} from '@shared/chat/contracts'
import { scheduleCoalesced, type CoalescedSchedule } from '@renderer/features/chat/lib/coalesced-schedule'
import { createExternalStore, type ExternalStore } from '@renderer/shared/state/create-external-store'

import {
  isSurfaceStreaming,
  resolveSurfaceActiveTurnId,
} from './surface-chat-turn-lifecycle'

function resolveModuleNamespace<T extends object>(module: T): T {
  const moduleExports = Reflect.get(module, 'module.exports')
  if (moduleExports && typeof moduleExports === 'object') return moduleExports as T
  const defaultExport = Reflect.get(module, 'default')
  if (defaultExport && typeof defaultExport === 'object') return defaultExport as T
  return module
}

const { RadiusAgentEventReducer } = resolveModuleNamespace(radiusEventReducerModule)

/**
 * Surface-owned chat turn runtime.
 *
 * The internal-page chat surface reduces agent runs locally from the RAW turn
 * event stream that main fans out and the host relays synchronously
 * (chrome.corona.agent.onTurnEvents). This is what lets agent events render live
 * without depending on the host renderer pushing a reduced snapshot — the
 * dependency that froze streaming whenever the host stopped painting.
 *
 * Ownership split:
 *  - main      : source of truth (journal) + raw-event fan-out + resume.
 *  - host      : starts/aborts turns, relays raw events, owns durable message
 *                history + tab chrome (favicon/title/project/git).
 *  - surface   : reduces raw events into agent runs and renders them (here).
 *
 * This module is the lifecycle "engine": a plain TS external store that owns the
 * long-lived stream lifecycle (hydrate + discovery + subscribe + resume + poll +
 * end + ended-guard) entirely outside React, exposing only a
 * `useSyncExternalStore`-shaped {@link subscribe}/{@link getSnapshot} pair. Keeping
 * this lifecycle out of the component is what makes every race we have to get
 * right — late-attach, end-before-resume, not resurrecting a stopped turn —
 * deterministically testable without a React renderer (see
 * surface-chat-turn-runtime.test.ts). The React binding is the thin hook in
 * use-surface-chat-turns.ts.
 */

const RESUME_POLL_INTERVAL_MS = 2_000

export interface SurfaceChatTurns {
  agentRuns: AgentRunEntry[]
  planProgress: RadiusReducedPlanProgress[]
  isStreaming: boolean
  end: BrowserShellChatEndPayload | null
}

export interface RadiusCoreChatTurnApi {
  onTurnEvents(turnId: string, callback: (payload: unknown) => void): () => void
  onTurnEnd(turnId: string, callback: (payload: unknown) => void): () => void
  /**
   * Conversation-scoped push for turns this surface did not start (e.g. a
   * Claude Code background task finished and its follow-up turn is streaming).
   * Optional: older hosts don't expose it, and the runtime degrades to
   * hydrate-time discovery.
   */
  onConversationTurnStarted?(callback: (payload: unknown) => void): () => void
  resumeTurn(request: { turnId: string; afterSeq: number }): Promise<unknown>
  activeTurnForConversation(request: {
    conversationId: string
    sessionId?: string
  }): Promise<unknown>
  hydrateConversation(request: { conversationId: string }): Promise<unknown>
}

export function getRadiusCoreChatTurnApi(): RadiusCoreChatTurnApi | null {
  const chat = (window as Window & {
    chrome?: { corona?: { agent?: Partial<RadiusCoreChatTurnApi> } }
  }).chrome?.corona?.agent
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
  return chat as RadiusCoreChatTurnApi
}

function createContiguousTurnSequenceCursor(
  events: readonly CanonicalRadiusAgentEvent[],
  turnId: string,
): {
  afterSeq: () => number
  hasGap: () => boolean
  observe: (nextEvents: readonly CanonicalRadiusAgentEvent[]) => boolean
} {
  let contiguousSeq = 0
  const futureSeqs = new Set<number>()

  const observe = (nextEvents: readonly CanonicalRadiusAgentEvent[]): boolean => {
    for (const event of nextEvents) {
      if (event.turnId !== turnId || event.seq <= contiguousSeq) continue
      futureSeqs.add(event.seq)
    }

    while (futureSeqs.delete(contiguousSeq + 1)) contiguousSeq += 1
    return futureSeqs.size > 0
  }

  observe(events)
  return {
    afterSeq: () => contiguousSeq,
    hasGap: () => futureSeqs.size > 0,
    observe,
  }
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

function normalizeTurnIndex(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(0, Math.floor(value))
    : null
}

function projectAgentRunsWithTurnMetadata(
  agentRuns: readonly AgentRunEntry[],
  events: readonly CanonicalRadiusAgentEvent[],
  turnIndexByTurnId: ReadonlyMap<string, number>,
): AgentRunEntry[] {
  if (agentRuns.length === 0) return EMPTY_AGENT_RUNS

  const runTurnIndex = new Map<string, number>()
  const runTurnId = new Map<string, string>()
  const agentRunParentTurnIndex = new Map<string, number>()
  for (const event of events) {
    const turnIndex = turnIndexByTurnId.get(event.turnId)
    if (turnIndex !== undefined && !runTurnIndex.has(event.runId)) {
      runTurnIndex.set(event.runId, turnIndex)
    }
    if (!runTurnId.has(event.runId)) {
      runTurnId.set(event.runId, event.turnId)
    }
    if (event.kind === 'turn.started' && event.payload.origin === 'agent') {
      const parentTurnIndex = normalizeTurnIndex(event.payload.parentTurnIndex)
      if (parentTurnIndex !== null) agentRunParentTurnIndex.set(event.runId, parentTurnIndex)
    }
  }

  return agentRuns.map((run) => ({
    ...run,
    turnIndex: runTurnIndex.get(run.runId) ?? run.turnIndex,
    turnId: runTurnId.get(run.runId) ?? run.turnId,
    ...(agentRunParentTurnIndex.has(run.runId)
      ? {
          origin: 'agent' as const,
          parentTurnIndex: agentRunParentTurnIndex.get(run.runId),
        }
      : {}),
    items: run.items.slice(),
  }))
}

const EMPTY_AGENT_RUNS: AgentRunEntry[] = []
const EMPTY_PLAN_PROGRESS: RadiusReducedPlanProgress[] = []
const EMPTY_SNAPSHOT: SurfaceChatTurns = {
  agentRuns: EMPTY_AGENT_RUNS,
  planProgress: EMPTY_PLAN_PROGRESS,
  isStreaming: false,
  end: null,
}

/**
 * The lifecycle engine behind {@link useSurfaceChatTurns}. One instance backs one
 * mounted surface; the React hook drives it imperatively:
 *
 *  - {@link beginConversation}/{@link endConversation} bracket a conversation's
 *    lifetime (the imperative equivalent of remounting under a `key`): dispose
 *    the old reducer + subscription, build a fresh one, hydrate history and
 *    discover the live turn.
 *  - {@link setVolatileInputs} forwards the host-pushed active-turn hint and the
 *    session id, neither of which may reset the reducer mid-stream.
 *
 * All state transitions are synchronous and observable via {@link getSnapshot},
 * which is why the class can be exercised end-to-end with a fake IPC api and no
 * React.
 */
export class SurfaceChatTurnRuntime {
  private readonly store: ExternalStore<SurfaceChatTurns> =
    createExternalStore<SurfaceChatTurns>({ initial: EMPTY_SNAPSHOT })

  // `useSyncExternalStore` bindings. Stable for the instance's lifetime so the
  // hook never re-subscribes on re-render.
  readonly subscribe = this.store.subscribe
  readonly getSnapshot = this.store.getSnapshot

  // Inputs, forwarded from React.
  private chatId: string | null = null
  private activeTurnIdHint: string | null = null
  private activeTurnIndexHint: number | null = null
  // Scopes active-turn discovery so the surface never attaches to another
  // window's run for the same conversation. Read live inside the async hydrate
  // rather than captured, because it can arrive a frame after the conversation
  // id — capturing it would race the reset.
  private sessionId: string | null = null

  // Local reduction of the current conversation.
  private reducer = new RadiusAgentEventReducer()
  private agentRuns: AgentRunEntry[] = EMPTY_AGENT_RUNS
  private planProgress: RadiusReducedPlanProgress[] = EMPTY_PLAN_PROGRESS
  private readonly turnIndexByTurnId = new Map<string, number>()
  private discoveredTurnId: string | null = null
  // The last turn we observed end for. Used to (a) stop the resume poll once a
  // turn ends and (b) avoid resurrecting an ended turn: after a stop the host
  // nulls activeTurnId, so the hint falls back to a stale discoveredTurnId —
  // guarding on endedTurnId keeps the turn from re-attaching/re-streaming.
  private endedTurnId: string | null = null
  private end: BrowserShellChatEndPayload | null = null

  // The turn we are currently resolved to (host hint ?? discovered, minus the
  // ended guard), or null. Drives both the live subscription and isStreaming.
  private activeTurnId: string | null = null
  private offEvents: (() => void) | null = null
  private offEnd: (() => void) | null = null
  /** Conversation-lifetime listener for turns started without this surface. */
  private offTurnStarted: (() => void) | null = null
  private poll: ReturnType<typeof setInterval> | null = null
  private commitTimer: CoalescedSchedule | null = null

  // Bumped on every conversation reset and teardown so a late hydrate for a
  // previous conversation drops its result — the generalization of the
  // `disposed` flag the two effects used to carry.
  private hydrateToken = 0
  // Bumped whenever the live subscription is torn down, so an in-flight resume
  // from a detached attachment can't apply events to the wrong turn.
  private attachEpoch = 0

  constructor(private readonly resolveApi: () => RadiusCoreChatTurnApi | null = getRadiusCoreChatTurnApi) {}

  /**
   * Enter (or re-enter) a conversation. Disposes the previous conversation's
   * reducer + subscription and builds a fresh one, then hydrates history and
   * discovers the live turn. Safe to call again for the same id (a remount):
   * it simply rebuilds from scratch, exactly as the old reset-effect did.
   */
  beginConversation(chatId: string | null): void {
    this.chatId = chatId
    this.cancelScheduledCommit()
    this.teardownSubscription()
    this.hydrateToken++
    this.reducer = new RadiusAgentEventReducer()
    this.turnIndexByTurnId.clear()
    this.discoveredTurnId = null
    this.endedTurnId = null
    this.end = null
    this.agentRuns = EMPTY_AGENT_RUNS
    this.planProgress = EMPTY_PLAN_PROGRESS
    // Drop the previous conversation's hint. The hook forwards the new hint via
    // setVolatileInputs in a later effect of the same commit, so reconciling
    // here against the stale value would briefly attach to the old
    // conversation's turn — a wasted resumeTurn the epoch guard discards, but
    // avoidable. With the hint cleared, the live turn is attached either by
    // that setVolatileInputs call (host hint) or by hydrate (session
    // discovery), both of which still land within the same tick.
    this.activeTurnIdHint = null
    this.activeTurnIndexHint = null
    this.commit()

    this.offTurnStarted?.()
    this.offTurnStarted = null

    if (!chatId) {
      this.reconcileSubscription()
      return
    }
    this.subscribeConversationTurnStarted(chatId)
    void this.hydrate(chatId, this.hydrateToken)
    this.reconcileSubscription()
  }

  /** Tear down the live subscription and cancel any in-flight hydrate. */
  endConversation(): void {
    this.hydrateToken++
    this.cancelScheduledCommit()
    this.teardownSubscription()
    this.offTurnStarted?.()
    this.offTurnStarted = null
  }

  /**
   * Watch for turns main starts without a renderer request (agent-initiated
   * background-task follow-ups) and attach to them like a discovered turn.
   */
  private subscribeConversationTurnStarted(chatId: string): void {
    const api = this.resolveApi()
    if (!api?.onConversationTurnStarted) return
    this.offTurnStarted = api.onConversationTurnStarted((payload) => {
      if (this.chatId !== chatId) return
      const started = payload as Partial<{
        conversationId: string
        turnId: string
        activeTurnIndex: number
      }> | null
      const turnId = typeof started?.turnId === 'string' && started.turnId ? started.turnId : null
      if (!turnId || started?.conversationId !== chatId) return
      const activeTurnIndex = normalizeTurnIndex(started?.activeTurnIndex ?? null)
      if (activeTurnIndex !== null) this.recordTurnIndex(turnId, activeTurnIndex, { prune: false })
      this.discoveredTurnId = turnId
      this.reconcileSubscription()
    })
  }

  /**
   * Forward the volatile inputs. The hint can name a turn that started after
   * mount; the session id can arrive a frame after the conversation id. Neither
   * resets the reducer — updating the session id mid-stream would otherwise wipe
   * live agent runs.
   */
  setVolatileInputs(
    activeTurnIdHint: string | null,
    sessionId: string | null,
    activeTurnIndexHint: number | null = null,
  ): void {
    this.sessionId = sessionId
    const normalizedTurnIndex = normalizeTurnIndex(activeTurnIndexHint)
    if (
      activeTurnIdHint === this.activeTurnIdHint &&
      normalizedTurnIndex === this.activeTurnIndexHint
    ) {
      return
    }
    this.activeTurnIdHint = activeTurnIdHint
    this.activeTurnIndexHint = normalizedTurnIndex
    if (normalizedTurnIndex !== null) {
      const replacementTurnId = activeTurnIdHint ?? `pending-replacement:${normalizedTurnIndex}`
      const pruned = this.recordTurnIndex(replacementTurnId, normalizedTurnIndex, { prune: true })
      if (pruned) this.commit()
    }
    this.reconcileSubscription()
  }

  private isStale(token: number): boolean {
    return token !== this.hydrateToken
  }

  private async hydrate(chatId: string, token: number): Promise<void> {
    const api = this.resolveApi()
    if (!api) return
    try {
      const response = (await api.hydrateConversation({ conversationId: chatId })) as
        | BrowserShellChatTurnHydrateResponse
        | undefined
      if (this.isStale(token) || !response?.ok) return
      // Hydration backfills history (events) and the last end state. It is
      // scoped only by conversationId — the journal rows carry no sessionId —
      // so we must NOT adopt its `running` turn as the live one: a turn that
      // is live in another session sharing this conversation would surface
      // here. (A hydrated `running` turn is already known-live in main, since
      // hydrateConversation downgrades stale ones; it just isn't session-
      // scoped.) The live turn is resolved below from session-scoped sources.
      let latestEnd: BrowserShellChatEndPayload | null = null
      for (const turn of response.turns) {
        const activeTurnIndex = normalizeTurnIndex(turn.activeTurnIndex)
        if (activeTurnIndex !== null) this.turnIndexByTurnId.set(turn.turnId, activeTurnIndex)
        // A resubmit hint can be recorded (via setVolatileInputs) before this
        // async hydrate resolves — the hook forwards it synchronously right
        // after beginConversation. In that window the hint's prune ran against
        // an empty reducer, so honor the replacement boundary here too: skip
        // any journaled turn at/after it except the replacement turn itself,
        // otherwise a superseded turn whose row main hasn't dropped yet would
        // resurface. If only the pending index is known, skip the whole
        // boundary until the concrete replacement turn id arrives via the live
        // subscription path. Without a pending hint this is a no-op.
        const isAtOrAfterReplacementBoundary = this.activeTurnIndexHint !== null &&
          activeTurnIndex !== null &&
          activeTurnIndex >= this.activeTurnIndexHint
        const isKnownReplacementTurn = this.activeTurnIdHint !== null &&
          turn.turnId === this.activeTurnIdHint
        if (isAtOrAfterReplacementBoundary && !isKnownReplacementTurn) {
          continue
        }
        if (turn.events.length > 0) this.reducer.apply(turn.events, { isStreaming: false })
        if (turn.end) latestEnd = turn.end
      }
      this.updateAgentRunsFromReducer()
      this.commit()

      // Discover the live turn to attach to from this surface's own session,
      // so we never render another session's run for the same conversation.
      // Without a session, rely on the host-pushed activeTurnId hint instead
      // of an unscoped query.
      const scopedSessionId = this.sessionId
      if (scopedSessionId) {
        const active = (await api.activeTurnForConversation({
          conversationId: chatId,
          sessionId: scopedSessionId,
        })) as BrowserShellChatTurnActiveForConversationResponse | undefined
        if (this.isStale(token)) return
        if (active?.ok && active.turnId) {
          const activeTurnIndex = normalizeTurnIndex(active.activeTurnIndex)
          if (activeTurnIndex !== null) {
            const pruned = this.recordTurnIndex(active.turnId, activeTurnIndex, { prune: true })
            if (pruned) this.commit()
          }
          this.discoveredTurnId = active.turnId
          this.reconcileSubscription()
        } else if (latestEnd) {
          this.setEnd(latestEnd)
        }
      } else if (latestEnd) {
        this.setEnd(latestEnd)
      }
    } catch {
      // Hydration is best-effort; live subscription still recovers state.
    }
  }

  /**
   * Resolve the turn to attach to (guarding against resurrecting an ended turn)
   * and reconcile the live subscription to match: detach when the target is null
   * or changed, attach when it names a new live turn.
   */
  private reconcileSubscription(): void {
    const target = resolveSurfaceActiveTurnId(
      this.activeTurnIdHint,
      this.discoveredTurnId,
      this.endedTurnId,
    )
    if (target === this.activeTurnId) return
    this.teardownSubscription()
    this.activeTurnId = target
    if (this.chatId && target) {
      this.attachTurn(target)
    } else {
      // Detaching can flip isStreaming to false (e.g. the ended guard tripped).
      this.cancelScheduledCommit()
      this.commit()
    }
  }

  private teardownSubscription(): void {
    this.attachEpoch++
    this.activeTurnId = null
    this.offEvents?.()
    this.offEvents = null
    this.offEnd?.()
    this.offEnd = null
    if (this.poll !== null) {
      clearInterval(this.poll)
      this.poll = null
    }
  }

  private attachTurn(turnId: string): void {
    const api = this.resolveApi()
    if (!api) return
    const reducer = this.reducer
    const epoch = this.attachEpoch
    const live = (): boolean => this.attachEpoch === epoch
    const sequenceCursor = createContiguousTurnSequenceCursor(
      reducer.getState().events,
      turnId,
    )
    let backfillInFlight: Promise<void> | null = null
    // Re-subscribing re-initializes the end state for this attachment.
    this.end = null
    this.cancelScheduledCommit()
    this.commit()

    const applyEvents = (events: CanonicalRadiusAgentEvent[]): void => {
      if (!live() || events.length === 0) return
      const hasSequenceGap = sequenceCursor.observe(events)
      reducer.apply(events, { isStreaming: true })
      this.updateAgentRunsFromReducer()
      this.scheduleCommit()
      if (hasSequenceGap) void backfill()
    }

    const backfill = (): Promise<void> => {
      if (backfillInFlight) return backfillInFlight
      backfillInFlight = (async () => {
        let progressed = false
        try {
          const afterSeq = sequenceCursor.afterSeq()
          const response = (await api.resumeTurn({ turnId, afterSeq })) as
            | BrowserShellChatTurnResumeResponse
            | undefined
          if (!live() || !response?.ok) return
          applyEvents(response.events)
          progressed = sequenceCursor.afterSeq() > afterSeq
          if (response.end) this.markEnded(turnId, response.end)
        } catch {
          // Live subscription remains the primary path.
        } finally {
          backfillInFlight = null
          // A live gap can appear while an earlier resume request is in flight.
          // If that response advanced the contiguous cursor but did not close
          // the gap, immediately request the next slice instead of waiting for
          // the two-second safety poll. No-progress responses fall back to the
          // poll so an incomplete journal cannot spin a hot retry loop.
          if (live() && progressed && sequenceCursor.hasGap()) void backfill()
        }
      })()
      return backfillInFlight
    }

    // Marking a turn ended trips the resurrection guard, which tears this
    // attachment (and its resume poll) down. So before ending, drain any
    // journaled events we have not applied yet — a surface that attached after
    // the final event batch was broadcast but before `end` would otherwise lose
    // the last deltas and turn.completed, leaving an incomplete run. Main
    // journals those and completes the turn before broadcasting end, so one
    // resume here is enough; the live payload stays authoritative even if the
    // resume fails.
    const finalizeEnd = async (endPayload: BrowserShellChatEndPayload): Promise<void> => {
      try {
        const afterSeq = sequenceCursor.afterSeq()
        const response = (await api.resumeTurn({ turnId, afterSeq })) as
          | BrowserShellChatTurnResumeResponse
          | undefined
        if (live() && response?.ok) applyEvents(response.events)
      } catch {
        // Fall through to the live end payload below.
      }
      if (!live()) return
      this.markEnded(turnId, endPayload)
    }

    this.offEvents = api.onTurnEvents(turnId, (payload) => {
      const parsed = asEventsPayload(payload)
      if (parsed && parsed.events.length > 0) applyEvents(parsed.events)
    })
    this.offEnd = api.onTurnEnd(turnId, (payload) => {
      const parsed = asEndPayload(payload)
      if (parsed) void finalizeEnd(parsed)
    })
    void backfill()
    this.poll = setInterval(() => { void backfill() }, RESUME_POLL_INTERVAL_MS)
  }

  /**
   * Record a turn's end. Marking it ended flips {@link resolveSurfaceActiveTurnId}
   * to null, so reconciling tears the subscription + poll down and prevents the
   * stopped turn from re-attaching.
   */
  private markEnded(turnId: string, endPayload: BrowserShellChatEndPayload): void {
    this.endedTurnId = turnId
    this.end = endPayload
    this.reconcileSubscription()
    // reconcile only commits when it changes the attachment; ensure the end
    // payload is published even if the resolved target was unchanged.
    this.cancelScheduledCommit()
    this.commit()
  }

  private setEnd(end: BrowserShellChatEndPayload): void {
    this.end = end
    this.cancelScheduledCommit()
    this.commit()
  }

  private recordTurnIndex(
    turnId: string,
    turnIndex: number,
    options: { prune: boolean },
  ): boolean {
    const previous = this.turnIndexByTurnId.get(turnId)
    this.turnIndexByTurnId.set(turnId, turnIndex)
    if (!options.prune || previous === turnIndex) return false
    return this.pruneFromTurnIndex(turnIndex, turnId)
  }

  private pruneFromTurnIndex(replaceFromTurnIndex: number, replacementTurnId: string): boolean {
    const state = this.reducer.getState()
    const retainedEvents = state.events.filter((event) => {
      const eventTurnIndex = this.turnIndexByTurnId.get(event.turnId)
      return eventTurnIndex === undefined || eventTurnIndex < replaceFromTurnIndex
    })
    const retainedTurnIds = new Set(retainedEvents.map((event) => event.turnId))
    let changed = retainedEvents.length !== state.events.length

    for (const [turnId, turnIndex] of this.turnIndexByTurnId) {
      if (turnId === replacementTurnId) continue
      if (turnIndex >= replaceFromTurnIndex || !retainedTurnIds.has(turnId)) {
        this.turnIndexByTurnId.delete(turnId)
        changed = true
      }
    }
    this.turnIndexByTurnId.set(replacementTurnId, replaceFromTurnIndex)

    if (!changed) return false

    this.reducer.reset()
    if (retainedEvents.length > 0) {
      this.reducer.apply(retainedEvents, { isStreaming: false })
    }
    this.updateAgentRunsFromReducer()
    return true
  }

  private updateAgentRunsFromReducer(): void {
    const state = this.reducer.getState()
    this.agentRuns = projectAgentRunsWithTurnMetadata(
      state.agentRuns,
      state.events,
      this.turnIndexByTurnId,
    )
    this.planProgress = state.planProgress
  }

  private scheduleCommit(): void {
    if (this.commitTimer) return
    this.commitTimer = scheduleCoalesced(() => {
      this.commitTimer = null
      this.commit()
    })
  }

  private cancelScheduledCommit(): void {
    this.commitTimer?.cancel()
    this.commitTimer = null
  }

  /**
   * Publish a fresh snapshot when one of its fields actually changed. The
   * referential checks keep `useSyncExternalStore` from looping: `agentRuns`
   * only changes identity when the reducer produced a new array, and
   * isStreaming/end are primitives/stable refs.
   */
  private commit(): void {
    const isStreaming = isSurfaceStreaming(this.activeTurnId, this.end)
    const prev = this.store.getSnapshot()
    if (
      prev.agentRuns === this.agentRuns &&
      prev.planProgress === this.planProgress &&
      prev.isStreaming === isStreaming &&
      prev.end === this.end
    ) {
      return
    }
    this.store.setState({
      agentRuns: this.agentRuns,
      planProgress: this.planProgress,
      isStreaming,
      end: this.end,
    })
  }
}
