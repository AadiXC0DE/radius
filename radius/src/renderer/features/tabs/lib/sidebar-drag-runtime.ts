import type { TabGroup } from '../groups/tab-groups.ts'
import type {
  SidebarDragPreparedLookup,
  SidebarGroupBoundary,
} from './sidebar-drag-model.ts'

export type PreparedSidebarDragRuntime = SidebarDragPreparedLookup & {
  draggedTabIdsRef: readonly number[]
  groupBoundariesScratch: Map<string, SidebarGroupBoundary>
  normalFrameTabIds: readonly number[]
  pinnedGroupIdSet: ReadonlySet<string>
  pinnedGroupTabIdSet: ReadonlySet<number>
  tabGroupsRef: readonly TabGroup[]
  tabsRef: readonly { tabId: number }[]
}

export type SidebarDragRuntimeSession = {
  draggedTabIds: readonly number[]
  preparedDragRuntime: PreparedSidebarDragRuntime | null
}

export function prepareSidebarDragRuntime(input: {
  draggedTabIds: readonly number[]
  tabGroups: readonly TabGroup[]
  tabs: readonly { tabId: number }[]
}): PreparedSidebarDragRuntime {
  const draggedTabIdSet = new Set(input.draggedTabIds)
  const groupById = new Map<string, TabGroup>()
  const groupTabIdSetByGroupId = new Map<string, ReadonlySet<number>>()
  const pinnedGroupIdSet = new Set<string>()
  const pinnedGroupTabIdSet = new Set<number>()

  for (const group of input.tabGroups) {
    groupById.set(group.id, group)
    const groupTabIdSet = new Set(group.tabIds)
    groupTabIdSetByGroupId.set(group.id, groupTabIdSet)
    if (!group.pinned) continue
    pinnedGroupIdSet.add(group.id)
    for (const tabId of group.tabIds) {
      pinnedGroupTabIdSet.add(tabId)
    }
  }

  const normalFrameTabIds: number[] = []
  for (const tab of input.tabs) {
    if (!pinnedGroupTabIdSet.has(tab.tabId)) {
      normalFrameTabIds.push(tab.tabId)
    }
  }

  return {
    draggedTabIdsRef: input.draggedTabIds,
    draggedTabIdSet,
    groupBoundariesScratch: new Map(),
    groupById,
    groupTabIdSetByGroupId,
    normalFrameTabIds,
    pinnedGroupIdSet,
    pinnedGroupTabIdSet,
    tabGroupsRef: input.tabGroups,
    tabsRef: input.tabs,
  }
}

export function getOrPrepareSidebarDragRuntime(
  session: SidebarDragRuntimeSession,
  tabs: readonly { tabId: number }[],
  tabGroups: readonly TabGroup[],
): PreparedSidebarDragRuntime {
  const runtime = session.preparedDragRuntime
  if (
    runtime &&
    runtime.tabsRef === tabs &&
    runtime.tabGroupsRef === tabGroups &&
    runtime.draggedTabIdsRef === session.draggedTabIds
  ) {
    return runtime
  }

  const nextRuntime = prepareSidebarDragRuntime({
    draggedTabIds: session.draggedTabIds,
    tabGroups,
    tabs,
  })
  session.preparedDragRuntime = nextRuntime
  return nextRuntime
}

export function getPreparedSidebarDragGroup(
  runtime: PreparedSidebarDragRuntime,
  groupId: string | null | undefined,
): TabGroup | null {
  return groupId ? runtime.groupById.get(groupId) ?? null : null
}

export function isPreparedSidebarDragGroupPinned(
  runtime: PreparedSidebarDragRuntime,
  groupId: string | null | undefined,
): boolean {
  return groupId ? runtime.pinnedGroupIdSet.has(groupId) : false
}

export function getPreparedSidebarDragBlockInsertIndex(
  runtime: PreparedSidebarDragRuntime,
): number {
  let index = 0
  for (const tabId of runtime.normalFrameTabIds) {
    if (runtime.draggedTabIdSet.has(tabId)) return index
    index += 1
  }
  return 0
}

export function prepareSidebarDragGroupBoundaries(
  runtime: PreparedSidebarDragRuntime,
  input: {
    bottomEntryCenterInsetPx: number
    dragBoundaryLineCache: ReadonlyMap<string, number>
    groupIds: readonly (string | null | undefined)[]
    readStableGroupBottomClientY: (
      groupId: string,
      draggedTabIds: ReadonlySet<number>,
    ) => number | null
    readStableGroupTopClientY: (groupId: string) => number | null
    tabId: number
    topEntryCenterInsetPx: number
  },
): ReadonlyMap<string, SidebarGroupBoundary> {
  const groupBoundaries = runtime.groupBoundariesScratch
  groupBoundaries.clear()

  for (const groupId of input.groupIds) {
    if (!groupId || groupBoundaries.has(groupId) || !runtime.groupById.has(groupId)) {
      continue
    }

    let top = input.readStableGroupTopClientY(groupId)
    let bottom = input.readStableGroupBottomClientY(groupId, runtime.draggedTabIdSet)
    const cachedTop = input.dragBoundaryLineCache.get(`${input.tabId}:${groupId}:top`)
    const cachedBottom = input.dragBoundaryLineCache.get(`${input.tabId}:${groupId}:bottom`)
    if (cachedTop !== undefined) top = cachedTop - input.topEntryCenterInsetPx
    if (cachedBottom !== undefined) bottom = cachedBottom + input.bottomEntryCenterInsetPx
    groupBoundaries.set(groupId, { bottom, top })
  }

  return groupBoundaries
}
