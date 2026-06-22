import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import {
  clampSidebarWidth,
  DEFAULT_SIDEBAR_WIDTH_PX,
  EXPANDED_MACOS_MIN_SIDEBAR_WIDTH_PX,
  getMinimumSidebarWidth,
  MAX_SIDEBAR_WIDTH_PX,
  MIN_SIDEBAR_WIDTH_PX,
} from '../../src/renderer/features/tabs/lib/sidebar-width.ts'

const repoRoot = resolve(import.meta.dirname, '../..')
const useSidebarWidthSource = readFileSync(
  resolve(repoRoot, 'src/renderer/features/tabs/hooks/use-sidebar-width.ts'),
  'utf8',
)

test('sidebar width clamps invalid, narrow, wide, and fractional values', () => {
  assert.equal(clampSidebarWidth(Number.NaN), DEFAULT_SIDEBAR_WIDTH_PX)
  assert.equal(clampSidebarWidth(MIN_SIDEBAR_WIDTH_PX - 100), MIN_SIDEBAR_WIDTH_PX)
  assert.equal(clampSidebarWidth(MAX_SIDEBAR_WIDTH_PX + 100), MAX_SIDEBAR_WIDTH_PX)
  assert.equal(clampSidebarWidth(220.6), 221)
})

test('sidebar minimum width expands with macOS titlebar spacing', () => {
  assert.equal(getMinimumSidebarWidth(15), MIN_SIDEBAR_WIDTH_PX)
  assert.equal(getMinimumSidebarWidth(26), EXPANDED_MACOS_MIN_SIDEBAR_WIDTH_PX)
  assert.equal(
    clampSidebarWidth(MIN_SIDEBAR_WIDTH_PX - 100, EXPANDED_MACOS_MIN_SIDEBAR_WIDTH_PX),
    EXPANDED_MACOS_MIN_SIDEBAR_WIDTH_PX,
  )
})

test('sidebar resize coalesces pointermove updates and defers persistence', () => {
  assert.match(
    useSidebarWidthSource,
    /session\.rafId = window\.requestAnimationFrame\(\(\) => \{[\s\S]*?setSidebarWidth\(session\.latestWidth\)/,
    'pointermove should schedule one React width update per animation frame',
  )
  assert.match(
    useSidebarWidthSource,
    /if \(isResizingSidebar\) return[\s\S]*?writePersistedSidebarWidth\(sidebarWidth\)/,
    'localStorage persistence should be skipped while a resize gesture is active',
  )
  assert.match(
    useSidebarWidthSource,
    /flushPendingSidebarWidth\(session\)[\s\S]*?setIsResizingSidebar\(false\)/,
    'pointerup and pointercancel should flush the final width before allowing persistence',
  )
  assert.match(
    useSidebarWidthSource,
    /window\.cancelAnimationFrame\(session\.rafId\)/,
    'cleanup should cancel any queued resize frame',
  )
})
