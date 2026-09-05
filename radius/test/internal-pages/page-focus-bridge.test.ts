import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import type { ContentViewPageBridge } from '@renderer/lib/internal-pages/types'

const bridgeSource = readFileSync(new URL('../../src/shared/radius-core-surfaces/bridge/contentview-bridge.js', import.meta.url), 'utf8')

function createBridge() {
  const window = {
    location: { href: 'radius://chat/' },
    dispatchEvent() {},
  } as unknown as Window & { __dispatchContentViewPageMessage: (channel: string, payload: unknown) => boolean; contentViewPage: ContentViewPageBridge }
  vm.runInNewContext(bridgeSource, {
    window,
    document: { querySelector() { return null } },
    URL,
    CustomEvent: class {},
  })
  return window
}

test('ownership sent before hydration is replayed when the page subscribes', () => {
  const window = createBridge()
  window.__dispatchContentViewPageMessage('newtab:focus-intent', { requestId: 1, targetTabId: 42, target: 'chat-composer' })
  window.__dispatchContentViewPageMessage('newtab:focus-intent', { requestId: 2, targetTabId: 42, target: 'address-bar' })
  const received: unknown[] = []
  window.contentViewPage.onMessage('newtab:focus-intent', (payload) => received.push(payload))
  assert.deepEqual(received, [{ requestId: 2, targetTabId: 42, target: 'address-bar' }])
})

test('duplicate and out-of-order focus messages are not replayed', () => {
  const window = createBridge()
  let deliveries = 0
  window.contentViewPage.onMessage('newtab:focus-intent', () => { deliveries += 1 })
  for (const requestId of [1, 2, 2, 1, 2]) {
    window.__dispatchContentViewPageMessage('newtab:focus-intent', { requestId, targetTabId: 42, target: 'address-bar' })
  }
  assert.equal(deliveries, 2)
})

test('the focus-state replay does not replay side-effecting page commands', () => {
  const window = createBridge()
  window.__dispatchContentViewPageMessage('newtab:toggle-terminal', {})
  let deliveries = 0
  window.contentViewPage.onMessage('newtab:toggle-terminal', () => { deliveries += 1 })
  assert.equal(deliveries, 0)
})
