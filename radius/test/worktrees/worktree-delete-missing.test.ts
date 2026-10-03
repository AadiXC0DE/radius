import assert from 'node:assert/strict'
import test from 'node:test'
import { RendererProjectWorkspaceService, type RendererProjectWorkspaceContext, type RendererProjectWorkspaceHost } from '../../src/renderer/features/tabs/runtime/project-workspace-service'
import type { BrowserShellDeleteWorktreeWithConfirmationResponse } from '../../src/shared/worktrees/contracts'

test('confirmed deletion closes only a missing worktree group; accepted deletion remains main-owned', async () => {
  let response: BrowserShellDeleteWorktreeWithConfirmationResponse = { success: false, error: 'Worktree was not found.', errorType: 'not-found' }
  const requests: unknown[] = [], closed: unknown[] = []
  const service = new RendererProjectWorkspaceService(() => ({
    projectsById: { project: { id: 'project', rootPath: '/gone', label: 'Gone', kind: 'worktree', workspaceId: 'gone-id', createdAt: 1, lastUsedAt: 1 } },
    onWorktreeDeleted: (groupId: string, rootPath: string) => { closed.push({ groupId, rootPath }) },
  } as RendererProjectWorkspaceContext), {
    deleteWithConfirmation: async (request) => { requests.push(request); return response },
  } as RendererProjectWorkspaceHost)
  const group = { id: 'stale-group', projectId: 'project', name: 'Gone', tabIds: [7], collapsed: false, createdAt: 1 }
  await Promise.all([service.deleteFromGroup(group), service.deleteFromGroup(group)])
  assert.deepEqual(closed, [{ groupId: 'stale-group', rootPath: '/gone' }])
  assert.deepEqual(requests, [{ workspaceId: 'gone-id', rootPath: '/gone', label: 'Gone' }])
  for (const errorType of ['cancelled', 'not-managed', 'git-command-failed', 'activity-shutdown-failed'] as const) {
    response = { success: false, error: 'Deletion did not complete', errorType }
    await service.deleteFromGroup(group)
    assert.equal(closed.length, 1, `${errorType} must keep the group open`)
  }
  response = { success: true, workspaceId: 'gone-id' }
  await service.deleteFromGroup(group)
  assert.equal(closed.length, 1)
  assert.equal(requests.length, 6, 'the pending guard is released after every result')
})
