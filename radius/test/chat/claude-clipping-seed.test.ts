import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { seedClaudeClippingChat, CLAUDE_CLIPPING_CHAT_ID } from './fixtures/claude-clipping-seed.ts'
import { openAgentChatDatabase } from '../../src/main/lib/chat/chat-sqlite.ts'
import { openChatTurnJournal } from '../../src/main/lib/chat/chat-turn-journal.ts'
import { projectChatTurnForViewport } from '../../src/main/lib/chat/chat-turn-viewport-projection.ts'
import { SubagentStore } from '../../src/main/lib/chat/subagent-store.ts'

test('the synthetic clipping fixture hydrates through production persistence without modifying existing chats', async () => {
  const home = await mkdtemp(join(tmpdir(), 'radius-claude-clipping-seed-test-'))
  try {
    const seeded = await seedClaudeClippingChat(home)
    const db = openAgentChatDatabase({ dbPath: seeded.dbPath })
    const journal = openChatTurnJournal({ db, blobDir: join(home, 'state', 'chat-blobs') })
    const [turn] = journal.getConversationTurns(CLAUDE_CLIPPING_CHAT_ID)
    assert.equal(turn.status, 'completed')
    assert.equal(turn.events.length, 5)
    assert.equal(turn.events.filter(event => event.payload.toolName === 'WebFetch').length, 2)
    const projection = projectChatTurnForViewport(0, turn.events)
    const projected = JSON.stringify(projection.agentRuns)
    assert.match(projected, /ClaudeSubagentActivity/)
    assert.match(projected, /WebFetch/)
    assert.match(projected, /SYNTHETIC UI FIXTURE COMPLETE/)
    const children = new SubagentStore(join(home, 'state', 'codex-subagents')).read(CLAUDE_CLIPPING_CHAT_ID)
    assert.equal(children.agents.length, 1)
    assert.equal(children.agents[0].provider, 'claude-code')
    assert.equal(children.agents[0].status, 'completed')
    await assert.rejects(seedClaudeClippingChat(home), /Refusing to overwrite/)
    assert.equal(journal.getConversationTurns(CLAUDE_CLIPPING_CHAT_ID)[0].events.length, 5)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})
