import assert from 'node:assert/strict'
import test from 'node:test'

import { CodexCanonicalEventNormalizer } from '../../src/main/lib/codex/codex-canonical-events.ts'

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
