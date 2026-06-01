import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildSidebarPinnedSectionItems,
  type SidebarPinnedEntryLike,
} from '../../src/renderer/features/tabs/lib/sidebar-pinned-section-items.ts'

type Entry = SidebarPinnedEntryLike & {
  id: string
}

function entry(id: string, tabId: number): Entry {
  return {
    id,
    leaves: [{ tabId }],
  }
}

test('pinned preview reserves a placeholder even when no tabs are pinned yet', () => {
  const result = buildSidebarPinnedSectionItems({
    collapseSingleDraggedOut: false,
    draggedOutTabId: null,
    draggingTabId: 10,
    pinnedEntries: [],
    previewInsertionIndex: 0,
  })

  assert.equal(result.hasPinnedTabs, false)
  assert.equal(result.hasPinnedPreview, true)
  assert.equal(result.hasPinnedContent, true)
  assert.deepEqual(result.pinnedItems, [null])
})

test('pinned preview hides the dragged pinned source tile and clamps the placeholder index', () => {
  const a = entry('a', 1)
  const b = entry('b', 2)
  const result = buildSidebarPinnedSectionItems({
    collapseSingleDraggedOut: false,
    draggedOutTabId: null,
    draggingTabId: 1,
    pinnedEntries: [a, b],
    previewInsertionIndex: 20,
  })

  assert.deepEqual(result.visiblePinnedEntries, [b])
  assert.equal(result.placeholderIndex, 1)
  assert.deepEqual(result.pinnedItems, [b, null])
})

test('collapsed single pinned drag-out does not keep an empty placeholder behind', () => {
  const result = buildSidebarPinnedSectionItems({
    collapseSingleDraggedOut: true,
    draggedOutTabId: 1,
    draggingTabId: 1,
    pinnedEntries: [entry('a', 1)],
    previewInsertionIndex: 0,
  })

  assert.equal(result.hasPinnedContent, false)
  assert.deepEqual(result.pinnedItems, [])
})
