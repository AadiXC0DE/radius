import assert from 'node:assert/strict'
import test from 'node:test'

import { createPendingTabTearOutCache } from '../../src/preload/lib/pending-tab-tearout-cache'

test('pending tear-out availability reads main once and follows event edges locally', () => {
  let initialReadCount = 0
  const cache = createPendingTabTearOutCache(() => {
    initialReadCount += 1
    return false
  })

  assert.equal(cache.hasPending(), false)
  assert.equal(cache.hasPending(), false)
  assert.equal(initialReadCount, 1)

  cache.markAvailable()
  assert.equal(cache.hasPending(), true)
  assert.equal(initialReadCount, 1)

  cache.markConsumed()
  assert.equal(cache.hasPending(), false)
  assert.equal(initialReadCount, 1)
})
