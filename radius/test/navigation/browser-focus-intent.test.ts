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
