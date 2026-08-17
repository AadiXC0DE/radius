import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  defaultAgentChatDbPath,
  openAgentChatDatabase,
} from '../src/main/lib/chat/chat-sqlite.ts'
import { SqliteChatHistoryStore } from '../src/main/lib/chat/chat-history-store.ts'
import { SqliteChatConversationIndexStore } from '../src/main/lib/chat/chat-conversation-index.ts'

async function withStore(
  run: (
    store: SqliteChatHistoryStore,
    conversationIndex: SqliteChatConversationIndexStore,
  ) => void | Promise<void>,
): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'sol-chat-history-'))
  try {
    const db = openAgentChatDatabase({ dbPath: join(dir, 'agent-chat.sqlite') })
    const conversationIndex = new SqliteChatConversationIndexStore(db)
    await run(new SqliteChatHistoryStore(db, conversationIndex), conversationIndex)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test('SQLite chat history persists and reloads ordered messages', async () => {
  await withStore(async (store) => {
    await store.save({
      scopeId: 'scope',
      sessionId: 'session',
      persistenceRootPath: '/repo',
      state: {
        persistence: { updatedAt: 123 },
        messages: [
          { id: 'm1', role: 'user', parts: [{ type: 'text', text: 'hello' }] },
          { id: 'm2', role: 'assistant', parts: [{ type: 'text', text: 'hi' }] },
        ],
      },
    })

    const loaded = await store.load({
      scopeId: 'scope',
      sessionId: 'session',
      persistenceRootPath: '/repo',
    })

    assert.equal(loaded.persistence?.updatedAt, 123)
    assert.deepEqual(loaded.messages.map((message) => message.id), ['m1', 'm2'])
  })
})

test('SQLite chat history save replaces the message set transactionally', async () => {
  await withStore(async (store) => {
    const request = {
      scopeId: 'scope',
      sessionId: 'session',
      persistenceRootPath: '/repo',
    }
    await store.save({
      ...request,
      state: {
        persistence: { updatedAt: 1 },
        messages: [
          { id: 'old-1', role: 'user', parts: [{ type: 'text', text: 'old' }] },
          { id: 'old-2', role: 'assistant', parts: [{ type: 'text', text: 'old' }] },
        ],
      },
    })
    await store.save({
      ...request,
      state: {
        persistence: { updatedAt: 2 },
        messages: [
          { id: 'new-1', role: 'user', parts: [{ type: 'text', text: 'new' }] },
        ],
      },
    })

    const loaded = await store.load(request)
    assert.equal(loaded.persistence?.updatedAt, 2)
    assert.deepEqual(loaded.messages.map((message) => message.id), ['new-1'])
  })
})

test('SQLite chat history replaces placeholder timestamps during save', async () => {
  await withStore(async (store) => {
    const before = Date.now()
    await store.save({
      scopeId: 'scope',
      sessionId: 'session',
      persistenceRootPath: '/repo',
      state: {
        persistence: { updatedAt: 0 },
        messages: [
          { id: 'm1', role: 'user', parts: [{ type: 'text', text: 'hello' }] },
        ],
      },
    })

    const loaded = await store.load({
      scopeId: 'scope',
      sessionId: 'session',
      persistenceRootPath: '/repo',
    })

    assert.ok((loaded.persistence?.updatedAt ?? 0) >= before)
  })
})

test('SQLite chat history ignores empty saves instead of erasing messages', async () => {
  await withStore(async (store) => {
    const request = {
      scopeId: 'scope',
      sessionId: 'session',
      persistenceRootPath: '/repo',
    }
    await store.save({
      ...request,
      state: {
        persistence: { updatedAt: 1 },
        messages: [
          { id: 'm1', role: 'user', parts: [{ type: 'text', text: 'hello' }] },
        ],
      },
    })
    await store.save({
      ...request,
      state: {
        persistence: { updatedAt: 2 },
        messages: [],
      },
    })

    const loaded = await store.load(request)
    assert.equal(loaded.persistence?.updatedAt, 1)
    assert.deepEqual(loaded.messages.map((message) => message.id), ['m1'])
  })
})

test('SQLite chat history touches durable conversation index on save', async () => {
  await withStore(async (store, conversationIndex) => {
    await store.save({
      scopeId: 'scope:project:/repo',
      sessionId: 'chat-1',
      persistenceRootPath: '/repo',
      state: {
        persistence: { updatedAt: 123 },
        messages: [
          { id: 'm1', role: 'user', parts: [{ type: 'text', text: 'hello' }] },
        ],
      },
    })

    const [entry] = conversationIndex.listRecent()

    assert.equal(entry.conversationId, 'chat-1')
    assert.equal(entry.sessionId, 'chat-1')
    assert.equal(entry.scopeId, 'scope:project:/repo')
    assert.equal(entry.persistenceRootPath, '/repo')
    assert.equal(entry.updatedAt, 123)
    assert.equal(entry.lastMessageAt, 123)
    assert.equal(entry.workspaceKind, 'project')
  })
})

test('SQLite chat history does not index conversations without sent user messages', async () => {
  await withStore(async (store, conversationIndex) => {
    await store.save({
      scopeId: 'scope:project:/repo',
      sessionId: 'chat-empty',
      persistenceRootPath: '/repo',
      state: {
        persistence: { updatedAt: 123 },
        messages: [
          { id: 'm1', role: 'assistant', parts: [{ type: 'text', text: 'hello' }] },
        ],
      },
    })

    assert.deepEqual(conversationIndex.listRecent(), [])
  })
})

test('SQLite chat conversation index preserves renderer metadata and sorts by recency', async () => {
  await withStore(async (_store, conversationIndex) => {
    conversationIndex.upsertMany({
      conversations: [
        {
          conversationId: 'older',
          sessionId: 'older',
          scopeId: 'no-project:default',
          persistenceRootPath: 'no-project:default',
          label: 'Older Chat',
          preview: 'old preview',
          createdAt: 10,
          updatedAt: 20,
          lastUsedAt: 20,
          lastMessageAt: 20,
          workspaceKind: 'no-project',
          profileId: 'profile-a',
        },
        {
          conversationId: 'newer',
          sessionId: 'newer',
          scopeId: 'scope:project:/repo',
          persistenceRootPath: '/repo',
          label: 'Newer Project Chat',
          preview: 'new preview',
          createdAt: 10,
          updatedAt: 30,
          lastUsedAt: 25,
          lastMessageAt: 30,
          workspaceKind: 'project',
          projectPath: '/repo',
          projectLabel: 'Repo',
          profileId: 'profile-b',
        },
      ],
    })

    const entries = conversationIndex.listRecent()

    assert.deepEqual(entries.map((entry) => entry.conversationId), ['newer', 'older'])
    assert.equal(entries[0].label, 'Newer Project Chat')
    assert.equal(entries[0].preview, 'new preview')
    assert.equal(entries[0].projectPath, '/repo')
    assert.equal(entries[0].projectLabel, 'Repo')
    assert.equal(entries[0].profileId, 'profile-b')
    assert.equal(entries[1].workspaceKind, 'no-project')
  })
})

test('SQLite chat conversation index hides renderer-only empty conversations', async () => {
  await withStore(async (_store, conversationIndex) => {
    conversationIndex.upsertMany({
      conversations: [
        {
          conversationId: 'empty',
          sessionId: 'empty',
          scopeId: 'no-project:default',
          persistenceRootPath: 'no-project:default',
          label: 'New Chat',
          createdAt: 10,
          updatedAt: 20,
          lastUsedAt: 20,
          workspaceKind: 'no-project',
        },
      ],
    })

    assert.deepEqual(conversationIndex.listRecent(), [])
  })
})

test('SQLite chat conversation index treats first sent message as created date after an empty shell', async () => {
  await withStore(async (store, conversationIndex) => {
    conversationIndex.upsertMany({
      conversations: [
        {
          conversationId: 'chat-shell',
          sessionId: 'chat-shell',
          scopeId: 'no-project:default',
          persistenceRootPath: 'no-project:default',
          label: 'New Chat',
          createdAt: 10,
          updatedAt: 10,
          lastUsedAt: 10,
          workspaceKind: 'no-project',
        },
      ],
    })

    await store.save({
      scopeId: 'no-project:default',
      sessionId: 'chat-shell',
      persistenceRootPath: 'no-project:default',
      state: {
        persistence: { updatedAt: 100 },
        messages: [
          { id: 'm1', role: 'user', parts: [{ type: 'text', text: 'hello' }] },
        ],
      },
    })

    conversationIndex.upsertMany({
      conversations: [
        {
          conversationId: 'chat-shell',
          sessionId: 'chat-shell',
          scopeId: 'no-project:default',
          persistenceRootPath: 'no-project:default',
          label: 'New Chat',
          createdAt: 10,
          updatedAt: 10,
          lastUsedAt: 10,
          workspaceKind: 'no-project',
        },
      ],
    })

    const [entry] = conversationIndex.listRecent()

    assert.equal(entry.conversationId, 'chat-shell')
    assert.equal(entry.createdAt, 100)
    assert.equal(entry.lastMessageAt, 100)
  })
})

test('SQLite chat history persists malformed message values as valid bounded JSON', async () => {
  await withStore(async (store) => {
    const circular: Record<string, unknown> = { label: 'cycle' }
    circular.self = circular

    await store.save({
      scopeId: 'scope',
      sessionId: 'session',
      persistenceRootPath: '/repo',
      state: {
        persistence: { updatedAt: 1 },
        messages: [{
          id: 'm1',
          role: 'assistant',
          parts: [{ type: 'data-normalizedAgentEvent', data: circular }],
          bigint: 7n,
          fn: () => 'skip',
          symbol: Symbol('skip'),
        }],
      },
    })

    const loaded = await store.load({
      scopeId: 'scope',
      sessionId: 'session',
      persistenceRootPath: '/repo',
    })

    assert.equal(loaded.messages.length, 1)
    assert.equal(loaded.messages[0].bigint, '7')
    assert.equal('fn' in loaded.messages[0], false)
    assert.equal('symbol' in loaded.messages[0], false)
    assert.deepEqual(loaded.messages[0].parts, [{
      type: 'data-normalizedAgentEvent',
      data: {
        label: 'cycle',
        self: '[Circular]',
      },
    }])
  })
})

test('SQLite chat history truncates oversized message strings as valid JSON', async () => {
  await withStore(async (store) => {
    await store.save({
      scopeId: 'scope',
      sessionId: 'session',
      persistenceRootPath: '/repo',
      state: {
        persistence: { updatedAt: 1 },
        messages: [{
          id: 'm1',
          role: 'assistant',
          parts: [{ type: 'text', text: 'x'.repeat(1_200_000) }],
        }],
      },
    })

    const loaded = await store.load({
      scopeId: 'scope',
      sessionId: 'session',
      persistenceRootPath: '/repo',
    })

    assert.equal(loaded.messages.length, 1)
    assert.equal(loaded.messages[0].id, 'm1')
    assert.equal(loaded.messages[0].role, 'assistant')
    const text = String((loaded.messages[0].parts as Array<{ text?: unknown }>)[0]?.text)
    assert.match(text, /truncated 1000000 chars for chat history/)
    assert.ok(text.length < 250_000)
  })
})

test('default agent chat DB path lives under the Radius browser durable state root', async () => {
  const previous = process.env.SOL_BROWSER_HOME
  const dir = await mkdtemp(join(tmpdir(), 'sol-chat-home-'))
  try {
    process.env.SOL_BROWSER_HOME = dir
    assert.equal(defaultAgentChatDbPath(), join(dir, 'state', 'agent-chat.sqlite'))
  } finally {
    if (previous === undefined) delete process.env.SOL_BROWSER_HOME
    else process.env.SOL_BROWSER_HOME = previous
    await rm(dir, { recursive: true, force: true })
  }
})
