import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { RendererProjectWorkspaceService, type RendererProjectWorkspaceContext, type RendererProjectWorkspaceHost } from '../../src/renderer/features/tabs/runtime/project-workspace-service'
import type { BrowserShellCreateWorktreeRequest, BrowserShellCreateWorktreeResponse, BrowserShellWorkspaceRecord, BrowserShellWorktreeCreationPreparedPayload } from '../../src/shared/worktrees/contracts'

test('retry preserves its existing tab, deduplicates clicks, and settles the latest prepared identity', async () => {
  const listeners = new Set<(payload: BrowserShellWorktreeCreationPreparedPayload) => void>()
  const requests: BrowserShellCreateWorktreeRequest[] = []
  let resolveCreation!: (response: BrowserShellCreateWorktreeResponse) => void
  let opened = 0, setupRuns = 0
  const failures: unknown[] = [], ready: unknown[] = [], preparing: unknown[] = []
  const service = new RendererProjectWorkspaceService(() => ({
    tabExtrasById: {},
    openWorkspaceTab: async () => { opened++; return { tabId: 99, groupId: 'new' } },
    onWorktreePreparing: (result, workspace) => { preparing.push({ result, workspace }) },
    onWorktreeCreationFailed: (result, workspace, failure) => { failures.push({ result, workspace, failure }) },
    onWorktreeReady: (result, workspace) => { ready.push({ result, workspace }) },
  } as RendererProjectWorkspaceContext), {
    onCreationPrepared: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    create: (request) => { requests.push(request); return new Promise((resolve) => { resolveCreation = resolve }) },
    runSetup: async () => { setupRuns++; return { success: true } },
  } as RendererProjectWorkspaceHost)
  const workspace: BrowserShellWorkspaceRecord = {
    id: 'failed', kind: 'worktree', rootPath: '/failed', sourceProjectPath: '/source', label: 'Source_2', createdAt: 1, updatedAt: 1, lastUsedAt: 1,
  }
  const result = { tabId: 7, groupId: 'existing-group' }
  const retry = () => service.createFromSource({ rootPath: '/source', label: 'Source' }, { promptForName: false, retryWorkspace: { result, workspace } })
  let pending = retry()
  assert.equal((await retry()).status, 'rejected')
  await setImmediate()
  assert.equal(requests.length, 1)
  assert.equal(requests[0].showErrorDialog, false)
  assert.equal(requests[0].autoLabel, true)
  const failure = { success: false as const, error: 'Source unavailable', errorType: 'invalid-source' as const }
  resolveCreation(failure)
  await pending
  assert.deepEqual(failures, [{ result, workspace, failure }])
  assert.equal(listeners.size, 0)
  pending = retry()
  await setImmediate()
  const replacement = { ...workspace, id: 'replacement', rootPath: '/replacement', label: 'Source_3' }
  for (const listener of listeners) {
    listener({ requestId: 'unrelated', workspace: replacement })
    listener({ requestId: requests[1].requestId!, workspace: replacement })
  }
  resolveCreation({ success: true, workspace: replacement })
  await pending
  assert.deepEqual(ready, [{ result, workspace: replacement }])
  assert.equal(preparing.length, 4)
  assert.equal(setupRuns, 1)
  pending = retry()
  await setImmediate()
  const failedReplacement = { ...replacement, id: 'failed-replacement', rootPath: '/failed-replacement' }
  for (const listener of listeners) listener({ requestId: requests[2].requestId!, workspace: failedReplacement })
  resolveCreation(failure)
  await pending
  assert.deepEqual(failures[1], { result, workspace: failedReplacement, failure })
  pending = retry()
  await setImmediate()
  resolveCreation(failure)
  await pending
  assert.equal(requests.length, 4)
  assert.equal(failures.length, 3)
  assert.equal(opened, 0, 'retry must never replace the tab that owns the draft')
  assert.equal(setupRuns, 1)
  assert.equal(listeners.size, 0)
})
