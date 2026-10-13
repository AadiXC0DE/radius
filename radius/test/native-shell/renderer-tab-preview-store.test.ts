import assert from 'node:assert/strict'
import test from 'node:test'

import { RendererTabPreviewStore } from '../../src/renderer/features/native-shell/renderer-tab-preview-store.ts'

test('tab preview store normalizes values and publishes only changes', () => {
  const store = new RendererTabPreviewStore()
  const snapshots: Array<number | null> = []
  const unsubscribe = store.subscribe(() => snapshots.push(store.getSnapshot()))

  assert.equal(store.set(7), true)
  assert.equal(store.set(7), false)
  assert.equal(store.set(-1), true)
  assert.equal(store.set(Number.NaN), false)
  assert.equal(store.set(9.5), false)
  assert.equal(store.set(8), true)
  unsubscribe()
  assert.equal(store.set(null), true)

  assert.deepEqual(snapshots, [7, null, 8])
})
