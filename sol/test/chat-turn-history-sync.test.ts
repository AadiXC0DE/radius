import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import type { CanonicalSolAgentEvent } from '@inspector/chat-core'
import type { BrowserShellChatTurnStartRequest } from '../src/shared/chat/contracts.ts'
import { openAgentChatDatabase } from '../src/main/lib/chat/chat-sqlite.ts'
import { SqliteChatHistoryStore } from '../src/main/lib/chat/chat-history-store.ts'
import {
  persistChatTurnCompletedHistory,
  persistChatTurnStartedHistory,
} from '../src/main/lib/chat/chat-turn-history-sync.ts'

function request(messages: BrowserShellChatTurnStartRequest['request']['messages']): BrowserShellChatTurnStartRequest {
  return {
    requestId: 'request-1',
    conversationId: 'chat:conversation-1',
    sessionId: 'chat:conversation-1',
    chatTitle: 'Benchmark chat',
    context: {
      identity: {
        browserTabId: 1,
        conversationId: 'chat:conversation-1',
        sessionId: 'chat:conversation-1',
        scopeId: 'browser-shell:default',
        persistenceRootPath: '/tmp/sol-memory-test',
      },
      runtime: {
        provider: 'pi',
        model: 'openai-codex/gpt-5.4-mini',
        intelligenceLevel: 'medium',
        speed: 'standard',
        agentExecutionMode: 'no-project-browsing',
      },
      openBrowserTabs: [],
    },
    request: {
      id: 'chat:conversation-1',
      scopeId: 'browser-shell:default',
      messages,
    },
  }
}

function event(seq: number, kind: CanonicalSolAgentEvent['kind'], payload: Record<string, unknown>): CanonicalSolAgentEvent {
  return {
    protocol: 'sol.agent.event',
    version: 1,
    eventId: `turn-1:${seq}`,
    conversationId: 'chat:conversation-1',
    turnId: 'turn-1',
    seq,
    createdAt: seq,
    kind,
    source: 'pi',
    runId: 'run-1',
    payload,
  }
}

async function withStore(run: (store: SqliteChatHistoryStore) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'sol-turn-history-sync-'))
  try {
    const db = openAgentChatDatabase({ dbPath: join(dir, 'agent-chat.sqlite') })
    await run(new SqliteChatHistoryStore(db))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test('turn history sync persists started user history', async () => {
  await withStore(async (store) => {
    const started = request([
      { id: 'user-1', role: 'user', parts: [{ type: 'text', text: 'hello' }] },
    ])

    await persistChatTurnStartedHistory(started, store)

    const loaded = await store.load({
      scopeId: started.context.identity.scopeId,
      sessionId: started.context.identity.sessionId,
      persistenceRootPath: started.context.identity.persistenceRootPath,
    })
    assert.deepEqual(loaded.messages.map((message) => message.role), ['user'])
  })
})

test('turn history sync appends assistant text and drops reasoning payloads', async () => {
  await withStore(async (store) => {
    const started = request([
      { id: 'user-1', role: 'user', parts: [{ type: 'text', text: 'Which language?' }] },
    ])

    await persistChatTurnCompletedHistory(started, [
      event(1, 'reasoning.delta', { text: 'private thought' }),
      event(2, 'tool.started', { toolId: 'tool-1', toolName: 'web_search', label: 'Searching web' }),
      event(3, 'message.delta', { itemId: 'message-1', text: 'Lat' }),
      event(4, 'message.completed', { itemId: 'message-1', text: 'Latgalian' }),
    ], { ok: true, reason: 'completed' }, store)

    const loaded = await store.load({
      scopeId: started.context.identity.scopeId,
      sessionId: started.context.identity.sessionId,
      persistenceRootPath: started.context.identity.persistenceRootPath,
    })
    assert.deepEqual(loaded.messages.map((message) => message.role), ['user', 'assistant'])
    const assistant = loaded.messages[1] as { parts: Array<{ text?: string }> }
    assert.equal(assistant.parts[0]?.text, 'Latgalian')
    assert.equal(JSON.stringify(loaded.messages).includes('private thought'), false)
    assert.equal(JSON.stringify(loaded.messages).includes('web_search'), true)
  })
})
