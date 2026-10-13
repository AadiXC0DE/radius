import assert from 'node:assert/strict'
import test from 'node:test'

import { projectSidebarTabGroupsForPreview } from '../../src/renderer/features/tabs/lib/sidebar-drag-model.ts'
import {
  SIDEBAR_FOOTER_RUNTIME_ROW_KEY,
  prepareSidebarDragTransaction,
  resolvePreparedSidebarDragTargetCommand,
  sidebarDragTransactionTargetSignature,
} from '../../src/renderer/features/tabs/lib/sidebar-drag-transaction.ts'
import {
  applySidebarRuntimeTransformCommandFrame,
  clearSidebarRuntimeTransformCommandFrame,
} from '../../src/renderer/features/tabs/hooks/use-sidebar-row-transform-projection.ts'
import {
  appendSidebarEntriesForMissingTabIds,
  alignSidebarLayoutTopToRenderedList,
  buildPreparedSidebarDragGeometry,
  buildSidebarLayoutSnapshot,
  buildSidebarRowTransformProjection,
  buildSidebarSlotsWithPlaceholder,
  findPreparedCollapsedGroupTitleAtPointer,
  filterSidebarEntriesForPinnedPreview,
  projectSidebarEntriesForBlockReorderPreview,
  projectSidebarEntriesForPendingDrop,
  resolvePreparedSidebarBlockDragComparison,
  resolvePreparedSidebarBlockTargetIndex,
  resolvePreparedSidebarSlotDropTarget,
  resolveSidebarListPaddingTop,
  resolveSidebarTabHorizontalGeometry,
  SIDEBAR_LAYOUT_METRICS,
  sidebarSlotKey,
  sidebarSlotTabIds,
  type PreparedSidebarBlockItem,
  type PreparedSidebarGroupRect,
  type PreparedSidebarSlot,
  type SidebarRenderRow,
  type SidebarSourceGroupPlaceholder,
} from '../../src/renderer/features/tabs/lib/sidebar-layout-model.ts'
import {
  type SidebarHoverInsertionState,
} from '../../src/renderer/features/tabs/lib/sidebar-hover-insertion.ts'
import {
  buildSidebarGroupSectionMap,
} from '../../src/renderer/features/tabs/lib/sidebar-sections.ts'
import {
  resolveSidebarSlotDropTarget,
  type TabGroup,
} from '../../src/renderer/features/tabs/groups/tab-groups.ts'
import { readSidebarRowLayoutRect } from '../../src/renderer/features/tabs/lib/sidebar-screen-geometry.ts'

type Entry = {
  leaves: { tabId: number }[]
  slotId: string
  tabId: number
}

function entry(tabId: number): Entry {
  return {
    leaves: [{ tabId }],
    slotId: `e${tabId}`,
    tabId,
  }
}

function group(id: string, tabIds: number[], collapsed = false): TabGroup {
  return {
    collapsed,
    createdAt: 1,
    id,
    name: id,
    tabIds,
  }
}

function snapshotRows(rows: readonly SidebarRenderRow<Entry>[]) {
  return rows.map((row) => {
    const snapshot = {
      groupId:
      row.kind === 'group-header' || row.kind === 'group-tab' || row.kind === 'group-empty'
        ? row.group.id
        : row.kind === 'group-spacer'
          ? row.groupId
          : null,
      height: row.layout.height,
      key: row.key,
      kind: row.kind,
      pending: row.kind === 'group-tab' ? row.isPendingDrop : false,
      tabId: row.kind === 'group-tab' || row.kind === 'ungrouped-tab' ? row.tabId : null,
      top: row.layout.top,
    }
    return row.kind === 'section-header'
      ? { ...snapshot, sectionId: row.section.id }
      : snapshot
  })
}

function layout(
  entries: Entry[],
  groups: TabGroup[],
  options: {
    hoverInsertionState?: { insertionIndex: number; slotSizePx: number } | null
    pendingGroupDrop?: { tabId: number; targetGroupId: string | null } | null
    placeholder?: SidebarSourceGroupPlaceholder | null
    placeholderSide?: 'after-dragged-tab' | 'before-dragged-tab'
    sectionByGroupId?: ReturnType<typeof buildSidebarGroupSectionMap>
  } = {},
) {
  const slots = buildSidebarSlotsWithPlaceholder(
    entries,
    groups,
    (candidate) => candidate.tabId,
    (candidate) => candidate.leaves.map((leaf) => leaf.tabId),
    options.placeholder ?? null,
    options.placeholderSide ?? 'before-dragged-tab',
  )
  return buildSidebarLayoutSnapshot({
    hoverInsertionState: options.hoverInsertionState ?? null,
    pendingGroupDrop: options.pendingGroupDrop ?? null,
    sectionByGroupId: options.sectionByGroupId,
    slots,
  })
}

test('grouped ghost geometry matches the settled tab from either layout base', () => {
  const sectionGeometry = resolveSidebarTabHorizontalGeometry({
    base: 'section',
    baseWidth: 220,
    baseX: 0,
    shape: 'grouped',
  })
  const groupRowGeometry = resolveSidebarTabHorizontalGeometry({
    base: 'group-row',
    baseWidth: 210,
    baseX: 8,
    shape: 'grouped',
  })

  assert.deepEqual(sectionGeometry, {
    leftInset: 40,
    rightInset: 10,
    width: 170,
    x: 40,
  })
  assert.deepEqual(groupRowGeometry, {
    leftInset: 32,
    rightInset: 8,
    width: 170,
    x: 40,
  })
  assert.equal(
    SIDEBAR_LAYOUT_METRICS.groupedLeftInset,
    SIDEBAR_LAYOUT_METRICS.normalLeftInset + SIDEBAR_LAYOUT_METRICS.groupedRowLeftInset,
  )
  assert.equal(
    SIDEBAR_LAYOUT_METRICS.groupedRightInset,
    SIDEBAR_LAYOUT_METRICS.normalRightInset + SIDEBAR_LAYOUT_METRICS.groupedRowRightInset,
  )
})

test('group containers share the ordinary trailing edge and retain child inset', () => {
  assert.equal(SIDEBAR_LAYOUT_METRICS.groupHeaderRightInset, SIDEBAR_LAYOUT_METRICS.normalRightInset)
  assert.equal(SIDEBAR_LAYOUT_METRICS.groupedRowRightInset - SIDEBAR_LAYOUT_METRICS.groupHeaderRightInset, 6)
})

test('normal ghost geometry remains the full regular tab border box', () => {
  assert.deepEqual(resolveSidebarTabHorizontalGeometry({
    base: 'section',
    baseWidth: 220,
    baseX: 0,
    shape: 'normal',
  }), {
    leftInset: 8,
    rightInset: 2,
    width: 210,
    x: 8,
  })
})

test('rendered list padding keeps canonical drag targets aligned after pinned content', () => {
  const unpinnedListPaddingTop = resolveSidebarListPaddingTop(false)
  const afterPinnedListPaddingTop = resolveSidebarListPaddingTop(true)

  assert.equal(unpinnedListPaddingTop, 8)
  assert.equal(afterPinnedListPaddingTop, 4)
  assert.equal(
    alignSidebarLayoutTopToRenderedList(122, unpinnedListPaddingTop),
    122,
  )
  assert.equal(
    alignSidebarLayoutTopToRenderedList(122, afterPinnedListPaddingTop),
    118,
  )
})

function fakeTransformElement() {
  const removedProperties: string[] = []
  const setProperties: Array<[string, string, string | undefined]> = []
  const style = {
    setProperty(name: string, value: string, priority?: string) {
      setProperties.push([name, value, priority])
      ;(style as unknown as Record<string, unknown>)[name] = value
    },
    removeProperty(name: string) {
      removedProperties.push(name)
      delete (style as unknown as Record<string, unknown>)[name]
    },
  } as CSSStyleDeclaration & {
    removedProperties: string[]
    setProperties: Array<[string, string, string | undefined]>
  }
  style.removedProperties = removedProperties
  style.setProperties = setProperties
  return {
    dataset: {},
    style,
  } as unknown as HTMLElement & {
    style: CSSStyleDeclaration & {
      removedProperties: string[]
      setProperties: Array<[string, string, string | undefined]>
      transform?: string
    }
  }
}

function fakeLayoutElement(input: {
  left?: number
  offsetLeft?: number
  offsetParent?: unknown
  offsetTop?: number
  parentElement?: unknown
  scrollLeft?: number
  scrollTop?: number
  top?: number
}) {
  return {
    getBoundingClientRect: () => ({
      left: input.left ?? 0,
      top: input.top ?? 0,
    }),
    offsetLeft: input.offsetLeft ?? 0,
    offsetParent: input.offsetParent ?? null,
    offsetTop: input.offsetTop ?? 0,
    parentElement: input.parentElement ?? null,
    scrollLeft: input.scrollLeft ?? 0,
    scrollTop: input.scrollTop ?? 0,
  }
}

function preparedSlots(
  entries: Entry[],
  groups: TabGroup[],
): PreparedSidebarSlot<Entry>[] {
  const slots = buildSidebarSlotsWithPlaceholder(
    entries,
    groups,
    (candidate) => candidate.tabId,
    (candidate) => candidate.leaves.map((leaf) => leaf.tabId),
    null,
  )
  return slots.map((slot, index) => {
    const top = index * 38
    return {
      ...slot,
      key: sidebarSlotKey(slot),
      rect: {
        bottom: top + 34,
        height: 34,
        left: 0,
        right: 280,
        top,
        width: 280,
        x: 0,
        y: top,
      },
      tabIds: sidebarSlotTabIds(slot, (candidate) => candidate.leaves.map((leaf) => leaf.tabId)),
    }
  })
}

test('stable row layout rect subtracts scroll offsets from prepared coordinates', () => {
  const offsetParent = fakeLayoutElement({ left: 20, top: 50 })
  const scrollArea = fakeLayoutElement({
    parentElement: offsetParent,
    scrollLeft: 3,
    scrollTop: 320,
  })
  const list = fakeLayoutElement({
    parentElement: scrollArea,
    scrollLeft: 2,
    scrollTop: 7,
  })
  const row = fakeLayoutElement({
    offsetLeft: 14,
    offsetParent,
    offsetTop: 520,
    parentElement: list,
  })

  assert.deepEqual(readSidebarRowLayoutRect(row as HTMLElement), {
    left: 29,
    top: 243,
  })
})

test('sidebar layout projects grouped and ungrouped rows with deterministic geometry', () => {
  const result = layout(
    [entry(1), entry(2), entry(3), entry(4)],
    [group('g', [2, 3])],
  )

  assert.deepEqual(snapshotRows(result.rows), [
    { groupId: null, height: 34, key: 'ungrouped-tab:e1', kind: 'ungrouped-tab', pending: false, tabId: 1, top: 8 },
    { groupId: 'g', height: 34, key: 'group-header:g', kind: 'group-header', pending: false, tabId: null, top: 46 },
    { groupId: 'g', height: 34, key: 'group-tab:g:e2', kind: 'group-tab', pending: false, tabId: 2, top: 84 },
    { groupId: 'g', height: 34, key: 'group-tab:g:e3', kind: 'group-tab', pending: false, tabId: 3, top: 122 },
    { groupId: 'g', height: 4, key: 'group-spacer:g', kind: 'group-spacer', pending: false, tabId: null, top: 160 },
    { groupId: null, height: 34, key: 'ungrouped-tab:e4', kind: 'ungrouped-tab', pending: false, tabId: 4, top: 168 },
  ])
  assert.equal(result.totalHeight, 202)
})

test('collapsed groups hide member rows behind a single title row', () => {
  const result = layout(
    [entry(1), entry(2), entry(3), entry(4)],
    [group('g', [2, 3], true)],
  )

  assert.deepEqual(snapshotRows(result.rows), [
    { groupId: null, height: 34, key: 'ungrouped-tab:e1', kind: 'ungrouped-tab', pending: false, tabId: 1, top: 8 },
    { groupId: 'g', height: 34, key: 'group-header:g', kind: 'group-header', pending: false, tabId: null, top: 46 },
    { groupId: null, height: 34, key: 'ungrouped-tab:e4', kind: 'ungrouped-tab', pending: false, tabId: 4, top: 84 },
  ])
})

test('project section headers are layout rows and collapsed sections hide group rows', () => {
  const projectGroup: TabGroup = {
    collapsed: false,
    createdAt: 1,
    id: 'project-group',
    kind: 'project-chat',
    name: 'Inspector',
    projectId: 'project:%2Ftmp%2Finspector',
    tabIds: [1, 2],
    workspaceKind: 'project',
  }
  const expandedSectionByGroupId = buildSidebarGroupSectionMap({
    groups: [projectGroup],
    projectsById: {
      'project:%2Ftmp%2Finspector': {
        id: 'project:%2Ftmp%2Finspector',
        label: 'Inspector',
        rootPath: '/tmp/inspector',
      },
    },
  })
  const expanded = layout([entry(1), entry(2)], [projectGroup], {
    sectionByGroupId: expandedSectionByGroupId,
  })

  assert.deepEqual(snapshotRows(expanded.rows), [
    { groupId: null, height: 34, key: 'section-header:project:%2Ftmp%2Finspector', kind: 'section-header', pending: false, sectionId: 'project:%2Ftmp%2Finspector', tabId: null, top: 8 },
    { groupId: 'project-group', height: 34, key: 'group-header:project-group', kind: 'group-header', pending: false, tabId: null, top: 46 },
    { groupId: 'project-group', height: 34, key: 'group-tab:project-group:e1', kind: 'group-tab', pending: false, tabId: 1, top: 84 },
    { groupId: 'project-group', height: 34, key: 'group-tab:project-group:e2', kind: 'group-tab', pending: false, tabId: 2, top: 122 },
    { groupId: 'project-group', height: 4, key: 'group-spacer:project-group', kind: 'group-spacer', pending: false, tabId: null, top: 160 },
  ])
  assert.equal(expanded.totalHeight, 164)

  const collapsed = layout([entry(1), entry(2)], [projectGroup], {
    sectionByGroupId: buildSidebarGroupSectionMap({
      collapsedSectionIds: new Set(['project:%2Ftmp%2Finspector']),
      groups: [projectGroup],
      projectsById: {
        'project:%2Ftmp%2Finspector': {
          id: 'project:%2Ftmp%2Finspector',
          label: 'Inspector',
          rootPath: '/tmp/inspector',
        },
      },
    }),
  })

  assert.deepEqual(snapshotRows(collapsed.rows), [
    { groupId: null, height: 34, key: 'section-header:project:%2Ftmp%2Finspector', kind: 'section-header', pending: false, sectionId: 'project:%2Ftmp%2Finspector', tabId: null, top: 8 },
  ])
  assert.equal(collapsed.totalHeight, 42)
})

test('interleaved project section groups coalesce under one source-project header', () => {
  const rootProjectId = 'project:%2Ftmp%2Finspector'
  const nestedProjectId = 'project:%2Ftmp%2Finspector_3'
  const rootWorktreeProjectId = 'project:%2Ftmp%2Finspector_5'
  const rootGroup: TabGroup = {
    ...group('root-group', [1]),
    kind: 'project-chat',
    projectId: rootProjectId,
    workspaceKind: 'project',
  }
  const nestedGroup: TabGroup = {
    ...group('nested-group', [2]),
    kind: 'project-chat',
    projectId: nestedProjectId,
    workspaceKind: 'project',
  }
  const rootWorktreeGroup: TabGroup = {
    ...group('root-worktree-group', [3]),
    kind: 'project-chat',
    projectId: rootWorktreeProjectId,
    workspaceKind: 'worktree',
  }
  const sectionByGroupId = buildSidebarGroupSectionMap({
    groups: [rootGroup, nestedGroup, rootWorktreeGroup],
    projectsById: {
      [rootProjectId]: {
        id: rootProjectId,
        label: 'Inspector',
        rootPath: '/tmp/inspector',
      },
      [nestedProjectId]: {
        id: nestedProjectId,
        label: 'Inspector 3',
        rootPath: '/tmp/inspector_3',
      },
      [rootWorktreeProjectId]: {
        id: rootWorktreeProjectId,
        kind: 'worktree',
        label: 'Inspector 5',
        rootPath: '/tmp/inspector_5',
        sourceProjectPath: '/tmp/inspector',
      },
    },
  })
  const result = layout(
    [entry(1), entry(2), entry(3)],
    [rootGroup, nestedGroup, rootWorktreeGroup],
    { sectionByGroupId },
  )
  const sectionRows = result.rows.filter((row): row is Extract<typeof row, { kind: 'section-header' }> =>
    row.kind === 'section-header'
  )

  assert.deepEqual(sectionRows.map((row) => ({
    groupIds: row.section.groupIds,
    key: row.key,
    sectionId: row.section.id,
    tabIds: row.section.tabIds,
  })), [
    {
      groupIds: ['root-group', 'root-worktree-group'],
      key: 'section-header:project:%2Ftmp%2Finspector',
      sectionId: 'project:%2Ftmp%2Finspector',
      tabIds: [1, 3],
    },
    {
      groupIds: ['nested-group'],
      key: 'section-header:project:%2Ftmp%2Finspector_3',
      sectionId: 'project:%2Ftmp%2Finspector_3',
      tabIds: [2],
    },
  ])
  assert.equal(new Set(sectionRows.map((row) => row.section.id)).size, sectionRows.length)
})

test('empty project folder groups render a placeholder row', () => {
  const result = layout(
    [entry(1), entry(2)],
    [{
      collapsed: false,
      createdAt: 1,
      id: 'project-chat:project:%2Ftmp%2Fproject',
      kind: 'project-chat',
      name: 'Project',
      pinned: true,
      projectId: 'project:%2Ftmp%2Fproject',
      tabIds: [],
      workspaceKind: 'project',
    }],
  )

  assert.deepEqual(snapshotRows(result.rows), [
    { groupId: null, height: 34, key: 'ungrouped-tab:e1', kind: 'ungrouped-tab', pending: false, tabId: 1, top: 8 },
    { groupId: null, height: 34, key: 'ungrouped-tab:e2', kind: 'ungrouped-tab', pending: false, tabId: 2, top: 46 },
    { groupId: 'project-chat:project:%2Ftmp%2Fproject', height: 34, key: 'group-header:project-chat:project:%2Ftmp%2Fproject', kind: 'group-header', pending: false, tabId: null, top: 84 },
    { groupId: 'project-chat:project:%2Ftmp%2Fproject', height: 34, key: 'group-empty:project-chat:project:%2Ftmp%2Fproject', kind: 'group-empty', pending: false, tabId: null, top: 122 },
    { groupId: 'project-chat:project:%2Ftmp%2Fproject', height: 4, key: 'group-spacer:project-chat:project:%2Ftmp%2Fproject', kind: 'group-spacer', pending: false, tabId: null, top: 160 },
  ])
  assert.equal(result.totalHeight, 164)
})

test('collapsed empty project folder groups render only the header row', () => {
  const result = layout(
    [entry(1), entry(2)],
    [{
      collapsed: true,
      createdAt: 1,
      id: 'project-chat:project:%2Ftmp%2Fproject',
      kind: 'project-chat',
      name: 'Project',
      pinned: true,
      projectId: 'project:%2Ftmp%2Fproject',
      tabIds: [],
      workspaceKind: 'project',
    }],
  )

  assert.deepEqual(snapshotRows(result.rows), [
    { groupId: null, height: 34, key: 'ungrouped-tab:e1', kind: 'ungrouped-tab', pending: false, tabId: 1, top: 8 },
    { groupId: null, height: 34, key: 'ungrouped-tab:e2', kind: 'ungrouped-tab', pending: false, tabId: 2, top: 46 },
    { groupId: 'project-chat:project:%2Ftmp%2Fproject', height: 34, key: 'group-header:project-chat:project:%2Ftmp%2Fproject', kind: 'group-header', pending: false, tabId: null, top: 84 },
  ])
  assert.equal(result.totalHeight, 118)
})

test('pending group drops mark only the projected target tab row', () => {
  const groups = [group('g', [2, 3])]
  const pending = {
    sourceGroupId: null,
    tabId: 1,
    targetGroupId: 'g',
    targetGroupTabIndex: 1,
    targetOrderIndex: 1,
  }
  const visualGroups = projectSidebarTabGroupsForPreview(groups, pending)
  const result = layout(
    [entry(2), entry(1), entry(3)],
    visualGroups,
    { pendingGroupDrop: pending },
  )

  assert.deepEqual(
    snapshotRows(result.rows).map((row) => [row.key, row.pending]),
    [
      ['group-header:g', false],
      ['group-tab:g:e2', false],
      ['group-tab:g:e1', true],
      ['group-tab:g:e3', false],
      ['group-spacer:g', false],
    ],
  )
})

test('pending ungrouped drops project row order without committing tab order', () => {
  const entries = [entry(1), entry(2), entry(3), entry(4)]
  const projectedEntries = projectSidebarEntriesForPendingDrop(
    entries,
    {
      tabId: 1,
      tabIds: [1],
      targetGroupId: null,
      targetOrderIndex: 4,
    },
    (candidate) => candidate.leaves.map((leaf) => leaf.tabId),
  )

  assert.deepEqual(projectedEntries.map((candidate) => candidate.tabId), [2, 3, 4, 1])
  assert.deepEqual(entries.map((candidate) => candidate.tabId), [1, 2, 3, 4])

  const result = layout(
    projectedEntries,
    [],
    {
      pendingGroupDrop: {
        tabId: 1,
        targetGroupId: null,
      },
    },
  )

  assert.deepEqual(
    snapshotRows(result.rows).map((row) => row.tabId),
    [2, 3, 4, 1],
  )
})

test('transform projection moves existing rows without changing rendered order', () => {
  const entries = [entry(1), entry(2), entry(3), entry(4)]
  const base = layout(entries, [])
  const projectedEntries = projectSidebarEntriesForPendingDrop(
    entries,
    {
      tabId: 1,
      tabIds: [1],
      targetGroupId: null,
      targetOrderIndex: 4,
    },
    (candidate) => candidate.leaves.map((leaf) => leaf.tabId),
  )
  const projected = layout(projectedEntries, [])
  const projection = buildSidebarRowTransformProjection({
    base,
    projected,
    skippedMotionKeys: new Set(['tab:1']),
  })

  assert.equal(projection.active, true)
  assert.deepEqual(snapshotRows(base.rows).map((row) => row.tabId), [1, 2, 3, 4])
  assert.deepEqual(snapshotRows(projected.rows).map((row) => row.tabId), [2, 3, 4, 1])
  assert.deepEqual(
    Array.from(projection.transforms.entries()),
    [
      ['ungrouped-tab:e2', { y: -38 }],
      ['ungrouped-tab:e3', { y: -38 }],
      ['ungrouped-tab:e4', { y: -38 }],
    ],
  )
})

test('transform projection can preview cross-group entry without changing rendered order', () => {
  const groups = [group('g', [2, 3])]
  const entries = [entry(1), entry(2), entry(3), entry(4)]
  const pending = {
    sourceGroupId: null,
    tabId: 1,
    tabIds: [1],
    targetGroupId: 'g',
    targetGroupTabIndex: 1,
    targetOrderIndex: 1,
  }
  const base = layout(entries, groups)
  const projectedEntries = projectSidebarEntriesForPendingDrop(
    entries,
    pending,
    (candidate) => candidate.leaves.map((leaf) => leaf.tabId),
  )
  const projected = layout(
    projectedEntries,
    projectSidebarTabGroupsForPreview(groups, pending),
    { pendingGroupDrop: pending },
  )
  const projection = buildSidebarRowTransformProjection({
    base,
    projected,
    skippedMotionKeys: new Set(['tab:1']),
  })

  assert.equal(projection.active, true)
  assert.deepEqual(snapshotRows(base.rows).map((row) => row.key), [
    'ungrouped-tab:e1',
    'group-header:g',
    'group-tab:g:e2',
    'group-tab:g:e3',
    'group-spacer:g',
    'ungrouped-tab:e4',
  ])
  assert.deepEqual(snapshotRows(projected.rows).map((row) => row.key), [
    'group-header:g',
    'group-tab:g:e2',
    'group-tab:g:e1',
    'group-tab:g:e3',
    'group-spacer:g',
    'ungrouped-tab:e4',
  ])
  assert.deepEqual(
    Array.from(projection.transforms.entries()),
    [
      ['group-header:g', { y: -38 }],
      ['group-tab:g:e2', { y: -38 }],
    ],
  )
})

test('prepared sidebar drag transaction precomputes target transform commands', () => {
  const entries = [entry(1), entry(2), entry(3), entry(4)]
  const baseLayout = layout(entries, [])
  const transaction = prepareSidebarDragTransaction({
    activeDrag: {
      draggedTabIds: [1],
      sourceGroupId: null,
    },
    baseLayout,
    dragSourceGroupPlaceholder: null,
    entries,
    getEntryTabIds: (candidate) => candidate.leaves.map((leaf) => leaf.tabId),
    getTabId: (candidate) => candidate.tabId,
    hoverInsertionState: null,
    normalGroups: [],
    pinningPreviewTabId: null,
    pinningPreviewTabIsGrouped: false,
    shouldUsePinnedPreviewPlaceholder: false,
    sourceGroupBelongsToNormalLayout: false,
    tabGroups: [],
  })
  const target = {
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

  const first = resolvePreparedSidebarDragTargetCommand(transaction, target)
  const second = resolvePreparedSidebarDragTargetCommand(transaction, target)

  assert.equal(first, second)
  assert.equal(transaction.targetTable.commands.has(sidebarDragTransactionTargetSignature(target)), true)
  assert.deepEqual(
    Array.from(first?.runtimeCommand.transforms.entries() ?? []),
    [
      ['ungrouped-tab:e2', 'translate3d(0, -38px, 0)'],
      ['ungrouped-tab:e3', 'translate3d(0, -38px, 0)'],
      ['ungrouped-tab:e4', 'translate3d(0, -38px, 0)'],
    ],
  )
})

test('prepared sidebar drag transaction covers group entry and block reorder targets', () => {
  const entries = [entry(1), entry(2), entry(3), entry(4)]
  const groups = [group('g', [2, 3])]
  const baseLayout = layout(entries, groups)
  const transaction = prepareSidebarDragTransaction({
    activeDrag: {
      blockDraggedItemId: 'group:g',
      draggedTabIds: [2, 3],
      sourceGroupId: 'g',
    },
    baseLayout,
    dragSourceGroupPlaceholder: null,
    entries,
    getEntryTabIds: (candidate) => candidate.leaves.map((leaf) => leaf.tabId),
    getTabId: (candidate) => candidate.tabId,
    hoverInsertionState: null,
    normalGroups: groups,
    pinningPreviewTabId: null,
    pinningPreviewTabIsGrouped: false,
    shouldUsePinnedPreviewPlaceholder: false,
    sourceGroupBelongsToNormalLayout: true,
    tabGroups: groups,
  })

  assert.ok(resolvePreparedSidebarDragTargetCommand(transaction, {
    kind: 'block-reorder',
    previewState: {
      draggedItemId: 'group:g',
      draggedTabIds: [2, 3],
      targetOrderIndex: 0,
    },
  }))
  assert.ok(resolvePreparedSidebarDragTargetCommand(transaction, {
    kind: 'pending-drop',
    pendingGroupDrop: {
      previewState: {
        direction: 'down',
        kind: 'insideGroup',
        sourceGroupId: 'g',
        targetGroupId: 'g',
        targetGroupTabIndex: 0,
        targetOrderIndex: 1,
      },
      sourceGroupId: 'g',
      tabId: 2,
      tabIds: [2, 3],
      targetGroupId: 'g',
      targetGroupTabIndex: 0,
      targetOrderIndex: 1,
    },
  }))
})

test('prepared sidebar drag transaction exposes projected grouped target layout', () => {
  const entries = [entry(1), entry(2), entry(3), entry(4)]
  const groups = [group('g', [2, 3])]
  const transaction = prepareSidebarDragTransaction({
    activeDrag: {
      draggedTabIds: [1],
      sourceGroupId: null,
    },
    baseLayout: layout(entries, groups),
    dragSourceGroupPlaceholder: null,
    entries,
    getEntryTabIds: (candidate) => candidate.leaves.map((leaf) => leaf.tabId),
    getTabId: (candidate) => candidate.tabId,
    hoverInsertionState: null,
    normalGroups: groups,
    pinningPreviewTabId: null,
    pinningPreviewTabIsGrouped: false,
    shouldUsePinnedPreviewPlaceholder: false,
    sourceGroupBelongsToNormalLayout: false,
    tabGroups: groups,
  })

  const topEntryCommand = resolvePreparedSidebarDragTargetCommand(transaction, {
    kind: 'pending-drop',
    pendingGroupDrop: {
      previewState: {
        direction: 'down',
        kind: 'insideGroup',
        sourceGroupId: null,
        targetGroupId: 'g',
        targetGroupTabIndex: 0,
        targetOrderIndex: 0,
      },
      sourceGroupId: null,
      tabId: 1,
      tabIds: [1],
      targetGroupId: 'g',
      targetGroupTabIndex: 0,
      targetOrderIndex: 0,
    },
  })
  const middleEntryCommand = resolvePreparedSidebarDragTargetCommand(transaction, {
    kind: 'pending-drop',
    pendingGroupDrop: {
      previewState: {
        direction: 'down',
        kind: 'insideGroup',
        sourceGroupId: null,
        targetGroupId: 'g',
        targetGroupTabIndex: 1,
        targetOrderIndex: 1,
      },
      sourceGroupId: null,
      tabId: 1,
      tabIds: [1],
      targetGroupId: 'g',
      targetGroupTabIndex: 1,
      targetOrderIndex: 1,
    },
  })

  assert.deepEqual(topEntryCommand?.runtimeCommand.targetLayout, {
    height: 34,
    top: 46,
  })
  assert.deepEqual(middleEntryCommand?.runtimeCommand.targetLayout, {
    height: 34,
    top: 84,
  })
  assert.equal(topEntryCommand?.runtimeCommand.groupBackgroundHeights.get('g'), '156px')
  assert.equal(middleEntryCommand?.runtimeCommand.groupBackgroundHeights.get('g'), '156px')
})

test('prepared sidebar drag transaction covers external group bottom exits', () => {
  const entries = [entry(1), entry(2), entry(3), entry(4), entry(5)]
  const groups = [group('g', [2, 3, 4])]
  const transaction = prepareSidebarDragTransaction({
    activeDrag: {
      draggedTabIds: [1],
      sourceGroupId: null,
    },
    baseLayout: layout(entries, groups),
    dragSourceGroupPlaceholder: null,
    entries,
    getEntryTabIds: (candidate) => candidate.leaves.map((leaf) => leaf.tabId),
    getTabId: (candidate) => candidate.tabId,
    hoverInsertionState: null,
    normalGroups: groups,
    pinningPreviewTabId: null,
    pinningPreviewTabIsGrouped: false,
    shouldUsePinnedPreviewPlaceholder: false,
    sourceGroupBelongsToNormalLayout: false,
    tabGroups: groups,
  })

  const command = resolvePreparedSidebarDragTargetCommand(transaction, {
    kind: 'pending-drop',
    pendingGroupDrop: {
      previewState: {
        direction: 'down',
        kind: 'exitingGroup',
        sourceGroupId: null,
        targetGroupId: 'g',
        targetGroupTabIndex: 3,
        targetOrderIndex: 3,
      },
      sourceGroupId: null,
      tabId: 1,
      tabIds: [1],
      targetGroupId: null,
      targetGroupTabIndex: null,
      targetOrderIndex: 3,
    },
  })

  assert.ok(command)
  assert.equal(command.runtimeCommand.groupBackgroundHeights.get('g'), '156px')
  assert.equal(transaction.targetTable.commands.has(sidebarDragTransactionTargetSignature({
    kind: 'pending-drop',
    pendingGroupDrop: {
      previewState: {
        direction: 'down',
        kind: 'exitingGroup',
        sourceGroupId: null,
        targetGroupId: 'g',
        targetGroupTabIndex: 3,
        targetOrderIndex: 3,
      },
      sourceGroupId: null,
      tabId: 1,
      tabIds: [1],
      targetGroupId: null,
      targetGroupTabIndex: null,
      targetOrderIndex: 3,
    },
  })), true)
})

test('prepared sidebar drag transaction does not expose source group background while exiting', () => {
  const entries = [entry(1), entry(2), entry(3)]
  const sourceGroup = group('g', [1, 2])
  const transaction = prepareSidebarDragTransaction({
    activeDrag: {
      draggedTabIds: [1],
      sourceGroupId: sourceGroup.id,
    },
    baseLayout: layout(entries, [sourceGroup]),
    dragSourceGroupPlaceholder: {
      draggedTabIds: [1],
      group: sourceGroup,
      tabOrderIndex: 0,
    },
    entries,
    getEntryTabIds: (candidate) => candidate.leaves.map((leaf) => leaf.tabId),
    getTabId: (candidate) => candidate.tabId,
    hoverInsertionState: null,
    normalGroups: [sourceGroup],
    pinningPreviewTabId: null,
    pinningPreviewTabIsGrouped: false,
    shouldUsePinnedPreviewPlaceholder: false,
    sourceGroupBelongsToNormalLayout: true,
    tabGroups: [sourceGroup],
  })

  const command = resolvePreparedSidebarDragTargetCommand(transaction, {
    kind: 'pending-drop',
    pendingGroupDrop: {
      previewState: {
        direction: 'down',
        kind: 'exitingGroup',
        sourceGroupId: sourceGroup.id,
        targetGroupId: sourceGroup.id,
        targetGroupTabIndex: 2,
        targetOrderIndex: 2,
      },
      sourceGroupId: sourceGroup.id,
      sourceGroupPlaceholderSide: 'before-dragged-tab',
      tabId: 1,
      tabIds: [1],
      targetGroupId: null,
      targetGroupTabIndex: null,
      targetOrderIndex: 2,
    },
  })

  assert.equal(command?.runtimeCommand.groupBackgroundHeights.get(sourceGroup.id), undefined)
})

test('prepared sidebar drag transaction projects pinned source entry into first normal group', () => {
  const pinnedEntry = entry(1)
  const normalEntries = [entry(2), entry(3)]
  const allEntries = [pinnedEntry, ...normalEntries]
  const groups = [group('g', [2, 3])]
  const transactionEntries = appendSidebarEntriesForMissingTabIds(
    normalEntries,
    allEntries,
    [1],
    (candidate) => candidate.leaves.map((leaf) => leaf.tabId),
  )

  assert.deepEqual(transactionEntries.map((candidate) => candidate.tabId), [2, 3, 1])

  const transaction = prepareSidebarDragTransaction({
    activeDrag: {
      draggedTabIds: [1],
      sourceGroupId: null,
    },
    baseLayout: layout(normalEntries, groups),
    dragSourceGroupPlaceholder: null,
    entries: transactionEntries,
    getEntryTabIds: (candidate) => candidate.leaves.map((leaf) => leaf.tabId),
    getTabId: (candidate) => candidate.tabId,
    hoverInsertionState: null,
    normalGroups: groups,
    pinningPreviewTabId: null,
    pinningPreviewTabIsGrouped: false,
    shouldUsePinnedPreviewPlaceholder: false,
    sourceGroupBelongsToNormalLayout: false,
    tabGroups: groups,
  })

  const command = resolvePreparedSidebarDragTargetCommand(transaction, {
    kind: 'pending-drop',
    pendingGroupDrop: {
      previewState: {
        direction: 'down',
        kind: 'insideGroup',
        sourceGroupId: null,
        targetGroupId: 'g',
        targetGroupTabIndex: 1,
        targetOrderIndex: 1,
      },
      sourceGroupId: null,
      tabId: 1,
      tabIds: [1],
      targetGroupId: 'g',
      targetGroupTabIndex: 1,
      targetOrderIndex: 1,
    },
  })

  assert.deepEqual(command?.runtimeCommand.targetLayout, {
    height: 34,
    top: 84,
  })
  assert.deepEqual(
    Array.from(command?.runtimeCommand.transforms.entries() ?? []),
    [
      ['group-tab:g:e3', 'translate3d(0, 38px, 0)'],
      ['group-spacer:g', 'translate3d(0, 38px, 0)'],
      [SIDEBAR_FOOTER_RUNTIME_ROW_KEY, 'translate3d(0, 38px, 0)'],
    ],
  )
})

test('prepared sidebar drag transaction covers source group exits with placeholder side variants', () => {
  const entries = [entry(1), entry(2), entry(3)]
  const sourceGroup = group('g', [1, 2])
  const groups = [sourceGroup]
  const transaction = prepareSidebarDragTransaction({
    activeDrag: {
      draggedTabIds: [1],
      sourceGroupId: 'g',
    },
    baseLayout: layout(entries, groups),
    dragSourceGroupPlaceholder: {
      draggedTabIds: [1],
      group: sourceGroup,
      tabOrderIndex: 0,
    },
    entries,
    getEntryTabIds: (candidate) => candidate.leaves.map((leaf) => leaf.tabId),
    getTabId: (candidate) => candidate.tabId,
    hoverInsertionState: null,
    normalGroups: groups,
    pinningPreviewTabId: null,
    pinningPreviewTabIsGrouped: false,
    shouldUsePinnedPreviewPlaceholder: false,
    sourceGroupBelongsToNormalLayout: true,
    tabGroups: groups,
  })

  for (const direction of ['down', 'up'] as const) {
    for (const sourceGroupPlaceholderSide of ['before-dragged-tab', 'after-dragged-tab'] as const) {
      assert.ok(resolvePreparedSidebarDragTargetCommand(transaction, {
        kind: 'pending-drop',
        pendingGroupDrop: {
          previewState: {
            direction,
            kind: 'exitingGroup',
            sourceGroupId: 'g',
            targetGroupId: 'g',
            targetGroupTabIndex: 0,
            targetOrderIndex: 2,
          },
          sourceGroupId: 'g',
          sourceGroupPlaceholderSide,
          tabId: 1,
          tabIds: [1],
          targetGroupId: null,
          targetGroupTabIndex: null,
          targetOrderIndex: 2,
        },
      }))
    }
  }
})

test('prepared sidebar drag transaction covers same-group reorder without moving outside rows', () => {
  const entries = [entry(0), entry(1), entry(2), entry(3), entry(4)]
  const groups = [group('g', [1, 2, 3])]
  const transaction = prepareSidebarDragTransaction({
    activeDrag: {
      draggedTabIds: [1],
      sourceGroupId: 'g',
    },
    baseLayout: layout(entries, groups),
    dragSourceGroupPlaceholder: null,
    entries,
    getEntryTabIds: (candidate) => candidate.leaves.map((leaf) => leaf.tabId),
    getTabId: (candidate) => candidate.tabId,
    hoverInsertionState: null,
    normalGroups: groups,
    pinningPreviewTabId: null,
    pinningPreviewTabIsGrouped: false,
    shouldUsePinnedPreviewPlaceholder: false,
    sourceGroupBelongsToNormalLayout: true,
    tabGroups: groups,
  })

  const middleCommand = resolvePreparedSidebarDragTargetCommand(transaction, {
    kind: 'pending-drop',
    pendingGroupDrop: {
      previewState: {
        direction: 'down',
        kind: 'insideGroup',
        sourceGroupId: 'g',
        targetGroupId: 'g',
        targetGroupTabIndex: 1,
        targetOrderIndex: 2,
      },
      sourceGroupId: 'g',
      tabId: 1,
      tabIds: [1],
      targetGroupId: 'g',
      targetGroupTabIndex: 1,
      targetOrderIndex: 2,
    },
  })
  const bottomCommand = resolvePreparedSidebarDragTargetCommand(transaction, {
    kind: 'pending-drop',
    pendingGroupDrop: {
      previewState: {
        direction: 'down',
        kind: 'insideGroup',
        sourceGroupId: 'g',
        targetGroupId: 'g',
        targetGroupTabIndex: 2,
        targetOrderIndex: 3,
      },
      sourceGroupId: 'g',
      tabId: 1,
      tabIds: [1],
      targetGroupId: 'g',
      targetGroupTabIndex: 2,
      targetOrderIndex: 3,
    },
  })

  assert.deepEqual(
    Array.from(middleCommand?.runtimeCommand.transforms.keys() ?? []),
    ['group-tab:g:e2'],
  )
  assert.deepEqual(
    Array.from(bottomCommand?.runtimeCommand.transforms.keys() ?? []),
    ['group-tab:g:e2', 'group-tab:g:e3'],
  )
})

test('prepared sidebar drag transaction projects pinned-target source vacancy but rejects structural targets', () => {
  const entries = [entry(1), entry(2), entry(3)]
  const pinnedGroup = { ...group('pinned', [2]), pinned: true }
  const collapsedGroup = { ...group('collapsed', [3]), collapsed: true }
  const transaction = prepareSidebarDragTransaction({
    activeDrag: {
      draggedTabIds: [1],
      sourceGroupId: null,
    },
    baseLayout: layout(entries, [collapsedGroup]),
    dragSourceGroupPlaceholder: null,
    entries,
    getEntryTabIds: (candidate) => candidate.leaves.map((leaf) => leaf.tabId),
    getTabId: (candidate) => candidate.tabId,
    hoverInsertionState: null,
    normalGroups: [collapsedGroup],
    pinningPreviewTabId: null,
    pinningPreviewTabIsGrouped: false,
    shouldUsePinnedPreviewPlaceholder: false,
    sourceGroupBelongsToNormalLayout: false,
    tabGroups: [pinnedGroup, collapsedGroup],
  })

  const pinnedSourceCommand = resolvePreparedSidebarDragTargetCommand(transaction, {
    kind: 'pending-drop',
    pendingGroupDrop: {
      previewState: {
        direction: 'down',
        kind: 'insideGroup',
        sourceGroupId: null,
        targetGroupId: 'pinned',
        targetGroupTabIndex: 0,
        targetOrderIndex: 0,
      },
      sourceGroupId: null,
      tabId: 1,
      tabIds: [1],
      targetGroupId: 'pinned',
      targetGroupTabIndex: 0,
      targetOrderIndex: 0,
    },
  })
  assert.ok(pinnedSourceCommand)
  assert.equal(pinnedSourceCommand.runtimeCommand.targetLayout, null)
  assert.equal(
    pinnedSourceCommand.runtimeCommand.transforms.get(SIDEBAR_FOOTER_RUNTIME_ROW_KEY),
    'translate3d(0, -38px, 0)',
  )
  assert.equal(resolvePreparedSidebarDragTargetCommand(transaction, {
    kind: 'pending-drop',
    pendingGroupDrop: {
      previewState: {
        direction: 'down',
        kind: 'insideGroup',
        sourceGroupId: null,
        targetGroupId: 'collapsed',
        targetGroupTabIndex: 0,
        targetOrderIndex: 1,
      },
      sourceGroupId: null,
      tabId: 1,
      tabIds: [1],
      targetGroupId: 'collapsed',
      targetGroupTabIndex: 0,
      targetOrderIndex: 1,
    },
  }), null)
})

test('runtime transform command application diffs writes and clears', () => {
  const rowA = fakeTransformElement()
  const rowB = fakeTransformElement()
  const rowC = fakeTransformElement()
  const rowElements = new Map<string, HTMLElement>([
    ['row-a', rowA],
    ['row-b', rowB],
    ['row-c', rowC],
  ])
  let activeTransforms = new Map<string, string>()

  activeTransforms = applySidebarRuntimeTransformCommandFrame({
    groupBackgroundHeights: new Map(),
    targetLayout: null,
    transforms: new Map([
      ['row-a', 'translate3d(0, 10px, 0)'],
      ['row-b', 'translate3d(0, 20px, 0)'],
    ]),
  }, rowElements, activeTransforms)
  assert.equal(rowA.style.transform, 'translate3d(0, 10px, 0)')
  assert.ok(rowA.style.setProperties.some(([name, value, priority]) =>
    name === 'transition' &&
    value.includes('transform 150ms') &&
    priority === 'important',
  ))
  assert.equal(rowB.style.transform, 'translate3d(0, 20px, 0)')

  activeTransforms = applySidebarRuntimeTransformCommandFrame({
    groupBackgroundHeights: new Map(),
    targetLayout: null,
    transforms: new Map([
      ['row-b', 'translate3d(0, 20px, 0)'],
      ['row-c', 'translate3d(0, 30px, 0)'],
    ]),
  }, rowElements, activeTransforms)
  assert.equal(rowA.style.transform, 'translate3d(0, 0px, 0)')
  assert.equal(rowB.style.transform, 'translate3d(0, 20px, 0)')
  assert.equal(rowC.style.transform, 'translate3d(0, 30px, 0)')
  assert.equal(rowB.style.setProperties.length, 2)

  clearSidebarRuntimeTransformCommandFrame(rowElements, activeTransforms)
  assert.equal(rowA.style.transform, undefined)
  assert.equal(rowB.style.transform, undefined)
  assert.equal(rowC.style.transform, undefined)
  assert.equal(activeTransforms.size, 0)

  activeTransforms = applySidebarRuntimeTransformCommandFrame({
    groupBackgroundHeights: new Map(),
    targetLayout: null,
    transforms: new Map([
      ['missing-row', 'translate3d(0, 40px, 0)'],
    ]),
  }, rowElements, activeTransforms)
  assert.equal(activeTransforms.has('missing-row'), false)
})

test('runtime transform commands can apply cross-section geometry atomically', () => {
  const row = fakeTransformElement()
  const rowElements = new Map<string, HTMLElement>([['row', row]])
  let activeTransforms = new Map<string, string>()

  activeTransforms = applySidebarRuntimeTransformCommandFrame({
    groupBackgroundHeights: new Map(),
    targetLayout: null,
    transforms: new Map([['row', 'translate3d(0, -38px, 0)']]),
  }, rowElements, activeTransforms, { animate: false })

  assert.equal(row.style.transform, 'translate3d(0, -38px, 0)')
  assert.ok(row.style.setProperties.some(([name, value, priority]) =>
    name === 'transition' && value === 'none' && priority === 'important',
  ))

  activeTransforms = applySidebarRuntimeTransformCommandFrame({
    groupBackgroundHeights: new Map(),
    targetLayout: null,
    transforms: new Map(),
  }, rowElements, activeTransforms, { animate: false })

  assert.equal(row.style.transform, undefined)
  assert.equal(activeTransforms.size, 0)
})

test('source placeholders and phantom rows participate in the same layout snapshot', () => {
  const result = layout(
    [entry(1), entry(3)],
    [],
    {
      hoverInsertionState: { insertionIndex: 1, slotSizePx: 40 },
      placeholder: {
        draggedTabIds: [2],
        group: group('g', [2]),
        tabOrderIndex: 1,
      },
    },
  )

  assert.deepEqual(snapshotRows(result.rows), [
    { groupId: null, height: 34, key: 'ungrouped-tab:e1', kind: 'ungrouped-tab', pending: false, tabId: 1, top: 8 },
    { groupId: null, height: 40, key: 'phantom', kind: 'phantom', pending: false, tabId: null, top: 46 },
    { groupId: 'g', height: 34, key: 'group-header:g', kind: 'group-header', pending: false, tabId: null, top: 90 },
    { groupId: null, height: 34, key: 'ungrouped-tab:e3', kind: 'ungrouped-tab', pending: false, tabId: 3, top: 128 },
  ])
})

test('simulation: pinned preview suppresses stale normal-list phantom gap', () => {
  const staleNormalHover: SidebarHoverInsertionState = {
    insertionIndex: 1,
    previewSessionId: 'local-drag-preview',
    slotSizePx: 34,
    tab: {
      active: false,
      favicon: '',
      tabId: 2,
      title: 'New Tab',
      url: 'about:blank',
    },
  }
  const unsuppressed = layout(
    [entry(3), entry(4)],
    [],
    { hoverInsertionState: staleNormalHover },
  )
  assert.deepEqual(snapshotRows(unsuppressed.rows), [
    { groupId: null, height: 34, key: 'ungrouped-tab:e3', kind: 'ungrouped-tab', pending: false, tabId: 3, top: 8 },
    { groupId: null, height: 34, key: 'phantom', kind: 'phantom', pending: false, tabId: null, top: 46 },
    { groupId: null, height: 34, key: 'ungrouped-tab:e4', kind: 'ungrouped-tab', pending: false, tabId: 4, top: 84 },
  ])

  const suppressed = layout(
    [entry(3), entry(4)],
    [],
    { hoverInsertionState: null },
  )

  assert.deepEqual(snapshotRows(suppressed.rows), [
    { groupId: null, height: 34, key: 'ungrouped-tab:e3', kind: 'ungrouped-tab', pending: false, tabId: 3, top: 8 },
    { groupId: null, height: 34, key: 'ungrouped-tab:e4', kind: 'ungrouped-tab', pending: false, tabId: 4, top: 46 },
  ])
})

test('simulation: standalone pinned preview removes the dragged normal row', () => {
  const previous = layout([entry(3), entry(4)], [])
  const visualEntries = filterSidebarEntriesForPinnedPreview(
    [entry(3), entry(4)],
    [3],
  )
  const next = layout(visualEntries, [])

  assert.deepEqual(snapshotRows(next.rows), [
    { groupId: null, height: 34, key: 'ungrouped-tab:e4', kind: 'ungrouped-tab', pending: false, tabId: 4, top: 8 },
  ])
  assert.equal(previous.totalHeight - next.totalHeight, 38)
})

test('simulation: last-tab source placeholder moves after the dragged slot at the source index', () => {
  const sourceGroup = group('g', [1])
  const pending = {
    sourceGroupId: sourceGroup.id,
    sourceGroupPlaceholderSide: 'after-dragged-tab' as const,
    tabId: 1,
    targetGroupId: null,
    targetGroupTabIndex: null,
    targetOrderIndex: 1,
  }
  const visualGroups = projectSidebarTabGroupsForPreview([sourceGroup], pending)
  const entries = [entry(0), entry(1), entry(2)]
  const slots = buildSidebarSlotsWithPlaceholder(
    entries,
    visualGroups,
    (candidate) => candidate.tabId,
    (candidate) => candidate.leaves.map((leaf) => leaf.tabId),
    {
      draggedTabIds: [1],
      group: sourceGroup,
      tabOrderIndex: 1,
    },
    'after-dragged-tab',
  )
  const sourceSlot = slots.find((slot) => slot.kind === 'group-title-slot' && slot.group.id === sourceGroup.id)

  assert.equal(visualGroups.some((candidate) => candidate.id === sourceGroup.id), false)
  assert.equal(slots[2]?.kind, 'group-title-slot')
  assert.ok(sourceSlot?.kind === 'group-title-slot')
  assert.deepEqual(sourceSlot.group.tabIds, [])
  assert.equal(sourceSlot.group.collapsed, false)

  const result = buildSidebarLayoutSnapshot({
    pendingGroupDrop: pending,
    slots,
  })
  assert.deepEqual(
    snapshotRows(result.rows).map((row) => row.key),
    [
      'ungrouped-tab:e0',
      'ungrouped-tab:e1',
      'group-header:g',
      'ungrouped-tab:e2',
    ],
  )

  const rects = new Map(
    slots.map((slot, index) => [
      slot,
      {
        bottom: index * 38 + 34,
        height: 34,
        top: index * 38,
      },
    ]),
  )
  const dropTarget = resolveSidebarSlotDropTarget(
    slots,
    [1],
    80,
    -12,
    (slot) => sidebarSlotTabIds(slot, (candidate) => candidate.leaves.map((leaf) => leaf.tabId)),
    (slot) => rects.get(slot) ?? null,
    {
      draggedSlotBoundaryOffsetPx: 10,
      groupTitleTopEntryInsetPx: -18,
    },
  )

  assert.deepEqual(dropTarget, {
    orderIndex: 1,
    targetGroup: { groupId: sourceGroup.id, tabIndex: 0 },
  })
})

test('simulation: downward last-tab source placeholder stays before the dragged slot at the source index', () => {
  const sourceGroup = group('g', [1])
  const pending = {
    sourceGroupId: sourceGroup.id,
    sourceGroupPlaceholderSide: 'before-dragged-tab' as const,
    tabId: 1,
    targetGroupId: null,
    targetGroupTabIndex: null,
    targetOrderIndex: 1,
  }
  const result = layout(
    [entry(0), entry(1), entry(2)],
    projectSidebarTabGroupsForPreview([sourceGroup], pending),
    {
      pendingGroupDrop: pending,
      placeholder: {
        draggedTabIds: [1],
        group: sourceGroup,
        tabOrderIndex: 1,
      },
      placeholderSide: 'before-dragged-tab',
    },
  )

  assert.deepEqual(
    snapshotRows(result.rows).map((row) => row.key),
    [
      'ungrouped-tab:e0',
      'group-header:g',
      'ungrouped-tab:e1',
      'ungrouped-tab:e2',
    ],
  )
})

test('simulation: last-tab source placeholder stays at its source position for later slots', () => {
  const sourceGroup = group('g', [1])
  const visualGroups = projectSidebarTabGroupsForPreview([sourceGroup], {
    sourceGroupId: sourceGroup.id,
    sourceGroupPlaceholderSide: 'before-dragged-tab',
    tabId: 1,
    targetGroupId: null,
    targetGroupTabIndex: null,
    targetOrderIndex: 2,
  })
  const result = layout(
    [entry(0), entry(2), entry(1)],
    visualGroups,
    {
      placeholder: {
        draggedTabIds: [1],
        group: sourceGroup,
        tabOrderIndex: 1,
      },
      placeholderSide: 'before-dragged-tab',
    },
  )

  assert.deepEqual(
    snapshotRows(result.rows).map((row) => row.key),
    [
      'ungrouped-tab:e0',
      'group-header:g',
      'ungrouped-tab:e2',
      'ungrouped-tab:e1',
    ],
  )
})

test('prepared sidebar geometry resolves collapsed group title dwell without DOM reads', () => {
  const slots = preparedSlots(
    [entry(1), entry(2), entry(3), entry(4)],
    [group('g', [2, 3], true)],
  )
  const geometry = buildPreparedSidebarDragGeometry({ normalSlots: slots })

  assert.equal(findPreparedCollapsedGroupTitleAtPointer(geometry.normalSlots, 42), 'g')
  assert.equal(geometry.tabIdToOrderIndex.get(1), 0)
  assert.equal(geometry.tabIdToOrderIndex.get(2), 1)
  assert.equal(geometry.tabIdToOrderIndex.get(3), 2)
  assert.equal(geometry.tabIdToOrderIndex.get(4), 3)

  const quickHover = resolvePreparedSidebarSlotDropTarget({
    bottomExitBufferPx: -12,
    draggedSlotBoundaryOffsetPx: 10,
    draggedTabIds: [1],
    groupTitleTopEntryInsetPx: -18,
    pointerClientY: 42,
    slots: geometry.normalSlots,
  })
  assert.deepEqual(quickHover, {
    orderIndex: 0,
    targetGroup: null,
  })

  const dwelledHover = resolvePreparedSidebarSlotDropTarget({
    allowedCollapsedGroupId: 'g',
    bottomExitBufferPx: -12,
    draggedSlotBoundaryOffsetPx: 10,
    draggedTabIds: [1],
    groupTitleTopEntryInsetPx: -18,
    pointerClientY: 42,
    slots: geometry.normalSlots,
  })
  assert.deepEqual(dwelledHover, {
    orderIndex: 0,
    targetGroup: { groupId: 'g', tabIndex: 0 },
  })
})

test('prepared sidebar block resolver moves group headers by arithmetic only', () => {
  const groupRect: PreparedSidebarGroupRect = {
    bottom: 148,
    height: 110,
    left: 0,
    right: 280,
    tabsY: 76,
    top: 38,
    width: 280,
    x: 0,
    y: 38,
  }
  const blockItems: PreparedSidebarBlockItem[] = [
    {
      id: 'slot:e1',
      kind: 'tab-slot',
      orderMidpointY: 17,
      orderSize: 1,
      reverseReleaseMode: 'source',
      rect: { bottom: 34, height: 34, left: 0, right: 280, top: 0, width: 280, x: 0, y: 0 },
      tabIds: [1],
    },
    {
      id: 'group:g',
      kind: 'group',
      orderMidpointY: 93,
      orderSize: 2,
      reverseReleaseMode: 'source',
      rect: groupRect,
      tabIds: [2, 3],
    },
    {
      id: 'slot:e4',
      kind: 'tab-slot',
      orderMidpointY: 169,
      orderSize: 1,
      reverseReleaseMode: 'source',
      rect: { bottom: 186, height: 34, left: 0, right: 280, top: 152, width: 280, x: 0, y: 152 },
      tabIds: [4],
    },
  ]

  assert.equal(
    resolvePreparedSidebarBlockTargetIndex({
      blockItems,
      direction: 'down',
      draggedBounds: { bottom: 180, top: 70 },
      draggedItemId: 'group:g',
    }),
    2,
  )
  assert.equal(
    resolvePreparedSidebarBlockTargetIndex({
      blockItems,
      direction: 'up',
      draggedBounds: { bottom: 100, top: 10 },
      draggedItemId: 'group:g',
    }),
    0,
  )

  assert.equal(
    resolvePreparedSidebarBlockTargetIndex({
      blockItems,
      direction: 'up',
      draggedBounds: { bottom: 260, top: 190 },
      draggedItemId: 'group:g',
    }),
    2,
    'upward block drags should stay at the source-side position until crossing a midpoint',
  )
})

test('prepared sidebar block resolver uses visual edges for open one-slot groups', () => {
  const topBlockItems: PreparedSidebarBlockItem[] = [
    {
      id: 'slot:e1',
      kind: 'tab-slot',
      orderMidpointY: 66,
      orderSize: 1,
      reverseReleaseMode: 'source',
      rect: { bottom: 83, height: 34, left: 0, right: 280, top: 49, width: 280, x: 0, y: 49 },
      tabIds: [1],
    },
    {
      id: 'group:chat',
      kind: 'group',
      orderMidpointY: 142,
      orderSize: 1,
      reverseReleaseMode: 'source',
      rect: { bottom: 159, height: 72, left: 0, right: 280, top: 87, width: 280, x: 0, y: 87 },
      tabIds: [2],
    },
    {
      id: 'group:empty',
      kind: 'empty-folder-group',
      orderMidpointY: 226,
      orderSize: 1,
      reverseReleaseMode: 'adjacent',
      rect: { bottom: 243, height: 72, left: 0, right: 280, top: 171, width: 280, x: 0, y: 171 },
      tabIds: [],
    },
    {
      id: 'slot:e3',
      kind: 'tab-slot',
      orderMidpointY: 272,
      orderSize: 1,
      reverseReleaseMode: 'source',
      rect: { bottom: 289, height: 34, left: 0, right: 280, top: 255, width: 280, x: 0, y: 255 },
      tabIds: [3],
    },
  ]

  assert.equal(
    resolvePreparedSidebarBlockTargetIndex({
      blockItems: topBlockItems,
      direction: 'down',
      draggedBounds: { bottom: 206, top: 134 },
      draggedItemId: 'group:chat',
    }),
    1,
    'the group should stay above the empty group until its bottom edge crosses the empty group midpoint',
  )
  assert.equal(
    resolvePreparedSidebarBlockTargetIndex({
      blockItems: topBlockItems,
      direction: 'down',
      draggedBounds: { bottom: 208, top: 136 },
      draggedItemId: 'group:chat',
    }),
    2,
  )

  const lowerBlockItems: PreparedSidebarBlockItem[] = [
    topBlockItems[0],
    topBlockItems[2],
    {
      id: 'group:chat',
      kind: 'group',
      orderMidpointY: 310,
      orderSize: 1,
      reverseReleaseMode: 'source',
      rect: { bottom: 327, height: 72, left: 0, right: 280, top: 255, width: 280, x: 0, y: 255 },
      tabIds: [2],
    },
    {
      id: 'slot:e3',
      kind: 'tab-slot',
      orderMidpointY: 356,
      orderSize: 1,
      reverseReleaseMode: 'source',
      rect: { bottom: 373, height: 34, left: 0, right: 280, top: 339, width: 280, x: 0, y: 339 },
      tabIds: [3],
    },
  ]

  assert.equal(
    resolvePreparedSidebarBlockTargetIndex({
      blockItems: lowerBlockItems,
      direction: 'up',
      draggedBounds: { bottom: 281, top: 209 },
      draggedItemId: 'group:chat',
    }),
    2,
    'the group should stay below the empty group until its top edge crosses the empty group midpoint',
  )
  assert.equal(
    resolvePreparedSidebarBlockTargetIndex({
      blockItems: lowerBlockItems,
      direction: 'up',
      draggedBounds: { bottom: 277, top: 205 },
      draggedItemId: 'group:chat',
    }),
    1,
  )
})

test('prepared sidebar block resolver uses group visual edges around tabs', () => {
  const blockItems: PreparedSidebarBlockItem[] = [
    {
      id: 'group:chat',
      kind: 'group',
      orderMidpointY: 142,
      orderSize: 1,
      reverseReleaseMode: 'source',
      rect: { bottom: 159, height: 72, left: 0, right: 280, top: 87, width: 280, x: 0, y: 87 },
      tabIds: [1],
    },
    {
      id: 'slot:e2',
      kind: 'tab-slot',
      orderMidpointY: 188,
      orderSize: 1,
      reverseReleaseMode: 'source',
      rect: { bottom: 205, height: 34, left: 0, right: 280, top: 171, width: 280, x: 0, y: 171 },
      tabIds: [2],
    },
  ]

  assert.equal(
    resolvePreparedSidebarBlockTargetIndex({
      blockItems,
      direction: 'down',
      draggedBounds: { bottom: 187, top: 115 },
      draggedItemId: 'group:chat',
    }),
    0,
    'downward group drags should stay above a tab until the group bottom edge crosses the tab midpoint',
  )

  assert.equal(
    resolvePreparedSidebarBlockTargetIndex({
      blockItems,
      direction: 'down',
      draggedBounds: { bottom: 189, top: 117 },
      draggedItemId: 'group:chat',
    }),
    1,
  )

  assert.equal(
    resolvePreparedSidebarBlockTargetIndex({
      blockItems: [blockItems[1], blockItems[0]],
      direction: 'up',
      draggedBounds: { bottom: 262, top: 190 },
      draggedItemId: 'group:chat',
    }),
    1,
    'upward group drags should stay below a tab until the group top edge crosses the tab midpoint',
  )
  assert.deepEqual(
    resolvePreparedSidebarBlockDragComparison({
      blockItems: [blockItems[1], blockItems[0]],
      direction: 'up',
      draggedBounds: { bottom: 262, top: 190 },
      draggedItemId: 'group:chat',
    }),
    {
      draggedComparisonY: 190,
      draggedLeadingEdgeY: 190,
      draggedOrderMidpointY: 245,
      draggedUsesOrderMidpoint: false,
    },
    'group hysteresis should use the same edge coordinate as target resolution',
  )

  assert.equal(
    resolvePreparedSidebarBlockTargetIndex({
      blockItems: [blockItems[1], blockItems[0]],
      direction: 'up',
      draggedBounds: { bottom: 259, top: 187 },
      draggedItemId: 'group:chat',
    }),
    0,
  )
})

test('prepared sidebar block resolver uses fallback dragged group geometry when source is outside the block list', () => {
  const normalBlockItems: PreparedSidebarBlockItem[] = [
    {
      id: 'slot:top-1',
      kind: 'tab-slot',
      orderMidpointY: 66,
      orderSize: 1,
      reverseReleaseMode: 'source',
      rect: { bottom: 83, height: 34, left: 0, right: 280, top: 49, width: 280, x: 0, y: 49 },
      tabIds: [1],
    },
    {
      id: 'slot:top-2',
      kind: 'tab-slot',
      orderMidpointY: 104,
      orderSize: 1,
      reverseReleaseMode: 'source',
      rect: { bottom: 121, height: 34, left: 0, right: 280, top: 87, width: 280, x: 0, y: 87 },
      tabIds: [2],
    },
    {
      id: 'slot:below',
      kind: 'tab-slot',
      orderMidpointY: 226,
      orderSize: 1,
      reverseReleaseMode: 'source',
      rect: { bottom: 243, height: 34, left: 0, right: 280, top: 209, width: 280, x: 0, y: 209 },
      tabIds: [3],
    },
  ]
  const fallbackDraggedItem: PreparedSidebarBlockItem = {
    id: 'group:empty',
    kind: 'empty-folder-group',
    orderMidpointY: 180,
    orderSize: 1,
    reverseReleaseMode: 'adjacent',
    rect: { bottom: 197, height: 72, left: 0, right: 280, top: 125, width: 280, x: 0, y: 125 },
    tabIds: [],
  }

  assert.deepEqual(
    resolvePreparedSidebarBlockDragComparison({
      blockItems: normalBlockItems,
      direction: 'up',
      draggedBounds: { bottom: 209.26, top: 137.26 },
      fallbackDraggedItem,
      draggedItemId: 'group:empty',
    }),
    {
      draggedComparisonY: 137.26,
      draggedLeadingEdgeY: 137.26,
      draggedOrderMidpointY: 192.26,
      draggedUsesOrderMidpoint: false,
    },
  )
  assert.equal(
    resolvePreparedSidebarBlockTargetIndex({
      blockItems: normalBlockItems,
      direction: 'down',
      draggedBounds: { bottom: 209.72, top: 137.72 },
      fallbackDraggedItem,
      draggedItemId: 'group:empty',
    }),
    2,
  )
  assert.equal(
    resolvePreparedSidebarBlockTargetIndex({
      blockItems: normalBlockItems,
      direction: 'up',
      draggedBounds: { bottom: 209.26, top: 137.26 },
      fallbackDraggedItem,
      draggedItemId: 'group:empty',
    }),
    2,
    'flipping direction around the two top tabs should not switch to the leading edge and jump to the top',
  )
  assert.equal(
    resolvePreparedSidebarBlockTargetIndex({
      blockItems: normalBlockItems,
      direction: 'up',
      draggedBounds: { bottom: 162, top: 90 },
      fallbackDraggedItem,
      draggedItemId: 'group:empty',
    }),
    1,
    'the group should move above the second top tab once its top edge crosses that tab midpoint',
  )
  assert.equal(
    resolvePreparedSidebarBlockTargetIndex({
      blockItems: normalBlockItems,
      direction: 'up',
      draggedBounds: { bottom: 132, top: 60 },
      fallbackDraggedItem,
      draggedItemId: 'group:empty',
    }),
    0,
    'the group should move above the first top tab once its top edge crosses that tab midpoint',
  )
})

test('prepared sidebar block resolver uses empty group edge when dragging down first', () => {
  const blockItems: PreparedSidebarBlockItem[] = [
    {
      id: 'slot:top',
      kind: 'tab-slot',
      orderMidpointY: 66,
      orderSize: 1,
      reverseReleaseMode: 'source',
      rect: { bottom: 83, height: 34, left: 0, right: 280, top: 49, width: 280, x: 0, y: 49 },
      tabIds: [1],
    },
    {
      id: 'group:empty',
      kind: 'empty-folder-group',
      orderMidpointY: 142,
      orderSize: 1,
      reverseReleaseMode: 'adjacent',
      rect: { bottom: 159, height: 72, left: 0, right: 280, top: 87, width: 280, x: 0, y: 87 },
      tabIds: [],
    },
    {
      id: 'slot:below',
      kind: 'tab-slot',
      orderMidpointY: 188,
      orderSize: 1,
      reverseReleaseMode: 'source',
      rect: { bottom: 205, height: 34, left: 0, right: 280, top: 171, width: 280, x: 0, y: 171 },
      tabIds: [2],
    },
  ]

  assert.equal(
    resolvePreparedSidebarBlockTargetIndex({
      blockItems,
      direction: 'down',
      draggedBounds: { bottom: 187, top: 115 },
      draggedItemId: 'group:empty',
    }),
    1,
    'the empty group should stay at source until its bottom edge crosses the next tab midpoint',
  )
  assert.equal(
    resolvePreparedSidebarBlockTargetIndex({
      blockItems,
      direction: 'down',
      draggedBounds: { bottom: 189, top: 117 },
      draggedItemId: 'group:empty',
    }),
    2,
  )
  assert.deepEqual(
    resolvePreparedSidebarBlockDragComparison({
      blockItems,
      direction: 'down',
      draggedBounds: { bottom: 189, top: 117 },
      draggedItemId: 'group:empty',
    }),
    {
      draggedComparisonY: 189,
      draggedLeadingEdgeY: 189,
      draggedOrderMidpointY: 172,
      draggedUsesOrderMidpoint: false,
    },
    'empty groups should use the same visual edge coordinate as one-tab groups',
  )
})

test('block reorder preview projects grouped entries without mutating manager order', () => {
  const entries = [entry(1), entry(2), entry(3), entry(4)]
  const projectedEntries = projectSidebarEntriesForBlockReorderPreview(
    entries,
    {
      draggedItemId: 'group:g',
      draggedTabIds: [2, 3],
      targetOrderIndex: 0,
    },
    (candidate) => candidate.leaves.map((leaf) => leaf.tabId),
  )

  assert.deepEqual(projectedEntries.map((candidate) => candidate.tabId), [2, 3, 1, 4])
  assert.deepEqual(entries.map((candidate) => candidate.tabId), [1, 2, 3, 4])
})
