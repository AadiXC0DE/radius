import test from 'node:test'
import assert from 'node:assert/strict'

import {
  EMPTY_WORKSPACE_SNAPSHOT,
  TabWorkspaceModel,
  nativeGroupIdForRecordIdentity,
} from '../../src/renderer/features/tabs/workspace/tab-workspace-model'
import type { TabGroup } from '../../src/renderer/features/tabs/groups/tab-groups'
import type { TabSlotsState } from '../../src/renderer/features/tabs/lib/tab-slots'

function group(partial: Partial<TabGroup> & { id: string }): TabGroup {
  return {
    name: partial.id,
    tabIds: [],
    collapsed: false,
    createdAt: 1,
    ...partial,
  } as TabGroup
}

function singleTabSlots(tabIds: readonly number[], activeTabId = tabIds[0] ?? null): TabSlotsState {
  return {
    slots: tabIds.map((tabId) => ({
      id: `slot-${tabId}`,
      root: { kind: 'leaf', id: `cell-${tabId}`, tabId },
    })),
    activeSlotId: activeTabId === null ? null : `slot-${activeTabId}`,
    focusedCellId: activeTabId === null ? null : `cell-${activeTabId}`,
  }
}

function splitPairAndSingleSlots(
  splitTabIds: readonly [number, number],
  singleTabId: number,
  options: { splitFirst?: boolean } = {},
): TabSlotsState {
  const splitSlot = {
    id: `slot-split-${splitTabIds.join('-')}`,
    root: {
      kind: 'split' as const,
      id: `split-${splitTabIds.join('-')}`,
      axis: 'horizontal' as const,
      children: splitTabIds.map((tabId) => ({
        kind: 'leaf' as const,
        id: `cell-${tabId}`,
        tabId,
      })),
    },
  }
  const singleSlot = {
    id: `slot-${singleTabId}`,
    root: { kind: 'leaf' as const, id: `cell-${singleTabId}`, tabId: singleTabId },
  }
  return {
    slots: options.splitFirst === false
      ? [singleSlot, splitSlot]
      : [splitSlot, singleSlot],
    activeSlotId: splitSlot.id,
    focusedCellId: `cell-${splitTabIds[0]}`,
  }
}

test('workspace model starts at the empty snapshot with stable identity', () => {
  const model = new TabWorkspaceModel()
  assert.equal(model.getSnapshot(), EMPTY_WORKSPACE_SNAPSHOT)
  assert.equal(model.getSnapshot(), model.getSnapshot())
  assert.equal(model.getLatest(), EMPTY_WORKSPACE_SNAPSHOT)
})

test('native commits stage silently and publish coherently', () => {
  const model = new TabWorkspaceModel()
  const folded = model.foldNativeCommit({
    revision: 7,
    layoutRevision: 3,
    ids: [1, 2, 3],
    activeTabId: 2,
    cause: { source: 'native' },
  })
  assert.equal(folded, true)
  const staged = model.getLatest()
  assert.equal(staged.workspaceRevision, 1)
  assert.equal(staged.nativeRevision, 7)
  assert.equal(staged.nativeLayoutRevision, 3)
  assert.deepEqual(staged.orderedTabIds, [1, 2, 3])
  assert.equal(staged.activeTabId, 2)
  assert.equal(
    model.getSnapshot(),
    EMPTY_WORKSPACE_SNAPSHOT,
    'render snapshot must not move until publishCoherent',
  )
  model.publishCoherent()
  assert.equal(model.getSnapshot(), staged)
})

test('stale native commits are dropped, never patched', () => {
  const model = new TabWorkspaceModel()
  model.foldNativeCommit({ revision: 7, layoutRevision: 3, ids: [1, 2], activeTabId: 1 })
  const before = model.getLatest()
  assert.equal(
    model.foldNativeCommit({ revision: 6, layoutRevision: 9, ids: [9], activeTabId: 9 }),
    false,
  )
  assert.equal(
    model.foldNativeCommit({ revision: 7, layoutRevision: 2, ids: [9], activeTabId: 9 }),
    false,
  )
  assert.equal(model.getLatest(), before)
})

test('null active retains the previous active only while it is live', () => {
  const model = new TabWorkspaceModel()
  model.foldNativeCommit({ revision: 1, layoutRevision: 1, ids: [1, 2], activeTabId: 2 })
  model.foldNativeCommit({ revision: 2, layoutRevision: 1, ids: [1, 2, 3], activeTabId: null })
  assert.equal(model.getLatest().activeTabId, 2, 'unknown active keeps the live previous active')
  model.foldNativeCommit({ revision: 3, layoutRevision: 1, ids: [1, 3], activeTabId: null })
  assert.equal(
    model.getLatest().activeTabId,
    null,
    'a dead previous active resolves to unknown, never ids[0]',
  )
})

test('workspace-only changes mint a workspace revision with the native tuple unchanged', () => {
  const model = new TabWorkspaceModel()
  model.foldNativeCommit({ revision: 4, layoutRevision: 2, ids: [1], activeTabId: 1 })
  const nativeRevisionBefore = model.getLatest().nativeRevision
  const workspaceRevisionBefore = model.getLatest().workspaceRevision
  model.foldWorkspaceChange({
    groups: [group({ id: 'project-chat:p1', kind: 'project-chat', projectId: 'p1', pinned: true })],
  })
  const staged = model.getLatest()
  assert.equal(staged.workspaceRevision, workspaceRevisionBefore + 1)
  assert.equal(staged.nativeRevision, nativeRevisionBefore)
  assert.equal(staged.groups.length, 1)
})

test('sections apply Projects-above-Tabs ordering over pinned groups', () => {
  const model = new TabWorkspaceModel()
  const ordinaryPinned = group({ id: 'group-a', pinned: true, tabIds: [1] })
  const project = group({
    id: 'project-chat:p1',
    kind: 'project-chat',
    projectId: 'p1',
    pinned: true,
    tabIds: [2],
  })
  model.foldWorkspaceChange({ groups: [ordinaryPinned, project] })
  const sections = model.getLatest().sections
  assert.deepEqual(
    sections.map((entry) => entry.id),
    ['project-chat:p1', 'group-a'],
    'project groups occupy the pinned band before ordinary pinned groups',
  )
})

test('subscribers are notified per coherent publish, not per fold', () => {
  const model = new TabWorkspaceModel()
  const revisions: number[] = []
  const unsubscribe = model.subscribe((snapshot) => revisions.push(snapshot.workspaceRevision))
  model.foldNativeCommit({ revision: 1, layoutRevision: 1, ids: [1], activeTabId: 1 })
  model.foldWorkspaceChange({ groups: [] })
  assert.deepEqual(revisions, [], 'folds stage silently')
  model.publishCoherent()
  assert.deepEqual(revisions, [2], 'one publish covers both staged folds')
  model.publishCoherent()
  assert.deepEqual(revisions, [2], 'publishing without new folds is a no-op')
  unsubscribe()
  model.foldWorkspaceChange({ groups: [] })
  model.publishCoherent()
  assert.deepEqual(revisions, [2])
})

test('workspace folds auto-publish once per operation microtask', async () => {
  const model = new TabWorkspaceModel()
  const revisions: number[] = []
  model.subscribe((snapshot) => revisions.push(snapshot.workspaceRevision))

  model.foldNativeCommit({ revision: 1, layoutRevision: 1, ids: [1], activeTabId: 1 })
  model.foldWorkspaceChange({
    groups: [group({ id: 'project-chat:p1', kind: 'project-chat', projectId: 'p1', tabIds: [1] })],
  })

  assert.equal(model.getSnapshot(), EMPTY_WORKSPACE_SNAPSHOT)
  await Promise.resolve()
  assert.equal(model.getSnapshot(), model.getLatest())
  assert.deepEqual(revisions, [2], 'the native and workspace folds publish as one generation')
})

test('manual native publication accepts every revision but holds React subscribers until flush', async () => {
  const model = new TabWorkspaceModel()
  const revisions: number[] = []
  model.subscribe((snapshot) => revisions.push(snapshot.workspaceRevision))

  model.foldNativeCommit(
    { revision: 1, layoutRevision: 1, ids: [1], activeTabId: 1 },
    {},
    { publication: 'manual' },
  )
  model.foldNativeCommit(
    { revision: 2, layoutRevision: 2, ids: [1, 2], activeTabId: 1 },
    {},
    { publication: 'manual' },
  )

  assert.equal(model.getLatest().nativeRevision, 2, 'command truth advances immediately')
  assert.equal(model.isCoherentPublishDeferred(), true)
  await Promise.resolve()
  assert.equal(model.getSnapshot(), EMPTY_WORKSPACE_SNAPSHOT)
  assert.deepEqual(revisions, [], 'microtasks cannot leak an intermediate burst generation')

  model.publishCoherent()
  assert.equal(model.isCoherentPublishDeferred(), false)
  assert.equal(model.getSnapshot().nativeRevision, 2)
  assert.deepEqual(revisions, [2], 'one visual publication contains the newest accepted revision')
})

test('manual publication fences an already scheduled microtask until the visual owner flushes', async () => {
  const model = new TabWorkspaceModel()
  model.foldWorkspaceChange({ groups: [] })
  model.foldNativeCommit(
    { revision: 1, layoutRevision: 1, ids: [1], activeTabId: 1 },
    {},
    { publication: 'manual' },
  )

  await Promise.resolve()
  assert.equal(model.getSnapshot(), EMPTY_WORKSPACE_SNAPSHOT)
  assert.equal(model.getLatest().workspaceRevision, 2)

  model.publishCoherent()
  assert.equal(model.getSnapshot().workspaceRevision, 2)
})

test('display projection applies pinned band, Projects-first groups, then strip order', () => {
  const model = new TabWorkspaceModel()
  model.foldNativeCommit(
    {
      revision: 1,
      layoutRevision: 1,
      ids: [10, 20, 30, 40, 50],
      statesById: new Map([[40, { pinned: true }]]),
      activeTabId: 10,
    },
    {
      groups: [
        group({ id: 'group-a', pinned: true, tabIds: [30] }),
        group({
          id: 'project-chat:p1',
          kind: 'project-chat',
          projectId: 'p1',
          pinned: true,
          tabIds: [20],
        }),
      ],
    },
  )
  assert.deepEqual(
    model.getLatest().displayTabIds,
    [40, 20, 30, 10, 50],
    'pinned tab, then project group, then ordinary pinned group, then remaining strip order',
  )
})

test('display projection recomputes when a group fold changes membership', () => {
  const model = new TabWorkspaceModel()
  model.foldNativeCommit({
    revision: 1,
    layoutRevision: 1,
    ids: [1, 2, 3],
    activeTabId: 1,
  })
  assert.deepEqual(model.getLatest().displayTabIds, [1, 2, 3])
  model.foldWorkspaceChange({
    groups: [group({ id: 'group-a', pinned: true, tabIds: [3] })],
  })
  assert.deepEqual(
    model.getLatest().displayTabIds,
    [3, 1, 2],
    'pinned group block moves to the front of the display projection',
  )
})

test('display projection follows raw strip order when no policy applies', () => {
  const model = new TabWorkspaceModel()
  model.foldNativeCommit({
    revision: 1,
    layoutRevision: 1,
    ids: [5, 1, 4],
    activeTabId: 5,
  })
  assert.deepEqual(model.getLatest().displayTabIds, [5, 1, 4])
})

test('compact create delta at a pinned boundary updates display membership immediately', () => {
  const model = new TabWorkspaceModel()
  model.foldNativeCommit({
    revision: 7,
    layoutRevision: 3,
    ids: [1],
    statesById: new Map([[1, { pinned: true }]]),
    activeTabId: 1,
  })
  model.publishCoherent()

  assert.equal(model.foldNativeCommit({
    // Compact create ACKs precede the canonical revisioned snapshot. The
    // accepted order delta is still authoritative and may share its current
    // revision tuple until the full snapshot arrives.
    revision: 7,
    layoutRevision: 3,
    ids: [1, 2],
    statesById: new Map([
      [1, { pinned: true }],
      [2, { pinned: false }],
    ]),
    activeTabId: 2,
  }), true)
  assert.deepEqual(model.getLatest().displayTabIds, [1, 2])
  assert.equal(model.getLatest().activeTabId, 2)
})

test('renameGroup issues the native op for live groups and stages the rename', () => {
  const model = new TabWorkspaceModel()
  const transactions: Array<Record<string, unknown>> = []
  model.bindNativeCapabilities({
    applyTransaction: (transaction) => {
      transactions.push(transaction as unknown as Record<string, unknown>)
      return {
        acceptedRevision: 2,
        acceptedLayoutRevision: 1,
        snapshot: {},
        createdTabs: {},
        createdTabIds: {},
        groupIds: {},
      } as unknown as ReturnType<
        Parameters<TabWorkspaceModel['bindNativeCapabilities']>[0]['applyTransaction']
      >
    },
    resolveLiveNativeGroupId: () => 42,
  })
  model.foldWorkspaceChange({
    groups: [group({ id: 'group-a', name: 'Old Name', nativeGroupId: 42, tabIds: [1] })],
  })
  const revisionBefore = model.getLatest().workspaceRevision
  const nextGroups = model.renameGroup('group-a', ' New Name ')
  assert.ok(nextGroups)
  assert.equal(transactions.length, 1)
  const operation = (transactions[0].operations as Array<Record<string, unknown>>)[0]
  assert.equal(operation.type, 'updateTabGroup')
  assert.equal(operation.groupId, 42)
  assert.equal((operation.properties as { title: string }).title, 'New Name')
  const staged = model.getLatest()
  assert.equal(staged.groups, nextGroups, 'command stages exactly the groups it returns')
  assert.equal(staged.groups[0]?.name, 'New Name')
  assert.equal(staged.workspaceRevision, revisionBefore + 1)
  assert.deepEqual(staged.cause, { source: 'radius', label: 'workspace.rename-group' })
})

test('renameGroup skips the native op for detached groups', () => {
  const model = new TabWorkspaceModel()
  let applied = 0
  model.bindNativeCapabilities({
    applyTransaction: () => {
      applied += 1
      throw new Error('unexpected native transaction')
    },
    resolveLiveNativeGroupId: () => null,
  })
  model.foldWorkspaceChange({
    groups: [group({
      id: 'project-chat:p1',
      kind: 'project-chat',
      projectId: 'p1',
      name: 'Old Project',
      tabIds: [],
    })],
  })
  model.renameGroup('project-chat:p1', 'New Project')
  assert.equal(applied, 0)
  assert.equal(model.getLatest().groups[0]?.name, 'New Project')
})

test('worktree retry rebinds project metadata without replacing the native group or its tabs', () => {
  const model = new TabWorkspaceModel()
  let nativeMetadata: unknown
  model.bindNativeCapabilities({
    applyTransaction: (transaction) => {
      nativeMetadata = transaction.operations[0]
      return { acceptedRevision: 2, acceptedLayoutRevision: 1, snapshot: {}, createdTabs: {}, createdTabIds: {}, groupIds: {} } as never
    },
    resolveLiveNativeGroupId: () => 42,
  })
  model.foldWorkspaceChange({ groups: [group({
    id: 'failed-group', name: 'Failed', nativeGroupId: 42, tabIds: [1, 2],
    kind: 'project-chat', projectId: 'old-project', savedGroupId: 'old-saved', pinned: true,
  })] })
  model.renameGroup('failed-group', 'Project_3', { project: { projectId: 'new-project', workspaceKind: 'worktree' } })
  const rebound = model.getLatest().groups[0]
  assert.equal(rebound.id, 'failed-group')
  assert.equal(rebound.nativeGroupId, 42)
  assert.equal(rebound.projectId, 'new-project')
  assert.equal(rebound.savedGroupId, undefined)
  assert.deepEqual(rebound.tabIds, [1, 2])
  assert.equal(rebound.pinned, true)
  assert.match(JSON.stringify(nativeMetadata), /"projectId":"new-project"/)
  assert.doesNotMatch(JSON.stringify(nativeMetadata), /old-saved/)
})

test('renameGroup aborts without a workspace-only rename when the native op fails', () => {
  const model = new TabWorkspaceModel()
  model.bindNativeCapabilities({
    applyTransaction: () => {
      throw new Error('No such group')
    },
    resolveLiveNativeGroupId: () => 7,
  })
  model.foldWorkspaceChange({
    groups: [group({ id: 'group-a', name: 'Old', nativeGroupId: 7, tabIds: [1] })],
  })
  const before = model.getLatest()
  assert.equal(model.renameGroup('group-a', 'New'), null)
  assert.equal(model.getLatest(), before)
})

test('commitGroupRename writes group and tab metadata in one revision-fenced async transaction', async () => {
  const model = new TabWorkspaceModel()
  const transactions: BrowserShellElectronWebContentsTabTransaction[] = []
  const baseSnapshot = {
    revision: 8,
    layoutRevision: 3,
    ids: [1, 2],
    activeTabId: 1,
    states: [
      { id: 1, highlighted: true, groupId: 42, metadata: { label: 'Old' } },
      { id: 2, highlighted: false, groupId: 42, metadata: { label: 'Old' } },
    ],
    groups: [{
      id: 42,
      groupId: 42,
      index: 0,
      title: 'Old',
      collapsed: false,
      metadata: { radius: { group: { id: 'group-a', name: 'Old', createdAt: 1 } } },
    }],
    layout: singleTabSlots([1, 2], 1),
  } as BrowserShellElectronWebContentsCurrentWindowSnapshot
  model.foldNativeCommit({
    revision: 8,
    layoutRevision: 3,
    ids: [1, 2],
    statesById: new Map(baseSnapshot.states.map((state) => [state.id, state])),
    activeTabId: 1,
  }, {
    groups: [group({ id: 'group-a', name: 'Old', nativeGroupId: 42, tabIds: [1, 2] })],
    splits: singleTabSlots([1, 2], 1),
  })
  model.bindNativeCapabilities({
    applyTransaction: () => { throw new Error('unexpected sync transaction') },
    applyTransactionAsync: async (transaction) => {
      transactions.push(transaction)
      const updateOperation = transaction.operations.find((operation) =>
        operation.type === 'updateTabGroup')
      const metadata = updateOperation?.type === 'updateTabGroup'
        ? updateOperation.properties.metadata
        : undefined
      return {
        acceptedRevision: 9,
        acceptedLayoutRevision: 3,
        snapshot: {
          ...baseSnapshot,
          revision: 9,
          states: [
            { id: 1, highlighted: true, groupId: 42, metadata: { label: 'New' } },
            { id: 2, highlighted: false, groupId: 42, metadata: { label: 'New' } },
          ],
          groups: [{
            id: 42,
            groupId: 42,
            index: 0,
            title: 'New',
            collapsed: false,
            metadata,
          }],
        },
        createdTabs: {},
        createdTabIds: {},
        groupIds: {},
      }
    },
    readNativeSnapshot: () => baseSnapshot,
    resolveLiveNativeGroupId: () => 42,
    deleteNativeGroup: () => false,
  })

  const result = await model.commitGroupRename({
    groupId: 'group-a',
    name: ' New ',
    operationId: 'rename-op-1',
    project: { projectId: 'project:new-root', workspaceKind: 'worktree' },
    tabMetadata: [
      { tabId: 1, metadata: { label: 'New' } },
      { tabId: 2, metadata: { label: 'New' } },
    ],
  })

  assert.ok(result)
  assert.equal(transactions.length, 1)
  assert.equal(transactions[0]?.expectedRevision, 8)
  assert.equal(transactions[0]?.operationId, 'rename-op-1')
  assert.deepEqual(
    transactions[0]?.operations.map((operation) => operation.type),
    ['updateTabGroup', 'setTabMetadata', 'setTabMetadata'],
  )
  assert.equal(result.nativeResult.acceptedRevision, 9)
  assert.equal(result.snapshot.groups[0]?.name, 'New')
  assert.equal(result.snapshot.groups[0]?.projectId, 'project:new-root')
  assert.equal(result.snapshot.groups[0]?.workspaceKind, 'worktree')
})

test('commitGroupRename leaves workspace state untouched and preserves typed revision conflicts', async () => {
  const model = new TabWorkspaceModel()
  const baseSnapshot = {
    revision: 8,
    layoutRevision: 3,
    ids: [1],
    activeTabId: 1,
    states: [{ id: 1, highlighted: true, groupId: 42, metadata: { label: 'Old' } }],
    groups: [{
      id: 42,
      groupId: 42,
      index: 0,
      title: 'Old',
      collapsed: false,
      metadata: { radius: { group: { id: 'group-a', name: 'Old', createdAt: 1 } } },
    }],
    layout: singleTabSlots([1], 1),
  } as BrowserShellElectronWebContentsCurrentWindowSnapshot
  model.foldNativeCommit({
    revision: 8,
    layoutRevision: 3,
    ids: [1],
    statesById: new Map([[1, baseSnapshot.states[0]]]),
    activeTabId: 1,
  }, {
    groups: [group({ id: 'group-a', name: 'Old', nativeGroupId: 42, tabIds: [1] })],
    splits: singleTabSlots([1], 1),
  })
  const before = model.getLatest()
  let rejection: Error = new Error('stale revision')
  model.bindNativeCapabilities({
    applyTransaction: () => { throw new Error('unexpected sync transaction') },
    applyTransactionAsync: async () => { throw rejection },
    readNativeSnapshot: () => baseSnapshot,
    resolveLiveNativeGroupId: () => 42,
    deleteNativeGroup: () => false,
  })

  assert.equal(await model.commitGroupRename({
    groupId: 'group-a',
    name: 'New',
    operationId: 'rename-op-rejected',
    tabMetadata: [{ tabId: 1, metadata: { label: 'New' } }],
  }), null)
  assert.equal(model.getLatest(), before)
  rejection = Object.assign(new Error('Tab strip transaction expected revision is stale'), { code: 'REVISION_CONFLICT' })
  await assert.rejects(model.commitGroupRename({ groupId: 'group-a', name: 'New',
    operationId: 'rename-op-conflict', tabMetadata: [{ tabId: 1, metadata: { label: 'New' } }],
  }), error => error === rejection)
  assert.equal(model.getLatest(), before)
})

test('commitProjectAttachment groups the tab and writes metadata in one fenced transaction', () => {
  const model = new TabWorkspaceModel()
  const transactions: BrowserShellElectronWebContentsTabTransaction[] = []
  const baseSnapshot = {
    revision: 4,
    layoutRevision: 1,
    ids: [1],
    activeTabId: 1,
    states: [{ id: 1, highlighted: true }],
    groups: [],
    layout: singleTabSlots([1], 1),
  } as BrowserShellElectronWebContentsCurrentWindowSnapshot
  model.foldNativeCommit({
    revision: 4,
    layoutRevision: 1,
    ids: [1],
    statesById: new Map([[1, baseSnapshot.states[0]]]),
    activeTabId: 1,
  }, { splits: singleTabSlots([1], 1) })
  model.bindNativeCapabilities({
    applyTransaction: (transaction) => {
      transactions.push(transaction)
      const groupOperation = transaction.operations.find((operation) => operation.type === 'groupTabs')
      const metadata = groupOperation?.type === 'groupTabs'
        ? groupOperation.options?.metadata
        : undefined
      return {
        acceptedRevision: 5,
        acceptedLayoutRevision: 1,
        snapshot: {
          ...baseSnapshot,
          revision: 5,
          states: [{ id: 1, highlighted: true, groupId: 71, metadata: { attached: true } }],
          groups: [{ id: 71, groupId: 71, index: 0, title: 'Repo', collapsed: false, metadata }],
        },
        createdTabs: {},
        createdTabIds: {},
        groupIds: { projectGroup: 71 },
      }
    },
    applyTransactionAsync: async () => { throw new Error('unexpected async transaction') },
    readNativeSnapshot: () => baseSnapshot,
    resolveLiveNativeGroupId: () => null,
    deleteNativeGroup: () => false,
  })

  const result = model.commitProjectAttachment({
    expectedRevision: 4,
    group: {
      name: 'Repo',
      pinned: true,
      projectId: 'project-1',
      workspaceKind: 'project',
    },
    tabId: 1,
    tabMetadata: { attached: true },
  })

  assert.ok(result)
  assert.equal(transactions.length, 1)
  assert.equal(transactions[0]?.expectedRevision, 4)
  assert.deepEqual(
    transactions[0]?.operations.map((operation) => operation.type),
    ['groupTabs', 'setTabMetadata'],
  )
  assert.equal(result.nativeResult.acceptedRevision, 5)
  assert.equal(result.snapshot.groups[0]?.id, result.groupId)
  assert.deepEqual(result.snapshot.groups[0]?.tabIds, [1])
})

test('commitProjectAttachment leaves workspace state untouched when Electron rejects it', () => {
  let failure = new Error('native rejection')
  const model = new TabWorkspaceModel()
  const baseSnapshot = {
    revision: 4,
    layoutRevision: 1,
    ids: [1],
    activeTabId: 1,
    states: [{ id: 1, highlighted: true }],
    groups: [],
    layout: singleTabSlots([1], 1),
  } as BrowserShellElectronWebContentsCurrentWindowSnapshot
  model.foldNativeCommit({
    revision: 4,
    layoutRevision: 1,
    ids: [1],
    statesById: new Map([[1, baseSnapshot.states[0]]]),
    activeTabId: 1,
  }, { splits: singleTabSlots([1], 1) })
  const before = model.getLatest()
  model.bindNativeCapabilities({
    applyTransaction: () => { throw failure },
    applyTransactionAsync: async () => { throw new Error('unexpected async transaction') },
    readNativeSnapshot: () => baseSnapshot,
    resolveLiveNativeGroupId: () => null,
    deleteNativeGroup: () => false,
  })

  assert.equal(model.commitProjectAttachment({
    expectedRevision: 3,
    group: { name: 'Repo', pinned: true, projectId: 'project-1' },
    tabId: 1,
    tabMetadata: { attached: true },
  }), null)
  assert.equal(model.getLatest(), before)
  failure = Object.assign(new Error('stale revision'), { code: 'REVISION_CONFLICT' })
  assert.throws(() => model.commitProjectAttachment({
    expectedRevision: 3,
    group: { name: 'Repo', pinned: true, projectId: 'project-1' },
    tabId: 1,
    tabMetadata: { attached: true },
  }), error => error === failure)
  assert.equal(model.getLatest(), before)
})

test('setGroupPinned issues one canonical metadata+placement transaction and re-projects', () => {
  const model = new TabWorkspaceModel()
  const transactions: Array<Record<string, unknown>> = []
  model.bindNativeCapabilities({
    applyTransaction: (transaction) => {
      transactions.push(transaction as unknown as Record<string, unknown>)
      return {
        acceptedRevision: 3,
        acceptedLayoutRevision: 1,
        snapshot: {
          revision: 3,
          layoutRevision: 1,
          ids: [2, 1],
          states: [
            { id: 2, groupId: 9 },
            { id: 1, groupId: -1 },
          ],
          groups: [{
            id: 9,
            groupId: 9,
            index: 0,
            title: 'Pinned Group',
            collapsed: false,
            metadata: { radius: { group: { id: 'group-a', name: 'Pinned Group', pinned: true, createdAt: 1 } } },
          }],
          layout: { slots: [], activeSlotId: null, focusedCellId: null },
          validation: { valid: true, issues: [] },
        },
        createdTabs: {},
        createdTabIds: {},
        groupIds: {},
      } as unknown as ReturnType<
        Parameters<TabWorkspaceModel['bindNativeCapabilities']>[0]['applyTransaction']
      >
    },
    resolveLiveNativeGroupId: () => 9,
  })
  model.foldNativeCommit({
    revision: 2,
    layoutRevision: 1,
    ids: [1, 2],
    statesById: new Map([
      [1, { groupId: -1 }],
      [2, { groupId: 9 }],
    ]),
    activeTabId: 1,
  }, {
    groups: [group({ id: 'group-a', name: 'Pinned Group', nativeGroupId: 9, tabIds: [2] })],
    splits: singleTabSlots([1, 2], 1),
  })
  const committed = model.setGroupPinned('group-a', true)
  assert.ok(committed)
  assert.equal(transactions.length, 1)
  const operations = transactions[0].operations as Array<Record<string, unknown>>
  assert.ok(
    operations.some((operation) =>
      operation.type === 'updateTabGroup' && operation.groupId === 9),
    'canonical pinned metadata refresh targets the live group',
  )
  assert.ok(
    operations.some((operation) =>
      operation.type === 'moveTabGroup' && operation.groupId === 9 && operation.index === 0),
    'pinned group moves to its section-policy placement',
  )
  assert.equal(model.getLatest().groups, committed.groups)
  assert.equal(committed.groups.find((entry) => entry.id === 'group-a')?.pinned, true)
  assert.deepEqual(
    model.getLatest().splits.slots.map((slot) => slot.id),
    ['slot-2', 'slot-1'],
    'split-slot projection follows the accepted native order in the same workspace change',
  )
})

test('setGroupPinned aborts with no workspace change when the native op fails', () => {
  const model = new TabWorkspaceModel()
  model.bindNativeCapabilities({
    applyTransaction: () => {
      throw new Error('Tab strip transaction expected revision is stale')
    },
    resolveLiveNativeGroupId: () => 9,
  })
  model.foldNativeCommit({
    revision: 2,
    layoutRevision: 1,
    ids: [2],
    statesById: new Map([[2, { groupId: 9 }]]),
    activeTabId: 2,
  }, {
    groups: [group({ id: 'group-a', nativeGroupId: 9, tabIds: [2] })],
  })
  const before = model.getLatest()
  assert.equal(model.setGroupPinned('group-a', true), null)
  assert.equal(model.getLatest(), before, 'a rejected pin leaves the staged snapshot untouched')
})

test('setGroupPinned on an unknown group is a no-op', () => {
  const model = new TabWorkspaceModel()
  let applied = 0
  model.bindNativeCapabilities({
    applyTransaction: () => {
      applied += 1
      throw new Error('unexpected native transaction')
    },
    resolveLiveNativeGroupId: () => null,
  })
  const committed = model.setGroupPinned('missing-group', true)
  assert.equal(committed, null)
  assert.equal(applied, 0)
})

test('setTabPinned commits one fenced native mutation and folds its split block', () => {
  const model = new TabWorkspaceModel()
  const transactions: BrowserShellElectronWebContentsTabTransaction[] = []
  const initialSplits = splitPairAndSingleSlots([1, 2], 3, { splitFirst: false })
  model.foldNativeCommit({
    revision: 5,
    layoutRevision: 2,
    ids: [3, 1, 2],
    statesById: new Map([
      [1, { pinned: false, groupId: 19 }],
      [2, { pinned: false, groupId: 19 }],
      [3, { pinned: false, groupId: -1 }],
    ]),
    activeTabId: 1,
  }, {
    groups: [group({ id: 'group-a', nativeGroupId: 19, tabIds: [1, 2] })],
    splits: initialSplits,
  })
  model.bindNativeCapabilities({
    applyTransaction: (transaction) => {
      transactions.push(transaction)
      return {
        acceptedRevision: 6,
        acceptedLayoutRevision: 2,
        snapshot: {
          revision: 6,
          layoutRevision: 2,
          ids: [1, 2, 3],
          activeTabId: 1,
          states: [
            { id: 1, pinned: true, groupId: -1 },
            { id: 2, pinned: true, groupId: -1 },
            { id: 3, pinned: false, groupId: -1 },
          ],
          groups: [],
          layout: initialSplits,
          validation: { valid: true, issues: [] },
        },
        createdTabs: {},
        createdTabIds: {},
        groupIds: {},
      } as BrowserShellElectronWebContentsTabTransactionResult
    },
    resolveLiveNativeGroupId: () => 19,
  } as unknown as Parameters<TabWorkspaceModel['bindNativeCapabilities']>[0])

  const outcome = model.setTabPinned(1, true, { index: 0 })

  assert.ok(outcome)
  assert.equal(outcome.changed, true)
  assert.equal(transactions.length, 1)
  assert.equal(transactions[0]?.expectedRevision, 5)
  assert.deepEqual(transactions[0]?.operations, [{
    type: 'setPinned',
    tab: 1,
    pinned: true,
    options: {
      placement: undefined,
      preserveOrder: true,
      order: [1],
    },
  }])
  assert.deepEqual(outcome.snapshot.groups, [], 'pinning removes the complete split from its group')
  assert.deepEqual(
    outcome.snapshot.splits.slots.map((slot) => slot.id),
    ['slot-split-1-2', 'slot-3'],
    'the split block follows the accepted native order',
  )
  assert.equal((outcome.snapshot.statesById.get(2) as { pinned?: boolean }).pinned, true)
})

test('setTabPinned rejects without changing workspace state when Electron rejects', () => {
  const model = new TabWorkspaceModel()
  model.foldNativeCommit({
    revision: 3,
    layoutRevision: 1,
    ids: [1, 2],
    statesById: new Map([
      [1, { pinned: false }],
      [2, { pinned: false }],
    ]),
    activeTabId: 1,
  }, { splits: singleTabSlots([1, 2], 1) })
  model.bindNativeCapabilities({
    applyTransaction: () => { throw new Error('stale pin request') },
    resolveLiveNativeGroupId: () => null,
  } as unknown as Parameters<TabWorkspaceModel['bindNativeCapabilities']>[0])
  const before = model.getLatest()

  assert.equal(model.setTabPinned(1, true), null)
  assert.equal(model.getLatest(), before)
})

test('setTabPinned preserves explicit pinned order and supports anchored unpin placement', () => {
  const model = new TabWorkspaceModel()
  const transactions: BrowserShellElectronWebContentsTabTransaction[] = []
  let committedIds = [2, 1, 3, 4]
  model.foldNativeCommit({
    revision: 9,
    layoutRevision: 1,
    ids: [1, 2, 3, 4],
    statesById: new Map([
      [1, { pinned: true, groupId: -1 }],
      [2, { pinned: true, groupId: -1 }],
      [3, { pinned: false, groupId: -1 }],
      [4, { pinned: false, groupId: -1 }],
    ]),
    activeTabId: 2,
  }, { splits: singleTabSlots([1, 2, 3, 4], 2) })
  model.bindNativeCapabilities({
    applyTransaction: (transaction) => {
      transactions.push(transaction)
      const pinned = transactions.length === 1
      return {
        acceptedRevision: 9 + transactions.length,
        acceptedLayoutRevision: 1,
        snapshot: {
          revision: 9 + transactions.length,
          layoutRevision: 1,
          ids: committedIds,
          activeTabId: 2,
          states: committedIds.map((id) => ({
            id,
            pinned: pinned ? id === 1 || id === 2 : id === 2,
            groupId: -1,
          })),
          groups: [],
          layout: singleTabSlots(committedIds, 2),
          validation: { valid: true, issues: [] },
        },
        createdTabs: {},
        createdTabIds: {},
        groupIds: {},
      } as BrowserShellElectronWebContentsTabTransactionResult
    },
    resolveLiveNativeGroupId: () => null,
  } as unknown as Parameters<TabWorkspaceModel['bindNativeCapabilities']>[0])

  const reordered = model.setTabPinned(2, true, { order: [2, 1] })
  assert.ok(reordered)
  assert.deepEqual(transactions[0]?.operations, [{
    type: 'setPinned',
    tab: 2,
    pinned: true,
    options: {
      placement: undefined,
      preserveOrder: true,
      order: [2, 1],
    },
  }])
  assert.deepEqual(reordered.snapshot.orderedTabIds, [2, 1, 3, 4])

  committedIds = [2, 3, 4, 1]
  const unpinned = model.setTabPinned(1, false, {
    anchorTabId: 4,
    anchorPosition: 'after',
  })
  assert.ok(unpinned)
  assert.deepEqual(transactions[1]?.operations, [{
    type: 'setPinned',
    tab: 1,
    pinned: false,
    options: {
      placement: { after: 4 },
      preserveOrder: false,
      order: undefined,
    },
  }])
  assert.equal(transactions[1]?.expectedRevision, 10)
  assert.deepEqual(unpinned.snapshot.orderedTabIds, [2, 3, 4, 1])
})

test('setTabPinned skips an unchanged pinned tab without a native transaction', () => {
  const model = new TabWorkspaceModel()
  let applied = 0
  model.foldNativeCommit({
    revision: 2,
    layoutRevision: 1,
    ids: [1, 2],
    statesById: new Map([
      [1, { pinned: true }],
      [2, { pinned: false }],
    ]),
    activeTabId: 1,
  }, { splits: singleTabSlots([1, 2], 1) })
  model.bindNativeCapabilities({
    applyTransaction: () => {
      applied += 1
      throw new Error('unexpected pin transaction')
    },
    resolveLiveNativeGroupId: () => null,
  } as unknown as Parameters<TabWorkspaceModel['bindNativeCapabilities']>[0])

  const outcome = model.setTabPinned(1, true)

  assert.ok(outcome)
  assert.equal(outcome.changed, false)
  assert.equal(outcome.nativeResult, null)
  assert.equal(applied, 0)
})

test('ungroupTab issues the native op and reports the editing-state tail', () => {
  const model = new TabWorkspaceModel()
  const transactions: Array<Record<string, unknown>> = []
  model.bindNativeCapabilities({
    applyTransaction: (transaction) => {
      transactions.push(transaction as unknown as Record<string, unknown>)
      return {
        acceptedRevision: 3,
        acceptedLayoutRevision: 1,
        snapshot: {
          revision: 3,
          layoutRevision: 1,
          ids: [1, 2],
          states: [
            { id: 1, groupId: -1 },
            { id: 2, groupId: -1 },
          ],
          groups: [],
          layout: { slots: [], activeSlotId: null, focusedCellId: null },
          validation: { valid: true, issues: [] },
        },
        createdTabs: {},
        createdTabIds: {},
        groupIds: {},
      } as unknown as ReturnType<
        Parameters<TabWorkspaceModel['bindNativeCapabilities']>[0]['applyTransaction']
      >
    },
    resolveLiveNativeGroupId: () => 9,
  })
  model.foldNativeCommit({
    revision: 2,
    layoutRevision: 1,
    ids: [1, 2],
    statesById: new Map([
      [1, { groupId: 9 }],
      [2, { groupId: -1 }],
    ]),
    activeTabId: 1,
  }, {
    groups: [group({ id: 'group-a', nativeGroupId: 9, tabIds: [1] })],
  })
  const committed = model.ungroupTab(1)
  assert.ok(committed)
  assert.equal(transactions.length, 1)
  const operation = (transactions[0].operations as Array<Record<string, unknown>>)[0]
  assert.equal(operation.type, 'ungroupTabs')
  assert.deepEqual(operation.tabs, [1])
  assert.equal(committed.clearedEditingGroupId, 'group-a', 'a one-tab group clears its editing state')
  assert.deepEqual(committed.groups, [], 'an emptied plain group is dropped')
  assert.equal(model.getLatest().groups, committed.groups)
})

test('ungroupTab keeps an emptied project folder detached at its slot', () => {
  const model = new TabWorkspaceModel()
  model.bindNativeCapabilities({
    applyTransaction: () => ({
      acceptedRevision: 2,
      acceptedLayoutRevision: 1,
      snapshot: {
        revision: 2,
        layoutRevision: 1,
        ids: [7, 8],
        states: [
          { id: 7, groupId: -1 },
          { id: 8, groupId: -1 },
        ],
        groups: [],
        layout: { slots: [], activeSlotId: null, focusedCellId: null },
        validation: { valid: true, issues: [] },
      },
      createdTabs: {},
      createdTabIds: {},
      groupIds: {},
    } as unknown as ReturnType<
      Parameters<TabWorkspaceModel['bindNativeCapabilities']>[0]['applyTransaction']
    >),
    resolveLiveNativeGroupId: () => 4,
  })
  model.foldNativeCommit({
    revision: 1,
    layoutRevision: 1,
    ids: [7, 8],
    activeTabId: 7,
  }, {
    groups: [group({
      id: 'project-chat:p1',
      kind: 'project-chat',
      projectId: 'p1',
      nativeGroupId: 4,
      tabIds: [7],
      pinned: true,
    })],
  })
  const committed = model.ungroupTab(7)
  assert.ok(committed)
  const project = committed.groups.find((entry) => entry.projectId === 'p1')
  assert.ok(project, 'project folder record survives emptying')
  assert.deepEqual(project.tabIds, [])
  assert.equal(project.nativeGroupId, undefined, 'detached record drops its native binding')
  assert.equal(project.emptyGroupOrderIndex, 0, 'detached pinned project retains its strip slot')
})

test('ungroupTab sends a complete split collection and expected revision in one native transaction', () => {
  const model = new TabWorkspaceModel()
  const transactions: Array<Record<string, unknown>> = []
  const layout = splitPairAndSingleSlots([1, 2], 3)
  model.bindNativeCapabilities({
    applyTransactionAsync: async () => { throw new Error('Unexpected asynchronous transaction') },
    readNativeSnapshot: () => { throw new Error('Unexpected snapshot read') },
    deleteNativeGroup: () => { throw new Error('Unexpected group deletion') },
    applyTransaction: transaction => {
      transactions.push(transaction as unknown as Record<string, unknown>)
      return {
        acceptedRevision: 8, acceptedLayoutRevision: 1,
        snapshot: { revision: 8, layoutRevision: 1, ids: [1, 2, 3],
          states: [1, 2, 3].map(id => ({ id, groupId: -1 })), groups: [], layout,
          validation: { valid: true, issues: [] } },
        createdTabs: {}, createdTabIds: {}, groupIds: {},
      } as unknown as ReturnType<Parameters<TabWorkspaceModel['bindNativeCapabilities']>[0]['applyTransaction']>
    },
    resolveLiveNativeGroupId: () => 9,
  })
  model.foldNativeCommit({ revision: 7, layoutRevision: 1, ids: [1, 2, 3], activeTabId: 1 }, {
    groups: [group({ id: 'pair', nativeGroupId: 9, tabIds: [1, 2] })], splits: layout,
  })
  const result = model.ungroupTab(2, { expectedRevision: 7 })
  assert.ok(result)
  assert.deepEqual(transactions, [{ label: 'workspace.ungroup-tab', expectedRevision: 7,
    operations: [{ type: 'ungroupTabs', tabs: [1, 2] }] }])
  assert.equal(result.clearedEditingGroupId, 'pair')
  assert.deepEqual(model.getLatest().groups, [])
  assert.deepEqual(model.getLatest().splits, layout)
})

test('ungroupTab aborts without local membership drift when native rejects', () => {
  const model = new TabWorkspaceModel()
  model.bindNativeCapabilities({
    applyTransaction: () => {
      throw new Error('native rejected')
    },
    resolveLiveNativeGroupId: () => 4,
  })
  model.foldNativeCommit({
    revision: 1,
    layoutRevision: 1,
    ids: [7],
    statesById: new Map([[7, { groupId: 4 }]]),
    activeTabId: 7,
  }, {
    groups: [group({ id: 'group-a', nativeGroupId: 4, tabIds: [7] })],
  })
  const before = model.getLatest()
  assert.equal(model.ungroupTab(7), null)
  assert.equal(model.getLatest(), before)
})

test('addTabToGroup lazily materializes a detached group and binds its native id', () => {
  const model = new TabWorkspaceModel()
  const transactions: Array<Record<string, unknown>> = []
  model.bindNativeCapabilities({
    applyTransaction: (transaction) => {
      transactions.push(transaction as unknown as Record<string, unknown>)
      return {
        acceptedRevision: 5,
        acceptedLayoutRevision: 2,
        snapshot: {
          revision: 5,
          layoutRevision: 2,
          ids: [3, 1, 2],
          states: [
            { id: 3, groupId: 11 },
            { id: 1, groupId: -1 },
            { id: 2, groupId: -1 },
          ],
          groups: [{
            id: 11,
            groupId: 11,
            index: 0,
            title: 'Empty Project',
            collapsed: false,
            metadata: {
              radius: {
                group: {
                  id: 'project-chat:p1',
                  name: 'Empty Project',
                  pinned: true,
                  kind: 'project-chat',
                  projectId: 'p1',
                  createdAt: 5,
                },
              },
            },
          }],
          layout: { slots: [], activeSlotId: null, focusedCellId: null },
          validation: { valid: true, issues: [] },
        },
        createdTabs: {},
        createdTabIds: {},
        groupIds: { group: 11 },
      } as unknown as ReturnType<
        Parameters<TabWorkspaceModel['bindNativeCapabilities']>[0]['applyTransaction']
      >
    },
    resolveLiveNativeGroupId: () => null,
  })
  model.foldNativeCommit({
    revision: 4,
    layoutRevision: 2,
    ids: [1, 2, 3],
    statesById: new Map([
      [1, { groupId: -1 }],
      [2, { groupId: -1 }],
      [3, { groupId: -1 }],
    ]),
    activeTabId: 3,
  }, {
    groups: [group({
      id: 'project-chat:p1',
      kind: 'project-chat',
      projectId: 'p1',
      name: 'Empty Project',
      pinned: true,
      tabIds: [],
      emptyGroupOrderIndex: 0,
    })],
  })
  const committed = model.addTabToGroup(3, 'project-chat:p1', undefined, {})
  assert.ok(committed !== false)
  assert.equal(transactions.length, 1, 'a detached record materializes in one create transaction')
  const createOperation = (transactions[0].operations as Array<Record<string, unknown>>)[0]
  assert.equal(createOperation.type, 'groupTabs')
  assert.deepEqual(createOperation.tabs, [3])
  const projectGroup = committed.groups.find((entry) => entry.projectId === 'p1')
  assert.ok(projectGroup)
  assert.equal(projectGroup.nativeGroupId, 11, 'the record binds the created native id')
  assert.deepEqual(projectGroup.tabIds, [3])
  assert.deepEqual(committed.groupTabIds, [3])
})

test('addTabToGroup folds a moved split block from the committed native order', () => {
  const model = new TabWorkspaceModel()
  const initialSplits = splitPairAndSingleSlots([1, 2], 3, { splitFirst: false })
  const committedSnapshot = {
    revision: 8,
    layoutRevision: 3,
    ids: [1, 2, 3],
    activeTabId: 1,
    states: [
      { id: 1, groupId: 11 },
      { id: 2, groupId: 11 },
      { id: 3, groupId: 11 },
    ],
    groups: [{ id: 11, groupId: 11, index: 0, title: 'Group', collapsed: false }],
    layout: initialSplits,
  } as BrowserShellElectronWebContentsCurrentWindowSnapshot
  model.foldNativeCommit({
    revision: 7,
    layoutRevision: 3,
    ids: [3, 1, 2],
    statesById: new Map([
      [1, { groupId: -1 }],
      [2, { groupId: -1 }],
      [3, { groupId: 11 }],
    ]),
    activeTabId: 1,
  }, {
    groups: [group({ id: 'group-a', nativeGroupId: 11, tabIds: [3] })],
    splits: initialSplits,
  })
  model.bindNativeCapabilities({
    applyTransaction: () => ({
      acceptedRevision: 8,
      acceptedLayoutRevision: 3,
      snapshot: committedSnapshot,
      createdTabs: {},
      createdTabIds: {},
      groupIds: {},
    }),
    resolveLiveNativeGroupId: () => 11,
  } as unknown as Parameters<TabWorkspaceModel['bindNativeCapabilities']>[0])

  const committed = model.addTabToGroup(1, 'group-a', 0)

  assert.ok(committed !== false)
  assert.deepEqual(committed.groupTabIds, [1, 2], 'the entire split joins the group')
  assert.deepEqual(committed.committedOrderedTabIds, [1, 2, 3])
  assert.deepEqual(
    model.getLatest().splits.slots.map((slot) => slot.id),
    ['slot-split-1-2', 'slot-3'],
    'the split remains one slot and follows the accepted native group placement',
  )
})

test('reorderGroup folds group metadata and split-slot order as one generation', () => {
  const model = new TabWorkspaceModel()
  const initialSplits = splitPairAndSingleSlots([1, 2], 3, { splitFirst: false })
  const committedSnapshot = {
    revision: 12,
    layoutRevision: 4,
    ids: [1, 2, 3],
    activeTabId: 1,
    states: [
      { id: 1, groupId: 14 },
      { id: 2, groupId: 14 },
      { id: 3, groupId: -1 },
    ],
    groups: [{ id: 14, groupId: 14, index: 0, title: 'Split Group', collapsed: false }],
    layout: initialSplits,
  } as BrowserShellElectronWebContentsCurrentWindowSnapshot
  model.foldNativeCommit({
    revision: 11,
    layoutRevision: 4,
    ids: [3, 1, 2],
    statesById: new Map([
      [1, { groupId: 14 }],
      [2, { groupId: 14 }],
      [3, { groupId: -1 }],
    ]),
    activeTabId: 1,
  }, {
    groups: [group({ id: 'group-a', name: 'Split Group', nativeGroupId: 14, tabIds: [1, 2] })],
    splits: initialSplits,
  })
  model.bindNativeCapabilities({
    applyTransaction: () => ({
      acceptedRevision: 12,
      acceptedLayoutRevision: 4,
      snapshot: committedSnapshot,
      createdTabs: {},
      createdTabIds: {},
      groupIds: {},
    }),
    resolveLiveNativeGroupId: () => 14,
  } as unknown as Parameters<TabWorkspaceModel['bindNativeCapabilities']>[0])

  const committed = model.reorderGroup('group-a', 0)

  assert.equal(committed?.kind, 'moved')
  assert.deepEqual(
    model.getLatest().splits.slots.map((slot) => slot.id),
    ['slot-split-1-2', 'slot-3'],
  )
  assert.deepEqual(model.getLatest().groups[0]?.tabIds, [1, 2])
})

test('publishCoherent folds changed containers in the same publish', () => {
  const model = new TabWorkspaceModel()
  model.foldNativeCommit({ revision: 1, layoutRevision: 1, ids: [1, 2], activeTabId: 1 })
  const groups = [group({ id: 'native-9', tabIds: [1, 2] })]
  model.publishCoherent({ groups })
  const snapshot = model.getSnapshot()
  assert.equal(snapshot.workspaceRevision, 2)
  assert.equal(snapshot.groups, groups)
  assert.deepEqual(snapshot.orderedTabIds, [1, 2])
  model.publishCoherent({ groups })
  assert.equal(model.getSnapshot(), snapshot, 'unchanged containers do not republish')
})

test('nativeGroupIdForRecordIdentity resolves live groups by radius.group.id', () => {
  const snapshot = {
    groups: [
      { id: 5, groupId: 5, metadata: { radius: { group: { id: 'group-other' } } } },
      { id: 9, groupId: 9, metadata: { radius: { group: { id: 'group-b' } } } },
      { id: 12, groupId: 12, metadata: undefined },
    ],
  } as unknown as BrowserShellElectronWebContentsCurrentWindowSnapshot
  assert.equal(nativeGroupIdForRecordIdentity(snapshot, 'group-b'), 9)
  assert.equal(nativeGroupIdForRecordIdentity(snapshot, 'group-missing'), null)
})

test('moveTabsToSlot adopts the live native group carrying the record identity', async () => {
  const model = new TabWorkspaceModel()
  const transactions: Array<Record<string, unknown>> = []
  const commitBaseSnapshot = {
    revision: 5,
    ids: [1, 2, 3],
    activeTabId: 3,
    states: [
      { id: 1, groupId: -1 },
      { id: 2, groupId: 70 },
      { id: 3, groupId: 70 },
    ],
    groups: [
      { id: 70, groupId: 70, metadata: { radius: { group: { id: 'group-a' } } } },
      { id: 77, groupId: 77, metadata: { radius: { group: { id: 'group-b' } } } },
    ],
  }
  model.bindNativeCapabilities({
    applyTransactionAsync: async (transaction) => {
      transactions.push(transaction as unknown as Record<string, unknown>)
      return {
        acceptedRevision: 6,
        acceptedLayoutRevision: 1,
        snapshot: {
          ...commitBaseSnapshot,
          revision: 6,
          states: [
            { id: 1, groupId: -1 },
            { id: 2, groupId: 70 },
            { id: 3, groupId: 77 },
          ],
        },
        createdTabs: {},
        createdTabIds: {},
        groupIds: {},
      } as unknown as Awaited<ReturnType<
        Parameters<TabWorkspaceModel['bindNativeCapabilities']>[0]['applyTransactionAsync']
      >>
    },
    readNativeSnapshot: () =>
      commitBaseSnapshot as unknown as BrowserShellElectronWebContentsCurrentWindowSnapshot,
    resolveLiveNativeGroupId: () => null,
  } as unknown as Parameters<TabWorkspaceModel['bindNativeCapabilities']>[0])
  model.foldNativeCommit({
    revision: 5,
    layoutRevision: 1,
    ids: [1, 2, 3],
    activeTabId: 3,
  }, {
    groups: [
      group({ id: 'group-a', tabIds: [2, 3], nativeGroupId: 70 }),
      group({
        id: 'group-b',
        kind: 'project-chat',
        projectId: 'p2',
        pinned: true,
        tabIds: [],
      }),
    ],
  })
  const outcome = await model.moveTabsToSlot([3], 1, { groupId: 'group-b', tabIndex: 0 }, {
    expectedRevision: 4,
    operationId: 'op-adopt',
  })
  assert.ok(outcome)
  assert.equal(transactions.length, 1)
  assert.equal(
    transactions[0].expectedRevision,
    4,
    'the gesture source revision must fence the commit even when a newer snapshot is readable',
  )
  assert.equal(
    transactions[0].label,
    'workspace.sidebar-slot.join-group',
    'an identity-matched live group is JOINed, never re-created',
  )
  const joinOperation = (transactions[0].operations as Array<Record<string, unknown>>)[0]
  assert.equal(joinOperation.type, 'moveTabs')
  assert.deepEqual(
    (joinOperation.placement as { group: { id: number } }).group.id,
    77,
    'the JOIN targets the adopted native group',
  )
  assert.equal(outcome.committedTargetNativeGroupId, 77)
  assert.deepEqual(
    outcome.groups.find((entry) => entry.id === 'group-a')?.tabIds,
    [2],
    'the source membership folds from the same native commit',
  )
  assert.deepEqual(
    outcome.groups.find((entry) => entry.id === 'group-b')?.tabIds,
    [3],
    'the target membership folds from the same native commit',
  )
  assert.equal(model.getLatest(), outcome.snapshot)
  assert.equal(model.getLatest().groups, outcome.groups)
})

test('moveTabsToSlot pins a grouped block with one revision-fenced transaction', async () => {
  const model = new TabWorkspaceModel()
  const transactions: Array<Record<string, unknown>> = []
  const commitBaseSnapshot = {
    revision: 11,
    layoutRevision: 4,
    ids: [1, 2, 3, 4],
    activeTabId: 2,
    states: [
      { id: 1, pinned: true, groupId: -1 },
      { id: 2, pinned: false, groupId: 50 },
      { id: 3, pinned: false, groupId: 50 },
      { id: 4, pinned: false, groupId: -1 },
    ],
    groups: [{ id: 50, groupId: 50 }],
    layout: singleTabSlots([1, 2, 3, 4], 2),
  }
  const committedSnapshot = {
    ...commitBaseSnapshot,
    revision: 12,
    states: [
      { id: 1, pinned: true, groupId: -1 },
      { id: 2, pinned: true, groupId: -1 },
      { id: 3, pinned: true, groupId: -1 },
      { id: 4, pinned: false, groupId: -1 },
    ],
    groups: [],
  }
  model.bindNativeCapabilities({
    applyTransactionAsync: async (transaction) => {
      transactions.push(transaction as unknown as Record<string, unknown>)
      return {
        acceptedRevision: 12,
        acceptedLayoutRevision: 4,
        snapshot: committedSnapshot,
        createdTabs: {},
        createdTabIds: {},
        groupIds: {},
      } as unknown as Awaited<ReturnType<
        Parameters<TabWorkspaceModel['bindNativeCapabilities']>[0]['applyTransactionAsync']
      >>
    },
    readNativeSnapshot: () =>
      commitBaseSnapshot as unknown as BrowserShellElectronWebContentsCurrentWindowSnapshot,
    resolveLiveNativeGroupId: () => null,
  } as unknown as Parameters<TabWorkspaceModel['bindNativeCapabilities']>[0])
  model.foldNativeCommit({
    revision: 11,
    layoutRevision: 4,
    ids: [1, 2, 3, 4],
    statesById: new Map(commitBaseSnapshot.states.map((state) => [state.id, state])),
    activeTabId: 2,
  }, {
    groups: [group({ id: 'group-50', nativeGroupId: 50, tabIds: [2, 3] })],
    splits: singleTabSlots([1, 2, 3, 4], 2),
  })

  const outcome = await model.moveTabsToSlot([2, 3], 1, null, {
    operationId: 'op-pin-block',
    targetPinned: true,
    targetPinnedIndex: 1,
  })

  assert.ok(outcome)
  assert.equal(transactions.length, 1)
  assert.equal(transactions[0].expectedRevision, 11)
  assert.equal(transactions[0].operationId, 'op-pin-block')
  assert.equal(transactions[0].label, 'workspace.sidebar-slot.pin-tabs')
  const operations = transactions[0].operations as Array<Record<string, unknown>>
  assert.deepEqual(operations[0], {
    type: 'setPinned',
    tabs: [2, 3],
    pinned: true,
    options: { index: 1 },
  })
  assert.equal(operations[1]?.type, 'setLayout')
  assert.deepEqual(
    ((operations[1]?.layout as TabSlotsState).slots).map((slot) => slot.root.kind === 'leaf'
      ? slot.root.tabId
      : -1),
    [1, 2, 3, 4],
  )
  assert.deepEqual(outcome.snapshot.orderedTabIds, [1, 2, 3, 4])
  assert.equal(outcome.snapshot.groups.length, 0)
  assert.equal((outcome.snapshot.statesById.get(2) as { pinned?: boolean }).pinned, true)
})

test('moveTabsToSlot unpins and places a block with one revision-fenced transaction', async () => {
  const model = new TabWorkspaceModel()
  const transactions: Array<Record<string, unknown>> = []
  const commitBaseSnapshot = {
    revision: 20,
    layoutRevision: 7,
    ids: [1, 2, 3, 4],
    activeTabId: 3,
    states: [
      { id: 1, pinned: true, groupId: -1 },
      { id: 2, pinned: true, groupId: -1 },
      { id: 3, pinned: true, groupId: -1 },
      { id: 4, pinned: false, groupId: -1 },
    ],
    groups: [],
    layout: singleTabSlots([1, 2, 3, 4], 3),
  }
  const committedSnapshot = {
    ...commitBaseSnapshot,
    revision: 21,
    ids: [1, 4, 2, 3],
    states: [
      { id: 1, pinned: true, groupId: -1 },
      { id: 4, pinned: false, groupId: -1 },
      { id: 2, pinned: false, groupId: -1 },
      { id: 3, pinned: false, groupId: -1 },
    ],
  }
  model.bindNativeCapabilities({
    applyTransactionAsync: async (transaction) => {
      transactions.push(transaction as unknown as Record<string, unknown>)
      return {
        acceptedRevision: 21,
        acceptedLayoutRevision: 7,
        snapshot: committedSnapshot,
        createdTabs: {},
        createdTabIds: {},
        groupIds: {},
      } as unknown as Awaited<ReturnType<
        Parameters<TabWorkspaceModel['bindNativeCapabilities']>[0]['applyTransactionAsync']
      >>
    },
    readNativeSnapshot: () =>
      commitBaseSnapshot as unknown as BrowserShellElectronWebContentsCurrentWindowSnapshot,
    resolveLiveNativeGroupId: () => null,
  } as unknown as Parameters<TabWorkspaceModel['bindNativeCapabilities']>[0])
  model.foldNativeCommit({
    revision: 20,
    layoutRevision: 7,
    ids: [1, 2, 3, 4],
    statesById: new Map(commitBaseSnapshot.states.map((state) => [state.id, state])),
    activeTabId: 3,
  }, { splits: singleTabSlots([1, 2, 3, 4], 3) })

  const outcome = await model.moveTabsToSlot([2, 3], 3, null, {
    operationId: 'op-unpin-block',
    anchorTabId: 4,
    anchorPosition: 'after',
    targetPinned: false,
    targetPinnedIndex: null,
  })

  assert.ok(outcome)
  assert.equal(transactions.length, 1)
  assert.equal(transactions[0].expectedRevision, 20)
  assert.equal(transactions[0].label, 'workspace.sidebar-slot.unpin-tabs')
  const operations = transactions[0].operations as Array<Record<string, unknown>>
  assert.deepEqual(operations[0], {
    type: 'setPinned',
    tabs: [2, 3],
    pinned: false,
    options: { index: 2 },
  })
  assert.equal(operations[1]?.type, 'setLayout')
  assert.deepEqual(
    ((operations[1]?.layout as TabSlotsState).slots).map((slot) => slot.root.kind === 'leaf'
      ? slot.root.tabId
      : -1),
    [1, 4, 2, 3],
  )
  assert.deepEqual(outcome.snapshot.orderedTabIds, [1, 4, 2, 3])
  assert.equal((outcome.snapshot.statesById.get(2) as { pinned?: boolean }).pinned, false)
})

test('moveTabsToSlot leaves the workspace unchanged when an atomic pin transaction rejects', async () => {
  const model = new TabWorkspaceModel()
  const commitBaseSnapshot = {
    revision: 30,
    layoutRevision: 8,
    ids: [1, 2, 3],
    activeTabId: 2,
    states: [
      { id: 1, pinned: true, groupId: -1 },
      { id: 2, pinned: false, groupId: 90 },
      { id: 3, pinned: false, groupId: 90 },
    ],
    groups: [{ id: 90, groupId: 90 }],
    layout: singleTabSlots([1, 2, 3], 2),
  }
  model.bindNativeCapabilities({
    applyTransactionAsync: async () => {
      throw new Error('revision mismatch')
    },
    readNativeSnapshot: () =>
      commitBaseSnapshot as unknown as BrowserShellElectronWebContentsCurrentWindowSnapshot,
    resolveLiveNativeGroupId: () => null,
  } as unknown as Parameters<TabWorkspaceModel['bindNativeCapabilities']>[0])
  model.foldNativeCommit({
    revision: 30,
    layoutRevision: 8,
    ids: [1, 2, 3],
    statesById: new Map(commitBaseSnapshot.states.map((state) => [state.id, state])),
    activeTabId: 2,
  }, {
    groups: [group({ id: 'group-90', nativeGroupId: 90, tabIds: [2, 3] })],
    splits: singleTabSlots([1, 2, 3], 2),
  })
  const before = model.getLatest()

  const outcome = await model.moveTabsToSlot([2, 3], 1, null, {
    operationId: 'op-rejected-pin',
    targetPinned: true,
    targetPinnedIndex: 1,
  })

  assert.equal(outcome, null)
  assert.equal(model.getLatest(), before)
})

test('moveTabsToSlot converts pinned tile cuts before constructing the native transaction', async () => {
  const model = new TabWorkspaceModel()
  const transactions: Array<Record<string, unknown>> = []
  const layout: TabSlotsState = {
    ...singleTabSlots([3, 4, 5], 5),
    slots: [...splitPairAndSingleSlots([1, 2], 3).slots, ...singleTabSlots([4, 5]).slots],
  }
  const snapshot = {
    revision: 40, layoutRevision: 8, ids: [1, 2, 3, 4, 5], activeTabId: 5,
    states: [1, 2, 3, 4, 5].map(id => ({ id, pinned: id < 5, groupId: -1 })),
    groups: [], layout,
  }
  model.bindNativeCapabilities({
    readNativeSnapshot: () => snapshot,
    resolveLiveNativeGroupId: () => null,
    applyTransactionAsync: async (transaction: Record<string, unknown>) => {
      transactions.push(transaction)
      return { acceptedRevision: 41, acceptedLayoutRevision: 9,
        snapshot: { ...snapshot, revision: 41, ids: [1, 2, 3, 5, 4],
          states: snapshot.states.map(s => ({ ...s, pinned: true })) },
        createdTabs: {}, createdTabIds: {}, groupIds: {} }
    },
  } as unknown as Parameters<TabWorkspaceModel['bindNativeCapabilities']>[0])
  model.foldNativeCommit({ revision: 40, layoutRevision: 8, ids: snapshot.ids,
    statesById: new Map(snapshot.states.map(s => [s.id, s])), activeTabId: 5 }, { splits: layout })
  const result = await model.moveTabsToSlot([5], 2, null, {
    operationId: 'split-tile-cut', targetPinned: true, targetPinnedIndex: 2,
  })
  assert.ok(result)
  assert.equal(transactions.length, 1)
  const operations = transactions[0].operations as Array<Record<string, unknown>>
  assert.deepEqual(operations[0], { type: 'setPinned', tabs: [5], pinned: true, options: { index: 3 } })
  assert.deepEqual((operations[1].layout as TabSlotsState).slots.map(s => s.id), ['slot-split-1-2', 'slot-3', 'slot-5', 'slot-4'])
})

test('lazily created native groups carry the record identity in the same commit', async () => {
  const model = new TabWorkspaceModel()
  const transactions: Array<Record<string, unknown>> = []
  const commitBaseSnapshot = {
    revision: 5,
    ids: [1, 2, 3],
    activeTabId: 3,
    states: [
      { id: 1, groupId: -1 },
      { id: 2, groupId: 70 },
      { id: 3, groupId: 70 },
    ],
    groups: [
      { id: 70, groupId: 70, metadata: { radius: { group: { id: 'group-a' } } } },
    ],
  }
  model.bindNativeCapabilities({
    applyTransactionAsync: async (transaction) => {
      transactions.push(transaction as unknown as Record<string, unknown>)
      return {
        acceptedRevision: 6,
        acceptedLayoutRevision: 1,
        snapshot: {
          ...commitBaseSnapshot,
          revision: 6,
          states: [
            { id: 1, groupId: -1 },
            { id: 2, groupId: 70 },
            { id: 3, groupId: 88 },
          ],
          groups: [
            ...commitBaseSnapshot.groups,
            { id: 88, groupId: 88, metadata: { radius: { group: { id: 'group-b' } } } },
          ],
        },
        createdTabs: {},
        createdTabIds: {},
        groupIds: { group: 88 },
      } as unknown as Awaited<ReturnType<
        Parameters<TabWorkspaceModel['bindNativeCapabilities']>[0]['applyTransactionAsync']
      >>
    },
    readNativeSnapshot: () =>
      commitBaseSnapshot as unknown as BrowserShellElectronWebContentsCurrentWindowSnapshot,
    resolveLiveNativeGroupId: () => null,
  } as unknown as Parameters<TabWorkspaceModel['bindNativeCapabilities']>[0])
  model.foldNativeCommit({
    revision: 5,
    layoutRevision: 1,
    ids: [1, 2, 3],
    activeTabId: 3,
  }, {
    groups: [
      group({ id: 'group-a', tabIds: [2, 3], nativeGroupId: 70 }),
      group({
        id: 'group-b',
        kind: 'project-chat',
        projectId: 'p2',
        pinned: true,
        tabIds: [],
      }),
    ],
  })
  const outcome = await model.moveTabsToSlot([3], 1, { groupId: 'group-b', tabIndex: 0 }, {
    operationId: 'op-create',
  })
  assert.ok(outcome)
  assert.equal(transactions.length, 1)
  assert.equal(transactions[0].label, 'workspace.create-native-group-for-record')
  const createOperation = (transactions[0].operations as Array<Record<string, unknown>>)[0]
  assert.equal(createOperation.type, 'groupTabs')
  const metadata = (createOperation.options as {
    metadata: { radius: { group: { id: string } } }
  }).metadata
  assert.equal(
    metadata.radius.group.id,
    'group-b',
    'identity lands in the same commit that creates the group',
  )
  assert.equal(outcome.committedTargetNativeGroupId, 88)
})

test('addTabToGroup adopts the live native group carrying the record identity', () => {
  const model = new TabWorkspaceModel()
  const transactions: Array<Record<string, unknown>> = []
  const liveSnapshot = {
    revision: 5,
    ids: [1, 2, 3],
    activeTabId: 3,
    states: [
      { id: 1, groupId: -1 },
      { id: 2, groupId: -1 },
      { id: 3, groupId: -1 },
    ],
    groups: [
      {
        id: 77,
        groupId: 77,
        metadata: {
          radius: {
            group: {
              id: 'project-chat:p1',
              name: 'P1',
              pinned: true,
              kind: 'project-chat',
              projectId: 'p1',
              createdAt: 5,
            },
          },
        },
      },
    ],
  }
  model.bindNativeCapabilities({
    applyTransaction: (transaction) => {
      transactions.push(transaction as unknown as Record<string, unknown>)
      return {
        acceptedRevision: 6,
        acceptedLayoutRevision: 1,
        snapshot: {
          ...liveSnapshot,
          revision: 6,
          states: [
            { id: 1, groupId: -1 },
            { id: 2, groupId: -1 },
            { id: 3, groupId: 77 },
          ],
        },
        createdTabs: {},
        createdTabIds: {},
        groupIds: {},
      } as unknown as ReturnType<
        Parameters<TabWorkspaceModel['bindNativeCapabilities']>[0]['applyTransaction']
      >
    },
    readNativeSnapshot: () =>
      liveSnapshot as unknown as BrowserShellElectronWebContentsCurrentWindowSnapshot,
    resolveLiveNativeGroupId: () => null,
  } as unknown as Parameters<TabWorkspaceModel['bindNativeCapabilities']>[0])
  model.foldNativeCommit({
    revision: 5,
    layoutRevision: 1,
    ids: [1, 2, 3],
    activeTabId: 3,
  }, {
    groups: [group({
      id: 'project-chat:p1',
      kind: 'project-chat',
      projectId: 'p1',
      pinned: true,
      tabIds: [],
      emptyGroupOrderIndex: 0,
    })],
  })
  const committed = model.addTabToGroup(3, 'project-chat:p1', undefined, {})
  assert.ok(committed !== false)
  assert.equal(transactions.length, 1)
  assert.equal(transactions[0].label, 'workspace.add-tab-to-group')
  const joinOperation = (transactions[0].operations as Array<Record<string, unknown>>)[0]
  assert.equal(joinOperation.type, 'groupTabs')
  assert.equal(
    (joinOperation.options as { groupId: number }).groupId,
    77,
    'an identity-matched live group is JOINed, never re-created',
  )
  const projectGroup = committed.groups.find((entry) => entry.projectId === 'p1')
  assert.ok(projectGroup)
  assert.equal(projectGroup.nativeGroupId, 77, 'the record binds the adopted native id')
})

test('closeActiveTab commits opener successor and detaches an emptied project record', async () => {
  const model = new TabWorkspaceModel()
  const calls: Array<Record<string, unknown>> = []
  const committedSnapshot = {
    revision: 8,
    layoutRevision: 3,
    ids: [1, 3],
    activeTabId: 1,
    states: [
      { id: 1, groupId: -1, highlighted: true },
      { id: 3, groupId: 50, highlighted: false },
    ],
    groups: [{ id: 50, groupId: 50, index: 1 }],
  } as unknown as BrowserShellElectronWebContentsCurrentWindowSnapshot
  model.bindNativeCapabilities({
    closeActiveTab: async (options) => {
      calls.push(options as unknown as Record<string, unknown>)
      return {
        acceptedRevision: 8,
        acceptedLayoutRevision: 3,
        ids: [1, 3],
        activeTabId: 1,
        closedTabIds: [2],
        blockedTabIds: [],
        results: { 2: { closed: true } },
      } as BrowserShellElectronWebContentsCloseTabsResult
    },
    readNativeSnapshot: () => committedSnapshot,
    resolveLiveNativeGroupId: () => null,
  } as unknown as Parameters<TabWorkspaceModel['bindNativeCapabilities']>[0])
  model.foldNativeCommit({
    revision: 7,
    layoutRevision: 3,
    ids: [1, 2, 3],
    activeTabId: 2,
    statesById: new Map([
      [1, { groupId: -1, highlighted: false }],
      [2, { groupId: 41, highlighted: true, openerTabId: 1 }],
      [3, { groupId: 50, highlighted: false }],
    ]),
  }, {
    groups: [
      group({
        id: 'project-chat:p1',
        kind: 'project-chat',
        projectId: 'p1',
        tabIds: [2],
        nativeGroupId: 41,
      }),
      group({ id: 'native-50', tabIds: [3], nativeGroupId: 50 }),
    ],
  })

  const outcome = await model.closeActiveTab({ activeTabId: 2 })
  assert.ok(outcome)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].activeTabId, 2)
  assert.equal(calls[0].nextActiveTabId, 1, 'the live opener wins successor policy')
  assert.deepEqual(outcome.snapshot.orderedTabIds, [1, 3])
  assert.equal(outcome.snapshot.activeTabId, 1)
  const project = outcome.snapshot.groups.find((entry) => entry.projectId === 'p1')
  assert.ok(project)
  assert.deepEqual(project.tabIds, [])
  assert.equal(project.nativeGroupId, undefined)
  assert.equal(typeof project.emptyGroupOrderIndex, 'number')
  assert.deepEqual(
    outcome.snapshot.groups.map((entry) => entry.id),
    ['project-chat:p1', 'native-50'],
    'closing the last project member does not move its durable record behind live groups',
  )
})

test('closeActiveTab preserves the visual frame slot when native and sidebar indexes differ', async () => {
  const model = new TabWorkspaceModel()
  const committedSnapshot = {
    revision: 9,
    layoutRevision: 3,
    ids: [12, 1, 2, 3, 4, 5],
    activeTabId: 5,
    states: [
      { id: 12, groupId: 20, highlighted: false },
      { id: 1, groupId: -1, highlighted: false },
      { id: 2, groupId: -1, highlighted: false },
      { id: 3, groupId: -1, highlighted: false },
      { id: 4, groupId: -1, highlighted: false },
      { id: 5, groupId: -1, highlighted: true },
    ],
    groups: [{ id: 20, groupId: 20, index: 0 }],
    layout: { slots: [], activeSlotId: null, focusedCellId: null },
    validation: { valid: true, issues: [] },
  } as unknown as BrowserShellElectronWebContentsCurrentWindowSnapshot
  model.bindNativeCapabilities({
    closeActiveTab: async () => ({
      acceptedRevision: 9,
      acceptedLayoutRevision: 3,
      snapshot: committedSnapshot,
      activeTabId: 5,
      closedTabIds: [13],
      blockedTabIds: [],
      results: { 13: { closed: true } },
    } as BrowserShellElectronWebContentsCloseTabsResult),
    readNativeSnapshot: () => committedSnapshot,
    resolveLiveNativeGroupId: () => null,
  } as unknown as Parameters<TabWorkspaceModel['bindNativeCapabilities']>[0])
  model.foldNativeCommit({
    revision: 8,
    layoutRevision: 3,
    ids: [12, 1, 2, 3, 4, 13, 5],
    activeTabId: 13,
    statesById: new Map([
      [12, { groupId: 20, pinned: false }],
      [1, { groupId: -1, pinned: false }],
      [2, { groupId: -1, pinned: false }],
      [3, { groupId: -1, pinned: false }],
      [4, { groupId: -1, pinned: false }],
      [13, { groupId: 21, pinned: false }],
      [5, { groupId: -1, pinned: false }],
    ]),
  }, {
    groups: [
      group({
        id: 'project-chat:pinned',
        nativeGroupId: 20,
        kind: 'project-chat',
        projectId: 'pinned',
        pinned: true,
        tabIds: [12],
      }),
      group({
        id: 'project-chat:normal',
        nativeGroupId: 21,
        kind: 'project-chat',
        projectId: 'normal',
        tabIds: [13],
      }),
    ],
  })

  const outcome = await model.closeActiveTab({ activeTabId: 13 })
  assert.ok(outcome)
  const emptied = outcome.snapshot.groups.find((entry) => entry.id === 'project-chat:normal')
  assert.ok(emptied)
  assert.equal(
    emptied.emptyGroupOrderIndex,
    4,
    'the durable empty row keeps its normal sidebar-frame position, not native strip index 5',
  )
  assert.deepEqual(
    outcome.snapshot.groups.map((entry) => entry.id),
    ['project-chat:pinned', 'project-chat:normal'],
  )
})

test('closeActiveTab rolls back the draining project marker when native blocks', async () => {
  const model = new TabWorkspaceModel()
  model.bindNativeCapabilities({
    closeActiveTab: async () => ({
      acceptedRevision: 4,
      acceptedLayoutRevision: 1,
      ids: [1, 2],
      activeTabId: 2,
      closedTabIds: [],
      blockedTabIds: [2],
      results: { 2: { closed: false, reason: 'beforeunload-cancelled' } },
    } as BrowserShellElectronWebContentsCloseTabsResult),
    readNativeSnapshot: () => ({
      revision: 4,
      layoutRevision: 1,
      ids: [1, 2],
      states: [],
      groups: [],
    } as unknown as BrowserShellElectronWebContentsCurrentWindowSnapshot),
    resolveLiveNativeGroupId: () => null,
  } as unknown as Parameters<TabWorkspaceModel['bindNativeCapabilities']>[0])
  const groups = [group({
    id: 'project-chat:p1',
    kind: 'project-chat',
    projectId: 'p1',
    tabIds: [2],
    nativeGroupId: 41,
  })]
  model.foldNativeCommit({
    revision: 4,
    layoutRevision: 1,
    ids: [1, 2],
    activeTabId: 2,
  }, { groups })

  const outcome = await model.closeActiveTab({ activeTabId: 2 })
  assert.ok(outcome)
  assert.deepEqual(outcome.closedTabIds, [])
  assert.deepEqual(model.getLatest().groups, groups)
  assert.equal(model.getLatest().groups[0].emptyGroupOrderIndex, undefined)
})

test('adoptCommittedClose projects a compact authoritative close ACK without a snapshot', () => {
  const model = new TabWorkspaceModel()
  model.foldNativeCommit({
    revision: 7,
    layoutRevision: 4,
    ids: [1, 2, 3],
    activeTabId: 2,
  }, {
    groups: [group({ id: 'group-1', tabIds: [2, 3] })],
    splits: singleTabSlots([1, 2, 3], 2),
  })

  const outcome = model.adoptCommittedClose({
    acceptedRevision: 8,
    acceptedLayoutRevision: 5,
    snapshotDeferred: true,
    ids: [1, 3],
    activeTabId: 3,
    closedTabIds: [2],
    blockedTabIds: [],
    results: { 2: { closed: true } },
  } as BrowserShellElectronWebContentsCloseTabsResult, {
    cause: { source: 'radius', label: 'main-native-close-shortcut' },
  })

  assert.ok(outcome)
  assert.deepEqual(outcome.snapshot.orderedTabIds, [1, 3])
  assert.equal(outcome.snapshot.activeTabId, 3)
  assert.equal(outcome.snapshot.nativeRevision, 8)
  assert.equal(outcome.snapshot.nativeLayoutRevision, 5)
  assert.deepEqual(outcome.snapshot.groups[0]?.tabIds, [3])
  assert.deepEqual(
    outcome.snapshot.splits.slots.map((slot) => slot.root),
    [
      { kind: 'leaf', id: 'cell-1', tabId: 1 },
      { kind: 'leaf', id: 'cell-2', tabId: 3 },
    ],
  )
  assert.equal(outcome.snapshot.splits.activeSlotId, 'slot-2')
  assert.equal(outcome.snapshot.splits.focusedCellId, 'cell-2')
})

test('closeTabs commits one batch successor and only drains groups whose tabs closed', async () => {
  const model = new TabWorkspaceModel()
  const calls: Array<Record<string, unknown>> = []
  const committedSnapshot = {
    revision: 12,
    layoutRevision: 4,
    ids: [1, 4],
    activeTabId: 1,
    states: [
      { id: 1, groupId: -1, highlighted: true },
      { id: 4, groupId: 52, highlighted: false },
    ],
    groups: [{
      id: 52,
      groupId: 52,
      metadata: { radius: { group: { id: 'project-chat:p2', projectId: 'p2', kind: 'project-chat' } } },
    }],
  } as unknown as BrowserShellElectronWebContentsCurrentWindowSnapshot
  model.bindNativeCapabilities({
    closeTabs: async (options) => {
      calls.push(options as unknown as Record<string, unknown>)
      return {
        acceptedRevision: 12,
        acceptedLayoutRevision: 4,
        snapshot: committedSnapshot,
        activeTabId: 1,
        closedTabIds: [2, 3],
        blockedTabIds: [],
        results: { 2: { closed: true }, 3: { closed: true } },
      } as BrowserShellElectronWebContentsCloseTabsResult
    },
    readNativeSnapshot: () => committedSnapshot,
    resolveLiveNativeGroupId: () => null,
  } as unknown as Parameters<TabWorkspaceModel['bindNativeCapabilities']>[0])
  model.foldNativeCommit({
    revision: 11,
    layoutRevision: 4,
    ids: [1, 2, 3, 4],
    activeTabId: 2,
    statesById: new Map([
      [1, { groupId: -1, highlighted: false }],
      [2, { groupId: 51, highlighted: true }],
      [3, { groupId: 51, highlighted: false }],
      [4, { groupId: 52, highlighted: false }],
    ]),
  }, {
    groups: [
      group({
        id: 'project-chat:p1',
        kind: 'project-chat',
        projectId: 'p1',
        tabIds: [2, 3],
        nativeGroupId: 51,
      }),
      group({
        id: 'project-chat:p2',
        kind: 'project-chat',
        projectId: 'p2',
        tabIds: [4],
        nativeGroupId: 52,
      }),
    ],
  })

  const outcome = await model.closeTabs([2, 3])
  assert.ok(outcome)
  assert.deepEqual(calls[0].tabIds, [2, 3])
  assert.equal(calls[0].nextActiveTabId, 1)
  assert.deepEqual(outcome.snapshot.orderedTabIds, [1, 4])
  const emptied = outcome.snapshot.groups.find((entry) => entry.projectId === 'p1')
  const survivor = outcome.snapshot.groups.find((entry) => entry.projectId === 'p2')
  assert.ok(emptied)
  assert.deepEqual(emptied.tabIds, [])
  assert.equal(emptied.nativeGroupId, undefined)
  assert.ok(survivor)
  assert.deepEqual(survivor.tabIds, [4])
  assert.equal(survivor.nativeGroupId, 52)
})

test('cancel split closes with the original pane as native successor without stealing a newer selection', async () => {
  for (const activeTabId of [3, 1]) {
    for (const preferred of [2, 3, 99]) {
      const model = new TabWorkspaceModel()
      const beforeLayout: TabSlotsState = {
        slots: [{ id: 'slot-split', root: { kind: 'split', id: 'split', axis: 'vertical',
          children: [1, 2, 3].map(tabId => ({ kind: 'leaf', id: `cell-${tabId}`, tabId })),
        } }], activeSlotId: 'slot-split', focusedCellId: `cell-${activeTabId}`,
      }
      model.foldNativeCommit({ revision: 10, layoutRevision: 5, ids: [1, 2, 3], activeTabId,
        statesById: new Map([1, 2, 3].map(id => [id, { id, groupId: 7 }])),
      }, { splits: beforeLayout, groups: [group({ id: 'project', nativeGroupId: 7, tabIds: [1, 2, 3] })] })
      const calls: Array<{ tabIds: readonly number[]; nextActiveTabId: number | null }> = []
      model.bindNativeCapabilities({
        closeTabs: async (options) => {
          calls.push(options)
          assert.equal(options.expectedRevision, 10)
          const survivor = options.nextActiveTabId
          const snapshot = {
            revision: 11, layoutRevision: 6, ids: [1, 2], activeTabId: survivor,
            layout: { slots: [{ id: 'slot-split', root: { kind: 'split', id: 'split', axis: 'vertical',
              children: [1, 2].map(tabId => ({ kind: 'leaf', id: `cell-${tabId}`, tabId })),
            } }], activeSlotId: 'slot-split', focusedCellId: `cell-${survivor}` },
            states: [1, 2].map(id => ({ id, groupId: 7, highlighted: id === survivor })),
            groups: [{ id: 7, groupId: 7, metadata: { radius: { group: { id: 'project' } } } }],
          } as BrowserShellElectronWebContentsCurrentWindowSnapshot
          return { acceptedRevision: 11, acceptedLayoutRevision: 6, snapshot,
            closedTabIds: [3], blockedTabIds: [], results: { 3: { closed: true } },
          } as BrowserShellElectronWebContentsCloseTabsResult
        },
        resolveLiveNativeGroupId: () => 7,
      } as Parameters<TabWorkspaceModel['bindNativeCapabilities']>[0])
      const outcome = await model.closeTabs([3], {
        nextActiveTabId: preferred, expectedRevision: 10,
        cause: { source: 'radius', label: 'native-shell.cancel-split-placeholder' },
      })
      assert.ok(outcome)
      assert.equal(calls.length, 1)
      assert.deepEqual(calls[0].tabIds, [3])
      if (activeTabId === 1) assert.equal(calls[0].nextActiveTabId, 1)
      else if (preferred === 2) assert.equal(calls[0].nextActiveTabId, 2)
      else assert.ok([1, 2].includes(calls[0].nextActiveTabId!))
      assert.deepEqual(outcome.snapshot.orderedTabIds, [1, 2])
      assert.equal(outcome.snapshot.activeTabId, calls[0].nextActiveTabId)
      assert.equal(outcome.snapshot.splits.focusedCellId, `cell-${calls[0].nextActiveTabId}`)
      assert.deepEqual(outcome.snapshot.groups.find(g => g.id === 'project')?.tabIds, [1, 2])
    }
  }
})

test('createActiveTab folds compact native identity into order, active state, and slots', async () => {
  const model = new TabWorkspaceModel()
  const calls: Array<{ url: string; options: Record<string, unknown> }> = []
  model.bindNativeCapabilities({
    createActiveTab: async (url, options) => {
      calls.push({ url, options: options as unknown as Record<string, unknown> })
      return {
        tabId: 3,
        acceptedRevision: 6,
        acceptedLayoutRevision: 2,
        ids: [1, 3, 2],
        index: 1,
        snapshotDeferred: true,
        state: { groupId: -1, pinned: false, url },
      }
    },
    readNativeSnapshot: () => ({
      revision: 6,
      layoutRevision: 2,
      ids: [1, 3, 2],
      states: [],
      groups: [],
    } as unknown as BrowserShellElectronWebContentsCurrentWindowSnapshot),
    resolveLiveNativeGroupId: () => null,
  } as unknown as Parameters<TabWorkspaceModel['bindNativeCapabilities']>[0])
  model.foldNativeCommit({
    revision: 5,
    layoutRevision: 2,
    ids: [1, 2],
    activeTabId: 1,
    statesById: new Map([
      [1, { highlighted: true, pinned: false, groupId: -1 }],
      [2, { highlighted: false, pinned: false, groupId: -1 }],
    ]),
  })

  const outcome = await model.createActiveTab('https://example.test/', {
    placement: { index: 1 },
    pinned: false,
  })
  assert.ok(outcome)
  assert.equal(calls[0].url, 'https://example.test/')
  assert.deepEqual(calls[0].options.placement, { index: 1 })
  assert.deepEqual(outcome.snapshot.orderedTabIds, [1, 3, 2])
  assert.equal(outcome.snapshot.activeTabId, 3)
  assert.equal((outcome.snapshot.statesById.get(3) as { highlighted?: boolean }).highlighted, true)
  assert.equal((outcome.snapshot.statesById.get(1) as { highlighted?: boolean }).highlighted, false)
  assert.ok(outcome.snapshot.splits.slots.some((slot) =>
    slot.root.kind === 'leaf' && slot.root.tabId === 3))
})

test('promoteActiveTab folds a warm detached tab as an active compact create', () => {
  const model = new TabWorkspaceModel()
  let promoteOptions: unknown = null
  model.bindNativeCapabilities({
    promoteActiveTab: (_tabId, options) => {
      promoteOptions = options
      return {
        tabId: 4,
        acceptedRevision: 6,
        acceptedLayoutRevision: 2,
        ids: [1, 4],
        index: 1,
        state: { groupId: -1, pinned: false, highlighted: true },
      }
    },
    readNativeSnapshot: () => ({
      revision: 6,
      layoutRevision: 2,
      ids: [1, 4],
      states: [],
      groups: [],
    } as unknown as BrowserShellElectronWebContentsCurrentWindowSnapshot),
    resolveLiveNativeGroupId: () => null,
  } as unknown as Parameters<TabWorkspaceModel['bindNativeCapabilities']>[0])
  model.foldNativeCommit({
    revision: 5,
    layoutRevision: 2,
    ids: [1],
    activeTabId: 1,
    statesById: new Map([[1, { highlighted: true, groupId: -1, pinned: false }]]),
  })

  const outcome = model.promoteActiveTab(4, { placement: { index: 1 } })
  assert.ok(outcome)
  assert.deepEqual(promoteOptions, {
    cause: { source: 'radius', label: 'workspace.promote-active-tab' },
    placement: { index: 1 },
  })
  assert.deepEqual(outcome.snapshot.orderedTabIds, [1, 4])
  assert.equal(outcome.snapshot.activeTabId, 4)
  assert.equal((outcome.snapshot.statesById.get(1) as { highlighted?: boolean }).highlighted, false)
  assert.equal((outcome.snapshot.statesById.get(4) as { highlighted?: boolean }).highlighted, true)
})

test('new-tab destination joins a live group with final metadata and member index', () => {
  const model = new TabWorkspaceModel()
  const target = group({
    id: 'group-a',
    name: 'Pinned work',
    nativeGroupId: 17,
    pinned: true,
    tabIds: [1, 2],
  })
  model.bindNativeCapabilities({
    resolveLiveNativeGroupId: () => 17,
  } as unknown as Parameters<TabWorkspaceModel['bindNativeCapabilities']>[0])
  model.foldNativeCommit({ revision: 1, layoutRevision: 1, ids: [1, 2], activeTabId: 2 })
  model.foldWorkspaceChange({ groups: [target] })

  const destination = model.resolveNewTabGroupDestination(target.id)
  assert.ok(destination)
  assert.equal(destination.workspaceGroupId, target.id)
  assert.equal(destination.group.groupId, 17)
  assert.equal(destination.group.index, 2)
  assert.equal(destination.group.title, 'Pinned work')
  assert.equal(
    ((destination.group.metadata as { radius?: { group?: { pinned?: boolean } } })
      .radius?.group?.pinned),
    true,
  )
})

test('new-tab destination materializes an empty pinned project group in its section slot', () => {
  const model = new TabWorkspaceModel()
  const existing = group({ id: 'group-a', nativeGroupId: 8, pinned: true, tabIds: [1] })
  const target = group({
    id: 'project-chat:p1',
    name: 'Project One',
    kind: 'project-chat',
    projectId: 'p1',
    pinned: true,
    tabIds: [],
  })
  model.bindNativeCapabilities({
    resolveLiveNativeGroupId: (candidate) =>
      typeof candidate === 'string' || candidate.id === target.id ? null : 8,
    readNativeSnapshot: () => ({
      revision: 1,
      layoutRevision: 1,
      ids: [1],
      states: [{ id: 1, groupId: 8, highlighted: true, pinned: false }],
      groups: [{ id: 8, groupId: 8, index: 0, collapsed: false, color: 'blue' }],
    } as unknown as BrowserShellElectronWebContentsCurrentWindowSnapshot),
  } as unknown as Parameters<TabWorkspaceModel['bindNativeCapabilities']>[0])
  model.foldNativeCommit({ revision: 1, layoutRevision: 1, ids: [1], activeTabId: 1 })
  model.foldWorkspaceChange({ groups: [existing, target] })

  const destination = model.resolveNewTabGroupDestination(target.id, { index: 0 })
  assert.ok(destination)
  assert.equal(destination.group.groupId, undefined)
  assert.deepEqual(destination.group.groupPlacement, { index: 0 })
  assert.equal(destination.group.title, 'Project One')
  const metadata = destination.group.metadata as {
    radius?: { group?: { id?: string; pinned?: boolean; projectId?: string } }
  }
  assert.equal(metadata.radius?.group?.id, target.id)
  assert.equal(metadata.radius?.group?.pinned, true)
  assert.equal(metadata.radius?.group?.projectId, 'p1')
})

test('active create seeds a new project group from the compact native acknowledgement', async () => {
  const model = new TabWorkspaceModel()
  const target = group({
    id: 'project-chat:p1',
    name: 'Project One',
    kind: 'project-chat',
    projectId: 'p1',
    pinned: true,
    tabIds: [],
  })
  let createOptions: Record<string, unknown> | null = null
  let snapshotReads = 0
  model.bindNativeCapabilities({
    createActiveTab: async (url, options) => {
      createOptions = options as unknown as Record<string, unknown>
      return {
        tabId: 3,
        acceptedRevision: 6,
        acceptedLayoutRevision: 2,
        ids: [1, 3],
        index: 1,
        snapshotDeferred: true,
        state: { groupId: 23, pinned: false, url },
      }
    },
    readNativeSnapshot: () => {
      snapshotReads += 1
      return {
        revision: 5,
        layoutRevision: 2,
        ids: [1],
        states: [{ id: 1, groupId: -1, highlighted: true, pinned: false }],
        groups: [],
      } as unknown as BrowserShellElectronWebContentsCurrentWindowSnapshot
    },
    resolveLiveNativeGroupId: () => null,
  } as unknown as Parameters<TabWorkspaceModel['bindNativeCapabilities']>[0])
  model.foldNativeCommit({
    revision: 5,
    layoutRevision: 2,
    ids: [1],
    activeTabId: 1,
    statesById: new Map([[1, { highlighted: true, pinned: false, groupId: -1 }]]),
  })

  const destination = model.resolveNewTabGroupDestination(target)
  assert.ok(destination)
  assert.equal(snapshotReads, 0)
  const outcome = await model.createActiveTab('radius://newtab/?projectAttached=1', {
    group: destination.group,
    workspaceGroup: destination.workspaceGroup,
    workspaceGroupId: destination.workspaceGroupId,
  })

  assert.ok(outcome)
  assert.equal((createOptions?.group as { title?: string }).title, 'Project One')
  assert.deepEqual(outcome.snapshot.orderedTabIds, [1, 3])
  assert.equal((outcome.snapshot.statesById.get(3) as { groupId?: number }).groupId, 23)
  const createdGroup = outcome.snapshot.groups.find((candidate) => candidate.id === target.id)
  assert.ok(createdGroup)
  assert.deepEqual(createdGroup.tabIds, [3])
  assert.equal(createdGroup.nativeGroupId, 23)
  assert.equal(createdGroup.projectId, 'p1')
})

test('createTabInNewGroup creates and places a project group with one compact native acknowledgement', () => {
  const model = new TabWorkspaceModel()
  const creates: BrowserShellElectronWebContentsCreateGroupedTabOptions[] = []
  model.bindNativeCapabilities({
    createGroupedTab: (options) => {
      creates.push(options)
      return {
        tabId: 101,
        groupId: 40,
        activeTabId: 101,
        acceptedRevision: 8,
        acceptedLayoutRevision: 2,
        snapshotDeferred: true,
        index: 1,
        state: { id: 101, groupId: 40, highlighted: true },
      }
    },
    resolveLiveNativeGroupId: (candidate) => {
      const id = typeof candidate === 'string' ? candidate : candidate.id
      return id === 'project-chat:p1' ? 11 : id === 'project-chat:p2' ? 22 : id === 'group-tabs' ? 30 : null
    },
  } as unknown as Parameters<TabWorkspaceModel['bindNativeCapabilities']>[0])
  model.foldNativeCommit({
    revision: 7,
    layoutRevision: 2,
    ids: [10, 20, 99],
    activeTabId: 10,
    statesById: new Map([
      [10, { groupId: 11, highlighted: true }],
      [20, { groupId: 30, highlighted: false }],
      [99, { groupId: -1, highlighted: false }],
    ]),
  }, {
    groups: [
      group({ id: 'project-chat:p1', kind: 'project-chat', projectId: 'p1', pinned: true, tabIds: [10] }),
      group({ id: 'project-chat:p2', kind: 'project-chat', projectId: 'p2', pinned: true, tabIds: [] }),
      group({ id: 'group-tabs', pinned: true, tabIds: [20] }),
    ],
  })

  const outcome = model.createTabInNewGroup({
    createTab: { url: 'about:blank#project-three', active: true },
    name: 'Project Three',
    kind: 'project-chat',
    pinned: true,
    pinnedGroupIndex: 2,
    projectId: 'p3',
  })

  assert.ok(outcome)
  assert.equal(creates.length, 1)
  assert.equal(creates[0].expectedRevision, 7)
  assert.deepEqual(creates[0].group.groupPlacement, { afterGroup: 22 })
  assert.deepEqual(
    outcome.groups.filter((entry) => entry.pinned).map((entry) => entry.id),
    ['project-chat:p1', 'project-chat:p2', outcome.groupId, 'group-tabs'],
  )
  assert.equal(outcome.tabId, 101)
  assert.deepEqual(outcome.snapshot.orderedTabIds, [10, 101, 20, 99])
  assert.equal(outcome.snapshot.activeTabId, 101)
})

test('createTabInExistingGroup rehydrates an empty project group at its native slot in one commit', () => {
  const model = new TabWorkspaceModel()
  const creates: BrowserShellElectronWebContentsCreateGroupedTabOptions[] = []
  model.bindNativeCapabilities({
    createGroupedTab: (options) => {
      creates.push(options)
      return {
        tabId: 303,
        groupId: 22,
        activeTabId: 10,
        acceptedRevision: 9,
        acceptedLayoutRevision: 2,
        snapshotDeferred: true,
        index: 1,
        state: { id: 303, groupId: 22, highlighted: false },
      }
    },
    resolveLiveNativeGroupId: (candidate) => {
      const id = typeof candidate === 'string' ? candidate : candidate.id
      return id === 'project-chat:p1' ? 11 : id === 'project-chat:p2' ? 22 : null
    },
  } as unknown as Parameters<TabWorkspaceModel['bindNativeCapabilities']>[0])
  model.foldNativeCommit({
    revision: 8,
    layoutRevision: 2,
    ids: [10, 99],
    activeTabId: 10,
    statesById: new Map([
      [10, { groupId: 11, highlighted: true }],
      [99, { groupId: -1, highlighted: false }],
    ]),
  }, {
    groups: [
      group({ id: 'project-chat:p1', kind: 'project-chat', projectId: 'p1', tabIds: [10], nativeGroupId: 11 }),
      group({
        id: 'project-chat:p2',
        kind: 'project-chat',
        projectId: 'p2',
        tabIds: [],
        emptyGroupOrderIndex: 1,
      }),
    ],
  })

  const outcome = model.createTabInExistingGroup({
    createTab: { url: 'about:blank#project-two', active: false },
    groupId: 'project-chat:p2',
  })

  assert.ok(outcome)
  assert.equal(creates.length, 1)
  assert.equal(creates[0].expectedRevision, 8)
  assert.equal(creates[0].group.groupId, 22)
  assert.equal(creates[0].group.index, 0)
  assert.equal(
    (creates[0].group.metadata as { radius?: { group?: { emptyGroupOrderIndex?: number } } })
      .radius?.group?.emptyGroupOrderIndex,
    undefined,
  )
  assert.deepEqual(outcome.snapshot.orderedTabIds, [10, 303, 99])
  assert.equal(outcome.snapshot.activeTabId, 10)
  assert.deepEqual(outcome.groups.map((entry) => entry.id), ['project-chat:p1', 'project-chat:p2'])
  assert.deepEqual(outcome.groups[1].tabIds, [303])
  assert.equal(outcome.groups[1].nativeGroupId, 22)
})

test('closeActiveTab keeps explicit last-tab replacement opt-in in the model', async () => {
  const model = new TabWorkspaceModel()
  const events: string[] = []
  const emptySnapshot = {
    revision: 2,
    layoutRevision: 1,
    ids: [],
    activeTabId: null,
    states: [],
    groups: [],
  } as unknown as BrowserShellElectronWebContentsCurrentWindowSnapshot
  model.bindNativeCapabilities({
    closeActiveTab: async () => {
      events.push('native-close')
      return {
        acceptedRevision: 2,
        acceptedLayoutRevision: 1,
        snapshot: emptySnapshot,
        activeTabId: null,
        closedTabIds: [1],
        blockedTabIds: [],
        results: { 1: { closed: true } },
      } as BrowserShellElectronWebContentsCloseTabsResult
    },
    readNativeSnapshot: () => emptySnapshot,
    resolveLiveNativeGroupId: () => null,
  } as unknown as Parameters<TabWorkspaceModel['bindNativeCapabilities']>[0])
  model.foldNativeCommit({
    revision: 1,
    layoutRevision: 1,
    ids: [1],
    activeTabId: 1,
  })

  const outcome = await model.closeActiveTab({ lastTabPolicy: 'replace' })
  assert.ok(outcome)
  assert.deepEqual(events, ['native-close'])
  assert.equal(outcome.lastTabDisposition, 'replace')
})

test('an old auto-replacement marker cannot close a normal window on its next close', async () => {
  const model = new TabWorkspaceModel()
  const emptySnapshot = {
    revision: 2,
    layoutRevision: 1,
    ids: [],
    activeTabId: null,
    states: [],
    groups: [],
  } as unknown as BrowserShellElectronWebContentsCurrentWindowSnapshot
  model.bindNativeCapabilities({
    closeActiveTab: async () => ({
      acceptedRevision: 2,
      acceptedLayoutRevision: 1,
      snapshot: emptySnapshot,
      activeTabId: null,
      closedTabIds: [1],
      blockedTabIds: [],
      results: { 1: { closed: true } },
    } as BrowserShellElectronWebContentsCloseTabsResult),
    readNativeSnapshot: () => emptySnapshot,
    resolveLiveNativeGroupId: () => null,
  } as unknown as Parameters<TabWorkspaceModel['bindNativeCapabilities']>[0])
  model.foldNativeCommit({
    revision: 1,
    layoutRevision: 1,
    ids: [1],
    activeTabId: 1,
  })
  model.markAutoLastTabReplacement(1)

  const outcome = await model.closeActiveTab()
  assert.ok(outcome)
  assert.equal(outcome.lastTabDisposition, 'none')
  assert.deepEqual(outcome.snapshot.orderedTabIds, [])
  assert.equal(outcome.snapshot.activeTabId, null)
})

test('activateTab folds native selection and the matching recursive split cell together', () => {
  const model = new TabWorkspaceModel()
  model.bindNativeCapabilities({
    activateTab: (tabId) => ({
      success: true,
      handle: null,
      activeTabId: tabId,
      acceptedRevision: 12,
      acceptedLayoutRevision: 7,
    }),
    resolveLiveNativeGroupId: () => null,
  } as unknown as Parameters<TabWorkspaceModel['bindNativeCapabilities']>[0])
  model.foldNativeCommit({
    revision: 11,
    layoutRevision: 6,
    ids: [1, 2],
    activeTabId: 1,
    statesById: new Map([
      [1, { highlighted: true, needsAttention: false }],
      [2, { highlighted: false, needsAttention: true }],
    ]),
  }, {
    splits: {
      slots: [{
        id: 'slot-split',
        root: {
          kind: 'split',
          id: 'split-root',
          axis: 'horizontal',
          children: [
            { kind: 'leaf', id: 'cell-left', tabId: 1 },
            { kind: 'leaf', id: 'cell-right', tabId: 2 },
          ],
        },
      }],
      activeSlotId: 'slot-split',
      focusedCellId: 'cell-left',
    },
  })

  const outcome = model.activateTab(2, { focusedCellId: 'cell-right' })
  assert.ok(outcome)
  assert.equal(outcome.snapshot.activeTabId, 2)
  assert.equal(outcome.snapshot.splits.focusedCellId, 'cell-right')
  assert.equal(outcome.snapshot.nativeRevision, 12)
  assert.equal((outcome.snapshot.statesById.get(1) as { highlighted: boolean }).highlighted, false)
  assert.equal((outcome.snapshot.statesById.get(2) as { highlighted: boolean }).highlighted, true)
  assert.equal((outcome.snapshot.statesById.get(2) as { needsAttention: boolean }).needsAttention, false)
})

test('activateTab leaves the workspace generation untouched when Chromium rejects it', () => {
  const model = new TabWorkspaceModel()
  model.bindNativeCapabilities({
    activateTab: () => ({
      success: false,
      error: 'not in current window',
      handle: null,
      activeTabId: 1,
      acceptedRevision: 4,
      acceptedLayoutRevision: 2,
    }),
    resolveLiveNativeGroupId: () => null,
  } as unknown as Parameters<TabWorkspaceModel['bindNativeCapabilities']>[0])
  model.foldNativeCommit({ revision: 4, layoutRevision: 2, ids: [1, 2], activeTabId: 1 })
  const before = model.getLatest()

  const outcome = model.activateTab(2)
  assert.ok(outcome)
  assert.equal(outcome.snapshot, before)
  assert.equal(model.getLatest(), before)
})

test('activateAdjacentTabSlot folds Chromium focused-cell identity into workspace geometry', () => {
  const model = new TabWorkspaceModel()
  model.bindNativeCapabilities({
    activateAdjacentTabSlot: () => ({
      success: true,
      changed: true,
      focusedCellId: 'cell-2',
      handle: null,
      activeTabId: 2,
      acceptedRevision: 9,
      acceptedLayoutRevision: 5,
    }),
    resolveLiveNativeGroupId: () => null,
  } as unknown as Parameters<TabWorkspaceModel['bindNativeCapabilities']>[0])
  model.foldNativeCommit({ revision: 8, layoutRevision: 4, ids: [1, 2], activeTabId: 1 }, {
    splits: {
      slots: [
        { id: 'slot-1', root: { kind: 'leaf', id: 'cell-1', tabId: 1 } },
        { id: 'slot-2', root: { kind: 'leaf', id: 'cell-2', tabId: 2 } },
      ],
      activeSlotId: 'slot-1',
      focusedCellId: 'cell-1',
    },
  })

  const outcome = model.activateAdjacentTabSlot('next')
  assert.ok(outcome)
  assert.equal(outcome.snapshot.activeTabId, 2)
  assert.equal(outcome.snapshot.splits.activeSlotId, 'slot-2')
  assert.equal(outcome.snapshot.splits.focusedCellId, 'cell-2')
})

test('numbered slot activation uses the native result and remembers the selected split pane', () => {
  const model = new TabWorkspaceModel()
  const targets: Array<number | 'last'> = []
  model.bindNativeCapabilities({
    activateTabSlot: (target: number | 'last') => {
      targets.push(target)
      return { success: true, changed: true, handle: null,
        focusedCellId: 'cell-2', activeTabId: 2, acceptedRevision: 9, acceptedLayoutRevision: 5 }
    },
    resolveLiveNativeGroupId: () => null,
  } as unknown as Parameters<TabWorkspaceModel['bindNativeCapabilities']>[0])
  const splits = splitPairAndSingleSlots([1, 2], 3)
  model.foldNativeCommit({ revision: 8, layoutRevision: 4, ids: [1, 2, 3], activeTabId: 3 }, { splits })
  for (const target of [0, 'last'] as const) {
    const result = model.activateTabSlot(target)
    assert.ok(result)
    assert.equal(result.snapshot.activeTabId, 2)
    assert.equal(result.snapshot.splits.activeSlotId, 'slot-split-1-2')
    assert.equal(result.snapshot.splits.focusedCellId, 'cell-2')
    assert.deepEqual(result.snapshot.orderedTabIds, [1, 2, 3])
  }
  assert.deepEqual(targets, [0, 'last'])
})

test('rejected numbered activation cannot invent a local selection', () => {
  const model = new TabWorkspaceModel()
  model.bindNativeCapabilities({
    activateTabSlot: () => ({ success: false, changed: false, handle: null,
      activeTabId: null, focusedCellId: null, acceptedRevision: 8, acceptedLayoutRevision: 4 }),
    resolveLiveNativeGroupId: () => null,
  } as unknown as Parameters<TabWorkspaceModel['bindNativeCapabilities']>[0])
  model.foldNativeCommit({ revision: 8, layoutRevision: 4, ids: [1, 2], activeTabId: 1 })
  const before = model.getLatest()
  assert.equal(model.activateTabSlot(1)?.snapshot, before)
  assert.equal(model.getLatest(), before)
})

test('splitTabs commits membership, activation, inherited group membership, and geometry together', () => {
  const model = new TabWorkspaceModel()
  let transaction: BrowserShellElectronWebContentsTabTransaction | null = null
  const snapshot = {
    revision: 15,
    layoutRevision: 8,
    ids: [1, 2],
    activeTabId: 2,
    states: [
      { id: 1, groupId: 70, highlighted: false },
      { id: 2, groupId: 70, highlighted: true },
    ],
    groups: [{
      id: 70,
      groupId: 70,
      tabIds: [1, 2],
      metadata: {
        radius: {
          group: {
            id: 'project-chat:p1',
            kind: 'project-chat',
            projectId: 'p1',
          },
        },
      },
    }],
    layout: {
      slots: [{
        id: 'slot-1',
        root: {
          kind: 'split',
          id: 'split-1',
          axis: 'horizontal',
          children: [
            { kind: 'leaf', id: 'cell-1', tabId: 1 },
            { kind: 'leaf', id: 'cell-2', tabId: 2 },
          ],
        },
      }],
      activeSlotId: 'slot-1',
      focusedCellId: 'cell-2',
    },
  } as unknown as BrowserShellElectronWebContentsCurrentWindowSnapshot
  model.bindNativeCapabilities({
    applyTransaction: (nextTransaction) => {
      transaction = nextTransaction
      return {
        acceptedRevision: 15,
        acceptedLayoutRevision: 8,
        snapshot,
        createdTabs: {},
        createdTabIds: {},
        groupIds: {},
      }
    },
    resolveLiveNativeGroupId: () => 70,
  } as unknown as Parameters<TabWorkspaceModel['bindNativeCapabilities']>[0])
  model.foldNativeCommit({ revision: 14, layoutRevision: 7, ids: [1, 2], activeTabId: 1 }, {
    groups: [group({
      id: 'project-chat:p1',
      kind: 'project-chat',
      projectId: 'p1',
      tabIds: [1],
      nativeGroupId: 70,
    })],
    splits: {
      slots: [
        { id: 'slot-1', root: { kind: 'leaf', id: 'cell-1', tabId: 1 } },
        { id: 'slot-2', root: { kind: 'leaf', id: 'cell-2', tabId: 2 } },
      ],
      activeSlotId: 'slot-1',
      focusedCellId: 'cell-1',
    },
  })

  const outcome = model.splitTabs(1, [2], { direction: 'right', activeTabId: 2 })
  assert.ok(outcome)
  assert.deepEqual(transaction?.operations.map((operation) => operation.type), [
    'splitTabs',
    'activateTab',
  ])
  assert.equal(outcome.snapshot.activeTabId, 2)
  assert.equal(outcome.snapshot.splits.focusedCellId, 'cell-2')
  assert.deepEqual(outcome.snapshot.groups[0]?.tabIds, [1, 2])
})

test('splitWithNewTab folds one atomic create/split result with the requested active side', () => {
  const model = new TabWorkspaceModel()
  const snapshot = {
    revision: 4,
    layoutRevision: 3,
    ids: [1, 9],
    activeTabId: 1,
    states: [
      { id: 1, groupId: -1, highlighted: true },
      { id: 9, groupId: -1, highlighted: false },
    ],
    groups: [],
    layout: {
      slots: [{
        id: 'slot-split',
        root: {
          kind: 'split',
          id: 'split-root',
          axis: 'horizontal',
          children: [
            { kind: 'leaf', id: 'cell-new', tabId: 9 },
            { kind: 'leaf', id: 'cell-anchor', tabId: 1 },
          ],
        },
      }],
      activeSlotId: 'slot-split',
      focusedCellId: 'cell-anchor',
    },
  } as unknown as BrowserShellElectronWebContentsCurrentWindowSnapshot
  model.bindNativeCapabilities({
    splitWithNewTab: () => ({
      tabId: 9,
      acceptedRevision: 4,
      acceptedLayoutRevision: 3,
      snapshot,
    }),
    resolveLiveNativeGroupId: () => null,
  } as unknown as Parameters<TabWorkspaceModel['bindNativeCapabilities']>[0])
  model.foldNativeCommit({ revision: 3, layoutRevision: 2, ids: [1], activeTabId: 1 }, {
    splits: {
      slots: [{ id: 'slot-1', root: { kind: 'leaf', id: 'cell-anchor', tabId: 1 } }],
      activeSlotId: 'slot-1',
      focusedCellId: 'cell-anchor',
    },
  })

  const outcome = model.splitWithNewTab(1, 'about:blank', {
    direction: 'left',
    activeTab: 'anchor',
  })
  assert.ok(outcome)
  assert.equal(outcome.tabId, 9)
  assert.equal(outcome.snapshot.activeTabId, 1)
  assert.equal(outcome.snapshot.splits.focusedCellId, 'cell-anchor')
})

test('unsplit, move, and resize all fold their committed layout snapshots', () => {
  const model = new TabWorkspaceModel()
  const transactions: BrowserShellElectronWebContentsTabTransaction[] = []
  let revision = 20
  let layoutRevision = 10
  let layout: BrowserShellElectronWebContentsTabLayoutState = {
    slots: [{
      id: 'slot-split',
      root: {
        kind: 'split',
        id: 'split-root',
        axis: 'horizontal',
        children: [
          { kind: 'leaf', id: 'cell-1', tabId: 1 },
          { kind: 'leaf', id: 'cell-2', tabId: 2 },
        ],
        sizes: [1, 1],
      },
    }],
    activeSlotId: 'slot-split',
    focusedCellId: 'cell-2',
  }
  model.bindNativeCapabilities({
    applyTransaction: (transaction) => {
      transactions.push(transaction)
      revision += 1
      layoutRevision += 1
      const operation = transaction.operations[0]
      if (operation?.type === 'unsplitTab') {
        layout = {
          slots: [
            { id: 'slot-1', root: { kind: 'leaf', id: 'cell-1', tabId: 1 } },
            { id: 'slot-2', root: { kind: 'leaf', id: 'cell-2', tabId: 2 } },
          ],
          activeSlotId: 'slot-2',
          focusedCellId: 'cell-2',
        }
      } else if (operation?.type === 'setSplitSizes') {
        layout = {
          ...layout,
          slots: layout.slots.map((slot) => ({
            ...slot,
            root: slot.root.kind === 'split' ? { ...slot.root, sizes: [...operation.sizes] } : slot.root,
          })),
        }
      }
      const activeTabId = operation?.type === 'unsplitTab' ? 2 : 2
      return {
        acceptedRevision: revision,
        acceptedLayoutRevision: layoutRevision,
        snapshot: {
          revision,
          layoutRevision,
          ids: [1, 2],
          activeTabId,
          states: [
            { id: 1, groupId: -1, highlighted: activeTabId === 1 },
            { id: 2, groupId: -1, highlighted: activeTabId === 2 },
          ],
          groups: [],
          layout,
        },
        createdTabs: {},
        createdTabIds: {},
        groupIds: {},
      } as unknown as BrowserShellElectronWebContentsTabTransactionResult
    },
    resolveLiveNativeGroupId: () => null,
  } as unknown as Parameters<TabWorkspaceModel['bindNativeCapabilities']>[0])
  model.foldNativeCommit({ revision, layoutRevision, ids: [1, 2], activeTabId: 2 }, {
    splits: layout as TabSlotsState,
  })

  const moved = model.moveSplitTab(2, 'left', { expectedRevision: 20 })
  assert.ok(moved)
  assert.equal(moved.snapshot.nativeLayoutRevision, 11)
  assert.equal(transactions[0]?.expectedRevision, 20)

  const resized = model.setSplitSizes('split-root', [3, 2], {
    anchorTabId: 2,
    expectedRevision: 21,
  })
  assert.ok(resized)
  const resizedRoot = resized.snapshot.splits.slots[0]?.root
  assert.deepEqual(resizedRoot?.kind === 'split' ? resizedRoot.sizes : null, [3, 2])
  assert.equal(transactions[1]?.expectedRevision, 21)

  const unsplit = model.unsplitTab(2, { closeEmptyWindow: false })
  assert.ok(unsplit)
  assert.equal(unsplit.snapshot.splits.slots.length, 2)
  assert.deepEqual(transactions[2]?.operations, [
    { type: 'unsplitTab', tab: 2, options: { closeEmptyWindow: false } },
    { type: 'activateTab', tab: 2 },
  ])

  model.unsplitTab(1, { closeEmptyWindow: false, unsplitTabIds: [2, 2, 99] })
  assert.deepEqual(transactions[3]?.operations, [
    { type: 'unsplitTab', tab: 2, options: { closeEmptyWindow: false } },
    { type: 'activateTab', tab: 1 },
  ], 'the listed tabs leave the split in one transaction; unknown and repeated ids are dropped')
  assert.equal(model.unsplitTab(1, { unsplitTabIds: [99] }), null)
  assert.equal(transactions.length, 4)
})
