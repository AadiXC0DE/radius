import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import { buildTurnStallEvent } from '../../src/main/lib/observability/agent-turn-stall-event'
import { createTurnStallState, checkTurnStall, noteTurnActivity } from '../../src/main/lib/observability/agent-turn-stall-monitor'

test('Sentry SDK normalization preserves nested tool/timeline fields without including arbitrary inputs', async () => {
  const require = createRequire(import.meta.url)
  const sentryRequire = createRequire(require.resolve('@sentry/electron/main'))
  const Sentry = sentryRequire('@sentry/node') as typeof import('@sentry/electron/main')
  const envelopes: unknown[] = []
  Sentry.init({ dsn: 'https://public@example.com/1', defaultIntegrations: false, transport: () => ({ send: async (envelope) => { envelopes.push(envelope); return { statusCode: 200 } }, flush: async () => true }) })
  try {
    const state = createTurnStallState(0)
    const context = { requestId: 'req', turnId: 'turn', runId: 'run', conversationId: 'chat', provider: 'claude-code', model: 'opus' }
    noteTurnActivity(state, { kind: 'tool.started', payload: { toolId: '/Users/private/tool', toolName: 'Bash', args: { command: 'curl secret-url password=secret', timeout: 200000 } } }, context, () => {}, 0)
    checkTurnStall(state, context, (report) => Sentry.captureEvent(buildTurnStallEvent(report)), 100_000)
    await Sentry.flush(2000)
    const serialized = JSON.stringify(envelopes)
    assert.match(serialized, /curl \[arguments omitted\]/)
    assert.match(serialized, /"timeoutMs":200000/)
    assert.match(serialized, /"offsetMs":0/)
    assert.doesNotMatch(serialized, /private|secret-url|password=secret|\[Object\]/)
  } finally { await Sentry.close(2000) }
})
