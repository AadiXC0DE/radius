import assert from 'node:assert/strict'
import test from 'node:test'
import {
  getBrowserFocusIntent,
  isCurrentBrowserFocusIntent,
  publishBrowserFocusIntent,
  recordBrowserGuestFocus,
  requestBrowserFocus,
  subscribeBrowserFocusIntent,
} from '@renderer/features/navigation/lib/browser-focus-intent'
import type { BrowserFocusIntent } from '@shared/tabs/browser-focus-intent'
import { PageFocusController } from '@renderer/internal-pages/shared/page-focus'
import vm from 'node:vm'

test('newer user focus supersedes older requests across targets and tabs', () => {
  const search = requestBrowserFocus(1, 'address-bar')
  const composer = requestBrowserFocus(1, 'chat-composer')
  const newTab = requestBrowserFocus(2, 'address-bar')
  assert.equal(isCurrentBrowserFocusIntent(search), false)
  assert.equal(isCurrentBrowserFocusIntent(composer), false)
  assert.equal(isCurrentBrowserFocusIntent(newTab), true)
  assert.deepEqual(getBrowserFocusIntent(), newTab)
})

test('subscribers can cancel old work synchronously before new focus begins', () => {
  const previous = requestBrowserFocus(1, 'chat-composer')
  let cancelled = false
  const unsubscribe = subscribeBrowserFocusIntent((current, old) => {
    assert.deepEqual(old, previous)
    assert.equal(current.target, 'address-bar')
    cancelled = !isCurrentBrowserFocusIntent(previous)
  })
  requestBrowserFocus(1, 'address-bar')
  unsubscribe()
  assert.equal(cancelled, true)
})

test('native guest focus renews browser-chrome ownership without repeating the request', () => {
  const host = requestBrowserFocus(42, 'browser-chrome')
  recordBrowserGuestFocus(42)
  const guest = getBrowserFocusIntent()
  assert.equal(isCurrentBrowserFocusIntent(host), false)
  assert.equal(guest?.target, 'page')
  assert.equal(guest?.targetTabId, 42)
  recordBrowserGuestFocus(42)
  assert.equal(getBrowserFocusIntent(), guest)
})

test('native guest focus cannot supersede explicit commands or cancel a composer handoff', () => {
  for (const target of ['address-bar', 'sidechat', 'chat-composer', 'page'] as const) {
    for (const targetTabId of [42, 99, null]) {
      const explicit = requestBrowserFocus(targetTabId, target)
      recordBrowserGuestFocus(42)
      assert.equal(getBrowserFocusIntent(), explicit)
    }
  }
})

test('browser-chrome ownership reaches the guest and prevents deferred composer focus', () => {
  const controller = new PageFocusController(() => true)
  let focuses = 0
  const page = { id: 42, internalPages: { send: (_channel: string, payload: unknown) => controller.update(payload) } }
  publishBrowserFocusIntent(page, requestBrowserFocus(42, 'chat-composer'))
  publishBrowserFocusIntent(page, requestBrowserFocus(42, 'browser-chrome'))
  controller.bind(() => { focuses += 1; return true })
  assert.equal(focuses, 0)
  assert.equal(controller.canFocus(), false)
})

test('canonical focus delivery revokes the previous tab without focusing it', () => {
  const delivered: Array<{ tabId: number; channel: string; intent: BrowserFocusIntent }> = []
  const makePage = (id: number) => ({
    id,
    internalPages: {
      send(channel: string, payload: unknown) {
        delivered.push({ tabId: id, channel, intent: payload as BrowserFocusIntent })
      },
    },
  })
  const latest = requestBrowserFocus(2, 'chat-composer')
  publishBrowserFocusIntent(makePage(1), latest)
  publishBrowserFocusIntent(makePage(2), latest)
  assert.equal(delivered.length, 2)
  assert.equal(delivered[0].intent.target, 'page')
  assert.deepEqual(delivered[1].intent, latest)
  assert.equal(delivered[1].channel, 'newtab:focus-intent')
})

test('composer focus reaches postMessage-only and sendToInternalPage-only wrappers', () => {
  const received: unknown[] = []
  const latest = requestBrowserFocus(42, 'chat-composer')
  publishBrowserFocusIntent({ id: 42, internalPages: { postMessage: (_channel, payload) => received.push(payload) } }, latest)
  publishBrowserFocusIntent({ id: 42, sendToInternalPage: (_channel, payload) => received.push(payload) }, latest)
  assert.deepEqual(received, [latest, latest])
})

test('restored pages receive composer focus through the dispatcher when native sends drop it', async () => {
  const latest = requestBrowserFocus(42, 'chat-composer')
  const controller = new PageFocusController(() => true)
  let focuses = 0
  controller.bind(() => { focuses += 1; return true })
  publishBrowserFocusIntent({
    id: 42,
    internalPages: { send() {} },
    executeJavaScript: async <Result>(code: string) => vm.runInNewContext(code, {
      window: { __dispatchContentViewPageMessage: (_channel: string, payload: unknown) => controller.update(payload) },
    }) as Result,
  }, latest)
  await Promise.resolve()
  assert.equal(focuses, 1)
})

test('duplicate transport delivery never repeats focus or revives a stale composer request', () => {
  const controller = new PageFocusController(() => true)
  let focuses = 0
  controller.bind(() => { focuses += 1; return true })
  const deliver = (_channel: string, payload: unknown) => controller.update(payload)
  const page = { id: 42, internalPages: { send: deliver, postMessage: deliver }, sendToInternalPage: deliver }
  const composer = requestBrowserFocus(42, 'chat-composer')
  publishBrowserFocusIntent(page, composer)
  assert.equal(focuses, 1)
  publishBrowserFocusIntent(page, requestBrowserFocus(42, 'address-bar'))
  publishBrowserFocusIntent(page, composer)
  assert.equal(focuses, 1)
  assert.equal(controller.canFocus(), false)
})
