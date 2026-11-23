import assert from 'node:assert/strict'
import test from 'node:test'

import { TabAutomationAdapter } from '../../src/renderer/features/tabs/automation/tab-automation-adapter.ts'
import type { TabGroup } from '../../src/renderer/features/tabs/groups/tab-groups.ts'
import type { TabManager } from '../../src/renderer/features/tabs/runtime/tab-manager.ts'
import {
  parseProjectGitDiffPageUrl,
  parseTerminalPopoutPageUrl,
} from '../../src/shared/internal-pages/urls.ts'
import {
  EMPTY_WORKSPACE_SNAPSHOT,
  type TabWorkspaceModel,
  type WorkspaceSnapshot,
} from '../../src/renderer/features/tabs/workspace/tab-workspace-model.ts'

function snapshot(input: Partial<WorkspaceSnapshot> = {}): WorkspaceSnapshot {
  return {
    ...EMPTY_WORKSPACE_SNAPSHOT,
    workspaceRevision: 4,
    nativeRevision: 7,
    nativeLayoutRevision: 2,
    orderedTabIds: [12],
    displayTabIds: [12],
    activeTabId: 12,
    ...input,
  }
}

function managerStub(): TabManager {
  return {
    list: () => [],
    observedState: () => undefined,
  } as unknown as TabManager
}

function moveHarness() {
  const source = { id: 'source', name: 'Source', tabIds: [12, 13], collapsed: false, createdAt: 1, nativeGroupId: 1 } as TabGroup
  const target = { ...source, id: 'target', name: 'Target', tabIds: [14], nativeGroupId: 2 }
  let current = snapshot({
    orderedTabIds: [12, 13, 14], displayTabIds: [12, 13, 14], groups: [source, target],
    splits: { activeSlotId: 'pair', focusedCellId: 'a', slots: [{ id: 'pair', root: {
      kind: 'split', id: 'pair', axis: 'horizontal', children: [
        { kind: 'leaf', id: 'a', tabId: 12 }, { kind: 'leaf', id: 'b', tabId: 13 },
      ],
    } }] },
  })
  const calls: unknown[][] = []
  let reject = false
  const adapter = new TabAutomationAdapter({
    manager: managerStub(), navigate: async () => {}, openTab: async () => null,
    moveToSpace: async (...args) => {
      calls.push(['space', ...args])
      if (reject) throw new Error('destination rejected')
    },
    workspaceModel: {
      getLatest: () => current,
      addTabToGroup: (...args: unknown[]) => {
        calls.push(['group', ...args])
        if (reject) return false
        current = { ...current, groups: [{ ...target, tabIds: [12, 13, 14] }], workspaceRevision: 5 }
        return { groupTabIds: [12, 13] }
      },
      ungroupTab: (...args: unknown[]) => {
        calls.push(['ungroup', ...args])
        if (reject) return null
        current = { ...current, groups: [target], workspaceRevision: 5 }
        return { groups: current.groups }
      },
    } as unknown as TabWorkspaceModel,
  })
  return { adapter, calls, reject: () => { reject = true } }
}

test('tab move joins the requested group at an index with a native revision fence and split receipt', async () => {
  const { adapter, calls } = moveHarness()
  const result = await adapter.execute({ resource: 'tab', verb: 'move', subject: 'tab_12', options: { groupId: 'group_target', index: 0, ifWorkspaceRevision: 4 } }) as Record<string, unknown>
  assert.deepEqual(calls, [['group', 12, 'target', 0, { expectedRevision: 7 }]])
  assert.deepEqual(result.movedTabIds, ['tab_12', 'tab_13'])
  assert.equal(result.groupId, 'group_target')
  assert.equal(result.workspaceRevision, 5)
  assert.equal(result.active, true)
})

test('tab move can ungroup a complete split and is idempotent when already ungrouped', async () => {
  const { adapter, calls } = moveHarness()
  const command = { resource: 'tab' as const, verb: 'move', subject: 'tab_12', options: { ungrouped: true } }
  const result = await adapter.execute(command) as Record<string, unknown>
  assert.deepEqual(calls, [['ungroup', 12, { expectedRevision: 7 }]])
  assert.deepEqual(result.movedTabIds, ['tab_12', 'tab_13'])
  assert.equal(result.groupId, null)
  await adapter.execute(command)
  assert.equal(calls.length, 1)
})

test('tabs and groups delegate Space moves with stable IDs and complete membership receipts', async () => {
  for (const resource of ['tab', 'group'] as const) {
    const { adapter, calls } = moveHarness()
    const result = await adapter.execute({ resource, verb: 'move', subject: resource === 'tab' ? 'tab_12' : 'group_source', options: { spaceId: 'work' } }) as Record<string, unknown>
    assert.deepEqual(calls, [['space', resource === 'tab' ? { tabId: 12 } : { groupId: 'source' }, 'work', 7]])
    assert.deepEqual(result.movedTabIds, ['tab_12', 'tab_13'])
    assert.equal(result.spaceId, 'work')
  }
})

test('invalid and stale move requests never mutate', async () => {
  for (const [options, code] of [
    [{ groupId: 'group_missing' }, 'GROUP_NOT_FOUND'],
    [{ groupId: 'group_target', index: 2 }, 'INVALID_REQUEST'],
    [{ groupId: 'group_target', index: -1 }, 'INVALID_REQUEST'],
    [{ groupId: 'group_target', spaceId: 'work' }, 'INVALID_REQUEST'],
    [{ groupId: 'group_target', ifWorkspaceRevision: 3 }, 'REVISION_CONFLICT'],
    [{ spaceId: 'work', ifWorkspaceRevision: 3 }, 'REVISION_CONFLICT'],
    [{}, 'INVALID_REQUEST'],
  ] as const) {
    const { adapter, calls } = moveHarness()
    await assert.rejects(adapter.execute({ resource: 'tab', verb: 'move', subject: 'tab_12', options }), { code })
    assert.deepEqual(calls, [])
  }
  const { adapter, calls } = moveHarness()
  await assert.rejects(adapter.execute({ resource: 'tab', verb: 'move', subject: 'tab_999', options: { spaceId: 'work' } }), { code: 'TAB_NOT_FOUND' })
  assert.deepEqual(calls, [])
})

test('failed native group, ungroup, and Space transfers never return success', async () => {
  for (const options of [{ groupId: 'group_target' }, { ungrouped: true }, { spaceId: 'work' }]) {
    const harness = moveHarness()
    harness.reject()
    await assert.rejects(harness.adapter.execute({ resource: 'tab', verb: 'move', subject: 'tab_12', options }))
    assert.equal(harness.calls.length, 1)
  }
})

test('group create seeds a named native group with the requested source tab', async () => {
  let current = snapshot()
  let createInput: { tabId: number; name?: string; expectedRevision?: number } | null = null
  const workspaceModel = {
    getLatest: () => current,
    getSnapshot: () => current,
    createGroup: (tabId: number, options: { name?: string; expectedRevision?: number }) => {
      createInput = { tabId, ...options }
      const group = {
        id: 'research',
        name: options.name ?? '',
        tabIds: [tabId],
        collapsed: false,
        createdAt: 1,
        nativeGroupId: 21,
      } as TabGroup
      current = snapshot({
        workspaceRevision: 5,
        nativeRevision: 8,
        groups: [group],
      })
      return { groupId: group.id, groups: current.groups }
    },
  } as unknown as TabWorkspaceModel
  const adapter = new TabAutomationAdapter({
    manager: managerStub(),
    navigate: async () => {},
    openTab: async () => null,
    workspaceModel,
  })

  const result = await adapter.execute({
    resource: 'group',
    verb: 'create',
    subject: 'Research task',
    options: { tabId: 'tab_12' },
  }) as Record<string, unknown>

  assert.deepEqual(createInput, {
    tabId: 12,
    name: 'Research task',
    expectedRevision: 7,
  })
  assert.equal(result.id, 'group_research')
  assert.equal(result.workspaceRevision, 5)
})

test('background tab open preserves the active tab and targets the existing native group', async () => {
  const group = {
    id: 'pinned-research',
    name: 'Research',
    tabIds: [12],
    collapsed: true,
    createdAt: 1,
    nativeGroupId: 31,
    pinned: true,
  } as TabGroup
  let current = snapshot({ groups: [group] })
  let openInput: { url: string; active: boolean; expectedRevision?: number; group?: number } | null = null
  const workspaceModel = {
    getLatest: () => current,
    getSnapshot: () => current,
  } as unknown as TabWorkspaceModel
  const adapter = new TabAutomationAdapter({
    manager: managerStub(),
    navigate: async () => {},
    openTab: async (url, options) => {
      openInput = { url, ...options }
      current = snapshot({
        workspaceRevision: 5,
        nativeRevision: 8,
        orderedTabIds: [12, 42],
        displayTabIds: [12, 42],
        activeTabId: 12,
        groups: [{ ...group, tabIds: [12, 42] }],
      })
      return 42
    },
    workspaceModel,
  })

  const result = await adapter.execute({
    resource: 'tab',
    verb: 'open',
    subject: 'https://example.com',
    options: { groupId: 'group_pinned-research', background: true },
  }) as Record<string, unknown>

  assert.deepEqual(openInput, {
    url: 'https://example.com',
    active: false,
    expectedRevision: 7,
    group: 31,
  })
  assert.equal(result.id, 'tab_42')
  assert.equal(current.activeTabId, 12)
  assert.equal(current.groups[0]?.pinned, true)
})

test('project-aware chat open delegates to the atomic project chat path', async () => {
  let current = snapshot()
  let openInput: Record<string, unknown> | null = null
  const workspaceModel = {
    getLatest: () => current,
    getSnapshot: () => current,
  } as unknown as TabWorkspaceModel
  const adapter = new TabAutomationAdapter({
    manager: managerStub(),
    navigate: async () => {},
    openTab: async () => assert.fail('generic tab open should not run for project chat'),
    openProjectChat: async (request) => {
      openInput = request as unknown as Record<string, unknown>
      current = snapshot({
        workspaceRevision: 5,
        nativeRevision: 8,
        orderedTabIds: [12, 42],
        displayTabIds: [12, 42],
        activeTabId: 42,
      })
      return 42
    },
    workspaceModel,
  })

  const result = await adapter.execute({
    resource: 'tab',
    verb: 'open',
    subject: 'radius://chat/',
    options: {
      projectPath: '/tmp/demo-worktree',
      ifWorkspaceRevision: 4,
    },
  }) as Record<string, unknown>

  assert.deepEqual(openInput, {
    active: true,
    expectedRevision: 7,
    keepAnchorActive: false,
    projectPath: '/tmp/demo-worktree',
  })
  assert.equal(result.id, 'tab_42')
  assert.equal(result.workspaceRevision, 5)
  assert.equal(result.nativeRevision, 8)
})

test('project-aware chat open rejects binding an existing conversation to another path', async () => {
  const current = snapshot()
  const workspaceModel = {
    getLatest: () => current,
    getSnapshot: () => current,
  } as unknown as TabWorkspaceModel
  const adapter = new TabAutomationAdapter({
    manager: managerStub(),
    navigate: async () => {},
    openTab: async () => null,
    openProjectChat: async () => assert.fail('project chat callback should not run'),
    workspaceModel,
  })

  await assert.rejects(
    adapter.execute({
      resource: 'tab',
      verb: 'open',
      subject: 'radius://chat/?id=existing-conversation',
      options: { projectPath: '/tmp/demo-worktree' },
    }),
    (error: unknown) => {
      assert.equal((error as { code?: string }).code, 'INVALID_REQUEST')
      assert.match((error as Error).message, /new radius:\/\/chat/)
      return true
    },
  )
})

test('bare terminal URL uses the explicit project path and split group context', async () => {
  const group = {
    id: 'worktree-demo',
    name: 'Demo',
    tabIds: [12],
    collapsed: false,
    createdAt: 1,
    nativeGroupId: 31,
  } as TabGroup
  let current = snapshot({ groups: [group] })
  let splitInput: {
    anchorTabId: number
    url: string
    options: {
      direction: BrowserShellElectronWebContentsTabSplitDirection
      activeTab: 'anchor' | 'created'
      expectedRevision?: number
      size?: number
    }
  } | null = null
  const manager = {
    list: () => [{
      id: 12,
      isDestroyed: false,
      metadata: {
        radius: {
          tabExtras: {
            projectPath: '/tmp/anchor-worktree',
            projectLabel: 'Anchor worktree',
          },
        },
      },
    }],
    observedState: () => undefined,
  } as unknown as TabManager
  const workspaceModel = {
    getLatest: () => current,
    getSnapshot: () => current,
    splitWithNewTab: (anchorTabId: number, url: string, options: {
      direction: BrowserShellElectronWebContentsTabSplitDirection
      activeTab: 'anchor' | 'created'
      expectedRevision?: number
      size?: number
    }) => {
      splitInput = { anchorTabId, url, options }
      current = snapshot({
        workspaceRevision: 5,
        nativeRevision: 8,
        orderedTabIds: [12, 42],
        displayTabIds: [12, 42],
        activeTabId: 42,
        groups: [{ ...group, tabIds: [12, 42] }],
      })
      return { tabId: 42, snapshot: current }
    },
  } as unknown as TabWorkspaceModel
  const adapter = new TabAutomationAdapter({
    manager,
    navigate: async () => {},
    openTab: async () => null,
    workspaceModel,
  })

  const result = await adapter.execute({
    resource: 'tab',
    verb: 'open',
    subject: 'radius://terminal',
    options: {
      anchorTabId: 'tab_12',
      direction: 'right',
      projectPath: '/tmp/explicit-worktree',
      size: 50,
    },
  }) as Record<string, unknown>

  assert.equal(splitInput?.anchorTabId, 12)
  assert.equal(splitInput?.options.direction, 'right')
  assert.equal(splitInput?.options.size, 50)
  const payload = parseTerminalPopoutPageUrl(splitInput?.url)
  assert.ok(payload)
  assert.equal(payload.scopeId, payload.conversationId)
  assert.match(payload.terminalInstanceId, /^terminal-/)
  assert.equal(payload.projectPath, '/tmp/explicit-worktree')
  assert.equal(payload.projectLabel, null)
  assert.equal(payload.allowHomeDirectory, true)
  assert.equal(payload.automationGroupId, 'group_worktree-demo')
  assert.equal(result.id, 'tab_42')
})

test('bare diffs URL uses the explicit project path instead of anchor metadata', async () => {
  const group = {
    id: 'worktree-demo',
    name: 'Demo',
    tabIds: [12],
    collapsed: false,
    createdAt: 1,
    nativeGroupId: 31,
  } as TabGroup
  let current = snapshot({ groups: [group] })
  let splitUrl = ''
  const manager = {
    list: () => [{
      id: 12,
      isDestroyed: false,
      metadata: {
        radius: {
          tabExtras: {
            projectPath: '/tmp/demo worktree',
            projectLabel: 'Demo worktree',
          },
        },
      },
    }],
    observedState: () => undefined,
  } as unknown as TabManager
  const workspaceModel = {
    getLatest: () => current,
    getSnapshot: () => current,
    splitWithNewTab: (_anchorTabId: number, url: string) => {
      splitUrl = url
      current = snapshot({
        workspaceRevision: 5,
        nativeRevision: 8,
        orderedTabIds: [12, 42],
        displayTabIds: [12, 42],
        activeTabId: 42,
        groups: [{ ...group, tabIds: [12, 42] }],
      })
      return { tabId: 42, snapshot: current }
    },
  } as unknown as TabWorkspaceModel
  const adapter = new TabAutomationAdapter({
    manager,
    navigate: async () => {},
    openTab: async () => null,
    workspaceModel,
  })

  const result = await adapter.execute({
    resource: 'tab',
    verb: 'open',
    subject: 'radius://diffs',
    options: {
      anchorTabId: 'tab_12',
      direction: 'right',
      keepAnchorActive: true,
      projectPath: '/tmp/explicit worktree',
    },
  }) as Record<string, unknown>

  const payload = parseProjectGitDiffPageUrl(splitUrl)
  assert.ok(payload)
  assert.equal(payload.projectPath, '/tmp/explicit worktree')
  assert.equal(payload.projectLabel, null)
  assert.equal(result.id, 'tab_42')
})

test('bare diffs URL requires an explicit project path', async () => {
  const current = snapshot()
  const workspaceModel = {
    getLatest: () => current,
    getSnapshot: () => current,
    splitWithNewTab: () => assert.fail('split should not run without --project-path'),
  } as unknown as TabWorkspaceModel
  const adapter = new TabAutomationAdapter({
    manager: managerStub(),
    navigate: async () => {},
    openTab: async () => null,
    workspaceModel,
  })

  await assert.rejects(
    adapter.execute({
      resource: 'tab',
      verb: 'open',
      subject: 'radius://diffs',
      options: { anchorTabId: 'tab_12', direction: 'right' },
    }),
    (error: unknown) => {
      assert.equal((error as { code?: string }).code, 'INVALID_REQUEST')
      assert.match((error as Error).message, /requires --project-path/)
      return true
    },
  )
})
