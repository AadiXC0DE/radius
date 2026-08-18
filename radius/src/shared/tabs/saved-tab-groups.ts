export const SAVED_TAB_GROUPS_LIST_CHANNEL = 'browser-shell:tabs:saved-groups:list'
export const SAVED_TAB_GROUPS_ENSURE_CHANNEL = 'browser-shell:tabs:saved-groups:ensure'
export const SAVED_TAB_GROUPS_SAVE_CHANNEL = 'browser-shell:tabs:saved-groups:save'
export const SAVED_TAB_GROUPS_OPEN_CHANNEL = 'browser-shell:tabs:saved-groups:open'
export const SAVED_TAB_GROUPS_REMOVE_CHANNEL = 'browser-shell:tabs:saved-groups:remove'

export type BrowserShellSavedTabGroupTab = {
  id: string
  localTabId?: number
  url: string
  title: string
  position?: number
  createdAt: number
  updatedAt: number
}

export type BrowserShellSavedTabGroup = {
  id: string
  localGroupId?: number
  title: string
  color: string
  pinned: boolean
  shared: boolean
  position?: number
  createdAt: number
  updatedAt: number
  tabs: BrowserShellSavedTabGroupTab[]
}

export type BrowserShellSavedTabGroupsListRequest = {
  maxEntries?: number
}

export type BrowserShellSavedTabGroupEnsureRequest = {
  id?: string
  projectId?: string
  title: string
  color?: string
  pinned?: boolean
  position?: number
  localGroupId?: number | null
}

export type BrowserShellSavedTabGroupMetadata = {
  version: 1
  groups: Record<string, { projectId: string }>
}

export function normalizeBrowserShellSavedTabGroupMetadata(
  value: unknown,
): BrowserShellSavedTabGroupMetadata {
  const record = value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
  const rawGroups = record.groups && typeof record.groups === 'object' && !Array.isArray(record.groups)
    ? record.groups as Record<string, unknown>
    : {}
  const groups: BrowserShellSavedTabGroupMetadata['groups'] = {}
  for (const [savedGroupId, rawMetadata] of Object.entries(rawGroups)) {
    if (!savedGroupId.trim() || !rawMetadata || typeof rawMetadata !== 'object' || Array.isArray(rawMetadata)) {
      continue
    }
    const projectId = (rawMetadata as Record<string, unknown>).projectId
    if (typeof projectId !== 'string' || !projectId.trim()) continue
    groups[savedGroupId] = { projectId: projectId.trim() }
  }
  return { version: 1, groups }
}

export function savedTabGroupIdForProject(
  metadata: BrowserShellSavedTabGroupMetadata,
  projectId: string,
): string | null {
  const normalizedProjectId = projectId.trim()
  if (!normalizedProjectId) return null
  return Object.entries(metadata.groups)
    .find(([, groupMetadata]) => groupMetadata.projectId === normalizedProjectId)?.[0] ?? null
}

export function savedTabGroupEnsureCandidateIds(
  linkedSavedGroupId: string | null | undefined,
  requestedSavedGroupId: string | null | undefined,
): string[] {
  return [...new Set([linkedSavedGroupId, requestedSavedGroupId]
    .filter((savedGroupId): savedGroupId is string => Boolean(savedGroupId?.trim())))]
}

export function linkSavedTabGroupToProject(
  metadata: BrowserShellSavedTabGroupMetadata,
  savedGroupId: string,
  projectId: string,
): BrowserShellSavedTabGroupMetadata {
  const normalizedSavedGroupId = savedGroupId.trim()
  const normalizedProjectId = projectId.trim()
  if (!normalizedSavedGroupId || !normalizedProjectId) return metadata
  const groups = Object.fromEntries(
    Object.entries(metadata.groups).filter(([candidateId, groupMetadata]) => (
      candidateId !== normalizedSavedGroupId && groupMetadata.projectId !== normalizedProjectId
    )),
  )
  groups[normalizedSavedGroupId] = { projectId: normalizedProjectId }
  return { version: 1, groups }
}

export function unlinkSavedTabGroupMetadata(
  metadata: BrowserShellSavedTabGroupMetadata,
  savedGroupId: string,
): BrowserShellSavedTabGroupMetadata {
  const groups = { ...metadata.groups }
  delete groups[savedGroupId]
  return { version: 1, groups }
}

export type BrowserShellSavedTabGroupSaveRequest = {
  groupId: number
}

export type BrowserShellSavedTabGroupOpenRequest = {
  id: string
  windowId?: number
}

export type BrowserShellSavedTabGroupOpenResponse = {
  opened: boolean
  id: string
  localGroupId?: number
}

export type BrowserShellSavedTabGroupRemoveRequest = {
  id: string
}

export type BrowserShellSavedTabGroupRemoveResponse = {
  removed: boolean
  id: string
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

function finiteNumberValue(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function nonNegativeIntegerValue(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : undefined
}

function booleanValue(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined
}

function boundedLimit(value: number | undefined, fallback: number, maximum: number): number {
  return Math.max(0, Math.min(value ?? fallback, maximum))
}

export function normalizeBrowserShellSavedTabGroupTab(
  value: unknown,
): BrowserShellSavedTabGroupTab | null {
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  const id = stringValue(record['id'])
  const url = stringValue(record['url'])
  const title = stringValue(record['title'])
  const createdAt = finiteNumberValue(record['createdAt'])
  const updatedAt = finiteNumberValue(record['updatedAt'])
  if (!id || !url || !title || createdAt === undefined || updatedAt === undefined) {
    return null
  }
  const localTabId = nonNegativeIntegerValue(record['localTabId'])
  const position = nonNegativeIntegerValue(record['position'])
  return {
    id,
    ...(localTabId !== undefined ? { localTabId } : {}),
    url,
    title,
    ...(position !== undefined ? { position } : {}),
    createdAt,
    updatedAt,
  }
}

export function normalizeBrowserShellSavedTabGroup(
  value: unknown,
): BrowserShellSavedTabGroup | null {
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  const id = stringValue(record['id'])
  const title = stringValue(record['title'])
  const color = stringValue(record['color'])
  const pinned = booleanValue(record['pinned'])
  const shared = booleanValue(record['shared'])
  const createdAt = finiteNumberValue(record['createdAt'])
  const updatedAt = finiteNumberValue(record['updatedAt'])
  if (
    !id ||
    !title ||
    !color ||
    pinned === undefined ||
    shared === undefined ||
    createdAt === undefined ||
    updatedAt === undefined ||
    !Array.isArray(record['tabs'])
  ) {
    return null
  }
  const tabs = record['tabs']
    .map((tab) => normalizeBrowserShellSavedTabGroupTab(tab))
    .filter((tab): tab is BrowserShellSavedTabGroupTab => tab !== null)
  const localGroupId = nonNegativeIntegerValue(record['localGroupId'])
  const position = nonNegativeIntegerValue(record['position'])
  return {
    id,
    ...(localGroupId !== undefined ? { localGroupId } : {}),
    title,
    color,
    pinned,
    shared,
    ...(position !== undefined ? { position } : {}),
    createdAt,
    updatedAt,
    tabs,
  }
}

export function normalizeBrowserShellSavedTabGroups(
  value: unknown,
  options: BrowserShellSavedTabGroupsListRequest = {},
): BrowserShellSavedTabGroup[] {
  if (!Array.isArray(value)) return []
  const maxEntries = boundedLimit(options.maxEntries, 100, 1000)
  return value
    .map((group) => normalizeBrowserShellSavedTabGroup(group))
    .filter((group): group is BrowserShellSavedTabGroup => group !== null)
    .sort((left, right) => right.updatedAt - left.updatedAt)
    .slice(0, maxEntries)
}
