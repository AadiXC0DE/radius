import test from 'node:test'
import assert from 'node:assert/strict'

import { resolveSideChatOwnerTabId } from '../../src/renderer/features/chat/host/side-chat-owner-tab.ts'

const DEV_CHAT = 'sol://chat/?id=chat%3Aabc'
const EXT_CHAT = 'chrome-extension://ipfpagldkkhnhogkiickbhfhealnoimd/pages/chat/index.html'
const PAGE_A = 'https://sentry.io/issues/1/'
const PAGE_B = 'https://example.com/'

function urlMap(entries: Record<number, string>) {
  return (tabId: number): string | undefined => entries[tabId]
}

test('keeps the requested tab when it is already a real page', () => {
  const picked = resolveSideChatOwnerTabId({
    requestedTabId: 9,
    visibleBrowserTabIds: [9],
    urlForTabId: urlMap({ 9: PAGE_A }),
  })
  assert.equal(picked, 9)
})

test('recovers a visible non-chat page when the requested tab is the dev chat surface', () => {
  const picked = resolveSideChatOwnerTabId({
    requestedTabId: 5,
    visibleBrowserTabIds: [5, 9],
    urlForTabId: urlMap({ 5: DEV_CHAT, 9: PAGE_A }),
  })
  assert.equal(picked, 9)
})

test('recognizes the id-less Sol Core extension chat page as a chat surface', () => {
  const picked = resolveSideChatOwnerTabId({
    requestedTabId: 5,
    visibleBrowserTabIds: [5, 9],
    urlForTabId: urlMap({ 5: EXT_CHAT, 9: PAGE_A }),
  })
  assert.equal(picked, 9)
})

test('falls back to the durable attached page when it is no longer visible', () => {
  // The live view only surfaces the chat surface; the page the side chat was
  // attached to (9) has drifted out of the visible set but is still open.
  const picked = resolveSideChatOwnerTabId({
    requestedTabId: 5,
    visibleBrowserTabIds: [5],
    urlForTabId: urlMap({ 5: EXT_CHAT, 9: PAGE_A }),
    durableAttachedTabId: 9,
  })
  assert.equal(picked, 9)
})

test('prefers a visible non-chat page over the durable attached page', () => {
  const picked = resolveSideChatOwnerTabId({
    requestedTabId: 5,
    visibleBrowserTabIds: [5, 7],
    urlForTabId: urlMap({ 5: DEV_CHAT, 7: PAGE_B, 9: PAGE_A }),
    durableAttachedTabId: 9,
  })
  assert.equal(picked, 7)
})

test('ignores a durable attached page that has been closed', () => {
  // urlForTabId returns undefined for a closed tab → fall through to the chat
  // surface so a fresh owned tab is opened downstream.
  const picked = resolveSideChatOwnerTabId({
    requestedTabId: 5,
    visibleBrowserTabIds: [5],
    urlForTabId: urlMap({ 5: DEV_CHAT }),
    durableAttachedTabId: 9,
  })
  assert.equal(picked, 5)
})

test('ignores a durable attached page that is itself a chat surface', () => {
  const picked = resolveSideChatOwnerTabId({
    requestedTabId: 5,
    visibleBrowserTabIds: [5],
    urlForTabId: urlMap({ 5: DEV_CHAT, 9: EXT_CHAT }),
    durableAttachedTabId: 9,
  })
  assert.equal(picked, 5)
})
