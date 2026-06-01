import assert from 'node:assert/strict'
import test from 'node:test'

import { loadInitialChatConversationsState } from '../../src/renderer/features/chat/context/chat-conversations-state.ts'

test('tab selected chat ids are session-scoped when loading persisted chat state', () => {
  const storage = new Map<string, string>()
  const previousWindow = (globalThis as { window?: unknown }).window
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value),
      },
    },
  })

  storage.set(
    'browser-shell.chat.host.v2',
    JSON.stringify({
      conversationsByScopeId: {
        'scope:default': [
          {
            id: 'chat:persisted',
            label: 'Persisted chat',
            createdAt: 1,
            lastUsedAt: 1,
          },
        ],
      },
      conversationHistoryByScopeId: {},
      activeConversationIdByBrowserTabId: {
        1: 'chat:persisted',
      },
      tabExtrasById: {
        1: {
          activeConversationId: 'chat:persisted',
          projectPath: '/tmp/project',
          persistenceRootPath: '/tmp/project',
        },
      },
    }),
  )

  try {
    const state = loadInitialChatConversationsState()

    assert.deepEqual(state.activeConversationIdByBrowserTabId, {})
    assert.equal(state.conversationsByScopeId['scope:default']?.[0]?.id, 'chat:persisted')
    assert.equal(state.tabExtrasById[1]?.projectPath, '/tmp/project')
    assert.equal(state.tabExtrasById[1]?.persistenceRootPath, '/tmp/project')
    assert.equal(state.tabExtrasById[1]?.activeConversationId, undefined)
  } finally {
    if (previousWindow === undefined) {
      delete (globalThis as { window?: unknown }).window
    } else {
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        value: previousWindow,
      })
    }
  }
})
