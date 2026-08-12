import test from 'node:test'
import assert from 'node:assert/strict'

import { EMPTY_TAB_SLOTS } from '../../src/renderer/features/tabs/lib/tab-slots'
import {
  EMPTY_WORKSPACE_SNAPSHOT,
  TabWorkspaceModel,
} from '../../src/renderer/features/tabs/workspace/tab-workspace-model'
import { workspaceModelParityMismatches } from '../../src/renderer/features/tabs/workspace/workspace-model-parity'

test('parity reports clean when model and rendered projection agree', () => {
  const model = new TabWorkspaceModel()
  model.foldNativeCommit({ revision: 1, layoutRevision: 1, ids: [1, 2], activeTabId: 2 })
  const snapshot = model.getLatest()
  assert.deepEqual(
    workspaceModelParityMismatches(snapshot, {
      orderedTabIds: [1, 2],
      activeTabId: 2,
      groups: snapshot.groups,
      splits: snapshot.splits,
    }),
    [],
  )
})

test('parity names each divergence dimension', () => {
  const model = new TabWorkspaceModel()
  model.foldNativeCommit({ revision: 1, layoutRevision: 1, ids: [1, 2], activeTabId: 2 })
  const snapshot = model.getLatest()
  const mismatches = workspaceModelParityMismatches(snapshot, {
    orderedTabIds: [2, 1],
    activeTabId: 1,
    groups: [],
    splits: { ...EMPTY_TAB_SLOTS },
  })
  assert.deepEqual(mismatches, ['order', 'active', 'groups', 'splits'])
})

test('parity treats same-length different membership as an order mismatch', () => {
  assert.deepEqual(
    workspaceModelParityMismatches(
      { ...EMPTY_WORKSPACE_SNAPSHOT, orderedTabIds: [1, 3] },
      {
        orderedTabIds: [1, 4],
        activeTabId: null,
        groups: EMPTY_WORKSPACE_SNAPSHOT.groups,
        splits: EMPTY_WORKSPACE_SNAPSHOT.splits,
      },
    ),
    ['order'],
  )
})
