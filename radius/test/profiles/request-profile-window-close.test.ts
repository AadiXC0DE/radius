import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import type { BrowserWindow } from 'electron'
import { requestProfileWindowClose } from '../../src/main/features/profiles/window-manager/request-profile-window-close'
import { noteWindowUnloadPrompt, trackWindowCloseTransaction, windowUnloadPrompts } from '../../src/main/windows/window-close-stall'

let nextWindowId = 1
class Window extends EventEmitter {
  readonly id = nextWindowId++
  destroyed = false
  readonly contents = new EventEmitter()
  get webContents() {
    if (this.destroyed) throw new Error('Object has been destroyed')
    return this.contents
  }
  mode: 'accept' | 'close-veto' | 'guest-veto' | 'unload-veto' | 'unload-accept' | 'throw' | 'stall' = 'accept'
  isDestroyed() { return this.destroyed }
  close() {
    if (this.mode === 'throw') throw new Error('close failed')
    const event = { defaultPrevented: this.mode === 'close-veto' }
    this.emit('close', event)
    if (event.defaultPrevented) return
    // Accepted, then silence: Electron reports neither closed nor cancelled.
    if (this.mode === 'stall') return
    if (this.mode === 'guest-veto') {
      queueMicrotask(() => this.emit('browser-window-close-cancelled'))
      return
    }
    if (this.mode.startsWith('unload')) {
      this.webContents.emit('will-prevent-unload', { defaultPrevented: this.mode === 'unload-accept' })
      if (this.mode === 'unload-veto') return
    }
    queueMicrotask(() => { this.destroyed = true; this.emit('closed') })
  }
}

for (const mode of ['accept', 'close-veto', 'guest-veto', 'unload-veto', 'unload-accept', 'throw'] as const) {
  test(`native close adapter handles ${mode} and cleans up every temporary listener`, async () => {
    const window = new Window(); window.mode = mode
    const pending = requestProfileWindowClose(window as unknown as BrowserWindow)
    if (mode === 'throw') await assert.rejects(pending, /close failed/)
    else assert.equal(await pending, mode === 'accept' || mode === 'unload-accept')
    assert.equal(window.listenerCount('closed'), 0)
    assert.equal(window.listenerCount('close'), 0)
    assert.equal(window.listenerCount('browser-window-close-cancelled'), 0)
    assert.equal(window.contents.listenerCount('will-prevent-unload'), 0)
  })
}

const listeners = (window: Window) => window.listenerCount('closed') + window.listenerCount('close')
  + window.listenerCount('browser-window-close-cancelled') + window.contents.listenerCount('will-prevent-unload')
const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

test('an early transaction yes voter never times out while other windows decide', async () => {
  const window = new Window(); window.mode = 'stall'
  const release = trackWindowCloseTransaction([window.id])
  let stalled = 0, result: boolean | undefined
  const pending = requestProfileWindowClose(window as unknown as BrowserWindow,
    { stallMs: 10, onStalled: () => { stalled++ } }).then(value => { result = value; return value })
  try {
    await wait(40)
    assert.equal(result, undefined)
    assert.equal(stalled, 0)
    window.emit('browser-window-close-cancelled')
    assert.equal(await pending, false)
    assert.equal(window.destroyed, false)
  } finally { release(); window.emit('browser-window-close-cancelled') }
})

test('a close that neither completes nor is refused settles as not closed and is reported once', async () => {
  const window = new Window(); window.mode = 'stall'
  const stalls: Array<{ elapsedMs: number; tabPrompts: number }> = []
  const accepted = await requestProfileWindowClose(window as unknown as BrowserWindow,
    { stallMs: 15, onStalled: stall => stalls.push(stall) })
  assert.equal(accepted, false)
  assert.equal(stalls.length, 1)
  assert.ok(stalls[0].elapsedMs >= 10, `waited the limit (${stalls[0].elapsedMs} ms)`)
  assert.equal(stalls[0].tabPrompts, 0)
  assert.equal(window.destroyed, false, 'the window is never destroyed to get out of a stall')
  assert.equal(listeners(window), 0)
  // The native close can still finish later. Nothing here may react to it.
  window.destroyed = true
  window.emit('closed')
  await wait(30)
  assert.equal(stalls.length, 1)
})

test('a close that settles in time never starts a stall report', async () => {
  for (const mode of ['accept', 'close-veto', 'guest-veto', 'unload-veto'] as const) {
    const window = new Window(); window.mode = mode
    let stalled = 0
    await requestProfileWindowClose(window as unknown as BrowserWindow, { stallMs: 10, onStalled: () => { stalled++ } })
    await wait(30)
    assert.equal(stalled, 0, mode)
  }
})

test('however long the user takes to answer a question they can see is not a stall', async () => {
  const window = new Window(); window.mode = 'stall'
  let open = true, stalled = 0, result: boolean | undefined
  void requestProfileWindowClose(window as unknown as BrowserWindow,
    { stallMs: 10, userQuestion: () => ({ open, answeredAt: null }), onStalled: () => { stalled++ } }).then(value => { result = value })
  await wait(60)
  assert.equal(result, undefined, 'still waiting on the user after several limits')
  assert.equal(stalled, 0)
  // They chose to leave: the close completes and that is the answer.
  open = false
  window.destroyed = true
  window.emit('closed')
  await wait(5)
  assert.equal(result, true)
  assert.equal(stalled, 0)
  assert.equal(listeners(window), 0)
})

test('an answer gets the full limit to take effect, even one given just before the limit was checked', async () => {
  const window = new Window(); window.mode = 'stall'
  let open = true, answeredAt: number | null = null, result: boolean | undefined
  const stalls: Array<{ elapsedMs: number }> = []
  const started = Date.now()
  void requestProfileWindowClose(window as unknown as BrowserWindow,
    { stallMs: 80, userQuestion: () => ({ open, answeredAt }), onStalled: stall => stalls.push(stall) })
    .then(value => { result = value })
  // Answered 10 ms before the first check at 80 ms. Electron is only now
  // asking the window's remaining pages; that is not a stall yet.
  await wait(70)
  open = false
  answeredAt = Date.now()
  await wait(50)
  assert.equal(result, undefined, `no stall ${Date.now() - answeredAt} ms after the answer`)
  await wait(80)
  assert.equal(result, false, 'and a full limit of silence after the answer is one')
  assert.equal(stalls.length, 1)
  assert.ok(stalls[0].elapsedMs >= answeredAt - started + 70, `counted from the answer (${stalls[0].elapsedMs} ms)`)
})

test('by default only a question put over the window counts as waiting on the user', async () => {
  // Over the window: the user can answer, so the close keeps waiting, and the
  // limit is counted from their answer.
  const shown = new Window(); shown.mode = 'stall'
  const answered = noteWindowUnloadPrompt(shown.id, 'window')
  let shownResult: boolean | undefined
  void requestProfileWindowClose(shown as unknown as BrowserWindow, { stallMs: 60 }).then(value => { shownResult = value })
  await wait(90)
  assert.equal(shownResult, undefined)
  answered()
  await wait(20)
  assert.equal(shownResult, undefined, 'the answer has not had the limit yet')
  await wait(80)
  assert.equal(shownResult, false, 'once it is gone the limit applies again')

  // Left on a tab while the window closes: nobody may be able to see it. The
  // close stalls, and the report says a question was open.
  const unseen = new Window(); unseen.mode = 'stall'
  const release = noteWindowUnloadPrompt(unseen.id, 'tab')
  const stalls: Array<{ tabPrompts: number }> = []
  assert.equal(await requestProfileWindowClose(unseen as unknown as BrowserWindow,
    { stallMs: 10, onStalled: stall => stalls.push(stall) }), false)
  assert.deepEqual(stalls.map(stall => stall.tabPrompts), [1])
  release()
})

test('what was asked of a window is forgotten once it has closed', async () => {
  const window = new Window()
  noteWindowUnloadPrompt(window.id, 'window')()
  assert.notEqual(windowUnloadPrompts(window.id).answeredAt, null)
  assert.equal(await requestProfileWindowClose(window as unknown as BrowserWindow), true)
  assert.deepEqual(windowUnloadPrompts(window.id), { window: 0, tab: 0, answeredAt: null })
})

test('a reporter that throws does not change the outcome of a stalled close', async () => {
  const window = new Window(); window.mode = 'stall'
  const warn = console.warn
  console.warn = () => {}
  try {
    assert.equal(await requestProfileWindowClose(window as unknown as BrowserWindow,
      { stallMs: 5, onStalled: () => { throw new Error('reporter failed') } }), false)
  } finally { console.warn = warn }
})
