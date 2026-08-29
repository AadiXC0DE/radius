import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import type { CanonicalRadiusAgentEvent, RadiusAgentEventKind } from '@inspector/chat-core'
import {
  openChatTurnJournal,
  type ChatTurnJournal,
} from '../src/main/lib/chat/chat-turn-journal.ts'
import {
  openAgentChatDatabase,
  type AgentChatDatabase,
} from '../src/main/lib/chat/chat-sqlite.ts'

function event(seq: number, kind: RadiusAgentEventKind, payload: Record<string, unknown> = {}): CanonicalRadiusAgentEvent {
  return {
    protocol: 'radius.agent.event' as const,
    version: 1 as const,
    eventId: `turn-1:${seq}`,
    conversationId: 'conversation-1',
    turnId: 'turn-1',
    seq,
    createdAt: seq,
    kind,
    source: 'pi' as const,
    runId: 'run-1',
    payload,
  }
}

async function withJournal(
  run: (journal: ChatTurnJournal, db: AgentChatDatabase) => void | Promise<void>,
): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'radius-chat-journal-'))
  try {
    const db = openAgentChatDatabase({ dbPath: join(dir, 'agent-chat.sqlite') })
    await run(openChatTurnJournal({ db, blobDir: join(dir, 'chat-blobs') }), db)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test('chat turn journal appends, dedupes, and replays after seq', async () => {
  await withJournal((journal) => {
    journal.createTurn({
      id: 'turn-1',
      conversationId: 'conversation-1',
      requestId: 'request-1',
      status: 'running',
      model: 'openai-codex/gpt-5.5',
      activeTurnIndex: 0,
      createdAt: 1,
    })

    const first = event(1, 'turn.started')
    const second = event(2, 'message.delta', { text: 'hi' })

    journal.appendEvents([first, second, second])
    assert.deepEqual(journal.getEventsAfter('turn-1', 0).map((event) => event.seq), [1, 2])
    assert.deepEqual(journal.getEventsAfter('turn-1', 1).map((event) => event.seq), [2])
  })
})

test('chat turn journal exposes terminal end payloads', async () => {
  await withJournal((journal) => {
    journal.createTurn({
      id: 'turn-1',
      conversationId: 'conversation-1',
      requestId: 'request-1',
      status: 'running',
      model: 'openai-codex/gpt-5.5',
      activeTurnIndex: 0,
      createdAt: 1,
    })

    assert.equal(journal.getEndPayload('turn-1'), undefined)
    journal.completeTurn('turn-1', 'failed', 'boom')
    assert.deepEqual(journal.getEndPayload('turn-1'), {
      ok: false,
      reason: 'error',
      message: 'boom',
    })
  })
})

test('chat turn journal includes cancelled turn duration in terminal end payloads', async () => {
  await withJournal((journal) => {
    journal.createTurn({
      id: 'turn-1',
      conversationId: 'conversation-1',
      requestId: 'request-1',
      status: 'running',
      model: 'openai-codex/gpt-5.5',
      activeTurnIndex: 0,
      createdAt: 1_000,
    })

    journal.completeTurn('turn-1', 'cancelled', undefined, 273_000)

    assert.deepEqual(journal.getEndPayload('turn-1'), {
      ok: false,
      reason: 'aborted',
      message: undefined,
      durationMs: 272_000,
    })
  })
})

test('chat turn journal hydrates conversation turns with canonical events', async () => {
  await withJournal((journal) => {
    journal.createTurn({
      id: 'turn-1',
      conversationId: 'conversation-1',
      requestId: 'request-1',
      status: 'running',
      model: 'openai-codex/gpt-5.5',
      activeTurnIndex: 0,
      createdAt: 1,
    })
    journal.createTurn({
      id: 'turn-2',
      conversationId: 'conversation-1',
      requestId: 'request-2',
      status: 'running',
      model: 'openai-codex/gpt-5.5',
      activeTurnIndex: 1,
      createdAt: 2,
    })

    journal.appendEvents([
      event(1, 'turn.started'),
      {
        ...event(1, 'turn.started'),
        eventId: 'turn-2:1',
        turnId: 'turn-2',
        runId: 'run-2',
        createdAt: 2,
      },
    ])
    journal.completeTurn('turn-2', 'completed')

    const turns = journal.getConversationTurns('conversation-1')
    assert.deepEqual(turns.map((turn) => turn.id), ['turn-1', 'turn-2'])
    assert.deepEqual(turns.map((turn) => turn.events.map((turnEvent) => turnEvent.turnId)), [
      ['turn-1'],
      ['turn-2'],
    ])
    assert.deepEqual(turns[1].end, {
      ok: true,
      reason: 'completed',
      message: undefined,
    })
  })
})

test('chat turn journal persists bounded events without raw Pi payload duplication', async () => {
  await withJournal((journal) => {
    journal.createTurn({
      id: 'turn-1',
      conversationId: 'conversation-1',
      requestId: 'request-1',
      status: 'running',
      model: 'openai-codex/gpt-5.5',
      activeTurnIndex: 0,
      createdAt: 1,
    })

    const fullContent = 'x'.repeat(240_000)
    const diff = [
      'diff --git a/Presentation.tsx b/Presentation.tsx',
      '--- a/Presentation.tsx',
      '+++ b/Presentation.tsx',
      '@@ -1,1 +1,1 @@',
      '-old',
      '+new',
    ].join('\n')
    const toolEvent: CanonicalRadiusAgentEvent = {
      ...event(1, 'tool.completed', {
        toolName: 'edit',
        result: {
          success: {
            path: 'Presentation.tsx',
            linesAdded: 1,
            linesRemoved: 1,
            details: {
              diff,
              beforeFullFileContent: fullContent,
              afterFullFileContent: fullContent,
            },
          },
        },
      }),
      parentId: 'tool-1',
      raw: {
        type: 'tool_execution_end',
        result: {
          success: {
            details: {
              diff,
              beforeFullFileContent: fullContent,
              afterFullFileContent: fullContent,
            },
          },
        },
      },
    }

    journal.appendEvents([toolEvent])
    journal.flushAll()

    const [persisted] = journal.getEventsAfter('turn-1', 0)
    assert.equal('raw' in persisted, false)
    const result = persisted.payload.result as { success: { details: Record<string, unknown> } }
    assert.equal(result.success.details.diff, diff)
    assert.deepEqual(result.success.details.beforeFullFileContent, {
      omitted: true,
      reason: 'full file content omitted from chat journal because a diff is available',
      originalLength: fullContent.length,
    })
    assert.deepEqual(result.success.details.afterFullFileContent, {
      omitted: true,
      reason: 'full file content omitted from chat journal because a diff is available',
      originalLength: fullContent.length,
    })
  })
})

test('chat turn journal indexes turn file changes from canonical patch events', async () => {
  await withJournal((journal) => {
    journal.createTurn({
      id: 'turn-1',
      conversationId: 'conversation-1',
      requestId: 'request-1',
      status: 'running',
      model: 'openai-codex/gpt-5.5',
      activeTurnIndex: 0,
      createdAt: 1,
    })

    const patch = [
      'diff --git a/src/app.ts b/src/app.ts',
      '--- a/src/app.ts',
      '+++ b/src/app.ts',
      '@@ -1 +1 @@',
      '-old',
      '+new',
    ].join('\n')

    journal.appendEvents([
      event(1, 'file.patch.updated', {
        projectPath: '/tmp/work',
        toolId: 'tool-1',
        file: {
          path: 'src/app.ts',
          kind: 'modified',
          additions: 1,
          deletions: 1,
          patch,
          displayDiff: '-1 old\n+1 new',
          firstChangedLine: 1,
        },
      }),
    ])

    assert.deepEqual(journal.getFileChangesForTurn('turn-1', '/tmp/other'), [])
    assert.deepEqual(journal.getFileChangesForTurn('turn-1', '/tmp/work'), [
      {
        turnId: 'turn-1',
        seq: 1,
        eventId: 'turn-1:1',
        runId: 'run-1',
        projectPath: '/tmp/work',
        toolId: 'tool-1',
        path: 'src/app.ts',
        status: 'modified',
        additions: 1,
        deletions: 1,
        patch,
        displayDiff: '-1 old\n+1 new',
        firstChangedLine: 1,
        snapshotScope: 'item',
        isBinary: false,
        createdAt: 1,
      },
    ])
  })
})

test('chat turn journal replaces cumulative turn snapshots and preserves the latest snapshot after reload', async () => {
  await withJournal((journal, db) => {
    journal.createTurn({
      id: 'turn-1',
      conversationId: 'conversation-1',
      requestId: 'request-1',
      status: 'running',
      model: 'openai-codex/gpt-5.5',
      activeTurnIndex: 0,
      createdAt: 1,
    })

    const firstPatch = [
      'diff --git a/src/app.ts b/src/app.ts',
      '--- a/src/app.ts',
      '+++ b/src/app.ts',
      '@@ -1 +1,2 @@',
      ' old',
      '+first',
    ].join('\n')
    const finalPatch = [
      'diff --git a/src/app.ts b/src/app.ts',
      '--- a/src/app.ts',
      '+++ b/src/app.ts',
      '@@ -1 +1,3 @@',
      ' old',
      '+first',
      '+second',
    ].join('\n')

    journal.appendEvents([
      event(1, 'file.patch.updated', {
        projectPath: '/tmp/work',
        toolId: 'exec-1',
        snapshotScope: 'turn',
        snapshotPaths: ['src/app.ts'],
        file: {
          path: 'src/app.ts',
          kind: 'modify',
          linesAdded: 1,
          linesRemoved: 0,
          patch: firstPatch,
        },
      }),
      event(2, 'file.patch.updated', {
        projectPath: '/tmp/work',
        toolId: 'exec-2',
        snapshotScope: 'turn',
        snapshotPaths: ['src/app.ts'],
        file: {
          path: 'src/app.ts',
          kind: 'modify',
          linesAdded: 2,
          linesRemoved: 0,
          patch: finalPatch,
        },
      }),
    ])
    journal.completeTurn('turn-1', 'completed')

    const reloaded = openChatTurnJournal({ db })
    assert.deepEqual(reloaded.getFileChangesForTurn('turn-1', '/tmp/work').map((change) => ({
      seq: change.seq,
      toolId: change.toolId,
      path: change.path,
      additions: change.additions,
      deletions: change.deletions,
      patch: change.patch,
      snapshotScope: change.snapshotScope,
    })), [{
      seq: 2,
      toolId: 'exec-2',
      path: 'src/app.ts',
      additions: 2,
      deletions: 0,
      patch: finalPatch,
      snapshotScope: 'turn',
    }])
  })
})

test('chat turn journal removes paths omitted from a newer cumulative turn snapshot', async () => {
  await withJournal((journal) => {
    journal.createTurn({
      id: 'turn-1',
      conversationId: 'conversation-1',
      requestId: 'request-1',
      status: 'running',
      model: 'openai-codex/gpt-5.5',
      activeTurnIndex: 0,
      createdAt: 1,
    })

    const snapshotPaths = ['src/app.ts', 'src/reverted.ts']
    journal.appendEvents([
      event(1, 'file.patch.updated', {
        projectPath: '/tmp/work',
        toolId: 'exec-1',
        snapshotScope: 'turn',
        snapshotPaths,
        file: { path: 'src/app.ts', kind: 'modify', linesAdded: 1, linesRemoved: 0, patch: 'patch-a-1' },
      }),
      event(2, 'file.patch.updated', {
        projectPath: '/tmp/work',
        toolId: 'exec-1',
        snapshotScope: 'turn',
        snapshotPaths,
        file: { path: 'src/reverted.ts', kind: 'modify', linesAdded: 1, linesRemoved: 0, patch: 'patch-b-1' },
      }),
      event(3, 'file.patch.updated', {
        projectPath: '/tmp/work',
        toolId: 'exec-2',
        snapshotScope: 'turn',
        snapshotPaths: ['src/app.ts'],
        file: { path: 'src/app.ts', kind: 'modify', linesAdded: 2, linesRemoved: 0, patch: 'patch-a-2' },
      }),
    ])

    assert.deepEqual(journal.getFileChangesForTurn('turn-1', '/tmp/work').map((change) => ({
      path: change.path,
      additions: change.additions,
      snapshotScope: change.snapshotScope,
    })), [{ path: 'src/app.ts', additions: 2, snapshotScope: 'turn' }])

    journal.appendEvents([
      event(4, 'file.patch.updated', {
        projectPath: '/tmp/work',
        toolId: 'exec-3',
        snapshotScope: 'turn',
        snapshotPaths: [],
        snapshotComplete: true,
        snapshotCleared: true,
      }),
    ])
    assert.deepEqual(journal.getFileChangesForTurn('turn-1', '/tmp/work'), [])
  })
})

test('chat turn journal complete final snapshot replaces item records and can represent a reverted turn', async () => {
  await withJournal((journal) => {
    journal.createTurn({
      id: 'turn-1',
      conversationId: 'conversation-1',
      requestId: 'request-1',
      status: 'running',
      model: 'openai/gpt-5.6-sol',
      activeTurnIndex: 0,
      createdAt: 1,
    })

    journal.appendEvents([
      event(1, 'file.patch.updated', {
        projectPath: '/tmp/work',
        toolId: 'write-1',
        snapshotScope: 'item',
        snapshotPaths: ['src/transient.ts'],
        file: {
          path: 'src/transient.ts',
          kind: 'modify',
          linesAdded: 1,
          linesRemoved: 0,
          patch: 'transient-patch',
        },
      }),
      event(2, 'file.patch.updated', {
        projectPath: '/tmp/work',
        toolId: 'turn-worktree:turn-1',
        snapshotScope: 'turn',
        snapshotPaths: ['src/final.ts'],
        snapshotComplete: true,
        file: {
          path: 'src/final.ts',
          kind: 'modify',
          linesAdded: 2,
          linesRemoved: 1,
          patch: 'final-patch',
        },
      }),
    ])

    assert.deepEqual(journal.getFileChangesForTurn('turn-1', '/tmp/work').map((change) => ({
      path: change.path,
      snapshotScope: change.snapshotScope,
    })), [{ path: 'src/final.ts', snapshotScope: 'turn' }])

    journal.appendEvents([
      event(3, 'file.patch.updated', {
        projectPath: '/tmp/work',
        toolId: 'turn-worktree:turn-1',
        snapshotScope: 'turn',
        snapshotPaths: [],
        snapshotComplete: true,
        snapshotCleared: true,
      }),
    ])
    assert.deepEqual(journal.getFileChangesForTurn('turn-1', '/tmp/work'), [])
  })
})

test('chat turn journal normalizes absolute canonical paths and patch headers to the project', async () => {
  await withJournal((journal) => {
    journal.createTurn({
      id: 'turn-1',
      conversationId: 'conversation-1',
      requestId: 'request-1',
      status: 'running',
      model: 'openai-codex/gpt-5.5',
      activeTurnIndex: 0,
      createdAt: 1,
    })

    journal.appendEvents([
      event(1, 'file.patch.updated', {
        projectPath: '/tmp/work',
        toolId: 'tool-1',
        file: {
          path: '/tmp/work/test.md',
          kind: 'delete',
          linesAdded: 0,
          linesRemoved: 1,
          patch: [
            'diff --git a/tmp/work/test.md b/tmp/work/test.md',
            'deleted file mode 100644',
            '--- a/tmp/work/test.md',
            '+++ /dev/null',
            '@@ -1 +0,0 @@',
            '-# Test',
          ].join('\n'),
        },
      }),
    ])

    const [change] = journal.getFileChangesForTurn('turn-1', '/tmp/work')
    assert.ok(change)
    assert.equal(change.path, 'test.md')
    assert.equal(change.status, 'deleted')
    assert.match(String(change.patch), /^diff --git a\/test\.md b\/test\.md/m)
    assert.match(String(change.patch), /^--- a\/test\.md$/m)
    assert.doesNotMatch(String(change.patch), /tmp\/work\/test\.md/)
  })
})

test('chat turn journal rejects absolute canonical paths outside the declared project', async () => {
  await withJournal((journal) => {
    journal.createTurn({
      id: 'turn-1',
      conversationId: 'conversation-1',
      requestId: 'request-1',
      status: 'running',
      model: 'openai-codex/gpt-5.5',
      activeTurnIndex: 0,
      createdAt: 1,
    })

    journal.appendEvents([
      event(1, 'file.patch.updated', {
        projectPath: '/tmp/work',
        toolId: 'tool-1',
        file: {
          path: '/Users/test/.agents/skills/ATTEMPTS.md',
          kind: 'modify',
          linesAdded: 3,
          linesRemoved: 1,
          patch: '@@ -1 +1,3 @@',
        },
      }),
      event(2, 'file.patch.updated', {
        projectPath: '/tmp/work',
        toolId: 'tool-1',
        file: {
          path: '/tmp/work/src/inside.ts',
          kind: 'modify',
          linesAdded: 2,
          linesRemoved: 0,
          patch: '@@ -0,0 +1,2 @@',
        },
      }),
    ])

    assert.deepEqual(journal.getFileChangesForTurn('turn-1', '/tmp/work').map((change) => change.path), [
      'src/inside.ts',
    ])
  })
})

test('chat turn journal rejects completed-tool file patches outside the declared project', async () => {
  await withJournal((journal) => {
    journal.createTurn({
      id: 'turn-1',
      conversationId: 'conversation-1',
      requestId: 'request-1',
      status: 'running',
      model: 'openai-codex/gpt-5.5',
      activeTurnIndex: 0,
      createdAt: 1,
    })

    journal.appendEvents([
      event(1, 'tool.completed', {
        projectPath: '/tmp/work',
        toolId: 'tool-1',
        toolName: 'CodexApplyPatch',
        label: 'Applying patch',
        args: {},
        result: {
          success: {
            path: '2 files',
            files: [
              {
                path: '/Users/test/.agents/skills/ATTEMPTS.md',
                kind: 'modify',
                patch: '@@ -1 +1,3 @@\n-old\n+new\n+lines',
                linesAdded: 2,
                linesRemoved: 1,
              },
              {
                path: '/tmp/work/src/inside.ts',
                kind: 'modify',
                patch: '@@ -1 +1 @@\n-old\n+new',
                linesAdded: 1,
                linesRemoved: 1,
              },
            ],
          },
        },
        tool: { kind: 'edit', protocol: 'native', isExploreLike: false },
      }),
    ])

    assert.deepEqual(journal.getFileChangesForTurn('turn-1', '/tmp/work').map((change) => ({
      path: change.path,
      additions: change.additions,
      deletions: change.deletions,
    })), [{ path: 'src/inside.ts', additions: 1, deletions: 1 }])
  })
})

test('chat turn journal backfills full-content new-file events without a patch', async () => {
  await withJournal((journal, db) => {
    journal.createTurn({
      id: 'turn-1',
      conversationId: 'conversation-1',
      requestId: 'request-1',
      status: 'running',
      model: 'openai-codex/gpt-5.5',
      activeTurnIndex: 0,
      createdAt: 1,
    })

    journal.appendEvents([
      event(1, 'tool.completed', {
        toolId: 'tool-1',
        toolName: 'CodexApplyPatch',
        label: 'Applying patch',
        args: { path: '/tmp/work/test.md' },
        result: {
          success: {
            path: '/tmp/work/test.md',
            kind: 'modify',
            afterFullFileContent: '# Test Markdown File\n\nCreated by Codex.\n',
            linesAdded: 3,
            linesRemoved: 0,
            newFile: true,
          },
        },
        tool: { kind: 'edit', protocol: 'native', isExploreLike: false },
      }),
      event(2, 'file.patch.updated', {
        projectPath: '/tmp/work',
        toolId: 'tool-1',
        file: {
          path: '/tmp/work/test.md',
          kind: 'modify',
          afterFullFileContent: '# Test Markdown File\n\nCreated by Codex.\n',
          linesAdded: 3,
          linesRemoved: 0,
          newFile: true,
        },
      }),
    ])

    db.prepare(`
      INSERT INTO turn_file_changes (
        turn_id, seq, event_id, run_id, project_path, tool_id, path, status,
        additions, deletions, patch, display_diff, first_changed_line, is_binary, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'turn-1',
      2,
      'turn-1:2',
      'run-1',
      '/tmp/work',
      'tool-1',
      'tmp/work/test.md',
      'modified',
      3,
      0,
      null,
      null,
      null,
      0,
      2,
    )

    const changes = journal.getFileChangesForTurn('turn-1', '/tmp/work')
    assert.equal(changes.length, 1)
    const [change] = changes
    assert.ok(change)
    assert.equal(change.path, 'test.md')
    assert.equal(change.status, 'added')
    assert.equal(change.additions, 3)
    assert.equal(change.deletions, 0)
    assert.match(String(change.patch), /new file mode 100644/)
    assert.match(String(change.patch), /diff --git a\/test\.md b\/test\.md/)
    assert.match(String(change.patch), /\+# Test Markdown File/)
  })
})

test('chat turn journal indexes completed write tool patches for Last-turn diffs', async () => {
  await withJournal((journal) => {
    journal.createTurn({
      id: 'turn-1',
      conversationId: 'conversation-1',
      requestId: 'request-1',
      status: 'running',
      model: 'openai-codex/gpt-5.5',
      activeTurnIndex: 0,
      createdAt: 1,
    })

    const patch = [
      'diff --git a/src/write.ts b/src/write.ts',
      '--- a/src/write.ts',
      '+++ b/src/write.ts',
      '@@ -1,1 +1,1 @@',
      '-old',
      '+new',
    ].join('\n')

    journal.appendEvents([
      event(1, 'tool.completed', {
        projectPath: '/tmp/work',
        toolId: 'write-1',
        toolName: 'write',
        label: 'write',
        args: { path: 'src/write.ts' },
        result: {
          success: {
            path: 'src/write.ts',
            content: [{ type: 'text', text: 'Successfully wrote 4 bytes to src/write.ts' }],
            details: {
              path: 'src/write.ts',
              kind: 'modify',
              patch,
              diff: patch,
              linesAdded: 1,
              linesRemoved: 1,
              firstChangedLine: 1,
            },
          },
        },
        tool: { kind: 'write', protocol: 'native', isExploreLike: false },
      }),
    ])

    assert.deepEqual(journal.getFileChangesForTurn('turn-1', '/tmp/work'), [
      {
        turnId: 'turn-1',
        seq: 1,
        eventId: 'turn-1:1',
        runId: 'run-1',
        projectPath: '/tmp/work',
        toolId: 'write-1',
        path: 'src/write.ts',
        status: 'modified',
        additions: 1,
        deletions: 1,
        patch,
        displayDiff: null,
        firstChangedLine: 1,
        isBinary: false,
        createdAt: 1,
      },
    ])
  })
})

test('chat turn journal backfills turn file changes from persisted completed edit tools', async () => {
  await withJournal((journal) => {
    journal.createTurn({
      id: 'turn-1',
      conversationId: 'conversation-1',
      requestId: 'request-1',
      status: 'running',
      model: 'openai-codex/gpt-5.5',
      activeTurnIndex: 0,
      createdAt: 1,
    })

    const patch = [
      '--- src/renderer/features/agents/components/agent-send-button.tsx',
      '+++ src/renderer/features/agents/components/agent-send-button.tsx',
      '@@ -219,2 +219,2 @@',
      '-old',
      '+new',
    ].join('\n')

    journal.appendEvents([
      event(1, 'tool.completed', {
        toolId: 'tool-1',
        toolName: 'edit',
        label: 'edit',
        result: {
          success: {
            content: [{
              type: 'text',
              text: 'Successfully replaced 1 block(s) in src/renderer/features/agents/components/agent-send-button.tsx.',
            }],
            details: {
              diff: '-219 old\n+219 new',
              patch,
              firstChangedLine: 219,
            },
          },
        },
        tool: { kind: 'edit', protocol: 'native', isExploreLike: false },
        kind: 'edit',
        protocol: 'native',
      }),
    ])

    assert.deepEqual(journal.getFileChangesForTurn('turn-1', '/tmp/work'), [
      {
        turnId: 'turn-1',
        seq: 1,
        eventId: 'turn-1:1',
        runId: 'run-1',
        projectPath: null,
        toolId: 'tool-1',
        path: 'src/renderer/features/agents/components/agent-send-button.tsx',
        status: 'modified',
        additions: 1,
        deletions: 1,
        patch,
        displayDiff: '-219 old\n+219 new',
        firstChangedLine: 219,
        isBinary: false,
        createdAt: 1,
      },
    ])
  })
})

test('chat turn journal synthesizes a patch for Claude-style edits carrying only before/after snippets', async () => {
  await withJournal((journal) => {
    journal.createTurn({
      id: 'turn-1',
      conversationId: 'conversation-1',
      requestId: 'request-1',
      status: 'running',
      model: 'claude-code/claude-fable-5',
      activeTurnIndex: 0,
      createdAt: 1,
    })

    journal.appendEvents([
      event(1, 'tool.completed', {
        projectPath: '/tmp/work',
        toolId: 'edit-1',
        toolName: 'Edit',
        label: 'Edited file',
        kind: 'edit',
        args: { file_path: '/tmp/work/src/app.ts', old_string: 'old line', new_string: 'new line' },
        result: {
          success: {
            path: '/tmp/work/src/app.ts',
            beforeFullFileContent: 'old line',
            afterFullFileContent: 'new line',
            linesAdded: 1,
            linesRemoved: 1,
            firstChangedLine: 42,
          },
        },
        tool: { kind: 'edit', protocol: 'native', isExploreLike: false },
      }),
    ])

    const [record] = journal.getFileChangesForTurn('turn-1', '/tmp/work')
    assert.ok(record)
    assert.equal(record.path, 'src/app.ts')
    assert.equal(record.status, 'modified')
    assert.equal(record.firstChangedLine, 42)
    assert.equal(record.patch, [
      'diff --git a/src/app.ts b/src/app.ts',
      '--- a/src/app.ts',
      '+++ b/src/app.ts',
      '@@ -42,1 +42,1 @@',
      '-old line',
      '+new line',
      '',
    ].join('\n'))
  })
})

test('chat turn journal synthesizes a patch for content-only file.patch.updated payloads', async () => {
  await withJournal((journal) => {
    journal.createTurn({
      id: 'turn-1',
      conversationId: 'conversation-1',
      requestId: 'request-1',
      status: 'running',
      model: 'openai-codex/gpt-5.5',
      activeTurnIndex: 0,
      createdAt: 1,
    })

    journal.appendEvents([
      event(1, 'file.patch.updated', {
        projectPath: '/tmp/work',
        toolId: 'apply-1',
        file: {
          path: 'src/new.ts',
          kind: 'add',
          afterFullFileContent: 'line one\nline two\n',
          linesAdded: 2,
          linesRemoved: 0,
          newFile: true,
        },
      }),
    ])

    const [record] = journal.getFileChangesForTurn('turn-1', '/tmp/work')
    assert.ok(record)
    assert.equal(record.path, 'src/new.ts')
    assert.equal(record.status, 'added')
    assert.equal(record.additions, 2)
    assert.equal(record.patch, [
      'diff --git a/src/new.ts b/src/new.ts',
      'new file mode 100644',
      '--- /dev/null',
      '+++ b/src/new.ts',
      '@@ -0,0 +1,2 @@',
      '+line one',
      '+line two',
      '',
    ].join('\n'))
  })
})

test('chat turn journal serializes circular and non-json payload values before sqlite binding', async () => {
  await withJournal((journal) => {
    journal.createTurn({
      id: 'turn-1',
      conversationId: 'conversation-1',
      requestId: 'request-1',
      status: 'running',
      model: 'openai-codex/gpt-5.5',
      activeTurnIndex: 0,
      createdAt: 1,
    })

    const circular: Record<string, unknown> = { label: 'cycle' }
    circular.self = circular
    circular.details = circular
    journal.appendEvents([
      event(1, 'tool.completed', {
        circular,
        bigint: 42n,
        fn: () => 'skip',
        symbol: Symbol('skip'),
      }),
    ])
    journal.flushAll()

    const [persisted] = journal.getEventsAfter('turn-1', 0)
    assert.deepEqual(persisted.payload.circular, {
      label: 'cycle',
      self: '[Circular]',
      details: '[Circular]',
    })
    assert.equal(persisted.payload.bigint, '42')
    assert.equal('fn' in persisted.payload, false)
    assert.equal('symbol' in persisted.payload, false)
  })
})

test('chat turn journal coerces malformed event metadata before sqlite binding', async () => {
  await withJournal((journal) => {
    const malformed = {
      ...event(1, 'message.delta', { text: 'hi' }),
      turnId: undefined,
      seq: Number.NaN,
      eventId: Symbol('event'),
      kind: undefined,
      createdAt: Number.POSITIVE_INFINITY,
    } as unknown as CanonicalRadiusAgentEvent

    journal.appendEvents([malformed])
    assert.doesNotThrow(() => journal.flushAll())

    const [persisted] = journal.getEventsAfter('unknown-turn', -1)
    assert.equal(persisted.turnId, 'unknown-turn')
    assert.equal(persisted.seq, 0)
    assert.equal(persisted.eventId, 'unknown-turn:0')
    assert.equal(persisted.kind, 'system.notice')
    assert.equal(Number.isFinite(persisted.createdAt), true)
    assert.deepEqual(persisted.payload, { text: 'hi' })
  })
})

test('chat turn journal files large images to blobs and hydrates refs', async () => {
  await withJournal((journal) => {
    journal.createTurn({
      id: 'turn-1',
      conversationId: 'conversation-1',
      requestId: 'request-1',
      status: 'running',
      model: 'openai-codex/gpt-5.5',
      activeTurnIndex: 0,
      createdAt: 1,
    })

    const bigBase64 = 'A'.repeat(20_000)
    journal.appendEvents([
      event(1, 'tool.completed', {
        result: { success: { content: [{ type: 'image', data: bigBase64, mimeType: 'image/png' }] } },
      }),
    ])
    journal.completeTurn('turn-1', 'completed')

    const turns = journal.getConversationTurns('conversation-1')
    const payload = turns[0].events[0].payload as {
      result: { success: { content: Array<{ data: unknown }> } }
    }
    const stored = payload.result.success.content[0].data
    // The base64 must NOT be stored inline anymore.
    assert.ok(typeof stored === 'string' && stored.startsWith('__INSPECTOR_IMG_REF__:'), `expected ref, got ${String(stored).slice(0, 30)}`)
    assert.ok(!stored.includes(bigBase64))

    // The ref resolves back to the original bytes via the blob store.
    const refId = stored.slice('__INSPECTOR_IMG_REF__:'.length)
    const blob = journal.readBlob(refId)
    assert.ok(blob)
    assert.equal(blob!.mimeType, 'image/png')
    assert.equal(blob!.base64, bigBase64)
  })
})

test('chat turn journal bounds hydration to the most-recent turns', async () => {
  await withJournal((journal) => {
    for (let index = 0; index < 5; index += 1) {
      journal.createTurn({
        id: `turn-${index}`,
        conversationId: 'conversation-1',
        requestId: `request-${index}`,
        status: 'completed',
        model: 'openai-codex/gpt-5.5',
        activeTurnIndex: index,
        createdAt: index + 1,
      })
      journal.appendEvents([
        { ...event(1, 'turn.started'), eventId: `turn-${index}:1`, turnId: `turn-${index}`, runId: `run-${index}`, createdAt: index + 1 },
      ])
    }

    assert.equal(journal.countConversationTurns('conversation-1'), 5)
    const recent = journal.getConversationTurns('conversation-1', { recentTurnLimit: 2 })
    assert.deepEqual(recent.map((turn) => turn.id), ['turn-3', 'turn-4'])
    const all = journal.getConversationTurns('conversation-1')
    assert.equal(all.length, 5)
  })
})
