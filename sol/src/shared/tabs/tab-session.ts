export const TAB_SESSION_LOAD_CHANNEL = 'browser-shell:tabs:session:load'
export const TAB_SESSION_SAVE_CHANNEL = 'browser-shell:tabs:session:save'
export const TAB_SESSION_FLUSH_REQUEST_EVENT = 'browser-shell:tabs:session:flush-request'
export const TAB_SESSION_FLUSH_COMPLETE_CHANNEL = 'browser-shell:tabs:session:flush-complete'
export const TAB_SESSION_INITIAL_ARGUMENT = '--browser-shell-initial-tab-session='
export const TAB_SESSION_INITIAL_ARGUMENT_MAX_BYTES = 128_000

const DEFAULT_MAX_TABS = 500
const DEFAULT_MAX_GROUPS = 200
const DEFAULT_MAX_WINDOWS = 50
const DEFAULT_MAX_NAVIGATION_ENTRIES = 100

type NormalizeLimits = {
  maxTabs?: number
  maxGroups?: number
  maxWindows?: number
  maxNavigationEntries?: number
}

export type BrowserShellPersistedWindowBounds = {
  x: number
  y: number
  width: number
  height: number
}

export type BrowserShellPersistedWindowState = {
  bounds: BrowserShellPersistedWindowBounds
  maximized?: boolean
  fullscreen?: boolean
}

export type BrowserShellPersistedTabEntry = {
  url: string
  title?: string
  navigationHistory?: BrowserShellPersistedNavigationHistory
  groupId?: string
  pinned?: boolean
  muted?: boolean
  frozen?: boolean
  discarded?: boolean
  autoDiscardable?: boolean
  openerTabIndex?: number
  chat?: BrowserShellPersistedTabChatRestoreMetadata
}

export type BrowserShellPersistedNavigationEntry = {
  url: string
  title?: string
}

export type BrowserShellPersistedNavigationHistory = {
  activeIndex: number
  entries: BrowserShellPersistedNavigationEntry[]
}

export type BrowserShellPersistedTabChatRestoreMetadata = {
  conversationId: string
  scopeId?: string
  profileId?: string
  projectPath?: string
  projectLabel?: string
  workspaceKind?: 'project' | 'worktree'
  workspaceId?: string
  sourceProjectPath?: string
  browsingSessionId?: string
  persistenceRootPath?: string
}

export type BrowserShellPersistedTabGroup = {
  id: string
  nativeGroupId?: number
  name: string
  collapsed: boolean
  color?: string
  createdAt: number
  tabIndexes: number[]
}

export type BrowserShellTabSessionSnapshot = {
  version: 1
  tabs: BrowserShellPersistedTabEntry[]
  groups: BrowserShellPersistedTabGroup[]
  activeTabIndex: number | null
  window?: BrowserShellPersistedWindowState
}

export type BrowserShellProfileWindowSession = Omit<BrowserShellTabSessionSnapshot, 'version'> & {
  id: string
  updatedAt: number
}

export type BrowserShellProfileTabSessionSnapshot = {
  version: 1
  windows: BrowserShellProfileWindowSession[]
  lastActiveWindowId: string | null
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

function numberValue(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function nonNegativeIntegerValue(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : undefined
}

function positiveNumberValue(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined
}

export function normalizeBrowserShellNavigationHistory(
  value: unknown,
  maxEntries = DEFAULT_MAX_NAVIGATION_ENTRIES,
): BrowserShellPersistedNavigationHistory | undefined {
  if (!value || typeof value !== 'object') return undefined
  const record = value as Record<string, unknown>
  const entries = (Array.isArray(record['entries']) ? record['entries'] : [])
    .map((entry): BrowserShellPersistedNavigationEntry | null => {
      if (!entry || typeof entry !== 'object') return null
      const entryRecord = entry as Record<string, unknown>
      const url = stringValue(entryRecord['url'])
      if (!url) return null
      const title = stringValue(entryRecord['title'])
      return {
        url,
        ...(title ? { title } : {}),
      }
    })
    .filter((entry): entry is BrowserShellPersistedNavigationEntry => Boolean(entry))
    .slice(0, maxEntries)
  const activeIndex = nonNegativeIntegerValue(record['activeIndex'])
  if (
    entries.length === 0 ||
    typeof activeIndex !== 'number' ||
    activeIndex >= entries.length
  ) {
    return undefined
  }
  return {
    activeIndex,
    entries,
  }
}

function normalizeTab(
  value: unknown,
  maxNavigationEntries = DEFAULT_MAX_NAVIGATION_ENTRIES,
): BrowserShellPersistedTabEntry | null {
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  const url = stringValue(record['url'])
  if (!url) return null
  const title = stringValue(record['title'])
  const navigationHistory = normalizeBrowserShellNavigationHistory(
    record['navigationHistory'],
    maxNavigationEntries,
  )
  const groupId = stringValue(record['groupId'])
  const pinned = record['pinned'] === true
  const muted = record['muted'] === true
  const frozen = record['frozen'] === true
  const discarded = record['discarded'] === true
  const autoDiscardable = record['autoDiscardable'] === false ? false : undefined
  const openerTabIndex = nonNegativeIntegerValue(record['openerTabIndex'])
  const chat = normalizeTabChatRestoreMetadata(record['chat'])
  return {
    url,
    ...(title ? { title } : {}),
    ...(navigationHistory ? { navigationHistory } : {}),
    ...(groupId ? { groupId } : {}),
    ...(pinned ? { pinned: true } : {}),
    ...(muted ? { muted: true } : {}),
    ...(frozen ? { frozen: true } : {}),
    ...(discarded ? { discarded: true } : {}),
    ...(autoDiscardable === false ? { autoDiscardable: false } : {}),
    ...(typeof openerTabIndex === 'number' ? { openerTabIndex } : {}),
    ...(chat ? { chat } : {}),
  }
}

function normalizeTabChatRestoreMetadata(
  value: unknown,
): BrowserShellPersistedTabChatRestoreMetadata | undefined {
  if (!value || typeof value !== 'object') return undefined
  const record = value as Record<string, unknown>
  const conversationId = stringValue(record['conversationId'])
  if (!conversationId) return undefined
  const scopeId = stringValue(record['scopeId'])
  const profileId = stringValue(record['profileId'])
  const projectPath = stringValue(record['projectPath'])
  const projectLabel = stringValue(record['projectLabel'])
  const workspaceKind =
    record['workspaceKind'] === 'project' || record['workspaceKind'] === 'worktree'
      ? record['workspaceKind']
      : undefined
  const workspaceId = stringValue(record['workspaceId'])
  const sourceProjectPath = stringValue(record['sourceProjectPath'])
  const browsingSessionId = stringValue(record['browsingSessionId'])
  const persistenceRootPath = stringValue(record['persistenceRootPath'])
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

function normalizeGroup(value: unknown, maxTabs: number): BrowserShellPersistedTabGroup | null {
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  const id = stringValue(record['id'])
  const name = stringValue(record['name'])
  if (!id || !name) return null
  const rawTabIndexes = Array.isArray(record['tabIndexes'])
    ? record['tabIndexes']
    : []
  const tabIndexes = rawTabIndexes
    .filter((index): index is number =>
      typeof index === 'number' && Number.isInteger(index) && index >= 0)
    .slice(0, maxTabs)
  if (tabIndexes.length === 0) return null
  const nativeGroupId = numberValue(record['nativeGroupId'])
  const color = stringValue(record['color'])
  return {
    id,
    ...(nativeGroupId && nativeGroupId > 0 ? { nativeGroupId } : {}),
    name,
    collapsed: Boolean(record['collapsed']),
    ...(color ? { color } : {}),
    createdAt: numberValue(record['createdAt']) ?? Date.now(),
    tabIndexes,
  }
}

function normalizeWindowBounds(value: unknown): BrowserShellPersistedWindowBounds | null {
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  const x = numberValue(record['x'])
  const y = numberValue(record['y'])
  const width = positiveNumberValue(record['width'])
  const height = positiveNumberValue(record['height'])
  if (
    typeof x !== 'number' ||
    typeof y !== 'number' ||
    typeof width !== 'number' ||
    typeof height !== 'number'
  ) {
    return null
  }
  return { x, y, width, height }
}

function normalizeWindowState(value: unknown): BrowserShellPersistedWindowState | undefined {
  if (!value || typeof value !== 'object') return undefined
  const record = value as Record<string, unknown>
  const bounds = normalizeWindowBounds(record['bounds'])
  if (!bounds) return undefined
  return {
    bounds,
    ...(record['maximized'] === true ? { maximized: true } : {}),
    ...(record['fullscreen'] === true ? { fullscreen: true } : {}),
  }
}

export function normalizeBrowserShellTabSessionSnapshot(
  value: unknown,
  limits: NormalizeLimits = {},
): BrowserShellTabSessionSnapshot | null {
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  if (record['version'] !== 1) return null
  const maxTabs = limits.maxTabs ?? DEFAULT_MAX_TABS
  const maxGroups = limits.maxGroups ?? DEFAULT_MAX_GROUPS
  const maxNavigationEntries = limits.maxNavigationEntries ?? DEFAULT_MAX_NAVIGATION_ENTRIES
  const tabs = (Array.isArray(record['tabs']) ? record['tabs'] : [])
    .map((tab) => normalizeTab(tab, maxNavigationEntries))
    .filter((tab): tab is BrowserShellPersistedTabEntry => Boolean(tab))
    .slice(0, maxTabs)
  if (tabs.length === 0) return null
  const groups = (Array.isArray(record['groups']) ? record['groups'] : [])
    .map((group) => normalizeGroup(group, maxTabs))
    .filter((group): group is BrowserShellPersistedTabGroup => Boolean(group))
    .slice(0, maxGroups)
  const activeTabIndex =
    typeof record['activeTabIndex'] === 'number' &&
    Number.isInteger(record['activeTabIndex']) &&
    record['activeTabIndex'] >= 0 &&
    record['activeTabIndex'] < tabs.length
      ? record['activeTabIndex']
      : null
  const window = normalizeWindowState(record['window'])
  return {
    version: 1,
    tabs,
    groups,
    activeTabIndex,
    ...(window ? { window } : {}),
  }
}

function normalizeProfileWindowSession(
  value: unknown,
  limits: NormalizeLimits,
): BrowserShellProfileWindowSession | null {
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  const id = stringValue(record['id'])
  if (!id) return null
  const snapshot = normalizeBrowserShellTabSessionSnapshot({
    version: 1,
    tabs: record['tabs'],
    groups: record['groups'],
    activeTabIndex: record['activeTabIndex'],
    window: record['window'],
  }, limits)
  if (!snapshot) return null
  return {
    id,
    updatedAt: numberValue(record['updatedAt']) ?? Date.now(),
    tabs: snapshot.tabs,
    groups: snapshot.groups,
    activeTabIndex: snapshot.activeTabIndex,
    ...(snapshot.window ? { window: snapshot.window } : {}),
  }
}

export function normalizeBrowserShellProfileTabSessionSnapshot(
  value: unknown,
  limits: NormalizeLimits = {},
): BrowserShellProfileTabSessionSnapshot | null {
  const legacyWindow = normalizeBrowserShellTabSessionSnapshot(value, limits)
  if (legacyWindow) {
    const id = stringValue((value as Record<string, unknown>)?.['id']) ?? 'window-1'
    return {
      version: 1,
      windows: [{
        id,
        updatedAt: numberValue((value as Record<string, unknown>)?.['updatedAt']) ?? 0,
        tabs: legacyWindow.tabs,
        groups: legacyWindow.groups,
        activeTabIndex: legacyWindow.activeTabIndex,
        ...(legacyWindow.window ? { window: legacyWindow.window } : {}),
      }],
      lastActiveWindowId: id,
    }
  }

  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  if (record['version'] !== 1 || !Array.isArray(record['windows'])) return null
  const maxWindows = limits.maxWindows ?? DEFAULT_MAX_WINDOWS
  const seenWindowIds = new Set<string>()
  const windows = record['windows']
    .map((window) => normalizeProfileWindowSession(window, limits))
    .filter((window): window is BrowserShellProfileWindowSession => {
      if (!window || seenWindowIds.has(window.id)) return false
      seenWindowIds.add(window.id)
      return true
    })
    .slice(0, maxWindows)
  if (windows.length === 0) return null
  const requestedLastActiveWindowId = stringValue(record['lastActiveWindowId'])
  const lastActiveWindowId =
    requestedLastActiveWindowId && windows.some((window) => window.id === requestedLastActiveWindowId)
      ? requestedLastActiveWindowId
      : windows[0].id
  return {
    version: 1,
    windows,
    lastActiveWindowId,
  }
}

export function tabSessionSnapshotForProfileWindow(
  snapshot: BrowserShellProfileTabSessionSnapshot | null,
  windowId?: string | null,
): BrowserShellTabSessionSnapshot | null {
  if (!snapshot?.windows.length) return null
  const selected =
    (windowId ? snapshot.windows.find((window) => window.id === windowId) : null) ??
    (snapshot.lastActiveWindowId
      ? snapshot.windows.find((window) => window.id === snapshot.lastActiveWindowId)
      : null) ??
    [...snapshot.windows].sort((left, right) => right.updatedAt - left.updatedAt)[0] ??
    null
  if (!selected) return null
  return {
    version: 1,
    tabs: selected.tabs,
    groups: selected.groups,
    activeTabIndex: selected.activeTabIndex,
    ...(selected.window ? { window: selected.window } : {}),
  }
}

export function orderBrowserShellProfileWindowsForStartup(
  windows: BrowserShellProfileWindowSession[],
  lastActiveWindowId: string | null,
): BrowserShellProfileWindowSession[] {
  return [...windows].sort((left, right) => {
    if (lastActiveWindowId) {
      if (left.id === lastActiveWindowId && right.id !== lastActiveWindowId) return 1
      if (right.id === lastActiveWindowId && left.id !== lastActiveWindowId) return -1
    }
    return left.updatedAt - right.updatedAt
  })
}

export function upsertProfileWindowSession(
  profileSnapshot: BrowserShellProfileTabSessionSnapshot | null,
  windowId: string,
  windowSnapshot: BrowserShellTabSessionSnapshot,
  options: {
    active?: boolean
    maxWindows?: number
    updatedAt?: number
  } = {},
): BrowserShellProfileTabSessionSnapshot {
  const updatedAt = options.updatedAt ?? Date.now()
  const nextWindow: BrowserShellProfileWindowSession = {
    id: windowId,
    updatedAt,
    tabs: windowSnapshot.tabs,
    groups: windowSnapshot.groups,
    activeTabIndex: windowSnapshot.activeTabIndex,
    ...(windowSnapshot.window ? { window: windowSnapshot.window } : {}),
  }
  const previousWindows = profileSnapshot?.windows ?? []
  const windows = [
    nextWindow,
    ...previousWindows.filter((window) => window.id !== windowId),
  ]
    .sort((left, right) => right.updatedAt - left.updatedAt)
    .slice(0, options.maxWindows ?? DEFAULT_MAX_WINDOWS)
  const previousLastActiveWindowId = profileSnapshot?.lastActiveWindowId ?? null
  const lastActiveWindowId =
    options.active === false && previousLastActiveWindowId &&
      windows.some((window) => window.id === previousLastActiveWindowId)
      ? previousLastActiveWindowId
      : windowId
  return {
    version: 1,
    windows,
    lastActiveWindowId,
  }
}
