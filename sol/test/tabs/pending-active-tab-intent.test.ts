import assert from 'node:assert/strict'
import test from 'node:test'

import {
  targetActiveTabIdForPendingIntent,
} from '../../src/renderer/features/tabs/lib/pending-active-tab-intent.ts'

test('pending active intent returns the intended target while it is live and fresh', () => {
  const pending = {
    targetTabId: 3,
    expiresAtMs: 1500,
  }

  assert.equal(targetActiveTabIdForPendingIntent(pending, [1, 2, 3], 1000), 3)
  assert.equal(targetActiveTabIdForPendingIntent(pending, [1, 2, 3], 1500), 3)
  assert.equal(targetActiveTabIdForPendingIntent(pending, [1, 2], 1000), null)
  assert.equal(targetActiveTabIdForPendingIntent(pending, [1, 2, 3], 1501), null)
  assert.equal(targetActiveTabIdForPendingIntent(null, [1, 2, 3], 1000), null)
})
