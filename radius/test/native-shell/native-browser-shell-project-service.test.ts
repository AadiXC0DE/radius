import assert from 'node:assert/strict'
import test from 'node:test'

import {
  NativeBrowserShellProjectService,
  type NativeBrowserShellProjectActions,
  type NativeBrowserShellProjectHost,
} from '../../src/renderer/features/native-shell/native-browser-shell-project-service.ts'
import { NEWTAB_URL } from '../../src/shared/internal-pages/urls.ts'
import type { TabGroup } from '../../src/renderer/features/tabs/groups/tab-groups.ts'

function harness(
  pickResult:
    | Awaited<ReturnType<NativeBrowserShellProjectHost['chooseProject']>>
    | ReturnType<NativeBrowserShellProjectHost['chooseProject']>,
  tabId: number | null = 7,
) {
  const calls: string[] = []
  let groups: TabGroup[] = [{
    id: 'group-1',
    name: 'Project',
    tabIds: [1],
    collapsed: false,
    createdAt: 1,
  }]
  const actions = {
    addTab: async (url?: string) => {
      assert.equal(url, NEWTAB_URL, 'Folder selection must open chat directly, not the interactive tab selector')
      calls.push('add-tab')
      return tabId
    },
    attachProjectToBrowserTabAndGroup: async (
      id: number,
      path: string,
      label?: string,
      options?: { workspaceKind?: 'project' | 'worktree' },
    ) => {
      calls.push(`attach:${id}:${path}:${label}:${options?.workspaceKind}`)
      return {
        status: 'completed',
        value: {
          acceptedLayoutRevision: 1,
          acceptedRevision: 2,
          groupId: 'group-1',
          tabId: id,
        },
      } as const
    },
    createWorktreeFromProjectGroup: async (group: TabGroup) => {
      calls.push(`create-worktree:${group.id}`)
      return {
        status: 'completed',
        value: { workspaceId: 'workspace-1', tabId: 8, groupId: group.id, setupStarted: true },
      } as const
    },
    createWorktreeFromProjectSection: async (section: { rootPath: string }) => {
      calls.push(`create-section-worktree:${section.rootPath}`)
      return {
        status: 'completed',
        value: { workspaceId: 'workspace-2', tabId: 9, groupId: 'group-2', setupStarted: true },
      } as const
    },
    deleteWorktreeFromProjectGroup: async (group: TabGroup) => {
      calls.push(`delete-worktree:${group.id}`)
      return { status: 'completed', value: undefined } as const
    },
    get tabGroups() { return groups },
  } as NativeBrowserShellProjectActions
  const host: NativeBrowserShellProjectHost = {
    chooseProject: async () => Promise.resolve(pickResult),
    holdSidebar: () => {
      calls.push('hold')
      return () => calls.push('release')
    },
  }
  return {
    actions,
    calls,
    setGroups: (nextGroups: TabGroup[]) => { groups = nextGroups },
    service: new NativeBrowserShellProjectService(() => actions, host),
  }
}

test('project service opens chat directly without the tab selector, then attaches the selected project', async () => {
  const result = harness({ success: true, path: '/Users/dev/Radius/' })

  const command = await result.service.addProject()

  assert.deepEqual(command, {
    status: 'completed',
    value: { groupId: 'group-1', tabId: 7 },
  })
  // The sidebar never sees the ungrouped tab: it is held across both steps.
  assert.deepEqual(result.calls, [
    'hold',
    'add-tab',
    'attach:7:/Users/dev/Radius/:Radius:project',
    'release',
  ])
})

test('a project on another Mac is attached at the folder that stands for it here, under the name it came with', async () => {
  const result = harness({ success: true, path: '/Users/dev/.radius/remote-projects/mini/Users/dev/app', label: 'app (mini)' })

  await result.service.addProject()

  assert.deepEqual(result.calls, [
    'hold',
    'add-tab',
    'attach:7:/Users/dev/.radius/remote-projects/mini/Users/dev/app:app (mini):project',
    'release',
  ])
})

test('project service treats picker cancellation as a no-op', async () => {
  const result = harness({ success: false, path: null })

  const command = await result.service.addProject()

  assert.deepEqual(command, { status: 'cancelled' })
  assert.deepEqual(result.calls, [])
})

test('project service reports when the Electron-backed tab cannot be created', async () => {
  const result = harness({ success: true, path: '/Users/dev/Radius' }, null)

  assert.deepEqual(await result.service.addProject(), {
    status: 'rejected',
    message: 'A project tab could not be created.',
  })
  assert.deepEqual(result.calls, ['hold', 'add-tab', 'release'])
})

test('project service forwards worktree commands without owning project state', async () => {
  const result = harness({ success: false, path: null })
  const group = {
    id: 'group-1',
    name: 'Project',
    tabIds: [1],
    collapsed: false,
    createdAt: 1,
  } as TabGroup
  const section = {
    id: 'project:%2Frepo',
    title: 'Repo',
    groupIds: ['group-1'],
    rootPath: '/repo',
    collapsed: false,
  }

  await result.service.createWorktreeFromGroup(group.id)
  await result.service.createWorktreeInSection(section)
  await result.service.deleteWorktreeFromGroup(group.id)

  assert.deepEqual(result.calls, [
    'create-worktree:group-1',
    'create-section-worktree:/repo',
    'delete-worktree:group-1',
  ])
})

test('project service rejects stale group commands before invoking project commands', async () => {
  const result = harness({ success: false, path: null })
  result.setGroups([])

  assert.deepEqual(await result.service.createWorktreeFromGroup('group-1'), {
    status: 'rejected',
    message: 'The requested project group no longer exists.',
  })
  assert.deepEqual(await result.service.deleteWorktreeFromGroup('group-1'), {
    status: 'rejected',
    message: 'The requested worktree group no longer exists.',
  })
  assert.deepEqual(result.calls, [])
})

test('project service reports partial success when attachment fails after tab creation', async () => {
  const result = harness({ success: true, path: '/Users/dev/Radius' })
  result.actions.attachProjectToBrowserTabAndGroup = async (tabId) => ({
    status: 'completed',
    value: {
      acceptedLayoutRevision: 1,
      acceptedRevision: 2,
      groupId: 'group-1',
      tabId,
    },
    warning: 'attach failed',
  })

  assert.deepEqual(await result.service.addProject(), {
    status: 'completed',
    value: { groupId: 'group-1', tabId: 7 },
    warning: 'attach failed',
  })
  assert.deepEqual(result.calls, ['hold', 'add-tab', 'release'])
})

test('project service rejects overlapping native project commands', async () => {
  type PickResult = Awaited<ReturnType<NativeBrowserShellProjectHost['chooseProject']>>
  let resolvePick!: (result: PickResult) => void
  const pendingPick = new Promise<PickResult>((resolve) => {
    resolvePick = resolve
  })
  const result = harness(pendingPick)

  const firstCommand = result.service.addProject()
  await Promise.resolve()
  assert.deepEqual(await result.service.createWorktreeFromGroup('group-1'), {
    status: 'rejected',
    message: 'Adding a project is still in progress.',
  })

  resolvePick({ success: false, path: null })
  assert.deepEqual(await firstCommand, { status: 'cancelled' })
  assert.deepEqual(result.calls, [])
})

test('project service releases the sidebar hold when attachment throws', async () => {
  const result = harness({ success: true, path: '/Users/dev/Radius' })
  result.actions.attachProjectToBrowserTabAndGroup = async () => { throw new Error('native rejected') }

  assert.deepEqual(await result.service.addProject(), { status: 'rejected', message: 'native rejected' })
  assert.deepEqual(result.calls, ['hold', 'add-tab', 'release'])
  // The guard is free again afterwards.
  assert.equal((await result.service.createWorktreeFromGroup('group-1')).status, 'completed')
})
