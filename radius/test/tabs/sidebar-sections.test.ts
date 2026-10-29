import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildSidebarGroupSectionMap,
  buildSidebarSectionsModel,
  resolveSidebarPinnedGroupBoundaryTop,
  resolveSidebarSectionHeaderChromeHeight,
  sidebarProjectSectionIdForRootPath,
  shouldEnterSidebarPinnedGroupSectionByDirectionalEdge,
  shouldExitSidebarPinnedGroupSectionByDirectionalEdge,
} from '../../src/renderer/features/tabs/lib/sidebar-sections.ts'

test('sidebar sections hide the pinned group boundary when the section is empty and idle', () => {
  const sections = buildSidebarSectionsModel({
    groupDragPreviewActive: false,
    normalRowsLength: 4,
    pendingDropTargetsPinnedGroup: false,
    pinnedGroupHeight: 0,
    pinnedGroupRowsLength: 0,
    pinnedGroupSectionMounted: false,
  })

  assert.deepEqual(sections.pinnedTabGroups, {
    collapsed: false,
    chromeHeight: 0,
    contentVisible: false,
    empty: true,
    height: 0,
    id: 'pinned-tab-groups',
    mounted: false,
    rowCount: 0,
    title: null,
    titleVisible: false,
  })
  assert.equal(sections.pinnedGroupBoundary.state, 'hidden')
  assert.equal(sections.pinnedGroupBoundary.motionKey, 'section-boundary:pinned-tab-groups:normal-tabs')
  assert.equal(sections.pinnedGroupBoundary.top, 0)
  assert.equal(sections.pinnedGroupBoundary.visible, false)
})

test('sidebar sections expose a preview boundary while a group crosses into pinned groups', () => {
  const sections = buildSidebarSectionsModel({
    groupDragPreviewActive: true,
    normalRowsLength: 5,
    pendingDropTargetsPinnedGroup: false,
    pinnedGroupHeight: 88,
    pinnedGroupRowsLength: 3,
    pinnedGroupSectionMounted: true,
  })

  assert.equal(sections.pinnedTabGroups.empty, false)
  assert.equal(sections.pinnedTabGroups.height, 88)
  assert.equal(sections.pinnedGroupBoundary.from, 'pinned-tab-groups')
  assert.equal(sections.pinnedGroupBoundary.to, 'normal-tabs')
  assert.equal(sections.pinnedGroupBoundary.state, 'preview')
  assert.equal(sections.pinnedGroupBoundary.previewActive, true)
  assert.equal(sections.pinnedGroupBoundary.top, 88)
  assert.equal(sections.pinnedGroupBoundary.visible, true)
})

test('sidebar sections do not show aggregate pinned group header chrome', () => {
  const headerChromeHeight = resolveSidebarSectionHeaderChromeHeight({
    contentVisible: true,
    headerVisible: true,
  })
  const sections = buildSidebarSectionsModel({
    groupDragPreviewActive: false,
    normalRowsLength: 5,
    pendingDropTargetsPinnedGroup: false,
    pinnedGroupHeight: 88,
    pinnedGroupRowsLength: 3,
    pinnedGroupSectionMounted: true,
    pinnedGroupTitle: 'Projects',
  })

  assert.equal(headerChromeHeight, 38)
  assert.equal(sections.pinnedTabGroups.chromeHeight, 0)
  assert.equal(sections.pinnedTabGroups.contentVisible, true)
  assert.equal(sections.pinnedTabGroups.height, 88)
  assert.equal(sections.pinnedTabGroups.title, 'Projects')
  assert.equal(sections.pinnedTabGroups.titleVisible, false)
  assert.equal(sections.pinnedGroupBoundary.top, 88)
})

test('sidebar sections collapse pinned project groups from the aggregate header', () => {
  const headerChromeHeight = resolveSidebarSectionHeaderChromeHeight({
    contentVisible: false,
    headerVisible: true,
  })
  const sections = buildSidebarSectionsModel({
    groupDragPreviewActive: false,
    normalRowsLength: 5,
    pendingDropTargetsPinnedGroup: false,
    pinnedGroupCollapsed: true,
    pinnedGroupHeight: 88,
    pinnedGroupRowsLength: 3,
    pinnedGroupSectionMounted: true,
    pinnedGroupTitle: 'Projects',
  })

  assert.equal(headerChromeHeight, 42)
  assert.equal(sections.pinnedTabGroups.collapsed, true)
  assert.equal(sections.pinnedTabGroups.chromeHeight, 0)
  assert.equal(sections.pinnedTabGroups.contentVisible, false)
  assert.equal(sections.pinnedTabGroups.height, 0)
  assert.equal(sections.pinnedTabGroups.titleVisible, false)
  assert.equal(sections.pinnedGroupBoundary.top, 0)
})

test('sidebar sections include the Projects empty row in the lower boundary', () => {
  const sections = buildSidebarSectionsModel({
    groupDragPreviewActive: false,
    normalRowsLength: 5,
    pendingDropTargetsPinnedGroup: false,
    pinnedGroupEmptyStateVisible: true,
    pinnedGroupHeight: 42,
    pinnedGroupRowsLength: 0,
    pinnedGroupSectionMounted: true,
  })

  assert.equal(sections.pinnedTabGroups.empty, true)
  assert.equal(sections.pinnedTabGroups.contentVisible, true)
  assert.equal(sections.pinnedTabGroups.height, 42)
  assert.equal(sections.pinnedGroupBoundary.top, 42)
  assert.equal(sections.pinnedGroupBoundary.visible, true)
})

test('sidebar Projects empty row can collapse behind the aggregate header', () => {
  const sections = buildSidebarSectionsModel({
    groupDragPreviewActive: false,
    normalRowsLength: 5,
    pendingDropTargetsPinnedGroup: false,
    pinnedGroupCollapsed: true,
    pinnedGroupEmptyStateVisible: true,
    pinnedGroupHeight: 0,
    pinnedGroupRowsLength: 0,
    pinnedGroupSectionMounted: true,
  })

  assert.equal(sections.pinnedTabGroups.collapsed, true)
  assert.equal(sections.pinnedTabGroups.empty, true)
  assert.equal(sections.pinnedTabGroups.contentVisible, false)
  assert.equal(sections.pinnedTabGroups.height, 0)
  assert.equal(sections.pinnedGroupBoundary.top, 0)
  assert.equal(sections.pinnedGroupBoundary.visible, true)
})

test('sidebar sections hide pinned group titles when no rows render', () => {
  const sections = buildSidebarSectionsModel({
    groupDragPreviewActive: false,
    normalRowsLength: 5,
    pendingDropTargetsPinnedGroup: false,
    pinnedGroupHeight: 0,
    pinnedGroupRowsLength: 0,
    pinnedGroupSectionMounted: true,
    pinnedGroupTitle: 'Projects',
  })

  assert.equal(sections.pinnedTabGroups.chromeHeight, 0)
  assert.equal(sections.pinnedTabGroups.contentVisible, false)
  assert.equal(sections.pinnedTabGroups.height, 0)
  assert.equal(sections.pinnedTabGroups.title, 'Projects')
  assert.equal(sections.pinnedTabGroups.titleVisible, false)
  assert.equal(sections.pinnedGroupBoundary.top, 0)
})

test('sidebar project section map groups worktrees under their source project', () => {
  const rootPath = '/Users/dev/inspector/inspector-monorepo'
  const worktreePath = '/Users/dev/.codex/worktrees/21c6/inspector-monorepo'
  const sectionId = sidebarProjectSectionIdForRootPath(rootPath)
  const sectionByGroupId = buildSidebarGroupSectionMap({
    collapsedSectionIds: new Set([sectionId]),
    groups: [
      {
        id: 'group-root',
        kind: 'project-chat',
        name: 'Inspector',
        projectId: `project:${encodeURIComponent(rootPath)}`,
        tabIds: [1],
      },
      {
        id: 'group-worktree',
        kind: 'project-chat',
        name: '21c6',
        projectId: `project:${encodeURIComponent(worktreePath)}`,
        tabIds: [2, 3],
      },
    ],
    projectsById: {
      [`project:${encodeURIComponent(rootPath)}`]: {
        id: `project:${encodeURIComponent(rootPath)}`,
        label: 'Inspector',
        rootPath,
      },
      [`project:${encodeURIComponent(worktreePath)}`]: {
        id: `project:${encodeURIComponent(worktreePath)}`,
        kind: 'worktree',
        label: '21c6',
        rootPath: worktreePath,
        sourceProjectPath: rootPath,
      },
    },
  })

  assert.equal(sectionByGroupId.get('group-root')?.id, sectionId)
  assert.equal(sectionByGroupId.get('group-worktree')?.id, sectionId)
  assert.equal(sectionByGroupId.get('group-root')?.title, 'Inspector')
  assert.equal(sectionByGroupId.get('group-worktree')?.collapsed, true)
  assert.deepEqual(sectionByGroupId.get('group-root')?.groupIds, ['group-root', 'group-worktree'])
  assert.deepEqual(sectionByGroupId.get('group-root')?.tabIds, [1, 2, 3])
})

test('worktrees created from other worktrees share the original project space', () => {
  const id = (path: string) => `project:${encodeURIComponent(path)}`
  const projects = [
    { id: id('/repo'), rootPath: '/repo', label: 'Repo', kind: 'project' as const },
    { id: id('/wt/parent'), rootPath: '/wt/parent', kind: 'worktree' as const, sourceProjectPath: '/repo/' },
    { id: id('/wt/child'), rootPath: '/wt/child', kind: 'worktree' as const, sourceProjectPath: '/wt/parent' },
    { id: id('/wt/sibling'), rootPath: '/wt/sibling', kind: 'worktree' as const, sourceProjectPath: '/repo' },
    { id: id('/other/repo'), rootPath: '/other/repo', label: 'Repo', kind: 'project' as const },
  ]
  // The parent worktree has no open group, but its persisted identity remains.
  const groups = [projects[0], projects[4], projects[2], projects[3]].map((project, index) => ({
    id: `group-${index}`, kind: 'project-chat', name: project.rootPath,
    projectId: project.id, tabIds: [index + 1],
  }))
  const sections = buildSidebarGroupSectionMap({ groups,
    projectsById: Object.fromEntries(projects.map(project => [project.id, project])),
  })
  assert.deepEqual(sections.get('group-0')?.groupIds, ['group-0', 'group-2', 'group-3'])
  assert.equal(sections.get('group-2')?.rootPath, '/repo')
  assert.equal(sections.get('group-2')?.title, 'Repo')
  assert.notEqual(sections.get('group-1')?.id, sections.get('group-0')?.id,
    'unrelated projects with identical labels must stay separate')
})

test('invalid cyclic worktree ancestry does not hang sidebar rendering', () => {
  const sections = buildSidebarGroupSectionMap({
    groups: [{ id: 'a', kind: 'project-chat', name: 'A', projectId: 'project:%2Fa', tabIds: [] }],
    projectsById: {
      'project:%2Fa': { id: 'project:%2Fa', rootPath: '/a', kind: 'worktree', sourceProjectPath: '/b' },
      'project:%2Fb': { id: 'project:%2Fb', rootPath: '/b', kind: 'worktree', sourceProjectPath: '/a' },
    },
  })
  assert.equal(sections.get('a')?.rootPath, '/a')
})

test('sidebar sections prioritize pending-drop boundary state over passive visibility', () => {
  const sections = buildSidebarSectionsModel({
    groupDragPreviewActive: false,
    normalRowsLength: 5,
    pendingDropTargetsPinnedGroup: true,
    pinnedGroupHeight: 88,
    pinnedGroupRowsLength: 3,
    pinnedGroupSectionMounted: true,
  })

  assert.equal(sections.pinnedGroupBoundary.state, 'pending-drop')
  assert.equal(sections.pinnedGroupBoundary.pendingDropActive, true)
  assert.equal(sections.pinnedGroupBoundary.top, 88)
  assert.equal(sections.pinnedGroupBoundary.visible, true)
})

test('sidebar sections keep committed pinned groups behind an idle visible boundary', () => {
  const sections = buildSidebarSectionsModel({
    groupDragPreviewActive: false,
    normalRowsLength: 5,
    pendingDropTargetsPinnedGroup: false,
    pinnedGroupHeight: 88,
    pinnedGroupRowsLength: 3,
    pinnedGroupSectionMounted: true,
  })

  assert.equal(sections.pinnedGroupBoundary.state, 'idle')
  assert.equal(sections.pinnedGroupBoundary.previewActive, false)
  assert.equal(sections.pinnedGroupBoundary.top, 88)
  assert.equal(sections.pinnedGroupBoundary.visible, true)
})

test('pinned group boundary top collapses to the section origin when no rows render', () => {
  assert.equal(
    resolveSidebarPinnedGroupBoundaryTop({ pinnedGroupHeight: 88, pinnedGroupRowsLength: 0 }),
    0,
  )
  assert.equal(
    resolveSidebarPinnedGroupBoundaryTop({ pinnedGroupHeight: 88, pinnedGroupRowsLength: 3 }),
    88,
  )
})

test('pinned group section enter requires upward motion past the base boundary', () => {
  const baseBoundaryY = 136

  // Top edge just crossed the boundary: the group starts overlapping the
  // section, so the divider previews immediately.
  assert.equal(
    shouldEnterSidebarPinnedGroupSectionByDirectionalEdge(
      { active: false, direction: 'up', draggedBounds: { bottom: 207.5, top: 135.5 } },
      baseBoundaryY,
    ),
    true,
  )
  // Top edge has not crossed the boundary yet.
  assert.equal(
    shouldEnterSidebarPinnedGroupSectionByDirectionalEdge(
      { active: false, direction: 'up', draggedBounds: { bottom: 208.5, top: 136.5 } },
      baseBoundaryY,
    ),
    false,
  )
  // Downward motion never enters, even above the boundary.
  assert.equal(
    shouldEnterSidebarPinnedGroupSectionByDirectionalEdge(
      { active: false, direction: 'down', draggedBounds: { bottom: 120, top: 48 } },
      baseBoundaryY,
    ),
    false,
  )
  // Already active previews never re-enter.
  assert.equal(
    shouldEnterSidebarPinnedGroupSectionByDirectionalEdge(
      { active: true, direction: 'up', draggedBounds: { bottom: 120, top: 48 } },
      baseBoundaryY,
    ),
    false,
  )
  assert.equal(
    shouldEnterSidebarPinnedGroupSectionByDirectionalEdge(
      { active: false, direction: 'up', draggedBounds: { bottom: 120, top: 48 } },
      null,
    ),
    false,
  )
})

test('pinned group section exit requires downward motion past the current boundary', () => {
  const currentBoundaryY = 232

  assert.equal(
    shouldExitSidebarPinnedGroupSectionByDirectionalEdge(
      { active: true, direction: 'down', draggedBounds: { bottom: 232.5, top: 160.5 } },
      currentBoundaryY,
    ),
    true,
  )
  assert.equal(
    shouldExitSidebarPinnedGroupSectionByDirectionalEdge(
      { active: true, direction: 'down', draggedBounds: { bottom: 231.5, top: 159.5 } },
      currentBoundaryY,
    ),
    false,
  )
  // Upward motion never exits, even below the boundary.
  assert.equal(
    shouldExitSidebarPinnedGroupSectionByDirectionalEdge(
      { active: true, direction: 'up', draggedBounds: { bottom: 240, top: 168 } },
      currentBoundaryY,
    ),
    false,
  )
  assert.equal(
    shouldExitSidebarPinnedGroupSectionByDirectionalEdge(
      { active: false, direction: 'down', draggedBounds: { bottom: 240, top: 168 } },
      currentBoundaryY,
    ),
    false,
  )
})

test('pinned group section enter and exit boundaries are mutually consistent', () => {
  // Repro geometry from /tmp/radius-drag-debug.ndjson: base boundary at the
  // scroll content top (empty base section), preview boundary ~88px lower.
  const baseBoundaryY = 40
  const currentBoundaryYWithPreview = 128
  const enteredBounds = { bottom: 111.5, top: 39.5 }

  assert.equal(
    shouldEnterSidebarPinnedGroupSectionByDirectionalEdge(
      { active: false, direction: 'up', draggedBounds: enteredBounds },
      baseBoundaryY,
    ),
    true,
  )
  // Immediately after entering, the same bounds must not trigger an exit
  // against the post-preview boundary — this is the oscillation guard.
  assert.equal(
    shouldExitSidebarPinnedGroupSectionByDirectionalEdge(
      { active: true, direction: 'down', draggedBounds: enteredBounds },
      currentBoundaryYWithPreview,
    ),
    false,
  )

  const exitedBounds = { bottom: 136.5, top: 64.5 }
  assert.equal(
    shouldExitSidebarPinnedGroupSectionByDirectionalEdge(
      { active: true, direction: 'down', draggedBounds: exitedBounds },
      currentBoundaryYWithPreview,
    ),
    true,
  )
  // Immediately after exiting, the same bounds must not re-enter against
  // the collapsed base boundary.
  assert.equal(
    shouldEnterSidebarPinnedGroupSectionByDirectionalEdge(
      { active: false, direction: 'up', draggedBounds: exitedBounds },
      baseBoundaryY,
    ),
    false,
  )
})
