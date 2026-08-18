import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import {
  SIDEBAR_FOOTER_RUNTIME_ROW_KEY,
  mergeSidebarRuntimeTransformCommands,
  prepareSidebarDragTransaction,
  resolvePreparedSidebarDragTargetCommand,
  resolveSidebarDragTransactionProjection,
  sidebarDragTransactionTargetSignature,
} from '../../src/renderer/features/tabs/lib/sidebar-drag-transaction.ts'
import {
  buildSidebarLayoutSnapshot,
  buildSidebarSlotsWithPlaceholder,
} from '../../src/renderer/features/tabs/lib/sidebar-layout-model.ts'
import {
  buildSidebarGroupSectionMap,
  type SidebarGroupSectionModel,
} from '../../src/renderer/features/tabs/lib/sidebar-sections.ts'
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

function layout(
  entries: Entry[],
  groups: TabGroup[],
  sectionByGroupId: ReadonlyMap<string, SidebarGroupSectionModel> = new Map(),
) {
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
    sectionByGroupId,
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

test('pinned-group drag scene prepares transform-only group insertion targets', () => {
  const pinned = { ...group('pinned', [2, 3]), pinned: true }
  const baseEntries = [entry(2), entry(3)]
  const transactionEntries = [...baseEntries, entry(1)]
  const baseLayout = layout(baseEntries, [pinned])
  const transaction = prepareSidebarDragTransaction({
    activeDrag: {
      draggedTabIds: [1],
      sourceGroupId: null,
    },
    baseLayout,
    dragSourceGroupPlaceholder: null,
    entries: transactionEntries,
    getEntryTabIds: (candidate: Entry) => candidate.leaves.map((leaf) => leaf.tabId),
    getTabId: (candidate: Entry) => candidate.tabId,
    hoverInsertionState: null,
    layoutScope: 'pinned-groups',
    normalGroups: [pinned],
    pinningPreviewTabId: null,
    pinningPreviewTabIsGrouped: false,
    shouldUsePinnedPreviewPlaceholder: false,
    sourceGroupBelongsToNormalLayout: false,
    tabGroups: [pinned],
  })
  const target = {
    kind: 'pending-drop' as const,
    pendingGroupDrop: {
      previewState: {
        direction: 'up' as const,
        kind: 'insideGroup' as const,
        sourceGroupId: null,
        targetGroupId: 'pinned',
        targetGroupTabIndex: 1,
        targetOrderIndex: 1,
      },
      sourceGroupId: null,
      tabId: 1,
      tabIds: [1],
      targetGroupId: 'pinned',
      targetGroupTabIndex: 1,
      targetOrderIndex: 1,
    },
  }

  const command = resolvePreparedSidebarDragTargetCommand(transaction, target)

  assert.ok(command)
  assert.equal(command.runtimeCommand.containerHeightPx, baseLayout.totalHeight + 38)
  assert.deepEqual(command.runtimeCommand.targetLayout, {
    height: 34,
    top: 84,
  })
  assert.ok(command.runtimeCommand.transforms.size > 0)
})

test('pinned project-group runtime height preserves inline Tabs section chrome', () => {
  const project = {
    ...group('project', [2]),
    kind: 'project-chat' as const,
    pinned: true,
    projectId: '/tmp/project',
  }
  const projectChromeHeight = 38
  const boundaryKey = 'section-chrome:projects-tabs-boundary'
  const tabsHeaderKey = 'section-chrome:tabs-header'
  const rawBaseLayout = layout([entry(2)], [project])
  const baseProjectRowsBottom = rawBaseLayout.totalHeight
  const projectLayoutSnapshot = (snapshot: ReturnType<typeof layout>) => {
    const projectChromeOffsetY = snapshot.totalHeight - baseProjectRowsBottom
    return {
      layout: {
        ...snapshot,
        totalHeight: snapshot.totalHeight + projectChromeHeight,
      },
      supplementalTransforms: new Map([
        [boundaryKey, { y: projectChromeOffsetY }],
        [tabsHeaderKey, { y: projectChromeOffsetY }],
      ]),
    }
  }
  const baseLayout = projectLayoutSnapshot(rawBaseLayout).layout
  const transaction = prepareSidebarDragTransaction({
    activeDrag: {
      draggedTabIds: [1],
      sourceGroupId: null,
    },
    baseLayout,
    dragSourceGroupPlaceholder: null,
    entries: [entry(2), entry(1)],
    getEntryTabIds: (candidate: Entry) => candidate.leaves.map((leaf) => leaf.tabId),
    getTabId: (candidate: Entry) => candidate.tabId,
    hoverInsertionState: null,
    layoutScope: 'pinned-groups',
    normalGroups: [project],
    pinningPreviewTabId: null,
    pinningPreviewTabIsGrouped: false,
    projectLayoutSnapshot,
    shouldUsePinnedPreviewPlaceholder: false,
    sourceGroupBelongsToNormalLayout: false,
    tabGroups: [project],
  })
  const target = {
    kind: 'pending-drop' as const,
    pendingGroupDrop: {
      previewState: {
        direction: 'up' as const,
        kind: 'insideGroup' as const,
        sourceGroupId: null,
        targetGroupId: 'project',
        targetGroupTabIndex: 1,
        targetOrderIndex: 1,
      },
      sourceGroupId: null,
      tabId: 1,
      tabIds: [1],
      targetGroupId: 'project',
      targetGroupTabIndex: 1,
      targetOrderIndex: 1,
    },
  }

  const command = resolvePreparedSidebarDragTargetCommand(transaction, target)

  assert.ok(command)
  assert.equal(command.runtimeCommand.containerHeightPx, baseLayout.totalHeight + 38)
  assert.equal(
    command.runtimeCommand.transforms.get('group-spacer:project'),
    'translate3d(0, 38px, 0)',
  )
  assert.equal(
    command.runtimeCommand.transforms.get(boundaryKey),
    'translate3d(0, 38px, 0)',
  )
  assert.equal(
    command.runtimeCommand.transforms.get(tabsHeaderKey),
    'translate3d(0, 38px, 0)',
  )
})

test('pinned project groups accept a validated section-aware live order index', () => {
  const radius = {
    ...group('radius', [1, 2, 3]),
    kind: 'project-chat' as const,
    pinned: true,
    projectId: '/tmp/Radius',
  }
  const codex = {
    ...group('codex', [4, 5]),
    kind: 'project-chat' as const,
    pinned: true,
    projectId: '/tmp/Codex',
  }
  const entries = [entry(1), entry(2), entry(3), entry(4), entry(5)]
  const transaction = prepareSidebarDragTransaction({
    activeDrag: { draggedTabIds: [2], sourceGroupId: 'radius' },
    baseLayout: layout(entries, [radius, codex]),
    dragSourceGroupPlaceholder: null,
    entries,
    getEntryTabIds: (candidate: Entry) => candidate.leaves.map((leaf) => leaf.tabId),
    getTabId: (candidate: Entry) => candidate.tabId,
    hoverInsertionState: null,
    layoutScope: 'pinned-groups',
    normalGroups: [radius, codex],
    pinningPreviewTabId: null,
    pinningPreviewTabIsGrouped: false,
    shouldUsePinnedPreviewPlaceholder: false,
    sourceGroupBelongsToNormalLayout: true,
    tabGroups: [radius, codex],
  })
  const target = {
    kind: 'pending-drop' as const,
    pendingGroupDrop: {
      previewState: {
        direction: 'down' as const,
        kind: 'insideGroup' as const,
        sourceGroupId: 'radius',
        targetGroupId: 'codex',
        targetGroupTabIndex: 2,
        targetOrderIndex: 5,
      },
      sourceGroupId: 'radius',
      tabId: 2,
      tabIds: [2],
      targetGroupId: 'codex',
      targetGroupTabIndex: 2,
      targetOrderIndex: 5,
    },
  }

  const command = resolvePreparedSidebarDragTargetCommand(transaction, target)

  assert.ok(command)
  assert.ok(command.runtimeCommand.targetLayout)
  assert.equal(
    transaction.targetTable.commands.get(sidebarDragTransactionTargetSignature(target)),
    command,
  )
})

test('external tab entering the first Codex position preserves the earlier Radius project block', () => {
  const radius = {
    ...group('radius', [1]),
    kind: 'project-chat' as const,
    pinned: true,
    projectId: '/tmp/Radius',
  }
  const codex = {
    ...group('codex', [2, 3]),
    kind: 'project-chat' as const,
    pinned: true,
    projectId: '/tmp/Codex',
  }
  const sectionByGroupId = buildSidebarGroupSectionMap({
    groups: [radius, codex],
    projectsById: {
      '/tmp/Radius': { id: '/tmp/Radius', label: 'Radius', rootPath: '/tmp/Radius' },
      '/tmp/Codex': { id: '/tmp/Codex', label: 'Codex', rootPath: '/tmp/Codex' },
    },
  })
  const baseEntries = [entry(1), entry(2), entry(3)]
  const baseLayout = layout(baseEntries, [radius, codex], sectionByGroupId)
  const codexFirstTab = baseLayout.rows.find((row) =>
    row.kind === 'group-tab' && row.group.id === codex.id
  )
  assert.ok(codexFirstTab)

  const transaction = prepareSidebarDragTransaction({
    activeDrag: { draggedTabIds: [9], sourceGroupId: null },
    baseLayout,
    dragSourceGroupPlaceholder: null,
    entries: [...baseEntries, entry(9)],
    getEntryTabIds: (candidate: Entry) => candidate.leaves.map((leaf) => leaf.tabId),
    getTabId: (candidate: Entry) => candidate.tabId,
    hoverInsertionState: null,
    layoutScope: 'pinned-groups',
    normalGroups: [radius, codex],
    pinningPreviewTabId: null,
    pinningPreviewTabIsGrouped: false,
    sectionByGroupId,
    shouldUsePinnedPreviewPlaceholder: false,
    sourceGroupBelongsToNormalLayout: false,
    tabGroups: [radius, codex],
  })
  const target = {
    kind: 'pending-drop' as const,
    pendingGroupDrop: {
      previewState: {
        direction: 'up' as const,
        kind: 'insideGroup' as const,
        sourceGroupId: null,
        targetGroupId: codex.id,
        targetGroupTabIndex: 0,
        targetOrderIndex: 0,
      },
      sourceGroupId: null,
      tabId: 9,
      tabIds: [9],
      targetGroupId: codex.id,
      targetGroupTabIndex: 0,
      targetOrderIndex: 0,
    },
  }

  const command = resolvePreparedSidebarDragTargetCommand(transaction, target)

  assert.ok(command)
  assert.deepEqual(command.runtimeCommand.targetLayout, codexFirstTab.layout)
  assert.equal(
    [...command.runtimeCommand.transforms.keys()].some((key) => key.startsWith('section-header:')),
    false,
  )
  assert.equal(command.runtimeCommand.transforms.has(`group-header:${codex.id}`), false)
  assert.equal(command.runtimeCommand.transforms.has(`group-header:${radius.id}`), false)
})

test('cross-section preview merges target insertion with source vacancy atomically', () => {
  const normal = group('normal', [1, 2])
  const pinned = { ...group('pinned', [3, 4]), pinned: true }
  const target = {
    kind: 'pending-drop' as const,
    pendingGroupDrop: {
      previewState: {
        direction: 'up' as const,
        kind: 'insideGroup' as const,
        sourceGroupId: 'normal',
        targetGroupId: 'pinned',
        targetGroupTabIndex: 1,
        targetOrderIndex: 1,
      },
      sourceGroupId: 'normal',
      tabId: 1,
      tabIds: [1],
      targetGroupId: 'pinned',
      targetGroupTabIndex: 1,
      targetOrderIndex: 1,
    },
  }
  const normalBaseEntries = [entry(1), entry(2)]
  const normalTransaction = prepareSidebarDragTransaction({
    activeDrag: { draggedTabIds: [1], sourceGroupId: 'normal' },
    baseLayout: layout(normalBaseEntries, [normal]),
    dragSourceGroupPlaceholder: null,
    entries: normalBaseEntries,
    getEntryTabIds: (candidate: Entry) => candidate.leaves.map((leaf) => leaf.tabId),
    getTabId: (candidate: Entry) => candidate.tabId,
    hoverInsertionState: null,
    normalGroups: [normal],
    pinningPreviewTabId: null,
    pinningPreviewTabIsGrouped: false,
    shouldUsePinnedPreviewPlaceholder: false,
    sourceGroupBelongsToNormalLayout: true,
    tabGroups: [normal, pinned],
  })
  const pinnedBaseEntries = [entry(3), entry(4)]
  const pinnedBaseLayout = layout(pinnedBaseEntries, [pinned])
  const pinnedTransaction = prepareSidebarDragTransaction({
    activeDrag: { draggedTabIds: [1], sourceGroupId: 'normal' },
    baseLayout: pinnedBaseLayout,
    dragSourceGroupPlaceholder: null,
    entries: [...pinnedBaseEntries, entry(1)],
    getEntryTabIds: (candidate: Entry) => candidate.leaves.map((leaf) => leaf.tabId),
    getTabId: (candidate: Entry) => candidate.tabId,
    hoverInsertionState: null,
    layoutScope: 'pinned-groups',
    normalGroups: [pinned],
    pinningPreviewTabId: null,
    pinningPreviewTabIsGrouped: false,
    shouldUsePinnedPreviewPlaceholder: false,
    sourceGroupBelongsToNormalLayout: false,
    tabGroups: [normal, pinned],
  })

  const targetCommand = resolvePreparedSidebarDragTargetCommand(pinnedTransaction, target)
  const sourceCommand = resolvePreparedSidebarDragTargetCommand(normalTransaction, target)

  assert.ok(targetCommand)
  assert.ok(sourceCommand)
  assert.equal(sourceCommand.runtimeCommand.targetLayout, null)
  assert.equal(
    sourceCommand.runtimeCommand.transforms.get(SIDEBAR_FOOTER_RUNTIME_ROW_KEY),
    'translate3d(0, -38px, 0)',
  )
  const merged = mergeSidebarRuntimeTransformCommands([
    targetCommand.runtimeCommand,
    sourceCommand.runtimeCommand,
  ])
  assert.equal(merged.containerHeightPx, pinnedBaseLayout.totalHeight + 38)
  assert.deepEqual(merged.targetLayout, targetCommand.runtimeCommand.targetLayout)
  assert.equal(
    merged.transforms.get(SIDEBAR_FOOTER_RUNTIME_ROW_KEY),
    'translate3d(0, -38px, 0)',
  )
})

test('cross-section source shrink is projected from pinned groups into normal groups', () => {
  const pinned = { ...group('pinned', [1, 2]), pinned: true }
  const normal = group('normal', [3, 4])
  const target = {
    kind: 'pending-drop' as const,
    pendingGroupDrop: {
      previewState: {
        direction: 'down' as const,
        kind: 'insideGroup' as const,
        sourceGroupId: 'pinned',
        targetGroupId: 'normal',
        targetGroupTabIndex: 1,
        targetOrderIndex: 1,
      },
      sourceGroupId: 'pinned',
      tabId: 1,
      tabIds: [1],
      targetGroupId: 'normal',
      targetGroupTabIndex: 1,
      targetOrderIndex: 1,
    },
  }
  const normalBaseEntries = [entry(3), entry(4)]
  const normalTransaction = prepareSidebarDragTransaction({
    activeDrag: { draggedTabIds: [1], sourceGroupId: 'pinned' },
    baseLayout: layout(normalBaseEntries, [normal]),
    dragSourceGroupPlaceholder: null,
    entries: [...normalBaseEntries, entry(1)],
    getEntryTabIds: (candidate: Entry) => candidate.leaves.map((leaf) => leaf.tabId),
    getTabId: (candidate: Entry) => candidate.tabId,
    hoverInsertionState: null,
    normalGroups: [normal],
    pinningPreviewTabId: null,
    pinningPreviewTabIsGrouped: false,
    shouldUsePinnedPreviewPlaceholder: false,
    sourceGroupBelongsToNormalLayout: false,
    tabGroups: [pinned, normal],
  })
  const pinnedBaseEntries = [entry(1), entry(2)]
  const pinnedBaseLayout = layout(pinnedBaseEntries, [pinned])
  const pinnedTransaction = prepareSidebarDragTransaction({
    activeDrag: { draggedTabIds: [1], sourceGroupId: 'pinned' },
    baseLayout: pinnedBaseLayout,
    dragSourceGroupPlaceholder: null,
    entries: pinnedBaseEntries,
    getEntryTabIds: (candidate: Entry) => candidate.leaves.map((leaf) => leaf.tabId),
    getTabId: (candidate: Entry) => candidate.tabId,
    hoverInsertionState: null,
    layoutScope: 'pinned-groups',
    normalGroups: [pinned],
    pinningPreviewTabId: null,
    pinningPreviewTabIsGrouped: false,
    shouldUsePinnedPreviewPlaceholder: false,
    sourceGroupBelongsToNormalLayout: true,
    tabGroups: [pinned, normal],
  })

  const targetCommand = resolvePreparedSidebarDragTargetCommand(normalTransaction, target)
  const sourceCommand = resolvePreparedSidebarDragTargetCommand(pinnedTransaction, target)

  assert.ok(targetCommand)
  assert.ok(sourceCommand)
  assert.equal(sourceCommand.runtimeCommand.containerHeightPx, pinnedBaseLayout.totalHeight - 38)
  const merged = mergeSidebarRuntimeTransformCommands([
    targetCommand.runtimeCommand,
    sourceCommand.runtimeCommand,
  ])
  assert.equal(merged.containerHeightPx, pinnedBaseLayout.totalHeight - 38)
  assert.deepEqual(merged.targetLayout, targetCommand.runtimeCommand.targetLayout)
  assert.equal(
    merged.transforms.get(SIDEBAR_FOOTER_RUNTIME_ROW_KEY),
    'translate3d(0, 38px, 0)',
  )
})

test('last-tab cross-section removal stays on the structural fallback', () => {
  const normal = group('normal', [1])
  const pinned = { ...group('pinned', [2, 3]), pinned: true }
  const normalTransaction = prepareSidebarDragTransaction({
    activeDrag: { draggedTabIds: [1], sourceGroupId: 'normal' },
    baseLayout: layout([entry(1)], [normal]),
    dragSourceGroupPlaceholder: null,
    entries: [entry(1)],
    getEntryTabIds: (candidate: Entry) => candidate.leaves.map((leaf) => leaf.tabId),
    getTabId: (candidate: Entry) => candidate.tabId,
    hoverInsertionState: null,
    normalGroups: [normal],
    pinningPreviewTabId: null,
    pinningPreviewTabIsGrouped: false,
    shouldUsePinnedPreviewPlaceholder: false,
    sourceGroupBelongsToNormalLayout: true,
    tabGroups: [normal, pinned],
  })
  const target = {
    kind: 'pending-drop' as const,
    pendingGroupDrop: {
      previewState: {
        direction: 'up' as const,
        kind: 'insideGroup' as const,
        sourceGroupId: 'normal',
        targetGroupId: 'pinned',
        targetGroupTabIndex: 1,
        targetOrderIndex: 1,
      },
      sourceGroupId: 'normal',
      tabId: 1,
      tabIds: [1],
      targetGroupId: 'pinned',
      targetGroupTabIndex: 1,
      targetOrderIndex: 1,
    },
  }

  assert.equal(resolvePreparedSidebarDragTargetCommand(normalTransaction, target), null)
})

test('runtime ownership yields a stale structural fallback to current model geometry', () => {
  const pendingDropHook = readSource('src/renderer/features/tabs/hooks/use-sidebar-pending-group-drop.ts')
  const pinnedGroupGeometry = readSource(
    'src/renderer/features/tabs/lib/sidebar-pinned-group-geometry.ts',
  )
  const tabsSidebar = readSource('src/renderer/features/tabs/components/tabs-sidebar.tsx')

  assert.match(
    pendingDropHook,
    /updatePendingGroupDropCommitIntent[\s\S]{0,800}?setPendingGroupDrop\(null\)/,
  )
  assert.match(
    pinnedGroupGeometry,
    /runtimeHeightPx === null[\s\S]{0,500}?removeProperty\([\s\S]{0,160}?SIDEBAR_PINNED_GROUP_RUNTIME_HEIGHT_PROPERTY[\s\S]{0,300}?removeProperty\([\s\S]{0,160}?SIDEBAR_SECTION_BOUNDARY_RUNTIME_Y_PROPERTY/,
    'clearing runtime projection should reveal React model geometry instead of overwriting it',
  )
  assert.doesNotMatch(
    pinnedGroupGeometry,
    /setProperty\(\s*['"](?:height|--tabs-sidebar-section-boundary-y)['"]/,
    'runtime projection must not write model-owned section or divider properties',
  )
  assert.match(
    tabsSidebar,
    /setPinnedGroupsRuntimeGeometry[\s\S]{0,350}?applyPinnedGroupsRuntimeGeometry\(heightPx\)/,
  )
  assert.match(
    tabsSidebar,
    /mergeSidebarRuntimeTransformCommands\(preparedCommands\)/,
  )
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
    /sidebarDragSceneRef\.current = null[\s\S]{0,240}?clearSidebarBlockTargetGeometry\(\)[\s\S]{0,200}?flushSuppressedTearOutLayoutPublish\(\)/,
    'clearing the drag scene on release should replay the skipped layout publish',
  )
})
