import test from 'node:test'
import assert from 'node:assert/strict'

import {
  dispatchDomEventInWebContents,
  fanOutInternalPageMessage,
  runInWebContents,
  type NewtabHostWebContents,
} from '../../src/renderer/features/tabs/internal-pages/newtab-host-bridge-helpers.ts'

interface FakeWebContents {
  executed: string[]
  postMessages: Array<{ channel: string; payload: unknown }>
  sendCalls: Array<{ channel: string; payload: unknown }>
  legacyCalls: Array<{ channel: string; payload: unknown }>
  wc: NewtabHostWebContents
}

function makeFakeWebContents(options: {
  executesScripts?: boolean
  hasInternalPagesPostMessage?: boolean
  hasInternalPagesSend?: boolean
  hasLegacySend?: boolean
  rejectScripts?: boolean
} = {}): FakeWebContents {
  const {
    executesScripts = true,
    hasInternalPagesPostMessage = true,
    hasInternalPagesSend = true,
    hasLegacySend = true,
    rejectScripts = false,
  } = options
  const executed: string[] = []
  const postMessages: Array<{ channel: string; payload: unknown }> = []
  const sendCalls: Array<{ channel: string; payload: unknown }> = []
  const legacyCalls: Array<{ channel: string; payload: unknown }> = []

  const internalPages: NonNullable<NewtabHostWebContents['internalPages']> = {}
  if (hasInternalPagesPostMessage) {
    internalPages.postMessage = (channel, payload) => {
      postMessages.push({ channel, payload })
    }
  }
  if (hasInternalPagesSend) {
    internalPages.send = (channel, payload) => {
      sendCalls.push({ channel, payload })
    }
  }

  const wc: NewtabHostWebContents = {
    id: 1,
    url: 'radius://newtab/',
    loadURL: () => {},
    internalPages,
    sendToInternalPage: hasLegacySend
      ? (channel, payload) => legacyCalls.push({ channel, payload })
      : undefined,
  } as unknown as NewtabHostWebContents

  if (executesScripts) {
    wc.executeJavaScript = async <T = unknown>(code: string): Promise<T> => {
      executed.push(code)
      if (rejectScripts) throw new Error('boom')
      return true as unknown as T
    }
  }

  return { executed, postMessages, sendCalls, legacyCalls, wc }
}

test('runInWebContents returns false when executeJavaScript is absent', async () => {
  const fake = makeFakeWebContents({ executesScripts: false })
  const ok = await runInWebContents(fake.wc, '1+1')
  assert.equal(ok, false)
})

test('runInWebContents catches script rejections and returns false', async () => {
  const fake = makeFakeWebContents({ rejectScripts: true })
  const ok = await runInWebContents(fake.wc, '1+1')
  assert.equal(ok, false)
})

test('runInWebContents returns true on resolved boolean ack', async () => {
  const fake = makeFakeWebContents()
  const ok = await runInWebContents(fake.wc, 'noop;')
  assert.equal(ok, true)
  assert.equal(fake.executed[0], 'noop;')
})

test('dispatchDomEventInWebContents JSON-escapes the event name and detail', async () => {
  const fake = makeFakeWebContents()
  const ok = await dispatchDomEventInWebContents(fake.wc, 'event/with quotes', {
    payload: 'value "with" quotes',
  })
  assert.equal(ok, true)
  assert.equal(fake.executed.length, 1)
  const code = fake.executed[0]
  assert.match(code, /new CustomEvent\("event\/with quotes",/)
  assert.match(code, /"payload":"value \\"with\\" quotes"/)
})

test('dispatchDomEventInWebContents returns false when executeJavaScript is absent', async () => {
  const fake = makeFakeWebContents({ executesScripts: false })
  const ok = await dispatchDomEventInWebContents(fake.wc, 'evt', {})
  assert.equal(ok, false)
})

test('dispatchDomEventInWebContents returns false when the snippet rejects', async () => {
  const fake = makeFakeWebContents({ rejectScripts: true })
  const ok = await dispatchDomEventInWebContents(fake.wc, 'evt', {})
  assert.equal(ok, false)
})

test('fanOutInternalPageMessage delivers once through the native bridge when it exists', () => {
  const fake = makeFakeWebContents()
  fanOutInternalPageMessage(fake.wc, 'chan:test', { hello: 'world' })
  assert.deepEqual(fake.postMessages, [{ channel: 'chan:test', payload: { hello: 'world' } }])
  // The native bridge queues until the document handshake and fences on
  // document identity; a second executeJavaScript dispatch would make the page
  // parse every payload twice.
  assert.equal(fake.sendCalls.length, 0)
  assert.equal(fake.legacyCalls.length, 0)
  assert.equal(fake.executed.length, 0)
})

test('fanOutInternalPageMessage falls back to every legacy sink without the native bridge', () => {
  const fake = makeFakeWebContents({ hasInternalPagesPostMessage: false })
  fanOutInternalPageMessage(fake.wc, 'chan:test', { hello: 'world' })
  assert.equal(fake.postMessages.length, 0)
  assert.deepEqual(fake.sendCalls, [{ channel: 'chan:test', payload: { hello: 'world' } }])
  assert.deepEqual(fake.legacyCalls, [{ channel: 'chan:test', payload: { hello: 'world' } }])
  assert.equal(fake.executed.length, 1)
  assert.match(fake.executed[0], /window\.__dispatchContentViewPageMessage/)
  assert.match(fake.executed[0], /"chan:test"/)
  assert.match(fake.executed[0], /"hello":"world"/)
})

test('fanOutInternalPageMessage still uses the page dispatcher when no native sinks exist', () => {
  const fake = makeFakeWebContents({
    hasInternalPagesPostMessage: false,
    hasInternalPagesSend: false,
    hasLegacySend: false,
  })
  fanOutInternalPageMessage(fake.wc, 'chan:test', { hello: 'world' })
  assert.equal(fake.postMessages.length, 0)
  assert.equal(fake.sendCalls.length, 0)
  assert.equal(fake.legacyCalls.length, 0)
  assert.equal(fake.executed.length, 1)
})

test('fanOutInternalPageMessage skips missing sinks individually', () => {
  const fake = makeFakeWebContents({
    hasInternalPagesPostMessage: false,
    hasInternalPagesSend: true,
    hasLegacySend: false,
  })
  fanOutInternalPageMessage(fake.wc, 'chan:test', { hello: 'world' })
  assert.equal(fake.postMessages.length, 0)
  assert.equal(fake.sendCalls.length, 1)
  assert.equal(fake.legacyCalls.length, 0)
})
