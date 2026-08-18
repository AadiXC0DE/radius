import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'

const radiusRoot = join(import.meta.dirname, '../..')
const geometryPath = join(
  radiusRoot,
  'src/renderer/features/tabs/lib/sidebar-pinned-group-geometry.ts',
)
const tabsSidebarPath = join(
  radiusRoot,
  'src/renderer/features/tabs/components/tabs-sidebar.tsx',
)
const browserShellCssPath = join(radiusRoot, 'src/renderer/shared/styles/browser-shell.css')

test('pinned group section keeps structural and runtime geometry ownership disjoint', async () => {
  const [geometry, tabsSidebar, css] = await Promise.all([
    readFile(geometryPath, 'utf8'),
    readFile(tabsSidebarPath, 'utf8'),
    readFile(browserShellCssPath, 'utf8'),
  ])

  assert.match(
    tabsSidebar,
    /\[SIDEBAR_PINNED_GROUP_MODEL_HEIGHT_PROPERTY\]: `\$\{pinnedGroupsSectionHeight\}px`/,
    'React should publish only the projected model height',
  )
  assert.doesNotMatch(
    tabsSidebar,
    /pinnedGroupsSectionRef\.current\?\.style\.setProperty\(['"]height['"]/,
    'the runtime path must not overwrite React-owned height',
  )
  assert.match(
    css,
    /height:\s*var\(\s*--tabs-sidebar-pinned-groups-runtime-height,\s*var\(--tabs-sidebar-pinned-groups-model-height\)\s*\);/,
    'computed section height should prefer the optional runtime override and fall back to the model',
  )
  assert.match(
    css,
    /top:\s*var\(\s*--tabs-sidebar-section-boundary-runtime-y,\s*var\(--tabs-sidebar-section-boundary-y, 0\)\s*\);/,
    'the section boundary should use the same runtime-over-model ownership order',
  )
  assert.match(
    geometry,
    /runtimeHeightPx === null[\s\S]*removeProperty\(\s*SIDEBAR_PINNED_GROUP_RUNTIME_HEIGHT_PROPERTY[\s\S]*removeProperty\(\s*SIDEBAR_SECTION_BOUNDARY_RUNTIME_Y_PROPERTY/,
    'clearing a runtime fallback should remove overrides rather than restore base geometry',
  )
  assert.doesNotMatch(
    geometry,
    /setProperty\(\s*['"](?:height|--tabs-sidebar-section-boundary-y)['"]/,
    'runtime geometry must never write either model-owned property',
  )
})

test('a prepared-command miss falls back to the structural projection', async () => {
  const tabsSidebar = await readFile(tabsSidebarPath, 'utf8')

  assert.match(
    tabsSidebar,
    /if \(targetCommandMissing \|\| sourceCommandMissing\) \{[\s\S]*clearSidebarRuntimeReorderPreview\(\)[\s\S]*return false/,
    'target-table misses should explicitly yield to the React structural fallback',
  )
  assert.match(
    tabsSidebar,
    /const visualPinnedTabGroups = useMemo\([\s\S]*projectSidebarTabGroupsForPreview\(reorderedPreviewPinnedTabGroups, renderPendingGroupDrop\)/,
    'the fallback must retain the projected pinned-group row model',
  )
})
