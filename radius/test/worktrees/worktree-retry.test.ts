import assert from 'node:assert/strict'
import test from 'node:test'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { JSDOM } from 'jsdom'
import { useWorktreeDialogs } from '../../src/renderer/features/tabs/hooks/use-worktree-dialogs'
import type { BrowserShellCreateWorktreeRequest, BrowserShellCreateWorktreeResponse, BrowserShellWorkspaceRecord, BrowserShellWorktreeCreationPreparedPayload } from '../../src/shared/worktrees/contracts'

test('retry keeps the existing tab, deduplicates clicks, and settles preflight failure or success', async () => {
  const dom = new JSDOM('<div id="root"></div>')
  const globals = { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true }
  const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const)
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, value })
  const listeners = new Set<(payload: BrowserShellWorktreeCreationPreparedPayload) => void>()
  const requests: BrowserShellCreateWorktreeRequest[] = []
  let resolveCreation: (response: BrowserShellCreateWorktreeResponse) => void = () => {}
  let opened = 0
  let setupRuns = 0
  const failures: unknown[] = []
  const ready: unknown[] = []
  const preparing: unknown[] = []
  Object.assign(dom.window, { browserShell: { worktrees: {
    onDeletionAccepted: () => () => {},
    onDeletionFinished: () => () => {},
    onCreationPrepared: (listener: (payload: BrowserShellWorktreeCreationPreparedPayload) => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    create: (request: BrowserShellCreateWorktreeRequest) => {
      requests.push(request)
      return new Promise<BrowserShellCreateWorktreeResponse>((resolve) => { resolveCreation = resolve })
    },
    runSetup: async () => { setupRuns += 1; return { success: true } },
  } } })
  let api: ReturnType<typeof useWorktreeDialogs>
  function Harness() {
    api = useWorktreeDialogs({
      openWorkspaceTab: async () => { opened += 1; return { tabId: 99, groupId: 'new' } },
      onWorktreePreparing: (result, workspace) => { preparing.push({ result, workspace }) },
      onWorktreeCreationFailed: (result, workspace, failure) => { failures.push({ result, workspace, failure }) },
      onWorktreeReady: (result, workspace) => { ready.push({ result, workspace }) },
      onWorktreeDeleted: () => {}, projectsById: {}, tabExtrasById: {},
    })
    return React.createElement('textarea', { defaultValue: 'Keep this draft' })
  }
  const workspace: BrowserShellWorkspaceRecord = {
    id: 'failed', kind: 'worktree', rootPath: '/failed', sourceProjectPath: '/source', label: 'Source_2',
    createdAt: 1, updatedAt: 1, lastUsedAt: 1,
  }
  const result = { tabId: 7, groupId: 'existing-group' }
  const retry = () => api.createWorktreeFromProjectSource({ rootPath: '/source', label: 'Source' }, {
    promptForName: false, retryWorkspace: { result, workspace },
  })
  const root = createRoot(dom.window.document.getElementById('root')!)
  try {
    await act(async () => root.render(React.createElement(Harness)))
    await act(async () => { retry(); retry() })
    assert.equal(requests.length, 1)
    assert.equal(requests[0].showErrorDialog, false)
    assert.equal(opened, 0)
    const failure = { success: false as const, error: 'Source unavailable', errorType: 'invalid-source' as const }
    await act(async () => resolveCreation(failure))
    assert.deepEqual(failures, [{ result, workspace, failure }])
    assert.equal(listeners.size, 0)

    await act(async () => retry())
    const replacement = { ...workspace, id: 'replacement', rootPath: '/replacement', label: 'Source_3' }
    await act(async () => {
      for (const listener of listeners) {
        listener({ requestId: 'unrelated', workspace: replacement })
        listener({ requestId: requests[1].requestId!, workspace: replacement })
      }
      resolveCreation({ success: true, workspace: replacement })
    })
    assert.equal(opened, 0)
    assert.deepEqual(ready, [{ result, workspace: replacement }])
    assert.equal(preparing.length, 4)
    assert.equal(setupRuns, 1)
    assert.equal(listeners.size, 0)
    assert.equal(dom.window.document.querySelector('textarea')?.value, 'Keep this draft')

    // A second Git failure must settle the replacement identity, not the old
    // failed checkout, and must release the retry guard for another attempt.
    await act(async () => retry())
    const failedReplacement = { ...replacement, id: 'failed-replacement', rootPath: '/failed-replacement' }
    await act(async () => {
      for (const listener of listeners) listener({ requestId: requests[2].requestId!, workspace: failedReplacement })
      resolveCreation(failure)
    })
    assert.deepEqual(failures[1], { result, workspace: failedReplacement, failure })
    assert.equal(listeners.size, 0)
    await act(async () => { retry(); resolveCreation(failure) })
    assert.equal(requests.length, 4)
    assert.equal(failures.length, 3)
    assert.equal(opened, 0)
    assert.equal(setupRuns, 1)
    assert.equal(dom.window.document.querySelector('textarea')?.value, 'Keep this draft')
  } finally {
    await act(async () => root.unmount())
    dom.window.close()
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
})
