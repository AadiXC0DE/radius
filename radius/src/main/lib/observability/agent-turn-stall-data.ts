import { stallPhase, type TurnStallReport } from './agent-turn-stall-monitor.ts'

/** Shared by stall events, recovery breadcrumbs, and the local console log. */
export function buildTurnStallData(report: TurnStallReport, now: number, harness: boolean) {
  const { state, context } = report
  return {
    requestId: context.requestId,
    turnId: context.turnId,
    runId: context.runId,
    conversationId: context.conversationId,
    provider: context.provider,
    model: context.model,
    phase: stallPhase(state),
    silentMs: report.silentMs,
    lastActivityKind: state.lastActivityKind,
    lastActivitySeq: state.lastActivitySeq,
    eventCount: state.eventCount,
    pendingToolName: state.pendingToolName,
    pendingToolMs: state.pendingToolStartedAt !== null ? now - state.pendingToolStartedAt : null,
    // Sentry's default credential scrubber drops any key containing "token".
    // This is the numeric context usage, not a credential; retain the canonical
    // usedTokens name inside the monitor and rename only at the telemetry boundary.
    contextUsageCount: state.usedTokens,
    turnAgeMs: now - state.turnStartedAt,
    stallCount: state.stallCount,
    harness,
  }
}
