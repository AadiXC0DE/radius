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

async function withStore(run: (store: SqliteChatHistoryStore) => void | Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'sol-chat-history-'))
  try {
    const db = openAgentChatDatabase({ dbPath: join(dir, 'agent-chat.sqlite') })
    await run(new SqliteChatHistoryStore(db))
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

test('default agent chat DB path lives under the Sol browser durable state root', async () => {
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
