import { normalizeBrowserTelemetryTool } from '@inspector/contracts'
import { stallPhase, type TurnStallReport } from './agent-turn-stall-monitor'
import { withSentryMain } from './sentry-runtime'

// One Sentry issue per (provider, phase): "codex-bridge model stall" groups all
// silent-model turns for Codex, "codex-bridge tool stall" all hung tool calls.
export function reportTurnStallToSentry(report: TurnStallReport): void {
  const { state, context } = report
  const phase = stallPhase(state)
  const tool = normalizeBrowserTelemetryTool(state.pendingToolName?.replace(/^.*[./]/, ''))
  const seconds = Math.round(report.silentMs / 1000)
  const common = {
    requestId: context.requestId,
    turnId: context.turnId,
    runId: context.runId,
    conversationId: context.conversationId,
    provider: context.provider,
    model: context.model,
    phase,
    silentMs: report.silentMs,
    lastActivityKind: state.lastActivityKind,
    lastActivitySeq: state.lastActivitySeq,
    eventCount: state.eventCount,
    pendingToolName: state.pendingToolName,
    pendingToolMs: state.pendingToolStartedAt ? Date.now() - state.pendingToolStartedAt : null,
    usedTokens: state.usedTokens,
    turnAgeMs: Date.now() - state.turnStartedAt,
    stallCount: state.stallCount,
    harness: process.env.INSPECTOR_AGENT_HARNESS === '1',
  }
  console.warn('[agent-turn-stall]', report.kind, JSON.stringify(common))
  withSentryMain((Sentry) => {
    if (report.kind === 'stalled') {
      Sentry.captureMessage(`Agent turn silent for ${seconds}s (${context.provider}, ${phase})`, {
        level: 'warning',
        tags: { tool, operation: tool, error_category: 'stall', component: 'agent-turn-stall', provider: context.provider, stallPhase: phase, model: context.model },
        extra: common,
        fingerprint: ['agent-turn-stall', context.provider, phase],
      })
      return
    }
    Sentry.addBreadcrumb({
      category: 'agent-turn-stall',
      level: report.kind === 'ended-stalled' ? 'warning' : 'info',
      message: report.kind === 'recovered'
        ? `Turn resumed after ${seconds}s silence with ${report.resumedWith}`
        : `Turn ended (${report.endKind}) after ${seconds}s silence`,
      data: common,
    })
    if (report.kind === 'ended-stalled') {
      Sentry.captureMessage(`Agent turn ended after ${seconds}s silence (${context.provider}, ${phase})`, {
        level: 'warning',
        tags: { tool, operation: tool, error_category: 'stall', component: 'agent-turn-stall', provider: context.provider, stallPhase: phase, model: context.model, outcome: report.endKind },
        extra: common,
        fingerprint: ['agent-turn-stall-ended', context.provider, phase],
      })
    }
  })
}
