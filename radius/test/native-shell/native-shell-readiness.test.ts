import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import type { WebContents } from 'electron'
import { NativeShellReadiness } from '../../src/main/features/native-shell/native-shell-readiness'

function sender() {
  return Object.assign(new EventEmitter(), { isDestroyed: () => false }) as unknown as WebContents
}

test('cold Space waits for native attach; retained Space resolves without waiting', async () => {
  const ready = new NativeShellReadiness(), view = sender()
  let done = false
  const first = ready.wait(view).then(() => { done = true })
  const second = ready.wait(view)
  await Promise.resolve()
  assert.equal(done, false)
  ready.markAttached(view)
  await Promise.all([first, second, ready.wait(view)])
  assert.equal(done, true)
  assert.equal(view.listenerCount('destroyed'), 0)
})

test('detached Space requires a fresh attach and closure cleans every waiter', async () => {
  const ready = new NativeShellReadiness(), view = sender()
  ready.markAttached(view); ready.markDetached(view)
  const waits = [ready.wait(view), ready.wait(view)].map(promise => assert.rejects(promise, /closed/))
  view.emit('destroyed')
  await Promise.all(waits)
  assert.equal(view.listenerCount('destroyed'), 0)
  const retry = ready.wait(view)
  ready.markAttached(view)
  await retry
})
