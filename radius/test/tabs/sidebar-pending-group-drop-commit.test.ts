import assert from 'node:assert/strict'
import test from 'node:test'

import {
  commitSidebarPendingGroupDrop,
  resolveSidebarPendingGroupDropCommit,
} from '../../src/renderer/features/tabs/lib/sidebar-pending-group-drop-commit.ts'

test('simulation: committing the selected group pending drop awaits the accepted native revision', async () => {
  const handoffOrder: string[] = []
  const calls: Array<{
    tabIds: number[]
    targetGroup: { groupId: string; tabIndex?: number } | null
    targetOrderIndex: number
  }> = []
  const result = await commitSidebarPendingGroupDrop({
    operationId: 'drop-2',
    onBeforeAuthoritativeSnapshotFold: () => {
      handoffOrder.push('preview-cleared')
    },
    moveTabToSidebarSlot: async (tabIds, targetOrderIndex, targetGroup, options) => {
      calls.push({ tabIds, targetGroup, targetOrderIndex })
      assert.equal(options?.operationId, 'drop-2')
      options?.onBeforeAuthoritativeSnapshotFold?.()
      handoffOrder.push('snapshot-folded')
      return { acceptedRevision: 41 }
    },
    pendingGroupDrop: {
      tabId: 2,
      targetGroupId: 'pinned-group',
      targetGroupTabIndex: 1,
      targetOrderIndex: 1,
    },
    tabId: 2,
  })

  assert.deepEqual(result, { acceptedRevision: 41 })
  assert.deepEqual(handoffOrder, ['preview-cleared', 'snapshot-folded'])
  assert.deepEqual(calls, [
    {
      tabIds: [2],
      targetGroup: { groupId: 'pinned-group', tabIndex: 1 },
      targetOrderIndex: 1,
    },
  ])
})

test('pending group drop commit ignores a different dragged tab', async () => {
  let callCount = 0
  const result = await commitSidebarPendingGroupDrop({
    moveTabToSidebarSlot: () => {
      callCount += 1
    },
    pendingGroupDrop: {
      tabId: 9,
      targetGroupId: 'pinned-group',
      targetGroupTabIndex: 1,
      targetOrderIndex: 1,
    },
    tabId: 2,
  })

  assert.equal(result, null)
  assert.equal(callCount, 0)
})

test('pending group drop commit preserves ungrouped targets', () => {
  assert.deepEqual(
    resolveSidebarPendingGroupDropCommit({
      pendingGroupDrop: {
        tabId: 2,
        targetGroupId: null,
        targetGroupTabIndex: null,
        targetOrderIndex: 0,
      },
      tabId: 2,
    }),
    {
      tabIds: [2],
      targetGroup: null,
      targetOrderIndex: 0,
    },
  )
})

test('pending group drop commit preserves every tab in the dragged sidebar slot', () => {
  assert.deepEqual(
    resolveSidebarPendingGroupDropCommit({
      pendingGroupDrop: {
        tabId: 2,
        tabIds: [2, 20],
        targetGroupId: 'target-group',
        targetGroupTabIndex: 1,
        targetOrderIndex: 3,
      },
      tabId: 2,
    }),
    {
      tabIds: [2, 20],
      targetGroup: { groupId: 'target-group', tabIndex: 1 },
      targetOrderIndex: 3,
    },
  )
})

test('pending group drop commit deduplicates dragged sidebar slot ids', () => {
  assert.deepEqual(
    resolveSidebarPendingGroupDropCommit({
      pendingGroupDrop: {
        tabId: 2,
        tabIds: [2, 20, 2],
        targetGroupId: null,
        targetGroupTabIndex: null,
        targetOrderIndex: 4,
      },
      tabId: 2,
    }),
    {
      tabIds: [2, 20],
      targetGroup: null,
      targetOrderIndex: 4,
    },
  )
})
