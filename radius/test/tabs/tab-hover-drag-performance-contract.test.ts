import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'

const radiusRoot = join(import.meta.dirname, '../..')
const tabsBarPath = join(radiusRoot, 'src/renderer/features/tabs/components/tabs-bar.tsx')
const tabAudioIndicatorPath = join(radiusRoot, 'src/renderer/features/tabs/components/tab-audio-indicator.tsx')
const sidebarPrimitivesPath = join(radiusRoot, 'src/renderer/features/tabs/components/tabs-sidebar-primitives.tsx')
const sidebarSplitSegmentsPath = join(radiusRoot, 'src/renderer/features/tabs/components/tabs-sidebar-split-segments.tsx')
const sidebarTabChromeLayoutPath = join(radiusRoot, 'src/renderer/features/tabs/components/tabs-sidebar-tab-chrome-layout.tsx')
const sidebarUngroupedTabRowPath = join(radiusRoot, 'src/renderer/features/tabs/components/tabs-sidebar-ungrouped-tab-row.tsx')
const sidebarGroupTabRowPath = join(radiusRoot, 'src/renderer/features/tabs/components/tabs-sidebar-group-tab-row.tsx')
const sidebarRowsPath = join(radiusRoot, 'src/renderer/features/tabs/components/tabs-sidebar-rows.tsx')
const sidebarRowActionsPath = join(radiusRoot, 'src/renderer/features/tabs/hooks/use-sidebar-row-actions.ts')
const sidebarRowTypesPath = join(radiusRoot, 'src/renderer/features/tabs/components/tabs-sidebar-row-types.ts')
const sidebarTabDragControllerPath = join(radiusRoot, 'src/renderer/features/tabs/hooks/use-sidebar-tab-drag-controller.ts')
const sidebarPointerGestureControllerPath = join(radiusRoot, 'src/renderer/features/tabs/hooks/use-sidebar-pointer-gesture-controller.ts')
const sidebarTabPointerFlowPath = join(radiusRoot, 'src/renderer/features/tabs/hooks/sidebar-tab-pointer-flow.ts')
const sidebarGroupPointerFlowPath = join(radiusRoot, 'src/renderer/features/tabs/hooks/sidebar-group-pointer-flow.ts')
const sidebarDragGeometryPath = join(radiusRoot, 'src/renderer/features/tabs/hooks/use-sidebar-drag-geometry.ts')
const sidebarDragDebugLogPath = join(radiusRoot, 'src/renderer/features/tabs/lib/sidebar-drag-debug-log.ts')
const sidebarDragRuntimePath = join(radiusRoot, 'src/renderer/features/tabs/lib/sidebar-drag-runtime.ts')
const sidebarDragPerformancePath = join(radiusRoot, 'src/renderer/features/tabs/lib/sidebar-drag-performance.ts')
const sidebarDragPlacementPath = join(radiusRoot, 'src/renderer/features/tabs/lib/sidebar-drag-placement.ts')
const sidebarDragPlacementReducerPath = join(radiusRoot, 'src/renderer/features/tabs/lib/sidebar-drag-placement-reducer.ts')
const sidebarDragProjectionPath = join(radiusRoot, 'src/renderer/features/tabs/lib/sidebar-drag-projection.ts')
const sidebarDragProjectionResolverPath = join(radiusRoot, 'src/renderer/features/tabs/lib/sidebar-drag-projection-resolver.ts')
const sidebarDragReleasePath = join(radiusRoot, 'src/renderer/features/tabs/lib/sidebar-drag-release.ts')
const sidebarDragScenePath = join(radiusRoot, 'src/renderer/features/tabs/lib/sidebar-drag-scene.ts')
const sidebarDragSessionsPath = join(radiusRoot, 'src/renderer/features/tabs/lib/sidebar-drag-sessions.ts')
const sidebarDragTransactionPath = join(radiusRoot, 'src/renderer/features/tabs/lib/sidebar-drag-transaction.ts')
const sidebarLayoutStatePath = join(radiusRoot, 'src/renderer/features/tabs/hooks/use-sidebar-layout-state.ts')
const sidebarMotionControllerPath = join(radiusRoot, 'src/renderer/features/tabs/hooks/use-sidebar-motion-controller.ts')
const sidebarPendingGroupDropPath = join(radiusRoot, 'src/renderer/features/tabs/hooks/use-sidebar-pending-group-drop.ts')
const sidebarPinnedSectionLayoutPath = join(radiusRoot, 'src/renderer/features/tabs/hooks/use-sidebar-pinned-section-layout.ts')
const sidebarPinnedSectionPath = join(radiusRoot, 'src/renderer/features/tabs/components/tabs-sidebar-pinned-section.tsx')
const sidebarPinnedRuntimePreviewPath = join(radiusRoot, 'src/renderer/features/tabs/lib/sidebar-pinned-runtime-preview.ts')
const sidebarRowTransformProjectionPath = join(radiusRoot, 'src/renderer/features/tabs/hooks/use-sidebar-row-transform-projection.ts')
const tabsSidebarPath = join(radiusRoot, 'src/renderer/features/tabs/components/tabs-sidebar.tsx')
const horizontalDragGeometryPath = join(radiusRoot, 'src/renderer/features/tabs/hooks/use-horizontal-drag-geometry.ts')
const contentviewRuntimePath = join(radiusRoot, 'src/renderer/features/tabs/hooks/use-contentview-runtime.ts')
const tabManagerPath = join(radiusRoot, 'src/renderer/features/tabs/runtime/tab-manager.ts')
const browserShellCssPath = join(radiusRoot, 'src/renderer/shared/styles/browser-shell.css')

test('tab hover visuals do not use global React hover state', async () => {
  const [
    tabsBar,
    sidebarRowActions,
    sidebarRowTypes,
  ] = await Promise.all([
    readFile(tabsBarPath, 'utf8'),
    readFile(sidebarRowActionsPath, 'utf8'),
    readFile(sidebarRowTypesPath, 'utf8'),
  ])

  assert.doesNotMatch(
    tabsBar,
    /hoveredTabId|setHoveredTabId/,
    'horizontal tab hover should stay CSS-driven instead of re-rendering the whole strip',
  )
  assert.doesNotMatch(
    sidebarRowActions,
    /setHoveredTabId/,
    'sidebar tab hover should not update global React state for every row transition',
  )
  assert.doesNotMatch(
    sidebarRowTypes,
    /hoveredTabId/,
    'sidebar row props should not carry hover state through every rendered row',
  )
})

test('close buttons stay mounted and are revealed by CSS hover/focus selectors', async () => {
  const [
    tabsBar,
    tabAudioIndicator,
    sidebarPrimitives,
    sidebarSplitSegments,
    sidebarTabChromeLayout,
    sidebarUngroupedTabRow,
    sidebarGroupTabRow,
    css,
  ] = await Promise.all([
    readFile(tabsBarPath, 'utf8'),
    readFile(tabAudioIndicatorPath, 'utf8'),
    readFile(sidebarPrimitivesPath, 'utf8'),
    readFile(sidebarSplitSegmentsPath, 'utf8'),
    readFile(sidebarTabChromeLayoutPath, 'utf8'),
    readFile(sidebarUngroupedTabRowPath, 'utf8'),
    readFile(sidebarGroupTabRowPath, 'utf8'),
    readFile(browserShellCssPath, 'utf8'),
  ])

  assert.match(
    tabsBar,
    /!\s*isSplitGroup && \(\s*<button[\s\S]*?className="tab-close"/,
    'horizontal close buttons should stay mounted so hover does not require React work',
  )
  assert.match(
    tabsBar,
    /import \{ TabAudioIndicator \} from '@renderer\/features\/tabs\/components\/tab-audio-indicator'/,
    'horizontal tabs should use the shared audio indicator',
  )
  assert.match(
    tabsBar,
    /className="tab-title-cluster"[\s\S]*className="tab-title"[\s\S]*<TabAudioIndicator[\s\S]*?audible=\{tab\.audible === true\}[\s\S]*?muted=\{tab\.muted === true\}[\s\S]*?className="tab-audio-indicator"[\s\S]*?\/>/,
    'horizontal tabs should append the audio indicator to the tab title while audio is playing',
  )
  assert.match(
    tabAudioIndicator,
    /type TabAudioIndicatorProps = \{[\s\S]*audible: boolean[\s\S]*muted\?: boolean[\s\S]*onClick\?: MouseEventHandler/,
    'audio indicator should expose audible, muted, and optional interactive controls through one shared component',
  )
  assert.match(
    tabAudioIndicator,
    /const hasAudioState = audible \|\| muted[\s\S]*muted \? 'Unmute tab' : audible \? 'Mute tab'/,
    'audio indicator should keep muted state visible and interactive even when the tab is not currently audible',
  )
  assert.match(
    tabAudioIndicator,
    /data-muted=\{muted \? 'true' : 'false'\}[\s\S]*aria-pressed=\{hasAudioState \? muted : undefined\}/,
    'audio indicator should expose muted state for CSS and accessibility',
  )
  assert.match(
    tabAudioIndicator,
    /<TabAudioOnIcon \/>[\s\S]*<TabAudioOffIcon \/>/,
    'audio indicator should keep separate visible glyphs for audible and muted states',
  )
  assert.match(
    tabsBar,
    /className="tab-split-title"[\s\S]*<TabAudioIndicator[\s\S]*audible=\{childTab\?\.audible === true\}[\s\S]*className="tab-audio-indicator"/,
    'horizontal split tab children should show which split child is producing audio',
  )
  assert.match(
    tabsBar,
    /function splitChildTabSignature[\s\S]*tab\?\.audible === true \? 'audible' : 'silent'/,
    'horizontal split tab children should rerender when a child audible state changes',
  )
  assert.match(
    css,
    /\.tab-close \{[\s\S]*?opacity: 0;[\s\S]*?visibility: hidden;[\s\S]*?pointer-events: none;/,
    'hidden mounted close buttons should not intercept pointer input',
  )
  assert.match(
    css,
    /\.tab-title-cluster \{[\s\S]*?display: flex;[\s\S]*?gap: 4px;[\s\S]*?padding-right: 24px;/,
    'horizontal tab title cluster should reserve close-button room while keeping the audio icon next to the title',
  )
  assert.match(
    css,
    /\.tab-title-cluster \.tab-title \{[\s\S]*?flex: 0 1 auto;[\s\S]*?padding-right: 0;/,
    'horizontal tab title text should shrink before the appended audio icon',
  )
  assert.match(
    css,
    /\.tab-audio-indicator \{[\s\S]*?--tab-audio-fade-delay: 3000ms;[\s\S]*?--tab-audio-fade-duration: 180ms;[\s\S]*?width: 0;[\s\S]*?height: 14px;[\s\S]*?opacity: 0;[\s\S]*?pointer-events: none;[\s\S]*?transition:[\s\S]*?opacity var\(--tab-audio-fade-duration\) ease var\(--tab-audio-fade-delay\),/,
    'horizontal audio indicator should stay inline and let CSS own the delayed fade/collapse',
  )
  assert.match(
    css,
    /\.tab-audio-indicator\[data-audible='true'\],[\s\S]*?\.tab-audio-indicator\[data-muted='true'\] \{[\s\S]*?width: 14px;[\s\S]*?opacity: 1;[\s\S]*?transition-delay: 0ms, 0ms, 0ms;/,
    'horizontal audio indicator should appear immediately for audible or muted tabs',
  )
  assert.match(
    css,
    /\.window-tabs-list:not\(\[data-tab-dragging='true'\]\) \.tab:hover \.tab-close,[\s\S]*?\.tab:focus-within \.tab-close \{[\s\S]*?visibility: visible;[\s\S]*?pointer-events: auto;/,
    'horizontal close buttons should be CSS-revealed on hover/focus',
  )
  assert.doesNotMatch(
    css,
    /\.window-tabs-list:not\(\[data-tab-dragging='true'\]\) \.tab:hover \.tab-audio-indicator/,
    'hover/focus should not hide an audio icon appended to the tab title',
  )
  assert.match(
    sidebarPrimitives,
    /import \{ TabAudioIndicator \} from '@renderer\/features\/tabs\/components\/tab-audio-indicator'[\s\S]*export function SidebarAudioIndicator\(\{[\s\S]*audible,[\s\S]*muted = false,[\s\S]*onToggleMuted,[\s\S]*<TabAudioIndicator[\s\S]*audible=\{audible\}[\s\S]*muted=\{muted\}[\s\S]*className="tabs-sidebar__audio-indicator"/,
    'sidebar tab audio affordance should reuse the shared muted-aware audio indicator',
  )
  assert.match(
    sidebarSplitSegments,
    /SidebarAudioIndicator[\s\S]*className="tabs-sidebar__split-title"[\s\S]*<SidebarAudioIndicator[\s\S]*audible=\{childTab\?\.audible === true\}[\s\S]*muted=\{childTab\?\.muted === true\}/,
    'sidebar split tab children should show which split child is producing audio',
  )
  assert.match(
    sidebarTabChromeLayout,
    /className="tabs-sidebar__favicon-cluster"/,
    'shared sidebar tab chrome should own the favicon/status cluster',
  )
  assert.match(
    sidebarUngroupedTabRow,
    /TabsSidebarTabChromeLayout[\s\S]*leading=\{\([\s\S]*<SidebarFavicon src=\{favicon\} \/>[\s\S]*<SidebarAudioIndicator[\s\S]*audible=\{tab\.audible === true\}[\s\S]*muted=\{tab\.muted === true\}/,
    'ungrouped sidebar tabs should keep audio and mute state in the favicon/status cluster',
  )
  assert.match(
    sidebarGroupTabRow,
    /TabsSidebarTabChromeLayout[\s\S]*leading=\{\([\s\S]*<SidebarFavicon src=\{groupFavicon\} \/>[\s\S]*<SidebarAudioIndicator[\s\S]*audible=\{groupTab\.audible === true\}[\s\S]*muted=\{groupTab\.muted === true\}/,
    'grouped sidebar tabs should keep audio and mute state in the favicon/status cluster',
  )
  assert.match(
    css,
    /\.tabs-sidebar__trailing-status \{[\s\S]*?width: 22px;[\s\S]*?height: 22px;[\s\S]*?flex: 0 0 22px;/,
    'sidebar close affordance should keep its trailing slot',
  )
  assert.match(
    css,
    /\.tabs-sidebar__title-cluster \{[\s\S]*?display: flex;[\s\S]*?gap: 5px;[\s\S]*?flex: 1;/,
    'sidebar title cluster should keep the audio icon appended after the title',
  )
  assert.match(
    css,
    /\.tabs-sidebar__title-cluster \.tabs-sidebar__title \{[\s\S]*?flex: 0 1 auto;/,
    'sidebar tab title text should shrink before the appended audio icon',
  )
  assert.match(
    css,
    /\.tabs-sidebar:not\(\[data-tab-dragging='true'\]\) \.tabs-sidebar__tab:hover \.tabs-sidebar__title-cluster,[\s\S]*?--tabs-sidebar-title-fade-width-override: 34px;[\s\S]*?--tabs-sidebar-title-fade-tail-width-override: 22px;/,
    'sidebar close reveal should fade title ink without painting over the translucent tab surface',
  )
  assert.doesNotMatch(
    css,
    /\.tabs-sidebar__trailing-status::before/,
    'sidebar close reveal should not guess the composited glass surface color',
  )
  assert.match(
    css,
    /\.tabs-sidebar__audio-indicator \{[\s\S]*?--tab-audio-fade-delay: 3000ms;[\s\S]*?--tab-audio-fade-duration: 180ms;[\s\S]*?width: 0;[\s\S]*?height: var\(--tabs-sidebar-audio-size\);[\s\S]*?opacity: 0;[\s\S]*?pointer-events: none;[\s\S]*?transition:[\s\S]*?opacity var\(--tab-audio-fade-duration\) ease var\(--tab-audio-fade-delay\),/,
    'sidebar audio indicator should stay inline and let CSS own the delayed fade/collapse',
  )
  assert.match(
    css,
    /\.tabs-sidebar__audio-indicator\[data-audible='true'\],[\s\S]*?\.tabs-sidebar__audio-indicator\[data-muted='true'\] \{[\s\S]*?width: var\(--tabs-sidebar-audio-size\);[\s\S]*?opacity: 1;[\s\S]*?transition-delay: 0ms, 0ms, 0ms, 0ms;/,
    'sidebar audio indicator should appear immediately for audible or muted tabs',
  )
  assert.match(
    css,
    /\.tabs-sidebar__trailing-status \.tabs-sidebar__close \{[\s\S]*?position: absolute;[\s\S]*?inset: 0;[\s\S]*?z-index: 2;/,
    'sidebar close button should keep covering its own fixed trailing hit target',
  )
  assert.match(
    css,
    /\.tabs-sidebar:not\(\[data-tab-dragging='true'\]\) \.tabs-sidebar__tab:hover \.tabs-sidebar__close,[\s\S]*?\.tabs-sidebar__tab:focus-within \.tabs-sidebar__close \{[\s\S]*?visibility: visible;[\s\S]*?pointer-events: auto;/,
    'sidebar close buttons should be CSS-revealed on hover/focus',
  )
  assert.doesNotMatch(
    css,
    /\.tabs-sidebar:not\(\[data-tab-dragging='true'\]\) \.tabs-sidebar__tab:hover \.tabs-sidebar__audio-indicator/,
    'sidebar hover/focus should not hide an audio icon appended to the tab title',
  )
})

test('drag geometry and sidebar rows avoid per-pointer full-list work', async () => {
  const [
    horizontalDragGeometry,
    sidebarDragGeometry,
    sidebarRows,
  ] = await Promise.all([
    readFile(horizontalDragGeometryPath, 'utf8'),
    readFile(sidebarDragGeometryPath, 'utf8'),
    readFile(sidebarRowsPath, 'utf8'),
  ])

  assert.match(
    horizontalDragGeometry,
    /preparedHorizontalGeometryRef = useRef/,
    'horizontal reorder geometry should keep a prepared tab-strip model outside pointermove',
  )
  assert.match(
    horizontalDragGeometry,
    /const refreshPreparedHorizontalGeometry = useCallback/,
    'horizontal reorder should refresh measured geometry at layout invalidation boundaries',
  )
  assert.match(
    horizontalDragGeometry,
    /resolvePreparedHorizontalReorderTargetIndex\(\{[\s\S]*?geometry: preparedGeometry/,
    'horizontal pointermove target resolution should use prepared geometry',
  )
  assert.match(
    sidebarRows,
    /export const TabsSidebarRows = memo\(TabsSidebarRowsComponent\)/,
    'sidebar rows should not repaint when drag ghost state changes outside row props',
  )
  assert.match(
    sidebarDragGeometry,
    /preparedSidebarDragGeometryRef = useRef/,
    'sidebar drag geometry should keep a prepared vertical tab-strip model outside pointermove',
  )
  assert.match(
    sidebarDragGeometry,
    /const blockItems =\s*\n\s*stableSidebarBlockTargetItemsRef\.current \?\?[\s\S]*?preparedGeometry\.blockItems[\s\S]*?resolvePreparedSidebarBlockTargetIndex\(\{[\s\S]*?blockItems/,
    'sidebar block reordering should resolve targets from prepared geometry',
  )
})

test('sidebar drag pointermove uses cached geometry and imperative visual frames', async () => {
  const [
    sidebarDragGeometry,
    sidebarTabPointerFlow,
    sidebarGroupPointerFlow,
    sidebarPinnedSectionLayout,
    sidebarPinnedRuntimePreview,
    tabsSidebar,
  ] = await Promise.all([
    readFile(sidebarDragGeometryPath, 'utf8'),
    readFile(sidebarTabPointerFlowPath, 'utf8'),
    readFile(sidebarGroupPointerFlowPath, 'utf8'),
    readFile(sidebarPinnedSectionLayoutPath, 'utf8'),
    readFile(sidebarPinnedRuntimePreviewPath, 'utf8'),
    readFile(tabsSidebarPath, 'utf8'),
  ])
  const tabPointerMoveBody = sidebarTabPointerFlow.match(
    /export function handleSidebarTabPointerMove\([\s\S]*?\n}\n\nexport async function handleSidebarTabPointerEnd/,
  )?.[0]
  assert.ok(tabPointerMoveBody, 'expected sidebar tab pointermove handler')
  const groupPointerMoveBody = sidebarGroupPointerFlow.match(
    /export function handleSidebarGroupPointerMove\([\s\S]*?\n}\n\nexport function handleSidebarGroupPointerEnd/,
  )?.[0]
  assert.ok(groupPointerMoveBody, 'expected sidebar group pointermove handler')

  assert.match(
    tabPointerMoveBody,
    /readSidebarListClientRect\(\)/,
    'sidebar tab pointermove should use prepared list bounds instead of measuring the strip',
  )
  assert.doesNotMatch(
    tabPointerMoveBody,
    /getBoundingClientRect\(\)/,
    'sidebar tab pointermove should not read DOM layout',
  )
  assert.match(
    groupPointerMoveBody,
    /readSidebarListClientRect\(\)/,
    'sidebar group pointermove should use prepared list bounds instead of measuring the strip',
  )
  assert.doesNotMatch(
    groupPointerMoveBody,
    /getBoundingClientRect\(\)/,
    'sidebar group pointermove should not read DOM layout',
  )
  assert.doesNotMatch(
    groupPointerMoveBody,
    /getSidebarDragItems\(\)/,
    'sidebar group pointermove should use the dragged block cached on the session',
  )
  assert.match(
    sidebarPinnedSectionLayout,
    /cachedPinnedDropGeometryRef/,
    'pinned drop geometry should be cached outside the pointermove hot path',
  )
  assert.match(
    sidebarPinnedSectionLayout,
    /pinnedPreviewMetricsRef/,
    'pinned preview padding should be measured at geometry refresh boundaries',
  )
  assert.match(
    sidebarPinnedSectionLayout,
    /preparedPinnedTargetTablesRef/,
    'pinned tile drop targets should be prepared outside the pointermove hot path',
  )
  assert.match(
    sidebarPinnedSectionLayout,
    /resolvePreparedSidebarPinnedTarget/,
    'pinned pointermove should resolve a prepared tile target instead of recomputing grid layout',
  )
  assert.match(
    sidebarPinnedRuntimePreview,
    /buildSidebarPinnedRuntimeTransformCommand/,
    'pinned tab handoff should precompute transform commands from prepared target tables',
  )
  assert.match(
    tabsSidebar,
    /updateSidebarPinnedRuntimePreview/,
    'pinned tab handoff should have an imperative runtime preview path',
  )
  assert.match(
    tabPointerMoveBody,
    /updateSidebarPinnedRuntimePreview\(\{[\s\S]*?targetIndex: pinnedDropIndex/,
    'pinned pointermove should try the runtime transform path before React placeholder state',
  )
  assert.match(
    tabsSidebar,
    /rendererDragGhostRef/,
    'drag ghost frame state should have an imperative latest-value ref',
  )
  assert.match(
    tabsSidebar,
    /setRendererDragGhostFast/,
    'drag ghost pointer frames should bypass React state when only position changes',
  )
  assert.match(
    tabsSidebar,
    /setDraggingGroupVisualFast/,
    'group drag visual frames should bypass React state when only offset changes',
  )
  assert.match(
    sidebarDragGeometry,
    /sidebarGroupRowElementRefs = useRef\(new Map<string, Set<HTMLElement>>\(\)\)/,
    'group drag visual frames should have a prepared group-to-row-elements index',
  )
  assert.match(
    tabsSidebar,
    /applyDraggingGroupVisualFrame\(sidebarGroupRowElementRefs\.current, next\)/,
    'group drag visual frames should update only rows belonging to the dragged group',
  )
})

test('sidebar drag pointermove is coalesced into one visual decision frame', async () => {
  const [
    sidebarPointerGestureController,
    sidebarTabPointerFlow,
  ] = await Promise.all([
    readFile(sidebarPointerGestureControllerPath, 'utf8'),
    readFile(sidebarTabPointerFlowPath, 'utf8'),
  ])

  assert.match(
    sidebarPointerGestureController,
    /pendingPointerMoveFrameRef = useRef<SidebarPointerMoveFrame \| null>\(null\)/,
    'sidebar pointermove should keep only the latest pointer sample for the next frame',
  )
  assert.match(
    sidebarPointerGestureController,
    /pointerMoveFrameRafIdRef\.current = window\.requestAnimationFrame\(\(\) => \{/,
    'sidebar pointermove should schedule one drag decision per animation frame',
  )
  assert.match(
    sidebarPointerGestureController,
    /updateRendererDragGhostFromPointer\(event, context\)[\s\S]*?pendingPointerMoveFrameRef\.current = captureSidebarPointerMoveFrame\(event\)/,
    'the lightweight renderer ghost should follow each raw pointer sample before placement work is frame-coalesced',
  )
  assert.match(
    sidebarPointerGestureController,
    /flushPendingPointerMoveFrame\(\)[\s\S]*?handleSidebarGroupPointerEnd/,
    'sidebar pointerup should flush the latest coalesced move before committing',
  )
  assert.match(
    sidebarPointerGestureController,
    /pointerMoveFrameActiveRef\.current = true[\s\S]*?handleSidebarTabPointerMove\(frame, context\)[\s\S]*?pointerMoveFrameActiveRef\.current = false/,
    'the drag flow should know when it is already inside the coalesced frame',
  )
  assert.match(
    sidebarTabPointerFlow,
    /function runSidebarDragVisualFrame\([\s\S]*?context\.pointerMoveFrameActiveRef\.current[\s\S]*?update\(\)/,
    'ghost and native preview writes should run in the same frame as drag hit-testing when possible',
  )
  assert.match(
    sidebarTabPointerFlow,
    /if \(!updateSidebarRuntimeReorderPreview\(nextPendingGroupDrop\)\) \{[\s\S]*?updatePendingGroupDrop\(nextPendingGroupDrop\)/,
    'ordinary unpinned reorder crossings should use runtime transform projection before React state',
  )
})

test('pinned reorder clears runtime transforms before measuring the committed grid', async () => {
  const [pinnedSection, sidebarPinnedRuntimePreview, tabsSidebar] = await Promise.all([
    readFile(sidebarPinnedSectionPath, 'utf8'),
    readFile(sidebarPinnedRuntimePreviewPath, 'utf8'),
    readFile(tabsSidebarPath, 'utf8'),
  ])
  const pinnedLayoutEffect = pinnedSection.slice(
    pinnedSection.indexOf('useLayoutEffect(() => {'),
    pinnedSection.indexOf('useLayoutEffect(() => {', pinnedSection.indexOf('useLayoutEffect(() => {') + 1),
  )

  assert.match(
    pinnedLayoutEffect,
    /if \(skipLayoutAnimation\) \{\s*onPinnedDragSettledLayout\(\)\s*\}/,
    'committed pinned layout should clear the imperative preview during the pre-paint layout phase',
  )
  assert.ok(
    pinnedLayoutEffect.indexOf('onPinnedDragSettledLayout()') < pinnedLayoutEffect.indexOf('pinnedTileRect(element)'),
    'preview transforms must be removed before committed pinned rectangles are measured',
  )
  assert.match(
    tabsSidebar,
    /onPinnedDragSettledLayout=\{clearSidebarPinnedRuntimePreview\}/,
    'the pinned section handoff should clear only the pinned runtime transform owner',
  )
  assert.match(
    pinnedLayoutEffect,
    /traceCommitLayout = skipLayoutAnimation && isSidebarDragDebugAlwaysEnabled\(\)/,
    'extra pinned geometry measurements should remain debug-only',
  )
  assert.match(
    pinnedLayoutEffect,
    /const skipLayoutAnimation = dragJustEnded \|\| suppressPostDragCommitAnimation/,
    'the authoritative order commit following drag cleanup must remain outside FLIP animation ownership',
  )
  assert.match(
    pinnedLayoutEffect,
    /now <= postDragLayoutAnimationSuppressionUntilRef\.current/,
    'post-drag suppression should be bounded instead of leaking into later unrelated pinned changes',
  )

  const clearPinnedRuntimeTransform = sidebarPinnedRuntimePreview.slice(
    sidebarPinnedRuntimePreview.indexOf('function clearPinnedRuntimeTransform'),
    sidebarPinnedRuntimePreview.indexOf('function applyPinnedRuntimeTransform'),
  )
  assert.match(
    clearPinnedRuntimeTransform,
    /setProperty\('transition', 'none', 'important'\)[\s\S]*?removeProperty\('transform'\)[\s\S]*?getComputedStyle\(element\)\.transform[\s\S]*?removeProperty\('transition'\)/,
    'commit cleanup should resolve transform:none before restoring stylesheet transition ownership',
  )
})

test('pinned reorder diagnostics correlate native commit, grid reflow, and post-paint motion', async () => {
  const [debugLog, pinnedSection, pointerFlow, runtime] = await Promise.all([
    readFile(sidebarDragDebugLogPath, 'utf8'),
    readFile(sidebarPinnedSectionPath, 'utf8'),
    readFile(sidebarTabPointerFlowPath, 'utf8'),
    readFile(contentviewRuntimePath, 'utf8'),
  ])

  assert.match(debugLog, /export function captureSidebarPinnedLayoutDebugState/)
  assert.match(debugLog, /gridTemplateColumns/)
  assert.match(debugLog, /offsetLeft/)
  assert.match(debugLog, /element\.getAnimations\?\.\(\)/)
  assert.match(debugLog, /export function diffSidebarPinnedLayoutDebugState/)

  assert.match(pinnedSection, /data-slot-id=\{entry\.slotId\}/)
  assert.match(pinnedSection, /pinned-drag:commit-layout:preview-cleared/)
  assert.match(pinnedSection, /logPostCommitFrame\('first-raf'\)/)
  assert.match(pinnedSection, /logPostCommitFrame\('second-raf'\)/)
  assert.match(pinnedSection, /logPostCommitFrame\('motion-deadline'\)/)
  assert.match(pinnedSection, /layoutDeltaFromBeforeCleanup/)

  assert.match(pointerFlow, /pinned-drag:release:before-native-commit/)
  assert.match(pointerFlow, /pinned-drag:release:after-authoritative-flush/)
  assert.match(pointerFlow, /pinned-drag:release:after-runtime-settle/)
  assert.match(runtime, /runtime:set-tab-pinned:native-committed/)
  assert.match(runtime, /runtime:set-tab-pinned:renderer-projection-enqueued/)
})

test('sidebar tab reorder hot path uses a prepared drag runtime', async () => {
  const [
    sidebarDragRuntime,
    sidebarTabPointerFlow,
  ] = await Promise.all([
    readFile(sidebarDragRuntimePath, 'utf8'),
    readFile(sidebarTabPointerFlowPath, 'utf8'),
  ])
  const tabPointerMoveBody = sidebarTabPointerFlow.match(
    /export function handleSidebarTabPointerMove\([\s\S]*?\n}\n\nexport async function handleSidebarTabPointerEnd/,
  )?.[0]
  assert.ok(tabPointerMoveBody, 'expected sidebar tab pointermove handler')

  assert.match(
    sidebarDragRuntime,
    /export function prepareSidebarDragRuntime/,
    'sidebar drag should prepare tab order, group maps, and scratch buffers outside the hot resolver',
  )
  assert.match(
    sidebarDragRuntime,
    /groupBoundariesScratch: new Map\(\)/,
    'prepared drag runtime should own reusable boundary scratch storage',
  )
  assert.match(
    tabPointerMoveBody,
    /const dragRuntime = getOrPrepareSidebarDragRuntime\(current, tabs, tabGroups\)/,
    'pointermove should reuse a prepared drag runtime for the active session',
  )
  assert.match(
    tabPointerMoveBody,
    /normalFrameTabIds = dragRuntime\.normalFrameTabIds/,
    'pointermove should not rebuild normal tab order every frame',
  )
  assert.match(
    tabPointerMoveBody,
    /prepareSidebarDragGroupBoundaries\(dragRuntime/,
    'pointermove should resolve group boundaries into reusable prepared-runtime scratch storage',
  )
  assert.doesNotMatch(
    tabPointerMoveBody,
    /getNormalFrameTabIds\(tabs, tabGroups\)|new Set\(draggedTabIds\)|new Set\(\[current\.tabId\]\)/,
    'the main pointermove reorder path should avoid per-frame tab-order and dragged-set allocation',
  )
})

test('sidebar drag animation ownership stays in the runtime projection layer', async () => {
  const [
    css,
    sidebarMotionController,
    tabsSidebar,
  ] = await Promise.all([
    readFile(browserShellCssPath, 'utf8'),
    readFile(sidebarMotionControllerPath, 'utf8'),
    readFile(tabsSidebarPath, 'utf8'),
  ])

  assert.match(
    sidebarMotionController,
    /enabled\?: boolean/,
    'sidebar WAAPI motion controller should support being suspended during drag',
  )
  assert.match(
    sidebarMotionController,
    /input\.enabled === false[\s\S]*?previousLayoutRef\.current = input\.layout[\s\S]*?cancelSidebarMotionAnimations/,
    'suspended sidebar motion should cancel active animations and sync the latest layout without animating',
  )
  assert.match(
    tabsSidebar,
    /const \[sidebarMotionReleaseHold, setSidebarMotionReleaseHold\] = useState\(false\)/,
    'sidebar should retain a dedicated post-release motion suppression latch',
  )
  assert.match(
    tabsSidebar,
    /const sidebarMotionHoldSourceActive =\s*sidebarDragVisualActive \|\|\s*sidebarDragGhostLandingActive[\s\S]*?const sidebarMotionSuppressed =\s*sidebarMotionHoldSourceActive \|\|\s*sidebarMotionReleaseHold/,
    'active drag visuals and ghost landing should synchronously suppress motion before effects run',
  )
  assert.doesNotMatch(
    tabsSidebar,
    /const \[sidebarMotionSuppressed, setSidebarMotionSuppressed\] = useState/,
    'motion suppression must not depend solely on an effect-updated state latch',
  )
  assert.match(
    tabsSidebar,
    /const normalSidebarMotionEnabled =\s*!sidebarMotionSuppressed[\s\S]*?normalGroupDragPreviewGroupId !== null/,
    'normal row WAAPI motion should be suspended while drag projection owns row movement',
  )
  assert.match(
    tabsSidebar,
    /enabled: normalSidebarMotionEnabled && normalRowsForRender\.spacers === null,[\s\S]*?layout: sidebarLayout/,
    'normal row WAAPI motion should be disabled while drag projection owns row movement or rows are windowed',
  )
  assert.match(
    tabsSidebar,
    /const pinnedGroupPendingDropActive =[\s\S]*?pinnedGroupMotionContext\.activePreviewGroupId[\s\S]*?pinnedGroupMotionContext\.pendingPreviewTabId/,
    'pinned-group tab reorder previews should keep a narrow motion-controller enable signal',
  )
  assert.match(
    tabsSidebar,
    /const pinnedGroupSidebarMotionEnabled =\s*\(!sidebarMotionSuppressed && !sidebarTabDragVisualActive\) \|\|\s*groupDragPreviewRecentlyActive/,
    'tab drags should keep generic pinned-group FLIP disabled while runtime projection owns movement',
  )
  assert.match(
    tabsSidebar,
    /enabled: pinnedGroupSidebarMotionEnabled,[\s\S]*?layout: renderedPinnedGroupLayout/,
    'pinned-group row WAAPI motion should be wired to the pinned group layout gate',
  )
  assert.match(
    tabsSidebar,
    /data-tab-dragging=\{sidebarMotionSuppressed \? 'true' : 'false'\}/,
    'dragging data attribute should stay active through the release suppression window',
  )
  assert.doesNotMatch(
    css,
    /\.tabs-sidebar\[data-tab-dragging='true'\] \.tabs-sidebar__(?:item|tab|group-row),/,
    'ordinary sidebar rows should keep their CSS transitions to avoid whole-list repaint flashes',
  )
  assert.match(
    css,
    /\.tabs-sidebar\[data-tab-dragging='true'\] \.tabs-sidebar__item\[data-reordering='true'\],[\s\S]*?\.tabs-sidebar\[data-tab-dragging='true'\] \.tabs-sidebar__drag-ghost[\s\S]*?transition: none !important;/,
    'actively dragged/reordering sidebar rows and ghosts should still suppress CSS transitions',
  )
})

test('sidebar pinned handoffs clear stale group reentry memory', async () => {
  const tabPointerFlow = await readFile(sidebarTabPointerFlowPath, 'utf8')

  assert.match(
    tabPointerFlow,
    /if \(leftStripBand\) \{[\s\S]{0,160}?resetSidebarTabDragGroupReentryMemory\(current, dragBoundaryLineCacheRef\.current\)/,
    'native lift-out should clear group exit memory before a possible re-dock',
  )
  assert.match(
    tabPointerFlow,
    /if \(pinnedDropSurfaceActive\) \{[\s\S]{0,160}?resetSidebarTabDragGroupReentryMemory\(current, dragBoundaryLineCacheRef\.current\)/,
    'standalone pinned tab handoff should clear group exit memory before returning to normal groups',
  )
  assert.match(
    tabPointerFlow,
    /if \(pointerInPinnedGroupDropZone && !leftStripBand\) \{[\s\S]{0,160}?resetSidebarTabDragGroupReentryMemory\(current, dragBoundaryLineCacheRef\.current\)/,
    'pinned-group handoff should clear normal group exit memory before returning to normal groups',
  )
})

test('sidebar pinned group preview keeps section layout neutral while the divider animates', async () => {
  const css = await readFile(browserShellCssPath, 'utf8')
  const dragSessions = await readFile(sidebarDragSessionsPath, 'utf8')
  const motionController = await readFile(sidebarMotionControllerPath, 'utf8')
  const sidebarGroupPointerFlow = await readFile(sidebarGroupPointerFlowPath, 'utf8')
  const tabsSidebar = await readFile(tabsSidebarPath, 'utf8')

  assert.doesNotMatch(
    css,
    /\.tabs-sidebar__pinned-groups-section::after/,
    'pinned group dividers should be rendered by the section boundary, not the row list',
  )
  assert.match(
    css,
    /\.tabs-sidebar__section-boundary::before\s*\{/,
    'section boundaries should own the visible divider line',
  )
  assert.match(
    css,
    /\.tabs-sidebar__section-boundary\s*\{[\s\S]*?position:\s*absolute;[\s\S]*?top:\s*var\(\s*--tabs-sidebar-section-boundary-runtime-y,\s*var\(--tabs-sidebar-section-boundary-y, 0\)\s*\);/,
    'section boundaries should be model-positioned overlays with an isolated runtime override',
  )
  assert.match(
    css,
    /\.tabs-sidebar__pinned-groups-section \+ \.tabs-sidebar__section-boundary\[data-boundary-id='pinned-tab-groups:normal-tabs'\] \+ \.tabs-sidebar__list\s*\{[^}]*padding-top:\s*0;/,
    'normal-list spacing should continue directly after the shared Tabs supersection',
  )
  assert.doesNotMatch(
    css,
    /data-divider-motion='fading'/,
    'section boundary movement should use reorder-style transform motion, not fade-on-shift',
  )
  assert.match(
    motionController,
    /export function useSidebarLogicalVerticalMotion[\s\S]*?planSidebarMeasuredVerticalMotion/,
    'logical section boundary motion should reuse the same previous-top/next-top math as reorder motion',
  )
  assert.match(
    tabsSidebar,
    /useSidebarLogicalVerticalMotion\(\{[\s\S]*?motionKey:\s*sidebarSections\.pinnedGroupBoundary\.motionKey,[\s\S]*?top:\s*sidebarSections\.pinnedGroupBoundary\.top,/,
    'the pinned group boundary should animate from section-model coordinates',
  )
  assert.doesNotMatch(
    tabsSidebar,
    /pinnedGroupsSectionFlowCompensationPx/,
    'pin/unpin previews must take real layout space: compensating section flow while the structural preview also inserts the group double-counts the dragged band',
  )
  assert.doesNotMatch(
    css,
    /transition:[^;]*!important\s*,/,
    'transition declarations should put !important once at the end, not on each comma item',
  )
  assert.doesNotMatch(
    css,
    /\.tabs-sidebar\[data-tab-dragging='true'\]\[data-group-(?:un)?pin-preview='true'\] \.tabs-sidebar__pinned-groups-section/,
    'pinned group previews should not key flow behavior off the broad tab-dragging flag',
  )
  const pinnedGroupsSectionRule = css.match(/\.tabs-sidebar__pinned-groups-section\s*\{[\s\S]*?\n\}/)?.[0] ?? ''
  assert.match(
    pinnedGroupsSectionRule,
    /transition:\s*opacity 120ms ease;/,
    'pinned group section flow should update immediately while row/boundary motion owns visual easing',
  )
  assert.doesNotMatch(
    pinnedGroupsSectionRule,
    /transition:[\s\S]*height var\(--sidebar-motion-row-duration\)/,
    'pinned group collapse/expand must not delay layout flow through a height transition',
  )
  assert.match(
    css,
    /\.tabs-sidebar\[data-group-preview-flow-immediate='true'\] \.tabs-sidebar__pinned-groups-section\s*\{[\s\S]*?transition:\s*opacity 120ms ease;/,
    'group pin/unpin preview should reserve section flow immediately; row FLIP owns the visual animation so normal rows never paint at the top before height catches up',
  )
  assert.match(
    tabsSidebar,
    /data-group-preview-flow-immediate=\{groupDragPreviewRecentlyActive \? 'true' : 'false'\}/,
    'the immediate-flow override should stay active for the preview-clear render too, so collapse does not animate flow for one stale frame',
  )
  assert.match(
    tabsSidebar,
    /suppressMeasuredContainerOffsetY:\s*\n\s*Boolean\(sidebarMotionContext\.suppressMeasuredContainerOffsetY\) \|\|\s*\n\s*!groupDragPreviewRecentlyActive/,
    'with preview flow reserved immediately, normal-row FLIP should include measured container offsets instead of suppressing them',
  )
  assert.match(
    tabsSidebar,
    /containerOffsetSplitGroupId: groupDragPreviewRecentlyActive[\s\S]*?pinnedGroupDragPreviewGroupId[\s\S]*?normalGroupDragPreviewGroupId[\s\S]*?draggingGroupVisual\?\.groupId/,
    'normal group pin previews should split measured container offset at the dragged group so above-source rows ride the list instead of flashing upward',
  )
  assert.match(
    motionController,
    /containerOffsetY:[\s\S]*?measuredContainerOffsetY/,
    'the measured container offset should still be passed to the motion model for rows that need source-removal compaction cancellation',
  )
  assert.match(
    tabsSidebar,
    /useLayoutEffect\(\(\) => \{\s*\n\s*const visual = draggingGroupVisualRef\.current\s*\n\s*if \(!visual\) return\s*\n\s*applyDraggingGroupVisualFrame\(/,
    'preview remounts must re-hide the dragged group rows before paint: relying on the next pointermove frame leaves a one-frame full-opacity duplicate of the group at its new slot',
  )
  assert.match(
    tabsSidebar,
    /if \(current\?\.groupId === groupId\) return current/,
    'the fixed group drag overlay should survive source/target row remounts instead of rebuilding from the newly mounted section',
  )
  assert.match(
    tabsSidebar,
    /hiddenSources: new Set\(\)/,
    'all layout rows hidden behind the stable drag overlay should be tracked for cleanup, including rows mounted after a section crossing',
  )
  assert.match(
    sidebarGroupPointerFlow,
    /const visualOriginTop = groupDrag\.groupRect\.top/,
    'the group drag overlay should stay anchored to the drag-start rect, not retarget to the hidden source or target row during pinned-section crossings',
  )
  assert.match(
    dragSessions,
    /placementProjection: SidebarGroupPlacementProjection \| null/,
    'group drags should have one active placement projection for release instead of committing from a shared target index',
  )
  assert.match(
    dragSessions,
    /lastNormalTargetIndex: number \| null[\s\S]*lastPinnedGroupTargetIndex: number \| null[\s\S]*normalAcceptedTargetClientY: number \| null[\s\S]*normalAcceptedTargetIndex: number \| null[\s\S]*normalAcceptedTargetResolveDirection: 'down' \| 'up' \| null/,
    'normal-list preview, pinned-group preview, and normal accepted-target hysteresis should keep separate memory',
  )
  assert.match(
    sidebarGroupPointerFlow,
    /const acceptedTargetIndex =\s*\n\s*groupDrag\.normalAcceptedTargetIndex \?\?[\s\S]*?candidateTargetIndex: rawTargetIndex,/,
    'normal group reorder hysteresis should compare the raw candidate against numeric accepted-target memory',
  )
  assert.match(
    sidebarGroupPointerFlow,
    /const targetResolveDirection = resolveSidebarGroupBlockTargetResolveDirection\(\{[\s\S]*?acceptedTargetIndex,[\s\S]*?dragDirection,[\s\S]*?sourceOrderIndex: groupDrag\.sourceOrderIndex,/,
    'normal group raw geometry should keep the accepted-side edge during tiny pointer reversals',
  )
  assert.doesNotMatch(
    sidebarGroupPointerFlow,
    /resolveGroupBlockTargetDirection/,
    'normal group reorder should not derive raw geometry from stale target/source direction',
  )
  assert.match(
    sidebarGroupPointerFlow,
    /lastTargetIndex:\s*groupDrag\.lastPinnedGroupTargetIndex/,
    'pinned group reorder direction should use pinned target memory only',
  )
  assert.match(
    sidebarGroupPointerFlow,
    /const targetIndex = readGroupPlacementProjectionTargetIndex\(groupDrag\.placementProjection\)/,
    'release should commit from the active placement projection rather than stale target memory from another section',
  )
  assert.doesNotMatch(
    sidebarGroupPointerFlow,
    /groupDrag\.lastTargetIndex = null/,
    'section crossings should not erase the shared target index directly; clearing the active placement projection preserves per-section memory',
  )
  assert.match(
    sidebarGroupPointerFlow,
    /updateNormalGroupBlockReorderTarget\('group-drag:pinned-preview:exit-target', \{\s*\n\s*forcePreviewUpdate: true,\s*\n\s*forceStructuralPreview: true,/,
    'leaving pinned preview should write the normal structural preview in the same pointer frame even when the target index did not numerically change',
  )
})

test('sidebar pinned surface exit clears the temporary normal-order anchor', async () => {
  const tabPointerFlow = await readFile(sidebarTabPointerFlowPath, 'utf8')

  assert.match(
    tabPointerFlow,
    /if \(!pinnedDropSurfaceActive\) \{[\s\S]{0,260}?resetSidebarTabDragPinnedPreviewState\(current\)/,
    'leaving the standalone pinned surface should clear the source-order anchor before normal/group hit-testing resumes',
  )
})

test('sidebar drag performance tracing is opt-in and covers the remaining hot-path costs', async () => {
  const [
    css,
    sidebarDragGeometry,
    sidebarDragPerformance,
    sidebarMotionController,
    sidebarPendingGroupDrop,
    sidebarPinnedSectionLayout,
    sidebarPointerGestureController,
    sidebarRowTransformProjection,
    tabsSidebar,
  ] = await Promise.all([
    readFile(browserShellCssPath, 'utf8'),
    readFile(sidebarDragGeometryPath, 'utf8'),
    readFile(sidebarDragPerformancePath, 'utf8'),
    readFile(sidebarMotionControllerPath, 'utf8'),
    readFile(sidebarPendingGroupDropPath, 'utf8'),
    readFile(sidebarPinnedSectionLayoutPath, 'utf8'),
    readFile(sidebarPointerGestureControllerPath, 'utf8'),
    readFile(sidebarRowTransformProjectionPath, 'utf8'),
    readFile(tabsSidebarPath, 'utf8'),
  ])

  assert.match(
    sidebarDragPerformance,
    /browser-shell:sidebar-drag-performance/,
    'sidebar drag tracing should be gated behind a localStorage opt-in',
  )
  assert.match(
    sidebarDragPerformance,
    /export function beginSidebarDragPerformanceSession/,
    'drag tracing should start once per drag session instead of sampling global state every frame',
  )
  const recordCounterBody = sidebarDragPerformance.match(
    /export function recordSidebarDragPerformanceCounter\([\s\S]*?\n}\n\nexport function endSidebarDragPerformanceSession/,
  )?.[0]
  assert.ok(recordCounterBody, 'expected sidebar drag counter recorder')
  assert.doesNotMatch(
    recordCounterBody,
    /localStorage|getItem|isSidebarDragPerformanceTracingEnabled/,
    'recording a disabled counter should only check whether an in-memory session exists',
  )
  assert.match(
    sidebarPointerGestureController,
    /recordSidebarDragPerformanceCounter\('pointerEvents'\)/,
    'raw pointer event pressure should be countable during a traced drag',
  )
  assert.match(
    sidebarPointerGestureController,
    /recordSidebarDragPerformanceCounter\('visualFrames'\)/,
    'coalesced visual decision frames should be countable during a traced drag',
  )
  assert.match(
    sidebarPointerGestureController,
    /endSidebarDragPerformanceSession\('pointer-end'\)/,
    'traced drag sessions should report counters when the pointer commits',
  )
  assert.match(
    tabsSidebar,
    /recordSidebarDragPerformanceCounter\('runtimeProjectionFrames'\)/,
    'runtime transform projection frames should be countable',
  )
  assert.match(
    tabsSidebar,
    /recordSidebarDragPerformanceCounter\('structuralFallbacks'\)/,
    'fallbacks from runtime transforms to structural React previews should be visible',
  )
  assert.match(
    tabsSidebar,
    /recordSidebarDragPerformanceCounter\('targetTableHits'\)/,
    'prepared target-table hits should be countable',
  )
  assert.match(
    tabsSidebar,
    /recordSidebarDragPerformanceCounter\('targetTableMisses'\)/,
    'prepared target-table misses should be countable',
  )
  assert.match(
    sidebarRowTransformProjection,
    /recordSidebarDragPerformanceCounter\('runtimeTransformWrites'\)/,
    'runtime transform writes should be countable',
  )
  assert.match(
    sidebarRowTransformProjection,
    /recordSidebarDragPerformanceCounter\('runtimeTransformClears'\)/,
    'runtime transform clears should be countable',
  )
  assert.match(
    tabsSidebar,
    /recordSidebarDragPerformanceCounter\('nativeSnapshotGenerations'\)/,
    'native tear-out snapshot work should be visible in traced sessions',
  )
  assert.match(
    sidebarPendingGroupDrop,
    /recordSidebarDragPerformanceCounter\('reactPreviewUpdates'\)/,
    'React preview commits should be countable separately from runtime transforms',
  )
  assert.match(
    sidebarPendingGroupDrop,
    /recordSidebarDragPerformanceCounter\('commitWrites'\)/,
    'real tab-order writes should be countable at commit time',
  )
  assert.match(
    sidebarDragGeometry,
    /recordSidebarDragPerformanceCounter\('domRectReads'\)/,
    'remaining DOM geometry reads should be countable',
  )
  assert.match(
    sidebarMotionController,
    /recordSidebarDragPerformanceCounter\('waapiAnimationsStarted'\)/,
    'WAAPI starts should be countable so drag-time animation ownership is auditable',
  )
  assert.match(
    sidebarPinnedSectionLayout,
    /--tabs-sidebar-pinned-anchor-margin/,
    'pinned section geometry should publish the normal-list anchor correction from prepared row count',
  )
  assert.match(
    css,
    /\.tabs-sidebar__pinned-section:not\(\[data-empty='true'\]\) \{[\s\S]*?margin-bottom: var\(--tabs-sidebar-pinned-anchor-margin, -6px\);/,
    'one pinned tile row should anchor the normal list at the previous second-row position plus an 8px gutter',
  )
  assert.match(
    css,
    /\.tabs-sidebar \{[\s\S]*?--tabs-sidebar-surface-background: var\(\s*--window-sidebar-glass-background,\s*var\(--window-c-titlebar-background\)\s*\);[\s\S]*?--tabs-sidebar-pinned-tile-background:[\s\S]*?background: var\(--tabs-sidebar-surface-background\);/,
    'the sidebar should use the shared layout chrome surface while sharing pinned tile material through a token',
  )
  assert.match(
    css,
    /\.window-frame\[data-private-browsing='true'\]:not\(\[data-app-mode='pwa'\]\) \{[\s\S]*?--window-sidebar-glass-background: var\(--private-chrome-solid\);/,
    'private browsing sidebars should not use the translucent bottom-wash gradient in dark mode',
  )
  assert.match(
    css,
    /\.tabs-sidebar__pinned-tab \{[\s\S]*?background: var\(--tabs-sidebar-pinned-tile-background\);/,
    'pinned tabs should share their material token with the pinned-area gutter',
  )
  assert.match(
    css,
    /\.tabs-sidebar__pinned-section:not\(\[data-empty='true'\]\) ~ \.tabs-sidebar__scroll-area \.tabs-sidebar__list\s*\{[^}]*padding-top:\s*4px;/,
    'normal rows should keep the pinned-section anchor spacing after the pinned section is lifted out of the scroll area',
  )
  assert.match(
    css,
    /\.tabs-sidebar__pinned-section \{[\s\S]*?position: relative;[\s\S]*?z-index: 3;[\s\S]*?background: transparent;/,
    'pinned tabs should remain visually on the same transparent glass as the rest of the sidebar',
  )
  assert.doesNotMatch(
    css,
    /--tabs-sidebar-occluding-background|\.tabs-sidebar__pinned-section:not\(\[data-empty='true'\]\)::after \{[^}]*height: 8px/,
    'the pinned/normal gutter should come from layout spacing, not a separate color band',
  )
  assert.match(
    css,
    /\.tabs-sidebar__pinned-section:not\(\[data-empty='true'\]\)::after \{[\s\S]*?bottom: 4px;[\s\S]*?height: 1px;[\s\S]*?background: transparent;/,
    'the scrolled divider should sit at the real scroll-area handoff instead of the physical section bottom',
  )
  assert.match(
    css,
    /\.tabs-sidebar\[data-normal-tabs-scrolled='true'\] \.tabs-sidebar__pinned-section:not\(\[data-empty='true'\]\)::after \{[\s\S]*?background:/,
    'pinned tabs should reveal a divider only while the normal tab list is scrolled beneath them',
  )
  assert.doesNotMatch(
    css,
    /--tabs-sidebar-sticky-background|\.tabs-sidebar__pinned-section \{[^}]*backdrop-filter:/,
    'pinned tabs should not use a separate frosted overlay that changes the sidebar color',
  )
  assert.doesNotMatch(
    css,
    /\.window-titlebar,\s*\.window-content,\s*\.tabs-sidebar,\s*\.browser-top-bar,\s*\.browser-bookmarks-bar\s*\{[\s\S]*?backdrop-filter:/,
    'window glass should come from native vibrancy, not a renderer backdrop-filter that samples the active page',
  )
  assert.match(
    tabsSidebar,
    /<TabsSidebarPinnedSection[\s\S]*?\/>\s*<div[\s\S]*?className="tabs-sidebar__scroll-area"[\s\S]*?onScroll=\{handleSidebarScroll\}/,
    'the pinned tab section should sit outside the scrolling normal tab list so rows do not paint underneath it',
  )
  assert.match(
    tabsSidebar,
    /data-normal-tabs-scrolled=\{normalTabsScrolledUnderPinned \? 'true' : 'false'\}/,
    'the sidebar should expose whether normal tabs are scrolled under the pinned section',
  )
  assert.match(
    tabsSidebar,
    /data-normal-tabs-scrolled-under-footer=\{normalTabsScrolledUnderFooter \? 'true' : 'false'\}/,
    'the sidebar should expose whether normal tabs are scrolled under the footer section',
  )
  assert.match(
    tabsSidebar,
    /requestAnimationFrame\([\s\S]*?updateSidebarScrollAffordances\(target\)/,
    'scroll affordance state should be rAF coalesced instead of updating on every scroll event',
  )
})

test('sidebar reorder preview keeps rows stable and projects transforms', async () => {
  const [
    sidebarDragScene,
    sidebarDragTransaction,
    sidebarLayoutState,
    sidebarRowTransformProjection,
    tabsSidebar,
  ] = await Promise.all([
    readFile(sidebarDragScenePath, 'utf8'),
    readFile(sidebarDragTransactionPath, 'utf8'),
    readFile(sidebarLayoutStatePath, 'utf8'),
    readFile(sidebarRowTransformProjectionPath, 'utf8'),
    readFile(tabsSidebarPath, 'utf8'),
  ])

  assert.match(
    sidebarLayoutState,
    /const useTransformOnlyPendingDrop = shouldUseTransformOnlySidebarPendingDrop\(\{[\s\S]*?pendingGroupDrop/,
    'same-scope sidebar tab reorder should use the transform-only eligibility helper',
  )
  assert.match(
    sidebarLayoutState,
    /shouldUseTransformOnlySidebarPendingDrop/,
    'transform-only projection should be blocked by structural group-boundary previews in the shared helper',
  )
  assert.match(
    sidebarLayoutState,
    /const renderPendingGroupDrop = useTransformOnlyPendingDrop \? null : pendingGroupDrop/,
    'transform-only reorder should keep rendered row layout detached from pending drop state',
  )
  assert.match(
    sidebarLayoutState,
    /buildSidebarRowTransformProjection\(\{[\s\S]*?base: sidebarLayout,[\s\S]*?projected: projectedSidebarLayout/,
    'layout state should compute row transforms by comparing stable and projected layouts',
  )
  assert.match(
    sidebarRowTransformProjection,
    /element\.style\.transform = projectionTranslateY\(transform\.y\)/,
    'row reorder preview should be applied as compositor transforms',
  )
  assert.match(
    tabsSidebar,
    /pendingGroupDrop: renderPendingGroupDrop/,
    'drag geometry and row state should receive the render-safe pending drop instead of every target-crossing preview',
  )
  assert.match(
    tabsSidebar,
    /const preparedSidebarRenderRows = useMemo\([\s\S]*?prepareSidebarRenderRows\(renderRows, normalRowsListPaddingTopPx\)/,
    'sidebar insertion geometry should be prepared from render rows instead of rebuilt during pointer frames',
  )
  assert.match(
    tabsSidebar,
    /alignSidebarLayoutTopToRenderedList\([\s\S]*?targetLayout\.top,[\s\S]*?normalRowsListPaddingTopPx/,
    'runtime landing targets should map canonical layout coordinates through the rendered list padding',
  )
  assert.match(
    tabsSidebar,
    /preparedSidebarRenderRows\.insertionTopByIndex\[clampedInsertionIndex\]/,
    'sidebar insertion rect reads should use prepared prefix geometry',
  )
  assert.match(
    tabsSidebar,
    /useSidebarRowTransformProjection\(\{[\s\S]*?projection: sidebarRowTransformProjection/,
    'sidebar should install the transform projection layer for reorder previews',
  )
  assert.match(
    tabsSidebar,
    /updatePendingGroupDropCommitIntent\(next\)/,
    'ordinary reorder target crossings should update commit intent without React state',
  )
  assert.match(
    tabsSidebar,
    /updateSidebarRuntimeBlockReorderPreview/,
    'group/block reorder target crossings should have an imperative runtime projection path',
  )
  assert.match(
    sidebarDragTransaction,
    /export function prepareSidebarDragTransaction/,
    'runtime reorder should prepare a transaction object before pointer target crossings',
  )
  assert.match(
    sidebarDragTransaction,
    /export type PreparedSidebarDragTargetTable/,
    'runtime reorder should prepare a target table for the active drag',
  )
  assert.match(
    sidebarDragScene,
    /export type PreparedSidebarDragScene/,
    'sidebar drag should expose one prepared scene for placement and transform command lookup',
  )
  assert.match(
    sidebarDragScene,
    /placementTables:[\s\S]*PreparedSidebarDragPlacementSlotTable/,
    'the prepared scene should own placement target tables',
  )
  assert.match(
    sidebarDragScene,
    /transaction: PreparedSidebarDragTransaction/,
    'the prepared scene should own the transform command transaction',
  )
  assert.match(
    sidebarDragTransaction,
    /transaction\.targetTable\.commands\.get\(sidebarDragTransactionTargetSignature\(target\)\)/,
    'runtime reorder target crossings should be lookup-only against the prepared target table',
  )
  assert.match(
    tabsSidebar,
    /sidebarDragSceneRef\.current\s*=\s*prepareSidebarDragScene\([\s\S]*?prepareSidebarRuntimeDragTransaction\(options\)/,
    'sidebar drag start should prepare one scene for the gesture',
  )
  assert.match(
    tabsSidebar,
    /resolvePreparedSidebarDragSceneTargetCommand\([\s\S]*?sidebarDragSceneRef\.current,[\s\S]*?transactionTarget/,
    'ordinary reorder target crossings should resolve prepared transform commands through the scene',
  )
  assert.match(
    tabsSidebar,
    /useSidebarDragGeometry\(\{[\s\S]*?sidebarDragSceneRef,/,
    'drag geometry should receive the same scene used for runtime transform commands',
  )
  assert.doesNotMatch(
    tabsSidebar,
    /resolveSidebarDragTransactionProjection\((sidebarDragTransactionRef|sidebarDragSceneRef)\.current/,
    'pointermove should not lazily build transaction projections on first target crossing',
  )
  assert.match(
    tabsSidebar,
    /settleSidebarRuntimeReorderPreviewAfterCommit/,
    'runtime transforms should be held through the commit handoff before being cleared',
  )
  assert.match(
    sidebarRowTransformProjection,
    /applySidebarRuntimeTransformCommandFrame/,
    'runtime transform command application should use the diffed style-write path',
  )
  assert.doesNotMatch(
    sidebarLayoutState,
    /normalGroups,\s*\n/,
    'prepared sidebar drag transactions should use the in-scope normalTabGroups value',
  )
})

test('sidebar tab drag semantics are placement-owned', async () => {
  const [
    sidebarDragGeometry,
    sidebarDragPlacement,
    sidebarDragPlacementReducer,
    sidebarDragProjection,
    sidebarDragProjectionResolver,
    sidebarDragRelease,
    sidebarTabPointerFlow,
    tabsSidebar,
  ] = await Promise.all([
    readFile(sidebarDragGeometryPath, 'utf8'),
    readFile(sidebarDragPlacementPath, 'utf8'),
    readFile(sidebarDragPlacementReducerPath, 'utf8'),
    readFile(sidebarDragProjectionPath, 'utf8'),
    readFile(sidebarDragProjectionResolverPath, 'utf8'),
    readFile(sidebarDragReleasePath, 'utf8'),
    readFile(sidebarTabPointerFlowPath, 'utf8'),
    readFile(tabsSidebarPath, 'utf8'),
  ])

  assert.match(
    sidebarDragProjection,
    /placement: SidebarDragPlacement/,
    'sidebar drag projection should carry placement as its canonical semantic state',
  )
  assert.match(
    sidebarDragPlacement,
    /export type PreparedSidebarDragPlacementSlotTable/,
    'sidebar drag placement should expose a prepared slot table as the geometry-owned target set',
  )
  assert.match(
    sidebarDragPlacement,
    /export type SidebarDragPlacementSlotRegion/,
    'prepared placement slots should name the group region explicitly',
  )
  assert.match(
    sidebarDragPlacement,
    /region: SidebarDragPlacementSlotRegion/,
    'each prepared placement interval should carry its canonical group region',
  )
  assert.match(
    sidebarDragPlacement,
    /sidebarDragPlacementSlotBandFromRegion/,
    'legacy edge bands should be derived from prepared slot regions',
  )
  assert.match(
    sidebarDragGeometry,
    /buildPreparedSidebarDragPlacementSlotTable/,
    'sidebar drag geometry should prepare placement slot tables instead of making pointermove own slot semantics',
  )
  assert.match(
    sidebarDragGeometry,
    /resolvePreparedSidebarDragScenePlacementSlot\([\s\S]*?preparedTable\.key,[\s\S]*?pointerClientY/,
    'sidebar drag geometry should resolve normal pointermove targets through the prepared scene first',
  )
  assert.match(
    sidebarTabPointerFlow,
    /const rawPlacementSlot = computeSidebarPlacementSlot/,
    'sidebar tab pointer flow should ask geometry for prepared placement slots before using legacy drop-target adapters',
  )
  assert.match(
    sidebarTabPointerFlow,
    /leadingEdgePlacementSlot/,
    'leading-edge hysteresis should also carry prepared placement slot context',
  )
  assert.match(
    sidebarDragProjectionResolver,
    /rawPlacementSlot\?: PreparedSidebarDragPlacementSlot/,
    'sidebar drag resolver should accept prepared placement slots at the projection boundary',
  )
  assert.match(
    sidebarDragProjectionResolver,
    /resolveSidebarDragPlacementDecision/,
    'sidebar drag resolver should use the placement reducer instead of the preview-state decision model',
  )
  assert.doesNotMatch(
    sidebarDragProjectionResolver,
    /decideSidebarTabDrag/,
    'sidebar drag resolver should not depend on the legacy preview-state decision output',
  )
  assert.match(
    sidebarDragPlacementReducer,
    /placement: SidebarDragPlacement/,
    'placement reducer should output canonical placement directly',
  )
  assert.doesNotMatch(
    sidebarDragPlacementReducer,
    /previewState/,
    'placement reducer should not produce preview-state semantics',
  )
  assert.doesNotMatch(
    sidebarDragProjection,
    /visualGroupId|suppressedGroupId|SidebarDragProjectionKind|SidebarDropSlot/,
    'projection should not store separate visual/suppressed group or legacy slot semantics',
  )
  assert.doesNotMatch(
    sidebarTabPointerFlow,
    /previewState\.kind/,
    'pointer flow should not branch on preview-state transition labels',
  )
  assert.match(
    tabsSidebar,
    /sidebarDragProjectionBackgroundGroupId\(projection\)/,
    'runtime group background should be derived from placement',
  )
  assert.match(
    sidebarDragRelease,
    /input\.projection\?\.placement\.kind/,
    'release should commit from projection placement instead of recomputing the semantic target',
  )
})

test('horizontal tab reorder previews during pointermove and commits once on release', async () => {
  const tabsBar = await readFile(tabsBarPath, 'utf8')
  const pointerMoveBody = tabsBar.match(
    /const handleTrackedPointerMove = useCallback\([\s\S]*?\n {2}\)\n\n {2}const handleTrackedPointerEnd/,
  )?.[0]
  assert.ok(pointerMoveBody, 'expected horizontal pointermove handler')

  assert.match(
    pointerMoveBody,
    /updateHorizontalReorderPreview\(current, targetIndex\)/,
    'pointermove should update visual reorder preview state',
  )
  assert.doesNotMatch(
    pointerMoveBody,
    /reorderHorizontalUnpinnedTab\(current\.tabId, targetIndex\)/,
    'pointermove should not commit real tab order while crossing tab midpoints',
  )
  assert.match(
    tabsBar,
    /commitHorizontalReorderPreview\(current\)/,
    'pointerup should commit the previewed horizontal reorder',
  )
})

test('tear-out split release does not flash a standalone tab before split lands', async () => {
  const [
    sidebarTabPointerFlow,
    tabsBar,
  ] = await Promise.all([
    readFile(sidebarTabPointerFlowPath, 'utf8'),
    readFile(tabsBarPath, 'utf8'),
  ])

  const sidebarCommitDecisionIndex = sidebarTabPointerFlow.indexOf("logSidebarDragDebug('release:commit-decision'")
  assert.notEqual(sidebarCommitDecisionIndex, -1, 'expected sidebar release commit-decision log')
  const sidebarPlacementCommitIndex = sidebarTabPointerFlow.indexOf(
    "if (releasePlan.kind === 'pinned-group')",
    sidebarCommitDecisionIndex,
  )
  assert.notEqual(sidebarPlacementCommitIndex, -1, 'expected sidebar release placement commit branches')
  const sidebarSplitGuard = sidebarTabPointerFlow.slice(sidebarCommitDecisionIndex, sidebarPlacementCommitIndex)
  assert.match(
    sidebarSplitGuard,
    /getTabTearOutSplitIntent/,
    'sidebar release should resolve split-drop intent before committing sidebar placement',
  )
  assert.doesNotMatch(
    sidebarSplitGuard,
    /commitPendingGroupDrop\(current\.tabId\)/,
    'sidebar split drops should not commit the last sidebar placement first',
  )
  assert.match(
    sidebarSplitGuard,
    /finally\s*\{\s*setTornOutTabId\(null\)\s*\}/,
    'sidebar split drops should keep the source row torn out until splitTabWithTab settles',
  )

  const horizontalSplitDirectionIndex = tabsBar.indexOf('const splitDropDirection = crossWindowHoverActive')
  assert.notEqual(horizontalSplitDirectionIndex, -1, 'expected horizontal split-drop release branch')
  const horizontalCommitTearOutIndex = tabsBar.indexOf('void commitTabTearOut', horizontalSplitDirectionIndex)
  assert.notEqual(horizontalCommitTearOutIndex, -1, 'expected horizontal tear-out commit branch')
  const horizontalSplitReleaseBlock = tabsBar.slice(horizontalSplitDirectionIndex, horizontalCommitTearOutIndex)
  const horizontalBeforeSplitBranch = horizontalSplitReleaseBlock.slice(
    0,
    horizontalSplitReleaseBlock.indexOf('if (splitDropDirection)'),
  )
  assert.doesNotMatch(
    horizontalBeforeSplitBranch,
    /setTornOutTabId\(null\)/,
    'horizontal split drops should not reveal the singleton tab before checking split intent',
  )
  assert.match(
    horizontalSplitReleaseBlock,
    /finally\s*\{\s*setTornOutTabId\(null\)\s*\}/,
    'horizontal split drops should clear torn-out state only after splitTabWithTab settles',
  )
})

test('plain sidebar reorders stay out of native tear-out preview setup', async () => {
  const [
    sidebarTabDragController,
    sidebarTabPointerFlow,
  ] = await Promise.all([
    readFile(sidebarTabDragControllerPath, 'utf8'),
    readFile(sidebarTabPointerFlowPath, 'utf8'),
  ])

  assert.doesNotMatch(
    sidebarTabDragController,
    /primeTabTearOutPreview/,
    'sidebar pointerdown should not create hidden native tear-out windows for ordinary reorders',
  )

  const reorderingBranch = sidebarTabPointerFlow.match(
    /if \(initialStage === 'reordering'\) \{[\s\S]*?\n {4}return\n {2}\}/,
  )?.[0]
  assert.ok(reorderingBranch, 'expected a dedicated initial reordering branch')
  assert.doesNotMatch(
    reorderingBranch,
    /beginTabTearOutPreview/,
    'the initial reordering branch should keep the drag ghost React-only',
  )
  assert.match(
    reorderingBranch,
    /prepare them lazily only if the pointer leaves the strip/,
    'native tear-out preview should be deferred until the drag becomes a lift',
  )
  assert.doesNotMatch(
    reorderingBranch,
    /createSidebarDragPreviewSnapshot/,
    'ordinary renderer reorders should not prepare native snapshot data',
  )
  assert.doesNotMatch(
    sidebarTabPointerFlow,
    /reorderTabBlock/,
    'sidebar tab pointer flow should project tab order visually instead of committing tab order while dragging',
  )
  assert.match(
    sidebarTabPointerFlow,
    /const nextPendingGroupDrop = \{[\s\S]*?targetOrderIndex: dropTarget\.orderIndex/,
    'sidebar pointermove should publish a pending reorder projection for drop-time commit',
  )
})

test('sidebar group-header reorder previews during pointermove and commits once on release', async () => {
  const sidebarGroupPointerFlow = await readFile(sidebarGroupPointerFlowPath, 'utf8')
  const pointerMoveBody = sidebarGroupPointerFlow.match(
    /export function handleSidebarGroupPointerMove\([\s\S]*?\n}\n\nexport function handleSidebarGroupPointerEnd/,
  )?.[0]
  assert.ok(pointerMoveBody, 'expected sidebar group pointermove handler')

  assert.match(
    pointerMoveBody,
    /updateSidebarRuntimeBlockReorderPreview\(nextPreview\)/,
    'group-header pointermove should update the runtime block projection first',
  )
  assert.doesNotMatch(
    pointerMoveBody,
    /reorderTabBlock\(draggedItem\.tabIds, targetIndex\)/,
    'group-header pointermove should not commit real tab order',
  )
  assert.match(
    sidebarGroupPointerFlow,
    /reorderTabGroup\(groupDrag\.groupId, draggedTabIds, targetIndex\)/,
    'group-header pointerup should commit the previewed group reorder once',
  )
})

test('sidebar group normal placement preview is source-agnostic', async () => {
  const sidebarGroupPointerFlow = await readFile(sidebarGroupPointerFlowPath, 'utf8')

  assert.match(
    sidebarGroupPointerFlow,
    /enterNormalGroupPlacementPreview\('fallthrough-normal-reorder', \{ haptic: false \}\)[\s\S]*?updateNormalGroupBlockReorderTarget\('group-drag:normal-preview:target-change', \{[\s\S]*?forceStructuralPreview: true/,
    'normal-source group drags should enter the live structural normal preview instead of only saving a drop target',
  )
  assert.match(
    sidebarGroupPointerFlow,
    /enterNormalGroupPlacementPreview\('pinned-preview-exit', \{ haptic: false \}\)[\s\S]*?updateNormalGroupBlockReorderTarget\('group-drag:pinned-preview:exit-target', \{[\s\S]*?forceStructuralPreview: true/,
    'leaving a pin preview should re-enter the same structural normal preview in the crossing frame',
  )
  assert.match(
    sidebarGroupPointerFlow,
    /if \(groupDrag\.normalGroupPreviewActive\) \{[\s\S]*?if \(group\.pinned\) \{[\s\S]*?exitNormalGroupPlacementPreview\('idle-zone-reentry'\)[\s\S]*?updateNormalGroupBlockReorderTarget\('group-drag:normal-preview:target-change', \{[\s\S]*?forceStructuralPreview: true/,
    'normal-source groups should keep the normal preview active while they remain in the normal list',
  )
  assert.match(
    sidebarGroupPointerFlow,
    /else if \(releaseStage === 'reordering' && groupDrag\.normalGroupPreviewActive\) \{[\s\S]*?if \(draggedGroupAtRelease\?\.pinned\) \{[\s\S]*?group-drag:release:commit-unpin-group[\s\S]*?\} else if \(targetIndex !== null\) \{[\s\S]*?group-drag:release:commit-reorder/,
    'normal placement preview should commit an unpin only for pinned source groups and a reorder for normal source groups',
  )
})

test('bulk tab reorder does not move every native tab on each drag tick', async () => {
  const [
    contentviewRuntime,
    tabManager,
  ] = await Promise.all([
    readFile(contentviewRuntimePath, 'utf8'),
    readFile(tabManagerPath, 'utf8'),
  ])

  assert.doesNotMatch(
    contentviewRuntime,
    /nextOrder\.forEach\([\s\S]*?manager\.move/,
    'block reorder should not call manager.move for every tab in the window',
  )
  assert.doesNotMatch(
    contentviewRuntime,
    /const reorderManagerToTabIds = React\.useCallback\(/,
    'tab-id reorder paths should not retain a renderer-owned order helper',
  )
  assert.match(
    contentviewRuntime,
    /manager\.foldNativeSnapshotOrder\(result\.snapshot\.ids, movingHandles\)/,
    'block reorder should fold the accepted native snapshot into TabManager',
  )

  const reorderMethod = tabManager.match(
    /reorder\(orderedHandles: readonly WebContentsHandle\[\]\): void \{[\s\S]*?\n {2}\}\n\n {2}private applyContiguousBlockReorder/,
  )?.[0]
  assert.ok(reorderMethod, 'expected TabManager.reorder to exist')
  assert.match(
    reorderMethod,
    /current\.indexOf\(targetHandle, targetIndex \+ 1\)/,
    'TabManager.reorder should move only out-of-place handles instead of replaying the full list',
  )
  assert.match(
    reorderMethod,
    /operations\.push\(\{ type: 'moveTabs', tabs: \[targetHandle\], placement: targetIndex \}\)/,
    'TabManager.reorder should still keep native tab order in sync',
  )
  assert.match(
    reorderMethod,
    /this\.applyNativeTabTransaction\(\{\s*label: 'tab-manager\.reorder',\s*operations,\s*\}\)/,
    'TabManager.reorder should batch native moves into a single transaction per drag tick',
  )
})
