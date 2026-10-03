import assert from 'node:assert/strict'
import test from 'node:test'

import {
  NativeBrowserShellTabsBridgeStore,
  type NativeBrowserShellTabsBridge,
} from '../../src/renderer/features/native-shell/native-browser-shell-tabs-bridge.ts'

function bridge(sourceIdentity: object): NativeBrowserShellTabsBridge {
  return {
    source: sourceIdentity as NativeBrowserShellTabsBridge['source'],
  }
}

test('native tabs bridge publishes service identity without owning tab state', () => {
  const store = new NativeBrowserShellTabsBridgeStore()
  const source = {}
  const first = bridge(source)
  let notifications = 0
  const unsubscribe = store.subscribe(() => { notifications += 1 })

  assert.equal(store.publish(first), true)
  assert.equal(store.getSnapshot(), first)
  assert.equal(notifications, 1)
  assert.equal(store.publish(first), false)
  assert.equal(notifications, 1)

  const sameSource = bridge(source)
  assert.equal(store.publish(sameSource), false)
  assert.equal(store.getSnapshot(), first)
  assert.equal(notifications, 1)

  const replacement = bridge({})
  assert.equal(store.publish(replacement), true)
  assert.equal(store.getSnapshot(), replacement)
  assert.equal(notifications, 2)

  assert.equal(store.clear({} as NativeBrowserShellTabsBridge['source']), false)
  assert.equal(store.getSnapshot(), replacement)
  assert.equal(store.clear(replacement.source), true)
  assert.equal(store.getSnapshot(), null)
  assert.equal(notifications, 3)

  unsubscribe()
})
