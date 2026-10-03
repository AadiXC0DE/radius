import assert from 'node:assert/strict'
import test from 'node:test'

import {
  RendererWindowFullscreenStore,
} from '../../src/renderer/features/native-shell/renderer-window-fullscreen-store.ts'

test('renderer window fullscreen store publishes only native state changes', () => {
  const store = new RendererWindowFullscreenStore()
  let notifications = 0
  const unsubscribe = store.subscribe(() => { notifications += 1 })

  assert.deepEqual(store.getSnapshot(), { fullscreen: false, revision: 0 })
  assert.equal(store.setFullscreen(false), false)
  assert.equal(store.setFullscreen(true), true)
  assert.deepEqual(store.getSnapshot(), { fullscreen: true, revision: 1 })
  assert.equal(notifications, 1)

  unsubscribe()
})
