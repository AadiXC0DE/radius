import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = process.cwd()
const TABS_BAR_SOURCE = readFileSync(
  join(root, 'src/renderer/features/tabs/components/tabs-bar.tsx'),
  'utf8',
)

test('horizontal tab pointer-down does not prime tear-out snapshots', () => {
  assert.doesNotMatch(TABS_BAR_SOURCE, /primeTabTearOutPreview/)
})

test('ordinary unpinned horizontal reorder stays on the React ghost path', () => {
  assert.match(
    TABS_BAR_SOURCE,
    /startHorizontalDragGhost\(draggedTabId, current\.tabRect, event\.clientX\)[\s\S]*updateHorizontalDragGhostPointer\(event\.clientX\)\s*if \(current\.sourcePinned\) \{\s*beginHorizontalHiddenReorderPreview\(current, screenPoint, current\.tabRect\)/,
  )
})

test('pinned-tab drop-zone reorder can still initialize the hidden native preview', () => {
  assert.match(
    TABS_BAR_SOURCE,
    /if \(pointerInPinnedDropZone\) \{[\s\S]*beginHorizontalHiddenReorderPreview\(current, screenPoint, current\.tabRect\)/,
  )
})
