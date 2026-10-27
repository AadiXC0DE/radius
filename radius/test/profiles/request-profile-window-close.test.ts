import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import type { BrowserWindow } from 'electron'
import { requestProfileWindowClose } from '../../src/main/features/profiles/window-manager/request-profile-window-close'

class Window extends EventEmitter {
  destroyed = false
  readonly contents = new EventEmitter()
  get webContents() {
    if (this.destroyed) throw new Error('Object has been destroyed')
    return this.contents
  }
  mode: 'accept' | 'close-veto' | 'guest-veto' | 'unload-veto' | 'unload-accept' | 'throw' = 'accept'
  isDestroyed() { return this.destroyed }
  close() {
    if (this.mode === 'throw') throw new Error('close failed')
    const event = { defaultPrevented: this.mode === 'close-veto' }
    this.emit('close', event)
    if (event.defaultPrevented) return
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
