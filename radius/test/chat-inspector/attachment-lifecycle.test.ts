import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import { ChatInspectorService } from '../../src/main/lib/chat/chat-inspector-service'
import { InspectorAttachmentStore } from '../../src/main/lib/chat/inspector-attachments'
import { openAgentChatDatabase } from '../../src/main/lib/chat/chat-sqlite'
import { CodexInspectorConnection } from '../../src/main/lib/codex/inspector-attachments'
import type { CodexAppServerClient } from '../../src/main/lib/codex/app-server-client'
import type { InspectorAttachment } from '../../src/shared/chat/inspector'

test('recovery copy survives restart and replacement threads without resurrecting native detaches', async () => {
  const db = openAgentChatDatabase({ dbPath: ':memory:' })
  const store = new InspectorAttachmentStore(db)
  let threadId: string | null = null
  let failAdd = false
  const threads = new Map<string, InspectorAttachment[]>()
  const codex = {
    list: async (id: string) => threads.get(id) ?? [],
    add: async (id: string, value: InspectorAttachment) => {
      if (failAdd) throw new Error('offline')
      const existing = threads.get(id) ?? []
      if (!existing.some(a => a.key === value.key)) threads.set(id, [...existing, value])
    },
    remove: async (id: string, value: InspectorAttachment) => { threads.set(id, (threads.get(id) ?? []).filter(a => a.key !== value.key)) },
    close() {},
  }
  const create = () => new ChatInspectorService({ store, codex, threadId: () => threadId,
    projectPath: () => null, readWorkspace: async () => null, discover: async () => [] })
  let service = create()
  try {
    await service.request({ action: 'attach', conversationId: 'chat', kind: 'link', target: 'https://example.test/reference' })
    threadId = 'first'
    await service.request({ action: 'get', conversationId: 'chat' })
    assert.equal(store.syncedThread('chat'), 'first')
    assert.equal(threads.get('first')?.length, 1)
    service.close(); service = create()
    threadId = 'replacement'; failAdd = true
    const failed = await service.request({ action: 'get', conversationId: 'chat' })
    assert.match(failed.error!, /offline/)
    assert.equal(failed.attachments.length, 1)
    assert.equal(store.syncedThread('chat'), 'first', 'do not acknowledge partial migration')
    failAdd = false
    await service.request({ action: 'get', conversationId: 'chat', refresh: true })
    assert.equal(threads.get('replacement')?.length, 1)
    threads.set('replacement', []) // Native client detached it outside Radius.
    await service.request({ action: 'get', conversationId: 'chat', refresh: true })
    assert.equal(store.list('chat').length, 0)
    threadId = 'third'
    assert.equal((await service.request({ action: 'get', conversationId: 'chat' })).attachments.length, 0)
    assert.equal(threads.get('third')?.length ?? 0, 0)
    await service.request({ action: 'attach', conversationId: 'chat', kind: 'link', target: 'https://example.test/another' })
    await service.request({ action: 'detach', conversationId: 'chat', kind: 'link', key: 'https://example.test/another' })
    assert.equal(store.list('chat').length, 0)
    await service.deleteConversation('chat')
    assert.equal(store.syncedThread('chat'), null)
  } finally { service.close(); db.close?.() }
})

test('metadata reconnects immediately after exit/error; old process events cannot close its successor', async () => {
  class Client extends EventEmitter {
    closed = false
    initialized = 0
    async initialize() { this.initialized++ }
    async request() { assert.equal(this.closed, false); return { data: [], nextCursor: null } }
    close() { this.closed = true }
  }
  const clients: Client[] = []
  const connection = new CodexInspectorConnection('/isolated/native-home', () => {
    const client = new Client(); clients.push(client); return client as unknown as CodexAppServerClient
  })
  try {
    await connection.list('thread')
    clients[0].emit('exit', 1)
    await connection.list('thread')
    assert.equal(clients.length, 2)
    clients[0].emit('exit', 1)
    clients[0].emit('error', new Error('late failure'))
    await connection.list('thread')
    assert.equal(clients.length, 2)
    assert.equal(clients[1].closed, false)
    clients[1].emit('error', new Error('pipe broken'))
    await connection.list('thread')
    assert.equal(clients.length, 3)
    assert.ok(clients.every(client => client.initialized === 1))
  } finally { connection.close() }
})
