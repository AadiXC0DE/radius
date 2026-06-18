import assert from 'node:assert/strict'
import test from 'node:test'

import { shouldRequestChatTitle } from '../../src/renderer/internal-pages/chat/use-chat-title-request'

test('chat title request allows early sends before the first snapshot arrives', () => {
  assert.equal(shouldRequestChatTitle(null, 'Why is my URL title stuck?'), true)
})

test('chat title request accepts generic internal-page labels', () => {
  assert.equal(shouldRequestChatTitle({
    route: { chatId: 'chat-1', exists: true, label: 'Chat' },
    session: { isStreaming: false, messageCount: 0 },
  }, 'Why is my URL title stuck?'), true)
})

test('chat title request preserves user-renamed conversations and existing sessions', () => {
  assert.equal(shouldRequestChatTitle({
    route: { chatId: 'chat-1', exists: true, label: 'Release checklist' },
    session: { isStreaming: false, messageCount: 0 },
  }, 'Why is my URL title stuck?'), false)

  assert.equal(shouldRequestChatTitle({
    route: { chatId: 'chat-1', exists: true, label: 'New Chat' },
    session: { isStreaming: false, messageCount: 1 },
  }, 'Follow up'), false)
})
