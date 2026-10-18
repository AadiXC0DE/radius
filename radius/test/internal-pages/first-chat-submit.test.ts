import assert from 'node:assert/strict'
import test from 'node:test'
import { FirstChatSubmit, matchesSubmittedChatDraft } from '../../src/renderer/internal-pages/chat/first-chat-submit'

test('a lost first-submit request is retried with the same identity until acknowledged', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] })
  const outbox = new FirstChatSubmit(100, 1_000)
  const sent: string[] = []
  const pending = outbox.submit({ clientMessageId: 'message-1', prompt: 'hello' }, payload => {
    sent.push(payload.clientMessageId!)
  })
  t.mock.timers.tick(100)
  assert.deepEqual(sent, ['message-1', 'message-1'])
  assert.equal(outbox.settle({ clientMessageId: 'unrelated', ok: false, error: 'ignored' }), false)
  outbox.settle({ clientMessageId: 'message-1', ok: true, browserTabId: 1, chatId: 'chat-1' })
  assert.equal((await pending).ok, true)
  t.mock.timers.tick(1_000)
  assert.equal(sent.length, 2)
})

test('a timeout retains the request identity and a late acknowledgement still completes it', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] })
  const outbox = new FirstChatSubmit(100, 1_000)
  const outcomes: boolean[] = []
  const pending = outbox.submit({ clientMessageId: 'original', prompt: 'hello' }, () => {}, result => outcomes.push(result.ok))
  t.mock.timers.tick(1_000)
  assert.equal((await pending).ok, false)
  assert.equal(outbox.pendingClientMessageId, 'original')
  const changed = await outbox.submit({ clientMessageId: 'different', prompt: 'changed' }, () => assert.fail())
  assert.equal(changed.ok, false)
  const resent: string[] = []
  const retry = outbox.submit({ clientMessageId: 'new-random-id', prompt: 'hello' }, payload => resent.push(payload.clientMessageId!))
  assert.deepEqual(resent, ['original'])
  outbox.settle({ clientMessageId: 'original', ok: true, browserTabId: 1, chatId: 'chat-1' })
  assert.equal((await retry).ok, true)
  assert.equal(outbox.pendingClientMessageId, undefined)
  assert.deepEqual(outcomes, [false])
})

test('structured rejection allows editing and disposal cancels pending delivery', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] })
  const outbox = new FirstChatSubmit(100, 1_000)
  const pending = outbox.submit({ clientMessageId: 'first', prompt: 'hello' }, () => {})
  outbox.settle({ clientMessageId: 'first', ok: false, error: 'queue failed' })
  assert.equal((await pending).ok, false)
  assert.equal(outbox.clientMessageIdFor({ prompt: 'hello' }), 'first')
  assert.equal(outbox.clientMessageIdFor({ prompt: 'hello again' }), undefined)
  let posts = 0
  const next = outbox.submit({ clientMessageId: 'second', prompt: 'hello again' }, () => { posts += 1 })
  outbox.dispose()
  assert.equal((await next).ok, false)
  t.mock.timers.tick(2_000)
  assert.equal(posts, 1)
})


test('an unchanged retry after rejection retains the host transaction identity', async () => {
  const outbox = new FirstChatSubmit()
  const pending = outbox.submit({ clientMessageId: 'first', prompt: 'hello' }, () => {})
  outbox.settle({ clientMessageId: 'first', ok: false, error: 'queue failed' })
  assert.equal((await pending).ok, false)
  const retry = outbox.submit({ clientMessageId: 'replacement', prompt: 'hello' }, payload => {
    assert.equal(payload.clientMessageId, 'first')
  })
  outbox.settle({ clientMessageId: 'first', ok: true, browserTabId: 1, chatId: 'same-chat' })
  assert.equal((await retry).ok, true)
})

test('retry replays the saved payload and acceptance callback after the composer changes', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] })
  const outbox = new FirstChatSubmit(100, 1_000)
  const outcomes: boolean[] = []
  const original = { clientMessageId: 'original', prompt: 'submitted draft', htmlContent: '<p>submitted draft</p>',
    imageAttachments: [{ id: 'submitted-image', originalName: 'original.png', dataUrl: 'data:image/png;base64,b3JpZ2luYWw=' }] }
  const first = outbox.submit(original, () => {}, result => outcomes.push(result.ok))
  t.mock.timers.tick(1_000)
  assert.equal((await first).ok, false)
  const changed = await outbox.submit({ clientMessageId: 'new', prompt: 'newer draft',
    imageAttachments: [{ id: 'new-image', originalName: 'new.png', dataUrl: 'data:image/png;base64,bmV3' }] }, () => assert.fail())
  assert.equal(changed.ok, false)

  const retry = outbox.retry(payload => {
    assert.deepEqual(payload, original)
    outbox.settle({ clientMessageId: 'original', ok: true, browserTabId: 1, chatId: 'chat-1' })
  })
  assert.equal((await retry)?.ok, true)
  assert.deepEqual(outcomes, [false, true], 'recovery retains the original composer cleanup callback')
  assert.equal(outbox.retry(() => assert.fail()), null, 'late clicks cannot resend an accepted request')
  t.mock.timers.tick(1_000)
})

test('retry does not start a second attempt while acceptance is already pending', async () => {
  const outbox = new FirstChatSubmit()
  const pending = outbox.submit({ clientMessageId: 'first', prompt: 'hello' }, () => {})
  assert.equal(outbox.retry(() => assert.fail()), null)
  outbox.dispose()
  assert.equal((await pending).ok, false)
})

test('late acceptance preserves a newer link target with unchanged visible text', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] })
  const submitted = { text: 'Read this', html: '<p><a href="https://example.com/old">Read this</a></p>' }
  let draft = { ...submitted }
  const outbox = new FirstChatSubmit(100, 1_000)
  const pending = outbox.submit({ clientMessageId: 'link', prompt: submitted.text, htmlContent: submitted.html }, () => {}, reply => {
    if (reply.ok && matchesSubmittedChatDraft(draft, submitted)) draft = { text: '', html: '' }
  })
  t.mock.timers.tick(1_000)
  assert.equal((await pending).ok, false)
  draft = { ...submitted, html: '<p><a href="https://example.com/new">Read this</a></p>' }
  outbox.settle({ clientMessageId: 'link', ok: true, browserTabId: 1, chatId: 'chat-1' })
  assert.equal(draft.text, submitted.text)
  assert.match(draft.html, /example\.com\/new/)
})

test('acceptance clears the unchanged rich draft', async () => {
  const submitted = { text: 'Read this', html: '<p><a href="https://example.com">Read this</a></p>' }
  let draft = { ...submitted }
  const outbox = new FirstChatSubmit()
  const pending = outbox.submit({ clientMessageId: 'link', prompt: submitted.text, htmlContent: submitted.html }, () => {}, reply => {
    if (reply.ok && matchesSubmittedChatDraft(draft, submitted)) draft = { text: '', html: '' }
  })
  outbox.settle({ clientMessageId: 'link', ok: true, browserTabId: 1, chatId: 'chat-1' })
  assert.equal((await pending).ok, true)
  assert.deepEqual(draft, { text: '', html: '' })
})
