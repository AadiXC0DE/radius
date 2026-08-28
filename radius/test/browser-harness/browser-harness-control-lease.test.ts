import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

import {
  assertBrowserHarnessControlLeaseActive,
  createBrowserHarnessControlLease,
  forgetBrowserHarnessControlLeaseForTest,
  isBrowserHarnessControlLeaseActive,
  reactivateBrowserHarnessControlLease,
  refreshBrowserHarnessControlLease,
  releaseBrowserHarnessControlLease,
} from '../../src/main/features/browser-harness/rpc/browser-harness-control-lease.ts'

test('browser harness control leases expire unless the renderer keeps resuming the turn', () => {
  const lease = createBrowserHarnessControlLease({
    requestId: 'request-1',
    turnId: 'turn-1',
    now: 1_000,
  })

  try {
    assert.equal(isBrowserHarnessControlLeaseActive(lease, 5_000), true)

    assert.equal(refreshBrowserHarnessControlLease(lease, 21_000), true)
    assert.equal(isBrowserHarnessControlLeaseActive(lease, 40_000), true)
    assert.equal(isBrowserHarnessControlLeaseActive(lease, 41_001), false)
    assert.equal(refreshBrowserHarnessControlLease(lease, 41_001), false)
  } finally {
    forgetBrowserHarnessControlLeaseForTest(lease)
  }
})

test('an expired lease can be reactivated only by a trusted chat reconnection', () => {
  const lease = createBrowserHarnessControlLease({
    requestId: 'request-reconnect',
    turnId: 'turn-reconnect',
    now: 1_000,
  })

  try {
    assert.doesNotThrow(() => assertBrowserHarnessControlLeaseActive(lease, 'browser_run', 1_000))
    assert.equal(isBrowserHarnessControlLeaseActive(lease, 21_001), false)
    assert.throws(
      () => assertBrowserHarnessControlLeaseActive(lease, 'browser_run', 21_001),
      /requires an active visible chat connection/,
    )
    assert.equal(refreshBrowserHarnessControlLease(lease, 21_001), false)
    assert.equal(reactivateBrowserHarnessControlLease({ ...lease, token: 'wrong' }, 21_001), false)

    assert.equal(reactivateBrowserHarnessControlLease(lease, 21_001), true)
    assert.doesNotThrow(() => assertBrowserHarnessControlLeaseActive(lease, 'browser_run', 21_001))

    releaseBrowserHarnessControlLease(lease, 22_000)
    assert.equal(reactivateBrowserHarnessControlLease(lease, 22_000), false)
    assert.throws(
      () => assertBrowserHarnessControlLeaseActive(lease, 'browser_run', 22_000),
      /requires an active visible chat connection/,
    )
  } finally {
    forgetBrowserHarnessControlLeaseForTest(lease)
  }
})

test('browser harness side-effect guards fail closed after release or token mismatch', () => {
  const lease = createBrowserHarnessControlLease({
    requestId: 'request-2',
    turnId: 'turn-2',
  })

  try {
    assert.doesNotThrow(() => assertBrowserHarnessControlLeaseActive(lease, 'browser_click'))
    releaseBrowserHarnessControlLease(lease, 2_000)
    assert.throws(
      () => assertBrowserHarnessControlLeaseActive(lease, 'browser_click'),
      /requires an active visible chat connection/,
    )
    assert.throws(
      () => assertBrowserHarnessControlLeaseActive({ ...lease, token: 'wrong' }, 'browser_click'),
      /requires an active visible chat connection/,
    )
  } finally {
    forgetBrowserHarnessControlLeaseForTest(lease)
  }
})

test('chat subscription reactivates a lease only for the owning conversation', async () => {
  const source = await readFile(
    new URL('../../src/main/lib/chat/chat-turn-service.ts', import.meta.url),
    'utf8',
  )

  assert.match(
    source,
    /if \(request\.conversationId && !this\.turnBelongsToConversation\(request\.turnId, request\.conversationId\)\)/,
  )
  assert.match(
    source,
    /if \(request\.conversationId === active\.conversationId\) \{\s*reactivateBrowserHarnessControlLease\(active\.controlLease\)\s*\}/,
  )
})
