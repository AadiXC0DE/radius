export const SAVED_TAB_GROUPS_LIST_CHANNEL = 'browser-shell:tabs:saved-groups:list'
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
