import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { beginWindowCloseTransaction } from '../../src/main/windows/window-close-transaction'

test('captures the complete live quorum and cancels once using its native generation', () => {
  const calls: unknown[] = []
  const window = (id: number, destroyed = false) => ({
    id, isDestroyed: () => destroyed,
    beginWindowCloseTransaction: (ids: number[]) => { calls.push(ids); return 17 },
    cancelWindowCloseTransaction: (generation: number) => { calls.push({ id, generation }) },
  })
  const first = window(1), second = window(2)
  const cancel = beginWindowCloseTransaction([first, window(3, true), second])
  assert.deepEqual(calls, [[1, 2]])
  first.isDestroyed = () => true
  cancel(); cancel()
  assert.deepEqual(calls, [[1, 2], { id: 2, generation: 17 }])
})

test('missing engine support or an undrained old decision fails closed', () => {
  const first = { id: 1, isDestroyed: () => false }
  assert.throws(() => beginWindowCloseTransaction([first]), /requires Electron/)
  assert.throws(() => beginWindowCloseTransaction([{
    ...first, beginWindowCloseTransaction: () => 0, cancelWindowCloseTransaction: () => {},
  }]), /still pending/)
  assert.doesNotThrow(() => beginWindowCloseTransaction([])())
})

test('a permanently missing vote cancels the native generation, never destroys or retries windows', async () => {
  const calls: number[] = []
  const cancel = beginWindowCloseTransaction([{
    id: 1, isDestroyed: () => false, beginWindowCloseTransaction: () => 23,
    cancelWindowCloseTransaction: id => { calls.push(id) },
  }], 10)
  assert.deepEqual(calls, [])
  await delay(30)
  assert.deepEqual(calls, [23])
  cancel()
  await delay(30)
  assert.deepEqual(calls, [23])
})

test('explicit cancellation removes the deadline', async () => {
  const calls: number[] = []
  const cancel = beginWindowCloseTransaction([{
    id: 1, isDestroyed: () => false, beginWindowCloseTransaction: () => 24,
    cancelWindowCloseTransaction: id => { calls.push(id) },
  }], 10)
  cancel()
  await delay(30)
  assert.deepEqual(calls, [24])
})
