import assert from 'node:assert/strict'
import test from 'node:test'

import { maybeGenerateConversationTitle } from '../../src/renderer/features/chat/services/chat-title-service'

test('chat title generation treats internal page Chat label as generic', async () => {
  const globalWithWindow = globalThis as typeof globalThis & { window?: unknown }
  const previousWindow = globalWithWindow.window
  const generatedRequests: unknown[] = []
  globalWithWindow.window = {
    browserShell: {
      generateChatTitle: async (request: unknown) => {
        generatedRequests.push(request)
        return { title: 'URL Title Regression' }
      },
    },
  }

  const titles: string[] = []
  try {
    await maybeGenerateConversationTitle({
      conversationId: 'internal-chat-title-generic-chat',
      currentLabel: 'Chat',
      context: {
        identity: {
          scopeId: 'scope-1',
          sessionId: 'session-1',
          conversationId: 'internal-chat-title-generic-chat',
        },
        runtime: {
          provider: 'pi',
          model: 'test-model',
        },
      } as Parameters<typeof maybeGenerateConversationTitle>[0]['context'],
      userMessage: 'Why is the URL bar title stuck?',
      onTitle: (title) => titles.push(title),
    })
  } finally {
    globalWithWindow.window = previousWindow
  }

  assert.equal(generatedRequests.length, 1)
  assert.deepEqual(titles, ['URL Title Regression'])
})
