import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import vm from 'node:vm'
import test from 'node:test'
import ts from 'typescript'
import { buildTurnStallEvent } from '../../src/main/lib/observability/agent-turn-stall-event'
import * as monitor from '../../src/main/lib/observability/agent-turn-stall-monitor'

test('silence and successful recovery emit linked durable events with bounded content-free tool evidence', () => {
  const events: Array<{ message: string; data: any }> = []
  const require = createRequire(import.meta.url)
  const exports: Record<string, any> = {}
  const code = ts.transpileModule(readFileSync(new URL('../../src/main/lib/observability/agent-turn-stall-sentry.ts', import.meta.url), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText
  vm.runInNewContext(code, { exports, process: { env: {} }, console: { warn() {}, info() {} }, require: (id: string) => {
    if (id.endsWith('agent-turn-stall-event')) return { buildTurnStallEvent }
    if (id.endsWith('agent-turn-stall-host-health')) return { readTurnStallHostHealth: () => ({}) }
    if (id.endsWith('sentry-runtime')) return { withSentryMain: (run: (sdk: unknown) => void) => run({
      captureEvent: (data: any) => events.push({ message: data.message, data }),
    }) }
    return require(id)
  } })
  const report = exports.reportTurnStallToSentry
  const context = { requestId: 'req', turnId: 'turn', runId: 'run', conversationId: 'conv', provider: 'codex-bridge', model: 'test' }
  const state = monitor.createTurnStallState(0)
  monitor.noteTurnActivity(state, { kind: 'tool.started', payload: { toolId: 'private-call', toolName: 'private-name', input: 'secret command' } }, context, report, 0)
  monitor.checkTurnStall(state, context, report, 90_000)
  monitor.noteTurnActivity(state, { kind: 'tool.completed', payload: { toolId: 'private-call', output: 'private-output' } }, context, report, 95_000)
  monitor.noteTurnActivity(state, { kind: 'turn.completed', status: 'completed' }, context, report, 96_000)
  assert.equal(events.length, 3)
  assert.equal(new Set(events.map(event => event.data.extra.episodeId)).size, 1)
  assert.deepEqual(events.map(event => event.data.level), ['warning', 'info', 'info'])
  assert.equal(events[0].data.tags.stallPhase, 'tool')
  assert.equal(events[0].data.extra.pendingToolCount, 1)
  assert.notEqual(events[0].data.extra.pendingTools[0].ageMs, null, 'A tool started at timestamp zero has an age')
  assert.equal(events[2].data.tags.outcome, 'completed')
  assert.doesNotMatch(JSON.stringify(events), /private-call|private-name|secret command|private-output/)

  const tools = monitor.createTurnStallState(0)
  for (const [index, name] of ['Bash', 'CodexCommandExec', 'CodexPlan', 'Read', 'mcp__radius__browser_run', 'private-tool'].entries()) {
    monitor.noteTurnActivity(tools, { kind: 'tool.started', payload: { toolId: `call-${index}`, toolName: name } }, context, report, index)
  }
  monitor.checkTurnStall(tools, context, report, 90_010)
  assert.equal(events[3].data.extra.pendingTools[0].name, 'Bash')
  assert.deepEqual(Array.from(events[3].data.extra.pendingTools, (tool: any) => tool.name),
    ['Bash', 'CodexCommandExec', 'CodexPlan', 'Read', 'browser_run', 'other-tool'])
  assert.doesNotMatch(JSON.stringify(events[3]), /private-tool|call-\d/)
})
