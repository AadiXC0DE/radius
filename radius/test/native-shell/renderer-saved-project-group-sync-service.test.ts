import assert from 'node:assert/strict'
import test from 'node:test'

import {
  NativeBrowserShellTabsSource,
  type NativeBrowserShellTabsSourceSnapshot,
} from '../../src/renderer/features/native-shell/native-browser-shell-tabs-source.ts'
import {
  RendererSavedProjectGroupSyncService,
} from '../../src/renderer/features/tabs/runtime/renderer-saved-project-group-sync-service.ts'
import type { TabGroup } from '../../src/renderer/features/tabs/groups/tab-groups.ts'
import type {
  TabWorkspaceModel,
  WorkspaceSnapshot,
} from '../../src/renderer/features/tabs/workspace/tab-workspace-model.ts'
import type {
  BrowserShellSavedTabGroup,
  BrowserShellSavedTabGroupEnsureRequest,
} from '../../src/shared/tabs/saved-tab-groups.ts'

function projectGroup(overrides: Partial<TabGroup> = {}): TabGroup {
  return {
    id: 'project-chat:project-1',
    name: 'Project One',
    tabIds: [1],
    collapsed: false,
    kind: 'project-chat',
    managed: true,
    pinned: true,
    projectId: 'project-1',
    nativeGroupId: 9,
    ...overrides,
  }
}

function sourceSnapshot(groups: readonly TabGroup[]): NativeBrowserShellTabsSourceSnapshot {
  return {
    workspaceRevision: 1,
    nativeRevision: 2,
    nativeLayoutRevision: 3,
    tabs: [],
    tabGroups: groups,
    tabGroupSections: groups,
    tabSlots: [],
    splitLayout: { slots: [], activeSlotId: null, focusedCellId: null },
    activeTabId: null,
    ready: true,
  } as unknown as NativeBrowserShellTabsSourceSnapshot
}

function savedGroup(id: string): BrowserShellSavedTabGroup {
  return {
    id,
    localGroupId: 9,
    title: 'Project One',
    color: 'blue',
    pinned: true,
    shared: false,
    position: 0,
    createdAt: 1,
    updatedAt: 1,
    tabs: [],
  }
}

function workspaceHarness(groups: readonly TabGroup[]) {
  let latest = {
    workspaceRevision: 1,
    nativeRevision: 2,
    nativeLayoutRevision: 3,
    orderedTabIds: [1],
    displayTabIds: [1],
    statesById: new Map(),
    activeTabId: 1,
    groups: [...groups],
    sections: [...groups],
    splits: { slots: [], activeSlotId: null, focusedCellId: null },
    cause: null,
  } as WorkspaceSnapshot
  const folds: Array<{ groups: readonly TabGroup[]; cause: unknown }> = []
  const model = {
    getLatest: () => latest,
    foldWorkspaceChange: (
      containers: { groups?: readonly TabGroup[] },
      cause: unknown,
    ) => {
      if (!containers.groups) return
      folds.push({ groups: containers.groups, cause })
      latest = {
        ...latest,
        workspaceRevision: latest.workspaceRevision + 1,
        groups: [...containers.groups],
        sections: [...containers.groups],
      }
    },
  } as unknown as Pick<TabWorkspaceModel, 'foldWorkspaceChange' | 'getLatest'>
  return { folds, getLatest: () => latest, model }
}

async function flushPromises(): Promise<void> {
  await new Promise<void>((resolve) => setImmediate(resolve))
}

test('saved project groups synchronize through the workspace model and one native transaction', async () => {
  const group = projectGroup({ color: 'blue' })
  const source = new NativeBrowserShellTabsSource(sourceSnapshot([group]))
  const workspace = workspaceHarness([group])
  const requests: BrowserShellSavedTabGroupEnsureRequest[] = []
  const transactions: BrowserShellElectronWebContentsTabTransaction[] = []
  const service = new RendererSavedProjectGroupSyncService()
  const owner = {}

  service.bind(owner, {
    applyNativeTransaction: (transaction) => transactions.push(transaction),
    ensureSavedTabGroup: async (request) => {
      requests.push(request)
      return savedGroup('saved-project-1')
    },
    getLiveNativeGroupIds: () => [9],
    source,
    workspaceModel: workspace.model,
  })
  await flushPromises()

  assert.deepEqual(requests, [{
    projectId: 'project-1',
    title: 'Project One',
    color: 'blue',
    pinned: true,
    position: 0,
    localGroupId: 9,
  }])
  assert.equal(workspace.getLatest().groups[0]?.savedGroupId, 'saved-project-1')
  assert.deepEqual(workspace.folds[0]?.cause, {
    source: 'radius',
    label: 'saved-project-group.link',
  })
  assert.equal(transactions.length, 1)
  assert.equal(transactions[0]?.label, 'runtime.link-project-saved-tab-group')
  assert.deepEqual(transactions[0]?.operations.map((operation) => operation.type), [
    'updateTabGroup',
  ])

  source.publish(sourceSnapshot([{
    ...group,
    savedGroupId: 'saved-project-1',
  }]))
  await flushPromises()
  assert.equal(requests.length, 2)
  assert.equal(requests[1]?.id, 'saved-project-1')
  assert.equal(transactions.length, 1)
  assert.equal(service.release(owner), true)
})

test('saved project group synchronization fences stale async replies', async () => {
  const initialGroup = projectGroup()
  const replacementGroup = projectGroup({ nativeGroupId: 10, name: 'Replacement' })
  const source = new NativeBrowserShellTabsSource(sourceSnapshot([initialGroup]))
  const workspace = workspaceHarness([replacementGroup])
  const pending: Array<(group: BrowserShellSavedTabGroup | null) => void> = []
  const transactions: BrowserShellElectronWebContentsTabTransaction[] = []
  const service = new RendererSavedProjectGroupSyncService()
  const owner = {}

  service.bind(owner, {
    applyNativeTransaction: (transaction) => transactions.push(transaction),
    ensureSavedTabGroup: () => new Promise((resolve) => pending.push(resolve)),
    getLiveNativeGroupIds: () => [9, 10],
    source,
    workspaceModel: workspace.model,
  })
  source.publish(sourceSnapshot([replacementGroup]))
  assert.equal(pending.length, 2)

  pending[0]?.(savedGroup('stale-saved-group'))
  await flushPromises()
  assert.equal(workspace.folds.length, 0)
  assert.equal(transactions.length, 0)

  assert.equal(service.release(owner), true)
  pending[1]?.(savedGroup('released-saved-group'))
  await flushPromises()
  assert.equal(workspace.folds.length, 0)
  assert.equal(transactions.length, 0)
})

test('saved project group synchronization persists empty groups without inventing native identity', async () => {
  const group = projectGroup({ nativeGroupId: undefined, tabIds: [], pinned: false })
  const source = new NativeBrowserShellTabsSource(sourceSnapshot([group]))
  const workspace = workspaceHarness([group])
  const requests: BrowserShellSavedTabGroupEnsureRequest[] = []
  const transactions: BrowserShellElectronWebContentsTabTransaction[] = []
  const service = new RendererSavedProjectGroupSyncService()
  const owner = {}

  service.bind(owner, {
    applyNativeTransaction: (transaction) => transactions.push(transaction),
    ensureSavedTabGroup: async (request) => {
      requests.push(request)
      return savedGroup('saved-empty-project')
    },
    getLiveNativeGroupIds: () => [],
    source,
    workspaceModel: workspace.model,
  })
  await flushPromises()

  assert.equal(requests[0]?.localGroupId, null)
  assert.equal(workspace.getLatest().groups[0]?.savedGroupId, 'saved-empty-project')
  assert.deepEqual(transactions, [])
  assert.equal(service.release(owner), true)
})
