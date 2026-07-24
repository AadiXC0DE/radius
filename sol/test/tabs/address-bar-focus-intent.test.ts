import assert from 'node:assert/strict'
import test from 'node:test'

import {
  consumeAddressBarFocusIntent,
  peekAddressBarFocusIntent,
  requestAddressBarFocus,
  resetAddressBarFocusIntentForTests,
  subscribeAddressBarFocusIntent,
} from '../../src/renderer/features/navigation/lib/address-bar-focus-intent.ts'

test.beforeEach(() => resetAddressBarFocusIntentForTests())

test('a focus intent survives the old AddressBar and is consumed exactly once by its target', () => {
  let notifications = 0
  const unsubscribe = subscribeAddressBarFocusIntent(() => {
    notifications += 1
  })
  const intent = requestAddressBarFocus(42)

  assert.equal(notifications, 1)
  assert.equal(consumeAddressBarFocusIntent(41), null)
  assert.deepEqual(peekAddressBarFocusIntent(), intent)
  assert.deepEqual(consumeAddressBarFocusIntent(42), intent)
  assert.equal(consumeAddressBarFocusIntent(42), null)
  unsubscribe()
})

test('a newer focus request supersedes the stale intent', () => {
  const stale = requestAddressBarFocus(1)
  const latest = requestAddressBarFocus(2)
  assert.equal(consumeAddressBarFocusIntent(2, stale.requestId), null)
  assert.equal(consumeAddressBarFocusIntent(1), null)
  assert.deepEqual(consumeAddressBarFocusIntent(2), latest)
})
