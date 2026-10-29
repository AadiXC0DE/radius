import assert from 'node:assert/strict'
import test from 'node:test'

import type { ProjectRecord } from '../../src/renderer/features/chat/context/chat-conversations-state.ts'
import type { TabGroup } from '../../src/renderer/features/tabs/groups/tab-groups.ts'
import type { BrowserTab } from '../../src/renderer/features/tabs/runtime/browser-tab-model.ts'
import {
  RendererProjectWorkspaceService,
  type RendererProjectWorkspaceContext,
  type RendererProjectWorkspaceHost,
} from '../../src/renderer/features/tabs/runtime/project-workspace-service.ts'
import type { ProjectTabBindingPublisher } from '../../src/renderer/features/tabs/runtime/project-tab-binding-service.ts'
import type { BrowserShellWorkspaceRecord } from '../../src/shared/worktrees/contracts.ts'

function workspace(overrides: Partial<BrowserShellWorkspaceRecord> = {}): BrowserShellWorkspaceRecord {
  return {
    id: 'workspace-1',
    kind: 'worktree',
    rootPath: '/repo/.worktrees/repo_2',
    label: 'repo_2',
    createdAt: 1,
    lastUsedAt: 1,
    updatedAt: 1,
    sourceProjectPath: '/repo',
    ...overrides,
  }
}

test('remote recovery rebinds the prepared tab to the replacement checkout before ready and setup', async () => {
  let prepared: ((payload: { requestId: string; workspace: BrowserShellWorkspaceRecord }) => void) | undefined
  const events: string[] = []
  const replacement = workspace({ id: 'replacement', rootPath: '/repo/.worktrees/replacement' })
  const result = harness({
    host: {
      onCreationPrepared: listener => { prepared = listener; return () => { prepared = undefined } },
      createWithDialog: async request => {
        prepared?.({ requestId: request.requestId!, workspace: workspace() })
        prepared?.({ requestId: request.requestId!, workspace: replacement })
        return { success: true, workspace: replacement }
      },
      runSetup: async request => {
        events.push(`setup:${request.workspaceId}`)
        return { success: false, error: 'No setup configured' }
      },
    },
    context: {
      openWorkspaceTab: async created => { events.push(`open:${created.id}`); return { groupId: 'group-1', tabId: 7 } },
      onWorktreePreparing: async (_tab, created) => { events.push(`preparing:${created?.id}`) },
      onWorktreeReady: async (_tab, created) => { events.push(`ready:${created.id}`) },
    },
  })
  const response = await result.service.createFromSource({ rootPath: '/repo' })
  assert.equal(response.status, 'completed')
  assert.deepEqual(events, ['open:workspace-1', 'preparing:replacement', 'ready:replacement', 'setup:replacement'])
  assert.equal(prepared, undefined)
})

function project(overrides: Partial<ProjectRecord> = {}): ProjectRecord {
  return {
    id: 'project-1',
    rootPath: '/repo/.worktrees/repo_2',
    label: 'repo_2',
    kind: 'worktree',
    workspaceId: 'workspace-1',
    sourceProjectPath: '/repo',
    createdAt: 1,
    lastUsedAt: 1,
    ...overrides,
  }
}

function group(): TabGroup {
  return {
    id: 'group-1',
    name: 'repo_2',
    tabIds: [7],
    collapsed: false,
    createdAt: 1,
    projectId: 'project-1',
    workspaceKind: 'worktree',
  }
}

function harness(overrides: {
  bindings?: Partial<ProjectTabBindingPublisher>
  context?: Partial<RendererProjectWorkspaceContext>
  host?: Partial<RendererProjectWorkspaceHost>
} = {}) {
  const calls: string[] = []
  const createdWorkspace = workspace()
  const context: RendererProjectWorkspaceContext = {
    commitNativeWorktreeRename: async () => {
      calls.push('native-rename')
      return {
        groupId: 'group-1',
        nativeResult: { acceptedRevision: 10, acceptedLayoutRevision: 4 },
        snapshot: {},
      } as Awaited<ReturnType<RendererProjectWorkspaceContext['commitNativeWorktreeRename']>>
    },
    openWorkspaceTab: async () => {
      calls.push('open-tab')
      return { groupId: 'group-1', tabId: 7 }
    },
    onWorktreeDeleted: async () => {
      calls.push('close-group')
    },
    projectsById: { 'project-1': project() },
    tabExtrasById: { 4: { projectPath: '/already-open' } },
    tabGroups: [group()],
    tabs: [{
      tabId: 7,
      pinned: false,
      metadata: { radius: { tabExtras: { projectLabel: 'repo_2' } } },
    } as BrowserTab],
    ...overrides.context,
  }
  const host: RendererProjectWorkspaceHost = {
    create: async () => ({ success: true, workspace: createdWorkspace }),
    createWithDialog: async (request) => {
      calls.push(`create:${request.defaultLabel}:${request.protectedRootPaths?.join(',')}`)
      return { success: true, workspace: createdWorkspace }
    },
    deleteWithConfirmation: async () => ({ success: true, workspaceId: createdWorkspace.id }),
    list: async () => ({ success: true, worktrees: [] }),
    rename: async (request) => {
      calls.push(`durable-rename:${request.label}`)
      return { success: true, workspace: workspace({ label: request.label }) }
    },
    runSetup: async () => {
      calls.push('setup')
      return {
        success: true,
        snapshot: {
          workspaceId: createdWorkspace.id,
          projectPath: createdWorkspace.rootPath,
          status: 'running',
          output: '',
        },
      }
    },
    ...overrides.host,
  }
  const bindings: ProjectTabBindingPublisher = {
    attach: () => {},
    rename: () => {
      calls.push('binding-rename')
    },
    ...overrides.bindings,
  }
  return {
    bindings,
    calls,
    context,
    service: new RendererProjectWorkspaceService(() => context, host, bindings),
  }
}

test('project workspace service owns create lifecycle and observable pending state', async () => {
  const result = harness()
  const snapshots: Array<string | null> = []
  const unsubscribe = result.service.subscribe(() => {
    snapshots.push(result.service.getSnapshot().creatingWorktreeRootPath)
  })

  assert.deepEqual(await result.service.createFromSource({ rootPath: '/repo', label: 'repo' }), {
    status: 'completed',
    value: {
      workspaceId: 'workspace-1',
      tabId: 7,
      groupId: 'group-1',
      setupStarted: true,
    },
  })
  unsubscribe()

  assert.deepEqual(snapshots, ['/repo', null])
  assert.deepEqual(result.calls, [
    'create:repo_2:/repo,/already-open',
    'open-tab',
    'setup',
  ])
})

test('project workspace service distinguishes cancellation and partial success', async () => {
  const cancelled = harness({
    host: {
      createWithDialog: async () => ({
        success: false,
        error: 'Cancelled',
        errorType: 'cancelled',
      }),
    },
  })
  assert.deepEqual(
    await cancelled.service.createFromSource({ rootPath: '/repo' }),
    { status: 'cancelled' },
  )

  const partial = harness({
    context: { openWorkspaceTab: async () => null },
  })
  assert.deepEqual(await partial.service.createFromSource({ rootPath: '/repo' }), {
    status: 'completed',
    value: { workspaceId: 'workspace-1', setupStarted: false },
    warning: 'The worktree was created, but Radius could not open a tab for it.',
  })
})

test('project workspace service serializes native dialogs and delegates accepted deletion to main', async () => {
  let resolveCreate!: (value: ReturnType<typeof workspace>) => void
  const pendingWorkspace = new Promise<BrowserShellWorkspaceRecord>((resolve) => {
    resolveCreate = resolve
  })
  const result = harness({
    host: {
      createWithDialog: async () => ({ success: true, workspace: await pendingWorkspace }),
    },
  })

  const createCommand = result.service.createFromSource({ rootPath: '/repo' })
  await Promise.resolve()
  assert.deepEqual(await result.service.deleteFromGroup(group()), {
    status: 'rejected',
    message: 'Another worktree operation is already in progress.',
  })
  resolveCreate(workspace())
  await createCommand

  assert.deepEqual(await result.service.deleteFromGroup(group()), {
    status: 'completed',
    value: undefined,
  })
  assert.equal(result.calls.includes('close-group'), false)
})

test('confirmed deletion retires a stale group when its worktree is already missing', async () => {
  const result = harness({ host: {
    deleteWithConfirmation: async () => ({ success: false, error: 'Already removed', errorType: 'not-found' }),
  } })
  assert.equal((await result.service.deleteFromGroup(group())).status, 'completed')
  assert.deepEqual(result.calls, ['close-group'])
})

test('worktree rename commits durable state before one native metadata transaction', async () => {
  const result = harness({
    context: {
      tabExtrasById: {
        7: {
          projectPath: '/repo/.worktrees/repo_2',
          projectLabel: 'repo_2',
          workspaceId: 'workspace-1',
        },
      },
      commitNativeWorktreeRename: async (input) => {
        result.calls.push('native-rename')
        assert.equal(input.groupId, 'group-1')
        assert.equal(input.name, 'Renamed Worktree')
        assert.match(input.operationId, /^renderer\.worktree-rename:workspace-1:/)
        assert.equal(input.tabMetadata.length, 1)
        assert.equal(
          (input.tabMetadata[0]?.metadata as { radius?: { tabExtras?: { projectLabel?: string } } })
            .radius?.tabExtras?.projectLabel,
          'Renamed Worktree',
        )
        return {
          groupId: 'group-1',
          nativeResult: { acceptedRevision: 10, acceptedLayoutRevision: 4 },
          snapshot: {},
        } as Awaited<ReturnType<RendererProjectWorkspaceContext['commitNativeWorktreeRename']>>
      },
    },
    bindings: {
      rename: (tabIds, renamedWorkspace) => {
        result.calls.push('binding-rename')
        assert.deepEqual(tabIds, [7])
        assert.equal(renamedWorkspace.label, 'Renamed Worktree')
      },
    },
  })

  assert.deepEqual(await result.service.renameGroup(group(), ' Renamed Worktree '), {
    status: 'completed',
    value: {
      acceptedLayoutRevision: 4,
      acceptedRevision: 10,
      workspaceId: 'workspace-1',
      groupId: 'group-1',
      nativeCommitted: true,
      tabIds: [7],
    },
  })
  assert.deepEqual(result.calls.slice(-3), [
    'durable-rename:Renamed Worktree',
    'native-rename',
    'binding-rename',
  ])
})

for (const rejection of ['null', 'revision-conflict'] as const) {
  test(`worktree rename preserves durable success when the native transaction rejects with ${rejection}`, async () => {
    const result = harness({
      context: {
        commitNativeWorktreeRename: async () => {
          result.calls.push('native-rename')
          if (rejection === 'revision-conflict') throw Object.assign(new Error('revision moved'), { code: 'REVISION_CONFLICT' })
          return null
        },
      },
      bindings: {
        rename: () => {
          result.calls.push('binding-rename')
        },
      },
    })

    assert.deepEqual(await result.service.renameGroup(group(), 'Renamed Worktree'), {
      status: 'completed',
      value: {
        workspaceId: 'workspace-1',
        groupId: 'group-1',
        nativeCommitted: false,
        tabIds: [7],
      },
      warning: 'The worktree was renamed, but its native tab group could not be updated.',
    })
    assert.deepEqual(result.calls.slice(-2), ['durable-rename:Renamed Worktree', 'native-rename'])
    assert.equal(result.calls.includes('binding-rename'), false)
  })
}
