/**
 * Detects an active agent turn that has gone silent: no canonical event of any
 * kind (tool, message, reasoning, context) for longer than the threshold while
 * the turn is still running. The chat surface shows only "The inference
 * provider is still working" in that state, so the app has to be the thing that
 * notices and records it. Pure state machine; the Sentry side effect is injected
 * so it can be tested and so this module has no electron dependency.
 */
export const DEFAULT_TURN_STALL_THRESHOLD_MS = 90_000

export interface TurnStallState {
  turnStartedAt: number
  lastActivityAt: number
  lastActivityKind: string
  lastActivitySeq: number | null
  eventCount: number
  pendingToolName: string | null
  pendingToolStartedAt: number | null
  usedTokens: number | null
  /** When the current silence was reported; null when not stalled. */
  reportedAt: number | null
  stallCount: number
}

export interface TurnStallContext {
  requestId: string
  turnId: string
  runId: string
  conversationId: string
  provider: string
  model: string
}

export type TurnStallReport =
  | { kind: 'stalled'; silentMs: number; state: TurnStallState; context: TurnStallContext }
  | { kind: 'recovered'; silentMs: number; resumedWith: string; state: TurnStallState; context: TurnStallContext }
  | { kind: 'ended-stalled'; silentMs: number; endKind: string; state: TurnStallState; context: TurnStallContext }

export type TurnStallReporter = (report: TurnStallReport) => void

export function createTurnStallState(now = Date.now()): TurnStallState {
  return {
    turnStartedAt: now,
    lastActivityAt: now,
    lastActivityKind: 'turn.started',
    lastActivitySeq: null,
    eventCount: 0,
    pendingToolName: null,
    pendingToolStartedAt: null,
    usedTokens: null,
    reportedAt: null,
    stallCount: 0,
  }
}

interface ActivityEvent {
  kind: string
  seq?: number
  payload?: Record<string, unknown>
}

/** Feed every canonical event of the turn (heartbeats excluded by the caller). */
export function noteTurnActivity(
  state: TurnStallState,
  event: ActivityEvent,
  context: TurnStallContext,
  report: TurnStallReporter,
  now = Date.now(),
): void {
  if (event.kind === 'turn.heartbeat') return
  const payload = event.payload ?? {}
  if (state.reportedAt !== null) {
    const silentMs = now - state.lastActivityAt
    if (event.kind === 'turn.completed' || event.kind === 'turn.error') {
      report({ kind: 'ended-stalled', silentMs, endKind: event.kind, state, context })
    } else {
      report({ kind: 'recovered', silentMs, resumedWith: event.kind, state, context })
    }
    state.reportedAt = null
  }
  if (event.kind === 'tool.started') {
    state.pendingToolName = typeof payload.toolName === 'string' ? payload.toolName : 'tool'
    state.pendingToolStartedAt = now
  } else if (event.kind === 'tool.completed') {
    state.pendingToolName = null
    state.pendingToolStartedAt = null
  } else if (event.kind === 'context.updated' && typeof payload.usedTokens === 'number') {
    state.usedTokens = payload.usedTokens
  }
  state.lastActivityAt = now
  state.lastActivityKind = event.kind
  state.lastActivitySeq = typeof event.seq === 'number' ? event.seq : state.lastActivitySeq
  state.eventCount += 1
}

/** Called on the heartbeat tick; reports once per silence. Returns true when a stall was just reported. */
export function checkTurnStall(
  state: TurnStallState,
  context: TurnStallContext,
  report: TurnStallReporter,
  now = Date.now(),
  thresholdMs = DEFAULT_TURN_STALL_THRESHOLD_MS,
): boolean {
  if (state.reportedAt !== null) return false
  const silentMs = now - state.lastActivityAt
  if (silentMs < thresholdMs) return false
  state.reportedAt = now
  state.stallCount += 1
  report({ kind: 'stalled', silentMs, state, context })
  return true
}

/** Where the silence sat: waiting on a tool, or waiting on the model. */
export function stallPhase(state: TurnStallState): 'tool' | 'model' | 'first-response' {
  if (state.pendingToolName) return 'tool'
  if (state.eventCount === 0) return 'first-response'
  return 'model'
}
