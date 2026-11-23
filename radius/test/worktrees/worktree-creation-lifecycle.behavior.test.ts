import assert from 'node:assert/strict'
import test from 'node:test'

import type { TabGroup } from '../../src/renderer/features/tabs/groups/tab-groups.ts'
import type { BrowserTab } from '../../src/renderer/features/tabs/runtime/browser-tab-model.ts'
import {
  RendererProjectCommandService,
  type RendererProjectCommandContext,
} from '../../src/renderer/features/tabs/runtime/renderer-project-command-service.ts'
import type { RendererProjectWorkspaceHost } from '../../src/renderer/features/tabs/runtime/project-workspace-service.ts'
import { browserShellTabExtrasStore } from '../../src/renderer/features/tabs/state/tab-extras-store.ts'
import type {
  BrowserShellCreateWorktreeResponse,
  BrowserShellWorkspaceRecord,
} from '../../src/shared/worktrees/contracts.ts'

// Drives the real project command service, workspace service and lifecycle
// service through one worktree creation. Only the main-process host and the
// native tab engine are fakes; the test observes what the tab's surfaces see
// (tab extras and the native group name) and the order of engine commands.

const TAB_ID = 7

function preparedWorkspace(): BrowserShellWorkspaceRecord {
  return {
    id: 'workspace-2',
    kind: 'worktree',
    rootPath: '/repo/.worktrees/repo_2',
    label: 'repo_2',
    createdAt: 1,
    lastUsedAt: 1,
    updatedAt: 1,
    sourceProjectPath: '/repo',
  }
}

type Outcome = { success: true } | Extract<BrowserShellCreateWorktreeResponse, { success: false }>

function harness(outcome: Outcome) {
  browserShellTabExtrasStore.clear()
  const calls: string[] = []
  const statusesSeenDuringCreate: Array<string | undefined> = []
  const groupNames: string[] = []
  let prepared: Parameters<NonNullable<RendererProjectWorkspaceHost['onCreationPrepared']>>[0] | null = null
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

  const tabGroups: TabGroup[] = []
  const tabs: BrowserTab[] = []
  const live = new Set<number>()

  const host: RendererProjectWorkspaceHost = {
    onCreationPrepared: (listener) => {
      prepared = listener
      return () => { prepared = null }
    },
    create: async (request) => {
      calls.push('host-create')
      // Main prepares the checkout first; the tab opens while it finishes.
      prepared?.({ requestId: request.requestId ?? '', workspace: preparedWorkspace() } as Parameters<NonNullable<typeof prepared>>[0])
      for (let i = 0; i < 5; i += 1) await settle()
      statusesSeenDuringCreate.push(browserShellTabExtrasStore.getExtras(TAB_ID)?.worktreeStatus)
      return outcome.success ? { success: true, workspace: preparedWorkspace() } : outcome
    },
    createWithDialog: async () => ({ success: false, error: 'Unexpected dialog.' }),
    deleteWithConfirmation: async () => ({ success: true, workspaceId: 'workspace-2' }),
    list: async () => ({ success: true, worktrees: [] }),
    rename: async () => ({ success: true, workspace: preparedWorkspace() }),
    runSetup: async () => ({
      success: true,
      snapshot: { workspaceId: 'workspace-2', projectPath: '/repo/.worktrees/repo_2', status: 'running', output: '' },
    }),
  } as unknown as RendererProjectWorkspaceHost

  const context = {
    nativeRevision: 1,
    projectsById: {},
    tabExtrasById: {},
    tabGroups,
    tabs,
    createBackgroundTab: async () => {
      calls.push('create-tab')
      live.add(TAB_ID)
      tabs.push({ tabId: TAB_ID, pinned: false, metadata: {} } as BrowserTab)
      return TAB_ID
    },
    commitNativeAttachment: () => {
      calls.push('native-attach')
      tabGroups.push({ id: 'worktree-group', name: 'repo_2', tabIds: [TAB_ID], collapsed: false, createdAt: 1,
        kind: 'project-chat', managed: true, pinned: true } as TabGroup)
      return { groupId: 'worktree-group', nativeResult: { acceptedRevision: 2, acceptedLayoutRevision: 2 }, snapshot: {} }
    },
    commitNativeWorktreeRename: async (input: { name: string }) => {
      groupNames.push(input.name)
      return {}
    },
    deleteNativeTabGroup: async (groupId: string) => {
      calls.push(`delete-group:${groupId}`)
      tabGroups.splice(0, tabGroups.length)
      live.delete(TAB_ID)
    },
    getWebContentsById: (tabId: number | null | undefined) => (tabId != null && live.has(tabId) ? { id: tabId } : null),
    renameNativeTabGroup: () => true,
    setActiveTab: async (tabId: number) => { calls.push(`activate:${tabId}`) },
  } as unknown as RendererProjectCommandContext

  const service = new RendererProjectCommandService(
    host,
    { attach: () => calls.push('binding-attach'), rename: () => calls.push('binding-rename') },
    () => ({ preserveActiveStreamingChat: false, projectsById: {}, tabExtrasById: browserShellTabExtrasStore.getSnapshot() }),
    (tabId) => calls.push(`prepare:${tabId}`),
  )
  service.bind({}, () => context)
  return { service, calls, statusesSeenDuringCreate, groupNames, tabGroups }
}

test('a new worktree tab is reset before it joins its workspace group, then settles as ready', async () => {
  const h = harness({ success: true })

  const result = await h.service.createWorktreeFromProjectSection({ groupIds: [], rootPath: '/repo' })

  assert.equal(result.status, 'completed')
  // Stale chat state is cleared before the workspace extras attach.
  assert.ok(h.calls.indexOf('prepare:7') >= 0)
  assert.ok(h.calls.indexOf('prepare:7') < h.calls.indexOf('native-attach'))
  // Nothing claims the worktree is ready while main is still creating it.
  assert.notEqual(h.statusesSeenDuringCreate[0], 'ready')
  assert.equal(browserShellTabExtrasStore.getExtras(TAB_ID)?.worktreeStatus, 'ready')
  assert.equal(browserShellTabExtrasStore.getExtras(TAB_ID)?.workspaceId, 'workspace-2')
  assert.equal(browserShellTabExtrasStore.getExtras(TAB_ID)?.worktreeRetrying, false)
})

test('a failed worktree creation leaves the tab in a failed state carrying the error', async () => {
  const h = harness({ success: false, error: 'git worktree add failed', errorType: 'git-command-failed' } as Outcome)

  const result = await h.service.createWorktreeFromProjectSection({ groupIds: [], rootPath: '/repo' })

  assert.equal(result.status, 'rejected')
  assert.equal(browserShellTabExtrasStore.getExtras(TAB_ID)?.worktreeStatus, 'failed')
  assert.equal(browserShellTabExtrasStore.getExtras(TAB_ID)?.worktreeError, 'git worktree add failed')
  assert.equal(h.tabGroups.length, 1, 'the failed group stays so the user can retry or close it')
})

test('a cancelled worktree creation removes its optimistic group instead of marking it failed', async () => {
  const h = harness({ success: false, error: 'Cancelled', errorType: 'cancelled' } as Outcome)

  const result = await h.service.createWorktreeFromProjectSection({ groupIds: [], rootPath: '/repo' })

  assert.equal(result.status, 'cancelled')
  assert.ok(h.calls.includes('delete-group:worktree-group'))
  assert.notEqual(browserShellTabExtrasStore.getExtras(TAB_ID)?.worktreeStatus, 'failed')
})
