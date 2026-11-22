import assert from 'node:assert/strict'
import test from 'node:test'
import { noteWindowUnloadPrompt, windowUnloadPrompts, WINDOW_CLOSE_STALL_MS } from '../../src/main/windows/window-close-stall'

test('open unload questions are counted per window and by where they were put', () => {
  assert.deepEqual(windowUnloadPrompts(1), { window: 0, tab: 0 })
  const overWindow = noteWindowUnloadPrompt(1, 'window')
  const onTab = noteWindowUnloadPrompt(1, 'tab'), onOtherTab = noteWindowUnloadPrompt(1, 'tab')
  const elsewhere = noteWindowUnloadPrompt(2, 'tab')
  assert.deepEqual(windowUnloadPrompts(1), { window: 1, tab: 2 })
  assert.deepEqual(windowUnloadPrompts(2), { window: 0, tab: 1 })
  overWindow()
  onTab()
  assert.deepEqual(windowUnloadPrompts(1), { window: 0, tab: 1 })
  onOtherTab()
  elsewhere()
  assert.deepEqual(windowUnloadPrompts(1), { window: 0, tab: 0 })
  assert.deepEqual(windowUnloadPrompts(2), { window: 0, tab: 0 })
})

test('settling a question twice counts once', () => {
  const first = noteWindowUnloadPrompt(3, 'window'), second = noteWindowUnloadPrompt(3, 'window')
  first()
  first()
  assert.deepEqual(windowUnloadPrompts(3), { window: 1, tab: 0 })
  second()
  assert.deepEqual(windowUnloadPrompts(3), { window: 0, tab: 0 })
})

test('the stall limit is a failure bound, far above an ordinary close', () => {
  assert.ok(WINDOW_CLOSE_STALL_MS >= 5_000)
})
