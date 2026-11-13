import assert from 'node:assert/strict'
import test from 'node:test'
import { checkTurnStall, createTurnStallState, endTurnStall, noteTurnActivity, noteTurnDiagnostic, type TurnStallReport } from '../../src/main/lib/observability/agent-turn-stall-monitor'
import { buildTurnStallEvent } from '../../src/main/lib/observability/agent-turn-stall-event'

const context = { requestId: 'req', turnId: 'turn', runId: 'run', conversationId: 'chat', provider: 'claude-code', model: 'opus' }
function fixture() {
  const state = createTurnStallState(0)
  const reports: TurnStallReport[] = []
  const report = (value: TurnStallReport) => { reports.push(value) }
  const event = (kind: string, at: number, toolId?: string, payload = {}, status?: string) => noteTurnActivity(state, { kind, status, payload: { toolId, toolName: 'Bash', ...payload } }, context, report, at)
  const check = (at: number) => checkTurnStall(state, context, report, at)
  return { state, reports, report, event, check }
}

test('notices and same-ID elapsed updates do not recover or restart an unfinished Bash call', () => {
  const f = fixture()
  f.event('tool.started', 1_000, 'a')
  assert.ok(f.check(96_000))
  f.event('system.notice', 160_000)
  f.event('tool.started', 175_000, 'a', { args: { command: 'pnpm test private-file' } })
  noteTurnDiagnostic(f.state, { kind: 'sdk.received', messageType: 'tool_progress' }, 190_000)
  assert.equal(f.check(260_000), false)
  assert.equal(f.state.tools.get('a')?.startedAt, 1_000)
  assert.equal(f.reports.length, 1)
  assert.equal(f.state.lastActivityAt, 1_000)
  f.event('tool.completed', 357_000, 'a')
  assert.deepEqual(f.reports.map((r) => r.kind), ['stalled', 'recovered'])
  assert.equal(f.reports[1].outcome, 'completed')
  assert.equal(f.reports[0].state.tools.get('a')?.command, null, 'old reports are immutable')
})

test('sibling tool progress and completion cannot clear the stalled tool', () => {
  const f = fixture()
  f.event('tool.started', 1_000, 'a')
  f.event('tool.started', 50_000, 'b')
  f.check(100_000)
  f.event('tool.output.delta', 101_000, 'b', { text: 'progress' })
  f.event('tool.completed', 102_000, 'b')
  assert.equal(f.state.tools.size, 1)
  assert.equal(f.reports.length, 1)
  f.event('tool.output.delta', 103_000, 'a', { text: '' })
  assert.equal(f.reports.length, 1, 'empty output is not progress')
  f.event('tool.output.delta', 104_000, 'a', { text: 'progress' })
  assert.equal(f.reports[1].outcome, 'progressed')
  assert.equal(f.check(194_000), true, 'a new silence can start a new episode')
})

test('pre-execution and result hooks identify a result stuck before canonical settlement', () => {
  const f = fixture()
  f.check(90_000)
  noteTurnDiagnostic(f.state, { kind: 'tool.pre-execution', toolId: 'a', toolName: 'Bash' }, 91_000)
  f.event('tool.started', 92_000, 'a')
  assert.equal(f.reports[1].outcome, 'progressed', 'first canonical start still recovers a model stall')
  noteTurnDiagnostic(f.state, { kind: 'tool.result', toolId: 'a', toolName: 'Bash' }, 100_000)
  noteTurnDiagnostic(f.state, { kind: 'sdk.received', messageType: 'user' }, 180_000)
  noteTurnDiagnostic(f.state, { kind: 'sdk.normalized', canonicalCount: 0 }, 180_000)
  assert.equal(f.check(181_000), false, 'allow the result a settlement window')
  f.check(191_000)
  assert.equal(f.reports[2].state.episode?.classification, 'tool-result-not-settled')
  assert.equal(f.state.tools.get('a')?.startedAt, 91_000)
})

test('live heartbeat within requested timeout is informational and escalates only once on deadline', () => {
  const f = fixture()
  f.event('tool.started', 0, 'a', { args: { command: 'sleep 110', timeout: 200_000, run_in_background: false } })
  noteTurnDiagnostic(f.state, { kind: 'sdk.received', messageType: 'tool_progress', heartbeat: true, toolId: 'a' }, 90_000)
  f.check(105_000)
  assert.equal(buildTurnStallEvent(f.reports[0]).level, 'info')
  assert.equal(f.reports[0].state.episode?.classification, 'tool-running-without-output')
  noteTurnDiagnostic(f.state, { kind: 'sdk.received', messageType: 'tool_progress', heartbeat: true, toolId: 'a' }, 210_000)
  assert.equal(f.check(216_000), true)
  assert.equal(f.reports[1].kind, 'escalated')
  assert.equal(buildTurnStallEvent(f.reports[1]).level, 'warning')
  assert.equal(buildTurnStallEvent(f.reports[0]).extra.episodeId, buildTurnStallEvent(f.reports[1]).extra.episodeId)
  assert.equal(f.check(300_000), false)
})

test('missing heartbeats escalate before a long timeout and late hooks cannot resurrect completed tools', () => {
  const f = fixture()
  f.event('tool.started', 0, 'a', { args: { timeout: 600_000 } })
  noteTurnDiagnostic(f.state, { kind: 'sdk.received', messageType: 'tool_progress', heartbeat: true, toolId: 'a' }, 90_000)
  f.check(105_000)
  assert.equal(f.check(180_000), true)
  f.event('tool.completed', 181_000, 'a')
  noteTurnDiagnostic(f.state, { kind: 'tool.result', toolId: 'a', toolName: 'Bash' }, 182_000)
  f.event('tool.started', 183_000, 'a')
  assert.equal(f.state.tools.size, 0)
  assert.equal(f.state.lastActivityAt, 181_000)
})

test('a quiet but live sibling cannot mask a second tool that stops progressing', () => {
  const f = fixture()
  f.event('tool.started', 0, 'a', { args: { timeout: 600_000 } })
  noteTurnDiagnostic(f.state, { kind: 'sdk.received', messageType: 'tool_progress', heartbeat: true, toolId: 'a' }, 90_000)
  f.check(100_000)
  f.event('tool.started', 101_000, 'b')
  noteTurnDiagnostic(f.state, { kind: 'sdk.received', messageType: 'tool_progress', heartbeat: true, toolId: 'a' }, 180_000)
  f.check(200_000)
  assert.equal(f.reports[1].kind, 'escalated')
  assert.equal(f.state.episode?.toolId, 'b')
  f.event('tool.completed', 201_000, 'a')
  assert.equal(f.reports.length, 2)
})

test('SDK interruption errors remain cancellation outcomes even when no tool completion arrives', () => {
  const f = fixture()
  f.check(90_000)
  noteTurnDiagnostic(f.state, { kind: 'interrupt.requested' }, 95_000)
  f.event('turn.error', 96_000, undefined, {}, 'failed')
  assert.equal(f.reports[1].outcome, 'cancelled')
})

test('blocked plan review does not trigger a stall warning', () => {
  const f = fixture()
  f.event('tool.started', 0, 'plan', {}, 'blocked')
  assert.equal(f.check(100_000), false)
  f.event('tool.completed', 110_000, 'plan')
  assert.equal(f.state.permissions.size, 0)
})

for (const outcome of ['completed', 'failed', 'cancelled', 'disposed'] as const) {
  test(`standalone ${outcome} outcome retains pending tool, SDK cause and episode correlation exactly once`, () => {
    const f = fixture()
    f.event('tool.started', 0, 'a')
    f.check(90_000)
    noteTurnDiagnostic(f.state, { kind: 'sdk.error', errorCategory: 'process-exit', exitCode: 1 }, 91_000)
    if (outcome === 'disposed') endTurnStall(f.state, context, f.report, outcome, 92_000)
    else f.event(outcome === 'failed' ? 'turn.error' : 'turn.completed', 92_000, undefined, {}, outcome)
    endTurnStall(f.state, context, f.report, 'disposed', 93_000)
    f.event('turn.completed', 94_000)
    assert.equal(f.reports.length, 2)
    assert.equal(f.reports[1].outcome, outcome)
    const [started, ended] = f.reports.map(buildTurnStallEvent)
    assert.equal(ended.extra.episodeId, started.extra.episodeId)
    assert.equal(ended.extra.pendingToolCount, 1)
    assert.equal(ended.extra.sdk.exitCode, 1)
    assert.equal(started.extra.sdk.exitCode, null)
  })
}

test('approval waits are excluded without hiding a different stalled tool', () => {
  const f = fixture()
  f.event('tool.started', 0, 'a')
  f.event('permission.requested', 1_000, 'a', { permissionId: 'p' })
  assert.equal(f.check(100_000), false)
  f.event('permission.resolved', 150_000, 'a', { permissionId: 'p' })
  assert.equal(f.check(151_000), false)
  f.event('permission.requested', 160_000, 'a', { permissionId: 'p' })
  f.event('tool.started', 161_000, 'b')
  assert.ok(f.check(260_000))
  assert.equal(f.state.episode?.toolId, 'b')
})

test('payloads are bounded and omit raw commands, paths, IDs, tool names and SDK text', () => {
  const f = fixture()
  const secret = '/Users/private-name/project-secret password=private-secret'
  for (let i = 0; i < 200; i++) {
    f.event('tool.started', 0, `${secret}-${i}`, { toolName: secret, args: { command: `curl https://private.example/?key=${secret}`, timeout: 600_000 } })
    noteTurnDiagnostic(f.state, { kind: 'sdk.received', messageType: secret, messageSubtype: secret }, 1_000)
  }
  f.check(100_000)
  const event = buildTurnStallEvent({ ...f.reports[0], context: { ...context, requestId: secret, runId: secret, model: secret, provider: secret } })
  const serialized = JSON.stringify(event)
  assert.doesNotMatch(serialized, /private-name|project-secret|private-secret|private\.example/)
  assert.ok(serialized.length < 20_000)
  assert.ok(event.extra.pendingTools.length <= 16)
  assert.ok(event.extra.timeline.length <= 30)
  assert.equal(f.state.tools.size, 128)
  assert.ok(event.extra.omittedToolCount > 0)
  assert.equal(event.extra.pendingTools[0].commandSummary, 'curl [arguments omitted]')
})

for (const completion of ['permission.resolved', 'permission.expired'] as const) {
  test(`${completion} excludes long approval waits from command deadlines`, () => {
    const state = createTurnStallState(0)
    const reports: TurnStallReport[] = []
    const report = (value: TurnStallReport) => { reports.push(value) }
    noteTurnActivity(state, { kind: 'tool.started', payload: { toolId: 'approval-tool', toolName: 'Bash', args: { timeout: 120_000 } } }, context, report, 0)
    noteTurnActivity(state, { kind: 'permission.requested', payload: { permissionId: 'approval', toolId: 'approval-tool' } }, context, report, 0)
    noteTurnActivity(state, { kind: completion, payload: { permissionId: 'approval' } }, context, report, 600_000)
    assert.equal(state.permissions.size, 0)
    noteTurnDiagnostic(state, { kind: 'sdk.received', messageType: 'tool_progress', toolId: 'approval-tool', heartbeat: true }, 690_000)
    assert.equal(checkTurnStall(state, context, report, 690_001), true)
    assert.equal(reports[0].state.episode?.severity, 'info')
    noteTurnDiagnostic(state, { kind: 'sdk.received', messageType: 'tool_progress', toolId: 'approval-tool', heartbeat: true }, 736_000)
    assert.equal(checkTurnStall(state, context, report, 736_001), true)
    assert.equal(reports[1].kind, 'escalated')
  })
}

test('overlapping approvals do not double count wait time', () => {
  const state = createTurnStallState(0)
  const report = () => {}
  noteTurnActivity(state, { kind: 'tool.started', payload: { toolId: 'tool', toolName: 'Bash' } }, context, report, 0)
  for (const [permissionId, now] of [['one', 10], ['two', 20]] as const) {
    noteTurnActivity(state, { kind: 'permission.requested', payload: { permissionId, toolId: 'tool' } }, context, report, now)
  }
  noteTurnActivity(state, { kind: 'permission.resolved', payload: { permissionId: 'one' } }, context, report, 30)
  noteTurnActivity(state, { kind: 'permission.expired', payload: { permissionId: 'two' } }, context, report, 40)
  assert.equal(state.tools.get('tool')?.approvalWaitMs, 30)
})
