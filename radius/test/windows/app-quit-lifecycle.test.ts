import assert from 'node:assert/strict'
import test from 'node:test'
import { EventEmitter } from 'node:events'
import type { BrowserWindow } from 'electron'
import { AppQuitLifecycle, SKIP_QUIT_CONFIRMATION_ENV, observeWindowQuitCancellation, quitConfirmationSkipped } from '../../src/main/windows/app-quit-lifecycle'

const tick = async () => {
  await new Promise<void>(resolve => setImmediate(resolve))
  await new Promise<void>(resolve => setImmediate(resolve))
}
const event = () => ({ defaultPrevented: false, preventDefault() { this.defaultPrevented = true } })

function fixture(overrides: Partial<ConstructorParameters<typeof AppQuitLifecycle>[0]> = {}) {
  const calls: string[] = []
  const lifecycle = new AppQuitLifecycle({
    prepare: async () => { calls.push('save') },
    cleanup: async () => { calls.push('cleanup') },
    requestQuit: () => { calls.push('quit') },
    requested: () => { calls.push('requested') },
    cancelled: () => { calls.push('cancelled') },
    failed: (_error, phase) => { calls.push(`failed:${phase}`) },
    ...overrides,
  })
  return { lifecycle, calls }
}

test('quit saves before native voting but leaves services running on veto and retries preparation', async () => {
  const { lifecycle, calls } = fixture()
  const first = event()
  lifecycle.beforeQuit(first)
  assert(first.defaultPrevented)
  await tick()
  assert.equal(lifecycle.phase, 'voting')
  const vote = event()
  lifecycle.beforeQuit(vote)
  assert.equal(vote.defaultPrevented, false)
  assert.equal(lifecycle.cancel(), true)
  assert.equal(lifecycle.phase, 'idle')
  assert(!calls.includes('cleanup'))
  lifecycle.beforeQuit(event())
  await tick()
  assert.equal(calls.filter(call => call === 'save').length, 2)
})

test('final cleanup occurs once after accepted native voting and gates final exit', async () => {
  let release: () => void = () => {}
  const { lifecycle, calls } = fixture({ cleanup: () => new Promise<void>(resolve => { release = resolve }) })
  lifecycle.beforeQuit(event())
  lifecycle.beforeQuit(event())
  await tick()
  assert.equal(calls.filter(call => call === 'save').length, 1)
  const final = event()
  lifecycle.willQuit(final)
  lifecycle.willQuit(event())
  await tick()
  assert(final.defaultPrevented)
  assert.equal(lifecycle.phase, 'cleaning')
  assert.equal(lifecycle.cancel(), false)
  const duringCleanup = event()
  lifecycle.beforeQuit(duringCleanup)
  assert(duringCleanup.defaultPrevented)
  release()
  await tick()
  assert.equal(lifecycle.phase, 'ready')
  const finished = event()
  lifecycle.beforeQuit(finished)
  lifecycle.willQuit(finished)
  assert.equal(finished.defaultPrevented, false)
  assert.equal(calls.filter(call => call === 'quit').length, 2)
})

test('preparation failure cancels quit without service teardown or forced exit', async () => {
  const { lifecycle, calls } = fixture({ prepare: async () => { throw new Error('save failed') } })
  lifecycle.beforeQuit(event())
  await tick()
  assert.equal(lifecycle.phase, 'idle')
  assert.deepEqual(calls, ['requested', 'cancelled', 'failed:preparing'])
})

test('window cancellation observes final shell veto, native guest veto and destroyed-emitter cleanup', async () => {
  const contents = new EventEmitter()
  let destroyed = false
  const window = Object.assign(new EventEmitter(), { isDestroyed: () => destroyed })
  Object.defineProperty(window, 'webContents', { get() {
    if (destroyed) throw new Error('destroyed window access')
    return contents
  } })
  let cancelled = 0
  observeWindowQuitCancellation(window as unknown as BrowserWindow, () => { cancelled++ })
  const allowed = event()
  contents.emit('will-prevent-unload', allowed)
  allowed.preventDefault()
  await tick()
  assert.equal(cancelled, 0)
  contents.emit('will-prevent-unload', event())
  await tick()
  assert.equal(cancelled, 1)
  window.emit('browser-window-close-cancelled')
  await tick()
  assert.equal(cancelled, 2)
  const close = event()
  window.emit('close', close)
  close.preventDefault()
  await tick()
  assert.equal(cancelled, 3)
  window.emit('browser-window-close-cancelled')
  destroyed = true
  window.emit('closed')
  await tick()
  assert.equal(cancelled, 3)
  assert.equal(contents.listenerCount('will-prevent-unload'), 0)
  assert.equal(window.listenerCount('browser-window-close-cancelled'), 0)
  assert.equal(window.listenerCount('close'), 0)
})

test('quit warning cancellation leaves windows and services running', async () => {
  let accepted = false, prompts = 0
  const { lifecycle, calls } = fixture({ confirm: async () => { prompts++; return accepted } })
  lifecycle.beforeQuit(event()); lifecycle.beforeQuit(event())
  await tick()
  assert.equal(prompts, 1)
  assert.equal(lifecycle.phase, 'idle')
  assert.equal(calls.includes('save'), false)
  assert.equal(calls.includes('cleanup'), false)
  accepted = true
  lifecycle.beforeQuit(event()); await tick()
  assert.equal(lifecycle.phase, 'voting')
  lifecycle.beforeQuit(event())
  assert.equal(prompts, 2, 'native quit voting does not show the warning again')
})


test('quit hides windows only after saving and before Electron starts closing Spaces', async () => {
  const order: string[] = []
  let finishSave!: () => void
  const { lifecycle } = fixture({
    prepare: () => new Promise<void>(resolve => { finishSave = resolve }),
    closingWindows: () => { order.push('hide') },
    requestQuit: () => { order.push('native-close') },
  })
  lifecycle.beforeQuit(event())
  await tick()
  assert.deepEqual(order, [])
  finishSave()
  await tick()
  assert.deepEqual(order, ['hide', 'native-close'])
  lifecycle.beforeQuit(event())
  assert.deepEqual(order, ['hide', 'native-close'], 'native voting must not repeat presentation teardown')
})

test('declined quit warning and failed saves never hide windows', async () => {
  for (const overrides of [
    { confirm: async () => false },
    { prepare: async () => { throw new Error('save failed') } },
  ]) {
    const { lifecycle } = fixture({ ...overrides,
      closingWindows: () => assert.fail('Keep the original window visible'),
    })
    lifecycle.beforeQuit(event())
    await tick()
    assert.equal(lifecycle.phase, 'idle')
  }
})

test('the quit warning is skipped when a launch asks for that or comes from a test run', () => {
  assert.equal(SKIP_QUIT_CONFIRMATION_ENV, 'BROWSER_SHELL_SKIP_QUIT_CONFIRMATION')
  assert.equal(quitConfirmationSkipped({ [SKIP_QUIT_CONFIRMATION_ENV]: '1' }), true)
  assert.equal(quitConfirmationSkipped({ [SKIP_QUIT_CONFIRMATION_ENV]: '0' }), false)
  assert.equal(quitConfirmationSkipped({ [SKIP_QUIT_CONFIRMATION_ENV]: 'true' }), false)
  assert.equal(quitConfirmationSkipped({}), false)
  // Radius launched from a test file inherits the test runner's marker.
  assert.equal(quitConfirmationSkipped({ NODE_TEST_CONTEXT: 'child-v8' }), true)
  assert.equal(quitConfirmationSkipped({ NODE_TEST_CONTEXT: '' }), false)
})
