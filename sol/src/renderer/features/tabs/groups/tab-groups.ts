import {
  normalizeBrowserShellNavigationHistory,
  type BrowserShellPersistedNavigationHistory,
} from '../../../../shared/tabs/tab-session.ts'
import { toUserFacingInternalPageUrl } from '../../../../shared/internal-pages/urls.ts'
import type { BrowserShellWorkspaceKind } from '@shared/worktrees/contracts'

export const TAB_GROUPS_STORAGE_KEY = 'browser-shell:tab-groups:v1'

export type TabGroup = {
  id: string
  nativeGroupId?: number
  name: string
  tabIds: number[]
  collapsed: boolean
  color?: string
  createdAt: number
  pinned?: boolean
  kind?: 'user' | 'project-chat' | 'agent'
  managed?: boolean
  projectId?: string
  workspaceKind?: BrowserShellWorkspaceKind
}

export type PersistedTabChatRestoreMetadata = {
  conversationId: string
  scopeId?: string
  profileId?: string
  projectPath?: string
  projectLabel?: string
  workspaceKind?: BrowserShellWorkspaceKind
  workspaceId?: string
  sourceProjectPath?: string
  browsingSessionId?: string
  persistenceRootPath?: string
}

export type PersistedTabEntry = {
  url: string
  title?: string
  favicons?: string[]
  navigationHistory?: BrowserShellPersistedNavigationHistory
  groupId?: string
  pinned?: boolean
  muted?: boolean
  frozen?: boolean
  discarded?: boolean
  autoDiscardable?: boolean
  openerTabIndex?: number
  metadata?: unknown
}

export type PersistedTabGroup = {
  id: string
  nativeGroupId?: number
  name: string
  collapsed: boolean
  color?: string
  createdAt: number
  tabIndexes: number[]
  metadata?: unknown
}

export type PersistedTabGroupsSnapshot = {
  version: 1
  tabs: PersistedTabEntry[]
  groups: PersistedTabGroup[]
  activeTabIndex: number | null
}

function toUserFacingPersistedNavigationHistory(
  navigationHistory: BrowserShellPersistedNavigationHistory | undefined,
): BrowserShellPersistedNavigationHistory | undefined {
  if (!navigationHistory) return undefined
  return {
    ...navigationHistory,
    entries: navigationHistory.entries.map((entry) => ({
      ...entry,
      url: toUserFacingInternalPageUrl(entry.url),
    })),
  }
}

export type GroupedTabRenderItem<TabEntry> =
  | { kind: 'group'; group: TabGroup; tabs: TabEntry[]; representativeTab: TabEntry | null }
  | { kind: 'tab'; entry: TabEntry; group: TabGroup | null }

export type TabGroupMembershipTarget =
  | { groupId: string; tabIndex?: number }
  | null

export type SidebarTabGroupSlot<TabEntry> =
  | { kind: 'ungrouped-tab-slot'; entry: TabEntry; tabId: number }
  | { kind: 'group-title-slot'; group: TabGroup; tabs: TabEntry[]; representativeTab: TabEntry | null }
  | { kind: 'group-tab-slot'; entry: TabEntry; group: TabGroup; groupTabIndex: number; tabId: number }

export type SidebarTabGroupSlotRect = {
  bottom: number
  height: number
  top: number
}

let nextGroupId = 1
const NATIVE_TAB_GROUP_ID_PREFIX = 'native-'

export function createTabGroupId(): string {
  return `group-${Date.now().toString(36)}-${nextGroupId++}`
}

export function tabGroupIdFromNativeId(nativeGroupId: number): string {
  return `${NATIVE_TAB_GROUP_ID_PREFIX}${nativeGroupId}`
}

export function nativeIdFromTabGroupId(groupId: string): number | null {
  if (!groupId.startsWith(NATIVE_TAB_GROUP_ID_PREFIX)) return null
  const value = Number(groupId.slice(NATIVE_TAB_GROUP_ID_PREFIX.length))
  return Number.isInteger(value) && value > 0 ? value : null
}

export type NativeTabGroupSnapshot = {
  id?: number
  groupId?: number
  title?: string
  collapsed?: boolean
  color?: string
  metadata?: unknown
}

type SolNativeGroupMetadata = {
  sol?: {
    group?: Partial<Pick<
      TabGroup,
      'id' | 'name' | 'pinned' | 'kind' | 'managed' | 'projectId' | 'workspaceKind' | 'createdAt'
    >>
  }
}

type SolNativeGroupRestoreMetadata = NonNullable<NonNullable<SolNativeGroupMetadata['sol']>['group']>

function cloneJsonValue<T>(value: T): T | undefined {
  if (value === undefined) return undefined
  try {
    return JSON.parse(JSON.stringify(value)) as T
  } catch {
    return undefined
  }
}

function recordValue(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

export function chatRestoreMetadataFromNativeMetadata(
  metadata: unknown,
): PersistedTabChatRestoreMetadata | undefined {
  const sol = recordValue(recordValue(metadata)?.sol)
  return normalizePersistedTabChatRestoreMetadata(sol?.chat)
}

function groupMetadataFromNativeMetadata(metadata: unknown): SolNativeGroupRestoreMetadata | undefined {
  const group = recordValue(recordValue(metadata)?.sol)?.group
  if (!group || typeof group !== 'object' || Array.isArray(group)) return undefined
  const record = group as Record<string, unknown>
  return {
    ...(typeof record.id === 'string' && record.id.length > 0 ? { id: record.id } : {}),
    ...(typeof record.name === 'string' && record.name.length > 0 ? { name: record.name } : {}),
    ...(record.pinned === true ? { pinned: true } : {}),
    ...(record.kind === 'user' || record.kind === 'project-chat' || record.kind === 'agent'
      ? { kind: record.kind }
      : {}),
    ...(record.managed === true ? { managed: true } : {}),
    ...(typeof record.projectId === 'string' && record.projectId.length > 0 ? { projectId: record.projectId } : {}),
    ...(record.workspaceKind === 'project' || record.workspaceKind === 'worktree'
      ? { workspaceKind: record.workspaceKind }
      : {}),
    ...(typeof record.createdAt === 'number' && Number.isFinite(record.createdAt)
      ? { createdAt: record.createdAt }
      : {}),
  }
}

export function tabMetadataWithChatRestore(
  metadata: unknown,
  chat: PersistedTabChatRestoreMetadata | null | undefined,
): unknown | undefined {
  const cloned = cloneJsonValue(metadata)
  const clonedRecord = recordValue(cloned)
  const base = clonedRecord ? { ...clonedRecord } : {}
  const existingSol = recordValue(base.sol)
  const sol = existingSol ? { ...existingSol } : {}
  const normalized = normalizePersistedTabChatRestoreMetadata(chat)
  if (normalized) {
    sol.chat = normalized
  } else {
    delete sol.chat
  }
  if (Object.keys(sol).length > 0) {
    base.sol = sol
  } else {
    delete base.sol
  }
  return Object.keys(base).length > 0 ? base : undefined
}

function nativeMetadataForGroup(group: TabGroup): SolNativeGroupMetadata | undefined {
  const metadata = {
    id: group.id,
    name: group.name,
    ...(group.pinned ? { pinned: true } : {}),
    ...(group.kind ? { kind: group.kind } : {}),
    ...(group.managed ? { managed: true } : {}),
    ...(group.projectId ? { projectId: group.projectId } : {}),
    ...(group.workspaceKind ? { workspaceKind: group.workspaceKind } : {}),
    createdAt: group.createdAt,
  }
  return { sol: { group: metadata } }
}

export function buildTabGroupsFromNativeSnapshots(
  tabs: readonly { tabId: number; groupId: number }[],
  nativeGroups: readonly NativeTabGroupSnapshot[],
  previousGroups: readonly TabGroup[] = [],
): TabGroup[] {
  const orderedGroupTabIds = new Map<number, number[]>()
  for (const tab of tabs) {
    if (Number.isInteger(tab.groupId) && tab.groupId > 0) {
      const groupTabs = orderedGroupTabIds.get(tab.groupId) ?? []
      groupTabs.push(tab.tabId)
      orderedGroupTabIds.set(tab.groupId, groupTabs)
    }
  }

  const nativeById = new Map<number, NativeTabGroupSnapshot>()
  for (const group of nativeGroups) {
    const nativeGroupId = Number(group.groupId ?? group.id)
    if (Number.isInteger(nativeGroupId) && nativeGroupId > 0) {
      nativeById.set(nativeGroupId, group)
    }
  }
  const previousByNativeId = new Map(
    previousGroups
      .map((group) => [group.nativeGroupId ?? nativeIdFromTabGroupId(group.id), group] as const)
      .filter((entry): entry is readonly [number, TabGroup] => typeof entry[0] === 'number'),
  )

  return Array.from(orderedGroupTabIds.entries()).map(([nativeGroupId, tabIds], index) => {
    const nativeGroup = nativeById.get(nativeGroupId)
    const nativeMetadata = groupMetadataFromNativeMetadata(nativeGroup?.metadata)
    const previous = previousByNativeId.get(nativeGroupId)
    const id = nativeMetadata?.id || tabGroupIdFromNativeId(nativeGroupId)
    const collapsed = previous?.pinned
      ? previous.collapsed
      : Boolean(nativeGroup?.collapsed ?? previous?.collapsed)
    return {
      id,
      nativeGroupId,
      name: nativeMetadata?.name || nativeGroup?.title || previous?.name || `Group ${index + 1}`,
      tabIds,
      collapsed,
      color: nativeGroup?.color || previous?.color,
      createdAt: nativeMetadata?.createdAt ?? previous?.createdAt ?? Date.now(),
      ...(nativeMetadata?.pinned ? { pinned: true } : {}),
      ...(nativeMetadata?.kind ? { kind: nativeMetadata.kind } : {}),
      ...(nativeMetadata?.managed ? { managed: true } : {}),
      ...(nativeMetadata?.projectId ? { projectId: nativeMetadata.projectId } : {}),
      ...(nativeMetadata?.workspaceKind ? { workspaceKind: nativeMetadata.workspaceKind } : {}),
    }
  })
}

export function defaultTabGroupName(groups: readonly TabGroup[]): string {
  return `Group ${groups.length + 1}`
}

export function createGroupWithTab(
  groups: readonly TabGroup[],
  tabId: number,
  name = defaultTabGroupName(groups),
  id = createTabGroupId(),
  options: Partial<Pick<
    TabGroup,
    'kind' | 'managed' | 'collapsed' | 'pinned' | 'projectId' | 'workspaceKind'
  >> = {},
): TabGroup[] {
  const withoutTab = groups
    .map((group) => ({
      ...group,
      tabIds: group.tabIds.filter((candidate) => candidate !== tabId),
    }))
    .filter((group) => group.tabIds.length > 0)

  return [
    ...withoutTab,
    {
      id,
      name,
      tabIds: [tabId],
      collapsed: options.collapsed ?? false,
      createdAt: Date.now(),
      ...(options.kind ? { kind: options.kind } : {}),
      ...(options.managed !== undefined ? { managed: options.managed } : {}),
      ...(options.pinned !== undefined ? { pinned: options.pinned } : {}),
      ...(options.projectId ? { projectId: options.projectId } : {}),
      ...(options.workspaceKind ? { workspaceKind: options.workspaceKind } : {}),
    },
  ]
}

export function addTabToGroup(
  groups: readonly TabGroup[],
  tabId: number,
  groupId: string,
  tabIndex?: number,
): TabGroup[] {
  return moveTabGroupMembership(groups, tabId, { groupId, tabIndex })
}

export function renameTabGroup(
  groups: readonly TabGroup[],
  groupId: string,
  rawName: string,
): TabGroup[] {
  const name = rawName.trim()
  return groups.map((group) =>
    group.id === groupId
      ? { ...group, name: name || group.name }
      : group,
  )
}

export function toggleTabGroupCollapsed(
  groups: readonly TabGroup[],
  groupId: string,
): TabGroup[] {
  return groups.map((group) =>
    group.id === groupId
      ? { ...group, collapsed: !group.collapsed }
      : group,
  )
}

export function setTabGroupPinned(
  groups: readonly TabGroup[],
  groupId: string,
  pinned: boolean,
): TabGroup[] {
  return groups.map((group) => {
    if (group.id !== groupId) return group
    if (pinned) return { ...group, pinned: true }
    const unpinnedGroup = { ...group }
    delete unpinnedGroup.pinned
    return unpinnedGroup
  })
}

export function orderTabIdsWithPinnedGroups(
  orderedTabIds: readonly number[],
  pinnedTabIds: readonly number[],
  groups: readonly TabGroup[],
): number[] {
  const liveTabIds = new Set(orderedTabIds)
  const seen = new Set<number>()
  const nextOrder: number[] = []

  const push = (tabId: number) => {
    if (!liveTabIds.has(tabId) || seen.has(tabId)) return
    seen.add(tabId)
    nextOrder.push(tabId)
  }

  for (const tabId of pinnedTabIds) {
    push(tabId)
  }

  for (const group of groups) {
    if (!group.pinned) continue
    for (const tabId of group.tabIds) {
      push(tabId)
    }
  }

  for (const tabId of orderedTabIds) {
    push(tabId)
  }

  return nextOrder
}

export function shouldCommitPinnedTabReorderOnRelease({
  finalPinnedDropIndex,
  releasedInPinnedDropZone,
  sourcePinned,
  stageAtRelease,
}: {
  finalPinnedDropIndex: number | null
  releasedInPinnedDropZone: boolean
  sourcePinned: boolean
  stageAtRelease: 'lifting' | 'pressed' | 'reordering'
}): boolean {
  return (
    sourcePinned &&
    stageAtRelease !== 'pressed' &&
    releasedInPinnedDropZone &&
    finalPinnedDropIndex !== null
  )
}

export function tabToActivateAfterSingleTabGroupCollapse(
  groups: readonly TabGroup[],
  orderedTabIds: readonly number[],
  activeTabId: number | null,
  groupId: string,
): number | null {
  const group = groups.find((candidate) => candidate.id === groupId)
  if (!group || group.collapsed || group.tabIds.length !== 1) return null

  const groupedTabId = group.tabIds[0]
  if (activeTabId !== groupedTabId) return null

  const activeIndex = orderedTabIds.indexOf(groupedTabId)
  if (activeIndex < 0) return null

  return (
    orderedTabIds.slice(activeIndex + 1).find((tabId) => tabId !== groupedTabId) ??
    orderedTabIds.slice(0, activeIndex).reverse().find((tabId) => tabId !== groupedTabId) ??
    null
  )
}

export function tabToActivateAfterClosingTabGroup(
  orderedTabIds: readonly number[],
  activeTabId: number | null,
  closingTabIds: ReadonlySet<number>,
): number | null {
  const remainingTabIds = orderedTabIds.filter((tabId) => !closingTabIds.has(tabId))
  if (remainingTabIds.length === 0) return null
  if (activeTabId !== null && !closingTabIds.has(activeTabId)) return activeTabId

  const activeIndex = activeTabId === null ? -1 : orderedTabIds.indexOf(activeTabId)
  if (activeIndex < 0) return remainingTabIds[0]

  return (
    orderedTabIds.slice(activeIndex + 1).find((tabId) => !closingTabIds.has(tabId)) ??
    orderedTabIds.slice(0, activeIndex).reverse().find((tabId) => !closingTabIds.has(tabId)) ??
    null
  )
}

export function ungroupTab(groups: readonly TabGroup[], tabId: number): TabGroup[] {
  return moveTabGroupMembership(groups, tabId, null)
}

export function deleteTabGroup(groups: readonly TabGroup[], groupId: string): TabGroup[] {
  return groups.filter((group) => group.id !== groupId)
}

export function pruneTabGroups(
  groups: readonly TabGroup[],
  orderedTabIds: readonly number[],
): TabGroup[] {
  const live = new Set(orderedTabIds)
  return groups
    .map((group) => ({
      ...group,
      tabIds: orderedTabIds.filter((tabId) => live.has(tabId) && group.tabIds.includes(tabId)),
    }))
    .filter((group) => group.tabIds.length > 0)
}

function isManagedProjectTabGroup(group: TabGroup): boolean {
  return group.managed === true && typeof group.projectId === 'string'
}

function isNativeBackedTabGroup(group: TabGroup): boolean {
  return typeof group.nativeGroupId === 'number' || nativeIdFromTabGroupId(group.id) !== null
}

function shouldPreserveProductTabGroupForNativeMerge(group: TabGroup): boolean {
  return (
    group.managed === true ||
    group.kind === 'project-chat' ||
    (group.pinned === true && !isNativeBackedTabGroup(group))
  )
}

export function mergeNativeAndProductTabGroups(
  previousGroups: readonly TabGroup[],
  nativeGroups: readonly TabGroup[],
  orderedTabIds: readonly number[],
): TabGroup[] {
  const liveTabIds = new Set(orderedTabIds)
  const productTabIds = new Set(
    previousGroups
      .filter(shouldPreserveProductTabGroupForNativeMerge)
      .flatMap((group) => group.tabIds)
      .filter((tabId) => liveTabIds.has(tabId)),
  )

  const nativeWithoutProductTabs = nativeGroups
    .map((group) => ({
      ...group,
      tabIds: group.tabIds.filter((tabId) =>
        liveTabIds.has(tabId) && !productTabIds.has(tabId)),
    }))
    .filter((group) => group.tabIds.length > 0)

  const nativeGroupedTabIds = new Set(
    nativeWithoutProductTabs.flatMap((group) => group.tabIds),
  )
  const productGroups = previousGroups
    .filter(shouldPreserveProductTabGroupForNativeMerge)
    .map((group) => ({
      ...group,
      tabIds: group.tabIds.filter((tabId) =>
        liveTabIds.has(tabId) && !nativeGroupedTabIds.has(tabId)),
    }))
    .filter((group) => group.tabIds.length > 0)

  return pruneTabGroups([
    ...nativeWithoutProductTabs.filter((group) => !isManagedProjectTabGroup(group)),
    ...productGroups,
  ], orderedTabIds)
}

function projectChatGroupId(projectId: string): string {
  return `project-chat:${projectId}`
}

export function reconcileProjectChatTabGroups(
  groups: readonly TabGroup[],
  orderedTabIds: readonly number[],
  projectGroups: readonly {
    name: string
    projectId: string
    tabIds: readonly number[]
    workspaceKind?: BrowserShellWorkspaceKind
  }[],
  now = Date.now(),
): TabGroup[] {
  const liveTabIds = new Set(orderedTabIds)
  const projectGroupById = new Map(
    projectGroups
      .map((group) => ({
        ...group,
        tabIds: group.tabIds.filter((tabId) => liveTabIds.has(tabId)),
      }))
      .filter((group) => group.projectId && group.tabIds.length > 0)
      .map((group) => [group.projectId, group]),
  )
  const projectTabIds = new Set(
    Array.from(projectGroupById.values()).flatMap((group) => group.tabIds),
  )
  const nextGroups: TabGroup[] = []

  for (const group of groups) {
    if (isManagedProjectTabGroup(group)) {
      continue
    }
    const tabIds = group.tabIds.filter((tabId) => liveTabIds.has(tabId) && !projectTabIds.has(tabId))
    if (tabIds.length === 0) continue
    nextGroups.push({ ...group, tabIds })
  }

  const tabOrderIndex = new Map(orderedTabIds.map((tabId, index) => [tabId, index]))
  const orderedProjectGroups = Array.from(projectGroupById.values()).sort((left, right) => {
    const leftIndex = Math.min(
      ...left.tabIds.map((tabId) => tabOrderIndex.get(tabId) ?? Number.MAX_SAFE_INTEGER),
    )
    const rightIndex = Math.min(
      ...right.tabIds.map((tabId) => tabOrderIndex.get(tabId) ?? Number.MAX_SAFE_INTEGER),
    )
    return leftIndex - rightIndex
  })

  for (const projectGroup of orderedProjectGroups) {
    const existing = groups.find((group) =>
      isManagedProjectTabGroup(group) &&
      group.projectId === projectGroup.projectId
    )
    nextGroups.push({
      id: existing?.id ?? projectChatGroupId(projectGroup.projectId),
      name: projectGroup.name,
      tabIds: orderedTabIds.filter((tabId) => projectGroup.tabIds.includes(tabId)),
      collapsed: existing?.collapsed ?? false,
      createdAt: existing?.createdAt ?? now,
      pinned: true,
      kind: 'project-chat',
      managed: true,
      projectId: projectGroup.projectId,
      ...(projectGroup.workspaceKind ? { workspaceKind: projectGroup.workspaceKind } : {}),
    })
  }

  const pruned = pruneTabGroups(nextGroups, orderedTabIds)
  return tabGroupsEqual(groups, pruned) ? groups as TabGroup[] : pruned
}

function tabGroupsEqual(left: readonly TabGroup[], right: readonly TabGroup[]): boolean {
  if (left.length !== right.length) return false
  return left.every((leftGroup, index) => {
    const rightGroup = right[index]
    return (
      leftGroup.id === rightGroup.id &&
      leftGroup.name === rightGroup.name &&
      leftGroup.nativeGroupId === rightGroup.nativeGroupId &&
      leftGroup.collapsed === rightGroup.collapsed &&
      leftGroup.color === rightGroup.color &&
      leftGroup.createdAt === rightGroup.createdAt &&
      leftGroup.pinned === rightGroup.pinned &&
      leftGroup.kind === rightGroup.kind &&
      leftGroup.managed === rightGroup.managed &&
      leftGroup.projectId === rightGroup.projectId &&
      leftGroup.workspaceKind === rightGroup.workspaceKind &&
      leftGroup.tabIds.length === rightGroup.tabIds.length &&
      leftGroup.tabIds.every((tabId, tabIndex) => tabId === rightGroup.tabIds[tabIndex])
    )
  })
}

export function groupIdForTab(groups: readonly TabGroup[], tabId: number): string | null {
  return groups.find((group) => group.tabIds.includes(tabId))?.id ?? null
}

export function buildGroupedTabRenderItems<TabEntry>(
  entries: readonly TabEntry[],
  groups: readonly TabGroup[],
  getTabId: (entry: TabEntry) => number,
): GroupedTabRenderItem<TabEntry>[] {
  const groupByTabId = new Map<number, TabGroup>()
  for (const group of groups) {
    for (const tabId of group.tabIds) {
      groupByTabId.set(tabId, group)
    }
  }

  const renderedGroups = new Set<string>()
  const items: GroupedTabRenderItem<TabEntry>[] = []

  for (const entry of entries) {
    const tabId = getTabId(entry)
    const group = groupByTabId.get(tabId) ?? null
    if (!group) {
      items.push({ kind: 'tab', entry, group: null })
      continue
    }

    if (!renderedGroups.has(group.id)) {
      const groupOrder = new Map(group.tabIds.map((groupTabId, index) => [groupTabId, index]))
      const groupEntries = entries.filter((candidate) =>
        group.tabIds.includes(getTabId(candidate)),
      ).sort((left, right) =>
        (groupOrder.get(getTabId(left)) ?? Number.MAX_SAFE_INTEGER) -
        (groupOrder.get(getTabId(right)) ?? Number.MAX_SAFE_INTEGER),
      )
      items.push({
        kind: 'group',
        group,
        tabs: groupEntries,
        representativeTab: groupEntries[0] ?? null,
      })
      renderedGroups.add(group.id)
    }

    if (!group.collapsed) {
      items.push({ kind: 'tab', entry, group })
    }
  }

  return items
}

export function buildSidebarTabGroupSlots<TabEntry>(
  entries: readonly TabEntry[],
  groups: readonly TabGroup[],
  getTabId: (entry: TabEntry) => number,
): SidebarTabGroupSlot<TabEntry>[] {
  const groupByTabId = new Map<number, TabGroup>()
  for (const group of groups) {
    for (const tabId of group.tabIds) {
      groupByTabId.set(tabId, group)
    }
  }

  const renderedGroups = new Set<string>()
  const slots: SidebarTabGroupSlot<TabEntry>[] = []

  for (const entry of entries) {
    const tabId = getTabId(entry)
    const group = groupByTabId.get(tabId) ?? null
    if (!group) {
      slots.push({ kind: 'ungrouped-tab-slot', entry, tabId })
      continue
    }

    if (renderedGroups.has(group.id)) {
      continue
    }
    renderedGroups.add(group.id)

    const groupOrder = new Map(group.tabIds.map((groupTabId, index) => [groupTabId, index]))
    const groupEntries = entries.filter((candidate) =>
      group.tabIds.includes(getTabId(candidate)),
    ).sort((left, right) =>
      (groupOrder.get(getTabId(left)) ?? Number.MAX_SAFE_INTEGER) -
      (groupOrder.get(getTabId(right)) ?? Number.MAX_SAFE_INTEGER),
    )
    slots.push({
      kind: 'group-title-slot',
      group,
      tabs: groupEntries,
      representativeTab: groupEntries[0] ?? null,
    })
    if (group.collapsed) {
      continue
    }
    for (let index = 0; index < groupEntries.length; index++) {
      const groupEntry = groupEntries[index]
      slots.push({
        kind: 'group-tab-slot',
        entry: groupEntry,
        group,
        groupTabIndex: index,
        tabId: getTabId(groupEntry),
      })
    }
  }

  return slots
}

export function resolveSidebarSlotDropTarget<TabEntry>(
  slots: readonly SidebarTabGroupSlot<TabEntry>[],
  draggedTabIds: readonly number[],
  pointerY: number,
  bottomExitBufferPx: number,
  getSlotTabIds: (slot: SidebarTabGroupSlot<TabEntry>) => readonly number[],
  getSlotRect: (slot: SidebarTabGroupSlot<TabEntry>) => SidebarTabGroupSlotRect | null,
  options: {
    bottomExitGroupId?: string | null
    canDropOnGroupTitle?: (slot: Extract<SidebarTabGroupSlot<TabEntry>, { kind: 'group-title-slot' }>) => boolean
    draggedSlotBoundaryOffsetPx?: number
    groupTitleTopEntryInsetPx?: number
  } = {},
): { orderIndex: number; targetGroup: TabGroupMembershipTarget } {
  const draggedSet = new Set(draggedTabIds)
  let orderIndex = 0
  let targetGroup: Exclude<TabGroupMembershipTarget, null> | null = null
  let previousSlotRect: SidebarTabGroupSlotRect | null = null
  const groupTabIndexByGroupId = new Map<string, number>()

  for (const slot of slots) {
    const rect = getSlotRect(slot)
    if (!rect) {
      continue
    }

    const slotGroupId =
      slot.kind === 'group-title-slot' || slot.kind === 'group-tab-slot'
        ? slot.group.id
        : null
    const slotTabIds = getSlotTabIds(slot)
    const visibleSlotTabCount = slotTabIds.filter((tabId) => !draggedSet.has(tabId)).length
    if (slotTabIds.some((tabId) => draggedSet.has(tabId))) {
      const draggedSlotBoundaryOffsetPx =
        options.draggedSlotBoundaryOffsetPx ?? rect.height / 2
      if (targetGroup && slotGroupId === targetGroup.groupId) {
        previousSlotRect = rect
      } else if (targetGroup && pointerY >= rect.top + draggedSlotBoundaryOffsetPx) {
        targetGroup = null
      } else if (targetGroup) {
        previousSlotRect = rect
      }
      continue
    }

    const collapsedGroupOrderTabIds =
      slot.kind === 'group-title-slot' && slot.group.collapsed
        ? slot.group.tabIds.filter((tabId) => !draggedSet.has(tabId))
        : null

    if (
      targetGroup &&
      targetGroup.groupId === options.bottomExitGroupId &&
      slotGroupId !== targetGroup.groupId &&
      previousSlotRect &&
      pointerY >= previousSlotRect.bottom + bottomExitBufferPx
    ) {
      targetGroup = null
    }

    const midpoint = rect.top + rect.height / 2
    const isEmptyGroupTitleSlot =
      slot.kind === 'group-title-slot' &&
      slot.group.tabIds.length === 0 &&
      slot.tabs.length === 0
    if (isEmptyGroupTitleSlot) {
      if (pointerY >= rect.top && pointerY < rect.bottom) {
        if (options.canDropOnGroupTitle?.(slot) === false) {
          return { orderIndex, targetGroup: null }
        }
        return {
          orderIndex,
          targetGroup: { groupId: slot.group.id, tabIndex: 0 },
        }
      }
      if (pointerY < rect.top) {
        return { orderIndex, targetGroup }
      }
      targetGroup = null
      previousSlotRect = rect
      continue
    }

    const topEntryBoundary =
      slot.kind === 'group-title-slot'
        ? rect.top + (options.groupTitleTopEntryInsetPx ?? 0)
        : rect.top
    if (slot.kind === 'group-title-slot' && pointerY >= topEntryBoundary && pointerY < midpoint) {
      if (options.canDropOnGroupTitle?.(slot) === false) {
        return { orderIndex, targetGroup: null }
      }
      return {
        orderIndex,
        targetGroup: { groupId: slot.group.id, tabIndex: 0 },
      }
    }
    if (pointerY < midpoint) {
      return { orderIndex, targetGroup }
    }

    if (slot.kind === 'group-title-slot') {
      const collapsedGroupOrderCount = collapsedGroupOrderTabIds?.length ?? 0
      groupTabIndexByGroupId.set(slot.group.id, collapsedGroupOrderCount)
      if (options.canDropOnGroupTitle?.(slot) === false) {
        orderIndex += collapsedGroupOrderCount || slotTabIds.length
        targetGroup = null
        previousSlotRect = rect
        continue
      }
      if (collapsedGroupOrderCount > 0) {
        orderIndex += collapsedGroupOrderCount
        targetGroup = { groupId: slot.group.id, tabIndex: collapsedGroupOrderCount }
        previousSlotRect = rect
        continue
      }
      targetGroup = { groupId: slot.group.id, tabIndex: 0 }
      previousSlotRect = rect
      continue
    }

    orderIndex += visibleSlotTabCount
    if (slot.kind === 'group-tab-slot') {
      const nextGroupTabIndex =
        (groupTabIndexByGroupId.get(slot.group.id) ?? slot.groupTabIndex) + visibleSlotTabCount
      groupTabIndexByGroupId.set(slot.group.id, nextGroupTabIndex)
      targetGroup = { groupId: slot.group.id, tabIndex: nextGroupTabIndex }
    } else {
      targetGroup = null
    }
    previousSlotRect = rect
  }

  if (
    targetGroup &&
    previousSlotRect &&
    pointerY >= previousSlotRect.bottom + bottomExitBufferPx
  ) {
    targetGroup = null
  }

  return { orderIndex, targetGroup }
}

export function moveTabGroupMembership(
  groups: readonly TabGroup[],
  tabId: number,
  target: TabGroupMembershipTarget,
): TabGroup[] {
  return groups
    .map((group) => {
      const tabIds = group.tabIds.filter((candidate) => candidate !== tabId)
      if (!target || group.id !== target.groupId) {
        return { ...group, tabIds }
      }

      const targetIndex = Math.max(
        0,
        Math.min(tabIds.length, Math.floor(target.tabIndex ?? tabIds.length)),
      )
      return {
        ...group,
        collapsed: false,
        tabIds: [
          ...tabIds.slice(0, targetIndex),
          tabId,
          ...tabIds.slice(targetIndex),
        ],
      }
    })
    .filter((group) => group.tabIds.length > 0)
}

export function moveTabGroupMembershipBlock(
  groups: readonly TabGroup[],
  tabIds: readonly number[],
  target: TabGroupMembershipTarget,
): TabGroup[] {
  const initialGroups = groups.map((group) => ({ ...group, tabIds: [...group.tabIds] }))
  return tabIds.reduce((nextGroups, tabId, tabIndex) => {
    const membershipTarget = target
      ? {
          ...target,
          tabIndex: target.tabIndex === undefined
            ? undefined
            : target.tabIndex + tabIndex,
        }
      : null
    return moveTabGroupMembership(nextGroups, tabId, membershipTarget)
  }, initialGroups)
}

export function orderTabIdsForGroupTabIndex(
  orderedTabIds: readonly number[],
  movingTabIds: readonly number[],
  targetGroupTabIds: readonly number[],
  targetGroupTabIndex?: number,
): number[] {
  const movingSet = new Set(movingTabIds)
  const liveMovingTabIds = orderedTabIds.filter((tabId) => movingSet.has(tabId))
  if (liveMovingTabIds.length === 0) return [...orderedTabIds]

  const remainingTabIds = orderedTabIds.filter((tabId) => !movingSet.has(tabId))
  const liveTargetGroupTabIds = targetGroupTabIds.filter((tabId) =>
    !movingSet.has(tabId) && remainingTabIds.includes(tabId)
  )
  const targetGroupIndex = Math.max(
    0,
    Math.min(
      liveTargetGroupTabIds.length,
      Math.floor(targetGroupTabIndex ?? liveTargetGroupTabIds.length),
    ),
  )
  const beforeTabId = liveTargetGroupTabIds[targetGroupIndex]
  if (beforeTabId !== undefined) {
    const insertionIndex = remainingTabIds.indexOf(beforeTabId)
    if (insertionIndex >= 0) {
      return [
        ...remainingTabIds.slice(0, insertionIndex),
        ...liveMovingTabIds,
        ...remainingTabIds.slice(insertionIndex),
      ]
    }
  }

  const lastGroupTabId = liveTargetGroupTabIds[liveTargetGroupTabIds.length - 1]
  const insertionIndex = lastGroupTabId === undefined
    ? remainingTabIds.length
    : remainingTabIds.indexOf(lastGroupTabId) + 1
  return [
    ...remainingTabIds.slice(0, insertionIndex),
    ...liveMovingTabIds,
    ...remainingTabIds.slice(insertionIndex),
  ]
}

function readNonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value : undefined
}

function normalizePersistedTabChatRestoreMetadata(
  value: unknown,
): PersistedTabChatRestoreMetadata | undefined {
  if (!value || typeof value !== 'object') return undefined
  const record = value as Record<string, unknown>
  const conversationId = readNonEmptyString(record.conversationId)
  if (!conversationId) return undefined
  const scopeId = readNonEmptyString(record.scopeId)
  const profileId = readNonEmptyString(record.profileId)
  const projectPath = readNonEmptyString(record.projectPath)
  const projectLabel = readNonEmptyString(record.projectLabel)
  const workspaceKind = record.workspaceKind === 'project' || record.workspaceKind === 'worktree'
    ? record.workspaceKind
    : undefined
  const workspaceId = readNonEmptyString(record.workspaceId)
  const sourceProjectPath = readNonEmptyString(record.sourceProjectPath)
  const browsingSessionId = readNonEmptyString(record.browsingSessionId)
  const persistenceRootPath = readNonEmptyString(record.persistenceRootPath)

  return {
    conversationId,
    ...(scopeId ? { scopeId } : {}),
    ...(profileId ? { profileId } : {}),
    ...(projectPath ? { projectPath } : {}),
    ...(projectLabel ? { projectLabel } : {}),
    ...(workspaceKind ? { workspaceKind } : {}),
    ...(workspaceId ? { workspaceId } : {}),
    ...(sourceProjectPath ? { sourceProjectPath } : {}),
    ...(browsingSessionId ? { browsingSessionId } : {}),
    ...(persistenceRootPath ? { persistenceRootPath } : {}),
  }
}

export function serializeTabGroupsSnapshot(
  tabs: readonly {
    tabId: number
    url: string
    title?: string
    favicons?: readonly string[]
    navigationHistory?: BrowserShellPersistedNavigationHistory
    pinned?: boolean
    muted?: boolean
    frozen?: boolean
    discarded?: boolean
    autoDiscardable?: boolean
    openerTabId?: number
    metadata?: unknown
  }[],
  groups: readonly TabGroup[],
  activeTabId: number | null,
  options: {
    /**
     * Tabs that must not enter the persisted session at all — agent-OWNED
     * pages, whose lifetime belongs to their conversation, not the window.
     * Borrowed (claimed user) tabs are NOT excluded: they persist as normal
     * tabs, just never under the transient agent group.
     */
    excludeTabIds?: ReadonlySet<number>
  } = {},
): PersistedTabGroupsSnapshot {
  const excludeTabIds = options.excludeTabIds ?? new Set<number>()
  // The managed 'agent' group is conversation-scoped working UI: neither the
  // group nor membership in it survives a restart.
  const agentGroupIds = new Set(groups.filter((group) => group.kind === 'agent').map((group) => group.id))
  const persistedTabs = tabs.filter((tab) => !excludeTabIds.has(tab.tabId))
  const tabIndexById = new Map(persistedTabs.map((tab, index) => [tab.tabId, index]))
  const pinnedTabIds = new Set(persistedTabs.filter((tab) => tab.pinned).map((tab) => tab.tabId))
  return {
    version: 1,
    tabs: persistedTabs.map((tab, index) => {
      const rawGroupId = tab.pinned ? null : groupIdForTab(groups, tab.tabId)
      const groupId = rawGroupId && agentGroupIds.has(rawGroupId) ? null : rawGroupId
      const openerTabIndex =
        typeof tab.openerTabId === 'number' ? tabIndexById.get(tab.openerTabId) : undefined
      const metadata = cloneJsonValue(tab.metadata)
      return {
        url: tab.url,
        ...(tab.title ? { title: tab.title } : {}),
        ...(tab.favicons?.length ? { favicons: [...tab.favicons] } : {}),
        ...(tab.navigationHistory ? { navigationHistory: tab.navigationHistory } : {}),
        ...(groupId ? { groupId } : {}),
        ...(tab.pinned ? { pinned: true } : {}),
        ...(tab.muted ? { muted: true } : {}),
        ...(tab.frozen ? { frozen: true } : {}),
        ...(tab.discarded ? { discarded: true } : {}),
        ...(tab.autoDiscardable === false ? { autoDiscardable: false } : {}),
        ...(typeof openerTabIndex === 'number' && openerTabIndex !== index
          ? { openerTabIndex }
          : {}),
        ...(metadata !== undefined ? { metadata } : {}),
      }
    }),
    groups: groups
      .filter((group) => !agentGroupIds.has(group.id))
      .map((group) => {
        const metadata = cloneJsonValue(nativeMetadataForGroup(group))
        return {
          id: group.id,
          ...(typeof group.nativeGroupId === 'number' ? { nativeGroupId: group.nativeGroupId } : {}),
          name: group.name,
          collapsed: group.collapsed,
          ...(group.color ? { color: group.color } : {}),
          createdAt: group.createdAt,
          ...(metadata !== undefined ? { metadata } : {}),
          tabIndexes: group.tabIds
            .filter((tabId) => !pinnedTabIds.has(tabId))
            .map((tabId) => tabIndexById.get(tabId))
            .filter((index): index is number => typeof index === 'number'),
        }
      })
      .filter((group) => group.tabIndexes.length > 0),
    activeTabIndex: activeTabId === null ? null : tabIndexById.get(activeTabId) ?? null,
  }
}

export function parseTabGroupsSnapshot(raw: string | null): PersistedTabGroupsSnapshot | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as Partial<PersistedTabGroupsSnapshot>
    if (parsed.version !== 1 || !Array.isArray(parsed.tabs) || !Array.isArray(parsed.groups)) {
      return null
    }
    return {
      version: 1,
      tabs: parsed.tabs
        .filter((tab): tab is PersistedTabEntry => typeof tab?.url === 'string' && tab.url.length > 0)
        .map((tab) => {
          const navigationHistory = toUserFacingPersistedNavigationHistory(
            normalizeBrowserShellNavigationHistory(tab.navigationHistory),
          )
          const metadata = cloneJsonValue(tab.metadata)
          const openerTabIndex = typeof tab.openerTabIndex === 'number' && Number.isInteger(tab.openerTabIndex)
            ? tab.openerTabIndex
            : null
          const favicons = Array.isArray(tab.favicons)
            ? tab.favicons.filter((favicon): favicon is string => typeof favicon === 'string' && favicon.length > 0)
            : []
          return {
            url: toUserFacingInternalPageUrl(tab.url),
            ...(typeof tab.title === 'string' && tab.title.length > 0
              ? { title: tab.title }
              : {}),
            ...(favicons.length > 0 ? { favicons } : {}),
            ...(navigationHistory ? { navigationHistory } : {}),
            ...(typeof tab.groupId === 'string' ? { groupId: tab.groupId } : {}),
            ...(tab.pinned === true ? { pinned: true } : {}),
            ...(tab.muted === true ? { muted: true } : {}),
            ...(tab.frozen === true ? { frozen: true } : {}),
            ...(tab.discarded === true ? { discarded: true } : {}),
            ...(tab.autoDiscardable === false ? { autoDiscardable: false } : {}),
            ...(openerTabIndex !== null && openerTabIndex >= 0
              ? { openerTabIndex }
              : {}),
            ...(metadata !== undefined ? { metadata } : {}),
          }
        }),
      groups: parsed.groups
        .filter((group): group is PersistedTabGroup =>
          typeof group?.id === 'string' &&
          typeof group.name === 'string' &&
          Array.isArray(group.tabIndexes),
        )
        .map((group) => {
          const metadata = cloneJsonValue(group.metadata)
          return {
            id: group.id,
            ...(typeof group.nativeGroupId === 'number' ? { nativeGroupId: group.nativeGroupId } : {}),
            name: group.name,
            collapsed: Boolean(group.collapsed),
            ...(typeof group.color === 'string' ? { color: group.color } : {}),
            createdAt: typeof group.createdAt === 'number' ? group.createdAt : Date.now(),
            ...(metadata !== undefined ? { metadata } : {}),
            tabIndexes: group.tabIndexes.filter((index) => Number.isInteger(index) && index >= 0),
          }
        }),
      activeTabIndex:
        typeof parsed.activeTabIndex === 'number' && parsed.activeTabIndex >= 0
          ? parsed.activeTabIndex
          : null,
    }
  } catch {
    return null
  }
}

export function restoreTabGroupsFromSnapshot(
  snapshot: PersistedTabGroupsSnapshot,
  tabIdsByIndex: readonly number[],
): TabGroup[] {
  return snapshot.groups
    .map((group) => {
      const metadata = groupMetadataFromNativeMetadata(group.metadata)
      return {
        id: metadata?.id ?? group.id,
        ...(typeof group.nativeGroupId === 'number' ? { nativeGroupId: group.nativeGroupId } : {}),
        name: metadata?.name ?? group.name,
        collapsed: group.collapsed,
        ...(group.color ? { color: group.color } : {}),
        createdAt: metadata?.createdAt ?? group.createdAt,
        ...(metadata?.pinned ? { pinned: true } : {}),
        ...(metadata?.kind ? { kind: metadata.kind } : {}),
        ...(metadata?.managed ? { managed: true } : {}),
        ...(metadata?.projectId ? { projectId: metadata.projectId } : {}),
        ...(metadata?.workspaceKind ? { workspaceKind: metadata.workspaceKind } : {}),
        tabIds: group.tabIndexes
          .map((index) => tabIdsByIndex[index])
          .filter((tabId): tabId is number => typeof tabId === 'number'),
      }
    })
    .filter((group) => group.tabIds.length > 0)
}

export function restorePinnedTabIdsFromSnapshot(
  snapshot: PersistedTabGroupsSnapshot,
  tabIdsByIndex: readonly number[],
): number[] {
  return snapshot.tabs
    .map((tab, index) => (tab.pinned ? tabIdsByIndex[index] : undefined))
    .filter((tabId): tabId is number => typeof tabId === 'number')
}

export function _resetTabGroupIdCounterForTests(): void {
  nextGroupId = 1
}
