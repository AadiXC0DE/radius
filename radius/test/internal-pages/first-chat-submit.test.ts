import assert from 'node:assert/strict'
import test from 'node:test'
import { FirstChatSubmit, matchesSubmittedChatDraft } from '../../src/renderer/internal-pages/chat/first-chat-submit'
import { setChatDeliveryReporter } from '../../src/shared/observability/chat-delivery-diagnostics'

test('matching durable acceptance unlocks a lost receipt without treating unrelated activity as acceptance', async () => {
  const outbox = new FirstChatSubmit()
  const pending = outbox.submit({ clientMessageId: 'original', prompt: 'hello' }, () => {})
  assert.equal(outbox.reconcile(new Set(['other']), 'chat', 1), false)
  assert.equal(outbox.pendingClientMessageId, 'original')
  outbox.finishStarting()
  assert.equal(outbox.reconcile(new Set(['original']), 'chat', 1), true)
  assert.equal((await pending).ok, true)
  assert.equal(outbox.pendingClientMessageId, undefined)
  assert.equal(outbox.getIsStarting(), false)
  outbox.dispose()
})

test('accepted startup has a bounded wait for activity and reports the distinct failure', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] })
  const events: string[] = []
  const restore = setChatDeliveryReporter(stage => events.push(stage))
  const outbox = new FirstChatSubmit(100, 1_000)
  t.after(() => { restore(); outbox.dispose() })
  const pending = outbox.submit({ clientMessageId: 'original', prompt: 'hello' }, () => {})
  outbox.settle({ clientMessageId: 'original', ok: true, browserTabId: 1, chatId: 'chat' })
  assert.equal((await pending).ok, true)
  t.mock.timers.tick(999)
  assert.equal(outbox.getIsStarting(), true)
  t.mock.timers.tick(1)
  assert.equal(outbox.getIsStarting(), false)
  assert.equal(events.filter(stage => stage === 'submit.start_timeout').length, 1)
  assert.ok(!events.includes('submit.ack_timeout'))
})

test('observing activity cancels the accepted-startup watchdog', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  const events: string[] = []
  const restore = setChatDeliveryReporter(stage => events.push(stage))
  const outbox = new FirstChatSubmit(100, 1_000)
  t.after(() => { restore(); outbox.dispose() })
  const pending = outbox.submit({ clientMessageId: 'original', prompt: 'hello' }, () => {})
  outbox.settle({ clientMessageId: 'original', ok: true, browserTabId: 1, chatId: 'chat' })
  await pending
  outbox.finishStarting()
  t.mock.timers.tick(2_000)
  assert.ok(!events.includes('submit.start_timeout'))
})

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
  assert.deepEqual(outcomes, [false, true], 'recovery retains the acceptance callback')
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

test('handoff clears the submitted draft and late acceptance preserves a newer link target', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] })
  const submitted = { text: 'Read this', html: '<p><a href="https://example.com/old">Read this</a></p>' }
  let draft = { ...submitted }
  const outbox = new FirstChatSubmit(100, 1_000)
  const pending = outbox.submit({ clientMessageId: 'link', prompt: submitted.text, htmlContent: submitted.html }, () => {}, undefined, () => {
    if (matchesSubmittedChatDraft(draft, submitted)) draft = { text: '', html: '' }
  })
  assert.deepEqual(draft, { text: '', html: '' })
  t.mock.timers.tick(1_000)
  assert.equal((await pending).ok, false)
  draft = { ...submitted, html: '<p><a href="https://example.com/new">Read this</a></p>' }
  outbox.settle({ clientMessageId: 'link', ok: true, browserTabId: 1, chatId: 'chat-1' })
  assert.equal(draft.text, submitted.text)
  assert.match(draft.html, /example\.com\/new/)
})

test('handoff preserves rich edits made while attachments were being prepared', async () => {
  const submitted = { text: 'Read this', html: '<p><a href="https://example.com">Read this</a></p>' }
  let draft = { ...submitted, html: '<p><a href="https://example.com/new">Read this</a></p>' }
  const editedDraft = { ...draft }
  const outbox = new FirstChatSubmit()
  const pending = outbox.submit({ clientMessageId: 'link', prompt: submitted.text, htmlContent: submitted.html }, () => {}, undefined, () => {
    if (matchesSubmittedChatDraft(draft, submitted)) draft = { text: '', html: '' }
  })
  outbox.settle({ clientMessageId: 'link', ok: true, browserTabId: 1, chatId: 'chat-1' })
  assert.equal((await pending).ok, true)
  assert.deepEqual(draft, editedDraft)
})

test('startup stays active across acceptance until the surface observes the turn', async () => {
  const outbox = new FirstChatSubmit()
  const transitions: boolean[] = []
  const unsubscribe = outbox.subscribe(() => transitions.push(outbox.getIsStarting()))
  assert.equal(outbox.getIsStarting(), false)
  const pending = outbox.submit({ clientMessageId: 'first', prompt: 'hello' }, () => {
    assert.equal(outbox.getIsStarting(), true, 'busy before the bridge can reply')
  })
  outbox.settle({ clientMessageId: 'first', ok: true, browserTabId: 1, chatId: 'chat' })
  assert.equal((await pending).ok, true)
  assert.equal(outbox.getIsStarting(), true, 'queue acceptance is not stream attachment')
  outbox.finishStarting()
  assert.equal(outbox.getIsStarting(), false)
  assert.deepEqual(transitions, [true, false])
  unsubscribe()
})

test('a turn observed before acceptance is not resurrected by its late receipt', async () => {
  const outbox = new FirstChatSubmit()
  const pending = outbox.submit({ clientMessageId: 'first', prompt: 'hello' }, () => {})
  outbox.finishStarting()
  outbox.settle({ clientMessageId: 'first', ok: true, browserTabId: 1, chatId: 'chat' })
  assert.equal((await pending).ok, true)
  assert.equal(outbox.getIsStarting(), false)
})

test('retrying a lost receipt after the turn finished does not restart the busy indicator', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] })
  const outbox = new FirstChatSubmit(100, 1_000)
  const pending = outbox.submit({ clientMessageId: 'first', prompt: 'hello' }, () => {})
  outbox.finishStarting()
  t.mock.timers.tick(1_000)
  assert.equal((await pending).ok, false)
  const retry = outbox.retry(() => {})
  assert.equal(outbox.getIsStarting(), false)
  outbox.settle({ clientMessageId: 'first', ok: true, browserTabId: 1, chatId: 'chat' })
  assert.equal((await retry)?.ok, true)
  assert.equal(outbox.getIsStarting(), false)
})

test('timeout and rejection release startup; retries never repeat composer cleanup', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] })
  const outbox = new FirstChatSubmit(100, 1_000)
  const events: string[] = []
  const original = { clientMessageId: 'first', prompt: 'hello', htmlContent: '<p>hello</p>',
    imageAttachments: [{ id: 'movie', absolutePath: '/tmp/recording.mov', originalName: 'recording.mov' }] }
  const post = (payload: unknown) => { assert.deepEqual(payload, original); events.push('post') }
  const pending = outbox.submit(original, post, undefined, () => {
    assert.equal(outbox.pendingClientMessageId, 'first', 'outbox owns the payload before cleanup')
    events.push('clear')
  })
  assert.deepEqual(events, ['clear', 'post'])
  t.mock.timers.tick(1_000)
  assert.equal((await pending).ok, false)
  assert.equal(outbox.getIsStarting(), false)
  const blocked = await outbox.submit({ clientMessageId: 'new', prompt: 'different' }, post,
    undefined, () => assert.fail('blocked submission must preserve input'))
  assert.equal(blocked.ok, false)
  const retry = outbox.retry(post)
  assert.equal(outbox.getIsStarting(), true)
  outbox.settle({ clientMessageId: 'first', ok: false, error: 'queue failed' })
  assert.equal((await retry)?.ok, false)
  assert.equal(outbox.getIsStarting(), false)
  const recovery = outbox.retry(post)
  outbox.settle({ clientMessageId: 'first', ok: true, browserTabId: 1, chatId: 'chat' })
  assert.equal((await recovery)?.ok, true)
  assert.equal(outbox.getIsStarting(), true)
  outbox.dispose()
  assert.equal(outbox.getIsStarting(), false)
  assert.equal(events.filter(event => event === 'clear').length, 1)
})

test('a throwing handoff retains the outbox without leaving delivery timers running', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] })
  const outbox = new FirstChatSubmit(100, 1_000)
  await assert.rejects(outbox.submit({ clientMessageId: 'first', prompt: 'hello' }, () => assert.fail(),
    undefined, () => { throw new Error('handoff failed') }), /handoff failed/)
  t.mock.timers.tick(2_000)
  assert.equal(outbox.getIsStarting(), false)
  assert.equal(outbox.pendingClientMessageId, 'first')
  outbox.dispose()
})
