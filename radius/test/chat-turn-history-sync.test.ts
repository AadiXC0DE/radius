import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import type { CanonicalRadiusAgentEvent } from '@inspector/chat-core'
import type { BrowserShellChatTurnStartRequest } from '../src/shared/chat/contracts.ts'
import { openAgentChatDatabase } from '../src/main/lib/chat/chat-sqlite.ts'
import { SqliteChatHistoryStore } from '../src/main/lib/chat/chat-history-store.ts'
import {
  persistChatTurnCompletedHistory,
  persistChatTurnStartedHistory,
} from '../src/main/lib/chat/chat-turn-history-sync.ts'

function request(
  messages: BrowserShellChatTurnStartRequest['request']['messages'],
  overrides: Partial<BrowserShellChatTurnStartRequest['request']> = {},
): BrowserShellChatTurnStartRequest {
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
        persistenceRootPath: '/tmp/radius-memory-test',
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
      ...overrides,
    },
  }
}

function event(seq: number, kind: CanonicalRadiusAgentEvent['kind'], payload: Record<string, unknown>): CanonicalRadiusAgentEvent {
  return {
    protocol: 'radius.agent.event',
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
  const dir = await mkdtemp(join(tmpdir(), 'radius-turn-history-sync-'))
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

test('saved history omits retracted partials and tools while preserving retry actions and unrelated work', async () => {
  await withStore(async (store) => {
    const started = request([{ id: 'user-1', role: 'user', parts: [{ type: 'text', text: 'Question' }] }])
    await persistChatTurnCompletedHistory(started, [
      event(1, 'message.completed', { itemId: 'kept', text: 'Keep this answer.' }),
      event(2, 'tool.completed', { toolId: 'kept-tool', toolName: 'Read', result: { success: 'keep file' } }),
      event(3, 'message.delta', { itemId: 'withdrawn', text: 'withdrawn partial' }),
      event(4, 'tool.completed', { toolId: 'withdrawn-tool', toolName: 'Read', result: { success: 'withdrawn result' } }),
      event(5, 'transcript.retracted', { targets: [{ kind: 'message', id: 'withdrawn' }, { kind: 'tool', id: 'withdrawn-tool' }] }),
      event(6, 'system.notice', { message: 'Fallback', details: { refusedMessageId: 'user-1' } }),
    ], { ok: true }, store)
    const loaded = await store.load({ scopeId: started.context.identity.scopeId, sessionId: started.context.identity.sessionId, persistenceRootPath: started.context.identity.persistenceRootPath })
    const saved = JSON.stringify(loaded.messages)
    assert.doesNotMatch(saved, /withdrawn/)
    assert.match(saved, /Keep this answer|keep file/)
    assert.match(saved, /refusedMessageId/)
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
      event(3, 'system.notice', {
        level: 'info',
        message: 'Reconnecting... 1/5',
        display: 'status',
        presentation: 'reconnecting',
        details: { attempt: 1, maxAttempts: 5 },
      }),
      event(4, 'message.delta', { itemId: 'message-1', text: 'Lat' }),
      event(5, 'message.completed', { itemId: 'message-1', text: 'Latgalian' }),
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
    assert.equal(JSON.stringify(loaded.messages).includes('"presentation":"reconnecting"'), true)
  })
})

test('turn history sync persists only the final visible assistant segment', async () => {
  await withStore(async (store) => {
    const started = request([
      { id: 'user-1', role: 'user', parts: [{ type: 'text', text: 'Please investigate.' }] },
    ])

    await persistChatTurnCompletedHistory(started, [
      event(1, 'message.completed', { itemId: 'preamble', text: 'I will inspect that now.' }),
      event(2, 'tool.completed', { toolId: 'tool-1', toolName: 'read', label: 'Read files' }),
      event(3, 'message.completed', { itemId: 'final', text: 'The final answer.' }),
    ], { ok: true, reason: 'completed' }, store)

    const loaded = await store.load({
      scopeId: started.context.identity.scopeId,
      sessionId: started.context.identity.sessionId,
      persistenceRootPath: started.context.identity.persistenceRootPath,
    })
    const assistant = loaded.messages[1] as {
      parts: Array<{ text?: string }>
      metadata?: { radiusTranscriptProjection?: { version?: number; assistantTextMode?: string } }
    }
    assert.equal(assistant.parts[0]?.text, 'The final answer.')
    assert.deepEqual(assistant.metadata?.radiusTranscriptProjection, {
      version: 1,
      assistantTextMode: 'final-visible-segment',
    })
  })
})

test('turn history sync persists local visible transcript for overwritten turns', async () => {
  await withStore(async (store) => {
    const visibleMessages: BrowserShellChatTurnStartRequest['request']['messages'] = [
      { id: 'user-1', role: 'user', parts: [{ type: 'text', text: 'original question' }] },
      { id: 'assistant-1', role: 'assistant', parts: [{ type: 'text', text: 'original answer' }] },
      { id: 'user-2-edited', role: 'user', parts: [{ type: 'text', text: 'edited follow-up' }] },
    ]
    const started = request([
      { id: 'summary-1', role: 'system', parts: [{ type: 'text', text: 'provider summary' }] },
      { id: 'user-2-edited', role: 'user', parts: [{ type: 'text', text: 'edited follow-up' }] },
    ], {
      historyMessages: visibleMessages,
      restartPolicy: 'replace-active',
    })

    await persistChatTurnCompletedHistory(started, [
      event(1, 'message.completed', { itemId: 'message-1', text: 'replacement answer' }),
    ], { ok: true, reason: 'completed' }, store)

    const loaded = await store.load({
      scopeId: started.context.identity.scopeId,
      sessionId: started.context.identity.sessionId,
      persistenceRootPath: started.context.identity.persistenceRootPath,
    })
    assert.deepEqual(loaded.messages.map((message) => message.id), [
      'user-1',
      'assistant-1',
      'user-2-edited',
      'assistant-request-1',
    ])
    assert.equal(JSON.stringify(loaded.messages).includes('provider summary'), false)
    assert.equal(JSON.stringify(loaded.messages).includes('replacement answer'), true)
  })
})
