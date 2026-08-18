import assert from 'node:assert/strict'
import test from 'node:test'

import {
  getOrPrepareSidebarDragRuntime,
  getPreparedSidebarDragBlockInsertIndex,
  getPreparedSidebarDragGroup,
  isPreparedSidebarDragGroupPinned,
  prepareSidebarDragGroupBoundaries,
  prepareSidebarDragRuntime,
} from '../../src/renderer/features/tabs/lib/sidebar-drag-runtime.ts'
import {
  resetSidebarTabDragGroupReentryMemory,
  resetSidebarTabDragPinnedPreviewState,
} from '../../src/renderer/features/tabs/lib/sidebar-drag-sessions.ts'

const tabs = [
  { tabId: 1 },
  { tabId: 2 },
  { tabId: 3 },
  { tabId: 4 },
  { tabId: 5 },
]

const groups = [
  {
    collapsed: false,
    color: '#aaa',
    createdAt: 1,
    id: 'normal',
    name: 'Normal',
    pinned: false,
    tabIds: [2, 3],
    title: 'Normal',
  },
  {
    collapsed: false,
    color: '#bbb',
    createdAt: 2,
    id: 'pinned',
    name: 'Pinned',
    pinned: true,
    tabIds: [5],
    title: 'Pinned',
  },
]

test('prepared sidebar drag runtime indexes groups, pinned exclusions, and dragged tabs once', () => {
  const runtime = prepareSidebarDragRuntime({
    draggedTabIds: [2, 3],
    tabGroups: groups,
    tabs,
  })

  assert.deepEqual(runtime.normalFrameTabIds, [1, 2, 3, 4])
  assert.equal(runtime.draggedTabIdSet.has(2), true)
  assert.equal(runtime.draggedTabIdSet.has(5), false)
  assert.equal(getPreparedSidebarDragGroup(runtime, 'normal')?.tabIds, groups[0].tabIds)
  assert.equal(isPreparedSidebarDragGroupPinned(runtime, 'pinned'), true)
  assert.equal(isPreparedSidebarDragGroupPinned(runtime, 'normal'), false)
  assert.equal(runtime.groupTabIdSetByGroupId.get('normal')?.has(3), true)
  assert.equal(getPreparedSidebarDragBlockInsertIndex(runtime), 1)
})

test('prepared sidebar drag runtime reuses the same cache until layout inputs change', () => {
  const session = {
    draggedTabIds: [2],
    preparedDragRuntime: null,
  }

  const first = getOrPrepareSidebarDragRuntime(session, tabs, groups)
  const second = getOrPrepareSidebarDragRuntime(session, tabs, groups)
  assert.equal(second, first)

  const nextTabs = [...tabs]
  const third = getOrPrepareSidebarDragRuntime(session, nextTabs, groups)
  assert.notEqual(third, first)
})

test('prepared sidebar drag runtime reuses a scratch group-boundary map', () => {
  const runtime = prepareSidebarDragRuntime({
    draggedTabIds: [2],
    tabGroups: groups,
    tabs,
  })
  const cache = new Map<string, number>([
    ['2:normal:top', 40],
    ['2:normal:bottom', 90],
  ])

  const first = prepareSidebarDragGroupBoundaries(runtime, {
    bottomEntryCenterInsetPx: 4,
    dragBoundaryLineCache: cache,
    groupIds: ['normal', 'normal', 'missing', null],
    readStableGroupBottomClientY: () => 100,
    readStableGroupTopClientY: () => 50,
    tabId: 2,
    topEntryCenterInsetPx: 3,
  })
  assert.equal(first, runtime.groupBoundariesScratch)
  assert.deepEqual(first.get('normal'), { bottom: 94, top: 37 })
  assert.equal(first.size, 1)

  const second = prepareSidebarDragGroupBoundaries(runtime, {
    bottomEntryCenterInsetPx: 4,
    dragBoundaryLineCache: new Map(),
    groupIds: ['pinned'],
    readStableGroupBottomClientY: () => 200,
    readStableGroupTopClientY: () => 150,
    tabId: 2,
    topEntryCenterInsetPx: 3,
  })
  assert.equal(second, first)
  assert.deepEqual(second.get('pinned'), { bottom: 200, top: 150 })
  assert.equal(second.has('normal'), false)
})

test('pinned and native drag handoffs clear stale group reentry memory', () => {
  const session = {
    lastAlignmentHapticKey: 'normal:insideGroup:normal:0:1:none',
    lastExitedGroupDirection: 'up' as const,
    lastExitedGroupId: 'normal',
  }
  const boundaryCache = new Map<string, number>([
    ['2:normal:top', 40],
  ])

  resetSidebarTabDragGroupReentryMemory(session, boundaryCache)

  assert.deepEqual(session, {
    lastAlignmentHapticKey: null,
    lastExitedGroupDirection: null,
    lastExitedGroupId: null,
  })
  assert.equal(boundaryCache.size, 0)
})

test('leaving pinned preview clears the temporary source-order anchor', () => {
  const session = {
    normalDropAcceptedClientY: 320,
    normalDropAcceptedTargetResolveDirection: 'down' as const,
    normalDropOrderIndex: 4,
    pinnedDropIndex: 1,
    sourceOrderRestoredForPinnedPreview: true,
  }

  resetSidebarTabDragPinnedPreviewState(session)

  assert.deepEqual(session, {
    normalDropAcceptedClientY: null,
    normalDropAcceptedTargetResolveDirection: null,
    normalDropOrderIndex: null,
    pinnedDropIndex: null,
    sourceOrderRestoredForPinnedPreview: false,
  })
})

test('pinned preview cleanup preserves normal reorder anchors outside pinned handoff', () => {
  const session = {
    normalDropAcceptedClientY: 320,
    normalDropAcceptedTargetResolveDirection: 'down' as const,
    normalDropOrderIndex: 4,
    pinnedDropIndex: null,
    sourceOrderRestoredForPinnedPreview: false,
  }

  resetSidebarTabDragPinnedPreviewState(session)

  assert.deepEqual(session, {
    normalDropAcceptedClientY: 320,
    normalDropAcceptedTargetResolveDirection: 'down',
    normalDropOrderIndex: 4,
    pinnedDropIndex: null,
    sourceOrderRestoredForPinnedPreview: false,
  })
})
