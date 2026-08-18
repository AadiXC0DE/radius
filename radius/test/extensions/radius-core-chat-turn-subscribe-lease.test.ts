import test from 'node:test'
import assert from 'node:assert/strict'

import { subscribeChatTurnStream } from '../../src/renderer/features/radius-core-surfaces/host-api-dispatch.ts'

// The host must release exactly the subscription main granted. A denied or
// failed subscribe never incremented main's refcount, so unsubscribing on
// cleanup would drop a *different* legitimate subscriber the host holds for the
// same turn (e.g. the originator at refcount 1). These tests pin that balance.

type SubscribeResponse = { ok: boolean; active: boolean }

function installBrowserShellStub(subscribe: () => Promise<SubscribeResponse>) {
  const calls = { subscribe: 0, unsubscribe: 0, offEvents: 0, offEnd: 0 }
  const shell = {
    onChatTurnEvents: () => () => { calls.offEvents += 1 },
    onChatTurnEnd: () => () => { calls.offEnd += 1 },
    chatTurnSubscribe: () => { calls.subscribe += 1; return subscribe() },
    chatTurnUnsubscribe: () => { calls.unsubscribe += 1 },
  }
  ;(globalThis as { window?: unknown }).window = { browserShell: shell }
  return calls
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

test('a granted subscribe is released exactly once on cleanup', async () => {
  const calls = installBrowserShellStub(async () => ({ ok: true, active: true }))
  const cleanup = subscribeChatTurnStream('events', 'turn-1', 'conversation-own', () => {})
  await tick()
  assert.equal(calls.subscribe, 1)
  cleanup()
  assert.equal(calls.unsubscribe, 1)
  assert.equal(calls.offEvents, 1)
})

test('a denied subscribe is never unsubscribed (no refcount to release)', async () => {
  const calls = installBrowserShellStub(async () => ({ ok: false, active: false }))
  const cleanup = subscribeChatTurnStream('end', 'turn-1', 'conversation-own', () => {})
  await tick()
  cleanup()
  assert.equal(calls.unsubscribe, 0)
  assert.equal(calls.offEnd, 1)
})

test('an already-ended subscribe (active: false) is never unsubscribed', async () => {
  const calls = installBrowserShellStub(async () => ({ ok: true, active: false }))
  const cleanup = subscribeChatTurnStream('events', 'turn-1', 'conversation-own', () => {})
  await tick()
  cleanup()
  assert.equal(calls.unsubscribe, 0)
})

test('unmount before the ack still balances the lease once it lands', async () => {
  const calls = installBrowserShellStub(async () => ({ ok: true, active: true }))
  const cleanup = subscribeChatTurnStream('events', 'turn-1', 'conversation-own', () => {})
  // Tear down before the subscribe promise resolves.
  cleanup()
  assert.equal(calls.unsubscribe, 0)
  await tick()
  // The lease landed after disposal — release it now, exactly once.
  assert.equal(calls.unsubscribe, 1)
})
