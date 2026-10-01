import test from 'node:test'
import assert from 'node:assert/strict'

import { withLocatorVerbs, withLocatorVerbsLazy } from '../../src/main/features/browser-harness/user-runtime/facades/radiuswright.ts'

test('findLinks-style results answer locator verbs before and after awaiting', async () => {
  const pending = withLocatorVerbsLazy(Promise.resolve([{ text: 'a' }, { text: 'b' }]))
  // Production shape: `await findLinks(...).all()` without awaiting the call first.
  assert.deepEqual(await pending.all(), [{ text: 'a' }, { text: 'b' }])
  assert.equal(await pending.count(), 2)
  assert.deepEqual(await pending.first(), { text: 'a' })
  assert.deepEqual(await pending.last(), { text: 'b' })
  assert.deepEqual(await pending.nth(1), { text: 'b' })

  const items = await pending
  assert.equal(items.length, 2)
  assert.equal(await items.count(), 2)
  assert.deepEqual(items.first(), { text: 'a' })
  assert.deepEqual([...items], [{ text: 'a' }, { text: 'b' }])
  assert.deepEqual(withLocatorVerbs([1, 2, 3]).nth(2), 3)
})
