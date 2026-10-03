import assert from 'node:assert/strict'
import test from 'node:test'

import {
  RendererSidebarPresentationStore,
} from '../../src/renderer/features/native-shell/renderer-sidebar-presentation-store.ts'

test('sidebar presentation store is the non-React owner of collapse state', () => {
  const store = new RendererSidebarPresentationStore()
  const snapshots: Array<{ collapsed: boolean; revision: number }> = []
  const unsubscribe = store.subscribe(() => snapshots.push(store.getSnapshot()))

  assert.deepEqual(store.getSnapshot(), { collapsed: false, revision: 0 })
  assert.equal(store.setCollapsed(false), false)
  assert.deepEqual(snapshots, [])

  assert.equal(store.toggle(), true)
  assert.deepEqual(store.getSnapshot(), { collapsed: true, revision: 1 })
  assert.deepEqual(snapshots, [{ collapsed: true, revision: 1 }])

  assert.equal(store.setCollapsed(false), true)
  assert.deepEqual(store.getSnapshot(), { collapsed: false, revision: 2 })
  assert.deepEqual(snapshots.at(-1), { collapsed: false, revision: 2 })

  unsubscribe()
  store.toggle()
  assert.equal(snapshots.length, 2)
})
