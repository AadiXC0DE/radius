import test from 'node:test'
import assert from 'node:assert/strict'

import { TabWorkspaceModel } from '../../src/renderer/features/tabs/workspace/tab-workspace-model'
import type { TabGroup } from '../../src/renderer/features/tabs/groups/tab-groups'
import {
  findSlotContainingTab,
  visibleTabIds,
  type TabSlotsState,
} from '../../src/renderer/features/tabs/lib/tab-slots'

type NativeCapabilities = Parameters<TabWorkspaceModel['bindNativeCapabilities']>[0]
type TransactionResult = BrowserShellElectronWebContentsTabTransactionResult
type NativeState = { id: number, pinned?: boolean, groupId?: number }

function group(partial: Partial<TabGroup> & { id: string }): TabGroup {
  return {
    name: partial.id,
    tabIds: [],
    collapsed: false,
    createdAt: 1,
    ...partial,
  } as TabGroup
}

function leafSlot(tabId: number) {
  return { id: `slot-${tabId}`, root: { kind: 'leaf' as const, id: `cell-${tabId}`, tabId } }
}

function splitSlot(tabIds: readonly number[]) {
  return {
    id: `slot-split-${tabIds.join('-')}`,
    root: {
      kind: 'split' as const,
      id: `split-${tabIds.join('-')}`,
      axis: 'horizontal' as const,
      children: tabIds.map((tabId) => ({ kind: 'leaf' as const, id: `cell-${tabId}`, tabId })),
    },
  }
}

function slotsFor(order: readonly (number | readonly number[])[]): TabSlotsState {
  const slots = order.map((entry) => typeof entry === 'number' ? leafSlot(entry) : splitSlot(entry))
  return { slots, activeSlotId: slots[0]?.id ?? null, focusedCellId: null }
}

/**
 * A small stand-in for Chromium's transaction layer: a `setPinned` request for
 * one tab applies to every leaf of the split that contains it (the fork's
 * expandHandlesToContainingTabLayoutSlots), and pinned tabs are ordered first.
 */
function chromiumLikePinTransactions(
  model: TabWorkspaceModel,
  initial: { ids: number[], states: NativeState[], layout: TabSlotsState, revision: number },
) {
  const transactions: BrowserShellElectronWebContentsTabTransaction[] = []
  let ids = [...initial.ids]
  let states = initial.states.map((state) => ({ ...state }))
  let revision = initial.revision
  const capabilities = {
    applyTransaction: (transaction: BrowserShellElectronWebContentsTabTransaction) => {
      transactions.push(transaction)
      for (const operation of transaction.operations) {
        if (operation.type !== 'setPinned') throw new Error(`unexpected ${operation.type}`)
        const requested = (operation.tabs ?? [operation.tab]) as number[]
        const expanded = new Set<number>()
        for (const tabId of requested) {
          const slot = findSlotContainingTab(initial.layout, tabId)
          for (const leaf of slot ? visibleTabIds(slot.root) : [tabId]) expanded.add(leaf)
        }
        states = states.map((state) => expanded.has(state.id)
          ? { ...state, pinned: operation.pinned, ...(operation.pinned ? { groupId: -1 } : {}) }
          : state)
        const pinnedSet = new Set(states.filter((state) => state.pinned).map((state) => state.id))
        ids = [...ids.filter((id) => pinnedSet.has(id)), ...ids.filter((id) => !pinnedSet.has(id))]
      }
      revision += 1
      return {
        acceptedRevision: revision,
        acceptedLayoutRevision: 1,
        snapshot: {
          revision,
          layoutRevision: 1,
          ids,
          activeTabId: ids[0],
          states,
          groups: [],
          layout: initial.layout,
          validation: { valid: true, issues: [] },
        },
        createdTabs: {},
        createdTabIds: {},
        groupIds: {},
      } as unknown as TransactionResult
    },
    resolveLiveNativeGroupId: () => null,
  }
  model.bindNativeCapabilities(capabilities as unknown as NativeCapabilities)
  return transactions
}

function seed(
  model: TabWorkspaceModel,
  input: { ids: number[], states: NativeState[], layout: TabSlotsState, groups?: TabGroup[] },
) {
  model.foldNativeCommit({
    revision: 5,
    layoutRevision: 1,
    ids: input.ids,
    statesById: new Map(input.states.map((state) => [state.id, state])),
    activeTabId: input.ids[0] ?? null,
  }, { splits: input.layout, groups: input.groups ?? [] })
}

function pinnedIds(model: TabWorkspaceModel): number[] {
  const latest = model.getLatest()
  return latest.orderedTabIds.filter((tabId) =>
    (latest.statesById.get(tabId) as { pinned?: boolean } | undefined)?.pinned === true)
}

function slotLeaves(model: TabWorkspaceModel): number[][] {
  return model.getLatest().splits.slots.map((slot) => visibleTabIds(slot.root))
}

test('pinning one side of a split pins every leaf and keeps the split together', () => {
  const model = new TabWorkspaceModel()
  const layout = slotsFor([4, [1, 2], 3])
  const states = [
    { id: 4, pinned: true, groupId: -1 },
    { id: 1, pinned: false, groupId: 19 },
    { id: 2, pinned: false, groupId: 19 },
    { id: 3, pinned: false, groupId: -1 },
  ]
  seed(model, {
    ids: [4, 1, 2, 3],
    states,
    layout,
    groups: [group({ id: 'group-a', nativeGroupId: 19, tabIds: [1, 2] })],
  })
  const transactions = chromiumLikePinTransactions(model, { ids: [4, 1, 2, 3], states, layout, revision: 5 })

  const outcome = model.setTabPinned(2, true)

  assert.ok(outcome)
  assert.equal(outcome.changed, true)
  assert.equal(transactions.length, 1, 'one native transaction pins the whole split')
  assert.deepEqual(pinnedIds(model), [4, 1, 2])
  assert.deepEqual(
    model.getLatest().groups.flatMap((entry) => entry.tabIds),
    [],
    'both leaves leave their tab group when the split is pinned',
  )
  assert.ok(
    slotLeaves(model).some((leaves) => leaves.join(',') === '1,2'),
    'the split slot still holds both leaves',
  )
})

test('unpinning one side of a split unpins every leaf and places the block after the pinned band', () => {
  const model = new TabWorkspaceModel()
  const layout = slotsFor([4, [1, 2], 3])
  const states = [
    { id: 4, pinned: true, groupId: -1 },
    { id: 1, pinned: true, groupId: -1 },
    { id: 2, pinned: true, groupId: -1 },
    { id: 3, pinned: false, groupId: -1 },
  ]
  seed(model, { ids: [4, 1, 2, 3], states, layout })
  const transactions = chromiumLikePinTransactions(model, { ids: [4, 1, 2, 3], states, layout, revision: 5 })

  const outcome = model.setTabPinned(1, false, { index: 0 })

  assert.ok(outcome)
  assert.equal(transactions.length, 1)
  const operation = transactions[0]?.operations[0]
  assert.equal(operation?.type, 'setPinned')
  assert.deepEqual(
    operation?.type === 'setPinned' ? operation.options?.placement : undefined,
    { index: 1 },
    'the split sibling is part of the moving block, not part of the remaining pinned band',
  )
  assert.deepEqual(pinnedIds(model), [4])
  assert.ok(slotLeaves(model).some((leaves) => leaves.join(',') === '1,2'))
})

test('a fully pinned split is a no-op, but a half-pinned split is repaired', () => {
  const layout = slotsFor([[1, 2], 3])
  const fully = new TabWorkspaceModel()
  const fullyStates = [
    { id: 1, pinned: true }, { id: 2, pinned: true }, { id: 3, pinned: false },
  ]
  seed(fully, { ids: [1, 2, 3], states: fullyStates, layout })
  const fullyTransactions = chromiumLikePinTransactions(fully, {
    ids: [1, 2, 3], states: fullyStates, layout, revision: 5,
  })
  const noop = fully.setTabPinned(1, true)
  assert.equal(noop?.changed, false)
  assert.equal(fullyTransactions.length, 0)

  const half = new TabWorkspaceModel()
  const halfStates = [
    { id: 1, pinned: true }, { id: 2, pinned: false }, { id: 3, pinned: false },
  ]
  seed(half, { ids: [1, 2, 3], states: halfStates, layout })
  const halfTransactions = chromiumLikePinTransactions(half, {
    ids: [1, 2, 3], states: halfStates, layout, revision: 5,
  })
  const repaired = half.setTabPinned(1, true)
  assert.equal(repaired?.changed, true)
  assert.equal(halfTransactions.length, 1)
  assert.deepEqual(pinnedIds(half), [1, 2])
})

test('pinning a tab that is not in a split pins only that tab', () => {
  const model = new TabWorkspaceModel()
  const layout = slotsFor([1, 2, 3])
  const states = [
    { id: 1, pinned: false, groupId: 19 },
    { id: 2, pinned: false, groupId: 19 },
    { id: 3, pinned: false, groupId: -1 },
  ]
  seed(model, {
    ids: [1, 2, 3],
    states,
    layout,
    groups: [group({ id: 'group-a', nativeGroupId: 19, tabIds: [1, 2] })],
  })
  const transactions = chromiumLikePinTransactions(model, { ids: [1, 2, 3], states, layout, revision: 5 })

  const outcome = model.setTabPinned(2, true)

  assert.ok(outcome)
  const operation = transactions[0]?.operations[0]
  assert.equal(operation?.type === 'setPinned' ? operation.tab : undefined, 2)
  assert.deepEqual(pinnedIds(model), [2])
  assert.deepEqual(model.getLatest().groups.find((entry) => entry.id === 'group-a')?.tabIds, [1])
})

test('re-adding a project re-pins its existing unpinned project group', () => {
  const model = new TabWorkspaceModel()
  const transactions: BrowserShellElectronWebContentsTabTransaction[] = []
  const baseSnapshot = {
    revision: 4,
    layoutRevision: 1,
    ids: [1, 2],
    activeTabId: 1,
    states: [{ id: 1 }, { id: 2, groupId: 71 }],
    groups: [{
      id: 71,
      groupId: 71,
      index: 1,
      title: 'Repo',
      collapsed: false,
      metadata: { radius: { group: { id: 'project-group' } } },
    }],
    layout: slotsFor([1, 2]),
  } as unknown as BrowserShellElectronWebContentsCurrentWindowSnapshot
  model.foldNativeCommit({
    revision: 4,
    layoutRevision: 1,
    ids: [1, 2],
    statesById: new Map([[1, {}], [2, { groupId: 71 }]]),
    activeTabId: 1,
  }, {
    splits: slotsFor([1, 2]),
    groups: [group({
      id: 'project-group',
      name: 'Repo',
      kind: 'project-chat',
      projectId: 'project-1',
      pinned: false,
      nativeGroupId: 71,
      tabIds: [2],
    })],
  })
  model.bindNativeCapabilities({
    applyTransaction: (transaction: BrowserShellElectronWebContentsTabTransaction) => {
      transactions.push(transaction)
      // Chromium applies updateTabGroup properties (title + Radius metadata).
      const update = transaction.operations.find((operation) => operation.type === 'updateTabGroup')
      const properties = update?.type === 'updateTabGroup' ? update.properties : {}
      return {
        acceptedRevision: 5,
        acceptedLayoutRevision: 1,
        snapshot: {
          ...baseSnapshot,
          revision: 5,
          ids: [2, 1],
          states: [{ id: 2, groupId: 71 }, { id: 1, groupId: 71 }],
          groups: baseSnapshot.groups.map((entry) => ({ ...entry, ...properties })),
        },
        createdTabs: {},
        createdTabIds: {},
        groupIds: {},
      }
    },
    applyTransactionAsync: async () => { throw new Error('unexpected async transaction') },
    readNativeSnapshot: () => baseSnapshot,
    resolveLiveNativeGroupId: () => 71,
    deleteNativeGroup: () => false,
  } as unknown as NativeCapabilities)

  const result = model.commitProjectAttachment({
    group: { name: 'Repo', pinned: true, projectId: 'project-1', workspaceKind: 'project' },
    tabId: 1,
    tabMetadata: { attached: true },
  })

  assert.ok(result)
  assert.equal(result.groupId, 'project-group', 'the existing project group is reused')
  assert.equal(transactions.length, 1)
  const types = transactions[0]?.operations.map((operation) => operation.type) ?? []
  assert.equal(types[0], 'groupTabs', 'the new tab joins the live native group')
  assert.ok(types.includes('setTabMetadata'))
  assert.equal(types.filter((type) => type === 'groupTabs').length, 1, 'no second native group is created')
  const reused = result.snapshot.groups.find((entry) => entry.id === 'project-group')
  assert.equal(reused?.pinned, true, 'the reused group returns to the Projects (pinned) section')
  assert.deepEqual([...(reused?.tabIds ?? [])].sort(), [1, 2])
})

function ungroupedMoveModel(
  applyTransactionAsync: (transaction: BrowserShellElectronWebContentsTabTransaction) => Promise<TransactionResult>,
) {
  const model = new TabWorkspaceModel()
  const layout = slotsFor([1, 2, 3, 4])
  const commitBaseSnapshot = {
    revision: 7,
    layoutRevision: 1,
    ids: [1, 2, 3, 4],
    activeTabId: 1,
    states: [1, 2, 3, 4].map((id) => ({ id, groupId: -1 })),
    groups: [],
    layout,
  }
  model.foldNativeCommit({
    revision: 7,
    layoutRevision: 1,
    ids: [1, 2, 3, 4],
    statesById: new Map(commitBaseSnapshot.states.map((state) => [state.id, state])),
    activeTabId: 1,
  }, { splits: layout })
  model.bindNativeCapabilities({
    applyTransactionAsync,
    readNativeSnapshot: () =>
      commitBaseSnapshot as unknown as BrowserShellElectronWebContentsCurrentWindowSnapshot,
    resolveLiveNativeGroupId: () => null,
  } as unknown as NativeCapabilities)
  return { model, commitBaseSnapshot }
}

test('sidebar drops re-resolve the drop index from the anchor tab in the live order', async () => {
  const transactions: BrowserShellElectronWebContentsTabTransaction[] = []
  const { model, commitBaseSnapshot } = ungroupedMoveModel(async (transaction) => {
    transactions.push(transaction)
    return {
      acceptedRevision: 8,
      acceptedLayoutRevision: 1,
      snapshot: { ...commitBaseSnapshot, revision: 8, ids: [2, 3, 1, 4] },
      createdTabs: {},
      createdTabIds: {},
      groupIds: {},
    } as unknown as TransactionResult
  })

  // A stale render-time index (0) loses to the anchor captured at release.
  const outcome = await model.moveTabsToSlot([1], 0, null, {
    operationId: 'op-anchor',
    anchorTabId: 3,
    anchorPosition: 'after',
  })

  assert.ok(outcome)
  const move = transactions[0]?.operations.find((operation) => operation.type === 'moveTabs')
  assert.equal(move?.type === 'moveTabs' ? move.placement : undefined, 2)
  assert.deepEqual(model.getLatest().orderedTabIds, [2, 3, 1, 4])
})

test('sidebar drops leave the workspace untouched when the native transaction fails', async () => {
  const { model } = ungroupedMoveModel(async () => { throw new Error('native rejected') })
  const before = model.getLatest()

  const outcome = await model.moveTabsToSlot([1], 2, null, { operationId: 'op-fail' })

  assert.equal(outcome, null)
  assert.equal(model.getLatest(), before)
})
