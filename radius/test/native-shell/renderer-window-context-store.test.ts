import assert from 'node:assert/strict'
import test from 'node:test'

import {
  RendererWindowContextStore,
} from '../../src/renderer/features/native-shell/renderer-window-context-store.ts'

test('renderer window context store publishes the resolved native window kind', () => {
  const store = new RendererWindowContextStore()
  let notifications = 0
  const unsubscribe = store.subscribe(() => { notifications += 1 })

  assert.deepEqual(store.getSnapshot(), {
    context: { mode: 'browser' },
    ready: false,
    revision: 0,
  })

  const context = {
    completionTarget: 'https://example.com/callback',
    mode: 'page-popup' as const,
    title: 'Sign in',
    url: 'https://example.com/login',
  }
  assert.equal(store.resolve(context), true)
  assert.deepEqual(store.getSnapshot(), {
    context,
    ready: true,
    revision: 1,
  })
  assert.equal(notifications, 1)

  assert.equal(store.resolve(context), false)
  assert.equal(notifications, 1)
  unsubscribe()
})
