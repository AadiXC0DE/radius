import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import {
  prepareSidebarDragTransaction,
  resolvePreparedSidebarDragTargetCommand,
  resolveSidebarDragTransactionProjection,
  sidebarDragTransactionTargetSignature,
} from '../../src/renderer/features/tabs/lib/sidebar-drag-transaction.ts'
import {
  buildSidebarLayoutSnapshot,
  buildSidebarSlotsWithPlaceholder,
} from '../../src/renderer/features/tabs/lib/sidebar-layout-model.ts'
import type { TabGroup } from '../../src/renderer/features/tabs/groups/tab-groups.ts'

const repoRoot = resolve(import.meta.dirname, '../..')

function readSource(relativePath: string): string {
  return readFileSync(resolve(repoRoot, relativePath), 'utf8')
}

type Entry = {
  slotId: string
  tabId: number
  leaves: { tabId: number }[]
}

function entry(tabId: number): Entry {
  return { slotId: `e${tabId}`, tabId, leaves: [{ tabId }] }
}

function group(id: string, tabIds: number[]): TabGroup {
  return {
    collapsed: false,
    color: 'blue',
    id,
    name: id,
    tabIds,
  } as unknown as TabGroup
}

function layout(entries: Entry[], groups: TabGroup[]) {
  const slots = buildSidebarSlotsWithPlaceholder(
    entries,
    groups,
    (candidate) => candidate.tabId,
    (candidate) => candidate.leaves.map((leaf) => leaf.tabId),
    null,
    'before-dragged-tab',
  )
  return buildSidebarLayoutSnapshot({
    hoverInsertionState: null,
    pendingGroupDrop: null,
    sectionByGroupId: new Map(),
    slots,
  })
}

function makeTransaction() {
  const entries = [entry(1), entry(2), entry(3), entry(4)]
  const groups = [group('g', [2, 3])]
  return prepareSidebarDragTransaction({
    activeDrag: {
      draggedTabIds: [1],
      sourceGroupId: null,
    },
    baseLayout: layout(entries, groups),
    dragSourceGroupPlaceholder: null,
    entries,
    getEntryTabIds: (candidate: Entry) => candidate.leaves.map((leaf) => leaf.tabId),
    getTabId: (candidate: Entry) => candidate.tabId,
    hoverInsertionState: null,
    normalGroups: groups,
    pinningPreviewTabId: null,
    pinningPreviewTabIsGrouped: false,
    shouldUsePinnedPreviewPlaceholder: false,
    sourceGroupBelongsToNormalLayout: false,
    tabGroups: groups,
  })
}

const outsideTarget = {
  kind: 'pending-drop' as const,
  pendingGroupDrop: {
    previewState: {
      direction: 'down' as const,
      kind: 'outside' as const,
      sourceGroupId: null,
      targetGroupId: null,
      targetGroupTabIndex: null,
      targetOrderIndex: 4,
    },
    sourceGroupId: null,
    tabId: 1,
    tabIds: [1],
    targetGroupId: null,
    targetGroupTabIndex: null,
    targetOrderIndex: 4,
  },
}

test('pointer-down bakes no target commands; first resolve memoizes per signature', () => {
  const transaction = makeTransaction()

  // Nothing computed at prepare time: the eager O(tabs × groups × group-len)
  // projection bake is gone from the pointer-down path.
  assert.equal(transaction.targetTable.commands.size, 0)

  const first = resolvePreparedSidebarDragTargetCommand(transaction, outsideTarget)
  assert.ok(first)
  // Exactly the resolved signature is memoized — hovering one target pays for
  // one projection, not the whole table.
  assert.equal(transaction.targetTable.commands.size, 1)
  assert.equal(
    transaction.targetTable.commands.get(sidebarDragTransactionTargetSignature(outsideTarget)),
    first,
  )
  const second = resolvePreparedSidebarDragTargetCommand(transaction, outsideTarget)
  assert.equal(first, second)
})

test('lazy resolve produces the same transforms as the direct projection path', () => {
  const transaction = makeTransaction()
  const command = resolvePreparedSidebarDragTargetCommand(transaction, outsideTarget)
  const projection = resolveSidebarDragTransactionProjection(transaction, outsideTarget)

  assert.ok(command)
  assert.ok(projection)
  const projectedKeys = [...projection.transforms.keys()]
  const commandKeys = [...command.runtimeCommand.transforms.keys()]
    // The runtime command may add the footer key on top of row transforms.
    .filter((key) => key !== 'sidebar-footer:new-tab')
  assert.deepEqual(commandKeys, projectedKeys)
  for (const [rowKey, transform] of projection.transforms) {
    assert.equal(
      command.runtimeCommand.transforms.get(rowKey),
      `translate3d(0, ${Math.round(transform.y * 100) / 100}px, 0)`,
    )
  }
})

test('unenumerated targets still miss without leaking commands into the table', () => {
  const transaction = makeTransaction()
  const pinnedTarget = {
    kind: 'pending-drop' as const,
    pendingGroupDrop: {
      previewState: {
        direction: 'down' as const,
        kind: 'insideGroup' as const,
        sourceGroupId: null,
        targetGroupId: 'not-a-group',
        targetGroupTabIndex: 0,
        targetOrderIndex: 0,
      },
      sourceGroupId: null,
      tabId: 1,
      tabIds: [1],
      targetGroupId: 'not-a-group',
      targetGroupTabIndex: 0,
      targetOrderIndex: 0,
    },
  }
  assert.equal(resolvePreparedSidebarDragTargetCommand(transaction, pinnedTarget), null)
  assert.equal(resolvePreparedSidebarDragTargetCommand(transaction, pinnedTarget), null)
  assert.equal(transaction.targetTable.commands.size, 0)
})

test('group-drag visual frames reuse a cached row order instead of re-sorting with rects', () => {
  const tabsSidebar = readSource('src/renderer/features/tabs/components/tabs-sidebar.tsx')

  assert.match(
    tabsSidebar,
    /const sortedRows = rowElements \? cachedSortedDraggingGroupRows\(visual\.groupId, rowElements\) : \[\]/,
    'per-frame group drag row order should come from the gesture-scoped cache',
  )
  assert.match(
    tabsSidebar,
    /cache\.rows\.every\(\(row\) => rowElements\.has\(row\)\)/,
    'the row-order cache should invalidate on structural membership changes (preview remounts)',
  )
  assert.match(
    tabsSidebar,
    /invalidateDraggingGroupRowOrderCache\(\)\s*\n\s*clearDraggingGroupOverlay\(\)/,
    'clearing the group drag visual should drop the cached row order',
  )
})

test('sidebar drag debug payloads are gated so disabled builds pay nothing', () => {
  const tabsSidebar = readSource('src/renderer/features/tabs/components/tabs-sidebar.tsx')
  const tabPointerFlow = readSource('src/renderer/features/tabs/hooks/sidebar-tab-pointer-flow.ts')
  const groupPointerFlow = readSource('src/renderer/features/tabs/hooks/sidebar-group-pointer-flow.ts')
  const debugLog = readSource('src/renderer/features/tabs/lib/sidebar-drag-debug-log.ts')

  assert.match(
    debugLog,
    /export function isSidebarDragDebugAlwaysEnabled/,
    'the always-log channel should expose its enabled check for payload gating',
  )
  assert.match(
    debugLog,
    /enqueueRendererDebugLog\(\(\) => \{/,
    'enabled drag diagnostics should serialize and send after the interaction frame',
  )
  assert.match(
    debugLog,
    /catch \{\s*\/\/ IPC structured-clone failures must not escape into the drag commit\./,
    'synchronous debug IPC failures must not escape into native tab commits',
  )
  assert.match(
    tabsSidebar,
    /if \(dragDebugEnabled && runtimeCommand\.transforms\.has\(SIDEBAR_FOOTER_RUNTIME_ROW_KEY\)\)/,
    'the footer rect debug rAF (4× getBoundingClientRect per slot change) should be debug-gated',
  )
  assert.match(
    tabsSidebar,
    /useLayoutEffect\(\(\) => \{\s*\n\s*if \(!isSidebarDragDebugAlwaysEnabled\(\)\) return\s*\n\s*const dragRelatedStateActive =/,
    'the layout-debug-snapshot JSON.stringify effect should early-return when debug is off',
  )
  assert.match(
    groupPointerFlow,
    /const pinnedGroupPinZoneEdgeMetrics = dragDebugAlwaysEnabled\s*\n\s*\? summarizePinnedGroupSectionBoundaryEdges/,
    'per-pointermove boundary-edge summaries should only be built when debug logging is on',
  )
  assert.match(
    groupPointerFlow,
    /if \(dragDebugAlwaysEnabled\) \{\s*\n\s*const pinnedGroupCrossingDecision =/,
    'the per-pointermove crossing/threshold log block should be gated as a whole',
  )
  assert.match(
    tabPointerFlow,
    /if \(dragDebugEnabled\) \{\s*\n\s*logSidebarDragDebug\('release:start'/,
    'release summaries should not build summarize* payloads when debug is off',
  )
})

test('in-strip drag commits do not republish the tear-out target layout until release', () => {
  const geometrySource = readSource('src/renderer/features/tabs/hooks/use-sidebar-drag-geometry.ts')
  const tabsSidebar = readSource('src/renderer/features/tabs/components/tabs-sidebar.tsx')

  assert.match(
    geometrySource,
    /const inStripDragActive =\s*\n\s*sidebarDragSceneRef\.current !== null &&\s*\n\s*tornOutTabId === null &&\s*\n\s*tornOutGroupId === null/,
    'the slot-change publish should detect an active in-window strip drag',
  )
  assert.match(
    geometrySource,
    /if \(inStripDragActive\) \{\s*\n\s*suppressedDragCommitLayoutPublishRef\.current = true\s*\n\s*\} else \{\s*\n\s*suppressedDragCommitLayoutPublishRef\.current = false\s*\n\s*publishLayoutNow\(\)/,
    'in-strip drag commits should skip the N×getBoundingClientRect + IPC publish; lift/regular commits still publish',
  )
  // The cross-window hover-enter republish added in Phase 2 must stay
  // unconditional — it is the freshness path for cross-window consumers.
  assert.match(
    geometrySource,
    /onTearOutTargetHoverEnter\(\(event\) => \{[\s\S]{0,200}?publishLayoutNow\(\)/,
    'hover-enter republish must not be gated by the in-strip drag suppression',
  )
  assert.match(
    geometrySource,
    /const flushSuppressedTearOutLayoutPublish = useCallback/,
    'a suppressed publish must be flushable when the drag ends',
  )
  assert.match(
    tabsSidebar,
    /sidebarDragSceneRef\.current = null\s*\n\s*clearSidebarBlockTargetGeometry\(\)[\s\S]{0,200}?flushSuppressedTearOutLayoutPublish\(\)/,
    'clearing the drag scene on release should replay the skipped layout publish',
  )
})
