import assert from 'node:assert/strict'
import test from 'node:test'

import { buildChatPageUrl, isChatPageUrl, parseChatPageUrl } from '../../src/shared/chat/chat-url.ts'

test('chat page URLs round-trip durable chat ids', () => {
  const url = buildChatPageUrl('chat:abc 123')

  assert.equal(url, 'browser-shell://chat/?id=chat%3Aabc+123')
  assert.equal(parseChatPageUrl(url), 'chat:abc 123')
})

test('chat page parser rejects non-chat URLs and missing ids', () => {
  assert.equal(parseChatPageUrl('https://example.com'), null)
  assert.equal(parseChatPageUrl('browser-shell://newtab/'), null)
  assert.equal(parseChatPageUrl('browser-shell://chat/'), null)
})

test('chat page detector accepts chat URLs even before they have ids', () => {
  assert.equal(isChatPageUrl('browser-shell://chat/'), true)
  assert.equal(isChatPageUrl(buildChatPageUrl('chat:abc')), true)
  assert.equal(isChatPageUrl('browser-shell://chat/?projectAttached=1'), true)
  assert.equal(isChatPageUrl('browser-shell://newtab/'), false)
  assert.equal(isChatPageUrl('https://example.com'), false)
})
