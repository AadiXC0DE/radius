import assert from 'node:assert/strict'
import test from 'node:test'

import { summarizeFileChange, type ChatTurnFileChangeRecord } from '../../src/main/lib/chat/chat-turn-journal.ts'
import {
  enumerateTurnDiff,
  readTurnDiffFiles,
  type TurnDiffDataSource,
} from '../../src/main/lib/project-git/turn-diff.ts'

function fileChange({
  conversationTurnId,
  projectPath,
  path,
  patch,
  seq = 1,
  status = 'modified',
  additions = 1,
  deletions = 1,
  toolId,
  snapshotScope,
}: {
  conversationTurnId: string
  projectPath: string
  path: string
  patch: string
  seq?: number
  status?: ChatTurnFileChangeRecord['status']
  additions?: number
  deletions?: number
  toolId?: string
  snapshotScope?: ChatTurnFileChangeRecord['snapshotScope']
}): ChatTurnFileChangeRecord {
  return {
    turnId: conversationTurnId,
    seq,
    eventId: `${conversationTurnId}:${seq}:${path}`,
    runId: `run:${conversationTurnId}`,
    projectPath,
    toolId: toolId ?? `tool:${seq}`,
    path,
    status,
    additions,
    deletions,
    patch,
    displayDiff: null,
    firstChangedLine: 1,
    ...(snapshotScope ? { snapshotScope } : {}),
    isBinary: false,
    createdAt: seq,
  }
}

function dataSource({
  owners,
  records,
  requestedProjects = [],
}: {
  owners: Record<string, string>
  records: ChatTurnFileChangeRecord[]
  requestedProjects?: string[]
}): TurnDiffDataSource {
  return {
    getConversationIdForTurn: (turnId) => owners[turnId] ?? null,
    getFileChangesForTurn: (turnId, projectPath) => {
      requestedProjects.push(projectPath)
      return records.filter((record) => record.turnId === turnId && record.projectPath === projectPath)
    },
  }
}

const PATCH_A = [
  'diff --git a/src/a.ts b/src/a.ts',
  '--- a/src/a.ts',
  '+++ b/src/a.ts',
  '@@ -1 +1 @@',
  '-old a',
  '+new a',
].join('\n')

const PATCH_B = [
  'diff --git a/src/b.ts b/src/b.ts',
  '--- a/src/b.ts',
  '+++ b/src/b.ts',
  '@@ -1 +1 @@',
  '-old b',
  '+new b',
].join('\n')

const DELETE_PATCH = [
  'diff --git a/test.md b/test.md',
  'deleted file mode 100644',
  '--- a/test.md',
  '+++ /dev/null',
  '@@ -1,2 +0,0 @@',
  '-# Test',
  '-Delete me',
].join('\n')

test('turn diff validates conversation ownership and reads only the requested project', async () => {
  const requestedProjects: string[] = []
  const source = dataSource({
    owners: { 'turn-1': 'conversation-a' },
    records: [
      fileChange({ conversationTurnId: 'turn-1', projectPath: '/project/a', path: 'src/a.ts', patch: PATCH_A }),
      fileChange({ conversationTurnId: 'turn-1', projectPath: '/project/b', path: 'src/b.ts', patch: PATCH_B }),
    ],
    requestedProjects,
  })

  const response = await enumerateTurnDiff('/project/a', 'conversation-a', 'turn-1', source)

  assert.equal(response.success, true)
  if (!response.success) return
  assert.equal(response.conversationId, 'conversation-a')
  assert.equal(response.turnId, 'turn-1')
  assert.deepEqual(response.files.map((file) => file.path), ['src/a.ts'])
  assert.deepEqual(requestedProjects, ['/project/a'])

  const bodies = await readTurnDiffFiles('/project/a', 'conversation-a', 'turn-1', [{
    path: 'src/a.ts',
    mode: 'branch',
    baseBlobOid: null,
    currentBlobOid: null,
  }], source)
  assert.equal(bodies.success, true)
  assert.equal(bodies.files[0]?.success, true)
  if (bodies.files[0]?.success) assert.equal(bodies.files[0].patch, PATCH_A)
})

test('turn diff rejects a turn owned by another conversation without reading file changes', async () => {
  const requestedProjects: string[] = []
  const source = dataSource({
    owners: { 'turn-1': 'conversation-a' },
    records: [
      fileChange({ conversationTurnId: 'turn-1', projectPath: '/project/a', path: 'src/a.ts', patch: PATCH_A }),
    ],
    requestedProjects,
  })

  const response = await enumerateTurnDiff('/project/a', 'conversation-b', 'turn-1', source)

  assert.equal(response.success, false)
  if (response.success) return
  assert.equal(response.errorType, 'turn-conversation-mismatch')
  assert.match(response.error, /different chat conversation/i)
  assert.deepEqual(requestedProjects, [])
})

test('turn diff remains pinned when the same conversation has a newer turn', async () => {
  const source = dataSource({
    owners: {
      'turn-1': 'conversation-a',
      'turn-2': 'conversation-a',
    },
    records: [
      fileChange({ conversationTurnId: 'turn-1', projectPath: '/project/a', path: 'src/a.ts', patch: PATCH_A }),
      fileChange({ conversationTurnId: 'turn-2', projectPath: '/project/a', path: 'src/b.ts', patch: PATCH_B }),
    ],
  })

  const original = await enumerateTurnDiff('/project/a', 'conversation-a', 'turn-1', source)
  const newer = await enumerateTurnDiff('/project/a', 'conversation-a', 'turn-2', source)

  assert.equal(original.success, true)
  assert.equal(newer.success, true)
  if (!original.success || !newer.success) return
  assert.deepEqual(original.files.map((file) => file.path), ['src/a.ts'])
  assert.deepEqual(newer.files.map((file) => file.path), ['src/b.ts'])
})

test('turn diff uses only the latest cumulative turn snapshot instead of summing snapshot history', async () => {
  const firstSnapshotPatch = PATCH_A.replace('+new a', '+first a')
  const finalSnapshotPatch = [
    'diff --git a/src/a.ts b/src/a.ts',
    '--- a/src/a.ts',
    '+++ b/src/a.ts',
    '@@ -1 +1,2 @@',
    '-old a',
    '+first a',
    '+final a',
  ].join('\n')
  const source = dataSource({
    owners: { 'turn-1': 'conversation-a' },
    records: [
      fileChange({
        conversationTurnId: 'turn-1',
        projectPath: '/project/a',
        path: 'src/a.ts',
        patch: PATCH_A,
        additions: 1,
        deletions: 1,
        seq: 1,
        toolId: 'item-tool',
        snapshotScope: 'item',
      }),
      fileChange({
        conversationTurnId: 'turn-1',
        projectPath: '/project/a',
        path: 'src/b.ts',
        patch: PATCH_B,
        additions: 1,
        deletions: 1,
        seq: 2,
        toolId: 'item-tool-2',
        snapshotScope: 'item',
      }),
      fileChange({
        conversationTurnId: 'turn-1',
        projectPath: '/project/a',
        path: 'src/a.ts',
        patch: firstSnapshotPatch,
        additions: 1,
        deletions: 1,
        seq: 3,
        toolId: 'exec-1',
        snapshotScope: 'turn',
      }),
      fileChange({
        conversationTurnId: 'turn-1',
        projectPath: '/project/a',
        path: 'src/a.ts',
        patch: finalSnapshotPatch,
        additions: 2,
        deletions: 1,
        seq: 4,
        toolId: 'exec-2',
        snapshotScope: 'turn',
      }),
    ],
  })

  const summary = await enumerateTurnDiff('/project/a', 'conversation-a', 'turn-1', source)
  assert.equal(summary.success, true)
  if (!summary.success) return
  assert.deepEqual(summary.files.map((file) => ({
    path: file.path,
    additions: file.additions,
    deletions: file.deletions,
  })), [{ path: 'src/a.ts', additions: 2, deletions: 1 }])

  const body = await readTurnDiffFiles('/project/a', 'conversation-a', 'turn-1', [{
    path: 'src/a.ts',
    mode: 'branch',
    baseBlobOid: null,
    currentBlobOid: null,
  }], source)
  assert.equal(body.files[0]?.success, true)
  if (body.files[0]?.success) assert.equal(body.files[0].patch, finalSnapshotPatch)
})

test('turn diff renders a terminal-driven deleted file from its captured patch', async () => {
  const source = dataSource({
    owners: { 'turn-delete': 'conversation-a' },
    records: [fileChange({
      conversationTurnId: 'turn-delete',
      projectPath: '/project/a',
      path: 'test.md',
      patch: DELETE_PATCH,
      status: 'deleted',
      additions: 0,
      deletions: 2,
    })],
  })

  const summary = await enumerateTurnDiff('/project/a', 'conversation-a', 'turn-delete', source)
  assert.equal(summary.success, true)
  if (!summary.success) return
  assert.deepEqual(summary.files.map((file) => ({
    path: file.path,
    status: file.status,
    additions: file.additions,
    deletions: file.deletions,
  })), [{ path: 'test.md', status: 'deleted', additions: 0, deletions: 2 }])

  const body = await readTurnDiffFiles('/project/a', 'conversation-a', 'turn-delete', [{
    path: 'test.md',
    mode: 'branch',
    baseBlobOid: null,
    currentBlobOid: null,
  }], source)
  assert.equal(body.files[0]?.success, true)
  if (body.files[0]?.success) assert.equal(body.files[0].patch, DELETE_PATCH)
})

test('turn diff prefers the worktree snapshot over a conflicting provider record', async () => {
  const source = dataSource({
    owners: { 'turn-delete': 'conversation-a' },
    records: [
      fileChange({
        conversationTurnId: 'turn-delete',
        projectPath: '/project/a',
        path: 'test.md',
        patch: 'diff --git a/test.md b/test.md\nnew file mode 100644\n--- /dev/null\n+++ b/test.md\n+# Test',
        status: 'added',
        additions: 1,
        deletions: 0,
        seq: 1,
        toolId: 'provider-tool',
      }),
      fileChange({
        conversationTurnId: 'turn-delete',
        projectPath: '/project/a',
        path: 'test.md',
        patch: DELETE_PATCH,
        status: 'deleted',
        additions: 0,
        deletions: 2,
        seq: 2,
        toolId: 'turn-worktree:turn-delete',
      }),
    ],
  })

  const summary = await enumerateTurnDiff('/project/a', 'conversation-a', 'turn-delete', source)
  assert.equal(summary.success, true)
  if (!summary.success) return
  assert.deepEqual(summary.files.map((file) => ({
    path: file.path,
    status: file.status,
    additions: file.additions,
    deletions: file.deletions,
  })), [{ path: 'test.md', status: 'deleted', additions: 0, deletions: 2 }])

  const body = await readTurnDiffFiles('/project/a', 'conversation-a', 'turn-delete', [{
    path: 'test.md',
    mode: 'branch',
    baseBlobOid: null,
    currentBlobOid: null,
  }], source)
  assert.equal(body.files[0]?.success, true)
  if (body.files[0]?.success) assert.equal(body.files[0].patch, DELETE_PATCH)
})

test('turn diff reports an unknown persisted turn explicitly', async () => {
  const source = dataSource({ owners: {}, records: [] })
  const response = await enumerateTurnDiff('/project/a', 'conversation-a', 'missing-turn', source)

  assert.equal(response.success, false)
  if (response.success) return
  assert.equal(response.errorType, 'turn-not-found')
})

test('turn diff file list from patch-free summaries matches the content path', async () => {
  const unicodePatch = PATCH_B.replace('+new b', '+新しい b — ✓')
  const records = [
    // Two sections for one path: changedBytes counts the joining newline.
    fileChange({ conversationTurnId: 'turn-1', projectPath: '/project/a', path: 'src/a.ts', patch: PATCH_A, seq: 1 }),
    fileChange({ conversationTurnId: 'turn-1', projectPath: '/project/a', path: 'src/a.ts', patch: unicodePatch, seq: 2 }),
    // An identical re-report under the same tool is deduplicated by content.
    fileChange({ conversationTurnId: 'turn-1', projectPath: '/project/a', path: 'src/b.ts', patch: unicodePatch, seq: 3, toolId: 'tool:b' }),
    fileChange({ conversationTurnId: 'turn-1', projectPath: '/project/a', path: 'src/b.ts', patch: unicodePatch, seq: 4, toolId: 'tool:b' }),
  ]
  const content = dataSource({ owners: { 'turn-1': 'conversation-a' }, records })
  let contentReads = 0
  const summaries: TurnDiffDataSource = {
    getConversationIdForTurn: content.getConversationIdForTurn,
    getFileChangesForTurn: (turnId, projectPath) => {
      contentReads += 1
      return content.getFileChangesForTurn(turnId, projectPath)
    },
    getFileChangeSummariesForTurn: (turnId, projectPath) =>
      content.getFileChangesForTurn(turnId, projectPath).map((record) => summarizeFileChange(record)),
  }

  const expected = await enumerateTurnDiff('/project/a', 'conversation-a', 'turn-1', content)
  assert.equal(expected.success, true)
  if (!expected.success) return
  assert.equal(expected.files.find((file) => file.path === 'src/a.ts')?.changedBytes,
    Buffer.byteLength(`${PATCH_A}\n${unicodePatch}`, 'utf8'))
  assert.equal(expected.files.find((file) => file.path === 'src/b.ts')?.additions, 1)
  assert.deepEqual(await enumerateTurnDiff('/project/a', 'conversation-a', 'turn-1', summaries), expected)
  assert.equal(contentReads, 0, 'summaries never fall back while every file has a patch')

  // A display-diff-only record needs its text to synthesize a patch.
  const displayOnly = { ...fileChange({ conversationTurnId: 'turn-1', projectPath: '/project/a', path: 'src/c.ts', patch: '', seq: 5 }),
    patch: null, displayDiff: '1 -old c\n1 +new c' }
  records.push(displayOnly)
  const withDisplayOnly = await enumerateTurnDiff('/project/a', 'conversation-a', 'turn-1', content)
  assert.deepEqual(await enumerateTurnDiff('/project/a', 'conversation-a', 'turn-1', summaries), withDisplayOnly)
  assert.equal(contentReads, 1)
})
