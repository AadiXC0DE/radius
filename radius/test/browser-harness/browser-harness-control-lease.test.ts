import test from 'node:test'
import assert from 'node:assert/strict'

import {
  assertBrowserHarnessControlLeaseActive,
  createBrowserHarnessControlLease,
  forgetBrowserHarnessControlLeaseForTest,
  isBrowserHarnessControlLeaseActive,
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
