import assert from 'node:assert/strict'
import test from 'node:test'

import { ChatCommandResultWaiter } from '../../src/renderer/internal-pages/chat/chat-command-result-waiter.ts'

test('chat command waiter resolves the matching host result', async () => {
  const waiter = new ChatCommandResultWaiter()
  const resultPromise = waiter.wait('message-1')

  assert.equal(waiter.settle({ clientMessageId: 'other-message', ok: true }), false)
  assert.equal(waiter.settle({ clientMessageId: 'message-1', ok: true }), true)
  assert.deepEqual(await resultPromise, { clientMessageId: 'message-1', ok: true })
})

test('chat command waiter reports host rejection without losing the reason', async () => {
  const waiter = new ChatCommandResultWaiter()
  const resultPromise = waiter.wait('message-2')

  waiter.settle({ clientMessageId: 'message-2', ok: false, error: 'preflight failed' })
  assert.deepEqual(await resultPromise, {
    clientMessageId: 'message-2',
    ok: false,
    error: 'preflight failed',
  })
})

test('chat command waiter times out when the host never responds', async () => {
  const waiter = new ChatCommandResultWaiter(1)
  const result = await waiter.wait('message-3')

  assert.equal(result.ok, false)
  assert.match(result.error ?? '', /Timed out waiting for the host/)
})
