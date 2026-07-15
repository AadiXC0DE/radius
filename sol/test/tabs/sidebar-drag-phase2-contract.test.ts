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
const browserShellStyles = readSource('src/renderer/shared/styles/browser-shell.css')
const dragGeometrySource = readSource('src/renderer/features/tabs/hooks/use-sidebar-drag-geometry.ts')

test('empty project rows extend the prepared pinned-group drop target', () => {
  assert.match(dragGeometrySource, /slot\.group\.tabIds\.length === 0/)
  assert.match(dragGeometrySource, /candidate\.dataset\.rowKind !== 'group-empty'/)
  assert.match(dragGeometrySource, /for \(const candidate of groupRows\)/)
  assert.doesNotMatch(dragGeometrySource, /sidebarGroupRowElementRefs\.current\.get\([^)]*\)\s*\?\.find/)
  assert.match(dragGeometrySource, /bottom = Math\.max\(rect\.bottom, emptyRect\.bottom\)/)
})

test('existing-group sidebar inserts commit through a single JOIN moveTabs op', () => {
  const moveSource = sliceBetween(
    runtimeSource,
    'const moveTabToSidebarSlot = React.useCallback',
    'const captureActiveTab = React.useCallback',
  )
  assert.match(moveSource, /runtime\.sidebar-slot\.join-group/)
  assert.match(moveSource, /type: 'moveTabs'/)
  assert.match(moveSource, /placement: \{\s*group: \{\s*id: nativeGroupId,/)
  // The legacy two-op decomposition (renderer pre-reorder, then groupTabs)
  // must be gone: no groupTabs op and no reorder before the JOIN transaction.
  assert.doesNotMatch(moveSource, /type: 'groupTabs'/)
  assert.doesNotMatch(
    moveSource,
    /reorderManagerToTabIds\(nextOrder\)[\s\S]*?runtime\.sidebar-slot\.join-group/,
  )
  // Sol-authored commits fence their own echoes.
  assert.match(moveSource, /noteAcceptedNativeTabTransaction\(result\)/)
})

test('the first drop into an empty durable group commits its creation without a redundant JOIN', () => {
  const moveSource = sliceBetween(
    runtimeSource,
    'const moveTabToSidebarSlot = React.useCallback',
    'const captureActiveTab = React.useCallback',
  )
  assert.match(
    moveSource,
    /if \(targetGroupRecord\.tabIds\.length === 0\) \{\s*createdEmptyTargetGroupResult = createResult\.result\s*\}/,
  )
  assert.match(
    moveSource,
    /const result = createdEmptyTargetGroupResult \?\? applyNativeTabTransaction\(\{\s*label: 'runtime\.sidebar-slot\.join-group'/,
  )
  assert.match(moveSource, /runtime\.move-tab-to-sidebar-slot:empty-group-materialized/)
})

test('sidebar drops never apply local order after native transaction failure', () => {
  const moveSource = sliceBetween(
    runtimeSource,
    'const moveTabToSidebarSlot = React.useCallback',
    'const captureActiveTab = React.useCallback',
  )
  assert.match(
    moveSource,
    /catch \(error\) \{\s*console\.warn\('\[browser-shell\] failed to sync native sidebar tab grouping', error\)\s*return\s*\}/,
  )
})

test('group reorder derives committed order from native instead of a local prediction override', () => {
  const reorderSource = sliceBetween(
    runtimeSource,
    'const reorderTabGroup = React.useCallback',
    'const moveTabToSidebarSlot = React.useCallback',
  )
  assert.doesNotMatch(reorderSource, /manager\.reorderLocal\(/)
  assert.match(reorderSource, /manager\.syncLocalOrderFromSnapshotIds\(result\.snapshot\.ids\)/)
  assert.doesNotMatch(reorderSource, /manager\.syncLocalOrderFromNative\(\)/)
  assert.match(reorderSource, /committedOrder = manager\.list\(\)\.map\(\(handle\) => handle\.id\)/)
  assert.match(reorderSource, /orderTabSlotsByTabIds\(tabSlotsRef\.current, committedOrder\)/)
  assert.match(reorderSource, /noteAcceptedNativeTabTransaction\(result\)/)
})

test('drop commits bump the accepted revision fences like the AndSync variant', () => {
  assert.match(
    runtimeSource,
    /const noteAcceptedNativeTabTransaction = React\.useCallback/,
  )
  assert.match(
    runtimeSource,
    /noteAcceptedNativeTabTransaction[\s\S]*?acceptedNativeTabRevisionRef\.current = Math\.max\(\s*acceptedNativeTabRevisionRef\.current,\s*result\.acceptedRevision,\s*result\.snapshot\.revision,/,
  )
})

test('anchor-tab commits re-resolve the drop index against the live order', () => {
  const moveSource = sliceBetween(
    runtimeSource,
    'const moveTabToSidebarSlot = React.useCallback',
    'const captureActiveTab = React.useCallback',
  )
  assert.match(moveSource, /options: MoveTabToSidebarSlotOptions = \{\}/)
  assert.match(moveSource, /liveTabIdsWithoutBlock\.indexOf\(anchorTabId\)/)
  assert.match(moveSource, /anchorPosition === 'after' \? anchorIndex \+ 1 : anchorIndex/)
  const shimsSource = readSource('src/renderer/features/tabs/hooks/use-sidebar-tab-reorder-shims.ts')
  assert.match(shimsSource, /anchorTabId: beforeAnchorTabId, anchorPosition: 'before'/)
  assert.match(shimsSource, /anchorTabId: afterAnchorTabId, anchorPosition: 'after'/)
  assert.match(shimsSource, /moveTabToSidebarSlot\(tabIds, absoluteIndex, targetGroup, anchorOptions\)/)
})

test('split-row tear-out carries the whole block and re-splits on the target', () => {
  const commitSource = sliceBetween(
    runtimeSource,
    'const commitTabTearOut = React.useCallback',
    'const beginTabGroupTearOutPreview',
  )
  assert.match(commitSource, /findSlotContainingTab\(tabSlots, tabId\)/)
  assert.match(commitSource, /visibleTabIds\(sourceSlot\.root\)/)
  assert.match(commitSource, /tabs: tabSnapshots/)
  const adoptionSource = sliceBetween(
    runtimeSource,
    'if (!pending.tab) {',
    'await window.browserShell.markTabTearOutTargetAdopted',
  )
  assert.match(adoptionSource, /pending\.tabs && pending\.tabs\.length > 1/)
  assert.match(adoptionSource, /runtime\.adopt-pending-tearout-resplit/)
  assert.match(adoptionSource, /type: 'splitTabs' as const/)
  // Single-tab adopt clamps the source-published index like the group path.
  assert.match(
    adoptionSource,
    /pending\.insertionIndex = Math\.max\(0, Math\.min\(manager\.list\(\)\.length, pending\.insertionIndex\)\)/,
  )
})

test('reconciles cannot resurrect tabs with an in-flight tear-out commit', () => {
  assert.match(runtimeSource, /const tearOutInFlightTabIdsRef = React\.useRef<Set<number>>\(new Set\(\)\)/)
  const reconcileSource = sliceBetween(
    runtimeSource,
    'const reconcileNativeWindowHandles = React.useCallback',
    'React.useEffect(() => {',
  )
  assert.match(reconcileSource, /tearOutInFlightTabIds = tearOutInFlightTabIdsRef\.current/)
  assert.match(reconcileSource, /!tearOutInFlightTabIds\.has\(handle\.id\)/)
  assert.match(reconcileSource, /!tearOutInFlightTabIds\.has\(id\)/)
  // Guard entries clear when the tabs land somewhere adoptable again.
  assert.match(
    runtimeSource,
    /manager\.adopt\(handle\)[\s\S]{0,400}?tearOutInFlightTabIdsRef\.current\.delete\(handle\.id\)/,
  )
})

test('current-window changed events are fenced and advance the tab-revision high-water', () => {
  assert.match(runtimeSource, /nativeWindowChanged\.staleAcceptedSkipped/)
  assert.match(
    runtimeSource,
    /eventRevision <= acceptedNativeTabRevisionRef\.current &&\s*eventLayoutRevision <= acceptedNativeLayoutRevisionRef\.current/,
  )
  assert.match(
    runtimeSource,
    /const advanceHighWater = \(\) => \{\s*acceptedNativeTabRevisionRef\.current = Math\.max\(/,
  )
})

test('multi-leaf split-row drags never commit onto the pinned drop surface', () => {
  const flowSource = readSource('src/renderer/features/tabs/hooks/sidebar-tab-pointer-flow.ts')
  assert.match(flowSource, /const multiLeafDrag = current\.draggedTabIds\.length > 1/)
  assert.match(flowSource, /const pinnedDropSurfaceEntered =\s*!multiLeafDrag &&/)
  assert.match(flowSource, /const pinnedDropSurfaceRetained =\s*!multiLeafDrag &&/)
  assert.match(flowSource, /const multiLeafReleaseDrag = current\.draggedTabIds\.length > 1/)
  assert.match(
    flowSource,
    /const effectiveReleasedInPinnedDropZone =\s*!multiLeafReleaseDrag &&/,
  )
})

test('normal sidebar release batches commit and drag visual restoration', () => {
  const flowSource = readSource('src/renderer/features/tabs/hooks/sidebar-tab-pointer-flow.ts')
  const normalReleaseSource = sliceBetween(
    flowSource,
    'if (releasePlan.holdNormalRowsForPinnedHandoff) {',
    'const stripRect = readSidebarListClientRect()',
  )
  assert.match(normalReleaseSource, /flushSync\(\(\) => \{[\s\S]*?commitPendingGroupDrop\(current\.tabId\)/)
  assert.match(normalReleaseSource, /flushSync\(\(\) => \{[\s\S]*?setDraggingTabId\(null\)/)
  assert.match(normalReleaseSource, /flushSync\(\(\) => \{[\s\S]*?setReorderingTabId\(null\)/)
  assert.match(normalReleaseSource, /flushSync\(\(\) => \{[\s\S]*?setRendererDragGhost\(null\)/)
  assert.match(
    normalReleaseSource,
    /flushSync\(\(\) => \{[\s\S]*?\}\)\s*settleSidebarRuntimeReorderPreviewAfterCommit\(\)/,
  )
  assert.match(
    normalReleaseSource,
    /if \(releasePlan\.shouldUnpinSourcePinnedTab\) \{[\s\S]*?clearPendingGroupDrop\(\)[\s\S]*?setTabPinned\(current\.tabId, false, \{[\s\S]*?anchorPosition:[\s\S]*?index: targetOrderIndex,[\s\S]*?\}\)[\s\S]*?\} else \{\s*commitPendingGroupDrop\(current\.tabId\)/,
  )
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
    /flushSync\(\(\) => \{[\s\S]*?\}\)\s*settleSidebarRuntimeReorderPreviewAfterCommit\(\)/,
  )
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
    runtimeSource,
    'const setTabPinned = React.useCallback',
    'const setTabMuted = React.useCallback',
  )
  assert.match(setPinnedSource, /const targetNormalPlacement = !pinned && anchorHandle && options\.anchorPosition/)
  assert.match(
    setPinnedSource,
    /type: 'setPinned',[\s\S]*?pinned,[\s\S]*?placement: !options\.preserveOrder && !nativePinnedOrder[\s\S]*?: targetNormalPlacement/,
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
    /try \{[\s\S]*?commitSidebarPendingGroupDrop\([\s\S]*?\)[\s\S]*?\} finally \{\s*clearPendingGroupDrop\(\)/,
  )

  const sidebarSource = readSource('src/renderer/features/tabs/components/tabs-sidebar.tsx')
  const settleSource = sliceBetween(
    sidebarSource,
    'const settleSidebarRuntimeReorderPreviewAfterCommit = useCallback',
    'const updateSidebarRuntimeDragProjectionPreview = useCallback',
  )
  assert.match(settleSource, /first = window\.requestAnimationFrame\(\(\) => \{/)
  assert.match(settleSource, /clearSidebarRuntimeTransformCommandFrame\(/)
  assert.doesNotMatch(settleSource, /second = window\.requestAnimationFrame/)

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
  const appSource = readSource('src/renderer/app/App.tsx')
  assert.match(appSource, /reorderTabEntryBlock\(event\.tabId, event\.targetIndex\)/)
  const bridgeSource = readSource('src/renderer/features/sidebar-overlay/hooks/use-sidebar-overlay-drag-bridge.ts')
  assert.match(bridgeSource, /opts\.reorderTabEntryBlock\(event\.tabId, event\.targetIndex\)/)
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

test('main converts entry insertion indexes to tab indexes and arms an adopt-ack fallback', () => {
  const mainSource = readSource('src/main/features/tabs/tab-tearout.ts')
  assert.match(mainSource, /function tabAlignedInsertionIndex\(/)
  assert.match(
    mainSource,
    /insertionIndex: tabAlignedInsertionIndex\(\s*adoptingWindow\.id,\s*crossWindowHover\.insertionIndex,\s*\)/,
  )
  assert.match(mainSource, /function armAdoptAckFallback\(/)
  assert.match(mainSource, /armAdoptAckFallback\(request\.previewSessionId, session, adoptingWindow\.id\)/)
  assert.match(mainSource, /armAdoptAckFallback\(request\.previewSessionId, session, targetWindow\.id\)/)
  assert.match(mainSource, /queuePendingTabAdoption\(sourceWindow, \{/)
  assert.match(mainSource, /TEAROUT_ADOPT_ACK_TIMEOUT_MS/)
  // Ack clears the timeout; cleanup clears it too.
  assert.match(
    mainSource,
    /TEAROUT_TARGET_ADOPTED_CHANNEL[\s\S]{0,400}?clearTimeout\(session\.adoptAckTimeoutId\)/,
  )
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

test('sol mirrors the fork JOIN placement declarations', () => {
  const globalsSource = readSource('src/renderer/global.d.ts')
  assert.match(globalsSource, /interface BrowserShellElectronWebContentsPlacementGroupTarget \{\s*id: number\s*index\?: number\s*\}/)
  assert.match(globalsSource, /\| \{ group: BrowserShellElectronWebContentsPlacementGroupTarget \}/)
  assert.match(globalsSource, /type BrowserShellElectronWebContentsPlacementGroupIntent = 'outside' \| 'inside'/)
  assert.match(globalsSource, /groupIntent\?: BrowserShellElectronWebContentsPlacementGroupIntent/)
})
