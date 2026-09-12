import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

const source = readFileSync(new URL('../../src/shared/radius-core-surfaces/bridge/contentview-preload.js', import.meta.url), 'utf8')
const extensionId = 'a'.repeat(32)
const requestReadyEvent = '__electron_contentview_internal_page_request_ready__'
const page = {
  scheme: 'chrome-extension', path: '/chat',
  allowedEmbedderChannels: ['chat:snapshot'], allowedPageChannels: ['chat:command'],
}

function install({ host = extensionId, transport = 'native' } = {}) {
  const window = Object.assign(new EventTarget(), {
    location: { protocol: 'chrome-extension:', hostname: host },
  })
  const document = Object.assign(new EventTarget(), {
    readyState: 'loading', documentElement: null,
    querySelector: () => ({ getAttribute: () => JSON.stringify(page) }),
  })
  const sent = []
  const send = (...args) => sent.push(args)
  runInNewContext(source.replaceAll('__RADIUS_CORE_EXTENSION_ID__', extensionId), {
    window, document,
    hostBridge: transport === 'native' ? { send } : undefined,
    require: () => ({ ipcRenderer: { sendToHost: send } }),
  })
  return { window, document, sent }
}

for (const transport of ['native', 'ipc']) {
  test(`${transport} core preload reattests after cached restore and late adoption`, () => {
    const { window, document, sent } = install({ transport })
    window.dispatchEvent(new Event(requestReadyEvent))
    assert.equal(sent.length, 0, 'a loading document is not ready')
    document.readyState = 'interactive'
    window.dispatchEvent(new Event(requestReadyEvent))
    assert.equal(sent.length, 0, 'deferred modules may still be loading before DOMContentLoaded')
    document.readyState = 'complete'
    window.dispatchEvent(new Event('DOMContentLoaded'))
    assert.equal(sent.length, 1)
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }))
    assert.equal(sent.length, 2, 'cached documents need a fresh handshake')
    window.dispatchEvent(new Event(requestReadyEvent))
    assert.equal(sent.length, 3, 'adopting a loaded page can request its handshake')
    assert.ok(sent.every(([channel, payload]) =>
      channel === '__electron_contentview_internal_page__' && payload.kind === 'ready'))
  })
}

test('another extension cannot activate the Radius core preload', () => {
  const { window, document, sent } = install({ host: 'b'.repeat(32) })
  document.readyState = 'complete'
  window.dispatchEvent(new Event('DOMContentLoaded'))
  window.dispatchEvent(new Event(requestReadyEvent))
  window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }))
  assert.deepEqual(sent, [])
})

test('ready requests do not expand the Radius core channel allowlist', () => {
  const { window, document, sent } = install()
  document.readyState = 'complete'
  window.dispatchEvent(new Event('DOMContentLoaded'))
  for (const channel of ['chat:command', 'forbidden:command']) {
    window.dispatchEvent(Object.assign(new Event('__electron_contentview_internal_page_to_host__'), {
      detail: { __contentViewInternalPageEvent: '__electron_contentview_internal_page_to_host__', channel, payload: 'value' },
    }))
  }
  const messages = sent.filter(([, payload]) => payload.kind === 'message')
  assert.equal(messages.length, 1)
  assert.equal(messages[0][1].channel, 'chat:command')
})
