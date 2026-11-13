import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import type { RuntimeAgentCanonicalEventInput } from '../../src/main/lib/agent-runtime/extensions/types'
import { SubagentStore } from '../../src/main/lib/chat/subagent-store'
import { ClaudeSubagentTracker } from '../../src/main/lib/claude-code/subagent-tracker'
import { CodexCanonicalEventNormalizer } from '../../src/main/lib/codex/codex-canonical-events'
import { checkTurnStall, createTurnStallState, noteTurnActivity, type TurnStallReport } from '../../src/main/lib/observability/agent-turn-stall-monitor'
import { buildTurnStallEvent } from '../../src/main/lib/observability/agent-turn-stall-event'

function monitor() {
  const state = createTurnStallState(0)
  const reports: TurnStallReport[] = []
  const context = { requestId: 'req', turnId: 'turn', runId: 'run', conversationId: 'chat', provider: 'codex-bridge', model: 'test' }
  const report = (entry: TurnStallReport) => { reports.push(entry) }
  return { state, reports,
    feed: (events: RuntimeAgentCanonicalEventInput[], now: number) => {
      for (const event of events) noteTurnActivity(state, event, context, report, now)
    },
    check: (now: number) => checkTurnStall(state, context, report, now),
  }
}

const command = { id: 'PRIVATE_COMMAND_ID', type: 'commandExecution', command: 'cat private.txt && rg needle private.txt',
  commandActions: [{ type: 'read', command: 'cat private.txt', path: 'private.txt' },
    { type: 'search', command: 'rg needle private.txt', query: 'needle', path: 'private.txt' }] }

test('one command output stream refreshes all semantic action rows and recovers their stall', () => {
  const f = monitor()
  const normalizer = new CodexCanonicalEventNormalizer('run')
  f.feed(normalizer.normalize({ method: 'item/started', params: { item: command } }), 0)
  const output = normalizer.normalize({ method: 'item/commandExecution/outputDelta', params: { itemId: command.id, delta: 'PRIVATE_OUTPUT' } })
  assert.equal(output.length, 1, 'command output remains stored on one row')
  f.feed(output, 80_000)
  assert.equal(f.check(100_000), false)
  assert.equal(f.state.tools.size, 2)
  assert.equal(f.check(180_000), true)
  f.feed(output, 190_000)
  assert.deepEqual(f.reports.map(report => report.kind), ['stalled', 'recovered'])
  assert.equal(f.check(200_000), false)
  assert.doesNotMatch(JSON.stringify(f.reports.map(buildTurnStallEvent)), /PRIVATE_COMMAND_ID|PRIVATE_OUTPUT|private\.txt/)
})

test('command-group progress cannot conceal an independent stalled command', () => {
  const f = monitor()
  const normalizer = new CodexCanonicalEventNormalizer('run')
  f.feed(normalizer.normalize({ method: 'item/started', params: { item: command } }), 0)
  f.feed(normalizer.normalize({ method: 'item/started', params: { item: { id: 'separate', type: 'commandExecution', command: 'sleep 200' } } }), 10_000)
  const output = normalizer.normalize({ method: 'item/commandExecution/outputDelta', params: { itemId: command.id, delta: 'progress' } })
  f.feed(output, 80_000)
  assert.equal(f.check(100_000), true)
  assert.equal(f.reports[0].state.episode?.toolId, 'separate')
  f.feed(output, 110_000)
  assert.equal(f.reports.length, 1)
})

test('Claude child lifecycle receipts recover model stalls without pending tool starts', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'stall-child-progress-'))
  const tracker = new ClaudeSubagentTracker('chat', root, new SubagentStore(root))
  t.after(() => { tracker.close(); rmSync(root, { recursive: true, force: true }) })
  const f = monitor()
  const send = (value: Record<string, unknown>) => tracker.observe({ session_id: 'native', ...value } as SDKMessage, [], 'req')
  assert.equal(f.check(90_000), true)
  const started = send({ type: 'system', subtype: 'task_started', uuid: 'start', task_id: 'child', run_id: 'child-run',
    tool_use_id: 'launch', task_type: 'local_agent', subagent_type: 'general-purpose', description: 'Child' })
  assert.equal(started[0]?.payload.toolName, 'ClaudeSubagentActivity')
  f.feed(started, 95_000)
  assert.equal(f.state.lastActivityAt, 95_000)
  assert.equal(f.check(185_000), true)
  const finished = send({ type: 'system', subtype: 'task_notification', uuid: 'end', task_id: 'child', run_id: 'child-run', status: 'completed', summary: 'Done' })
  f.feed(finished, 190_000)
  assert.deepEqual(f.reports.map(report => report.kind), ['stalled', 'recovered', 'stalled', 'recovered'])
  f.feed(finished, 210_000)
  assert.equal(f.state.lastActivityAt, 190_000, 'replayed receipts are not new progress')
  assert.equal(f.state.tools.size, 0)
})

test('Codex native child activity counts as progress without clearing an unrelated tool stall', () => {
  const f = monitor()
  const normalizer = new CodexCanonicalEventNormalizer('run')
  const receipt = (id: string) => normalizer.normalize({ method: 'item/completed', params: { item: {
    id, type: 'subAgentActivity', kind: 'completed', agentThreadId: 'child', agentPath: 'child', status: 'completed',
  } } })
  f.check(90_000)
  f.feed(receipt('child-complete'), 95_000)
  assert.equal(f.reports[1]?.kind, 'recovered')
  f.feed(normalizer.normalize({ method: 'item/started', params: { item: command } }), 100_000)
  f.check(190_000)
  f.feed(receipt('other-child-complete'), 195_000)
  assert.equal(f.reports.length, 3, 'child completion cannot settle a stalled command')
})
