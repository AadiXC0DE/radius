/**
 * Detects an active agent turn that has gone silent: no canonical event of any
 * kind (tool, message, reasoning, context) for longer than the threshold while
 * the turn is still running. The chat surface shows only "The inference
 * provider is still working" in that state, so the app has to be the thing that
 * notices and records it. Pure state machine; the Sentry side effect is injected
 * so it can be tested and so this module has no electron dependency.
 */
export const DEFAULT_TURN_STALL_THRESHOLD_MS = 90_000

export interface PendingStallTool {
  id: string
  ordinal: number
  name: string
  startedAt: number
  lastProgressAt: number
}

export interface TurnStallState {
  turnStartedAt: number
  lastActivityAt: number
  lastActivityKind: string
  lastActivitySeq: number | null
  eventCount: number
  pendingToolName: string | null
  pendingToolStartedAt: number | null
  pendingTools: Map<string, PendingStallTool>
  nextToolOrdinal: number
  heartbeatCount: number
  lastHeartbeatAt: number | null
  lastHeartbeatGapMs: number | null
  maxHeartbeatGapMs: number
  terminalReported: boolean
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
  runtimePhase?: string
  pendingPermissionCount?: number
  subscriberCount?: number
  hostDestroyed?: boolean
  browserControlActive?: boolean
}

export type TurnStallReport =
  | { kind: 'stalled'; silentMs: number; state: TurnStallState; context: TurnStallContext }
  | { kind: 'recovered'; silentMs: number; resumedWith: string; state: TurnStallState; context: TurnStallContext }
  | { kind: 'ended-stalled' | 'ended-after-recovery'; silentMs: number; endKind: string; endStatus?: string; state: TurnStallState; context: TurnStallContext }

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
    pendingTools: new Map(),
    nextToolOrdinal: 0,
    heartbeatCount: 0,
    lastHeartbeatAt: null,
    lastHeartbeatGapMs: null,
    maxHeartbeatGapMs: 0,
    terminalReported: false,
    usedTokens: null,
    reportedAt: null,
    stallCount: 0,
  }
}

interface ActivityEvent {
  kind: string
  seq?: number
  status?: string
  payload?: Record<string, unknown>
}

function snapshot(state: TurnStallState): TurnStallState {
  return { ...state, pendingTools: new Map([...state.pendingTools].map(([id, tool]) => [id, { ...tool }])) }
}

/** Feed every canonical event, including local heartbeats for scheduling evidence. */
export function noteTurnActivity(
  state: TurnStallState,
  event: ActivityEvent,
  context: TurnStallContext,
  report: TurnStallReporter,
  now = Date.now(),
): void {
  if (event.kind === 'turn.heartbeat') {
    const gap = Math.max(0, now - (state.lastHeartbeatAt ?? state.turnStartedAt))
    state.heartbeatCount += 1
    state.lastHeartbeatAt = now
    state.lastHeartbeatGapMs = gap
    state.maxHeartbeatGapMs = Math.max(state.maxHeartbeatGapMs, gap)
    return // A Radius timer tick is not evidence that the provider is alive.
  }
  const payload = event.payload ?? {}
  const terminal = event.kind === 'turn.completed' || event.kind === 'turn.error'
  if (state.reportedAt !== null) {
    const silentMs = now - state.lastActivityAt
    if (terminal) {
      report({ kind: 'ended-stalled', silentMs, endKind: event.kind, endStatus: event.status, state: snapshot(state), context })
      state.terminalReported = true
    } else {
      report({ kind: 'recovered', silentMs, resumedWith: event.kind, state: snapshot(state), context })
    }
    state.reportedAt = null
  } else if (terminal && state.stallCount > 0 && !state.terminalReported) {
    report({ kind: 'ended-after-recovery', silentMs: now - state.lastActivityAt,
      endKind: event.kind, endStatus: event.status, state: snapshot(state), context })
    state.terminalReported = true
  }
  const toolId = typeof payload.toolId === 'string' ? payload.toolId : null
  if (event.kind === 'tool.started') {
    const id = toolId ?? `unidentified-${event.seq ?? state.eventCount}`
    const existing = state.pendingTools.get(id)
    if (existing) existing.lastProgressAt = now
    else state.pendingTools.set(id, {
      id, ordinal: state.nextToolOrdinal++, name: typeof payload.toolName === 'string' ? payload.toolName : 'tool', startedAt: now, lastProgressAt: now,
    })
  } else if (event.kind === 'tool.output.delta' && toolId) {
    const tool = state.pendingTools.get(toolId)
    if (tool) tool.lastProgressAt = now
  } else if (event.kind === 'tool.completed') {
    // An uncorrelated completion cannot clear another concurrently running tool.
    if (toolId) state.pendingTools.delete(toolId)
  } else if (event.kind === 'context.updated' && typeof payload.usedTokens === 'number') {
    state.usedTokens = payload.usedTokens
  }
  const oldest = state.pendingTools.values().next().value as PendingStallTool | undefined
  state.pendingToolName = oldest?.name ?? null
  state.pendingToolStartedAt = oldest?.startedAt ?? null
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
  report({ kind: 'stalled', silentMs, state: snapshot(state), context })
  return true
}

/** Where the silence sat: waiting on a tool, or waiting on the model. */
export function stallPhase(state: TurnStallState, context?: TurnStallContext): 'permission' | 'tool' | 'model' | 'first-response' {
  if ((context?.pendingPermissionCount ?? 0) > 0) return 'permission'
  if (state.pendingToolName) return 'tool'
  if (state.eventCount === 0) return 'first-response'
  return 'model'
}
