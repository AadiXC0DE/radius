import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import type { CanonicalRadiusAgentEvent } from '@inspector/chat-core'
import type { BrowserShellChatTurnStartRequest } from '../src/shared/chat/contracts.ts'
import {
  countNonSteerUserMessages,
  resolveReplaceActiveTurnIndex,
} from '../src/main/lib/chat/chat-turn-index-assignment.ts'
import { openAgentChatDatabase } from '../src/main/lib/chat/chat-sqlite.ts'
import { SqliteChatTurnJournal } from '../src/main/lib/chat/chat-turn-journal.ts'

function event(turnId: string, runId: string, text: string): CanonicalRadiusAgentEvent {
  return {
    protocol: 'radius.agent.event',
    version: 1,
    eventId: `${turnId}:1`,
    conversationId: 'chat:conversation-1',
    turnId,
    seq: 1,
    createdAt: 1,
    kind: 'message.completed',
    source: 'pi',
    runId,
    payload: {
      itemId: `${turnId}:message`,
      text,
    },
  }
}

async function withJournal(run: (journal: SqliteChatTurnJournal) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'radius-chat-turn-journal-'))
  try {
    const db = openAgentChatDatabase({ dbPath: join(dir, 'agent-chat.sqlite') })
    await run(new SqliteChatTurnJournal(db))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test('resubmit replacement turns prune stale assistant journal turns', async () => {
  await withJournal(async (journal) => {
    journal.createTurn({
      id: 'turn-original',
      conversationId: 'chat:conversation-1',
      requestId: 'request-original',
      status: 'running',
      model: 'model',
      activeTurnIndex: 0,
      createdAt: 1,
    })
    journal.appendEvents([event('turn-original', 'run-original', 'FIRST-ALPHA')])
    journal.completeTurn('turn-original', 'completed', undefined, 2)

    journal.createTurn({
      id: 'turn-replacement',
      conversationId: 'chat:conversation-1',
      requestId: 'request-replacement',
      status: 'running',
      model: 'model',
      activeTurnIndex: 0,
      replaceFromTurnIndex: 0,
      createdAt: 3,
    })
    journal.appendEvents([event('turn-replacement', 'run-replacement', 'SECOND-BRAVO')])
    journal.completeTurn('turn-replacement', 'completed', undefined, 4)

    const turns = journal.getConversationTurns('chat:conversation-1')
    assert.deepEqual(turns.map((turn) => turn.id), ['turn-replacement'])
    assert.equal(turns[0]?.activeTurnIndex, 0)
    assert.equal(JSON.stringify(turns).includes('FIRST-ALPHA'), false)
    assert.equal(JSON.stringify(turns).includes('SECOND-BRAVO'), true)
  })
})

test('retry after compaction preserves earlier user and background replies', async () => {
  await withJournal(async (journal) => {
    const conversationId = 'chat:conversation-1'
    // User turns 0..4, background turn 5, latest unstamped user turn 6.
    for (let index = 0; index <= 6; index += 1) {
      const turnId = `turn-${index}`
      journal.createTurn({
        id: turnId,
        conversationId,
        requestId: index === 5 ? 'agent-init-background' : `request-${index}`,
        status: 'running',
        model: 'model',
        activeTurnIndex: index,
        createdAt: index,
      })
      journal.appendEvents([event(turnId, `run-${index}`, `REPLY-${index}`)])
      journal.completeTurn(turnId, 'completed', undefined, index + 1)
    }
    const historyMessages = Array.from({ length: 6 }, (_, index) => ({
      id: `user-${index}`, role: 'user', parts: [{ type: 'text', text: `message ${index}` }],
    }))
    const request = {
      request: {
        messages: [{ id: 'summary', role: 'system', parts: [{ type: 'text', text: 'Earlier messages summarized' }] }, historyMessages[5]],
        historyMessages,
        activeTurnIndex: 5,
        restartPolicy: 'replace-active',
      },
    } as unknown as BrowserShellChatTurnStartRequest
    const activeTurnIndex = resolveReplaceActiveTurnIndex({
      stamped: undefined,
      requested: request.request.activeTurnIndex ?? 0,
      latestUserTurnIndex: journal.maxUserActiveTurnIndex(conversationId),
      userMessageCount: countNonSteerUserMessages(request),
      userTurnCount: journal.countUserTurnIndexes(conversationId),
    })
    journal.createTurn({
      id: 'turn-retry', conversationId, requestId: 'request-retry',
      status: 'running', model: 'model', activeTurnIndex,
      replaceFromTurnIndex: activeTurnIndex, createdAt: 8,
    })

    const turns = journal.getConversationTurns(conversationId)
    assert.deepEqual(turns.map((turn) => turn.id), [
      'turn-0', 'turn-1', 'turn-2', 'turn-3', 'turn-4', 'turn-5', 'turn-retry',
    ])
    assert.equal(turns.at(-1)?.activeTurnIndex, 6)
    assert.ok(JSON.stringify(turns).includes('REPLY-5'), 'the earlier background reply survives')
    assert.equal(JSON.stringify(turns).includes('REPLY-6'), false, 'only the retried reply is removed')
  })
})
