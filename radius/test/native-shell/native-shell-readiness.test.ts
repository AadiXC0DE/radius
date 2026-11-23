import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import type { WebContents } from 'electron'
import { NativeShellAttachTimeoutError, NativeShellNotRequestedError, NativeShellReadiness } from '../../src/main/features/native-shell/native-shell-readiness'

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

test('a page that never asked for its sidebar times out as not requested, not as a failure', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const ready = new NativeShellReadiness()
  // Sign-in and first-run screens come before the browser shell mounts.
  const gated = sender()
  const notRequested = assert.rejects(ready.wait(gated), NativeShellNotRequestedError)
  // A page that asked and never attached is a real failure, also after a
  // failed attach released its shell.
  const asked = sender(), released = sender()
  ready.markRequested(asked)
  ready.markRequested(released); ready.markDetached(released)
  const failures = [asked, released].map(view => assert.rejects(ready.wait(view),
    (error: Error) => !(error instanceof NativeShellNotRequestedError) && /did not finish opening/.test(error.message)))
  t.mock.timers.tick(30_000)
  await Promise.all([notRequested, ...failures])
  for (const view of [gated, asked, released]) assert.equal(view.listenerCount('destroyed'), 0)
})

test('a page that mounted its shell keeps that history across a reload', () => {
  const ready = new NativeShellReadiness(), view = sender(), gated = sender()
  assert.equal(ready.hasEverAttached(view), false)
  ready.markAttached(view)
  // A reload releases the shell until the next document attaches.
  ready.markDetached(view)
  assert.equal(ready.hasEverAttached(view), true)
  ready.markRequested(gated)
  assert.equal(ready.hasEverAttached(gated), false, 'asking is not mounting')
})

test('an attach that was asked for and never completed says how often and why it was turned away', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const ready = new NativeShellReadiness()
  const refused = sender(), silent = sender(), recovered = sender()
  // Two requests, each turned away; the last reason is the one reported.
  ready.markRequested(refused); ready.markRefused(refused, 'geometry-unavailable')
  ready.markRequested(refused); ready.markRefused(refused, 'initial-geometry-pending')
  // Asked once, neither refused nor attached: there is no reason to report.
  ready.markRefused(silent, 'threw')
  ready.markRequested(silent)
  // An attach that succeeded starts the count again.
  ready.markRequested(recovered); ready.markRefused(recovered, 'bridge-show-failed')
  ready.markAttached(recovered); ready.markDetached(recovered)
  ready.markRequested(recovered)
  const expectTimeout = (view: ReturnType<typeof sender>, requests: number, refusal: string | undefined) =>
    assert.rejects(ready.wait(view), (error: Error) => error instanceof NativeShellAttachTimeoutError
      && error.attachRequests === requests && error.lastRefusal === refusal
      && /did not finish opening/.test(error.message))
  const waits = [expectTimeout(refused, 2, 'initial-geometry-pending'), expectTimeout(silent, 1, undefined),
    expectTimeout(recovered, 1, undefined)]
  t.mock.timers.tick(30_000)
  await Promise.all(waits)
})
