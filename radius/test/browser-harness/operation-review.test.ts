import test from 'node:test'
import assert from 'node:assert/strict'
import { createOperationReview } from '../../src/main/features/browser-harness/user-runtime/operation-review.ts'
import { redactedBrowserHarnessValue } from '../../src/main/lib/browser-use/redaction.ts'
import { browserTranscriptDetails } from '../../src/main/lib/browser-use/presentation-details.ts'

test('records unknown API methods, raw CDP and nested namespaces without altering values or errors', async () => {
  const review = createOperationReview(() => 'https://example.test/')
  const failure = new Error('deliberate failure')
  const api = review.wrap({
    tab: { futureRead: async () => ({ text: 'hidden text' }), fail: () => { throw failure } },
    browser: { tabs: { list: async () => [{ id: 7 }] } },
    cdp: { send: async (method: string) => ({ method }) },
  })
  await review.run(async () => {
    assert.deepEqual(await api.tab.futureRead(), { text: 'hidden text' })
    assert.deepEqual(await api.browser.tabs.list(), [{ id: 7 }])
    assert.deepEqual(await api.cdp.send('DOM.getDocument'), { method: 'DOM.getDocument' })
    assert.throws(() => api.tab.fail(), (error) => error === failure)
  })
  assert.deepEqual(review.snapshot().operations.map((op) => op.method), ['tab.futureRead', 'browser.tabs.list', 'cdp.send', 'tab.fail'])
  assert.equal(review.snapshot().operations[0].result?.value && (review.snapshot().operations[0].result?.value as { text: string }).text, 'hidden text')
  assert.equal(review.snapshot().operations[3].status, 'threw')
})

test('persistent locator calls belong to the current cell and concurrent reads retain distinct results', async () => {
  const first = createOperationReview(() => 'https://example.test/one')
  const api = first.wrap({ tab: { locator: (selector: string) => ({ __descriptor: { selector }, innerText: async () => selector }) } })
  const locator = first.run(() => api.tab.locator('#hidden'))
  first.close()
  const second = createOperationReview(() => 'https://example.test/two')
  await second.run(async () => {
    assert.deepEqual(await Promise.all([locator.innerText(), locator.innerText()]), ['#hidden', '#hidden'])
  })
  assert.equal(first.snapshot().operations.length, 1)
  assert.equal(second.snapshot().operations.length, 2)
  assert.ok(second.snapshot().operations.every((op) => op.status === 'returned' && op.url?.endsWith('/two')))
})

test('bounded recording marks dropped, truncated and unfinished operations; serialization does not invoke getters', async () => {
  const review = createOperationReview(() => '', { calls: 2, chars: 12 })
  let getterCalls = 0
  const value = { get secret() { getterCalls += 1; return 'unexpected' }, text: 'a'.repeat(50) }
  let finish!: (value: string) => void
  const api = review.wrap({ read: async () => value, pending: () => new Promise<string>((resolve) => { finish = resolve }) })
  await api.read()
  const pending = api.pending()
  await api.read()
  review.close()
  finish('late')
  assert.equal(await pending, 'late')
  assert.equal(getterCalls, 0)
  assert.equal(review.snapshot().complete, false)
  assert.equal(review.snapshot().dropped, 1)
  assert.equal(review.snapshot().operations[0].status, 'pending')
  assert.equal(review.snapshot().operations[1].result?.complete, false)
})

test('review receipts survive transcript persistence and never enter the model view', () => {
  const result = { ok: true, result: 42, reviewEvidence: { version: 1, operations: [{ method: 'tab.count', result: 42 }] } }
  assert.deepEqual(redactedBrowserHarnessValue(result), { ok: true, result: 42 })
  assert.deepEqual(browserTranscriptDetails(result)?.reviewEvidence, result.reviewEvidence)
})

import { noteBrowserInputDispatch } from '../../src/main/features/browser-harness/page-session/operation-scope.ts'

test('saved locators attribute actual input dispatch to the invoking cell operation', async () => {
  const first = createOperationReview(() => 'https://example.test/')
  const api = first.wrap({ locator: () => ({ click: async () => { noteBrowserInputDispatch('Input.dispatchMouseEvent'); throw new Error('acknowledgement lost') } }) })
  const locator = first.run(() => api.locator())
  first.close()
  const second = createOperationReview(() => 'https://example.test/')
  await assert.rejects(second.run(() => locator.click()), /acknowledgement lost/)
  const op = second.snapshot().operations[0]
  assert.equal(op.status, 'threw')
  assert.deepEqual(op.inputDispatch, { count: 1, lastMethod: 'Input.dispatchMouseEvent' })
})

import { withLocatorVerbsLazy } from '../../src/main/features/browser-harness/user-runtime/facades/radiuswright.ts'

test('findLinks-style lazy verb lists keep all/count/first/last/nth through the review wrapper, before and after awaiting', async () => {
  const review = createOperationReview(() => 'https://example.test/')
  const links = [{ text: 'a', href: '/a' }, { text: 'b', href: '/b' }]
  const api = review.wrap({
    radiuswright: {
      findLinks: (_query: unknown) => withLocatorVerbsLazy(Promise.resolve(links.map((link) => ({ ...link })))),
    },
  })
  await review.run(async () => {
    // Production shape: `await tab.radiuswright.findLinks(...).all()` without awaiting the call first.
    assert.deepEqual(await api.radiuswright.findLinks({ text: 'x' }).all(), links)
    assert.equal(await api.radiuswright.findLinks({ text: 'x' }).count(), 2)
    assert.deepEqual(await api.radiuswright.findLinks({ text: 'x' }).first(), links[0])
    assert.deepEqual(await api.radiuswright.findLinks({ text: 'x' }).last(), links[1])
    assert.deepEqual(await api.radiuswright.findLinks({ text: 'x' }).nth(1), links[1])
    // Awaited array keeps the verbs and stays iterable.
    const items = await api.radiuswright.findLinks({ text: 'x' })
    assert.equal(items.length, 2)
    assert.equal(await items.count(), 2)
    assert.deepEqual(items.first(), links[0])
    assert.deepEqual([...items], links)
  })
  const methods = review.snapshot().operations.map((op) => op.method)
  assert.ok(methods.every((method) => method === 'radiuswright.findLinks'), methods.join(','))
  assert.ok(review.snapshot().operations.every((op) => op.status === 'returned'))
})

test('a slow call evicted from the capped receipt history is still reported as pending', async () => {
  const review = createOperationReview(() => 'https://example.test/', { calls: 3, chars: 50_000 })
  let release!: () => void
  const api = review.wrap({ tab: { goto: (_url: string) => new Promise<void>((resolve) => { release = resolve }), title: async () => 't' } })
  const navigation = review.run(() => api.tab.goto('https://example.test/slow'))
  await review.run(async () => { for (let i = 0; i < 5; i += 1) await api.tab.title() })
  assert.equal(review.snapshot().operations.some((op) => op.method === 'tab.goto'), false)
  assert.deepEqual(review.pendingOperations().map((op) => op.method), ['tab.goto'])
  release()
  await navigation
  assert.deepEqual(review.pendingOperations(), [])
})

test('locator builders and a closed review leave nothing in flight', async () => {
  const review = createOperationReview(() => 'https://example.test/')
  let release!: () => void
  const api = review.wrap({ tab: { getByRole: (role: string) => ({ click: async () => role }), goto: (_url: string) => new Promise<void>((resolve) => { release = resolve }) } })
  const navigation = review.run(() => api.tab.goto('https://example.test/slow'))
  await review.run(async () => { for (let i = 0; i < 5; i += 1) await api.tab.getByRole('button').click() })
  assert.deepEqual(review.pendingOperations().map((op) => op.method), ['tab.goto'])
  review.close()
  assert.deepEqual(review.pendingOperations(), [])
  release()
  await navigation
})
