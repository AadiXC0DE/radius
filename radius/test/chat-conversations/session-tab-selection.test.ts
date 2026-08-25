import assert from 'node:assert/strict'
import test from 'node:test'

import { loadInitialChatConversationsState } from '../../src/renderer/features/chat/context/chat-conversations-state.ts'
import { resolveTabChatRestoreConversationId } from '../../src/renderer/features/chat/tab-restore/use-chat-tab-restore.ts'

test('chat restore can identify in-place Radius Core chat routes from tab extras', () => {
  assert.equal(
    resolveTabChatRestoreConversationId(
      { url: 'radius://chat/' },
      { activeConversationId: 'chat:project' },
    ),
    'chat:project',
  )
  assert.equal(
    resolveTabChatRestoreConversationId(
      { url: 'radius://chat/?id=chat%3Aurl' },
      { activeConversationId: 'chat:extras' },
    ),
    'chat:url',
  )
  assert.equal(
    resolveTabChatRestoreConversationId(
      { url: 'https://example.com/' },
      { activeConversationId: 'chat:nope' },
    ),
    null,
  )
})

test('two bare restored chat tabs keep independent persisted bindings', () => {
  const restored = [
    {
      tab: { url: 'radius://chat/' },
      extras: { activeConversationId: 'chat:first' },
    },
    {
      tab: { url: 'radius://chat/' },
      extras: { activeConversationId: 'chat:second' },
    },
  ]

  assert.deepEqual(
    restored.map(({ tab, extras }) => resolveTabChatRestoreConversationId(tab, extras)),
    ['chat:first', 'chat:second'],
  )
})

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
      runtimeByConversationId: {
        'chat:persisted': {
          provider: 'pi',
          model: 'openai-codex/gpt-5.5',
          permissionMode: 'ask',
        },
      },
      dismissedCurrentTabByConversationId: {
        'chat:persisted': true,
      },
      displayedCurrentTabByConversationId: {
        'chat:persisted': {
          url: 'https://example.com/',
          title: 'Example',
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
    assert.equal(state.runtimeByConversationId['chat:persisted']?.model, 'openai-codex/gpt-5.5')
    assert.equal(state.runtimeByConversationId['chat:persisted']?.permissionMode, 'ask')
    assert.equal(state.runtimeStatusByConversationId['chat:persisted'], 'conversation-scoped')
    assert.equal(state.dismissedCurrentTabByConversationId['chat:persisted'], true)
    assert.deepEqual(state.displayedCurrentTabByConversationId['chat:persisted'], {
      url: 'https://example.com/',
      title: 'Example',
    })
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
