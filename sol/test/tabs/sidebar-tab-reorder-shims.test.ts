import assert from 'node:assert/strict'
import test from 'node:test'

import {
  resolveSidebarFrameGlobalInsertionIndex,
} from '../../src/renderer/features/tabs/lib/sidebar-frame-index.ts'

test('maps unpinned frame index into live order when pinned tabs trail imported normal tabs', () => {
  assert.equal(
    resolveSidebarFrameGlobalInsertionIndex({
      frameTabIds: [2, 3, 4, 5, 6, 7, 8, 9],
      liveTabIds: [2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 13, 14, 15],
      newIndex: 3,
    }),
    3,
  )
})

test('maps unpinned frame index into live order when pinned tabs precede normal tabs', () => {
  assert.equal(
    resolveSidebarFrameGlobalInsertionIndex({
      frameTabIds: [2, 3, 4, 5, 6, 7, 8, 9],
      liveTabIds: [11, 12, 13, 14, 15, 2, 3, 4, 5, 6, 7, 8, 9],
      newIndex: 3,
    }),
    8,
  )
})

test('appends to the end of the frame instead of after trailing non-frame tabs', () => {
  assert.equal(
    resolveSidebarFrameGlobalInsertionIndex({
      frameTabIds: [2, 3, 4],
      liveTabIds: [2, 3, 4, 11, 12],
      newIndex: 3,
    }),
    3,
  )
})
