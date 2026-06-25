import { app, BrowserWindow, ipcMain, session, type Rectangle, type Session } from 'electron'
import { appendFileSync, existsSync, mkdirSync, readFileSync, unlinkSync } from 'fs'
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

// #region DEBUG
const TAB_RESTORE_DEBUG_LOG_DIR = '/Users/dev/.codex/worktrees/21c6/inspector-monorepo/.claude'
const TAB_RESTORE_DEBUG_LOG_FILE = '/Users/dev/.codex/worktrees/21c6/inspector-monorepo/.claude/debug.log'

function summarizeUnknownRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

function summarizeUnknownGroup(value: unknown): Record<string, unknown> {
  const record = summarizeUnknownRecord(value)
  const metadata = summarizeUnknownRecord(record?.metadata)
  const sol = summarizeUnknownRecord(metadata?.sol)
  const group = summarizeUnknownRecord(sol?.group)
  return {
    id: typeof record?.id === 'string' ? record.id : null,
    name: typeof record?.name === 'string' ? record.name : null,
    tabCount: Array.isArray(record?.tabIds) ? record.tabIds.length : null,
    metadataKind: typeof group?.kind === 'string' ? group.kind : null,
    metadataProjectId: typeof group?.projectId === 'string' ? group.projectId : null,
    metadataWorkspaceKind: typeof group?.workspaceKind === 'string' ? group.workspaceKind : null,
    metadataEmptyGroupOrderIndex: typeof group?.emptyGroupOrderIndex === 'number'
      ? group.emptyGroupOrderIndex
      : null,
  }
}

function summarizeUnknownWindow(value: unknown): Record<string, unknown> {
  const record = summarizeUnknownRecord(value)
  const tabs = Array.isArray(record?.tabs) ? record.tabs : []
  const groups = Array.isArray(record?.groups) ? record.groups : []
  return {
    id: typeof record?.id === 'string' ? record.id : null,
    tabCount: tabs.length,
    groupCount: groups.length,
    activeTabId: typeof record?.activeTabId === 'string' ? record.activeTabId : null,
    groups: groups.map(summarizeUnknownGroup),
  }
}

function summarizeUnknownProfileSnapshot(value: unknown): Record<string, unknown> {
  const record = summarizeUnknownRecord(value)
  const windows = Array.isArray(record?.windows) ? record.windows : []
  return {
    version: record?.version ?? null,
    windowCount: windows.length,
    lastActiveWindowId: typeof record?.lastActiveWindowId === 'string' ? record.lastActiveWindowId : null,
    windows: windows.map(summarizeUnknownWindow),
  }
}

function summarizeTabSessionSnapshot(
  snapshot: BrowserShellTabSessionSnapshot | null,
): Record<string, unknown> | null {
  if (!snapshot) return null
  return {
    tabCount: snapshot.tabs.length,
    groupCount: snapshot.groups.length,
    activeTabId: snapshot.activeTabId,
    groups: snapshot.groups.map((group) => summarizeUnknownGroup(group)),
  }
}

function summarizeProfileTabSessionSnapshot(
  snapshot: BrowserShellProfileTabSessionSnapshot | null,
): Record<string, unknown> | null {
  if (!snapshot) return null
  return {
    windowCount: snapshot.windows.length,
    lastActiveWindowId: snapshot.lastActiveWindowId,
    windows: snapshot.windows.map(summarizeUnknownWindow),
  }
}

function logTabRestoreMainDebug(
  hypothesisId: 'H1' | 'H2' | 'H3' | 'H4',
  location: string,
  data: Record<string, unknown> = {},
): void {
  try {
    mkdirSync(TAB_RESTORE_DEBUG_LOG_DIR, { recursive: true })
    appendFileSync(
      TAB_RESTORE_DEBUG_LOG_FILE,
      `${new Date().toISOString()} [DEBUG ${hypothesisId}] ${location} [DEBUG ${hypothesisId}] Main tab session restore debug event ${JSON.stringify(data)}\n`,
      'utf8',
    )
  } catch {
    // Debug logging must never affect session restore.
  }
}
// #endregion DEBUG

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

function recordValue(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
}

function emptySolProjectFolderIdFromGroup(
  group: Pick<BrowserShellProfileWindowSession['groups'][number], 'metadata' | 'tabIds'>,
): string | null {
  if (group.tabIds.length > 0) return null
  const sol = recordValue(recordValue(group.metadata)?.sol)
  const solGroup = recordValue(sol?.group)
  const projectId = solGroup?.projectId
  return solGroup?.kind === 'project-chat' &&
    typeof projectId === 'string' &&
    projectId.length > 0
    ? projectId
    : null
}

function windowHasEmptySolProjectFolderGroups(
  snapshot: Pick<BrowserShellTabSessionSnapshot, 'groups'>,
): boolean {
  return snapshot.groups.some((group) => Boolean(emptySolProjectFolderIdFromGroup(group)))
}

function profileHasEmptySolProjectFolderGroups(
  snapshot: BrowserShellProfileTabSessionSnapshot | null,
): snapshot is BrowserShellProfileTabSessionSnapshot {
  return Boolean(snapshot?.windows.some((window) => windowHasEmptySolProjectFolderGroups(window)))
}

function canWriteProfileSnapshotToNative(
  snapshot: BrowserShellProfileTabSessionSnapshot,
): boolean {
  return snapshot.windows.every((window) => (
    window.tabs.length > 0 &&
    !windowHasEmptySolProjectFolderGroups(window)
  ))
}

function canWriteWindowSnapshotToNative(snapshot: BrowserShellTabSessionSnapshot): boolean {
  return snapshot.tabs.length > 0 && !windowHasEmptySolProjectFolderGroups(snapshot)
}

function readNativeProfileSnapshot(profileId: string | null): BrowserShellProfileTabSessionSnapshot | null {
  const browserSession = profileSessionFor(profileId)
  if (typeof browserSession?.getBrowserTabSession !== 'function') {
    // #region DEBUG
    logTabRestoreMainDebug('H1', 'main-session:native-profile-unavailable', {
      profileId,
    })
    // #endregion DEBUG
    return null
  }
  try {
    const rawSnapshot = browserSession.getBrowserTabSession()
    const snapshot = normalizeProfileSnapshot(rawSnapshot)
    // #region DEBUG
    logTabRestoreMainDebug('H1', 'main-session:native-profile-read', {
      profileId,
      raw: summarizeUnknownProfileSnapshot(rawSnapshot),
      normalized: summarizeProfileTabSessionSnapshot(snapshot),
    })
    // #endregion DEBUG
    return snapshot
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
  if (typeof browserSession?.getBrowserTabSessionWindow !== 'function') {
    // #region DEBUG
    logTabRestoreMainDebug('H1', 'main-session:native-window-unavailable', {
      profileId,
      windowSessionId: windowSessionId ?? null,
    })
    // #endregion DEBUG
    return null
  }
  try {
    const windowSnapshot = browserSession.getBrowserTabSessionWindow(windowSessionId ?? undefined)
    // #region DEBUG
    logTabRestoreMainDebug('H1', 'main-session:native-window-read-raw', {
      profileId,
      windowSessionId: windowSessionId ?? null,
      rawWindow: summarizeUnknownWindow(windowSnapshot),
    })
    // #endregion DEBUG
    if (!windowSnapshot || typeof windowSnapshot !== 'object') return null
    const profileSnapshot = normalizeProfileSnapshot({
      version: 2,
      windows: [windowSnapshot],
      lastActiveWindowId: (windowSnapshot as BrowserShellProfileWindowSession).id,
    })
    // #region DEBUG
    logTabRestoreMainDebug('H1', 'main-session:native-window-normalized', {
      profileId,
      windowSessionId: windowSessionId ?? null,
      normalized: summarizeProfileTabSessionSnapshot(profileSnapshot),
    })
    // #endregion DEBUG
    return tabSessionSnapshotForProfileWindow(profileSnapshot)
  } catch (error) {
    console.warn('[browser-shell] failed to load native browser tab session window', error)
    return null
  }
}

function readNativeStartupWindows(profileId: string | null): BrowserShellProfileWindowSession[] | null {
  const browserSession = profileSessionFor(profileId)
  if (typeof browserSession?.getBrowserTabSessionWindows !== 'function') {
    // #region DEBUG
    logTabRestoreMainDebug('H1', 'main-session:native-startup-windows-unavailable', {
      profileId,
    })
    // #endregion DEBUG
    return null
  }
  try {
    const result = browserSession.getBrowserTabSessionWindows({ maxWindows: MAX_WINDOWS })
    // #region DEBUG
    logTabRestoreMainDebug('H1', 'main-session:native-startup-windows-raw', {
      profileId,
      raw: result && typeof result === 'object'
        ? {
          hasSnapshot: (result as { diagnostics?: { hasSnapshot?: unknown } }).diagnostics?.hasSnapshot ?? null,
          windowCount: Array.isArray((result as { windows?: unknown }).windows)
            ? ((result as { windows?: unknown[] }).windows ?? []).length
            : null,
          windows: Array.isArray((result as { windows?: unknown }).windows)
            ? ((result as { windows?: unknown[] }).windows ?? []).map(summarizeUnknownWindow)
            : [],
        }
        : null,
    })
    // #endregion DEBUG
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
    // #region DEBUG
    logTabRestoreMainDebug('H1', 'main-session:native-startup-windows-normalized', {
      profileId,
      hasSnapshot,
      normalized: summarizeProfileTabSessionSnapshot(profileSnapshot),
    })
    // #endregion DEBUG
    if (!profileSnapshot) return hasSnapshot ? [] : null
    return profileSnapshot.windows
  } catch (error) {
    console.warn('[browser-shell] failed to load native browser tab session windows', error)
    return null
  }
}

function readProfileSnapshotFile(profileId: string | null): ProfileSnapshotFileRead | null {
  const paths = sessionPathsFor(profileId)
  // #region DEBUG
  logTabRestoreMainDebug('H1', 'main-session:read-profile-file-paths', {
    profileId,
    paths,
  })
  // #endregion DEBUG
  for (const [index, filePath] of paths.entries()) {
    if (!existsSync(filePath)) continue
    try {
      const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as unknown
      const snapshot = normalizeProfileSnapshot(parsed)
      // #region DEBUG
      logTabRestoreMainDebug('H1', 'main-session:read-profile-file', {
        profileId,
        filePath,
        index,
        hasEmptySolProjectFolderGroups: profileHasEmptySolProjectFolderGroups(snapshot),
        raw: summarizeUnknownProfileSnapshot(parsed),
        normalized: summarizeProfileTabSessionSnapshot(snapshot),
      })
      // #endregion DEBUG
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
  if (!normalized) {
    // #region DEBUG
    logTabRestoreMainDebug('H2', 'main-session:write-profile-normalize-rejected', {
      profileId,
      raw: summarizeUnknownProfileSnapshot(snapshot),
    })
    // #endregion DEBUG
    return false
  }
  // #region DEBUG
  logTabRestoreMainDebug('H2', 'main-session:write-profile-normalized', {
    profileId,
    normalized: summarizeProfileTabSessionSnapshot(normalized),
  })
  // #endregion DEBUG
  const browserSession = profileSessionFor(profileId)
  const canWriteNative = canWriteProfileSnapshotToNative(normalized)
  if (
    canWriteNative &&
    typeof browserSession?.setBrowserTabSession === 'function'
  ) {
    let wroteNative = false
    try {
      browserSession.setBrowserTabSession(normalized)
      wroteNative = true
    } catch (error) {
      console.warn('[browser-shell] failed to save native browser tab session snapshot', error)
    }
    if (wroteNative) {
      writeProfileSnapshotFile(sessionPathsFor(profileId)[0], normalized)
      // #region DEBUG
      logTabRestoreMainDebug('H2', 'main-session:write-profile-native-and-file', {
        profileId,
        normalized: summarizeProfileTabSessionSnapshot(normalized),
      })
      // #endregion DEBUG
      return true
    }
  } else {
    // #region DEBUG
    logTabRestoreMainDebug('H2', 'main-session:write-profile-skip-native', {
      profileId,
      canWriteNative,
      hasNativeWriter: typeof browserSession?.setBrowserTabSession === 'function',
      hasEmptySolProjectFolderGroups: profileHasEmptySolProjectFolderGroups(normalized),
      normalized: summarizeProfileTabSessionSnapshot(normalized),
    })
    // #endregion DEBUG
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
  // #region DEBUG
  logTabRestoreMainDebug('H2', 'main-session:write-window-start', {
    profileId,
    windowSessionId,
    snapshot: summarizeTabSessionSnapshot(snapshot),
    active: options.active ?? null,
  })
  // #endregion DEBUG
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
      browserSession.setBrowserTabSessionWindow(windowSnapshot, {
        active: options.active,
        maxWindows: MAX_WINDOWS,
        updatedAt,
      })
      wroteNative = true
    } catch (error) {
      console.warn('[browser-shell] failed to save native browser tab session window', error)
    }
    if (wroteNative) {
      writeProfileSnapshotFile(sessionPathsFor(profileId)[0], profileSnapshotForFile)
      // #region DEBUG
      logTabRestoreMainDebug('H2', 'main-session:write-window-native-and-file', {
        profileId,
        profileSnapshot: summarizeProfileTabSessionSnapshot(profileSnapshotForFile),
        snapshot: summarizeTabSessionSnapshot(snapshot),
        windowSessionId,
      })
      // #endregion DEBUG
      return true
    }
  } else {
    // #region DEBUG
    logTabRestoreMainDebug('H2', 'main-session:write-window-skip-native', {
      profileId,
      windowSessionId,
      canWriteNative,
      hasEmptySolProjectFolderGroups: windowHasEmptySolProjectFolderGroups(snapshot),
      hasNativeWriter: typeof browserSession?.setBrowserTabSessionWindow === 'function',
      snapshot: summarizeTabSessionSnapshot(snapshot),
    })
    // #endregion DEBUG
  }
  return writeProfileSnapshot(profileId, profileSnapshotForFile)
}

function readProfileSnapshot(profileId: string | null): BrowserShellProfileTabSessionSnapshot | null {
  const nativeSnapshot = readNativeProfileSnapshot(profileId)
  const fileRead = readProfileSnapshotFile(profileId)
  if (fileRead && profileHasEmptySolProjectFolderGroups(fileRead.snapshot)) {
    // #region DEBUG
    logTabRestoreMainDebug('H1', 'main-session:read-profile-using-file-empty-sol-project-groups', {
      filePath: fileRead.filePath,
      index: fileRead.index,
      nativeSnapshot: summarizeProfileTabSessionSnapshot(nativeSnapshot),
      profileId,
      snapshot: summarizeProfileTabSessionSnapshot(fileRead.snapshot),
    })
    // #endregion DEBUG
    if (fileRead.index > 0) {
      try {
        writeProfileSnapshot(profileId, fileRead.snapshot)
      } catch (error) {
        console.warn('[browser-shell] failed to migrate tab session snapshot', error)
      }
    }
    return fileRead.snapshot
  }

  if (nativeSnapshot) {
    // #region DEBUG
    logTabRestoreMainDebug('H1', 'main-session:read-profile-using-native', {
      fileSnapshot: summarizeProfileTabSessionSnapshot(fileRead?.snapshot ?? null),
      profileId,
      snapshot: summarizeProfileTabSessionSnapshot(nativeSnapshot),
    })
    // #endregion DEBUG
    return nativeSnapshot
  }

  if (fileRead) {
    try {
      if (fileRead.index > 0 || typeof profileSessionFor(profileId)?.setBrowserTabSession === 'function') {
        writeProfileSnapshot(profileId, fileRead.snapshot)
      }
    } catch (error) {
      console.warn('[browser-shell] failed to migrate tab session snapshot', error)
    }
    // #region DEBUG
    logTabRestoreMainDebug('H1', 'main-session:read-profile-using-file', {
      filePath: fileRead.filePath,
      index: fileRead.index,
      profileId,
      snapshot: summarizeProfileTabSessionSnapshot(fileRead.snapshot),
    })
    // #endregion DEBUG
    return fileRead.snapshot
  }
  return null
}

export function readTabSessionSnapshot(
  profileId: string | null,
  windowSessionId?: string | null,
): BrowserShellTabSessionSnapshot | null {
  const profileSnapshot = readProfileSnapshot(profileId)
  if (profileHasEmptySolProjectFolderGroups(profileSnapshot)) {
    const snapshot = tabSessionSnapshotForProfileWindow(profileSnapshot, windowSessionId)
    // #region DEBUG
    logTabRestoreMainDebug('H1', 'main-session:read-window-using-profile-empty-sol-project-groups', {
      profileId,
      windowSessionId: windowSessionId ?? null,
      snapshot: summarizeTabSessionSnapshot(snapshot),
    })
    // #endregion DEBUG
    return snapshot
  }

  const nativeWindowSnapshot = readNativeWindowSnapshot(profileId, windowSessionId)
  if (nativeWindowSnapshot) {
    // #region DEBUG
    logTabRestoreMainDebug('H1', 'main-session:read-window-using-native', {
      profileId,
      windowSessionId: windowSessionId ?? null,
      snapshot: summarizeTabSessionSnapshot(nativeWindowSnapshot),
    })
    // #endregion DEBUG
    return nativeWindowSnapshot
  }
  const snapshot = tabSessionSnapshotForProfileWindow(profileSnapshot, windowSessionId)
  // #region DEBUG
  logTabRestoreMainDebug('H1', 'main-session:read-window-from-profile', {
    profileId,
    windowSessionId: windowSessionId ?? null,
    snapshot: summarizeTabSessionSnapshot(snapshot),
  })
  // #endregion DEBUG
  return snapshot
}

export function readTabSessionWindowState(
  profileId: string | null,
  windowSessionId?: string | null,
): BrowserShellPersistedWindowState | null {
  return readTabSessionSnapshot(profileId, windowSessionId)?.window ?? null
}

export function readTabSessionWindows(profileId: string | null): BrowserShellProfileWindowSession[] {
  const profileSnapshot = readProfileSnapshot(profileId)
  if (profileHasEmptySolProjectFolderGroups(profileSnapshot)) {
    const windows = orderBrowserShellProfileWindowsForStartup(
      profileSnapshot.windows,
      profileSnapshot.lastActiveWindowId,
    )
    // #region DEBUG
    logTabRestoreMainDebug('H1', 'main-session:startup-windows-using-profile-empty-sol-project-groups', {
      profileId,
      windowCount: windows.length,
      windows: windows.map(summarizeUnknownWindow),
    })
    // #endregion DEBUG
    return windows
  }

  const nativeWindows = readNativeStartupWindows(profileId)
  if (nativeWindows) {
    // #region DEBUG
    logTabRestoreMainDebug('H1', 'main-session:startup-windows-using-native', {
      profileId,
      windowCount: nativeWindows.length,
      windows: nativeWindows.map(summarizeUnknownWindow),
    })
    // #endregion DEBUG
    return nativeWindows
  }

  if (!profileSnapshot) {
    // #region DEBUG
    logTabRestoreMainDebug('H1', 'main-session:startup-windows-no-profile-snapshot', {
      profileId,
    })
    // #endregion DEBUG
    return []
  }
  const windows = orderBrowserShellProfileWindowsForStartup(
    profileSnapshot.windows,
    profileSnapshot.lastActiveWindowId,
  )
  // #region DEBUG
  logTabRestoreMainDebug('H1', 'main-session:startup-windows-from-profile', {
    profileId,
    windowCount: windows.length,
    windows: windows.map(summarizeUnknownWindow),
  })
  // #endregion DEBUG
  return windows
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
  if (!normalized) {
    // #region DEBUG
    logTabRestoreMainDebug('H2', 'main-session:write-window-normalize-rejected', {
      profileId,
      raw: summarizeTabSessionSnapshot(snapshot),
      windowId: window?.id ?? null,
    })
    // #endregion DEBUG
    return false
  }
  // #region DEBUG
  logTabRestoreMainDebug('H2', 'main-session:write-window-normalized', {
    profileId,
    snapshot: summarizeTabSessionSnapshot(normalized),
    windowId: window?.id ?? null,
  })
  // #endregion DEBUG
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
