import assert from 'node:assert/strict'
import test from 'node:test'

import {
  commitSidebarPendingGroupDrop,
  resolveSidebarPendingGroupDropCommit,
} from '../../src/renderer/features/tabs/lib/sidebar-pending-group-drop-commit.ts'

test('simulation: committing the selected group pending drop moves the tab into the target group slot', () => {
  const calls: Array<{
    tabIds: number[]
    targetGroup: { groupId: string; tabIndex?: number } | null
    targetOrderIndex: number
  }> = []
  const didCommit = commitSidebarPendingGroupDrop({
    moveTabToSidebarSlot: (tabIds, targetOrderIndex, targetGroup) => {
      calls.push({ tabIds, targetGroup, targetOrderIndex })
    },
    pendingGroupDrop: {
      tabId: 2,
      targetGroupId: 'pinned-group',
      targetGroupTabIndex: 1,
      targetOrderIndex: 1,
    },
    tabId: 2,
  })

  assert.equal(didCommit, true)
  assert.deepEqual(calls, [
    {
      tabIds: [2],
      targetGroup: { groupId: 'pinned-group', tabIndex: 1 },
      targetOrderIndex: 1,
    },
  ])
})

test('pending group drop commit ignores a different dragged tab', () => {
  let callCount = 0
  const didCommit = commitSidebarPendingGroupDrop({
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

  assert.equal(didCommit, false)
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
