import { normalizeBrowserTelemetryTool } from '@inspector/contracts'
import { stallPhase, type TurnStallReport } from './agent-turn-stall-monitor'
import { withSentryMain } from './sentry-runtime'

// Closed vocabulary for the other harness tools. Never return an arbitrary
// provider-supplied name, which may contain a command, path or other content.
const NON_BROWSER_STALL_TOOLS = new Set([
  'Bash', 'Read', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'Glob', 'Grep',
  'WebFetch', 'WebSearch', 'Task', 'TaskOutput', 'TaskStop', 'TodoWrite',
  'AskUserQuestion', 'EnterPlanMode', 'ExitPlanMode',
  'CodexCommandExec', 'CodexApplyPatch', 'CodexMcpTool', 'CodexWebSearch', 'CodexPlan',
])

function normalizeStallTool(value: string | null): string {
  const name = value?.replace(/^.*[./]/, '')
  if (name && NON_BROWSER_STALL_TOOLS.has(name)) return name
  return normalizeBrowserTelemetryTool(name)
}

// One Sentry issue per (provider, phase): "codex-bridge model stall" groups all
// silent-model turns for Codex; pending tools remain unproven hangs.
export function reportTurnStallToSentry(report: TurnStallReport): void {
  const { state, context } = report
  const phase = stallPhase(state, context)
  const tool = normalizeStallTool(state.pendingToolName)
  const seconds = Math.round(report.silentMs / 1000)
  const common = {
    requestId: context.requestId,
    turnId: context.turnId,
    runId: context.runId,
    conversationId: context.conversationId,
    provider: context.provider,
    model: context.model,
    phase,
    silenceId: `${context.turnId}:${state.stallCount}`,
    outcome: report.kind,
    runtimePhase: context.runtimePhase,
    pendingPermissionCount: context.pendingPermissionCount,
    subscriberCount: context.subscriberCount,
    hostDestroyed: context.hostDestroyed,
    browserControlActive: context.browserControlActive,
    silentMs: report.silentMs,
    lastActivityKind: state.lastActivityKind,
    lastActivitySeq: state.lastActivitySeq,
    eventCount: state.eventCount,
    pendingToolName: tool,
    pendingToolMs: state.pendingToolStartedAt !== null ? Date.now() - state.pendingToolStartedAt : null,
    pendingToolCount: state.pendingTools.size,
    // Local ordinals, normalized names and timings only; no tool arguments,
    // outputs, or provider-supplied call IDs in telemetry.
    pendingTools: [...state.pendingTools.values()].slice(0, 20).map(pending => ({
      ordinal: pending.ordinal, name: normalizeStallTool(pending.name),
      ageMs: Date.now() - pending.startedAt, progressAgeMs: Date.now() - pending.lastProgressAt,
    })),
    heartbeatCount: state.heartbeatCount,
    heartbeatAgeMs: state.lastHeartbeatAt === null ? null : Date.now() - state.lastHeartbeatAt,
    lastHeartbeatGapMs: state.lastHeartbeatGapMs,
    maxHeartbeatGapMs: state.maxHeartbeatGapMs,
    heartbeatSource: 'radius-timer',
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
    const outcome = report.kind === 'recovered' ? report.resumedWith : report.endStatus ?? report.endKind
    Sentry.addBreadcrumb({
      category: 'agent-turn-stall',
      level: report.kind === 'ended-stalled' ? 'warning' : 'info',
      message: report.kind === 'recovered'
        ? `Turn resumed after ${seconds}s silence with ${report.resumedWith}`
        : `Turn ended (${report.endKind}) after ${seconds}s silence`,
      data: common,
    })
    // Breadcrumbs alone disappear if the turn recovers and no later error is
    // sent. Persist a correlated outcome even when recovery succeeds.
    Sentry.captureMessage(`Agent turn silence outcome (${context.provider}, ${report.kind})`, {
      level: report.kind === 'ended-stalled' ? 'warning' : 'info',
      tags: { tool, operation: tool, error_category: 'stall', component: 'agent-turn-stall', provider: context.provider, stallPhase: phase, model: context.model, outcome },
      extra: common,
      fingerprint: ['agent-turn-stall-outcome', context.provider],
    })
  })
}
