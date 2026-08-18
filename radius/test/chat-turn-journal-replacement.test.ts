import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import type { CanonicalRadiusAgentEvent } from '@inspector/chat-core'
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
