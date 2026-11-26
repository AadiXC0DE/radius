import { setCloseDiagnosticSink } from '../../src/main/windows/close-diagnostic-events'
import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { beginWindowCloseTransaction } from '../../src/main/windows/window-close-transaction'
import { forgetWindowUnloadPrompts, noteWindowUnloadPrompt, windowHasCloseTransaction } from '../../src/main/windows/window-close-stall'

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

test('a visible prompt on any participant pauses the whole quorum deadline and its answer resets it', async () => {
  const calls: number[] = []
  const windows = [101, 102].map(id => ({ id, isDestroyed: () => false,
    beginWindowCloseTransaction: () => 25, cancelWindowCloseTransaction: (generation: number) => calls.push(generation) }))
  const answer = noteWindowUnloadPrompt(102, 'window')
  const cancel = beginWindowCloseTransaction(windows, 40)
  try {
    await delay(100)
    assert.deepEqual(calls, [], 'waiting for the user is not a missing reply')
    assert.equal(windowHasCloseTransaction(101), true, 'earlier yes voter remains in the quorum')
    answer()
    await delay(10)
    assert.deepEqual(calls, [], 'answer receives a fresh quiet interval')
    await delay(90)
    assert.deepEqual(calls, [25], 'a subsequently missing reply still cancels safely')
    assert.equal(windowHasCloseTransaction(101), false)
  } finally { answer(); cancel(); forgetWindowUnloadPrompts(102) }
})


test('the real deadline logs an explicit reason before native cancellation', async t => {
  const rows: { event: string; detail: Record<string, string | number | boolean> }[] = []
  setCloseDiagnosticSink((event, detail) => rows.push({ event, detail }))
  t.after(() => setCloseDiagnosticSink(undefined))
  const cancel = beginWindowCloseTransaction([{ id: 501, isDestroyed: () => false,
    beginWindowCloseTransaction: () => 81, cancelWindowCloseTransaction: () => {
      assert.equal(rows.at(-1)?.detail.reason, 'missing-vote-timeout')
      assert.equal(rows.at(-1)?.detail.transactionId, 81)
    } }], 10)
  await delay(30)
  cancel()
  assert.equal(rows.filter(row => row.detail.reason === 'missing-vote-timeout').length, 1)
})
