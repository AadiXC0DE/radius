import assert from 'node:assert/strict'
import test from 'node:test'

import { RendererContentFullscreenStore } from '../../src/renderer/features/native-shell/renderer-content-fullscreen-store.ts'

test('content fullscreen store combines owner-scoped semantic state', () => {
  const store = new RendererContentFullscreenStore()
  const firstOwner = {}
  const secondOwner = {}
  let notifications = 0
  const unsubscribe = store.subscribe(() => { notifications += 1 })

  assert.equal(store.getSnapshot(), false)
  assert.equal(store.update(firstOwner, false), false)
  assert.equal(store.update(firstOwner, true), true)
  assert.equal(store.getSnapshot(), true)
  assert.equal(notifications, 1)

  assert.equal(store.update(secondOwner, true), false)
  assert.equal(store.release(firstOwner), false)
  assert.equal(store.getSnapshot(), true)
  assert.equal(store.release(secondOwner), true)
  assert.equal(store.getSnapshot(), false)
  assert.equal(notifications, 2)

  unsubscribe()
})

test('a stale fullscreen owner cannot clear a replacement owner', () => {
  const store = new RendererContentFullscreenStore()
  const oldOwner = {}
  const replacementOwner = {}

  store.update(oldOwner, true)
  store.update(replacementOwner, true)
  store.release(oldOwner)

  assert.equal(store.getSnapshot(), true)
})
