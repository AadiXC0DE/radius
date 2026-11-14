import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import test from 'node:test'
import ts from 'typescript'
import { validTraceCarrier } from '../../../packages/observability/src/index.ts'

test('canonical turns emit connected spans and token/tool metrics without recording content', async () => {
  const require = createRequire(import.meta.url)
  const sdkRequire = createRequire(require.resolve('@sentry/electron/main'))
  const Sentry = sdkRequire('@sentry/node')
  const envelopes: any[] = []
  Sentry.init({ dsn: 'https://public@sentry.invalid/1', defaultIntegrations: false, tracesSampleRate: 1, enableLogs: true,
    transport: () => ({ send: async (envelope: unknown) => { envelopes.push(envelope); return { statusCode: 200 } }, flush: async () => true }),
  })
  const source = readFileSync(new URL('../../src/main/lib/observability/chat-turn-sentry.ts', import.meta.url), 'utf8')
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const exports: any = {}
  runInNewContext(code, { exports, require: (name: string) => name === '@inspector/observability' ? { validTraceCarrier } : { withSentryMain: (callback: any) => callback(Sentry) }, Date, Map })
  const recorder = new exports.ChatTurnSentryRecorder((callback: any) => callback(Sentry))
  const startedAt = Date.now() - 2000
  recorder.start({ turnId: 'a', conversationId: 'conversation-a', requestId: 'request-a', provider: 'codex', model: 'model-a', startedAt, trace: { sentryTrace: `${'a'.repeat(32)}-${'b'.repeat(16)}-1` } })
  recorder.start({ turnId: 'b', conversationId: 'conversation-b', requestId: 'request-b', provider: 'claude-code', model: 'model-b', startedAt })
  const event = (seq: number, kind: string, payload: Record<string, unknown>, status?: string) => ({ seq, kind, payload, status, eventId: `a:${seq}`, createdAt: startedAt + seq * 100 })
  const events = [
    event(1, 'tool.started', { toolId: 'one', toolName: 'browser_run', args: { prompt: 'PRIVATE' } }),
    event(2, 'tool.started', { toolId: 'two', toolName: 'exec' }),
    event(3, 'context.updated', { inputTokens: 11, outputTokens: 7, cachedTokens: 3 }),
    event(4, 'message.delta', { text: 'PRIVATE' }),
    event(5, 'tool.completed', { toolId: 'one', toolName: 'browser_run', result: { isError: true, content: 'PRIVATE' } }, 'completed'),
  ]
  recorder.record('a', events)
  recorder.record('a', events) // Journal delivery replay must not duplicate metrics/spans.
  recorder.finish('a', 'failed')
  recorder.finish('a', 'completed')
  recorder.finish('b', 'cancelled')
  await Sentry.flush(5000)
  await Sentry.close(5000)
  const items = envelopes.flatMap(envelope => envelope[1])
  const transactions = items.filter(item => item[0].type === 'transaction').map(item => item[1])
  assert.equal(transactions.length, 2)
  const a = transactions.find(tx => tx.transaction === 'chat codex')
  assert.equal(a.contexts.trace.trace_id, 'a'.repeat(32))
  assert.equal(a.contexts.trace.parent_span_id, 'b'.repeat(16))
  assert.equal(a.spans.length, 2)
  assert.ok(a.spans.every((span: any) => span.parent_span_id === a.contexts.trace.span_id))
  assert.equal(a.spans.find((span: any) => span.description === 'browser_run').status, 'internal_error')
  assert.equal(a.spans.find((span: any) => span.description === 'exec').status, 'cancelled')
  const serialized = JSON.stringify(envelopes)
  assert.doesNotMatch(serialized, /PRIVATE/)
  assert.match(serialized, /chat.usage_snapshot.input_tokens/)
  assert.match(serialized, /chat.tool_call_completed/)
  assert.match(serialized, /chat.turn.first_output/)
})
