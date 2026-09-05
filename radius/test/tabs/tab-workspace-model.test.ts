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
    operationId: 'op-adopt',
    liveHandleIds: new Set([1, 2, 3]),
  })
  assert.ok(outcome)
  assert.equal(transactions.length, 1)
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
    liveHandleIds: new Set([1, 2, 3]),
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

test('closeActiveTab decides last-tab replacement in the model', async () => {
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

test('untouched model-owned last-tab replacement closes the window on its next close', async () => {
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
  assert.equal(outcome.lastTabDisposition, 'close-window')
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

  const moved = model.moveSplitTab(2, 'left')
  assert.ok(moved)
  assert.equal(moved.snapshot.nativeLayoutRevision, 11)

  const resized = model.setSplitSizes('split-root', [3, 2], 2)
  assert.ok(resized)
  const resizedRoot = resized.snapshot.splits.slots[0]?.root
  assert.deepEqual(resizedRoot?.kind === 'split' ? resizedRoot.sizes : null, [3, 2])

  const unsplit = model.unsplitTab(2, { closeEmptyWindow: false })
  assert.ok(unsplit)
  assert.equal(unsplit.snapshot.splits.slots.length, 2)
})
