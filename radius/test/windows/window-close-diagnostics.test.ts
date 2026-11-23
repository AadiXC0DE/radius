import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import type { BrowserWindow } from 'electron'
import { observeWindowCloseDiagnostics } from '../../src/main/windows/window-close-diagnostics'
import { registerWindowCloseDeferral } from '../../src/main/windows/window-close-deferral'

const flush = async () => { await new Promise<void>(resolve => setImmediate(resolve)) }
function fixture() {
  const records: Record<string, unknown>[] = []
  const window = Object.assign(new EventEmitter(), {
    id: 12, isDestroyed: () => false,
    webContents: Object.assign(new EventEmitter(), { id: 13, isDestroyed: () => false, getOSProcessId: () => 345 }),
  })
  observeWindowCloseDiagnostics(window as unknown as BrowserWindow, (event, detail) => records.push({ event, ...detail }))
  const close = (defaultPrevented = false) => {
    const event = { defaultPrevented }
    window.emit('close', event)
    return event
  }
  return { window, records, close, last: () => records.at(-1)! }
}

test('missing native callbacks and unresponsive do not fabricate acceptance or cancellation', async () => {
  const f = fixture()
  f.close()
  await flush()
  f.window.emit('unresponsive')
  assert.equal(f.last().event, 'window-close:window-unresponsive')
  assert.equal(f.last().policy, 'observe-only')
  assert.equal(f.last().pending, true)
  assert.equal(f.last().rendererPid, 345)
  f.close()
  assert.equal(f.last().event, 'window-close:retry')
  assert.equal(f.last().generation, 1)
  f.window.emit('browser-window-close-cancelled')
  f.close()
  assert.equal(f.last().generation, 2)
})

test('a prevented duplicate cannot erase the outstanding native close', async () => {
  const f = fixture()
  f.close()
  await flush()
  f.close(true)
  await flush()
  f.close()
  assert.equal(f.last().event, 'window-close:retry')
  assert.equal(f.last().generation, 1)
})

test('late coordinator reply is correlated to its original generation', async () => {
  const f = fixture()
  let reply!: (accepted: boolean) => void
  registerWindowCloseDeferral(f.close(true), new Promise<boolean>(resolve => { reply = resolve }))
  await flush()
  f.window.emit('browser-window-close-cancelled')
  f.close()
  await flush()
  reply(false)
  await flush()
  assert.equal(f.last().event, 'window-close:late-coordinator-reply')
  assert.equal(f.last().replyGeneration, 1)
  assert.equal(f.last().generation, 2)
  assert.equal(f.last().pending, true)
})

test('beforeunload veto remains a veto; preventDefault means allow', async () => {
  for (const allowed of [false, true]) {
    const f = fixture()
    f.close()
    const event = { defaultPrevented: false }
    f.window.webContents.emit('will-prevent-unload', event)
    event.defaultPrevented = allowed
    await flush()
    assert.equal(f.last().accepted, allowed)
    f.close()
    assert.equal(f.last().generation, allowed ? 1 : 2)
  }
})

test('renderer and window watchdog signals remain distinct, observers are removed at close', () => {
  const f = fixture()
  f.close()
  f.window.webContents.emit('unresponsive')
  assert.equal(f.last().event, 'window-close:renderer-unresponsive')
  f.window.emit('unresponsive')
  assert.equal(f.last().event, 'window-close:window-unresponsive')
  f.window.webContents.emit('destroyed')
  f.window.emit('closed')
  assert.equal(f.last().event, 'window-close:closed')
  assert.equal(f.window.webContents.eventNames().length, 0)
})

test('a failing diagnostic sink cannot interfere with native close', async () => {
  const f = fixture()
  observeWindowCloseDiagnostics(f.window as unknown as BrowserWindow, () => { throw new Error('sink failed') })
  assert.doesNotThrow(() => f.close())
  await flush()
  assert.doesNotThrow(() => f.window.emit('closed'))
})

test('accepted and vetoed native shell replies are observed after listener dispatch', async () => {
  const f = fixture()
  f.close()
  const reply = { defaultPrevented: false }
  f.window.webContents.emit('-before-unload-fired', reply, true)
  reply.defaultPrevented = true
  await flush()
  assert.equal(f.last().event, 'window-close:shell-native-reply-after-dispatch')
  assert.equal(f.last().proceed, true)
  assert.equal(f.last().defaultPrevented, true)
  assert.equal(f.last().pending, true, 'logging a reply must not settle the native close')
  f.window.webContents.emit('close')
  assert.equal(f.last().event, 'window-close:shell-close-contents')
  f.window.emit('closed')
  assert.equal(f.window.webContents.eventNames().length, 0)
})
