import { app, BrowserWindow, ipcMain, session, type Session } from 'electron'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs'
import { dirname } from 'path'
import { getProfileRegistry } from '@main/features/profiles/registry/profile-registry'
import { recentlyClosedTabsCandidatePaths } from '@main/features/tabs/tab-session-paths'
import {
  RECENTLY_CLOSED_TABS_CLEAR_CHANNEL,
  RECENTLY_CLOSED_ENTRIES_REMOVE_CHANNEL,
  RECENTLY_CLOSED_TAB_GROUPS_RECORD_CHANNEL,
  RECENTLY_CLOSED_TABS_LIST_CHANNEL,
  RECENTLY_CLOSED_TABS_RECORD_CHANNEL,
  RECENTLY_CLOSED_WINDOWS_RESTORE_CHANNEL,
  normalizeBrowserShellRecentlyClosedTabGroupEntry,
  normalizeBrowserShellRecentlyClosedTabEntry,
  normalizeBrowserShellRecentlyClosedTabsSnapshot,
  normalizeBrowserShellRecentlyClosedWindowEntry,
  type BrowserShellRecentlyClosedEntryRemoveRequest,
  type BrowserShellRecentlyClosedEntryType,
  type BrowserShellRecentlyClosedTabGroupEntry,
  type BrowserShellRecentlyClosedTabGroupRecordRequest,
  type BrowserShellRecentlyClosedTabEntry,
  type BrowserShellRecentlyClosedTabRecordRequest,
  type BrowserShellRecentlyClosedTabsListRequest,
  type BrowserShellRecentlyClosedTabsSnapshot,
  type BrowserShellRecentlyClosedWindowEntry,
  type BrowserShellRecentlyClosedWindowRecordRequest,
  type BrowserShellRecentlyClosedWindowRestoreRequest,
  type BrowserShellRecentlyClosedWindowRestoreResponse,
} from '@shared/tabs/recently-closed'

type ResolveProfileId = (windowId: number) => string | null
type RestoreClosedWindow = (
  profileId: string | null,
  entry: BrowserShellRecentlyClosedWindowEntry
) => { windowId: number } | null
type RegisterRecentlyClosedTabHandlersOptions = {
  onChanged?: (profileId: string | null) => void
  restoreWindow?: RestoreClosedWindow
  shouldPersistProfile?: (profileId: string | null) => boolean
}
type BrowserProfileSession = Session & {
  getBrowserProfile?: () => { storagePath?: string }
  getBrowserRecentlyClosedEntries?: (
    request?: BrowserShellRecentlyClosedTabsListRequest,
  ) => BrowserShellRecentlyClosedTabsSnapshot
  setBrowserRecentlyClosedEntries?: (
    snapshot: BrowserShellRecentlyClosedTabsSnapshot,
  ) => void
  recordBrowserRecentlyClosedTab?: (
    entry: BrowserShellRecentlyClosedTabEntry,
  ) => BrowserShellRecentlyClosedTabsSnapshot
  recordBrowserRecentlyClosedTabGroup?: (
    entry: BrowserShellRecentlyClosedTabGroupEntry,
  ) => BrowserShellRecentlyClosedTabsSnapshot
  recordBrowserRecentlyClosedWindow?: (
    entry: BrowserShellRecentlyClosedWindowEntry,
  ) => BrowserShellRecentlyClosedTabsSnapshot
  removeBrowserRecentlyClosedEntry?: (
    entryId: string,
    options?: { type?: 'tab' | 'tabGroup' | 'window' },
  ) => BrowserShellRecentlyClosedTabsSnapshot
  clearBrowserRecentlyClosedEntries?: () => void
}

const MAX_RECENTLY_CLOSED_TABS = 100
const MAX_RECENTLY_CLOSED_TAB_GROUPS = 50
const MAX_RECENTLY_CLOSED_WINDOWS = 50

function profileSessionFor(profileId: string | null): BrowserProfileSession | null {
  const registry = getProfileRegistry()
  const resolvedProfileId =
    profileId && profileId.trim() ? profileId : registry.getDefaultProfileId()
  const profile = resolvedProfileId ? registry.getProfile(resolvedProfileId) : null
  return profile ? session.fromPartition(profile.partition) as BrowserProfileSession : null
}

function profileStoragePathFor(profileId: string | null): string | null {
  const registry = getProfileRegistry()
  const resolvedProfileId =
    profileId && profileId.trim() ? profileId : registry.getDefaultProfileId()
  const profile = resolvedProfileId ? registry.getProfile(resolvedProfileId) : null
  if (!profile) return null
  if (profile.storagePath) return profile.storagePath
  return profileSessionFor(profileId)?.getBrowserProfile?.().storagePath ?? null
}

function recentlyClosedPathsFor(profileId: string | null): string[] {
  return recentlyClosedTabsCandidatePaths({
    userDataPath: app.getPath('userData'),
    profileId,
    profileStoragePath: profileStoragePathFor(profileId),
  })
}

function emptySnapshot(): BrowserShellRecentlyClosedTabsSnapshot {
  return {
    version: 1,
    tabs: [],
    tabGroups: [],
    windows: [],
  }
}

function snapshotHasEntries(snapshot: BrowserShellRecentlyClosedTabsSnapshot): boolean {
  return snapshot.tabs.length > 0 || snapshot.tabGroups.length > 0 || snapshot.windows.length > 0
}

function readSnapshotFromFiles(profileId: string | null): BrowserShellRecentlyClosedTabsSnapshot {
  for (const filePath of recentlyClosedPathsFor(profileId)) {
    if (!existsSync(filePath)) continue
    try {
      return normalizeBrowserShellRecentlyClosedTabsSnapshot(
        JSON.parse(readFileSync(filePath, 'utf8')),
        {
          maxTabs: MAX_RECENTLY_CLOSED_TABS,
          maxEntries: MAX_RECENTLY_CLOSED_TAB_GROUPS,
          maxWindows: MAX_RECENTLY_CLOSED_WINDOWS,
        },
      ) ?? emptySnapshot()
    } catch (error) {
      console.warn('[browser-shell] failed to load recently closed tabs', error)
      return emptySnapshot()
    }
  }
  return emptySnapshot()
}

function readSnapshot(
  profileId: string | null,
  request: BrowserShellRecentlyClosedTabsListRequest = {},
): BrowserShellRecentlyClosedTabsSnapshot {
  const profileSession = profileSessionFor(profileId)
  if (profileSession?.getBrowserRecentlyClosedEntries) {
    try {
      const sessionSnapshot = normalizeBrowserShellRecentlyClosedTabsSnapshot(
        profileSession.getBrowserRecentlyClosedEntries(request),
        request,
      ) ?? emptySnapshot()
      if (snapshotHasEntries(sessionSnapshot)) {
        return sessionSnapshot
      }
      const fallbackSnapshot = readSnapshotFromFiles(profileId)
      if (snapshotHasEntries(fallbackSnapshot) && profileSession.setBrowserRecentlyClosedEntries) {
        profileSession.setBrowserRecentlyClosedEntries(fallbackSnapshot)
      }
      return fallbackSnapshot
    } catch (error) {
      console.warn('[browser-shell] failed to load recently closed tabs through session API', error)
    }
  }
  return readSnapshotFromFiles(profileId)
}

function writeSnapshot(
  profileId: string | null,
  snapshot: BrowserShellRecentlyClosedTabsSnapshot,
): BrowserShellRecentlyClosedTabsSnapshot {
  const normalized = normalizeBrowserShellRecentlyClosedTabsSnapshot(snapshot, {
    maxTabs: MAX_RECENTLY_CLOSED_TABS,
    maxEntries: MAX_RECENTLY_CLOSED_TAB_GROUPS,
    maxWindows: MAX_RECENTLY_CLOSED_WINDOWS,
  }) ?? emptySnapshot()
  const profileSession = profileSessionFor(profileId)
  if (profileSession?.setBrowserRecentlyClosedEntries) {
    try {
      profileSession.setBrowserRecentlyClosedEntries(normalized)
      return normalized
    } catch (error) {
      console.warn('[browser-shell] failed to save recently closed tabs through session API', error)
    }
  }
  const filePath = recentlyClosedPathsFor(profileId)[0]
  mkdirSync(dirname(filePath), { recursive: true })
  const tempPath = `${filePath}.${process.pid}.tmp`
  writeFileSync(tempPath, `${JSON.stringify(normalized)}\n`)
  renameSync(tempPath, filePath)
  return normalized
}

function createRecentlyClosedTabId(closedAt: number): string {
  return `closed-tab-${closedAt.toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

function createRecentlyClosedWindowId(closedAt: number): string {
  return `closed-window-${closedAt.toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

function createRecentlyClosedTabGroupId(closedAt: number): string {
  return `closed-tab-group-${closedAt.toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

export function recordRecentlyClosedTab(
  profileId: string | null,
  request: BrowserShellRecentlyClosedTabRecordRequest,
): BrowserShellRecentlyClosedTabEntry | null {
  const closedAt = Date.now()
  const entry = normalizeBrowserShellRecentlyClosedTabEntry({
    ...request,
    id: request.id || createRecentlyClosedTabId(closedAt),
    closedAt: request.closedAt ?? closedAt,
  })
  if (!entry) return null

  const current = readSnapshot(profileId)
  const profileSession = profileSessionFor(profileId)
  if (profileSession?.recordBrowserRecentlyClosedTab) {
    try {
      profileSession.recordBrowserRecentlyClosedTab(entry)
      return entry
    } catch (error) {
      console.warn('[browser-shell] failed to record recently closed tab through session API', error)
    }
  }
  writeSnapshot(profileId, {
    version: 1,
    tabs: [
      entry,
      ...current.tabs.filter((candidate) => candidate.id !== entry.id),
    ],
    tabGroups: current.tabGroups,
    windows: current.windows,
  })
  return entry
}

export function recordRecentlyClosedTabGroup(
  profileId: string | null,
  request: BrowserShellRecentlyClosedTabGroupRecordRequest,
): BrowserShellRecentlyClosedTabGroupEntry | null {
  const closedAt = Date.now()
  const tabEntries = request.tabs
    .map((tab, index) => normalizeBrowserShellRecentlyClosedTabEntry({
      ...tab,
      id: tab.id || `${createRecentlyClosedTabGroupId(closedAt)}-tab-${index}`,
      closedAt: tab.closedAt ?? closedAt,
      groupId: tab.groupId ?? request.groupId,
    }))
    .filter((entry): entry is BrowserShellRecentlyClosedTabEntry => Boolean(entry))
  const entry = normalizeBrowserShellRecentlyClosedTabGroupEntry({
    ...request,
    id: request.id || createRecentlyClosedTabGroupId(closedAt),
    closedAt: request.closedAt ?? closedAt,
    tabs: tabEntries,
  })
  if (!entry) return null

  const current = readSnapshot(profileId)
  const profileSession = profileSessionFor(profileId)
  if (profileSession?.recordBrowserRecentlyClosedTabGroup) {
    try {
      profileSession.recordBrowserRecentlyClosedTabGroup(entry)
      return entry
    } catch (error) {
      console.warn('[browser-shell] failed to record recently closed tab group through session API', error)
    }
  }
  writeSnapshot(profileId, {
    version: 1,
    tabs: current.tabs,
    tabGroups: [
      entry,
      ...current.tabGroups.filter((candidate) => candidate.id !== entry.id),
    ],
    windows: current.windows,
  })
  return entry
}

export function recordRecentlyClosedWindow(
  profileId: string | null,
  request: BrowserShellRecentlyClosedWindowRecordRequest,
): BrowserShellRecentlyClosedWindowEntry | null {
  const closedAt = Date.now()
  const entry = normalizeBrowserShellRecentlyClosedWindowEntry({
    ...request,
    id: request.id || createRecentlyClosedWindowId(closedAt),
    closedAt: request.closedAt ?? closedAt,
  })
  if (!entry) return null

  const current = readSnapshot(profileId)
  const profileSession = profileSessionFor(profileId)
  if (profileSession?.recordBrowserRecentlyClosedWindow) {
    try {
      profileSession.recordBrowserRecentlyClosedWindow(entry)
      return entry
    } catch (error) {
      console.warn('[browser-shell] failed to record recently closed window through session API', error)
    }
  }
  writeSnapshot(profileId, {
    version: 1,
    tabs: current.tabs,
    tabGroups: current.tabGroups,
    windows: [
      entry,
      ...current.windows.filter((candidate) => candidate.id !== entry.id),
    ],
  })
  return entry
}

export function listRecentlyClosedTabs(
  profileId: string | null,
  request: BrowserShellRecentlyClosedTabsListRequest = {},
): BrowserShellRecentlyClosedTabsSnapshot {
  const options = typeof request.maxEntries === 'number'
    ? { maxTabs: request.maxEntries }
    : {}
  return normalizeBrowserShellRecentlyClosedTabsSnapshot(readSnapshot(profileId, request), options) ?? emptySnapshot()
}

export function readRecentlyClosedWindow(
  profileId: string | null,
  entryId: string,
): BrowserShellRecentlyClosedWindowEntry | null {
  if (!entryId.trim()) return null
  return readSnapshot(profileId).windows.find((entry) => entry.id === entryId) ?? null
}

function recentlyClosedEntryExists(
  snapshot: BrowserShellRecentlyClosedTabsSnapshot,
  entryId: string,
  type?: BrowserShellRecentlyClosedEntryType,
): boolean {
  if (type === 'tab') return snapshot.tabs.some((entry) => entry.id === entryId)
  if (type === 'tabGroup') return snapshot.tabGroups.some((entry) => entry.id === entryId)
  if (type === 'window') return snapshot.windows.some((entry) => entry.id === entryId)
  return snapshot.tabs.some((entry) => entry.id === entryId) ||
    snapshot.tabGroups.some((entry) => entry.id === entryId) ||
    snapshot.windows.some((entry) => entry.id === entryId)
}

function removeRecentlyClosedEntryFromSnapshot(
  snapshot: BrowserShellRecentlyClosedTabsSnapshot,
  entryId: string,
  type?: BrowserShellRecentlyClosedEntryType,
): BrowserShellRecentlyClosedTabsSnapshot {
  return {
    version: 1,
    tabs: type && type !== 'tab'
      ? snapshot.tabs
      : snapshot.tabs.filter((entry) => entry.id !== entryId),
    tabGroups: type && type !== 'tabGroup'
      ? snapshot.tabGroups
      : snapshot.tabGroups.filter((entry) => entry.id !== entryId),
    windows: type && type !== 'window'
      ? snapshot.windows
      : snapshot.windows.filter((entry) => entry.id !== entryId),
  }
}

export function removeRecentlyClosedEntry(
  profileId: string | null,
  entryId: string,
  type?: BrowserShellRecentlyClosedEntryType,
): BrowserShellRecentlyClosedTabsSnapshot {
  if (!entryId.trim()) return readSnapshot(profileId)
  const current = readSnapshot(profileId)
  if (!recentlyClosedEntryExists(current, entryId, type)) return current

  const profileSession = profileSessionFor(profileId)
  if (profileSession?.removeBrowserRecentlyClosedEntry) {
    try {
      const snapshot = profileSession.removeBrowserRecentlyClosedEntry(entryId, type ? { type } : undefined)
      return normalizeBrowserShellRecentlyClosedTabsSnapshot(snapshot, {
        maxTabs: MAX_RECENTLY_CLOSED_TABS,
        maxEntries: MAX_RECENTLY_CLOSED_TAB_GROUPS,
        maxWindows: MAX_RECENTLY_CLOSED_WINDOWS,
      }) ?? emptySnapshot()
    } catch (error) {
      console.warn('[browser-shell] failed to remove recently closed entry through session API', error)
    }
  }
  return writeSnapshot(profileId, removeRecentlyClosedEntryFromSnapshot(current, entryId, type))
}

export function removeRecentlyClosedWindow(
  profileId: string | null,
  entryId: string,
): BrowserShellRecentlyClosedWindowEntry | null {
  if (!entryId.trim()) return null
  const current = readSnapshot(profileId)
  const removed = current.windows.find((entry) => entry.id === entryId) ?? null
  if (!removed) return null
  removeRecentlyClosedEntry(profileId, entryId, 'window')
  return removed
}

export function clearRecentlyClosedTabs(profileId: string | null): BrowserShellRecentlyClosedTabsSnapshot {
  const profileSession = profileSessionFor(profileId)
  if (profileSession?.clearBrowserRecentlyClosedEntries) {
    try {
      profileSession.clearBrowserRecentlyClosedEntries()
      return emptySnapshot()
    } catch (error) {
      console.warn('[browser-shell] failed to clear recently closed tabs through session API', error)
    }
  }
  return writeSnapshot(profileId, emptySnapshot())
}

export function registerRecentlyClosedTabHandlers(
  resolveProfileId: ResolveProfileId,
  options: RegisterRecentlyClosedTabHandlersOptions = {},
): void {
  const shouldPersistProfile = options.shouldPersistProfile ?? (() => true)
  ipcMain.handle(RECENTLY_CLOSED_TABS_RECORD_CHANNEL, (event, request: unknown) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    const profileId = window ? resolveProfileId(window.id) : null
    if (!shouldPersistProfile(profileId)) return null
    const entry = recordRecentlyClosedTab(profileId, request as BrowserShellRecentlyClosedTabRecordRequest)
    if (entry) options.onChanged?.(profileId)
    return entry
  })
  ipcMain.handle(RECENTLY_CLOSED_TAB_GROUPS_RECORD_CHANNEL, (event, request: unknown) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    const profileId = window ? resolveProfileId(window.id) : null
    if (!shouldPersistProfile(profileId)) return null
    const entry = recordRecentlyClosedTabGroup(profileId, request as BrowserShellRecentlyClosedTabGroupRecordRequest)
    if (entry) options.onChanged?.(profileId)
    return entry
  })
  ipcMain.handle(RECENTLY_CLOSED_TABS_LIST_CHANNEL, (event, request: unknown) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    const profileId = window ? resolveProfileId(window.id) : null
    if (!shouldPersistProfile(profileId)) return emptySnapshot()
    return listRecentlyClosedTabs(profileId, request as BrowserShellRecentlyClosedTabsListRequest)
  })
  ipcMain.handle(RECENTLY_CLOSED_TABS_CLEAR_CHANNEL, (event) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    const profileId = window ? resolveProfileId(window.id) : null
    if (!shouldPersistProfile(profileId)) return emptySnapshot()
    const snapshot = clearRecentlyClosedTabs(profileId)
    options.onChanged?.(profileId)
    return snapshot
  })
  ipcMain.handle(RECENTLY_CLOSED_ENTRIES_REMOVE_CHANNEL, (event, request: unknown) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    const profileId = window ? resolveProfileId(window.id) : null
    if (!shouldPersistProfile(profileId)) return emptySnapshot()
    const entryId = typeof (request as BrowserShellRecentlyClosedEntryRemoveRequest | null)?.id === 'string'
      ? (request as BrowserShellRecentlyClosedEntryRemoveRequest).id
      : ''
    const type = (request as BrowserShellRecentlyClosedEntryRemoveRequest | null)?.type
    const snapshot = removeRecentlyClosedEntry(
      profileId,
      entryId,
      type === 'tab' || type === 'tabGroup' || type === 'window' ? type : undefined,
    )
    options.onChanged?.(profileId)
    return snapshot
  })
  ipcMain.handle(RECENTLY_CLOSED_WINDOWS_RESTORE_CHANNEL, (event, request: unknown) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    const profileId = window ? resolveProfileId(window.id) : null
    if (!shouldPersistProfile(profileId)) {
      return { restored: false } satisfies BrowserShellRecentlyClosedWindowRestoreResponse
    }
    const entryId = typeof (request as BrowserShellRecentlyClosedWindowRestoreRequest | null)?.id === 'string'
      ? (request as BrowserShellRecentlyClosedWindowRestoreRequest).id
      : ''
    const entry = readRecentlyClosedWindow(profileId, entryId)
    if (!entry || !options.restoreWindow) {
      return { restored: false } satisfies BrowserShellRecentlyClosedWindowRestoreResponse
    }
    const result = options.restoreWindow(profileId, entry)
    if (!result) {
      return {
        restored: false,
        entryId: entry.id,
      } satisfies BrowserShellRecentlyClosedWindowRestoreResponse
    }
    removeRecentlyClosedWindow(profileId, entry.id)
    options.onChanged?.(profileId)
    return {
      restored: true,
      entryId: entry.id,
      windowId: result.windowId,
    } satisfies BrowserShellRecentlyClosedWindowRestoreResponse
  })
}
