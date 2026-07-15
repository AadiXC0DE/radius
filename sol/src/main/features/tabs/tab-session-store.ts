import { app, BrowserWindow, ipcMain, session, type Rectangle, type Session } from 'electron'
import { existsSync, readFileSync, unlinkSync } from 'fs'
import {
  TAB_SESSION_LOAD_CHANNEL,
  TAB_SESSION_SAVE_CHANNEL,
  browserShellProfileTabSessionSnapshotForNativeRestore,
  browserShellTabSessionSnapshotForNativeRestore,
  normalizeBrowserShellProfileTabSessionSnapshot,
  normalizeBrowserShellTabSessionSnapshot,
  orderBrowserShellProfileWindowsForStartup,
  tabSessionSnapshotForProfileWindow,
  upsertProfileWindowSession,
  type BrowserShellProfileTabSessionSnapshot,
  type BrowserShellProfileWindowSession,
  type BrowserShellPersistedTabGroup,
  type BrowserShellPersistedWindowBounds,
  type BrowserShellPersistedWindowState,
  type BrowserShellTabSessionSnapshot,
} from '@shared/tabs/tab-session'
import { getProfileRegistry } from '@main/features/profiles/registry/profile-registry'
import { tabSessionCandidatePaths } from '@main/features/tabs/tab-session-paths'
import { writeJsonAtomic } from '@main/lib/encoding/safe-utf8'

type ResolveProfileId = (windowId: number) => string | null
type RegisterTabSessionHandlersOptions = {
  shouldPersistProfile?: (profileId: string | null) => boolean
}
type BrowserProfileSession = Session & {
  getBrowserProfile?: () => { storagePath?: string }
  getBrowserTabSession?: () => unknown
  getBrowserTabSessionWindow?: (windowId?: string) => unknown
  getBrowserTabSessionWindows?: (options?: { maxWindows?: number }) => unknown
  setBrowserTabSession?: (snapshot: BrowserShellProfileTabSessionSnapshot) => void
  setBrowserTabSessionWindow?: (
    window: BrowserShellProfileWindowSession,
    options?: { active?: boolean; maxWindows?: number; updatedAt?: number }
  ) => void
  clearBrowserTabSession?: () => void
}
type BrowserWindowWithNormalBounds = BrowserWindow & {
  getNormalBounds?: () => Rectangle
}

const MAX_TABS = 500
const MAX_GROUPS = 200
const MAX_WINDOWS = 50
const windowSessionIds = new Map<number, string>()

function normalizeSnapshot(value: unknown): BrowserShellTabSessionSnapshot | null {
  return normalizeBrowserShellTabSessionSnapshot(value, {
    maxTabs: MAX_TABS,
    maxGroups: MAX_GROUPS,
  })
}

function normalizeProfileSnapshot(value: unknown): BrowserShellProfileTabSessionSnapshot | null {
  return normalizeBrowserShellProfileTabSessionSnapshot(value, {
    maxTabs: MAX_TABS,
    maxGroups: MAX_GROUPS,
    maxWindows: MAX_WINDOWS,
  })
}

function boundsSnapshot(bounds: Rectangle): BrowserShellPersistedWindowBounds {
  return {
    x: Math.round(bounds.x),
    y: Math.round(bounds.y),
    width: Math.max(1, Math.round(bounds.width)),
    height: Math.max(1, Math.round(bounds.height)),
  }
}

function captureWindowState(window: BrowserWindow): BrowserShellPersistedWindowState {
  const windowWithNormalBounds = window as BrowserWindowWithNormalBounds
  const normalBounds =
    window.isMinimized() || window.isMaximized() || window.isFullScreen()
      ? windowWithNormalBounds.getNormalBounds?.() ?? window.getBounds()
      : window.getBounds()
  return {
    bounds: boundsSnapshot(normalBounds),
    ...(window.isMaximized() ? { maximized: true } : {}),
    ...(window.isFullScreen() ? { fullscreen: true } : {}),
  }
}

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
  const browserSession = profileSessionFor(profileId)
  return browserSession?.getBrowserProfile?.().storagePath ?? null
}

function sessionPathsFor(profileId: string | null): string[] {
  return tabSessionCandidatePaths({
    userDataPath: app.getPath('userData'),
    profileId,
    profileStoragePath: profileStoragePathFor(profileId),
  })
}

function writeProfileSnapshotFile(filePath: string, snapshot: BrowserShellProfileTabSessionSnapshot): void {
  writeJsonAtomic(filePath, snapshot)
}

type ProfileSnapshotFileRead = {
  filePath: string
  index: number
  snapshot: BrowserShellProfileTabSessionSnapshot
}

function canWriteProfileSnapshotToNative(
  snapshot: BrowserShellProfileTabSessionSnapshot,
): boolean {
  return snapshot.windows.every((window) => window.tabs.length > 0 || window.groups.length > 0)
}

function canWriteWindowSnapshotToNative(snapshot: BrowserShellTabSessionSnapshot): boolean {
  return snapshot.tabs.length > 0 || snapshot.groups.length > 0
}

function recordValue(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

function groupMetadataRecord(group: BrowserShellPersistedTabGroup): Record<string, unknown> | null {
  return recordValue(recordValue(group.metadata)?.sol)?.group
}

function preservedEmptyGroupIdentityKeys(group: BrowserShellPersistedTabGroup): string[] {
  const keys = new Set<string>([`id:${group.id}`])
  if (group.savedGroupId) keys.add(`saved:${group.savedGroupId}`)
  if (typeof group.nativeGroupId === 'number' && group.nativeGroupId > 0) {
    keys.add(`native:${group.nativeGroupId}`)
  }
  const metadata = groupMetadataRecord(group)
  const metadataId = metadata?.id
  if (typeof metadataId === 'string' && metadataId.length > 0) {
    keys.add(`metadata-id:${metadataId}`)
  }
  const projectId = metadata?.projectId
  if (typeof projectId === 'string' && projectId.length > 0) {
    keys.add(`project:${projectId}`)
  }
  return [...keys]
}

function isPreservedEmptyGroup(group: BrowserShellPersistedTabGroup): boolean {
  if (group.tabIds.length > 0) return false
  if (group.preserveWhenEmpty === true) return true
  const metadata = groupMetadataRecord(group)
  return metadata?.preserveWhenEmpty === true ||
    (
      typeof group.savedGroupId === 'string' &&
      group.savedGroupId.length > 0 &&
      metadata?.kind === 'project-chat' &&
      typeof metadata.projectId === 'string' &&
      metadata.projectId.length > 0
    )
}

function mergePreservedEmptyGroups(
  nativeGroups: readonly BrowserShellPersistedTabGroup[],
  fallbackGroups: readonly BrowserShellPersistedTabGroup[] | undefined,
): BrowserShellPersistedTabGroup[] {
  const preservedFallbackGroups = fallbackGroups?.filter(isPreservedEmptyGroup) ?? []
  if (preservedFallbackGroups.length === 0) return [...nativeGroups]

  const mergedGroups = [...nativeGroups]
  const existingKeys = new Set(mergedGroups.flatMap(preservedEmptyGroupIdentityKeys))
  for (const fallbackGroup of preservedFallbackGroups) {
    const keys = preservedEmptyGroupIdentityKeys(fallbackGroup)
    if (keys.some((key) => existingKeys.has(key))) continue
    const fallbackIndex = fallbackGroups?.indexOf(fallbackGroup) ?? mergedGroups.length
    const targetIndex = Math.max(0, Math.min(fallbackIndex, mergedGroups.length))
    mergedGroups.splice(targetIndex, 0, fallbackGroup)
    keys.forEach((key) => existingKeys.add(key))
  }
  return mergedGroups
}

function mergePreservedEmptyGroupsIntoProfileSnapshot(
  nativeSnapshot: BrowserShellProfileTabSessionSnapshot,
  fallbackSnapshot: BrowserShellProfileTabSessionSnapshot | null | undefined,
): BrowserShellProfileTabSessionSnapshot {
  if (!fallbackSnapshot?.windows.length) return nativeSnapshot
  return {
    ...nativeSnapshot,
    windows: nativeSnapshot.windows.map((window, index) => {
      const fallbackWindow =
        fallbackSnapshot.windows.find((candidate) => candidate.id === window.id) ??
        fallbackSnapshot.windows[index]
      const groups = mergePreservedEmptyGroups(window.groups, fallbackWindow?.groups)
      return groups.length === window.groups.length ? window : { ...window, groups }
    }),
  }
}

function mergePreservedEmptyGroupsIntoTabSession(
  nativeSnapshot: BrowserShellTabSessionSnapshot,
  fallbackSnapshot: BrowserShellTabSessionSnapshot | null | undefined,
): BrowserShellTabSessionSnapshot {
  const groups = mergePreservedEmptyGroups(nativeSnapshot.groups, fallbackSnapshot?.groups)
  return groups.length === nativeSnapshot.groups.length ? nativeSnapshot : { ...nativeSnapshot, groups }
}

function mergePreservedEmptyGroupsIntoStartupWindows(
  nativeWindows: BrowserShellProfileWindowSession[],
  fallbackSnapshot: BrowserShellProfileTabSessionSnapshot | null | undefined,
): BrowserShellProfileWindowSession[] {
  if (!fallbackSnapshot?.windows.length) return nativeWindows
  if (nativeWindows.length === 0) {
    return fallbackSnapshot.windows.some((window) => window.groups.some(isPreservedEmptyGroup))
      ? fallbackSnapshot.windows
      : nativeWindows
  }
  return nativeWindows.map((window, index) => {
    const fallbackWindow =
      fallbackSnapshot.windows.find((candidate) => candidate.id === window.id) ??
      fallbackSnapshot.windows[index]
    const groups = mergePreservedEmptyGroups(window.groups, fallbackWindow?.groups)
    return groups.length === window.groups.length ? window : { ...window, groups }
  })
}

function readNativeProfileSnapshot(profileId: string | null): BrowserShellProfileTabSessionSnapshot | null {
  const browserSession = profileSessionFor(profileId)
  if (typeof browserSession?.getBrowserTabSession !== 'function') return null
  try {
    return normalizeProfileSnapshot(browserSession.getBrowserTabSession())
  } catch (error) {
    console.warn('[browser-shell] failed to load native browser tab session snapshot', error)
    return null
  }
}

function readNativeWindowSnapshot(
  profileId: string | null,
  windowSessionId?: string | null,
): BrowserShellTabSessionSnapshot | null {
  const browserSession = profileSessionFor(profileId)
  if (typeof browserSession?.getBrowserTabSessionWindow !== 'function') return null
  try {
    const windowSnapshot = browserSession.getBrowserTabSessionWindow(windowSessionId ?? undefined)
    if (!windowSnapshot || typeof windowSnapshot !== 'object') return null
    const profileSnapshot = normalizeProfileSnapshot({
      version: 2,
      windows: [windowSnapshot],
      lastActiveWindowId: (windowSnapshot as BrowserShellProfileWindowSession).id,
    })
    return tabSessionSnapshotForProfileWindow(profileSnapshot)
  } catch (error) {
    console.warn('[browser-shell] failed to load native browser tab session window', error)
    return null
  }
}

function readNativeStartupWindows(profileId: string | null): BrowserShellProfileWindowSession[] | null {
  const browserSession = profileSessionFor(profileId)
  if (typeof browserSession?.getBrowserTabSessionWindows !== 'function') return null
  try {
    const result = browserSession.getBrowserTabSessionWindows({ maxWindows: MAX_WINDOWS })
    if (!result || typeof result !== 'object') return null
    const record = result as {
      windows?: unknown
      lastActiveWindowId?: unknown
      diagnostics?: { hasSnapshot?: unknown }
    }
    const hasSnapshot = record.diagnostics?.hasSnapshot === true
    if (!Array.isArray(record.windows) || record.windows.length === 0) {
      return hasSnapshot ? [] : null
    }
    const profileSnapshot = normalizeProfileSnapshot({
      version: 2,
      windows: record.windows,
      lastActiveWindowId: record.lastActiveWindowId,
    })
    if (!profileSnapshot) return hasSnapshot ? [] : null
    return profileSnapshot.windows
  } catch (error) {
    console.warn('[browser-shell] failed to load native browser tab session windows', error)
    return null
  }
}

function readProfileSnapshotFile(profileId: string | null): ProfileSnapshotFileRead | null {
  const paths = sessionPathsFor(profileId)
  for (const [index, filePath] of paths.entries()) {
    if (!existsSync(filePath)) continue
    try {
      const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as unknown
      const snapshot = normalizeProfileSnapshot(parsed)
      return snapshot ? { filePath, index, snapshot } : null
    } catch (error) {
      console.warn('[browser-shell] failed to load tab session snapshot', error)
      return null
    }
  }
  return null
}

function writeProfileSnapshot(
  profileId: string | null,
  snapshot: BrowserShellProfileTabSessionSnapshot,
): boolean {
  const normalized = normalizeProfileSnapshot(snapshot)
  if (!normalized) return false
  const browserSession = profileSessionFor(profileId)
  const canWriteNative = canWriteProfileSnapshotToNative(normalized)
  if (
    canWriteNative &&
    typeof browserSession?.setBrowserTabSession === 'function'
  ) {
    let wroteNative = false
    try {
      browserSession.setBrowserTabSession(
        browserShellProfileTabSessionSnapshotForNativeRestore(normalized),
      )
      wroteNative = true
    } catch (error) {
      console.warn('[browser-shell] failed to save native browser tab session snapshot', error)
    }
    if (wroteNative) {
      writeProfileSnapshotFile(sessionPathsFor(profileId)[0], normalized)
      return true
    }
  }
  writeProfileSnapshotFile(sessionPathsFor(profileId)[0], normalized)
  return true
}

function clearProfileSnapshot(profileId: string | null): boolean {
  let cleared = false
  const browserSession = profileSessionFor(profileId)
  if (typeof browserSession?.clearBrowserTabSession === 'function') {
    try {
      browserSession.clearBrowserTabSession()
      cleared = true
    } catch (error) {
      console.warn('[browser-shell] failed to clear native browser tab session snapshot', error)
    }
  }

  for (const filePath of sessionPathsFor(profileId)) {
    if (!existsSync(filePath)) continue
    try {
      unlinkSync(filePath)
      cleared = true
    } catch (error) {
      console.warn('[browser-shell] failed to clear tab session snapshot file', error)
    }
  }

  return cleared
}

export function writeTabSessionProfileSnapshot(
  profileId: string | null,
  snapshot: BrowserShellProfileTabSessionSnapshot,
): boolean {
  return writeProfileSnapshot(profileId, snapshot)
}

function writeProfileWindowSnapshot(
  profileId: string | null,
  windowSessionId: string,
  snapshot: BrowserShellTabSessionSnapshot,
  options: { active?: boolean } = {},
): boolean {
  const updatedAt = Date.now()
  const windowSnapshot: BrowserShellProfileWindowSession = {
    id: windowSessionId,
    updatedAt,
    tabs: snapshot.tabs,
    groups: snapshot.groups,
    activeTabId: snapshot.activeTabId,
    ...(snapshot.layout ? { layout: snapshot.layout } : {}),
    ...(snapshot.window ? { window: snapshot.window } : {}),
  }
  const browserSession = profileSessionFor(profileId)
  const canWriteNative = canWriteWindowSnapshotToNative(snapshot)
  const profileSnapshotForFile = upsertProfileWindowSession(
    readProfileSnapshot(profileId),
    windowSessionId,
    snapshot,
    {
      active: options.active,
      maxWindows: MAX_WINDOWS,
      updatedAt,
    },
  )
  if (
    canWriteNative &&
    typeof browserSession?.setBrowserTabSessionWindow === 'function'
  ) {
    let wroteNative = false
    try {
      browserSession.setBrowserTabSessionWindow(
        {
          ...windowSnapshot,
          ...browserShellTabSessionSnapshotForNativeRestore(windowSnapshot),
        },
        {
          active: options.active,
          maxWindows: MAX_WINDOWS,
          updatedAt,
        },
      )
      wroteNative = true
    } catch (error) {
      console.warn('[browser-shell] failed to save native browser tab session window', error)
    }
    if (wroteNative) {
      writeProfileSnapshotFile(sessionPathsFor(profileId)[0], profileSnapshotForFile)
      return true
    }
  }
  return writeProfileSnapshot(profileId, profileSnapshotForFile)
}

function readProfileSnapshot(profileId: string | null): BrowserShellProfileTabSessionSnapshot | null {
  const nativeSnapshot = readNativeProfileSnapshot(profileId)
  const fileRead = readProfileSnapshotFile(profileId)
  if (nativeSnapshot) {
    return mergePreservedEmptyGroupsIntoProfileSnapshot(nativeSnapshot, fileRead?.snapshot)
  }

  if (fileRead) {
    try {
      if (fileRead.index > 0 || typeof profileSessionFor(profileId)?.setBrowserTabSession === 'function') {
        writeProfileSnapshot(profileId, fileRead.snapshot)
      }
    } catch (error) {
      console.warn('[browser-shell] failed to migrate tab session snapshot', error)
    }
    return fileRead.snapshot
  }
  return null
}

export function readTabSessionSnapshot(
  profileId: string | null,
  windowSessionId?: string | null,
): BrowserShellTabSessionSnapshot | null {
  const profileSnapshot = readProfileSnapshot(profileId)
  const nativeWindowSnapshot = readNativeWindowSnapshot(profileId, windowSessionId)
  if (nativeWindowSnapshot) {
    return mergePreservedEmptyGroupsIntoTabSession(
      nativeWindowSnapshot,
      tabSessionSnapshotForProfileWindow(profileSnapshot, windowSessionId),
    )
  }
  return tabSessionSnapshotForProfileWindow(profileSnapshot, windowSessionId)
}

export function readTabSessionWindowState(
  profileId: string | null,
  windowSessionId?: string | null,
): BrowserShellPersistedWindowState | null {
  return readTabSessionSnapshot(profileId, windowSessionId)?.window ?? null
}

export function readTabSessionWindows(profileId: string | null): BrowserShellProfileWindowSession[] {
  const profileSnapshot = readProfileSnapshot(profileId)
  const nativeWindows = readNativeStartupWindows(profileId)
  if (nativeWindows) return mergePreservedEmptyGroupsIntoStartupWindows(nativeWindows, profileSnapshot)

  if (!profileSnapshot) return []
  return orderBrowserShellProfileWindowsForStartup(
    profileSnapshot.windows,
    profileSnapshot.lastActiveWindowId,
  )
}

export function assignTabSessionWindowId(windowId: number, sessionWindowId: string): void {
  if (!sessionWindowId.trim()) return
  windowSessionIds.set(windowId, sessionWindowId)
}

export function clearTabSessionWindowId(windowId: number): void {
  windowSessionIds.delete(windowId)
}

export function getTabSessionWindowId(windowId: number): string | null {
  return windowSessionIds.get(windowId) ?? null
}

export function releaseTabSessionWindowId(windowId: number): string | null {
  const sessionWindowId = windowSessionIds.get(windowId) ?? null
  windowSessionIds.delete(windowId)
  return sessionWindowId
}

export function removeTabSessionWindow(
  profileId: string | null,
  windowSessionId: string,
): BrowserShellProfileWindowSession | null {
  if (!windowSessionId.trim()) return null
  const profileSnapshot = readProfileSnapshot(profileId)
  const removedWindow = profileSnapshot?.windows.find((candidate) => candidate.id === windowSessionId) ?? null
  if (!profileSnapshot || !removedWindow) return null

  const remainingWindows = profileSnapshot.windows.filter((candidate) => candidate.id !== windowSessionId)
  if (remainingWindows.length === 0) {
    clearProfileSnapshot(profileId)
    return removedWindow
  }

  const lastActiveWindowId =
    profileSnapshot.lastActiveWindowId &&
      remainingWindows.some((candidate) => candidate.id === profileSnapshot.lastActiveWindowId)
      ? profileSnapshot.lastActiveWindowId
      : [...remainingWindows].sort((left, right) => right.updatedAt - left.updatedAt)[0]?.id ?? null
  writeProfileSnapshot(profileId, {
    version: 2,
    windows: remainingWindows,
    lastActiveWindowId,
  })
  return removedWindow
}

function createWindowSessionId(windowId: number): string {
  return `window-${Date.now().toString(36)}-${windowId}`
}

function getOrCreateWindowSessionId(window: BrowserWindow, profileId: string | null): string {
  const existing = windowSessionIds.get(window.id)
  if (existing) return existing

  const assigned = new Set(windowSessionIds.values())
  const profileSnapshot = readProfileSnapshot(profileId)
  const unassignedWindows = profileSnapshot?.windows.filter((candidate) => !assigned.has(candidate.id)) ?? []
  const selected =
    (profileSnapshot?.lastActiveWindowId
      ? unassignedWindows.find((candidate) => candidate.id === profileSnapshot.lastActiveWindowId)
      : null) ??
    unassignedWindows.sort((left, right) => right.updatedAt - left.updatedAt)[0] ??
    null
  const sessionWindowId = selected?.id ?? createWindowSessionId(window.id)
  windowSessionIds.set(window.id, sessionWindowId)
  return sessionWindowId
}

function writeSnapshot(
  profileId: string | null,
  snapshot: BrowserShellTabSessionSnapshot,
  window?: BrowserWindow | null,
): boolean {
  const normalized = normalizeSnapshot(snapshot)
  if (!normalized) return false
  const withWindowState =
    window && !window.isDestroyed()
      ? normalizeSnapshot({
        ...normalized,
        window: captureWindowState(window),
      }) ?? normalized
      : normalized
  const windowSessionId = window && !window.isDestroyed()
    ? getOrCreateWindowSessionId(window, profileId)
    : readProfileSnapshot(profileId)?.lastActiveWindowId ?? 'window-1'
  return writeProfileWindowSnapshot(profileId, windowSessionId, withWindowState, {
    active: window ? window.isFocused() : true,
  })
}

export function registerTabSessionHandlers(
  resolveProfileId: ResolveProfileId,
  options: RegisterTabSessionHandlersOptions = {},
): void {
  const shouldPersistProfile = options.shouldPersistProfile ?? (() => true)
  ipcMain.handle(TAB_SESSION_LOAD_CHANNEL, (event) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    const profileId = window ? resolveProfileId(window.id) : null
    if (!shouldPersistProfile(profileId)) return null
    const windowSessionId = window ? getOrCreateWindowSessionId(window, profileId) : null
    return readTabSessionSnapshot(profileId, windowSessionId)
  })
  ipcMain.handle(TAB_SESSION_SAVE_CHANNEL, (event, snapshot: unknown) => {
    const normalized = normalizeSnapshot(snapshot)
    if (!normalized) return false
    const window = BrowserWindow.fromWebContents(event.sender)
    const profileId = window ? resolveProfileId(window.id) : null
    if (!shouldPersistProfile(profileId)) return false
    return writeSnapshot(profileId, normalized, window)
  })
}
