import assert from 'node:assert/strict'
import test from 'node:test'
import { forgetWindowUnloadPrompts, noteWindowUnloadPrompt, trackWindowCloseTransaction, windowHasCloseTransaction, windowUnloadPrompts, WINDOW_CLOSE_STALL_MS } from '../../src/main/windows/window-close-stall'

const counts = (windowId: number) => { const { window, tab } = windowUnloadPrompts(windowId); return { window, tab } }

test('retiring an old transaction does not clear a newer participant deadline owner', () => {
  const retireOld = trackWindowCloseTransaction([91, 92])
  const retireNew = trackWindowCloseTransaction([92, 93])
  retireOld()
  assert.equal(windowHasCloseTransaction(91), false)
  assert.equal(windowHasCloseTransaction(92), true)
  assert.equal(windowHasCloseTransaction(93), true)
  retireNew()
  assert.equal(windowHasCloseTransaction(92), false)
  assert.equal(windowHasCloseTransaction(93), false)
})

test('open unload questions are counted per window and by where they were put', () => {
  assert.deepEqual(windowUnloadPrompts(1), { window: 0, tab: 0, answeredAt: null })
  const overWindow = noteWindowUnloadPrompt(1, 'window')
  const onTab = noteWindowUnloadPrompt(1, 'tab'), onOtherTab = noteWindowUnloadPrompt(1, 'tab')
  const elsewhere = noteWindowUnloadPrompt(2, 'tab')
  assert.deepEqual(counts(1), { window: 1, tab: 2 })
  assert.deepEqual(counts(2), { window: 0, tab: 1 })
  overWindow()
  onTab()
  assert.deepEqual(counts(1), { window: 0, tab: 1 })
  onOtherTab()
  elsewhere()
  assert.deepEqual(counts(1), { window: 0, tab: 0 })
  assert.deepEqual(counts(2), { window: 0, tab: 0 })
})

test('settling a question twice counts once', () => {
  const first = noteWindowUnloadPrompt(3, 'window'), second = noteWindowUnloadPrompt(3, 'window')
  first()
  first()
  assert.deepEqual(counts(3), { window: 1, tab: 0 })
  second()
  assert.deepEqual(counts(3), { window: 0, tab: 0 })
})

test('only an answer to a question over the window is timed, and a closed window forgets it', () => {
  noteWindowUnloadPrompt(4, 'tab')()
  assert.equal(windowUnloadPrompts(4).answeredAt, null, 'a tab question is not one the close waited on')
  const before = Date.now()
  noteWindowUnloadPrompt(4, 'window')()
  const answeredAt = windowUnloadPrompts(4).answeredAt
  assert.ok(answeredAt !== null && answeredAt >= before && answeredAt <= Date.now())
  forgetWindowUnloadPrompts(4)
  assert.deepEqual(windowUnloadPrompts(4), { window: 0, tab: 0, answeredAt: null })
})

test('a window only ever asked on a tab leaves no record once its questions settle', () => {
  const first = noteWindowUnloadPrompt(5, 'tab'), second = noteWindowUnloadPrompt(5, 'tab')
  first()
  second()
  // A fresh record, not the settled one: a later question starts from nothing.
  const later = noteWindowUnloadPrompt(5, 'tab')
  assert.deepEqual(counts(5), { window: 0, tab: 1 })
  later()
  assert.deepEqual(windowUnloadPrompts(5), { window: 0, tab: 0, answeredAt: null })
})

test('the stall limit is a failure bound, far above an ordinary close', () => {
  assert.ok(WINDOW_CLOSE_STALL_MS >= 5_000)
})
