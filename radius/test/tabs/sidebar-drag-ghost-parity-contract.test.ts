import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../..', import.meta.url))
const readSource = (path: string) => readFileSync(`${root}/${path}`, 'utf8')

const chromeLayout = readSource(
  'src/renderer/features/tabs/components/tabs-sidebar-tab-chrome-layout.tsx',
)
const dragGhost = readSource(
  'src/renderer/features/tabs/components/tabs-sidebar-drag-ghost.tsx',
)
const sidebar = readSource(
  'src/renderer/features/tabs/components/tabs-sidebar.tsx',
)
const groupRow = readSource(
  'src/renderer/features/tabs/components/tabs-sidebar-group-tab-row.tsx',
)
const ungroupedRow = readSource(
  'src/renderer/features/tabs/components/tabs-sidebar-ungrouped-tab-row.tsx',
)
const styles = readSource('src/renderer/shared/styles/browser-shell.css')
const layoutModel = readSource('src/renderer/features/tabs/lib/sidebar-layout-model.ts')
const pointerFlow = readSource('src/renderer/features/tabs/hooks/sidebar-tab-pointer-flow.ts')
const dragGeometry = readSource('src/renderer/features/tabs/hooks/use-sidebar-drag-geometry.ts')

test('ordinary and grouped rows share their chrome structure with the drag ghost', () => {
  assert.match(
    chromeLayout,
    /tabs-sidebar__favicon-cluster[\s\S]*?tabs-sidebar__title-cluster[\s\S]*?tabs-sidebar__trailing-status/,
  )
  for (const source of [dragGhost, groupRow, ungroupedRow]) {
    assert.match(source, /TabsSidebarTabChromeLayout/)
  }
  assert.match(
    dragGhost,
    /TabsSidebarTabChromeLayout[\s\S]*?SidebarFavicon[\s\S]*?SidebarAudioIndicator[\s\S]*?SidebarTerminalCommandIndicator/,
  )
})

test('normal and grouped drag ghosts preserve the real tab content box', () => {
  const ghostContainerStyle = styles.slice(
    styles.indexOf('.tabs-sidebar__drag-ghost {'),
    styles.indexOf('.tabs-sidebar__drag-ghost > .tabs-sidebar__tab {'),
  )
  const normalGhostStyle = styles.slice(
    styles.indexOf('.tabs-sidebar__drag-ghost > .tabs-sidebar__tab {'),
    styles.indexOf(".tabs-sidebar__drag-ghost[data-shape='pinned'] > .tabs-sidebar__tab {"),
  )
  const pinnedGhostStyle = styles.slice(
    styles.indexOf(".tabs-sidebar__drag-ghost[data-shape='pinned'] > .tabs-sidebar__tab {"),
    styles.indexOf(".tabs-sidebar__drag-ghost[data-shape='pinned'] > .tabs-sidebar__tab[data-active='true']"),
  )

  assert.match(ghostContainerStyle, /contain: layout style;/)
  assert.doesNotMatch(ghostContainerStyle, /contain:[^;]*paint/)
  assert.match(normalGhostStyle, /border: 0;/)
  assert.doesNotMatch(normalGhostStyle, /border:\s*1px/)
  assert.match(pinnedGhostStyle, /border: 1px solid/)
})

test('drag ghosts use the same trailing close presentation as hovered tabs', () => {
  assert.match(dragGhost, /data-drag-preview="true"/)
  assert.match(
    styles,
    /tabs-sidebar__tab\[data-drag-preview='true'\] \.tabs-sidebar__close,[\s\S]*?opacity: 1;[\s\S]*?visibility: visible;/,
  )
  assert.match(
    styles,
    /tabs-sidebar__tab\[data-drag-preview='true'\] \.tabs-sidebar__title-cluster,[\s\S]*?--tabs-sidebar-title-fade-width-override: 34px;[\s\S]*?--tabs-sidebar-title-fade-tail-width-override: 22px;/,
  )
  assert.doesNotMatch(styles, /\.tabs-sidebar__trailing-status::before/)
  assert.doesNotMatch(
    styles,
    /\.tabs-sidebar__drag-ghost \.tabs-sidebar__close[\s\S]*?opacity: 0\.7;/,
  )
})

test('normal drag preview geometry preserves the asymmetric real-list insets', () => {
  assert.match(styles, /--tabs-sidebar-row-left-inset: 8px;/)
  assert.match(styles, /--tabs-sidebar-row-right-inset: 2px;/)
  assert.match(styles, /--tabs-sidebar-group-tab-right-inset: 8px;/)
  assert.match(layoutModel, /normalLeftInset: 8,/)
  assert.match(layoutModel, /normalRightInset: 2,/)
  assert.match(layoutModel, /groupedLeftInset: 40,/)
  assert.match(layoutModel, /groupedRightInset: 10,/)
  assert.match(layoutModel, /groupedRowLeftInset: 32,/)
  assert.match(layoutModel, /groupedRowRightInset: 8,/)

  assert.match(pointerFlow, /normalLeftInset/)
  assert.match(pointerFlow, /normalRightInset/)
  for (const source of [sidebar, dragGeometry]) {
    assert.match(source, /resolveSidebarTabHorizontalGeometry/)
  }
  for (const source of [sidebar, pointerFlow, dragGeometry]) {
    assert.doesNotMatch(source, /groupListPaddingX/)
  }
})

test('drag ghost keeps source geometry only for lift, then follows canonical placement geometry', () => {
  assert.match(
    pointerFlow,
    /const initialGhost = \{[\s\S]*?height: Math\.round\(current\.tabRect\.height\),[\s\S]*?shape: initialPreviewShape,[\s\S]*?width: Math\.round\(current\.tabRect\.width\),/,
    'the threshold-crossing lift frame should start from the real source row geometry',
  )
  assert.match(
    pointerFlow,
    /const draggedSlotRect = readDragPreviewTargetScreenRect\(current\.tabId\)[\s\S]{0,500}?const clientRect = draggedSlotRect \? screenRectToClientRect\(draggedSlotRect\) : null[\s\S]{0,500}?shape: targetPreviewShape,[\s\S]{0,180}?width: clientRect\.width,/,
    'live reorder frames should resize and reposition the ghost from the canonical target slot',
  )
  assert.doesNotMatch(
    pointerFlow,
    /resolveSidebarDragGhostPresentation(?:Rect|Shape)/,
    'live reorder presentation must not replace target geometry with the lifted source shape',
  )
})

test('drag layout debugging logs geometry without rendering visual overlays', () => {
  assert.match(sidebar, /sidebar-drag:layout-contributors/)
  assert.match(sidebar, /clusters:[\s\S]*?favicon:[\s\S]*?title:[\s\S]*?trailing:/)
  assert.match(sidebar, /ghostModel:[\s\S]*?insets:[\s\S]*?list:[\s\S]*?sidebar:[\s\S]*?sourceTab:/)
  assert.doesNotMatch(sidebar, /data-layout-debug=|tabs-sidebar__layout-debug-legend/)
  assert.doesNotMatch(styles, /data-layout-debug|tabs-sidebar__layout-debug-legend/)
})
