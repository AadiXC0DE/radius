import assert from 'node:assert/strict'
import test from 'node:test'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { JSDOM } from 'jsdom'
import { useWorktreeDialogs } from '../../src/renderer/features/tabs/hooks/use-worktree-dialogs'
import type { BrowserShellDeleteWorktreeWithConfirmationResponse } from '../../src/shared/worktrees/contracts'

test('confirmed deletion closes the requested group for missing worktrees, but not other failures', async () => {
  const dom = new JSDOM('<div id="root"></div>')
  const globals = { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true }
  const originals = Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const)
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, value })
  let response: BrowserShellDeleteWorktreeWithConfirmationResponse = {
    success: false, error: 'Worktree was not found.', errorType: 'not-found',
  }
  const requests: unknown[] = []
  const closed: unknown[] = []
  Object.assign(dom.window, { browserShell: { worktrees: {
    onDeletionAccepted: () => () => {},
    onDeletionFinished: () => () => {},
    deleteWithConfirmation: async (request: unknown) => { requests.push(request); return response },
  } } })
  let api: ReturnType<typeof useWorktreeDialogs>
  function Harness() {
    api = useWorktreeDialogs({
      openWorkspaceTab: async () => null,
      onWorktreePreparing: () => {}, onWorktreeCreationFailed: () => {}, onWorktreeReady: () => {},
      onWorktreeDeleted: (groupId, rootPath) => { closed.push({ groupId, rootPath }) },
      projectsById: {
        project: { id: 'project', rootPath: '/gone', label: 'Gone', kind: 'worktree', workspaceId: 'gone-id', createdAt: 1, lastUsedAt: 1 },
      },
      tabExtrasById: {},
    })
    return null
  }
  const group = { id: 'stale-group', projectId: 'project', name: 'Gone', tabIds: [7], collapsed: false, createdAt: 1 }
  const root = createRoot(dom.window.document.getElementById('root')!)
  try {
    await act(async () => root.render(React.createElement(Harness)))
    await act(async () => { api.deleteWorktreeFromProjectGroup(group); api.deleteWorktreeFromProjectGroup(group) })
    assert.deepEqual(closed, [{ groupId: 'stale-group', rootPath: '/gone' }])
    assert.deepEqual(requests, [{ workspaceId: 'gone-id', rootPath: '/gone', label: 'Gone' }])

    for (const errorType of ['cancelled', 'not-managed', 'git-command-failed', 'activity-shutdown-failed'] as const) {
      response = { success: false, error: 'Deletion did not complete', errorType }
      await act(async () => api.deleteWorktreeFromProjectGroup(group))
      assert.equal(closed.length, 1, `${errorType} must keep the group open`)
    }
    response = { success: true, workspaceId: 'gone-id' }
    await act(async () => api.deleteWorktreeFromProjectGroup(group))
    assert.equal(closed.length, 1, 'accepted deletion delegates closure to main')
    assert.equal(requests.length, 6, 'the pending guard must be released after each result')
  } finally {
    await act(async () => root.unmount())
    dom.window.close()
    for (const [key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
})
