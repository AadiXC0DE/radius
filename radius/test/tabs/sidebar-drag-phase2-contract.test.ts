import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const repoRoot = resolve(import.meta.dirname, '../..')

function readSource(relativePath: string): string {
  return readFileSync(resolve(repoRoot, relativePath), 'utf8')
}

function sliceBetween(source: string, startMarker: string, endMarker: string): string {
  const start = source.indexOf(startMarker)
  assert.notEqual(start, -1, `missing start marker: ${startMarker}`)
  const end = source.indexOf(endMarker, start)
  assert.notEqual(end, -1, `missing end marker: ${endMarker}`)
  return source.slice(start, end)
}

const runtimeSource = readSource('src/renderer/features/tabs/hooks/use-contentview-runtime.ts')
const runtimeServiceSource = readSource(
  'src/renderer/features/tabs/runtime/renderer-tab-content-runtime-service.ts',
)
const dragServiceSource = readSource(
  'src/renderer/features/tabs/runtime/renderer-sidebar-tab-drag-service.ts',
)
const tearOutServiceSource = readSource(
  'src/renderer/features/tabs/runtime/renderer-tab-tear-out-service.ts',
)
const tearOutAdoptionServiceSource = readSource(
  'src/renderer/features/tabs/runtime/renderer-tab-tear-out-adoption-service.ts',
)
// Stage-B write-through: the drag commit's native phase lives in the model.
const workspaceMoveSource = readSource('src/renderer/features/tabs/workspace/tab-workspace-model.ts')
const modelMoveSource = sliceBetween(
  workspaceMoveSource,
  'async moveTabsToSlot(',
  'private async createNativeGroupForRecordAsync(',
)
const runtimeMoveSource = sliceBetween(
  dragServiceSource,
  '  readonly moveTabToSidebarSlot = async (',
  '  private nextOperationId(',
)
const runtimeDragPresentationSource = sliceBetween(
  runtimeSource,
  '      sidebarDragLifecycle: {',
  '      source: nativeBrowserShellTabsSource,',
)
const browserShellStyles = readSource('src/renderer/shared/styles/browser-shell.css')
const dragGeometrySource = readSource('src/renderer/features/tabs/hooks/use-sidebar-drag-geometry.ts')
const tabsContextSource = readSource('src/renderer/features/tabs/context/tabs-context.tsx')
const pendingGroupDropHookSource = readSource('src/renderer/features/tabs/hooks/use-sidebar-pending-group-drop.ts')
const sidebarComponentSource = readSource('src/renderer/features/tabs/components/tabs-sidebar.tsx')
const sidebarDebugLogSource = readSource('src/renderer/features/tabs/lib/sidebar-drag-debug-log.ts')
const browserShortcutsSource = readSource('src/main/lib/browser-shortcuts.ts')
const preloadSource = readSource('src/preload/lib/browser-shell.ts')
const correlatedReproSource = readSource(
  '../.agents/skills/macos-tab-sidebar-correlated-capture/scripts/run-radius-transaction-repro.mjs',
)

test('the narrowed tabs-bar context exposes the native sidebar slot command', () => {
  const contextTypeSource = sliceBetween(
    tabsContextSource,
    'type TabsBarContextProps = Pick<',
    'const TabsBarContext = createContext',
  )
  assert.match(contextTypeSource, /\| 'moveTabToSidebarSlot'/)

  const actionRefSource = sliceBetween(
    tabsContextSource,
    'tabsBarActionRef.current = {',
    'const tabsBarActions = useMemo',
  )
  assert.match(actionRefSource, /moveTabToSidebarSlot: runtime\.moveTabToSidebarSlot/)

  const stableActionsSource = sliceBetween(
    tabsContextSource,
    'const tabsBarActions = useMemo',
    'const tabsBarContextValue = useMemo',
  )
  assert.match(
    stableActionsSource,
    /moveTabToSidebarSlot: \(\.\.\.args\) => currentActions\(\)\.moveTabToSidebarSlot\(\.\.\.args\)/,
  )
})

test('a synchronous sidebar drop failure clears only its own pending visual projection', () => {
  const commitSource = sliceBetween(
    pendingGroupDropHookSource,
    'const commitPendingGroupDrop = useCallback',
    'return {',
  )
  assert.match(commitSource, /catch \(error\) \{[\s\S]*?failed to commit sidebar pending group drop/)
  assert.match(
    commitSource,
    /finally \{[\s\S]*?if \(pendingGroupDropRef\.current === pending\) \{\s*clearPendingGroupDrop\(\)/,
  )
})

test('empty project rows extend the prepared pinned-group drop target', () => {
  assert.match(dragGeometrySource, /slot\.group\.tabIds\.length === 0/)
  assert.match(dragGeometrySource, /candidate\.dataset\.rowKind !== 'group-empty'/)
  assert.match(dragGeometrySource, /for \(const candidate of groupRows\)/)
  assert.doesNotMatch(dragGeometrySource, /sidebarGroupRowElementRefs\.current\.get\([^)]*\)\s*\?\.find/)
  assert.match(dragGeometrySource, /bottom = Math\.max\(rect\.bottom, emptyRect\.bottom\)/)
})

test('existing-group sidebar inserts commit through a single JOIN moveTabs op', () => {
  assert.match(modelMoveSource, /workspace\.sidebar-slot\.join-group/)
  assert.match(modelMoveSource, /type: 'moveTabs'/)
  assert.match(modelMoveSource, /placement: \{\s*group: \{\s*id: nativeGroupId,/)
  // The legacy two-op decomposition (renderer pre-reorder, then groupTabs)
  // must be gone: no groupTabs op and no reorder before the JOIN transaction.
  assert.doesNotMatch(modelMoveSource, /type: 'groupTabs'/)
  assert.doesNotMatch(
    modelMoveSource,
    /reorderManagerToTabIds\(nextOrder\)[\s\S]*?sidebar-slot\.join-group/,
  )
  // Radius-authored commits fence their own echoes.
  assert.match(
    runtimeDragPresentationSource,
    /flushSync\(\(\) => \{\s*onBeforeAuthoritativeSnapshotFold\?\.\(\)\s*noteAcceptedNativeTabTransaction\(outcome\.committedResult\)/,
  )
  assert.match(runtimeMoveSource, /currentBinding\.presentCommitted\(/)
  assert.match(runtimeMoveSource, /transactionSnapshotGate\.complete\(/)
})

test('the first drop into an empty durable group commits its creation without a redundant JOIN', () => {
  assert.match(
    modelMoveSource,
    /if \(targetGroupRecord\.tabIds\.length === 0\) \{\s*createdEmptyTargetGroupResult = created\.result\s*\}/,
  )
  assert.match(
    modelMoveSource,
    /const result = createdEmptyTargetGroupResult \?\? await this\.native\.applyTransactionAsync\(\{[\s\S]*?label: 'workspace\.sidebar-slot\.join-group'/,
  )
  assert.match(modelMoveSource, /committedResult = result/)
  assert.doesNotMatch(modelMoveSource, /if \(!createdEmptyTargetGroupResult\)/)
})

test('sidebar drops never apply local order after native transaction failure', () => {
  assert.match(
    modelMoveSource,
    /catch \(error\) \{\s*console\.warn\('\[workspace-model\] failed to sync native sidebar tab grouping', error\)\s*return null\s*\}/,
  )
  assert.match(
    runtimeMoveSource,
    /if \(!outcome\) \{[\s\S]*?transactionSnapshotGate\.fail\(operationId\)[\s\S]*?return null\s*\}/,
  )
})

test('group reorder derives committed order from native instead of a local prediction override', () => {
  const reorderSource = sliceBetween(
    runtimeSource,
    'const reorderTabGroup = React.useCallback',
    'const moveTabToSidebarSlot = rendererTabContentRuntimeService.moveTabToSidebarSlot',
  )
  assert.doesNotMatch(reorderSource, /manager\.reorderLocal\(/)
  assert.doesNotMatch(reorderSource, /manager\.syncLocalOrderFromNative\(\)/)
  // Stage-B write-through: the model issues the native move (its capability
  // bumps the accepted fences) and the delegate renders slots only from the
  // committed order the model returns.
  assert.match(reorderSource, /const committed = model\.reorderGroup\(groupId, newIndex, options\)/)
  assert.match(
    reorderSource,
    /const latest = model\.getLatest\(\)[\s\S]*?tabSlotsRef\.current = latest\.splits[\s\S]*?committed\.committedSnapshot \? \{ nativeSnapshot: committed\.committedSnapshot \} : \{\}/,
  )
})

test('drop commits bump the accepted revision fences like the AndSync variant', () => {
  const asyncTransactionSource = sliceBetween(
    runtimeSource,
    'async function applyNativeTabTransactionAsync(',
    'function pinnedTabIdsFromNativeSnapshot(',
  )
  assert.match(
    runtimeSource,
    /const noteAcceptedNativeTabTransaction = React\.useCallback/,
  )
  assert.match(
    runtimeSource,
    /noteAcceptedNativeTabTransaction[\s\S]*?noteAcceptedNativeTabRevision\(\s*result\.acceptedRevision,\s*result\.snapshot\.revision,/,
  )
  assert.match(
    modelMoveSource,
    /commitBaseSnapshot = this\.native\.readNativeSnapshot\(\)/,
    'release must fence from one fresh Chromium snapshot rather than a lagging React revision ref',
  )
  assert.match(modelMoveSource, /expectedRevision = options\.expectedRevision \?\? commitBaseSnapshot\.revision/)
  assert.match(modelMoveSource, /liveTabIds = \[\.\.\.commitBaseSnapshot\.ids\]/)
  assert.match(modelMoveSource, /commitBaseSnapshot\.states\.map\(\(state\) => \[state\.id, state\.groupId \?\? -1\]\)/)
  assert.doesNotMatch(
    asyncTransactionSource,
    /nativeTransactionWorkspaceFold/,
    'async model-owned transactions must fold once with their derived containers',
  )
})

test('anchor-tab commits re-resolve the drop index against the live order', () => {
  assert.match(runtimeMoveSource, /options: MoveTabToSidebarSlotOptions = \{\}/)
  assert.match(modelMoveSource, /liveTabIdsWithoutBlock\.indexOf\(options\.anchorTabId\)/)
  assert.match(modelMoveSource, /anchorPosition === 'after' \? anchorIndex \+ 1 : anchorIndex/)
  const shimsSource = readSource('src/renderer/features/tabs/hooks/use-sidebar-tab-reorder-shims.ts')
  assert.match(shimsSource, /anchorTabId: beforeAnchorTabId, anchorPosition: 'before'/)
  assert.match(shimsSource, /anchorTabId: afterAnchorTabId, anchorPosition: 'after'/)
  assert.match(
    shimsSource,
    /return moveTabToSidebarSlot\(tabIds, absoluteIndex, targetGroup, \{\s*\.\.\.anchorOptions,\s*\.\.\.options,\s*\}\)/,
    'the sidebar shim must preserve the native commit Promise so release cleanup waits for Chromium',
  )
})

test('split-row tear-out carries the whole block and transfers its layout atomically', () => {
  const commitSource = sliceBetween(
    tearOutServiceSource,
    '  readonly commitTabTearOut = async (',
    '  readonly commitTabGroupTearOut = async (',
  )
  assert.match(commitSource, /findSlotContainingTab\(workspace\.splits, tabId\)/)
  assert.match(commitSource, /visibleTabIds\(sourceSlot\.root\)/)
  assert.match(commitSource, /tabs: tabSnapshots/)
  const adoptionSource = sliceBetween(
    tearOutAdoptionServiceSource,
    '  private adoptTabBlock(',
    '  private foldTargetCommit(',
  )
  assert.match(adoptionSource, /pending\.tabs && pending\.tabs\.length > 1/)
  assert.match(adoptionSource, /const targetLayout = mergedTransferLayout\(/)
  assert.match(adoptionSource, /expectedRevision: targetSnapshot\.revision/)
  assert.match(adoptionSource, /activeTab: activeTransferredTabId\(pendingTabs, pending\.layout\)/)
  assert.match(adoptionSource, /\.\.\.\(targetLayout \? \{ layout: targetLayout \} : \{\}\)/)
  // Single-tab and block adoption clamp the source-published index against
  // the authoritative target snapshot before transferring.
  assert.match(
    adoptionSource,
    /clampInsertionIndex\(pending\.insertionIndex, targetSnapshot\.ids\.length\)/,
  )
})

test('reconciles cannot resurrect tabs with an in-flight tear-out commit', () => {
  assert.match(tearOutServiceSource, /private readonly inFlightTabIds = new Set<number>\(\)/)
  const reconcileSource = sliceBetween(
    runtimeSource,
    'const reconcileNativeWindowHandles = React.useCallback',
    'React.useEffect(() => {',
  )
  assert.match(reconcileSource, /rendererTabContentRuntimeService\.getTearOutInFlightTabIds\(\)/)
  assert.match(reconcileSource, /!tearOutInFlightTabIds\.has\(handle\.id\)/)
  assert.match(reconcileSource, /!tearOutInFlightTabIds\.has\(id\)/)
  // Guard entries clear when the tabs land somewhere adoptable again.
  assert.match(
    tearOutAdoptionServiceSource,
    /binding\.tabManager\.adopt\(handle\)[\s\S]{0,1800}?binding\.markSourceTabsAdopted\(/,
  )
})

test('current-window changed events fence stale echoes but leave acceptance to complete snapshots', () => {
  assert.match(runtimeSource, /nativeWindowChanged\.staleAcceptedSkipped/)
  assert.match(
    runtimeSource,
    /eventRevision <= acceptedTabRevision &&\s*eventLayoutRevision <= acceptedLayoutRevision/,
  )
  assert.match(runtimeSource, /nativeWindowChanged\.awaitingCompleteSnapshot/)
  assert.doesNotMatch(runtimeSource, /const advanceHighWater = \(\) =>/)
  assert.doesNotMatch(runtimeSource, /nativeWindowChanged\.sameModelSkipped/)
})

test('multi-leaf split-row drags can commit onto the pinned drop surface as one block', () => {
  const flowSource = readSource('src/renderer/features/tabs/hooks/sidebar-tab-pointer-flow.ts')
  assert.doesNotMatch(flowSource, /multiLeafDrag|multiLeafReleaseDrag/)
  assert.match(flowSource, /buildPinnedDropOrder\([\s\S]*?current\.draggedTabIds/)
  assert.match(flowSource, /\.\.\.draggedTabIds/)
})

test('normal sidebar release starts ghost landing before native commit and hands off atomically', () => {
  const flowSource = readSource('src/renderer/features/tabs/hooks/sidebar-tab-pointer-flow.ts')
  const normalReleaseSource = sliceBetween(
    flowSource,
    'if (releasePlan.holdNormalRowsForPinnedHandoff) {',
    'const stripRect = readSidebarListClientRect()',
  )
  assert.match(
    normalReleaseSource,
    /const ghostLanding = settleSidebarDragGhostToTarget\([\s\S]*?const committed = await commitPendingGroupDrop\(current\.tabId, \{[\s\S]*?onBeforeAuthoritativeSnapshotFold:[\s\S]*?handOffCommittedSidebarPresentation\(\{[\s\S]*?preserveDragGhost: true/,
  )
  assert.match(
    normalReleaseSource,
    /clearSidebarDragScene\(\)[\s\S]*?await finishCommittedSidebarGhostLanding\(ghostLanding\)/,
  )
  assert.match(flowSource, /const handOffCommittedSidebarPresentation[\s\S]*?setDraggingTabId\(null\)/)
  assert.match(flowSource, /const handOffCommittedSidebarPresentation[\s\S]*?setReorderingTabId\(null\)/)
  assert.match(flowSource, /const handOffCommittedSidebarPresentation[\s\S]*?setRendererDragGhost\(null\)/)
  assert.match(
    flowSource,
    /const finishCommittedSidebarGhostLanding[\s\S]*?await landing[\s\S]*?clearSidebarDragGhostLanding\(\)[\s\S]*?setReorderingTabId\(null\)[\s\S]*?setRendererDragGhost\(null\)/,
  )
  assert.match(
    flowSource,
    /handoff-opacity:before-reveal[\s\S]*?flushSync[\s\S]*?handoff-opacity:after-reveal[\s\S]*?requestAnimationFrame[\s\S]*?handoff-frame:first-frame-after-reveal/,
  )
  assert.match(
    flowSource,
    /handoff-opacity:before-reveal[\s\S]*?captureSidebarTabHandoffDebugState\(current\.tabId\)[\s\S]*?handoff-opacity:after-reveal[\s\S]*?captureSidebarTabHandoffDebugState\(current\.tabId\)/,
  )
  assert.match(
    normalReleaseSource,
    /if \(!authoritativePresentationHandoffApplied\) \{[\s\S]*?flushSync/,
  )
  const handoffSource = sliceBetween(
    flowSource,
    'const handOffCommittedSidebarPresentation =',
    'const finishCommittedSidebarGhostLanding =',
  )
  assert.doesNotMatch(
    handoffSource,
    /settleSidebarRuntimeReorderPreviewAfterCommit\(\)/,
    'the pre-fold presentation callback must not clear neighbor transforms before keyed rows reorder',
  )
  assert.match(
    normalReleaseSource,
    /const committed = await commitPendingGroupDrop[\s\S]*?if \(!authoritativePresentationHandoffApplied\)[\s\S]*?settleSidebarRuntimeReorderPreviewAfterCommit\(\)/,
    'normal release should clear runtime transforms only after the authoritative fold resolves',
  )
  assert.match(
    normalReleaseSource,
    /if \(releasePlan\.shouldUnpinSourcePinnedTab\) \{[\s\S]*?clearPendingGroupDrop\(\)[\s\S]*?setTabPinned\(current\.tabId, false, \{[\s\S]*?anchorPosition:[\s\S]*?index: targetOrderIndex,[\s\S]*?\}\)[\s\S]*?\} else \{\s*const ghostLanding = settleSidebarDragGhostToTarget/,
  )
})

test('same-membership reorders publish through the coherent tabs-bar snapshot without delay', () => {
  assert.doesNotMatch(tabsContextSource, /useCoalescedTabsBarState/)
  assert.doesNotMatch(tabsContextSource, /TABS_BAR_NATIVE_MUTATION_COALESCE_MS/)
  assert.match(
    tabsContextSource,
    /const tabsBarContextValue = useMemo<TabsBarContextProps>\(\(\) => \(\{[\s\S]*?\.\.\.tabsBarState/,
  )
})

test('sidebar ghost landing preserves motion suppression while preserving the hidden row', () => {
  const sidebarSource = readSource('src/renderer/features/tabs/components/tabs-sidebar.tsx')
  const sidebarTabStyle = sliceBetween(
    browserShellStyles,
    '.tabs-sidebar__tab {',
    '.tabs-sidebar__tab::after',
  )
  const activeSidebarTabStyle = sliceBetween(
    browserShellStyles,
    ".tabs-sidebar__tab[data-active='true'] {",
    ":root.dark .tabs-sidebar__tab[data-active='true']",
  )
  assert.match(
    sidebarSource,
    /const \[sidebarDragGhostLandingActive, setSidebarDragGhostLandingActive\] = useState\(false\)/,
  )
  assert.match(
    sidebarSource,
    /const sidebarTabDragVisualActive =[\s\S]*?\(reorderingTabId !== null && !sidebarDragGhostLandingActive\)/,
  )
  assert.match(
    sidebarSource,
    /const sidebarMotionHoldSourceActive =\s*sidebarDragVisualActive \|\|\s*sidebarDragGhostLandingActive/,
    'ghost landing must keep generic row FLIP disabled until the authoritative handoff',
  )
  assert.match(
    sidebarSource,
    /const sidebarMotionSuppressed =\s*sidebarMotionHoldSourceActive \|\|\s*sidebarMotionReleaseHold/,
  )
  assert.match(
    sidebarSource,
    /if \(sidebarMotionHoldSourceActive\) \{[\s\S]*?setSidebarMotionReleaseHold\(true\)[\s\S]*?\}, \[sidebarMotionHoldSourceActive\]\)/,
    'the post-release latch must not begin expiring until ghost landing ends',
  )
  assert.match(
    sidebarSource,
    /const settleSidebarDragGhostToTarget[\s\S]*?planSidebarGhostMotion\([\s\S]*?durationMs: 180[\s\S]*?ghost\.animate\(/,
  )
  assert.match(
    sidebarSource,
    /data-tab-ghost-landing=\{sidebarDragGhostLandingActive \? 'true' : 'false'\}/,
  )
  assert.doesNotMatch(
    sidebarTabStyle,
    /opacity\s+var\(--sidebar-motion-fast-duration\)/,
    'the authoritative row must reveal immediately when the landing ghost hands off',
  )
  assert.doesNotMatch(
    activeSidebarTabStyle,
    /opacity\s+var\(--sidebar-motion-fast-duration\)/,
    'the active authoritative row must also reveal immediately when the landing ghost hands off',
  )
})

test('pinned-group release uses the same immediate ghost landing handoff', () => {
  const flowSource = readSource('src/renderer/features/tabs/hooks/sidebar-tab-pointer-flow.ts')
  const pinnedGroupReleaseSource = sliceBetween(
    flowSource,
    "if (releasePlan.kind === 'pinned-group') {",
    "if (releasePlan.kind === 'pinned-tab') {",
  )
  assert.match(
    pinnedGroupReleaseSource,
    /const ghostLanding = settleSidebarDragGhostToTarget\([\s\S]*?const committed = await commitPendingGroupDrop/,
  )
  assert.match(
    pinnedGroupReleaseSource,
    /preserveDragGhost: true[\s\S]*?clearSidebarDragScene\(\)[\s\S]*?await finishCommittedSidebarGhostLanding\(ghostLanding\)/,
  )
})

test('event-before-reply snapshots are quarantined until atomic presentation handoff', () => {
  const runtimeSource = readSource('src/renderer/features/tabs/hooks/use-contentview-runtime.ts')
  const snapshotSource = sliceBetween(
    runtimeSource,
    'const prepareNativeWindowSnapshotReconcile = (',
    'const revalidateNativeWindowSnapshot = (',
  )

  assert.match(runtimeMoveSource, /transactionSnapshotGate\.begin\(operationId\)[\s\S]*?binding\.workspaceModel\.moveTabsToSlot\(/)
  assert.match(snapshotSource, /rendererTabContentRuntimeService\.quarantineSidebarDragSnapshot\(snapshot\)[\s\S]*?return false/)
  assert.match(
    runtimeDragPresentationSource,
    /flushSync\(\(\) => \{\s*onBeforeAuthoritativeSnapshotFold\?\.\(\)\s*noteAcceptedNativeTabTransaction/,
  )
  assert.match(
    runtimeMoveSource,
    /presentCommitted\([\s\S]*?transactionSnapshotGate\.complete/,
  )
  assert.match(
    runtimeServiceSource,
    /moveTabToSidebarSlot: \(\.\.\.args\) => this\.currentBinding\(owner\)[\s\S]*?this\.sidebarDrag\.moveTabToSidebarSlot\(\.\.\.args\)/,
  )
})

test('debug Cmd+A produces a durable sidebar observation marker from native and renderer input paths', () => {
  assert.match(browserShortcutsSource, /RADIUS_SIDEBAR_DRAG_DEBUG_MARKER/)
  assert.match(browserShortcutsSource, /SIDEBAR_DRAG_DEBUG_MARKER_ACCELERATOR = 'CommandOrControl\+A'/)
  assert.match(browserShortcutsSource, /webContents\.send\(SIDEBAR_DRAG_DEBUG_MARKER_CHANNEL, payload\)/)
  assert.match(preloadSource, /onSidebarDragDebugMarker:/)
  assert.match(sidebarComponentSource, /event\.metaKey[\s\S]*?event\.code === 'KeyA'/)
  assert.match(sidebarComponentSource, /logSidebarDragDebugAlways\('user-marker:command-a'/)
  assert.match(sidebarComponentSource, /pinnedLayout: captureSidebarPinnedLayoutDebugState\(\)/)
  assert.match(sidebarComponentSource, /captureSidebarVisualDebugSnapshot\(\)/)
  assert.match(sidebarComponentSource, /captureSidebarPointerHitDebugState/)
})

test('sidebar drag logs classify hypotheses and retain boundary and overlap evidence', () => {
  assert.match(sidebarDebugLogSource, /event\.startsWith\('user-marker:'\)\) return 'H0'/)
  assert.match(sidebarDebugLogSource, /event\.includes\('placeholder'\)\) return 'H1'/)
  assert.match(sidebarDebugLogSource, /event\.includes\('hysteresis'\)\) return 'H2'/)
  assert.match(sidebarDebugLogSource, /return 'H3'/)
  assert.match(sidebarDebugLogSource, /return 'H4'/)
  assert.match(sidebarDebugLogSource, /return 'H5'/)
  assert.match(sidebarDebugLogSource, /overlapPx/)
  assert.match(sidebarDebugLogSource, /runtimeProjectionTransform/)
  const pointerFlowSource = readSource('src/renderer/features/tabs/hooks/sidebar-tab-pointer-flow.ts')
  assert.match(pointerFlowSource, /move:boundary-transition/)
  assert.match(pointerFlowSource, /move:placement-candidate-coherence/)
  assert.match(pointerFlowSource, /resultingOrderIndexSource/)
  assert.match(pointerFlowSource, /move:placeholder-transition/)
  assert.match(pointerFlowSource, /move:visual-overlap-detected/)
})

test('starting a new gesture synchronously clears an interrupted settle frame', () => {
  const sidebarSource = readSource('src/renderer/features/tabs/components/tabs-sidebar.tsx')
  const prepareSource = sliceBetween(
    sidebarSource,
    'const prepareSidebarDragTransactionForGesture = useCallback',
    'const clearSidebarDragScene = useCallback',
  )
  assert.match(prepareSource, /cancelSidebarRuntimeReorderPreviewSettle\(\)/)
  assert.match(prepareSource, /clearSidebarRuntimeTransformCommandFrame\(/)
  assert.match(prepareSource, /clearSidebarPinnedRuntimeTransformCommandFrame\(/)
  assert.match(prepareSource, /prepareSidebarDragScene\(/)
})

test('sidebar drag hit testing stays on the gesture geometry while previews reflow', () => {
  const geometrySource = readSource('src/renderer/features/tabs/hooks/use-sidebar-drag-geometry.ts')
  const sceneSource = readSource('src/renderer/features/tabs/lib/sidebar-drag-scene.ts')
  const sidebarSource = readSource('src/renderer/features/tabs/components/tabs-sidebar.tsx')

  assert.match(sceneSource, /placementGeometry: PreparedSidebarDragGeometry/)
  assert.match(sceneSource, /return scene\?\.placementGeometry \?\? liveGeometry/)
  assert.match(sceneSource, /return clientY - readPreparedSidebarDragScenePlacementOffsetY/)
  assert.match(sceneSource, /return capturedClientY \+ readPreparedSidebarDragScenePlacementOffsetY/)
  assert.match(
    geometrySource,
    /const readSidebarDragHitTestGeometry = useCallback[\s\S]*?readPreparedSidebarDragScenePlacementGeometry/,
  )
  assert.match(
    geometrySource,
    /const readPreparedSidebarPlacementSlotTable = useCallback[\s\S]*?const preparedGeometry = readSidebarDragHitTestGeometry\(\)/,
  )
  assert.match(
    geometrySource,
    /const placementPointerClientY = readSidebarDragPlacementClientY\('normal', pointerClientY\)/,
  )
  assert.match(
    geometrySource,
    /const readSidebarListClientRect = useCallback[\s\S]*?preparedSidebarDragGeometryRef\.current\.listRect/,
  )
  assert.match(
    sidebarSource,
    /const placementGeometry = readPreparedSidebarDragGeometrySnapshot\(\)[\s\S]*?prepareSidebarDragScene\([\s\S]*?placementGeometry/,
  )
})

test('correlated sidebar repros cover normal, pinned-tab, and real-project boundaries', () => {
  assert.match(correlatedReproSource, /'adjacent-group-boundary'/)
  assert.match(correlatedReproSource, /move:placement-candidate-coherence/)
  assert.match(correlatedReproSource, /'group-exit-reentry'/)
  assert.match(correlatedReproSource, /'pinned-tab-boundary'/)
  assert.match(correlatedReproSource, /'pinned-project-boundary'/)
  assert.match(correlatedReproSource, /https:\/\/example\.com\//)
  assert.match(correlatedReproSource, /https:\/\/www\.wikipedia\.org\//)
  assert.match(correlatedReproSource, /attachProjectToNewtab/)
  assert.match(correlatedReproSource, /projectAttached: '1'/)
  assert.match(correlatedReproSource, /primaryProjectPath/)
  assert.match(correlatedReproSource, /secondaryProjectPath/)
})

test('an older async release cannot tear down a newer sidebar gesture', () => {
  const source = readFileSync(
    resolve(repoRoot, 'src/renderer/features/tabs/hooks/sidebar-tab-pointer-flow.ts'),
    'utf8',
  )

  assert.match(source, /const releaseGestureGeneration = dragGestureGenerationRef\.current/)
  assert.match(source, /if \(releaseStillOwnsGlobalCleanup\(\)\) \{[\s\S]*clearSidebarDragScene\(\)/)
})

test('pinned release uses the existing atomic handoff without a second landing phase', () => {
  const flowSource = readSource('src/renderer/features/tabs/hooks/sidebar-tab-pointer-flow.ts')
  const pinnedReleaseSource = sliceBetween(
    flowSource,
    "if (releasePlan.kind === 'pinned-tab') {",
    'if (releasePlan.holdNormalRowsForPinnedHandoff) {',
  )
  assert.match(pinnedReleaseSource, /flushSync\(\(\) => \{[\s\S]*?setReorderingTabId\(null\)/)
  assert.match(pinnedReleaseSource, /flushSync\(\(\) => \{[\s\S]*?setRendererDragGhost\(null\)/)
  assert.match(
    pinnedReleaseSource,
    /flushSync\(\(\) => \{[\s\S]*?settleSidebarRuntimeReorderPreviewAfterCommit\(\)/,
  )
  const afterFlushSync = pinnedReleaseSource.slice(
    pinnedReleaseSource.indexOf('    })', pinnedReleaseSource.indexOf('flushSync(() => {')) + 6,
    pinnedReleaseSource.indexOf('settleSidebarRuntimeReorderPreviewAfterCommit()'),
  )
  assert.doesNotMatch(afterFlushSync, /await |requestAnimationFrame|setTimeout|settleSidebarDragGhost/)
  assert.doesNotMatch(pinnedReleaseSource, /beginPinnedTabLanding|animation\.finished/)

  const pinnedBaseStyle = sliceBetween(
    browserShellStyles,
    '.tabs-sidebar__pinned-tab {',
    ':root.dark .tabs-sidebar__pinned-tab:not([data-active=',
  )
  const pinnedActiveStyle = sliceBetween(
    browserShellStyles,
    ".tabs-sidebar__pinned-tab[data-active='true'] {",
    ":root.dark .tabs-sidebar__pinned-tab[data-active='true'] {",
  )
  assert.doesNotMatch(pinnedBaseStyle, /opacity\s+var\(/)
  assert.doesNotMatch(pinnedActiveStyle, /opacity\s+var\(/)
  assert.match(
    browserShellStyles,
    /\.tabs-sidebar__pinned-tab\[data-reordering='true'\],[\s\S]*?opacity:\s*0;/,
  )
})

test('pinned-to-normal release delegates unpin and final placement to one native setPinned operation', () => {
  const setPinnedSource = sliceBetween(
    workspaceMoveSource,
    '  setTabPinned(',
    '  /**\n   * Stage-B write-through: pin or unpin a workspace group.',
  )
  assert.match(setPinnedSource, /const hasLiveAnchor = typeof options\.anchorTabId === 'number'/)
  assert.match(setPinnedSource, /const targetNormalPlacement: BrowserShellElectronWebContentsPlacement =/)
  assert.match(
    setPinnedSource,
    /type: 'setPinned',[\s\S]*?tabs: targetHandles,[\s\S]*?pinned,[\s\S]*?placement: !options\.preserveOrder && !nativePinnedOrder[\s\S]*?: targetNormalPlacement/,
  )
  assert.doesNotMatch(setPinnedSource, /moveTabs/)
})

test('grouped sidebar release commits before clearing runtime preview ownership', () => {
  const pendingDropSource = readSource('src/renderer/features/tabs/hooks/use-sidebar-pending-group-drop.ts')
  const commitSource = sliceBetween(
    pendingDropSource,
    'const commitPendingGroupDrop = useCallback',
    'return {',
  )
  assert.match(
    commitSource,
    /try \{[\s\S]*?commitSidebarPendingGroupDrop\([\s\S]*?\)[\s\S]*?\} finally \{[\s\S]*?pendingGroupDropRef\.current === pending[\s\S]*?clearPendingGroupDrop\(\)/,
  )

  const sidebarSource = readSource('src/renderer/features/tabs/components/tabs-sidebar.tsx')
  const settleSource = sliceBetween(
    sidebarSource,
    'const settleSidebarRuntimeReorderPreviewAfterCommit = useCallback',
    'const updateSidebarRuntimeDragProjectionPreview = useCallback',
  )
  assert.doesNotMatch(settleSource, /window\.requestAnimationFrame/)
  assert.match(settleSource, /clearSidebarRuntimeTransformCommandFrame\(/)
  assert.match(settleSource, /clearSidebarPinnedRuntimeTransformCommandFrame\(/)

  const groupFlowSource = readSource('src/renderer/features/tabs/hooks/sidebar-group-pointer-flow.ts')
  const groupReleaseSource = sliceBetween(
    groupFlowSource,
    'groupDragSessionRef.current = null',
    'if (groupDrag.previewSessionId) {',
  )
  assert.match(groupReleaseSource, /flushSync\(\(\) => \{[\s\S]*?setDraggingGroupVisual\(null\)/)
  assert.match(groupReleaseSource, /flushSync\(\(\) => \{[\s\S]*?reorderTabGroup\(groupDrag\.groupId, draggedTabIds, targetIndex\)/)
  assert.match(groupReleaseSource, /flushSync\(\(\) => \{[\s\S]*?clearSidebarDragScene\(\)[\s\S]*?\}\)/)
})

test('overlay drag-reorder consumes entry-aligned indexes through reorderTabEntryBlock', () => {
  assert.match(runtimeSource, /const reorderTabEntryBlock = React\.useCallback/)
  const entrySource = sliceBetween(
    runtimeSource,
    'const reorderTabEntryBlock = React.useCallback',
    'const reorderTabGroup = React.useCallback',
  )
  assert.match(entrySource, /visibleTabIds\(slot\.root\)/)
  assert.match(entrySource, /reorderTabBlock\(blockTabIds, newIndex\)/)
  const legacyEntryPointsSource = readSource('src/renderer/app/legacy-sidebar-entry-points.tsx')
  assert.match(legacyEntryPointsSource, /reorderTabEntryBlock\(event\.tabId, event\.targetIndex\)/)
})

test('sidebar publishes entry-aligned slots and republishes on cross-window hover-enter', () => {
  const geometrySource = readSource('src/renderer/features/tabs/hooks/use-sidebar-drag-geometry.ts')
  assert.match(geometrySource, /for \(const entry of tabSlotEntriesRef\.current\)/)
  assert.match(geometrySource, /tabIds: entryTabIds,/)
  assert.match(
    geometrySource,
    /onTearOutTargetHoverEnter\(\(event\) => \{[\s\S]{0,200}?publishLayoutNow\(\)/,
  )
  const sharedSource = readSource('src/shared/tabs/tab-tearout.ts')
  assert.match(sharedSource, /tabIds\?: number\[\]/)
})

test('main carries hit-tested tab insertion indexes into adoption and arms an adopt-ack fallback', () => {
  const mainSource = readSource('src/main/features/tabs/tab-tearout.ts')
  assert.match(
    mainSource,
    /tabInsertionIndex: hit\.tabInsertionIndex/,
  )
  assert.match(
    mainSource,
    /insertionIndex: crossWindowHover\.tabInsertionIndex/,
  )
  // Both commit paths (cross-window drop and lazily created new window) watch
  // the destination: the ack timer arms only once the destination shell
  // document is ready, and failure/close/timeout returns the tab to source.
  assert.match(mainSource, /function watchAdoptionTarget\(/)
  assert.match(mainSource, /watchAdoptionTarget\(request\.previewSessionId, session, adoptingWindow\)/)
  assert.match(mainSource, /watchAdoptionTarget\(request\.previewSessionId, session, targetWindow\)/)
  assert.match(mainSource, /function returnUnconsumedAdoptionToSource\(/)
  assert.match(mainSource, /queuePendingTabAdoption\(sourceWindow, \{/)
  assert.match(mainSource, /TEAROUT_ADOPT_ACK_TIMEOUT_MS/)
  // Ack clears the timeout; cleanup clears it too.
  const ackSource = sliceBetween(
    mainSource,
    'ipcMain.handle(TEAROUT_TARGET_ADOPTED_CHANNEL',
    'ipcMain.handle(TEAROUT_CONSUME_PENDING_CHANNEL',
  )
  assert.match(ackSource, /pending\.transferToken !== request\.transferToken/)
  assert.match(ackSource, /clearTimeout\(session\.adoptAckTimeoutId\)/)
})

test('pointercancel cancels an in-flight sidebar tab drag instead of committing, and Escape cancels', () => {
  const listenersSource = readSource('src/renderer/features/tabs/hooks/use-window-pointer-drag-listeners.ts')
  assert.match(listenersSource, /onPointerCancel\?: \(event: PointerEvent\) => void/)
  assert.match(listenersSource, /addEventListener\('pointercancel', handlePointerCancel\)/)
  const controllerSource = readSource('src/renderer/features/tabs/hooks/use-sidebar-pointer-gesture-controller.ts')
  assert.match(controllerSource, /const cancelActiveTabDragSession = useCallback/)
  assert.match(controllerSource, /onPointerCancel: handleTrackedPointerCancel/)
  assert.match(controllerSource, /event\.key !== 'Escape'/)
})

test('radius mirrors the fork JOIN placement declarations', () => {
  const globalsSource = readSource('src/renderer/global.d.ts')
  assert.match(globalsSource, /interface BrowserShellElectronWebContentsPlacementGroupTarget \{\s*id: number\s*index\?: number\s*\}/)
  assert.match(globalsSource, /\| \{ group: BrowserShellElectronWebContentsPlacementGroupTarget \}/)
  assert.match(globalsSource, /type BrowserShellElectronWebContentsPlacementGroupIntent = 'outside' \| 'inside'/)
  assert.match(globalsSource, /groupIntent\?: BrowserShellElectronWebContentsPlacementGroupIntent/)
})
