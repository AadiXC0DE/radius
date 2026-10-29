import assert from 'node:assert/strict'
import test from 'node:test'

import { CodexCanonicalEventNormalizer } from '../../src/main/lib/codex/codex-canonical-events.ts'

test('retry metadata keeps arbitrary provider errors nonterminal through replay', async () => {
  const { RadiusAgentEventReducer } = await import('@inspector/chat-core')
  const { createCanonicalRadiusAgentEvent } = await import('@inspector/chat-core/agent/canonical-radius-events')
  const normalizer = new CodexCanonicalEventNormalizer('retry-metadata')
  const retry = normalizer.normalize({ method: 'error', params: {
    threadId: 'thread', turnId: 'turn', willRetry: true,
    error: { message: 'Provider is busy; retrying after the requested delay.', codexErrorInfo: { httpConnectionFailed: { httpStatusCode: 429 } } },
  } })
  assert.equal(retry[0]?.kind, 'system.notice')
  const events = retry.map((event, index) => createCanonicalRadiusAgentEvent({ ...event,
    conversationId: 'thread', turnId: 'turn', runId: 'retry-metadata', seq: index + 1 }))
  const live = new RadiusAgentEventReducer()
  live.apply(events)
  assert.equal(live.getState().terminalStatus, 'running')
  assert.equal(live.getState().agentItems.some((item) => item.kind === 'error'), false)
  const replay = new RadiusAgentEventReducer()
  replay.apply(events)
  assert.equal(replay.getState().terminalStatus, 'running')
})

test('explicit terminal error metadata overrides legacy reconnect wording', () => {
  const normalizer = new CodexCanonicalEventNormalizer('retry-terminal')
  const events = normalizer.normalize({ method: 'error', params: {
    threadId: 'thread', turnId: 'turn', willRetry: false,
    error: { message: 'Reconnecting... 5/5', codexErrorInfo: 'other' },
  } })
  assert.equal(events[0]?.kind, 'turn.error')
  assert.equal(events[0]?.status, 'failed')
})

test('Codex reconnect progress is a non-terminal transcript status', () => {
  const normalizer = new CodexCanonicalEventNormalizer('codex-run-test')
  const reconnectEvents = normalizer.normalize({
    method: 'error',
    params: { message: 'Reconnecting... 1/5' },
  })

  assert.deepEqual(reconnectEvents, [{
    kind: 'system.notice',
    status: 'running',
    source: 'codex-bridge',
    payload: {
      level: 'info',
      message: 'Reconnecting... 1/5',
      display: 'status',
      presentation: 'reconnecting',
      details: { attempt: 1, maxAttempts: 5 },
    },
    raw: {
      method: 'error',
      params: { message: 'Reconnecting... 1/5' },
      __adapter: 'codex-bridge',
      inspector_run_id: 'codex-run-test',
    },
  }])

  const itemReconnectEvents = normalizer.normalize({
    method: 'item/completed',
    params: {
      item: {
        id: 'reconnect-item-2',
        type: 'error',
        status: 'error',
        text: 'Reconnecting... 2/5',
      },
    },
  })
  assert.equal(itemReconnectEvents[0]?.kind, 'system.notice')
  assert.deepEqual(itemReconnectEvents[0]?.payload, {
    level: 'info',
    message: 'Reconnecting... 2/5',
    display: 'status',
    presentation: 'reconnecting',
    details: { attempt: 2, maxAttempts: 5 },
  })
})

test('Codex terminal errors remain turn errors', () => {
  const normalizer = new CodexCanonicalEventNormalizer('codex-run-test')
  const terminalErrorEvents = normalizer.normalize({
    method: 'error',
    params: { message: 'Connection failed permanently.' },
  })

  assert.equal(terminalErrorEvents[0]?.kind, 'turn.error')
  assert.equal(
    (terminalErrorEvents[0]?.payload as { message?: string } | undefined)?.message,
    'Connection failed permanently.',
  )
})
