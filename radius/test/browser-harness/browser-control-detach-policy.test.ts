import assert from 'node:assert/strict'
import test from 'node:test'

import { resolveBrowserControlDetachOutcome } from '../../src/main/lib/chat/browser-control-detach-policy.ts'

test('another live surface keeps control', () => {
  assert.equal(
    resolveBrowserControlDetachOutcome({
      staleReason: 'last-control-surface-detached',
      hasRemainingActiveAttachment: true,
      hostAlive: true,
    }),
    'reactivate-remaining',
  )
})

test('closing the last visible surface holds the lease while the host window is alive', () => {
  for (const staleReason of ['last-control-surface-detached', 'renderer-destroyed']) {
    assert.equal(
      resolveBrowserControlDetachOutcome({ staleReason, hasRemainingActiveAttachment: false, hostAlive: true }),
      'hold-detached',
      staleReason,
    )
  }
})

test('a dead host window or an agent-initiated turn goes stale as before', () => {
  assert.equal(
    resolveBrowserControlDetachOutcome({
      staleReason: 'last-control-surface-detached',
      hasRemainingActiveAttachment: false,
      hostAlive: false,
    }),
    'stale',
  )
})

test('heartbeat timeouts are never converted into a hold', () => {
  assert.equal(
    resolveBrowserControlDetachOutcome({
      staleReason: 'heartbeat-timeout',
      hasRemainingActiveAttachment: false,
      hostAlive: true,
    }),
    'stale',
  )
})
