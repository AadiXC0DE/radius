import assert from 'node:assert/strict'
import test from 'node:test'

import {
  checkTurnStall,
  createTurnStallState,
  noteTurnActivity,
  stallPhase,
  type TurnStallReport,
} from '../../src/main/lib/observability/agent-turn-stall-monitor.ts'
import {
  classifyCodexAppServerLogLine,
  emitHarnessDiagnostic,
  isCodexTracingSpanNoise,
  parseHarnessDiagnosticLine,
} from '../../src/main/lib/agent-runtime/harness-diagnostics.ts'

const context = { requestId: 'req', turnId: 'turn', runId: 'run', conversationId: 'conv', provider: 'codex-bridge', model: 'codex-bridge/gpt-5.6-sol' }

test('streamed plan starts refresh progress without changing call age or ordinal', () => {
  const state = createTurnStallState(0)
  const event = { kind: 'tool.started', payload: { toolId: 'plan', toolName: 'CodexPlan' } }
  noteTurnActivity(state, event, context, () => {}, 10)
  noteTurnActivity(state, event, context, () => {}, 100)
  assert.equal(state.tools.size, 1)
  assert.equal(state.tools.get('plan')?.startedAt, 10)
  assert.equal(state.tools.get('plan')?.lastProgressAt, 100)
  assert.equal(state.tools.get('plan')?.alias, 'tool-1')
  assert.equal(state.toolCounter, 1)
})

test('concurrent tools retain the oldest pending call and its progress after another call completes', () => {
  const state = createTurnStallState(0)
  const reports: TurnStallReport[] = []
  const report = (value: TurnStallReport) => { reports.push(value) }
  noteTurnActivity(state, { kind: 'tool.started', payload: { toolId: 'a', toolName: 'Bash' } }, context, report, 0)
  noteTurnActivity(state, { kind: 'tool.started', payload: { toolId: 'b', toolName: 'browser_run' } }, context, report, 10)
  noteTurnActivity(state, { kind: 'tool.output.delta', payload: { toolId: 'a', output: 'Private output' } }, context, report, 20)
  noteTurnActivity(state, { kind: 'tool.completed', payload: { toolId: 'b' } }, context, report, 30)
  noteTurnActivity(state, { kind: 'tool.completed', payload: {} }, context, report, 40)
  assert.equal(state.tools.size, 1)
  assert.equal(state.tools.values().next().value?.name, 'Bash')
  assert.equal(state.tools.values().next().value?.startedAt, 0)
  assert.equal(state.tools.get('a')?.lastProgressAt, 20)
  checkTurnStall(state, context, report, 100_000)
  noteTurnActivity(state, { kind: 'tool.completed', payload: { toolId: 'a' } }, context, report, 110_000)
  assert.equal(state.tools.size, 0)
  assert.equal(reports[0].state.tools.size, 1, 'Reported evidence is immutable after recovery')
  assert.equal(reports[0].state.reportedAt, 100_000)
  noteTurnActivity(state, { kind: 'turn.completed', status: 'completed' }, context, report, 120_000)
  assert.deepEqual(reports.map(value => value.kind), ['stalled', 'recovered', 'ended-after-recovery'])
  assert.doesNotMatch(JSON.stringify(reports), /Private output/)
})

test('local heartbeat gaps and permission waits are distinguishable from provider activity', () => {
  const state = createTurnStallState(0)
  const reports: TurnStallReport[] = []
  const report = (value: TurnStallReport) => { reports.push(value) }
  noteTurnActivity(state, { kind: 'turn.heartbeat' }, context, report, 15_000)
  noteTurnActivity(state, { kind: 'turn.heartbeat' }, context, report, 150_000)
  assert.equal(state.eventCount, 0)
  assert.equal(state.lastHeartbeatGapMs, 135_000)
  assert.equal(checkTurnStall(state, { ...context, pendingPermissionCount: 1 }, report, 150_000), false)
  assert.equal(stallPhase(state, { ...context, pendingPermissionCount: 1 }), 'permission')
  assert.equal(checkTurnStall(state, context, report, 150_001), true)
  noteTurnActivity(state, { kind: 'turn.completed', status: 'cancelled' }, context, report, 160_000)
  assert.equal(reports[1].kind, 'ended-stalled')
  assert.equal(reports[1].outcome, 'cancelled')
})

test('a turn silent past the threshold is reported once, then a recovery is reported when events resume', () => {
  const reports: TurnStallReport[] = []
  const report = (r: TurnStallReport) => { reports.push(r) }
  const state = createTurnStallState(0)
  noteTurnActivity(state, { kind: 'tool.completed', seq: 5, payload: { toolName: 'browser_run' } }, context, report, 10_000)
  noteTurnActivity(state, { kind: 'context.updated', seq: 6, payload: { usedTokens: 30_903 } }, context, report, 10_100)
  noteTurnActivity(state, { kind: 'reasoning.started', seq: 7 }, context, report, 12_000)
  // Heartbeats never count as activity.
  noteTurnActivity(state, { kind: 'turn.heartbeat', seq: 8 }, context, report, 60_000)

  assert.equal(checkTurnStall(state, context, report, 60_000), false)
  assert.equal(checkTurnStall(state, context, report, 102_500), true)
  assert.equal(checkTurnStall(state, context, report, 200_000), false, 'one report per silence')
  assert.equal(reports.length, 1)
  assert.equal(reports[0].kind, 'stalled')
  assert.equal(reports[0].silentMs, 90_500)
  assert.equal(stallPhase(state), 'model')
  assert.equal(state.usedTokens, 30_903)
  assert.equal(state.lastActivityKind, 'reasoning.started')

  noteTurnActivity(state, { kind: 'tool.started', seq: 9, payload: { toolName: 'browser_run', toolId: 'browser-call' } }, context, report, 287_000)
  assert.equal(reports.length, 2)
  assert.equal(reports[1].kind, 'recovered')
  assert.equal(reports[1].silentMs, 275_000)
  assert.equal(state.reportedAt, null)
  assert.equal(stallPhase(state), 'tool')
})

test('a turn that ends while stalled reports ended-stalled with the end kind', () => {
  const reports: TurnStallReport[] = []
  const report = (r: TurnStallReport) => { reports.push(r) }
  const state = createTurnStallState(0)
  noteTurnActivity(state, { kind: 'message.completed', seq: 1 }, context, report, 1_000)
  checkTurnStall(state, context, report, 100_000)
  noteTurnActivity(state, { kind: 'turn.completed', seq: 2 }, context, report, 300_000)
  assert.deepEqual(reports.map((r) => r.kind), ['stalled', 'ended-stalled'])
})

test('codex app-server stream-health lines classify into diagnostics and span noise is dropped', () => {
  assert.equal(classifyCodexAppServerLogLine('2026-09-25T00:52:31.386Z  WARN codex_core::client: idle timeout waiting for SSE')?.category, 'stream.idle-timeout')
  assert.equal(classifyCodexAppServerLogLine('2026-09-25T00:52:31Z  INFO codex_core::client: stream disconnected - retrying sampling request (1/5)')?.category, 'stream.disconnected')
  assert.equal(classifyCodexAppServerLogLine('2026-09-25T00:52:31Z  INFO session_loop{thread_id=01a0}:turn{turn.id=500 model=gpt-5.6-sol}: codex_core::client: new')?.category, 'stream.request-started')
  assert.equal(classifyCodexAppServerLogLine('2026-09-25T00:52:31Z  INFO codex_core::tasks: enter'), null)
  // Numbers inside span fields (turn ids, "500" tokens) must not read as provider errors.
  assert.equal(classifyCodexAppServerLogLine('2026-09-25T00:52:31Z  INFO session_loop{thread_id=01a0}:turn{turn.id=01a0-500 model=gpt}: codex_core::stream_events_utils: ToolCall: exec 429'), null)
  assert.equal(classifyCodexAppServerLogLine('2026-09-25T00:52:31Z  WARN codex_core::client: request failed with status 429 Too Many Requests')?.category, 'provider.error')
  // The plugin-marketplace 401 warning is unrelated to the model provider.
  assert.equal(classifyCodexAppServerLogLine('2026-09-25T00:52:31Z  WARN codex_core_plugins::manager: failed to warm featured plugin ids cache error=… failed with status 401 Unauthorized'), null)
  assert.equal(classifyCodexAppServerLogLine('2026-09-25T00:52:31Z  WARN codex_core::session: startup auth prewarm failed: Missing environment variable: `AZURE_OPENAI_API_KEY`.')?.category, 'provider.error')
  const sse = classifyCodexAppServerLogLine('2026-09-25T01:26:45.902018Z TRACE codex_api::sse::responses: SSE event: {"type":"response.output_text.delta","delta":"OK"}')
  assert.equal(sse?.category, 'sse.response.output_text.delta')
  assert.equal(sse?.level, 'debug')
  assert.equal(sse?.message, 'SSE response.output_text.delta')
  assert.equal(isCodexTracingSpanNoise('2026-09-25T00:52:31Z  INFO codex_core::tasks: exit'), true)
  assert.equal(isCodexTracingSpanNoise('2026-09-25T00:52:31Z  INFO codex_core::handlers: close time.busy=2.52ms time.idle=301s'), true)
  assert.equal(isCodexTracingSpanNoise('2026-09-25T00:52:31Z  INFO codex_core::stream_events_utils: ToolCall: exec …'), false)
})

test('diagnostics round-trip through the stderr line format', () => {
  const lines: string[] = []
  const original = process.stderr.write.bind(process.stderr)
  ;(process.stderr as unknown as { write: (chunk: string) => boolean }).write = (chunk: string) => { lines.push(String(chunk)); return true }
  try {
    emitHarnessDiagnostic({ source: 'codex-app-server', category: 'stream.idle-timeout', level: 'warning', message: 'idle timeout waiting for SSE', requestId: 'req-1' })
  } finally {
    ;(process.stderr as unknown as { write: typeof original }).write = original
  }
  assert.equal(lines.length, 1)
  const parsed = parseHarnessDiagnosticLine(lines[0])
  assert.equal(parsed?.category, 'stream.idle-timeout')
  assert.equal(parsed?.level, 'warning')
  assert.equal(parsed?.requestId, 'req-1')
  assert.match(parsed?.at ?? '', /^\d{4}-/)
  assert.equal(parseHarnessDiagnosticLine('(node:823) ExperimentalWarning: SQLite'), null)
})
