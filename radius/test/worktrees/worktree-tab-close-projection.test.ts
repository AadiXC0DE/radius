import assert from 'node:assert/strict'
import test from 'node:test'

import { closeWorktreeTabs } from '../../src/renderer/features/tabs/lib/close-worktree-tabs.ts'

const request = { operationId: 'operation', workspaceId: 'workspace', rootPath: '/tmp/worktree', tabIds: [1, 2] }

test('does not remove or hide anything before native close is acknowledged', async () => {
  let snapshot = { ids: [1, 2, 3], activeTabId: 1, revision: 1 }
  let release!: () => void
  const native = new Promise<void>((resolve) => { release = resolve })
  const commits: unknown[] = []
  const closing = closeWorktreeTabs(request, {
    snapshot: () => snapshot,
    close: async (tabIds) => { assert.deepEqual(tabIds, [1, 2]); await native },
    commit: (value, closed) => { commits.push({ value, closed }) },
  })
  assert.deepEqual(commits, [])
  snapshot = { ids: [3], activeTabId: 3, revision: 2 }
  release()
  await closing
  assert.deepEqual(commits, [{ value: snapshot, closed: [1, 2] }])
})

test('partial close commits only actual native survivors and reports failure for recovery', async () => {
  let snapshot = { ids: [1, 2, 3], activeTabId: 1, revision: 1 }
  const commits: unknown[] = []
  await assert.rejects(closeWorktreeTabs(request, {
    snapshot: () => snapshot,
    close: async () => { snapshot = { ids: [2, 3], activeTabId: 2, revision: 2 } },
    commit: (value, closed) => { commits.push({ value, closed }) },
  }), /left worktree tabs open/)
  assert.deepEqual(commits, [{ value: snapshot, closed: [1] }])
})

test('a throwing close still reconciles the latest native revision and focus', async () => {
  let snapshot = { ids: [1, 2, 3], activeTabId: 1, revision: 1 }
  const commits: unknown[] = []
  await assert.rejects(closeWorktreeTabs(request, {
    snapshot: () => snapshot,
    close: async () => {
      snapshot = { ids: [2, 3, 4], activeTabId: 4, revision: 4 }
      throw new Error('native failure')
    },
    commit: (value, closed) => { commits.push({ value, closed }) },
  }), /native failure/)
  assert.deepEqual(commits, [{ value: snapshot, closed: [1] }])
})

test('duplicate or reconciliation requests never close unrelated tabs', async () => {
  const snapshot = { ids: [3], activeTabId: 3 }
  let committed = false
  await closeWorktreeTabs(request, {
    snapshot: () => snapshot,
    close: async () => { assert.fail('already-closed tabs must not trigger native close') },
    commit: (value, closed) => {
      assert.equal(value, snapshot)
      assert.deepEqual(closed, [])
      committed = true
    },
  })
  assert.equal(committed, true)
})
