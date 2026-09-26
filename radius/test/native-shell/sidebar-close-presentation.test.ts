import assert from 'node:assert/strict'
import test from 'node:test'

import {
  presentAcceptedSidebarTabClose,
  subscribeAcceptedSidebarTabClose,
  type SidebarAcceptedTabCloseDetail,
} from '../../src/renderer/features/tabs/lib/sidebar-close-presentation.ts'

test('accepted close presentation is an optional fallback subscription without DOM events', () => {
  const received: SidebarAcceptedTabCloseDetail[] = []
  const unsubscribe = subscribeAcceptedSidebarTabClose((detail) => received.push(detail))
  const detail = {
    activeTabId: 7,
    closedTabIds: [8, 9],
    removedGroupIds: ['group-1'],
  } as const

  presentAcceptedSidebarTabClose(detail)
  unsubscribe()
  presentAcceptedSidebarTabClose({
    activeTabId: null,
    closedTabIds: [10],
    removedGroupIds: [],
  })

  assert.deepEqual(received, [detail])
})
