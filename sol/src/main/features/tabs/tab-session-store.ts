import { app, BrowserWindow, ipcMain, session, type Rectangle, type Session } from 'electron'
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'fs'
import { dirname } from 'path'
import {
  TAB_SESSION_LOAD_CHANNEL,
  TAB_SESSION_SAVE_CHANNEL,
  normalizeBrowserShellProfileTabSessionSnapshot,
  normalizeBrowserShellTabSessionSnapshot,
  orderBrowserShellProfileWindowsForStartup,
  tabSessionSnapshotForProfileWindow,
  upsertProfileWindowSession,
  type BrowserShellProfileTabSessionSnapshot,
  type BrowserShellProfileWindowSession,
  type BrowserShellPersistedWindowBounds,
  type BrowserShellPersistedWindowState,
  type BrowserShellTabSessionSnapshot,
} from '@shared/tabs/tab-session'
import { getProfileRegistry } from '@main/features/profiles/registry/profile-registry'
import { tabSessionCandidatePaths } from '@main/features/tabs/tab-session-paths'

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
  mkdirSync(dirname(filePath), { recursive: true })
  const tempPath = `${filePath}.${process.pid}.tmp`
  writeFileSync(tempPath, `${JSON.stringify(snapshot)}\n`)
  renameSync(tempPath, filePath)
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
      version: 1,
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
      version: 1,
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

function writeProfileSnapshot(
  profileId: string | null,
  snapshot: BrowserShellProfileTabSessionSnapshot,
): boolean {
  const normalized = normalizeProfileSnapshot(snapshot)
  if (!normalized) return false
  const browserSession = profileSessionFor(profileId)
  if (typeof browserSession?.setBrowserTabSession === 'function') {
    try {
      browserSession.setBrowserTabSession(normalized)
      return true
    } catch (error) {
      console.warn('[browser-shell] failed to save native browser tab session snapshot', error)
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
    activeTabIndex: snapshot.activeTabIndex,
    ...(snapshot.window ? { window: snapshot.window } : {}),
  }
  const browserSession = profileSessionFor(profileId)
  if (typeof browserSession?.setBrowserTabSessionWindow === 'function') {
    try {
      browserSession.setBrowserTabSessionWindow(windowSnapshot, {
        active: options.active,
        maxWindows: MAX_WINDOWS,
        updatedAt,
      })
      return true
    } catch (error) {
      console.warn('[browser-shell] failed to save native browser tab session window', error)
    }
  }
  const profileSnapshot = upsertProfileWindowSession(
    readProfileSnapshot(profileId),
    windowSessionId,
    snapshot,
    {
      active: options.active,
      maxWindows: MAX_WINDOWS,
      updatedAt,
    },
  )
  return writeProfileSnapshot(profileId, profileSnapshot)
}

function readProfileSnapshot(profileId: string | null): BrowserShellProfileTabSessionSnapshot | null {
  const nativeSnapshot = readNativeProfileSnapshot(profileId)
  if (nativeSnapshot) return nativeSnapshot

  const paths = sessionPathsFor(profileId)
  for (const [index, filePath] of paths.entries()) {
    if (!existsSync(filePath)) continue
    try {
      const snapshot = normalizeProfileSnapshot(JSON.parse(readFileSync(filePath, 'utf8')))
      if (snapshot) {
        try {
          if (index > 0 || typeof profileSessionFor(profileId)?.setBrowserTabSession === 'function') {
            writeProfileSnapshot(profileId, snapshot)
          }
        } catch (error) {
          console.warn('[browser-shell] failed to migrate tab session snapshot', error)
        }
      }
      return snapshot
    } catch (error) {
      console.warn('[browser-shell] failed to load tab session snapshot', error)
      return null
    }
  }
  return null
}

export function readTabSessionSnapshot(
  profileId: string | null,
  windowSessionId?: string | null,
): BrowserShellTabSessionSnapshot | null {
  const nativeWindowSnapshot = readNativeWindowSnapshot(profileId, windowSessionId)
  if (nativeWindowSnapshot) return nativeWindowSnapshot
  return tabSessionSnapshotForProfileWindow(readProfileSnapshot(profileId), windowSessionId)
}

export function readTabSessionWindowState(
  profileId: string | null,
  windowSessionId?: string | null,
): BrowserShellPersistedWindowState | null {
  return readTabSessionSnapshot(profileId, windowSessionId)?.window ?? null
}

export function readTabSessionWindows(profileId: string | null): BrowserShellProfileWindowSession[] {
  const nativeWindows = readNativeStartupWindows(profileId)
  if (nativeWindows) return nativeWindows

  const profileSnapshot = readProfileSnapshot(profileId)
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
    version: 1,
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
